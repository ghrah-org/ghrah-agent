# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Agent 内部的一次性进程隔离契约。调用方持有授权，后端只落实执行边界。"""

import asyncio
import math
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol


class SandboxUnavailable(RuntimeError):
    """目标隔离能力不可用，不能改用宿主执行。"""


class PlanChangedError(ValueError):
    """启动前确认实际执行对象与批准计划不同。"""


@dataclass(frozen=True, slots=True)
class Availability:
    """当前后端的静态探测结果，不代表可以启动某一次调用。"""

    backend: str
    available: bool
    reason: str = ""


@dataclass(frozen=True, slots=True)
class ProcessSpec:
    """受信程序及完整参数，目录只取自本次授权。首版固定禁网和私有临时空间。"""

    argv: tuple[str, ...]
    cwd: Path
    read: tuple[Path, ...]
    write: tuple[Path, ...]
    excluded: tuple[Path, ...]
    timeout: float
    max_output_bytes: int
    network: Literal["disabled"] = "disabled"

    def __post_init__(self) -> None:
        if not math.isfinite(self.timeout) or self.timeout <= 0:
            raise ValueError("沙箱执行时限须为正数")
        if type(self.max_output_bytes) is not int or self.max_output_bytes < 0:
            raise ValueError("沙箱输出上限须为非负整数")


@dataclass(frozen=True, slots=True)
class PreparedProcess:
    """不持有句柄的有效计划。策略证据由后端提供，调用方只将其绑定到审批。"""

    spec: ProcessSpec
    backend: str
    read: tuple[Path, ...]
    write: tuple[Path, ...]
    directory_ids: tuple[tuple[Path, tuple[int, int]], ...]
    runtime_read_paths: tuple[str, ...]
    private_tmp: str
    policy_evidence: tuple[tuple[str, ...], ...]
    # 原有 Bubblewrap 的 v3 计划保留原样。新实现须声明实际引擎与运行策略。
    engine_version: str = ""
    artifact_sha256: str = ""
    environment: tuple[tuple[str, str], ...] = ()
    ipc_policy: str = ""


@dataclass(frozen=True, slots=True)
class ProcessReport:
    """一次启动的观测结果。缺少可信回执时后端抛出异常，不伪造未启动。"""

    backend: str
    started: bool
    exit_code: int
    stdout: str
    stderr: str
    cleanup: Literal["reaped", "unknown"]
    timed_out: bool = False
    stdout_truncated: bool = False
    stderr_truncated: bool = False


class RunControl:
    """只在本次调用期间有效。停止与外层取消都交由同一个任务收束。"""

    def __init__(
        self,
        call_id: str,
        deadline: float,
        confirm: Callable[[PreparedProcess], None],
        *,
        plan_id: str = "",
    ) -> None:
        task = asyncio.current_task()
        if task is None:
            raise RuntimeError("执行控制须绑定到当前任务")
        self.task = task
        self.call_id = call_id
        self.plan_id = plan_id
        self.deadline = deadline
        self._confirm: Callable[[PreparedProcess], None] | None = confirm
        self._confirmed = False

    @property
    def confirmed(self) -> bool:
        """是否已通过最后一次启动复核。"""
        return self._confirmed

    def confirm_start(self, plan: PreparedProcess) -> None:
        """在交付进程启动前调用一次，失败不得继续。"""
        confirm, self._confirm = self._confirm, None
        if confirm is None:
            raise RuntimeError("不可重复启动")
        if self.task.cancelling():
            raise asyncio.CancelledError
        if asyncio.get_running_loop().time() >= self.deadline:
            raise TimeoutError("进程启动已超时")
        confirm(plan)
        self._confirmed = True

    def stop(self) -> None:
        """请求停止一次，避免重复取消打断清理。"""
        if not self.task.cancelling():
            self.task.cancel()


class ProcessSandbox(Protocol):
    """宿主内部装配的固定后端，接口不接受工具调用者提供的平台配置。"""

    @property
    def shell_program(self) -> tuple[str, ...]:
        """由受信后端固定解释器和参数，最后一项由宿主追加原命令。"""
        ...

    @property
    def backend(self) -> str:
        """返回选定的实现标识。"""
        ...

    async def probe(self) -> Availability:
        """只检查宿主支持情况。"""
        ...

    async def prepare(self, spec: ProcessSpec) -> PreparedProcess:
        """无效果试算，不启动工作负载。"""
        ...

    async def run(self, plan: PreparedProcess, control: RunControl) -> ProcessReport:
        """核对计划并确认启动，取消或超时时先回收进程。"""
        ...


class UnavailableSandbox:
    """阻止未通过平台验收的实现进入计划、审批和运行阶段。"""

    backend = "unavailable"
    shell_program = ()

    def __init__(self, reason: str) -> None:
        self.reason = reason

    async def probe(self) -> Availability:
        """提供当前平台的拒绝原因。"""
        return Availability(self.backend, False, self.reason)

    def prepare_now(self, spec: ProcessSpec) -> PreparedProcess:
        """拒绝本地试算，不解析其他平台的挂载。"""
        raise SandboxUnavailable(self.reason)

    async def prepare(self, spec: ProcessSpec) -> PreparedProcess:
        """拒绝生成可批准的计划。"""
        raise SandboxUnavailable(self.reason)

    async def run(self, plan: PreparedProcess, control: RunControl) -> ProcessReport:
        """拒绝执行从其他平台恢复的计划。"""
        raise SandboxUnavailable(self.reason)


def default_sandbox(data_dir: Path | None = None) -> ProcessSandbox:
    """按服务实例选择后端，工具调用和工作区内容不能修改选择结果。"""
    if sys.platform == "win32":
        from .mxc_windows import configured_backend

        return configured_backend(data_dir)
    if sys.platform != "linux":
        return UnavailableSandbox("当前平台暂无可用的 Shell 隔离后端，未执行命令")
    from ..linux_sandbox import BubblewrapSandbox

    return BubblewrapSandbox()
