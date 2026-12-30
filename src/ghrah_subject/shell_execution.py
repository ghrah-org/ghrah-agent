# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""在 Workspace 授权与受限进程之间协调 Shell 审批、启动和回执。"""

import asyncio
import hashlib
import json
import math
import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from time import time

from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault, ProviderResult

from .sandbox import (
    Availability,
    PlanChangedError,
    PreparedProcess,
    ProcessReport,
    ProcessSandbox,
    ProcessSpec,
    RunControl,
    SandboxUnavailable,
)
from .shell_scope import CommandPaths
from .storage import SubjectError
from .validation import request_key, text
from .workspace_ability import LEGACY_SHELL, SHELL
from .workspace_policy import Scope
from .workspace_runs import WorkspaceRuns

DEFAULT_TIMEOUT = 300
OUTPUT_LIMIT = 1536

type Instance = tuple[str, str, str]


@dataclass(frozen=True, slots=True)
class ShellRequest:
    """来自受信调用的身份和原始命令，不向进程后端传递业务身份。"""

    owner: str
    project_id: str
    agent_id: str
    instance_id: str
    command: str
    working_dir: str | None = None
    personal_scope: Callable[[], Scope] | None = None
    branch_id: str | None = None
    workspace_mode: bool = False
    extra_read_dir: str | None = None
    extra_write_dir: str | None = None

    @property
    def key(self) -> Instance:
        """返回撤回操作使用的精确运行实例。"""
        return self.project_id, self.agent_id, self.instance_id


def _plan_view(base: dict, scope: Scope, spec: ProcessSpec, plan: PreparedProcess) -> dict:
    # 后端可消除冗余根，但不得更改程序、目录或授权范围。
    for requested, effective in ((spec.read, plan.read), (spec.write, plan.write)):
        if not set(effective) <= set(requested) or any(
            not any(root.is_relative_to(parent) for parent in effective) for root in requested
        ):
            raise PlanChangedError("沙箱计划与授权范围不符")
    expected_dirs = {spec.cwd, *plan.read, *plan.write}
    if (
        plan.spec != spec
        or plan.backend != base["backend"]
        or len(plan.directory_ids) != len(expected_dirs)
        or set(dict(plan.directory_ids)) != expected_dirs
    ):
        raise PlanChangedError("沙箱计划与请求不符")
    workspace_mode = base.get("tool_version") == SHELL.version
    preview = {
        **base,
        "decision": "allow",
        "cwd": str(spec.cwd),
        "read_roots": list(map(str, plan.read)),
        "write_roots": list(map(str, plan.write)),
        "runtime_read_paths": list(plan.runtime_read_paths),
        "private_tmp": plan.private_tmp,
        "requires_approval": not workspace_mode or scope.shell_extension is not None,
        "timeout_ms": math.ceil(spec.timeout * 1000),
    }
    # 保留既有固定解释器的 v3 摘要，允许升级前的待审批命令跨实例复核。
    evidence = {key: value for key, value in preview.items() if key != "instance_id"} | {
        "command_sha256": hashlib.sha256(spec.argv[-1].encode()).hexdigest(),
        "directory_ids": {str(path): identity for path, identity in plan.directory_ids},
        "runtime_mounts": plan.policy_evidence,
        "version": 3,
        "workspace_id": scope.workspace_id,
    }
    if workspace_mode:
        evidence["excluded_sha256"] = hashlib.sha256(
            json.dumps(sorted(map(str, spec.excluded))).encode()
        ).hexdigest()
        if scope.shell_extension:
            access, directory = scope.shell_extension
            if len(str(directory)) > 460:
                raise SubjectError("INVALID_ARGUMENT", "额外目录过长，无法完整显示授权理由")
            preview["reason"] = f"本次命令需要额外{access}访问目录 {directory}"
            evidence["extension"] = (access, str(directory))
    if scope.personal_grant:
        evidence["personal_grant"] = scope.personal_grant
    if plan.backend != "bubblewrap":
        if (
            not plan.engine_version
            or not re.fullmatch("[0-9a-f]{64}", plan.artifact_sha256)
            or not plan.ipc_policy
            or not plan.policy_evidence
            or len(dict(plan.environment)) != len(plan.environment)
        ):
            raise SandboxUnavailable("隔离后端缺少明确的制品、环境或策略证据")
        evidence.update(
            version=4,
            tool=(SHELL.package, base.get("tool_version", LEGACY_SHELL.version), SHELL.member),
            program=spec.argv[:-1],
            excluded=sorted(map(str, spec.excluded)),
            max_output_bytes=spec.max_output_bytes,
            engine_version=plan.engine_version,
            artifact_sha256=plan.artifact_sha256,
            environment=sorted(plan.environment),
            ipc_policy=plan.ipc_policy,
        )
    encoded = json.dumps(evidence, sort_keys=True, ensure_ascii=False).encode()
    if len(encoded) > 8000:
        raise SubjectError("WORKSPACE_SCOPE_TOO_LARGE", "Shell 路径范围超过回执大小上限")
    return {**preview, "plan_id": hashlib.sha256(encoded).hexdigest()}


def _reason(exc: Exception) -> str:
    if isinstance(exc, SubjectError):
        if exc.code in ("INVALID_ARGUMENT", "STALE_AGENT_RUN"):
            raise exc
        return exc.code
    if isinstance(exc, SandboxUnavailable):
        return "SANDBOX_UNAVAILABLE"
    if isinstance(exc, PlanChangedError):
        return "WORKSPACE_PLAN_CHANGED"
    return "INVALID_MOUNTS"


def _denied(base: dict, exc: Exception) -> dict:
    return {
        **base,
        "decision": "deny",
        "reason": {"code": _reason(exc), "message": str(exc)},
    }


def _result(view: dict, call_id: str, report: ProcessReport) -> ProviderResult:
    if not report.started:
        raise ProviderFault("SANDBOX_START_FAILED", report.stderr, effect="NO_EFFECT")
    actual = {
        name: view[name]
        for name in (
            "cwd",
            "read_roots",
            "write_roots",
            "runtime_read_paths",
            "private_tmp",
            "network",
        )
    }
    outcome = (
        "timed_out"
        if report.timed_out
        else ("completed" if report.exit_code == 0 else "command_failed")
    )
    return ProviderResult(
        {
            "project_id": view["project_id"],
            "agent_id": view["agent_id"],
            "instance_id": view["instance_id"],
            "call_id": call_id,
            "backend": report.backend,
            "plan_id": view["plan_id"],
            "started": True,
            "actual": actual,
            "outcome": outcome,
            "exit_code": report.exit_code,
            "stdout": report.stdout,
            "stderr": report.stderr,
            "timed_out": report.timed_out,
        },
        "EFFECT_OCCURRED",
    )


@dataclass(slots=True)
class _ActiveShell:
    branch: str | None
    control: RunControl | None = None


class ShellCoordinator:
    """按原调用重新试算，只有当前运行实例能启动已批准的计划。"""

    def __init__(self, runs: WorkspaceRuns, sandbox: ProcessSandbox, timeout: float) -> None:
        if (
            type(timeout) not in (int, float)
            or not math.isfinite(timeout)
            or not 0 < timeout <= 300
        ):
            raise ValueError("workspace_shell_timeout_seconds 须在 0 到 300 秒之间")
        self._runs = runs
        self._sandbox = sandbox
        self._timeout = timeout
        self._active: dict[Instance, dict[asyncio.Task, _ActiveShell]] = {}

    async def probe(self) -> Availability:
        """仅用于装配提示，实际执行仍要再次准备沙箱。"""
        return await self._sandbox.probe()

    def _base(self, request: ShellRequest) -> dict:
        text(request.command, 8192)
        if len(request.command.encode("utf-8")) > 8192:
            raise SubjectError("INVALID_ARGUMENT", "Shell 命令超过长度限制")
        self._runs.require(request.owner, *request.key)
        return {
            "project_id": request.project_id,
            "agent_id": request.agent_id,
            "instance_id": request.instance_id,
            "backend": self._sandbox.backend,
            "network": "disabled",
            **({"tool_version": SHELL.version} if request.workspace_mode else {}),
        }

    def _scope(self, request: ShellRequest) -> Scope:
        paths = CommandPaths(request.working_dir, request.extra_read_dir, request.extra_write_dir)
        if request.personal_scope is not None or request.branch_id is not None:
            if not request.branch_id or request.personal_scope is None:
                raise SubjectError("ACCESS_DENIED", "缺少私聊授权范围")
            self._runs.require(request.owner, *request.key)
            scope = request.personal_scope()
            if not scope.personal_grant:
                raise SubjectError("ACCESS_DENIED", "缺少私聊投递凭据")
            if request.workspace_mode:
                return self._runs.command_scope(request.project_id, scope, paths)
            return scope
        if request.workspace_mode:
            return self._runs.scope(request.owner, *request.key, command_paths=paths)
        return self._runs.scope(request.owner, *request.key, request.working_dir)

    def _spec(self, request: ShellRequest, scope: Scope) -> ProcessSpec:
        return ProcessSpec(
            argv=(*self._sandbox.shell_program, request.command),
            cwd=scope.cwd,
            read=scope.read,
            write=scope.write,
            excluded=scope.excluded,
            timeout=self._timeout,
            max_output_bytes=OUTPUT_LIMIT,
        )

    def preview(self, request: ShellRequest) -> dict:
        """兼容本地同步试算，异步宿主调用统一使用 plan。"""
        base = self._base(request)
        try:
            scope = self._scope(request)
            spec = self._spec(request, scope)
            prepare = getattr(self._sandbox, "prepare_now", None)
            if prepare is None:
                raise SandboxUnavailable("当前沙箱仅支持异步试算")
            return _plan_view(base, scope, spec, prepare(spec))
        except (ValueError, OSError, SandboxUnavailable) as exc:
            return _denied(base, exc)

    @contextmanager
    def _track(self, request: ShellRequest) -> Iterator[_ActiveShell]:
        task = asyncio.current_task()
        assert task is not None
        active = self._active.setdefault(request.key, {})
        active[task] = current = _ActiveShell(request.branch_id)
        try:
            yield current
        finally:
            del active[task]
            if not active:
                self._active.pop(request.key, None)

    async def _cancel(self, tasks: dict[asyncio.Task, _ActiveShell]) -> None:
        for task, active in tasks.items():
            if active.control is not None:
                active.control.stop()
            elif not task.cancelling():
                task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def stop(self, key: Instance) -> None:
        """停止该实例尚在准备和执行的任务，等待平台完成清理。"""
        await self._cancel(self._active.get(key, {}).copy())

    async def stop_branch(self, project: str, agent: str, branch: str) -> None:
        """撤销私聊目录时只停止该分支，不中断同一助手的其他对话。"""
        await self._cancel(
            {
                task: active
                for key, tasks in self._active.items()
                if key[:2] == (project, agent)
                for task, active in tasks.items()
                if active.branch == branch
            }
        )

    async def _prepare(
        self, request: ShellRequest, base: dict
    ) -> tuple[dict, Scope, PreparedProcess]:
        scope = self._scope(request)
        spec = self._spec(request, scope)
        plan = await self._sandbox.prepare(spec)
        if self._scope(request) != scope:
            raise PlanChangedError("执行范围已改变，请重新试算")
        return _plan_view(base, scope, spec, plan), scope, plan

    async def plan(self, request: ShellRequest) -> dict:
        """生成审批视图，等待用户期间不保留沙箱资源。"""
        base = self._base(request)
        with self._track(request):
            try:
                view, _, _ = await self._prepare(request, base)
                return view
            except (ValueError, OSError, SandboxUnavailable) as exc:
                return _denied(base, exc)

    async def execute(
        self,
        request: ShellRequest,
        *,
        call_id: str,
        plan_id: str,
        expires_at: int | None,
        direct: bool = False,
        authorize: Callable[[], None] | None = None,
    ) -> ProviderResult:
        """重新计算计划，绑定一次启动确认，按执行证据返回原 Shell 回执。"""
        request_key(call_id)
        if type(direct) is not bool or not isinstance(plan_id, str):
            raise SubjectError("INVALID_ARGUMENT", "Shell 计划凭据无效")
        if direct and (expires_at is not None or not request.workspace_mode):
            raise SubjectError("ACCESS_DENIED", "当前命令不能使用直接执行凭据")
        if not direct and type(expires_at) is not int:
            raise SubjectError("INVALID_ARGUMENT", "Shell 审批凭据无效")
        base = self._base(request)
        with self._track(request) as active:
            try:
                view, scope, plan = await self._prepare(request, base)
            except (ValueError, OSError, SandboxUnavailable) as exc:
                raise ProviderFault(_reason(exc), str(exc), effect="NO_EFFECT") from exc
            if direct == view["requires_approval"]:
                raise ProviderFault(
                    "ACCESS_DENIED", "执行凭据与命令权限范围不符", effect="NO_EFFECT"
                )
            if plan_id != view["plan_id"]:
                raise ProviderFault(
                    "WORKSPACE_PLAN_CHANGED",
                    "执行范围已改变，请重新试算",
                    effect="NO_EFFECT",
                )
            if expires_at is not None and expires_at <= time():
                raise ProviderFault("APPROVAL_EXPIRED", "Shell 审批已经到期", effect="NO_EFFECT")

            def confirm(actual: PreparedProcess) -> None:
                if authorize is not None:
                    authorize()
                if actual != plan or self._scope(request) != scope:
                    raise PlanChangedError("执行范围已改变，请重新试算")
                if expires_at is not None and expires_at <= time():
                    raise ProviderFault(
                        "APPROVAL_EXPIRED", "Shell 审批已经到期", effect="NO_EFFECT"
                    )

            active.control = control = RunControl(
                call_id, asyncio.get_running_loop().time() + self._timeout, confirm, plan_id=plan_id
            )
            try:
                report = await self._sandbox.run(plan, control)
                if (
                    report.backend != plan.backend
                    or report.cleanup != "reaped"
                    or (report.started and not control.confirmed)
                ):
                    raise RuntimeError("无法核验沙箱启动证据")
            except (OSError, RuntimeError, ValueError) as exc:
                if not control.confirmed:
                    if isinstance(exc, (CoreError, SubjectError)):
                        raise ProviderFault(exc.code, str(exc), effect="NO_EFFECT") from exc
                    if isinstance(exc, (PlanChangedError, SandboxUnavailable)):
                        raise ProviderFault(_reason(exc), str(exc), effect="NO_EFFECT") from exc
                    if isinstance(exc, TimeoutError):
                        raise ProviderFault(
                            "SANDBOX_START_FAILED", str(exc), effect="NO_EFFECT"
                        ) from exc
                raise ProviderFault("TOOL_EFFECT_UNKNOWN", "未能确认 Shell 执行结果") from exc
            return _result(view, call_id, report)
