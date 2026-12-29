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
    #[cfg(windows)]
    Ui,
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
            #[cfg(windows)]
            "ui" => Ok(Self::Ui),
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
        #[cfg(windows)]
        Case::Ui => "ui",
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
        // 显式拒绝合成根，只有工作区及其可写子目录使用更具体的授权。
        fs.denied_paths.push(path(root)?);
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

// 仅供显式选择的 PowerShell 对照。保留容器级对象、剪贴板、输入及桌面控制限制。
#[cfg(any(windows, test))]
pub fn pwsh_compat(mut req: ContainerRequest) -> Result<ContainerRequest, &'static str> {
    use mxc_sdk::v1::{ClipboardPolicy, configs::ProcessContainerUi};
    let Containment::ProcessContainer(config) = &mut req.containment else {
        return Err("expected-processcontainer");
    };
    config.ui = Some(ProcessContainerUi::default());
    req.ui = Some(UiPolicy {
        disable: false,
        clipboard: ClipboardPolicy::None,
        allow_input_injection: false,
    });
    Ok(req)
}

#[cfg(windows)]
pub fn check_ui(c: &mxc_sdk::v1::UiCapabilitySupport) -> Result<(), &'static str> {
    if c.can_block_clipboard_read
        && c.can_block_clipboard_write
        && c.can_block_input_injection
        && c.can_block_input_method_changes
        && c.can_block_external_ui_objects
        && c.can_block_global_ui_namespace
        && c.can_block_desktop_switching
        && c.can_block_logoff_or_shutdown
        && c.can_block_system_parameter_changes
        && c.can_block_display_settings_changes
    {
        Ok(())
    } else {
        Err("missing-ui-restrictions")
    }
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
            assert_eq!(fs.denied_paths.len(), 2);
            assert_eq!(fs.readonly_paths.len(), if windows { 2 } else { 1 });
            if windows {
                assert!(matches!(req.containment, Containment::ProcessContainer(_)));
                assert!(fs.denied_paths.contains(&"fixture".to_owned()));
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

    #[test]
    fn compatibility_keeps_container_limits_and_requires_windows() {
        use mxc_sdk::v1::{
            ClipboardPolicy,
            configs::{ProcessContainerSystemSettings, ProcessContainerUiIsolation},
        };
        let root = Path::new("fixture");
        assert!(pwsh_compat(request(root, Case::Access, false).unwrap()).is_err());
        let strict = request(root, Case::Access, true).unwrap();
        let compat = pwsh_compat(request(root, Case::Access, true).unwrap()).unwrap();
        assert!(strict.ui.unwrap().disable);
        let ui = compat.ui.unwrap();
        assert!(!ui.disable);
        assert_eq!(ui.clipboard, ClipboardPolicy::None);
        assert!(!ui.allow_input_injection);
        let Containment::ProcessContainer(config) = compat.containment else {
            panic!("expected process container");
        };
        let limits = config.ui.unwrap();
        assert_eq!(limits.isolation, ProcessContainerUiIsolation::Container);
        assert_eq!(limits.system_settings, ProcessContainerSystemSettings::None);
        assert!(!limits.desktop_system_control && !limits.ime);
        assert_eq!(strict.environment, compat.environment);
        assert_eq!(strict.command, compat.command);
        assert_eq!(strict.working_directory, compat.working_directory);
        assert_eq!(strict.timeout_ms, compat.timeout_ms);
        let fs = compat.filesystem.unwrap();
        let expected = strict.filesystem.unwrap();
        assert_eq!(fs.readwrite_paths, expected.readwrite_paths);
        assert_eq!(fs.readonly_paths, expected.readonly_paths);
        assert_eq!(fs.denied_paths, expected.denied_paths);
    }

    #[cfg(windows)]
    #[test]
    fn missing_ui_limit_rejects_compatibility() {
        use mxc_sdk::v1::UiCapabilitySupport;
        let caps = UiCapabilitySupport {
            can_block_clipboard_read: true,
            can_block_clipboard_write: true,
            can_block_input_injection: true,
            can_block_input_method_changes: true,
            can_block_external_ui_objects: true,
            can_block_global_ui_namespace: true,
            can_block_desktop_switching: true,
            can_block_logoff_or_shutdown: true,
            can_block_system_parameter_changes: true,
            can_block_display_settings_changes: true,
        };
        check_ui(&caps).unwrap();
        let limits: [fn(&mut UiCapabilitySupport); 10] = [
            |c| c.can_block_clipboard_read = false,
            |c| c.can_block_clipboard_write = false,
            |c| c.can_block_input_injection = false,
            |c| c.can_block_input_method_changes = false,
            |c| c.can_block_external_ui_objects = false,
            |c| c.can_block_global_ui_namespace = false,
            |c| c.can_block_desktop_switching = false,
            |c| c.can_block_logoff_or_shutdown = false,
            |c| c.can_block_system_parameter_changes = false,
            |c| c.can_block_display_settings_changes = false,
        ];
        for unset in limits {
            let mut missing = caps.clone();
            unset(&mut missing);
            assert_eq!(check_ui(&missing), Err("missing-ui-restrictions"));
        }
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
