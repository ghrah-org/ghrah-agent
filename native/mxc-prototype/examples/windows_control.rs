// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

//! 仅供 Windows ProcessContainer 对照。固定场景，不加载解释器或用户命令。
#[cfg(windows)]
use std::{
    env, fs,
    io::{self, Write},
    net::{Ipv4Addr, TcpStream},
    process::Command,
    thread,
    time::Duration,
};

#[cfg(not(windows))]
fn main() {
    panic!("仅支持 Windows 原生对照");
}

#[cfg(windows)]
fn main() {
    if env::args().nth(1).as_deref() == Some("child") {
        let parent = env::args().nth(2).unwrap().parse::<u32>().unwrap();
        let ids = format!("{} {}", parent, std::process::id());
        fs::write("out/pids", ids).unwrap();
        fs::write("out/ready", "ready").unwrap();
        thread::sleep(Duration::from_secs(2));
        fs::write("out/late", "late").unwrap();
        return;
    }
    match env::var("GHRAH_CASE").unwrap().as_str() {
        "access" => {
            assert_eq!(fs::read("input").unwrap(), b"sample");
            assert!(fs::read("../outside").is_err());
            assert!(fs::read("../protected/data").is_err());
            assert!(env::var_os("GHRAH_HOST_ONLY").is_none());
            assert_eq!(
                fs::write("forbidden", "no").unwrap_err().kind(),
                io::ErrorKind::PermissionDenied
            );
            fs::write("out/result", "sample").unwrap();
        }
        "streams" => {
            let mut buf = vec![b' '; 131072];
            buf[0] = b'O';
            buf[131071] = b'x';
            io::stdout().write_all(&buf).unwrap();
            buf[0] = b'E';
            buf[131071] = b'y';
            io::stderr().write_all(&buf).unwrap();
            std::process::exit(17);
        }
        "tree" => {
            let mut child = Command::new(env::current_exe().unwrap())
                .arg("child")
                .arg(std::process::id().to_string())
                .spawn()
                .unwrap();
            let status = child.wait().unwrap();
            assert!(status.success());
        }
        "tcp" => {
            let port: u16 = fs::read_to_string("port").unwrap().parse().unwrap();
            let address = (Ipv4Addr::LOCALHOST, port).into();
            let error = TcpStream::connect_timeout(&address, Duration::from_secs(2)).unwrap_err();
            assert!(matches!(
                error.kind(),
                io::ErrorKind::TimedOut | io::ErrorKind::PermissionDenied
            ));
        }
        "ipc" => {
            let pipe = fs::read_to_string("pipe").unwrap();
            let error = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(format!(r"\\.\pipe\{}", pipe))
                .unwrap_err();
            assert!(matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ));
        }
        _ => panic!(),
    }
}
