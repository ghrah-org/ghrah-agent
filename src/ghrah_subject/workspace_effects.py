"""Workspace 文件操作与受管 Shell 的运行绑定和回执。"""

import asyncio
from collections.abc import Callable

from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah_kernel.provider import ProviderResult

from .fs_tools import WorkspaceFileScope, read
from .sandbox import ProcessSandbox, default_sandbox
from .shell_execution import DEFAULT_TIMEOUT, ShellCoordinator, ShellRequest
from .storage import SubjectError
from .validation import request_key
from .workspace_file_write import file_edit, file_write
from .workspace_runs import WorkspaceRuns


def shell_result(command: str, result: dict) -> dict:
    """投影 Shell 输出和 Subject 的实际执行证据。"""
    return {
        "exit_code": result.get("exit_code", -1),
        "stdout": result.get("stdout", ""),
        "stderr": result.get("stderr", result.get("reason", {}).get("message", "")),
        "timed_out": result.get("timed_out", False),
        "command": command,
        "working_dir": (result.get("actual") or {}).get("cwd", ""),
        "receipt": {
            key: value
            for key, value in result.items()
            if key
            not in {
                "exit_code",
                "stdout",
                "stderr",
                "timed_out",
            }
        },
    }


class WorkspaceEffects:
    """为受信 Agent 宿主提供不产生效果的权限试算和执行。"""

    def __init__(
        self,
        runs: WorkspaceRuns,
        timeout: float = DEFAULT_TIMEOUT,
        *,
        sandbox: ProcessSandbox | None = None,
    ) -> None:
        self._runs = runs
        self.shell = ShellCoordinator(
            runs, default_sandbox() if sandbox is None else sandbox, timeout
        )

    def prepare(self, owner: str, *, project_id: str, agent_id: str, instance_id: str) -> None:
        """按调用者与当前 Agent 实例准备 Workspace。"""
        self._runs.prepare(owner, project_id=project_id, agent_id=agent_id, instance_id=instance_id)

    def read_file_tool(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        member: str,
        arguments: dict,
    ) -> dict:
        """在持有当前工作区授权的 Subject 进程内完成只读文件操作。"""
        return read(self._file_scope(owner, project_id, agent_id, instance_id), member, arguments)

    async def read_file_page(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        member: str,
        arguments: dict,
        paged: bool,
        version: str | None = None,
    ) -> dict:
        """在工作线程执行读取，交付前重新核对运行绑定和有效授权。"""
        identity = owner, project_id, agent_id, instance_id
        scope = self._file_scope(*identity, version=version)
        value = await asyncio.to_thread(read, scope, member, arguments, paged=paged)
        if self._file_scope(*identity, version=version) != scope:
            raise SubjectError("ACCESS_DENIED", "执行期间 Workspace 文件授权已改变")
        return value

    def preview(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        working_dir: str | None = None,
        command: str,
    ) -> dict:
        """返回预计挂载范围与计划标识，供审批和执行复核。"""
        return self.shell.preview(
            ShellRequest(owner, project_id, agent_id, instance_id, command, working_dir)
        )

    def file_write_plan(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        version: str | None = None,
    ) -> ProviderResult:
        """生成 Room 审批所用的写入计划。"""
        scope = self._file_scope(owner, project_id, agent_id, instance_id, version, arguments)
        return file_write(scope, arguments)

    def file_write_ruling(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        version: str | None = None,
    ) -> dict:
        """在同一份运行范围内核对写入并返回无效果裁定。"""
        scope = self._file_scope(owner, project_id, agent_id, instance_id, version, arguments)
        return file_write(scope, arguments, ruling=True).value

    def file_create_direct(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        plan: DirectPlan,
        version: str | None = None,
    ) -> ProviderResult:
        """只在当前写根已允许新建且目标仍未出现时发布。"""
        return file_write(
            self._file_scope(owner, project_id, agent_id, instance_id, version, arguments),
            arguments,
            approval=plan,
        )

    def file_write_execute(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        plan_id: str,
        expires_at: int,
        version: str | None = None,
    ) -> ProviderResult:
        """按批准计划写入，同步复核当前 Subject 授权。"""
        if not isinstance(plan_id, str) or len(plan_id) != 64 or type(expires_at) is not int:
            raise SubjectError("INVALID_ARGUMENT", "写入审批凭据无效")
        return file_write(
            self._file_scope(owner, project_id, agent_id, instance_id, version, arguments),
            arguments,
            approval=(plan_id, expires_at),
        )

    def file_edit_plan(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        version: str | None = None,
    ) -> ProviderResult:
        """生成 Room 审批所用的局部修改计划。"""
        return file_edit(
            self._file_scope(owner, project_id, agent_id, instance_id, version, arguments),
            arguments,
        )

    def file_edit_execute(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        arguments: dict,
        plan_id: str,
        expires_at: int,
        version: str | None = None,
    ) -> ProviderResult:
        """按批准计划原子替换片段，同步复核当前 Subject 授权。"""
        if not isinstance(plan_id, str) or len(plan_id) != 64 or type(expires_at) is not int:
            raise SubjectError("INVALID_ARGUMENT", "写入审批凭据无效")
        return file_edit(
            self._file_scope(owner, project_id, agent_id, instance_id, version, arguments),
            arguments,
            approval=(plan_id, expires_at),
        )

    def _file_scope(
        self,
        owner: str,
        project: str,
        agent: str,
        instance: str,
        version: str | None = None,
        write: dict | None = None,
    ) -> WorkspaceFileScope:
        target = write.get("file_path") if isinstance(write, dict) else None
        scope = self._runs.scope(owner, project, agent, instance, files=True, write_target=target)
        binding = (project, scope.workspace_id, agent)
        if version is not None:
            binding += (version,)
        if scope.policy_revision is not None:
            binding += (str(scope.policy_revision),)
        return WorkspaceFileScope(
            scope.cwd,
            scope.read,
            scope.write,
            (owner, project, agent, instance),
            binding,
            scope.read_only,
            scope.direct_create,
            excluded=scope.excluded if scope.policy_revision is not None else (),
            blocked_writes=scope.blocked_writes,
        )

    async def stop(
        self, owner: str, *, project_id: str, agent_id: str, instance_id: str
    ) -> ProviderResult:
        """撤销运行绑定并收束其尚未结束的沙箱进程。"""
        stopped = self._runs.stop(
            owner, project_id=project_id, agent_id=agent_id, instance_id=instance_id
        )
        await self.shell.stop((project_id, agent_id, instance_id))
        return ProviderResult(stopped.value, "EFFECT_OCCURRED")

    async def withdraw(self, arguments: dict) -> ProviderResult:
        """由受信 Init 回收已撤回进程的绑定，处理 Core 宿主先退出的情况。"""
        if not {"project_id", "agent_id", "instance_id"} <= arguments.keys():
            return ProviderResult({}, "NO_EFFECT")
        identity = {
            key: request_key(arguments[key]) for key in ("project_id", "agent_id", "instance_id")
        }
        owner = self._runs.owner_for(**identity)
        return await self.stop(owner, **identity) if owner else ProviderResult({}, "NO_EFFECT")

    async def execute(
        self,
        owner: str,
        *,
        project_id: str,
        agent_id: str,
        instance_id: str,
        call_id: str,
        plan_id: str,
        command: str,
        working_dir: str | None = None,
        expires_at: int,
        authorize: Callable[[], None] | None = None,
    ) -> ProviderResult:
        """按批准的命令与工作目录交给 Shell 协调器复核并执行。"""
        return await self.shell.execute(
            ShellRequest(owner, project_id, agent_id, instance_id, command, working_dir),
            call_id=call_id,
            plan_id=plan_id,
            expires_at=expires_at,
            authorize=authorize,
        )
