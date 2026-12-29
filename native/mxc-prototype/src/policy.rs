// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

use mxc_sdk::v1::{
    ContainerRequest, Containment, FilesystemPolicy, NetworkAction, NetworkEgressPolicy,
    NetworkIngressPolicy, NetworkPolicy, UiPolicy,
};
#[cfg(not(target_os = "linux"))]
use same_file::Handle;
use std::path::Path;

#[derive(Clone, Copy)]
pub enum Case {
    Access,
    Streams,
    Tree,
    #[cfg(target_os = "linux")]
    Detached {
        timeout: bool,
    },
    Timeout,
    Tcp,
    Ipc,
}

impl Case {
    pub fn parse(arg: &str) -> Result<Self, &'static str> {
        match arg {
            "access" => Ok(Self::Access),
            "streams" => Ok(Self::Streams),
            "tree" => Ok(Self::Tree),
            #[cfg(target_os = "linux")]
            "detached" => Ok(Self::Detached { timeout: false }),
            #[cfg(target_os = "linux")]
            "detached-timeout" => Ok(Self::Detached { timeout: true }),
            "timeout" => Ok(Self::Timeout),
            "tcp" => Ok(Self::Tcp),
            "ipc" => Ok(Self::Ipc),
            _ => Err("invalid-case"),
        }
    }
}

#[cfg(not(target_os = "linux"))]
pub fn identities(root: &Path) -> Result<Vec<Handle>, &'static str> {
    ["", "work", "work/out", "protected"]
        .map(|name| {
            let path = root.join(name);
            let meta = path.symlink_metadata().map_err(|_| "missing-directory")?;
            if !meta.is_dir() || meta.file_type().is_symlink() {
                return Err("invalid-directory");
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("reparse-point");
                }
            }
            Handle::from_path(path).map_err(|_| "directory-handle")
        })
        .into_iter()
        .collect()
}

const PWSH: &str = r"C:\Program Files\PowerShell\7";

pub fn request(root: &Path, case: Case, windows: bool) -> Result<ContainerRequest, &'static str> {
    let name = match case {
        #[cfg(target_os = "linux")]
        Case::Detached { .. } => "detached",
        Case::Access => "access",
        Case::Streams => "streams",
        Case::Tree | Case::Timeout => "tree",
        Case::Tcp => "tcp",
        Case::Ipc => "ipc",
    };
    let work = root.join("work");
    let path = |p: &Path| p.to_str().map(String::from).ok_or("invalid-path");
    let mut fs = FilesystemPolicy {
        readonly_paths: vec![path(&work)?],
        readwrite_paths: vec![path(&work.join("out"))?],
        denied_paths: vec![path(&root.join("protected"))?],
        clear_policy_on_exit: Some(true),
    };
    let mut req = if windows {
        fs.readonly_paths.push(PWSH.to_owned());
        let mut req = ContainerRequest::new(format!(
            r#""{PWSH}\pwsh.exe" -NoLogo -NoProfile -NonInteractive -Command "{}""#,
            include_str!("check.ps1")
        ));
        req.containment = Containment::ProcessContainer(Default::default());
        req.environment = Some(vec![
            ("GHRAH_CASE".into(), name.into()),
            ("SystemRoot".into(), r"C:\Windows".into()),
            // ProcessContainer 需要此变量。合成任务只使用本次已批准的可写目录。
            ("LOCALAPPDATA".into(), path(&work.join("out"))?),
            ("POWERSHELL_TELEMETRY_OPTOUT".into(), "1".into()),
        ]);
        req
    } else {
        fs.denied_paths.push("/etc".into());
        let script = include_str!("check.sh").replace('\'', "'\\''");
        let gate = include_str!("gate.py").replace('\'', "'\\''");
        let mut req = ContainerRequest::new(format!(
            "exec /usr/bin/python3 -I -B -S -c '{gate}' '{script}' {name}"
        ));
        req.containment = Containment::Bubblewrap;
        req.environment = Some(vec![
            ("PATH".into(), "/usr/bin:/bin".into()),
            ("HOME".into(), "/tmp".into()),
            ("TMPDIR".into(), "/tmp".into()),
            ("LANG".into(), "C.UTF-8".into()),
        ]);
        req
    };
    req.working_directory = Some(path(&work)?);
    req.filesystem = Some(fs);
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
    req.ui = Some(UiPolicy::default());
    req.timeout_ms = Some(match case {
        Case::Timeout => 1200,
        #[cfg(target_os = "linux")]
        Case::Detached { timeout: true } => 1200,
        _ => 10_000,
    });
    Ok(req)
}

// 仅用于显式选择的独立对照组。PowerShell 启动失败时不会转入此处。
#[cfg(windows)]
pub fn native_control(mut req: ContainerRequest) -> Result<ContainerRequest, &'static str> {
    let helper = std::env::current_exe().map_err(|_| "helper-path")?;
    let examples = helper.parent().ok_or("helper-path")?.join("examples");
    let program = examples.join("windows_control.exe");
    if !program.is_file() {
        return Err("missing-control");
    }
    req.command = format!(r#""{}""#, program.to_str().ok_or("invalid-path")?);
    let fs = req.filesystem.as_mut().ok_or("filesystem")?;
    let runtime = fs
        .readonly_paths
        .iter_mut()
        .find(|path| path.as_str() == PWSH)
        .ok_or("runtime")?;
    *runtime = examples.to_str().ok_or("invalid-path")?.to_owned();
    Ok(req)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(target_os = "linux"))]
    use std::fs;

    #[test]
    fn explicit_policies_for_both_targets() {
        for windows in [true, false] {
            let req = request(Path::new("fixture"), Case::Access, windows).unwrap();
            assert_eq!(req.inherit_default_environment, Some(false));
            assert!(req.ui.unwrap().disable);
            let net = req.network.unwrap();
            assert_eq!(net.egress.unwrap().default, Some(NetworkAction::Deny));
            let ingress = net.ingress.unwrap();
            assert_eq!(ingress.default, Some(NetworkAction::Deny));
            assert_eq!(ingress.host_loopback, Some(NetworkAction::Deny));
            let fs = req.filesystem.unwrap();
            assert_eq!(fs.readwrite_paths.len(), 1);
            assert_eq!(fs.denied_paths.len(), if windows { 1 } else { 2 });
            assert_eq!(fs.readonly_paths.len(), if windows { 2 } else { 1 });
            if windows {
                assert!(matches!(req.containment, Containment::ProcessContainer(_)));
                assert!(req.command.contains("-NoProfile -NonInteractive"));
                let env = req.environment.unwrap();
                assert!(env.contains(&("LOCALAPPDATA".into(), fs.readwrite_paths[0].clone())));
                assert!(!include_str!("check.ps1").contains('"'));
            } else {
                assert_eq!(req.containment, Containment::Bubblewrap);
                assert!(fs.denied_paths.contains(&"/etc".to_owned()));
                assert!(req.command.starts_with("exec /usr/bin/python3 -I -B -S "));
                assert!(req.command.contains("--seccomp-filter"));
            }
        }
        assert!(Case::parse("custom").is_err());
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn directory_replacement_invalidates_approval() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("work/out")).unwrap();
        fs::create_dir(root.join("protected")).unwrap();
        let old = identities(root).unwrap();
        assert_eq!(old, identities(root).unwrap());
        fs::rename(root.join("work/out"), root.join("old")).unwrap();
        fs::create_dir(root.join("work/out")).unwrap();
        assert_ne!(old, identities(root).unwrap());
    }
}
