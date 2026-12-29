// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

//! 单次合成验证。只接收场景名称和启动、停止信号，不接受用户命令。
mod policy;

use std::io::{self, Read, Write};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use mxc_sdk::v1::{self, WaitResult};
use serde_json::{Value, json};

const LIMIT: usize = 256;

fn emit(event: Value) -> Result<(), &'static str> {
    let mut out = io::stdout().lock();
    writeln!(out, "{event}")
        .and_then(|_| out.flush())
        .map_err(|_| "disconnected")
}

fn drain(mut stream: impl Read) -> io::Result<Value> {
    let mut prefix = Vec::with_capacity(LIMIT);
    let mut buffer = [0; 8192];
    let mut total = 0;
    loop {
        let n = stream.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        prefix.extend_from_slice(&buffer[..n.min(LIMIT - prefix.len())]);
        total += n;
    }
    // 只报告固定用例的观测值，避免把 SDK 诊断或宿主路径带回控制通道。
    Ok(json!({
        "bytes": total,
        "truncated": total > LIMIT,
        "out_prefix": prefix.strip_prefix(b"O") == Some(&[b' '; LIMIT - 1][..]),
        "err_prefix": prefix.strip_prefix(b"E") == Some(&[b' '; LIMIT - 1][..]),
        "etc_visible": prefix == b"etc-visible\n",
    }))
}

fn signal() -> Option<u8> {
    let mut b = [0];
    io::stdin().read_exact(&mut b).ok().map(|_| b[0])
}

fn run() -> Result<Value, &'static str> {
    let case = policy::Case::parse(&std::env::args().nth(1).ok_or("missing-case")?)?;
    let backend = match std::env::consts::OS {
        "linux" => "bubblewrap",
        "windows" if cfg!(target_arch = "x86_64") => "processcontainer",
        _ => return Err("unsupported"),
    };
    let support = v1::platform_support();
    if !support.is_supported || !support.available_methods.iter().any(|m| m == backend) {
        return Err("unavailable");
    }
    let root = std::env::current_dir().map_err(|_| "fixture")?;
    let original = policy::identities(&root)?;
    let req = policy::request(&root, case, cfg!(windows))?;
    #[cfg(windows)]
    {
        let probe = v1::probe(Some(&req)).map_err(|_| "probe-failed")?;
        if probe.tier.is_none()
            || probe.error.is_some()
            || probe.needs_dacl_augmentation == Some(true)
        {
            return Err("unsupported-policy");
        }
    }
    emit(json!({"ready": backend}))?;
    if signal() != Some(b'G') {
        return Ok(json!({"state":"not-started"}));
    }
    if original != policy::identities(&root)? {
        return Ok(json!({"state":"changed"}));
    }
    let (send, stop) = mpsc::channel();
    thread::spawn(move || {
        let _ = send.send(signal());
    });
    // 启动交接期间的停止信号排队，取得进程句柄后立即处理。
    emit(json!({"starting": true}))?;
    let mut child = match v1::spawn(req, Default::default()) {
        Ok(p) => p,
        Err(e) => return Ok(json!({"state":"unknown","spawn_error":format!("{:?}", e.code)})),
    };
    drop(child.take_stdin());
    let (Some(stdout), Some(stderr)) = (child.take_stdout(), child.take_stderr()) else {
        let _ = child.kill();
        let _ = child.wait_detailed();
        return Err("missing-pipes");
    };
    let out = thread::spawn(move || drain(stdout));
    let err = thread::spawn(move || drain(stderr));
    let deadline = Instant::now() + Duration::from_secs(12);
    let mut state = "exited";
    let status = loop {
        match child.try_wait_detailed() {
            Ok(Some(result)) => break result,
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait_detailed();
                return Err("wait-failed");
            }
            Ok(None) => {}
        }
        match stop.recv_timeout(Duration::from_millis(10)) {
            Ok(Some(b'C')) => state = "cancelled",
            Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => state = "disconnected",
            Err(_) if Instant::now() < deadline => continue,
            Err(_) => state = "watchdog",
        }
        let killed = child.kill();
        let result = child.wait_detailed().map_err(|_| "reap-failed")?;
        killed.map_err(|_| "kill-failed")?;
        break result;
    };
    let code = match status {
        WaitResult::Exited(code) => Some(code),
        WaitResult::TimedOut => {
            state = "timed-out";
            None
        }
    };
    let stdout = out.join().map_err(|_| "stdout")?.map_err(|_| "stdout")?;
    let stderr = err.join().map_err(|_| "stderr")?.map_err(|_| "stderr")?;
    Ok(json!({"state":state, "code":code, "out":stdout, "err":stderr}))
}

fn main() {
    if let Err(error) = run().and_then(emit) {
        let _ = emit(json!({"state":"unknown", "error":error}));
        std::process::exit(1);
    }
}

#[test]
fn drains_past_both_sides_of_limit() {
    for n in [0, LIMIT, LIMIT + 1, 131072] {
        let result = drain(vec![b' '; n].as_slice()).unwrap();
        assert_eq!(result["bytes"], n);
        assert_eq!(result["truncated"], n > LIMIT);
    }
}
