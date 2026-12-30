# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""按实例显式启用的 Windows PowerShell 7 兼容后端。"""

import asyncio
import hashlib
import json
import math
import os
import re
import subprocess
from pathlib import Path

from . import (
    Availability,
    PlanChangedError,
    PreparedProcess,
    ProcessReport,
    ProcessSandbox,
    ProcessSpec,
    RunControl,
    SandboxUnavailable,
    UnavailableSandbox,
)

BACKEND = "mxc-windows-pwsh-compat"
PROGRAM = (
    r"C:\Program Files\PowerShell\7\pwsh.exe",
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
)
ENGINE = "1.3.0"


def digest(path: Path) -> str:
    """计算已选定的本机执行程序摘要。"""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _output(record: dict, channel: str, limit: int) -> str:
    value = record[channel]
    if record[channel + "_truncated"]:
        value += f"\n[truncated at {limit} bytes]"
    return value


def _pins(directory: Path) -> tuple[str, str]:
    config = directory / "compat.json"
    if directory.is_symlink() or directory.is_junction() or config.is_symlink():
        raise SandboxUnavailable("兼容模式配置不能经过链接")
    with config.open("rb") as stream:
        raw = stream.read(1025)
    if len(raw) > 1024:
        raise SandboxUnavailable("兼容模式配置过长")
    value = json.loads(raw)
    if (
        not isinstance(value, dict)
        or set(value) != {"mode", "helper_sha256", "pwsh_sha256"}
        or value["mode"] != BACKEND
        or any(
            not isinstance(value[key], str) or not re.fullmatch("[0-9a-f]{64}", value[key])
            for key in ("helper_sha256", "pwsh_sha256")
        )
    ):
        raise SandboxUnavailable("兼容模式配置无效")
    return value["helper_sha256"], value["pwsh_sha256"]


def configured_backend(data_dir: Path | None) -> ProcessSandbox:
    """仅从实例受保护目录取得选择与摘要，缺失或不完整时保留文件工具。"""
    if data_dir is not None:
        directory = data_dir / "windows-shell"
        try:
            return WindowsMxcSandbox(directory, *_pins(directory))
        except FileNotFoundError:
            pass
        except ValueError, OSError, SandboxUnavailable, RecursionError:
            return UnavailableSandbox("Windows MXC 配置无效，PowerShell 已停用")
    return UnavailableSandbox("Windows MXC 的 PowerShell 兼容模式未启用")


def _identity(path: Path) -> tuple[int, int]:
    from .. import fs_windows

    if not path.is_absolute() or path.parent == path or ".." in path.parts:
        raise SandboxUnavailable("只支持本机盘符下的独立工作目录")
    with fs_windows.drive(path):
        for item in (path, *path.parents):
            if item.lstat().st_file_attributes & 0x400:
                raise SandboxUnavailable("MXC 目录中不能包含重解析点")
        info = path.stat()
        if not info.st_ino or not path.is_dir() or str(path.resolve(strict=True)) != str(path):
            raise SandboxUnavailable("无法核对目录身份，请使用规范路径")
        return info.st_dev, info.st_ino


def _denied(excluded: tuple[Path, ...]) -> tuple[str, ...]:
    # 仅为实际存在的本机保护对象建立 MXC 拒绝项，重叠授权另在宿主无条件拒绝。
    result = set()
    for path in excluded:
        if not path.is_absolute():
            continue
        if len(path.drive) != 2 or not path.drive.endswith(":"):
            raise SandboxUnavailable("无法在 MXC 映射非本机保护路径")
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if info.st_file_attributes & 0x400:
            raise SandboxUnavailable("受保护目录不能经过重解析点")
        result.add(str(path))
    return tuple(sorted(result))


class WindowsMxcSandbox:
    """启动器、解释器及其摘要由实例管理员在工作区之外固定。"""

    backend = BACKEND
    shell_program = PROGRAM

    def __init__(self, directory: Path, helper_sha256: str, powershell_sha256: str) -> None:
        self.helper = directory / "workspace.exe"
        self.helper_sha256 = helper_sha256
        self.powershell_sha256 = powershell_sha256

    def _verify(self) -> None:
        if os.name != "nt" or not self.helper.is_absolute():
            raise SandboxUnavailable("当前没有可用的 Windows MXC 制品")
        try:
            pins = _pins(self.helper.parent)
            if (
                pins == (self.helper_sha256, self.powershell_sha256)
                and not self.helper.is_symlink()
                and digest(self.helper) == self.helper_sha256
                and digest(Path(PROGRAM[0])) == self.powershell_sha256
            ):
                return
        except (OSError, ValueError, RecursionError) as exc:
            raise SandboxUnavailable("Windows MXC 配置或 PowerShell 7 不可用") from exc
        raise SandboxUnavailable("MXC 或 PowerShell 的制品摘要不匹配")

    async def probe(self) -> Availability:
        """核验本机程序。具体容器探测在启动确认之前完成。"""
        try:
            self._verify()
        except (OSError, SandboxUnavailable) as error:
            return Availability(BACKEND, False, str(error))
        return Availability(BACKEND, True)

    def prepare_now(self, spec: ProcessSpec) -> PreparedProcess:
        """复核全部目录、解释器和受限环境，写根必须在读根内。"""
        self._verify()
        cwd = spec.cwd
        if (
            spec.argv[:-1] != PROGRAM
            or not spec.argv[-1]
            or "\0" in spec.argv[-1]
            or spec.network != "disabled"
            or spec.timeout > 300
            or spec.max_output_bytes > 4096
            or not any(cwd.is_relative_to(p) for p in spec.read)
            or any(not any(w.is_relative_to(r) for r in spec.read) for w in spec.write)
        ):
            raise SandboxUnavailable("PowerShell 命令、网络、时限或读写范围无效")
        runtime = Path(PROGRAM[0]).parent
        protected = (*spec.excluded, self.helper.parent)
        if any(
            p.is_relative_to(root) or root.is_relative_to(p)
            for root in spec.read
            for p in (*protected, runtime)
        ):
            raise SandboxUnavailable("授权根与受保护目录重叠")
        denied = _denied(protected)
        roots = dict.fromkeys((cwd, *spec.read, *spec.write))
        return PreparedProcess(
            spec,
            BACKEND,
            spec.read,
            spec.write,
            tuple((p, _identity(p)) for p in roots),
            (str(runtime),),
            "<private>",
            (
                ("pwsh-compat", "private-desktop", "clipboard-none", "no-input", "base-container"),
                ("pwsh-sha256", self.powershell_sha256),
                ("protocol", "workspace-v2"),
                ("deny", *denied),
            ),
            ENGINE,
            self.helper_sha256,
            (
                ("SystemRoot", r"C:\Windows"),
                ("TEMP", "<private>"),
                ("TMP", "<private>"),
                ("LOCALAPPDATA", "<private>"),
                ("POWERSHELL_TELEMETRY_OPTOUT", "1"),
            ),
            "processcontainer-default",
        )

    async def prepare(self, spec: ProcessSpec) -> PreparedProcess:
        """审批前及启动前独立核验授权。"""
        return self.prepare_now(spec)

    async def run(self, plan: PreparedProcess, control: RunControl) -> ProcessReport:
        """只在辅助程序持有目录并回送本轮标识后发出一次启动确认。"""
        spec = plan.spec
        if not control.plan_id or self.prepare_now(spec) != plan:
            raise PlanChangedError("Windows 命令计划已变化")
        ident = control.plan_id
        args = {
            "id": ident,
            "command_line": subprocess.list2cmdline(spec.argv),
            "cwd": str(spec.cwd),
            "read": [str(p) for p in spec.read if p not in spec.write],
            "write": list(map(str, spec.write)),
            "deny": list({row[0]: row[1:] for row in plan.policy_evidence}["deny"]),
            "timeout_ms": math.ceil(spec.timeout * 1000),
            "limit": spec.max_output_bytes,
        }
        proc = await asyncio.create_subprocess_exec(
            self.helper,
            cwd=self.helper.parent,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        assert proc.stdin and proc.stdout
        try:
            async with asyncio.timeout_at(control.deadline):
                proc.stdin.write(json.dumps(args).encode() + b"\n")
                await proc.stdin.drain()
                line = await proc.stdout.readline()
                if not line or json.loads(line) != {
                    "ready": "pwsh-compat",
                    "version": 5,
                    **args,
                }:
                    raise SandboxUnavailable("Windows MXC 未确认工作区或兼容策略")
                control.confirm_start(self.prepare_now(spec))
                proc.stdin.write(b"G")
                await proc.stdin.drain()
            async with asyncio.timeout_at(control.deadline + 5):
                record = await proc.stdout.readline()
                if not record or await proc.wait() != 0 or await proc.stdout.read(1):
                    raise RuntimeError("Windows MXC 执行终态不完整")
                result = json.loads(record)
                if (
                    not isinstance(result, dict)
                    or result.get("id") != ident
                    or result.get("cleanup") != "reaped"
                    or type(result.get("exit_code")) is not int
                    or any(
                        type(result.get(k)) is not bool
                        for k in ("timed_out", "stdout_truncated", "stderr_truncated")
                    )
                    or any(not isinstance(result.get(k), str) for k in ("stdout", "stderr"))
                ):
                    raise RuntimeError("Windows MXC 回执与审批不符")
                return ProcessReport(
                    BACKEND,
                    True,
                    result["exit_code"],
                    _output(result, "stdout", spec.max_output_bytes),
                    _output(result, "stderr", spec.max_output_bytes),
                    "reaped",
                    result["timed_out"],
                    result["stdout_truncated"],
                    result["stderr_truncated"],
                )
        finally:
            proc.stdin.close()
            try:
                await asyncio.wait_for(proc.wait(), 4)
            except TimeoutError:
                proc.kill()
                await proc.wait()
                raise RuntimeError("无法确认 MXC 进程树已退出") from None
