// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

//! 单次独立辅助进程专用。不得在共享的 Agent 进程中接管子进程。
use nix::errno::Errno;
use nix::sys::prctl;
use nix::sys::wait::{WaitPidFlag, WaitStatus, waitpid};
use rustix::fs::inotify::{self, CreateFlags, WatchFlags};
use rustix::fs::{CWD, Mode, OFlags, ResolveFlags, openat2};
use rustix::process::{Pid, PidfdFlags, Signal, pidfd_open, pidfd_send_signal};
use same_file::Handle;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsFd, AsRawFd, OwnedFd};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::sync::mpsc::Receiver;
use std::thread;
use std::time::{Duration, Instant};

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug, PartialEq, Eq)]
pub struct Pins {
    root: Handle,
    work: Handle,
    out: Handle,
    protected: Handle,
}

fn directory(parent: impl AsFd, path: &Path) -> Result<Handle> {
    let fd = openat2(
        parent,
        path,
        OFlags::PATH | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::NO_SYMLINKS,
    )
    .map_err(|_| "invalid-directory")?;
    Handle::from_file(fd.into()).map_err(|_| "directory-handle")
}

impl Pins {
    // 对句柄对应的目录本身订阅，避免先换名再复原被路径复核漏掉。
    pub fn watch(&self) -> Result<OwnedFd> {
        let monitor = inotify::init(CreateFlags::CLOEXEC | CreateFlags::NONBLOCK)
            .map_err(|_| "directory-monitor")?;
        for pin in [&self.root, &self.work, &self.out, &self.protected] {
            inotify::add_watch(
                &monitor,
                format!("/proc/self/fd/{}", pin.as_file().as_raw_fd()),
                WatchFlags::MOVE_SELF | WatchFlags::DELETE_SELF,
            )
            .map_err(|_| "directory-watch")?;
        }
        Ok(monitor)
    }

    pub fn unchanged(&self, root: &Path, monitor: &OwnedFd) -> bool {
        // 任意事件（含溢出或监视丢失）、读取失败、路径不可复核均撤销本次资格。
        Self::open(root).is_ok_and(|current| *self == current)
            && matches!(
                rustix::io::read(monitor, &mut [0u8; 512][..]),
                Err(rustix::io::Errno::AGAIN)
            )
    }

    pub fn open(path: &Path) -> Result<Self> {
        let root = directory(CWD, path)?;
        let work = directory(root.as_file(), Path::new("work"))?;
        let out = directory(work.as_file(), Path::new("out"))?;
        let protected = directory(root.as_file(), Path::new("protected"))?;
        Ok(Self {
            root,
            work,
            out,
            protected,
        })
    }

    pub fn evidence(&self) -> Result<String> {
        let work = self.work.as_file().metadata().map_err(|_| "stat-work")?;
        let out = self.out.as_file().metadata().map_err(|_| "stat-out")?;
        Ok(format!(
            "{},{},{},{}",
            work.dev(),
            work.ino(),
            out.dev(),
            out.ino()
        ))
    }

    // 合成驱动在授权范围外生成。持有私有副本，工作区不能提供或替换策略。
    pub fn release_frame(&self) -> Result<Vec<u8>> {
        let fd = openat2(
            self.root.as_file(),
            "filter.bpf",
            OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
            ResolveFlags::NO_SYMLINKS,
        )
        .map_err(|_| "missing-filter")?;
        let file = File::from(fd);
        if !file.metadata().is_ok_and(|m| m.is_file()) {
            return Err("invalid-filter");
        }
        let mut frame = vec![0, 0];
        file.take(4097)
            .read_to_end(&mut frame)
            .map_err(|_| "read-filter")?;
        let size = frame.len() - 2;
        if !(8..=4096).contains(&size) || !size.is_multiple_of(8) {
            return Err("invalid-filter");
        }
        frame[..2].copy_from_slice(&(size as u16).to_be_bytes());
        frame.push(b'R');
        Ok(frame)
    }
}

// 只消费受信引导代码发出的首字节，工作负载的 stdout 不参加控制协议。
pub fn release(
    bound: Receiver<u8>,
    stop: &Receiver<Option<u8>>,
    unchanged: impl Fn() -> bool,
    frame: &[u8],
    mut input: impl Write,
) -> Result<Option<&'static str>> {
    match bound.recv_timeout(Duration::from_secs(3)) {
        Ok(b'X') => return Ok(Some("mount-mismatch")),
        Ok(b'B') => {}
        _ => return Err("mount-evidence"),
    }
    crate::emit(serde_json::json!({"bound":true}))?;
    match stop.recv_timeout(Duration::from_secs(3)) {
        Ok(Some(b'R')) if unchanged() => {
            input.write_all(frame).map_err(|_| "release-failed")?;
            Ok(None)
        }
        Ok(Some(b'R')) => Ok(Some("changed")),
        Ok(Some(b'C')) => Ok(Some("cancelled")),
        _ => Ok(Some("disconnected")),
    }
}

pub fn supervise() -> Result<()> {
    prctl::set_child_subreaper(true).map_err(|_| "subreaper")?;
    if !prctl::get_child_subreaper().unwrap_or(false) {
        return Err("subreaper");
    }
    Ok(())
}

const FLAGS: WaitPidFlag = WaitPidFlag::WNOHANG.union(WaitPidFlag::__WALL);

// SDK 已交还主进程后才调用。只向当前进程持有的、再次由 waitpid 确认的子进程发送信号。
fn stop_adopted() -> Result<()> {
    let tasks = std::fs::read_dir("/proc/self/task").map_err(|_| "tasks")?;
    for task in tasks {
        let path = task.map_err(|_| "task")?.path().join("children");
        let Ok(children) = std::fs::read_to_string(path) else {
            continue;
        };
        for child in children.split_whitespace() {
            let id = child.parse::<i32>().map_err(|_| "child-id")?;
            let pid = Pid::from_raw(id).ok_or("child-id")?;
            let Ok(fd) = pidfd_open(pid, PidfdFlags::empty()) else {
                continue;
            };
            if let Ok(WaitStatus::StillAlive) = waitpid(nix::unistd::Pid::from_raw(id), Some(FLAGS))
            {
                let _ = pidfd_send_signal(fd, Signal::KILL);
            }
        }
    }
    Ok(())
}

pub fn reap() -> Result<()> {
    let start = Instant::now();
    loop {
        if start.elapsed() >= Duration::from_secs(2) {
            return Err("cleanup-timeout");
        }
        match waitpid(None, Some(FLAGS)) {
            Err(Errno::ECHILD) => return Ok(()),
            Ok(WaitStatus::StillAlive) => {
                if start.elapsed() >= Duration::from_millis(50) {
                    stop_adopted()?;
                }
                thread::sleep(Duration::from_millis(5));
            }
            Ok(_) | Err(Errno::EINTR) => {}
            Err(_) => return Err("cleanup-wait"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn pins_survive_rename_and_reject_links() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("work/out")).unwrap();
        fs::create_dir(root.join("protected")).unwrap();
        let original = Pins::open(root).unwrap();
        let evidence = original.evidence().unwrap();
        fs::rename(root.join("work/out"), root.join("old")).unwrap();
        symlink("../old", root.join("work/out")).unwrap();
        assert!(Pins::open(root).is_err());
        fs::remove_file(root.join("work/out")).unwrap();
        fs::create_dir(root.join("work/out")).unwrap();
        assert_eq!(original.evidence().unwrap(), evidence);
        assert_ne!(original, Pins::open(root).unwrap());
    }

    #[test]
    fn move_back_still_invalidates_watch() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("work/out")).unwrap();
        fs::create_dir(root.join("protected")).unwrap();
        let pins = Pins::open(root).unwrap();
        let watch = pins.watch().unwrap();
        assert!(pins.unchanged(root, &watch));
        fs::rename(root.join("work/out"), root.join("old")).unwrap();
        fs::rename(root.join("old"), root.join("work/out")).unwrap();
        assert_eq!(pins, Pins::open(root).unwrap());
        assert!(!pins.unchanged(root, &watch));
    }

    #[test]
    fn rejects_untrusted_filter_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("work/out")).unwrap();
        fs::create_dir(root.join("protected")).unwrap();
        let pins = Pins::open(root).unwrap();
        let filter = root.join("filter.bpf");
        fs::write(root.join("work/filter.bpf"), [1; 8]).unwrap();
        symlink("work/filter.bpf", &filter).unwrap();
        assert!(pins.release_frame().is_err());
        fs::remove_file(&filter).unwrap();
        for size in [0, 7, 9, 4104] {
            fs::write(&filter, vec![0; size]).unwrap();
            assert!(pins.release_frame().is_err());
        }
    }

    #[test]
    fn reaps_adopted_child_with_closed_pipes() {
        // 用独立测试进程验证主动回收，避免 waitpid 干预并行的其他测试。
        use std::process::{Command, Stdio};
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "linux::tests::reaps_adopted_child_with_closed_pipes",
        ]);
        const ROLE: &str = "GHRAH_TEST_REAPER_ROLE";
        match std::env::var(ROLE).as_deref() {
            Ok("child") => thread::sleep(Duration::from_secs(5)),
            Ok("parent") => {
                // 中间进程先退出，故意留下仍运行的子进程给收养者。
                let child = cmd
                    .env(ROLE, "child")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .unwrap();
                drop(child);
            }
            Ok("reaper") => {
                supervise().unwrap();
                assert!(cmd.env(ROLE, "parent").status().unwrap().success());
                assert_eq!(waitpid(None, Some(FLAGS)), Ok(WaitStatus::StillAlive));
                reap().unwrap();
                assert_eq!(waitpid(None, Some(FLAGS)), Err(Errno::ECHILD));
            }
            _ => assert!(cmd.env(ROLE, "reaper").status().unwrap().success()),
        }
    }
}
