// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

//! 单次合成验证。只接收场景名称和启动、停止信号，不接受用户命令。
#[cfg(windows)]
mod desktop;
#[cfg(target_os = "linux")]
mod linux;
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

// None 表示已放行且尚无停止原因。停止只发一次，不把 kill 成功当作回收完成。
fn wait_for_exit(
    child: &mut v1::MxcProcess,
    stop: &mpsc::Receiver<Option<u8>>,
    unchanged: impl Fn() -> bool,
    timeout: Option<Instant>,
    mut state: Option<&'static str>,
) -> Result<(&'static str, WaitResult), &'static str> {
    let deadline = Instant::now() + Duration::from_secs(12);
    let status = loop {
        if state.is_none() && !unchanged() {
            state = Some("changed-during-run");
        }
        // Windows 的非阻塞轮询只读退出状态，调用方须自行执行请求时限。
        if state.is_none() && timeout.is_some_and(|end| Instant::now() >= end) {
            state = Some("timed-out");
        }
        if state.is_some() {
            child.kill().map_err(|_| "kill-failed")?;
            let until = Instant::now() + Duration::from_secs(2);
            break loop {
                if let Some(status) = child.try_wait_detailed().map_err(|_| "wait-failed")? {
                    break status;
                }
                if Instant::now() >= until {
                    return Err("reap-timeout");
                }
                thread::sleep(Duration::from_millis(5));
            };
        }
        if let Some(status) = child.try_wait_detailed().map_err(|_| "wait-failed")? {
            break status;
        }
        match stop.recv_timeout(Duration::from_millis(10)) {
            Ok(Some(b'C')) => state = Some("cancelled"),
            Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => state = Some("disconnected"),
            Err(_) if Instant::now() < deadline => continue,
            Err(_) => state = Some("watchdog"),
        }
    };
    Ok((state.unwrap_or("exited"), status))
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
    #[cfg(target_os = "linux")]
    let (original, monitor, req, frame) = {
        let pins = linux::Pins::open(&root)?;
        let monitor = pins.watch()?;
        let frame = match pins.release_frame() {
            Ok(frame) => frame,
            Err(reason) => return Ok(json!({"state":"not-started","reason":reason})),
        };
        let mut req = policy::request(&root, case, false)?;
        req.environment
            .as_mut()
            .ok_or("environment")?
            .push(("GHRAH_MOUNTS".into(), pins.evidence()?));
        (pins, monitor, req, frame)
    };
    #[cfg(not(target_os = "linux"))]
    let (original, req) = (
        policy::identities(&root)?,
        policy::request(&root, case, true)?,
    );
    #[cfg(windows)]
    let (req, mode, desktop) = {
        let mut args = std::env::args().skip(2);
        let (req, mode) = match (args.next().as_deref(), args.next()) {
            (None, None) => (req, "strict"),
            (Some("--native-control"), None) => (policy::native_control(req)?, "native-control"),
            (Some("--pwsh-compat"), None) => (policy::pwsh_compat(req)?, "pwsh-compat"),
            _ => return Err("invalid-mode"),
        };
        let mut req = req;
        let desktop = if mode == "pwsh-compat" {
            let v1::Containment::ProcessContainer(config) = &mut req.containment else {
                return Err("expected-processcontainer");
            };
            let capability = format!("ghrahDesktop{}", uuid::Uuid::new_v4().simple());
            let desktop = desktop::Desktop::create(&capability)?;
            config.capabilities.push(capability);
            Some(desktop)
        } else {
            None
        };
        if let Some(d) = desktop.as_ref() {
            req.environment
                .as_mut()
                .ok_or("environment")?
                .push(("GHRAH_DESKTOP".into(), d.name.clone()));
        }
        let probe = v1::probe(Some(&req)).map_err(|_| "probe-failed")?;
        if probe.tier != Some("base-container")
            || probe.error.is_some()
            || probe.needs_dacl_augmentation != Some(false)
        {
            return Err("unsupported-policy");
        }
        if mode == "pwsh-compat" {
            policy::check_ui(&probe.probes.ui_capabilities)?;
        }
        (req, mode, desktop)
    };
    #[cfg(windows)]
    emit(json!({"ready": backend, "mode": mode, "desktop": desktop.as_ref().map(|d| &d.name)}))?;
    #[cfg(not(windows))]
    emit(json!({"ready": backend}))?;
    if signal() != Some(b'G') {
        return Ok(json!({"state":"not-started"}));
    }
    #[cfg(target_os = "linux")]
    let unchanged = || original.unchanged(&root, &monitor);
    #[cfg(not(target_os = "linux"))]
    let unchanged = || policy::identities(&root).is_ok_and(|current| original == current);
    if !unchanged() {
        return Ok(json!({"state":"changed"}));
    }
    let (send, stop) = mpsc::sync_channel(4);
    thread::spawn(move || {
        loop {
            let command = signal();
            if send.send(command).is_err() || command.is_none() {
                break;
            }
        }
    });
    emit(json!({"starting": true}))?;
    // 独立的交接点使测试可在宿主复核后、SDK 解析路径前确定性地替换目录。
    #[cfg(target_os = "linux")]
    if stop.recv_timeout(Duration::from_secs(3)) != Ok(Some(b'M')) {
        return Ok(json!({"state":"not-started"}));
    }
    let timeout = if cfg!(windows) {
        req.timeout_ms
            .map(|ms| Instant::now() + Duration::from_millis(ms.into()))
    } else {
        None
    };
    let mut child = v1::spawn(req, Default::default()).map_err(|_| "spawn-failed")?;
    let input = child.take_stdin().ok_or("missing-stdin")?;
    let mut stdout = child.take_stdout().ok_or("missing-stdout")?;
    let stderr = child.take_stderr().ok_or("missing-stderr")?;
    let err = thread::spawn(move || drain(stderr));
    let (notify, bound) = mpsc::channel();
    let out = thread::spawn(move || {
        if cfg!(target_os = "linux") {
            let mut byte = [0];
            stdout.read_exact(&mut byte)?;
            let _ = notify.send(byte[0]);
        }
        drain(stdout)
    });
    #[cfg(target_os = "linux")]
    let decision = linux::release(bound, &stop, unchanged, &frame, input);
    #[cfg(not(target_os = "linux"))]
    let decision: Result<_, &'static str> = {
        drop(input);
        drop(bound);
        Ok(None)
    };
    #[cfg(not(target_os = "linux"))]
    let unchanged = || true;
    let status = wait_for_exit(
        &mut child,
        &stop,
        unchanged,
        timeout,
        decision.unwrap_or(Some("unknown")),
    );
    drop(child);
    #[cfg(target_os = "linux")]
    linux::reap()?;
    let released = decision?.is_none();
    let (mut state, status) = status?;
    if state == "watchdog" {
        return Err("watchdog");
    }
    let until = Instant::now() + Duration::from_secs(1);
    while !out.is_finished() || !err.is_finished() {
        if Instant::now() >= until {
            return Err("drain-timeout");
        }
        thread::sleep(Duration::from_millis(5));
    }
    #[cfg(target_os = "linux")]
    if state == "exited" && !unchanged() {
        state = "changed-during-run";
    }
    let code = match status {
        WaitResult::Exited(_) if state == "timed-out" => None,
        WaitResult::Exited(code) => Some(code),
        WaitResult::TimedOut => {
            state = "timed-out";
            None
        }
    };
    let stdout = out.join().map_err(|_| "stdout")?.map_err(|_| "stdout")?;
    let stderr = err.join().map_err(|_| "stderr")?.map_err(|_| "stderr")?;
    Ok(json!({"state":state, "code":code, "out":stdout, "err":stderr, "released":released}))
}

fn main() {
    #[cfg(target_os = "linux")]
    let result = linux::supervise().and_then(|_| {
        let result = run();
        // 所有退出路径（含 SDK 错误）都须等到没有任何可等待的后代。
        linux::reap()?;
        result.map(|mut report| {
            report["cleanup"] = json!("reaped");
            if report.get("released").is_none() {
                report["released"] = json!(false);
            }
            report
        })
    });
    #[cfg(not(target_os = "linux"))]
    let result = run();
    if let Err(error) = result.and_then(emit) {
        let _ = emit(json!({"state":"unknown", "error":error, "cleanup":"unknown"}));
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
