// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
//! Windows 兼容模式。只执行宿主复核过的本次授权计划。
#[cfg(windows)]
#[path = "../src/desktop.rs"]
mod desktop;
#[cfg(windows)]
#[allow(dead_code)]
#[path = "../src/policy.rs"]
mod policy;

#[cfg(windows)]
mod workspace {
    use super::{desktop, policy};
    use mxc_sdk::v1::{
        self, ContainerRequest, Containment, FilesystemPolicy, NetworkAction, NetworkEgressPolicy,
        NetworkIngressPolicy, NetworkPolicy, WaitResult,
    };
    use serde_json::{Value, json};
    use std::{
        fs::{File, OpenOptions},
        io::{self, Read, Write},
        os::windows::fs::{MetadataExt, OpenOptionsExt},
        path::{Path, PathBuf},
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };
    type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
    fn emit(value: Value) -> Result<()> {
        let mut out = io::stdout().lock();
        writeln!(out, "{value}")?;
        Ok(out.flush()?)
    }
    fn signal() -> Option<u8> {
        let mut byte = [0];
        io::stdin().read_exact(&mut byte).ok()?;
        Some(byte[0])
    }
    fn drain(mut stream: impl Read, limit: usize) -> io::Result<(String, bool)> {
        let mut bytes = Vec::new();
        let mut part = [0; 8192];
        let mut truncated = false;
        loop {
            let n = stream.read(&mut part)?;
            if n == 0 {
                break;
            }
            let take = n.min(limit - bytes.len());
            bytes.extend_from_slice(&part[..take]);
            truncated |= take < n;
        }
        Ok((String::from_utf8_lossy(&bytes).into_owned(), truncated))
    }
    // 以不共享删除的目录句柄固定所选目录及其祖先，遇重解析点拒绝。
    fn pin(path: &Path) -> Result<Vec<File>> {
        let mut held = Vec::new();
        for p in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
            let f = OpenOptions::new()
                .access_mode(0x80)
                .share_mode(3)
                .custom_flags(0x02000000 | 0x00200000)
                .open(p)?;
            let meta = f.metadata()?;
            if !meta.is_dir() || meta.file_attributes() & 0x400 != 0 {
                return Err("invalid-root".into());
            }
            held.push(f);
        }
        Ok(held)
    }

    pub fn run() -> Result<()> {
        let mut line = String::new();
        io::stdin().read_line(&mut line)?;
        let data: Value = serde_json::from_str(&line)?;
        let field = |k: &str| data[k].as_str().ok_or("invalid-request");
        let cwd = PathBuf::from(field("cwd")?);
        let paths =
            |key: &str| -> Result<Vec<String>> { Ok(serde_json::from_value(data[key].clone())?) };
        let mut read = paths("read")?;
        let mut write = paths("write")?;
        let deny = paths("deny")?;
        if deny.is_empty() || !read.iter().chain(&write).any(|p| cwd.starts_with(p)) {
            return Err("invalid-scope".into());
        }
        let mut held = Vec::new();
        for p in read
            .iter()
            .chain(&write)
            .map(Path::new)
            .chain([cwd.as_path()])
        {
            if !p.is_absolute() || p.parent().is_none() {
                return Err("non-local-root".into());
            }
            held.extend(pin(p)?);
            let normal = p.canonicalize()?;
            if normal.to_str().and_then(|x| x.strip_prefix(r"\\?\")) != p.to_str() {
                return Err("non-canonical-root".into());
            }
        }
        let tmp = tempfile::Builder::new()
            .prefix("ghrah-private-")
            .tempdir()?;
        if read
            .iter()
            .chain(&write)
            .chain(&deny)
            .any(|p| tmp.path().starts_with(p))
        {
            return Err("scratch-overlap".into());
        }
        let scratch = tmp.path().to_str().ok_or("scratch")?.to_owned();
        read.push(r"C:\Program Files\PowerShell\7".to_owned());
        write.push(scratch.clone());
        let line = field("command_line")?;
        let prefix = concat!(
            r#""C:\Program Files\PowerShell\7\pwsh.exe" "#,
            "-NoLogo -NoProfile -NonInteractive -Command "
        );
        if !line.starts_with(prefix) || line.contains('\0') || line.len() > 20000 {
            return Err("invalid-program".into());
        }
        let timeout = data["timeout_ms"]
            .as_u64()
            .filter(|n| (1..=300000).contains(n))
            .ok_or("timeout")?;
        let limit = data["limit"]
            .as_u64()
            .filter(|n| *n <= 4096)
            .ok_or("limit")? as usize;
        let mut req = ContainerRequest::new(line.to_owned());
        req.containment = Containment::ProcessContainer(Default::default());
        req.working_directory = Some(field("cwd")?.to_owned());
        req.filesystem = Some(FilesystemPolicy {
            readonly_paths: read,
            readwrite_paths: write,
            denied_paths: deny,
            clear_policy_on_exit: Some(true),
        });
        req.timeout_ms = Some(timeout as u32);
        req.inherit_default_environment = Some(false);
        req.network = Some(NetworkPolicy {
            egress: Some(NetworkEgressPolicy {
                default: Some(NetworkAction::Deny),
                ..Default::default()
            }),
            ingress: Some(NetworkIngressPolicy {
                default: Some(NetworkAction::Deny),
                host_loopback: Some(NetworkAction::Deny),
            }),
            runtime_config: None,
        });
        req.environment = Some(vec![
            ("SystemRoot".into(), r"C:\Windows".into()),
            ("LOCALAPPDATA".into(), scratch.clone()),
            ("TEMP".into(), scratch.clone()),
            ("TMP".into(), scratch),
            ("POWERSHELL_TELEMETRY_OPTOUT".into(), "1".into()),
        ]);
        let mut req = policy::pwsh_compat(req)?;
        let capability = format!("ghrahDesktop{}", uuid::Uuid::new_v4().simple());
        let desk = desktop::Desktop::create(&capability)?;
        if !desk.name.starts_with("ghrah-") {
            return Err("unexpected-desktop".into());
        }
        let Containment::ProcessContainer(config) = &mut req.containment else {
            return Err("containment".into());
        };
        config.capabilities.push(capability);
        let probe = v1::probe(Some(&req)).map_err(|_| "probe")?;
        if probe.tier != Some("base-container")
            || !probe.probes.base_container_supports_deny_paths
            || probe.error.is_some()
            || probe.needs_dacl_augmentation != Some(false)
        {
            return Err("unsupported".into());
        }
        policy::check_ui(&probe.probes.ui_capabilities)?;
        // 在宿主最终确认前返回本轮容器采用的路径和参数，不回传私有临时目录。
        let fs = req.filesystem.as_ref().ok_or("filesystem")?;
        let Some((_, reads)) = fs.readonly_paths.split_last() else {
            return Err("runtime".into());
        };
        let Some((_, writes)) = fs.readwrite_paths.split_last() else {
            return Err("scratch".into());
        };
        emit(json!({
            "ready": "pwsh-compat", "version": 5, "id": field("id")?,
            "cwd": req.working_directory, "read": reads, "write": writes, "deny": fs.denied_paths,
            "timeout_ms": req.timeout_ms, "limit": limit, "command_line": line
        }))?;
        if signal() != Some(b'G') {
            return Ok(());
        }
        let deadline = Instant::now() + Duration::from_millis(timeout);
        let mut child = v1::spawn(req, Default::default()).map_err(|_| "spawn")?;
        drop(child.take_stdin());
        let stdout = child.take_stdout().ok_or("stdout")?;
        let stderr = child.take_stderr().ok_or("stderr")?;
        let out = thread::spawn(move || drain(stdout, limit));
        let err = thread::spawn(move || drain(stderr, limit));
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(signal());
        });
        let mut stopped = None;
        let status = loop {
            if let Some(done) = child.try_wait_detailed().map_err(|_| "wait")? {
                break done;
            }
            if stopped.is_none() && (Instant::now() >= deadline || rx.try_recv().is_ok()) {
                stopped = Some(Instant::now() >= deadline);
                child.kill().map_err(|_| "kill")?;
            }
            thread::sleep(Duration::from_millis(10));
        };
        drop(child);
        let (stdout, out_cut) = out.join().map_err(|_| "stdout")??;
        let (stderr, err_cut) = err.join().map_err(|_| "stderr")??;
        let (code, timed_out) = match status {
            WaitResult::Exited(code) => (code, stopped.unwrap_or(false)),
            WaitResult::TimedOut => (-1, true),
        };
        drop(desk);
        tmp.close()?;
        drop(held);
        emit(json!({
            "id": field("id")?, "exit_code": code, "timed_out": timed_out,
            "stdout": stdout, "stderr": stderr, "cleanup": "reaped",
            "stdout_truncated": out_cut, "stderr_truncated": err_cut
        }))
    }
}
fn main() {
    #[cfg(windows)]
    if let Err(error) = workspace::run() {
        eprintln!("workspace: {error}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    std::process::exit(1);
}
