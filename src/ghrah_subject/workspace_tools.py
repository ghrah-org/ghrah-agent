"""为 Subject 的共用执行端口装配 Workspace 与受管 Shell。"""

from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

from ghrah.legacy.ability.host import HostCall, HostOffer
from ghrah.legacy.ability.records import JsonValue, ToolRef, encode_tool_json
from ghrah.legacy.agents.entity.tool_approval import ApprovedPlan, DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.kernel_client import KernelClient
from ghrah_kernel.provider import ProviderFault

from .ability_hosts import HostRegistration, SubjectHosts
from .agent_access import ProjectAgentAccess
from .personal_workspace import PersonalWorkspace
from .shell_execution import ShellRequest
from .storage import SubjectError
from .workspace_ability import (
    BUNDLED_REFS,
    CONTRACT,
    EDIT,
    LEGACY_SHELL,
    REQUEST_WRITES,
    SHELL,
    SHELLS,
    WRITE,
    bundled_refs,
)
from .workspace_effects import WorkspaceEffects, shell_result
from .workspace_host import WorkspaceHost


@dataclass(frozen=True, slots=True)
class ShellHost:
    """保留 Shell 的独立试算和审批，复用 Workspace 的运行身份核对。"""

    workspace: WorkspaceHost
    ref: ToolRef = SHELL

    def describe(self) -> HostOffer:
        """仅提供受管 Shell。"""
        return HostOffer(CONTRACT, (self.ref,))

    def _request(self, call: HostCall) -> ShellRequest:
        owner, identity = self.workspace.prepare(call)
        return ShellRequest(
            owner,
            **identity,
            command=call.arguments["command"],
            working_dir=call.arguments.get("working_dir"),
            workspace_mode=self.ref == SHELL,
            extra_read_dir=call.arguments.get("extra_read_dir"),
            extra_write_dir=call.arguments.get("extra_write_dir"),
        )

    async def plan(self, call: HostCall) -> dict:
        """旧版逐次审批，新版只为超出当前授权的临时挂载生成申请。"""
        if call.ref != self.ref or call.approval is not None:
            raise CoreError("ACCESS_DENIED", "仅允许试算未批准的 Shell 命令")
        try:
            preview = await self.workspace.effects.shell.plan(self._request(call))
            if preview["decision"] != "allow":
                reason = preview["reason"]
                raise CoreError(reason["code"], reason["message"])
        except (CoreError, SubjectError) as exc:
            if self.ref != SHELL or exc.code != "ACCESS_DENIED":
                raise
            return {"decision": "DENY", "reason": str(exc), "requestable": False}
        if self.ref == SHELL and not preview["requires_approval"]:
            return {"decision": "ALLOW", "plan_id": preview["plan_id"]}
        prompt = {
            "command": call.arguments["command"],
            **{
                key: preview[key]
                for key in ("cwd", "plan_id", "read_roots", "write_roots", "timeout_ms")
            },
        }
        # Core 按完整 JSON 的 UTF-8 字节数保存原始审批，不能裁剪命令或权限根。
        if len(encode_tool_json(prompt).encode("utf-8")) > 4096:
            raise CoreError(
                "INVALID_ARGUMENT", "Shell 审批超过 4096 字节，请缩短命令或收窄目录范围"
            )
        if self.ref == SHELL:
            return {
                "decision": "DENY",
                "requestable": True,
                "reason": preview["reason"],
                "plan": prompt,
            }
        return prompt

    async def invoke(self, call: HostCall) -> JsonValue:
        """核对批准和真实的启动效果后交付命令结果。"""
        direct = isinstance(call.approval, DirectPlan)
        if call.ref != self.ref or not (
            isinstance(call.approval, ApprovedPlan) or (direct and self.ref == SHELL)
        ):
            raise CoreError("ACCESS_DENIED", "Shell 缺少原调用批准")
        request = self._request(call)
        address = call.address
        call_id = sha256(
            f"{address.turn_id}:{address.model_step}:{address.position}".encode()
        ).hexdigest()
        command = call.arguments["command"]
        result = await self.workspace.effects.shell.execute(
            request,
            plan_id=call.approval.plan_id,
            expires_at=None if direct else call.approval.expires_at,
            direct=direct,
            call_id=call_id,
            authorize=call.authorize,
        )
        if result.reported_effect != "EFFECT_OCCURRED":
            raise ProviderFault("TOOL_EFFECT_UNKNOWN", "缺少 Shell 执行效果证据")
        return shell_result(command, result.value)


def workspace_hosts(
    caller: KernelClient,
    effects: WorkspaceEffects,
    access: ProjectAgentAccess,
    core: str | None,
    *,
    package_root: Path | None = None,
    personal: PersonalWorkspace | None = None,
) -> SubjectHosts:
    """以原有的服务身份与契约共同发布文件操作和 Shell。"""
    refs = BUNDLED_REFS if package_root is None else bundled_refs(package_root)
    workspace = WorkspaceHost(
        effects, access, tuple(ref for ref in refs if ref not in SHELLS), personal
    )
    registrations = []
    if workspace.refs:
        approvals = tuple(ref for ref in (WRITE, EDIT) if ref in refs)
        requests = tuple(ref for ref in REQUEST_WRITES if ref in refs)
        registrations.append(
            HostRegistration(
                workspace,
                workspace.plan,
                approvals=approvals,
                requests=requests,
                effectful=(*approvals, *requests),
            )
        )
    if LEGACY_SHELL in refs:
        shell = ShellHost(workspace, LEGACY_SHELL)
        registrations.append(
            HostRegistration(
                shell, shell.plan, approvals=(LEGACY_SHELL,), effectful=(LEGACY_SHELL,)
            )
        )
    if SHELL in refs:
        current = ShellHost(workspace)
        registrations.append(
            HostRegistration(current, current.plan, requests=(SHELL,), effectful=(SHELL,))
        )
    return SubjectHosts(caller, core, CONTRACT, tuple(registrations))
