"""为 Subject 的共用执行端口装配 Workspace 与受管 Shell。"""

from dataclasses import asdict, dataclass
from hashlib import sha256
from pathlib import Path

from ghrah.legacy.ability.host import HostCall, HostOffer
from ghrah.legacy.ability.records import JsonValue, encode_tool_json
from ghrah.legacy.agents.entity.tool_approval import ApprovedPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.kernel_client import KernelClient
from ghrah_kernel.provider import ProviderFault

from .ability_hosts import HostRegistration, SubjectHosts
from .agent_access import ProjectAgentAccess
from .personal_workspace import PersonalWorkspace
from .shell_execution import ShellRequest
from .workspace_ability import (
    BUNDLED_REFS,
    CONTRACT,
    EDIT,
    REQUEST_WRITES,
    SHELL,
    WRITE,
    bundled_refs,
)
from .workspace_effects import WorkspaceEffects, shell_result
from .workspace_host import WorkspaceHost


@dataclass(frozen=True, slots=True)
class ShellHost:
    """保留 Shell 的独立试算和审批，复用 Workspace 的运行身份核对。"""

    workspace: WorkspaceHost

    def describe(self) -> HostOffer:
        """仅提供受管 Shell。"""
        return HostOffer(CONTRACT, (SHELL,))

    async def plan(self, call: HostCall) -> dict:
        """向 Core 提供当前命令、沙箱范围及计划标识。"""
        if call.ref != SHELL or call.approval is not None:
            raise CoreError("ACCESS_DENIED", "仅允许试算未批准的 Shell 命令")
        owner, identity = self.workspace.prepare(call)
        preview = await self.workspace.effects.shell.plan(
            ShellRequest(
                owner,
                **identity,
                command=call.arguments["command"],
                working_dir=call.arguments.get("working_dir"),
            )
        )
        if preview["decision"] != "allow":
            reason = preview["reason"]
            raise CoreError(reason["code"], reason["message"])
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
        return prompt

    async def invoke(self, call: HostCall) -> JsonValue:
        """核对批准和真实的启动效果后交付命令结果。"""
        if call.ref != SHELL or not isinstance(call.approval, ApprovedPlan):
            raise CoreError("ACCESS_DENIED", "Shell 缺少原调用批准")
        owner, identity = self.workspace.prepare(call)
        address = call.address
        call_id = sha256(
            f"{address.turn_id}:{address.model_step}:{address.position}".encode()
        ).hexdigest()
        command = call.arguments["command"]
        result = await self.workspace.effects.shell.execute(
            ShellRequest(
                owner, **identity, command=command, working_dir=call.arguments.get("working_dir")
            ),
            **asdict(call.approval),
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
    workspace = WorkspaceHost(effects, access, tuple(ref for ref in refs if ref != SHELL), personal)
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
    if SHELL in refs:
        shell = ShellHost(workspace)
        registrations.append(
            HostRegistration(shell, shell.plan, approvals=(SHELL,), effectful=(SHELL,))
        )
    return SubjectHosts(caller, core, CONTRACT, tuple(registrations))
