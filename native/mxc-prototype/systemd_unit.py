# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""可选的用户级临时单元。只包装同一个 PID 命名空间启动器。"""

import subprocess
from dataclasses import dataclass
from pathlib import Path

from chain import _require

CGROUPS = Path("/sys/fs/cgroup")
CONTROL = "/usr/bin/systemctl"
RUN = "/usr/bin/systemd-run"
POLICY = {
    "Type": "exec",
    "ExitType": "main",
    "KillMode": "control-group",
    "KillSignal": "9",
    "SendSIGKILL": "yes",
    "Restart": "no",
    "RemainAfterExit": "no",
    "Delegate": "no",
    "TimeoutStopUSec": "2s",
    "CollectMode": "inactive-or-failed",
}


def _call(*args: str) -> str:
    completed = subprocess.run(
        args,
        check=False,
        timeout=4,
        text=True,
        stdin=subprocess.DEVNULL,
        capture_output=True,
    )
    _require(
        completed.returncode == 0, f"{Path(args[0]).name} 未能创建或核验用户临时单元，拒绝启动负载"
    )
    return completed.stdout


def _validate(name: str, runtime: int, info: dict[str, str]) -> Path:
    expected = {**POLICY, "Id": name, "RuntimeMaxUSec": f"{runtime}s", "ActiveState": "active"}
    for key, value in expected.items():
        _require(info.get(key) == value, f"无法确认单元属性 {key}")
    group = Path(info.get("ControlGroup", ""))
    _require(group.is_absolute() and ".." not in group.parts and group.name == name, "控制组不符")
    _require(
        int(info.get("MainPID", "0")) > 1 and len(info.get("InvocationID", "")) == 32,
        "单元缺少调用身份",
    )
    return CGROUPS / group.relative_to("/")


def _members(group: Path) -> set[int]:
    return {int(pid) for pid in (group / "cgroup.procs").read_text().split()}


def _removed(group: Path) -> bool:
    # 不将权限错误、读取失败或 cgroup 文件系统丢失视为已清理。
    try:
        group.stat()
    except FileNotFoundError:
        (CGROUPS / "cgroup.controllers").stat()
        return True
    return False


@dataclass(frozen=True)
class Unit:
    """仅作为外层增强。单元主进程是 unshare 启动器，私有 PID 1 是其直接子进程。"""

    name: str
    runtime: int

    def command(self, root: Path, env: dict[str, str], launcher: list[str]) -> list[str]:
        """单元内不允许直接派发负载。等待客户端只负责取得原始退出状态。"""
        _require((CGROUPS / "cgroup.controllers").is_file(), "缺少请求的 cgroup v2 增强")
        return [
            RUN,
            "--user",
            "--quiet",
            "--collect",
            "--wait",
            "--service-type=exec",
            f"--unit={self.name}",
            f"--working-directory={root}",
            *(f"--setenv={key}={value}" for key, value in env.items()),
            "--property=ExitType=main",
            "--property=KillMode=control-group",
            "--property=KillSignal=SIGKILL",
            "--property=SendSIGKILL=yes",
            "--property=TimeoutStopSec=2s",
            f"--property=RuntimeMaxSec={self.runtime}s",
            "--property=Restart=no",
            "--property=Delegate=no",
            "--property=RemainAfterExit=no",
            "--property=StandardOutput=null",
            "--property=StandardError=null",
            "--",
            *launcher,
        ]

    def verify(self, invocation: str) -> tuple[int, Path]:
        """核对本次启动器所属临时单元的策略和调用标识。"""
        keys = [
            *POLICY,
            "Id",
            "MainPID",
            "ControlGroup",
            "InvocationID",
            "RuntimeMaxUSec",
            "ActiveState",
        ]
        raw = _call(CONTROL, "--user", "show", self.name, "--property=" + ",".join(keys))
        info = dict(line.split("=", 1) for line in raw.splitlines())
        group = _validate(self.name, self.runtime, info)
        _require(info["InvocationID"] == invocation, "临时单元调用身份不符")
        _require(
            "populated 1" in (group / "cgroup.events").read_text().splitlines(), "控制组未生效"
        )
        return int(info["MainPID"]), group
