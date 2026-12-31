"""以 Subject 的实例归属和运行绑定裁定本机文件操作。"""

from dataclasses import asdict, dataclass

from ghrah.legacy.ability.host import HostCall, HostOffer
from ghrah.legacy.ability.records import JsonValue, ToolRef
from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from .agent_access import ProjectAgentAccess
from .personal_workspace import PersonalWorkspace
from .storage import SubjectError
from .workspace_ability import (
    CONTRACT,
    EDIT,
    FILE_REFS,
    PAGED_READS,
    READS,
    REQUEST_WRITES,
    SHELLS,
    WRITE,
)
from .workspace_effects import WorkspaceEffects


@dataclass(frozen=True, slots=True)
class WorkspaceHost:
    """同一组文件操作服务多个项目，每次从受信运行地址确定资源范围。"""

    effects: WorkspaceEffects
    access: ProjectAgentAccess
    refs: tuple[ToolRef, ...] = FILE_REFS
    personal: PersonalWorkspace | None = None

    def describe(self) -> HostOffer:
        """发布本机文件系统的读取、分页和受管写入操作。"""
        return HostOffer(CONTRACT, self.refs)

    def prepare(self, call: HostCall) -> tuple[str, dict]:
        """核对受信身份并准备文件操作与 Shell 共用的运行范围。"""
        owner = call.caller_domain_id
        if not owner:
            raise CoreError("ACCESS_DENIED", "Workspace 调用缺少受信调用域")
        call.authorize()
        address = call.address
        identity = asdict(self.access.for_instance(address.agent_id, address.instance_id))
        if self.personal and self.personal.owns(address.agent_id):
            if call.ref in SHELLS:
                personal = self.personal
                project = identity["project_id"]
                self.effects.prepare(owner, **identity)
                identity.update(
                    branch_id=address.branch_id,
                    personal_scope=lambda: personal.shell_scope(call, project),
                )
            elif call.ref not in self.refs or call.ref.version != "0.4.0":
                raise CoreError("ACCESS_DENIED", "助手文件未授权此操作")
        else:
            self.effects.prepare(owner, **identity)
        return owner, identity

    def plan(self, call: HostCall) -> dict:
        """在申请写入审批前，先核对当前 Workspace 的文件权限。"""
        if call.ref not in self.refs or call.approval is not None:
            raise CoreError("ACCESS_DENIED", "仅允许试算已发布的未批准文件写入")
        if call.ref in REQUEST_WRITES:
            try:
                owner, identity = self.prepare(call)
                if self.personal and self.personal.owns(call.address.agent_id):
                    return self.personal.plan(call, identity["project_id"])
                return self.effects.file_write_ruling(
                    owner,
                    **identity,
                    arguments=call.arguments,
                    version=call.ref.version,
                )
            except (CoreError, SubjectError, ProviderFault) as exc:
                if exc.code != "ACCESS_DENIED" or (
                    isinstance(exc, ProviderFault) and exc.effect != "NO_EFFECT"
                ):
                    raise
                return {"decision": "DENY", "reason": str(exc), "requestable": False}
        if call.ref not in (WRITE, EDIT):
            raise CoreError("ACCESS_DENIED", "仅允许试算未批准的文件写入或修改")
        owner, identity = self.prepare(call)
        if call.ref == EDIT:
            return self.effects.file_edit_plan(
                owner, **identity, arguments=call.arguments, version=call.ref.version
            ).value
        return self.effects.file_write_plan(
            owner, **identity, arguments=call.arguments, version=call.ref.version
        ).value

    async def invoke(self, call: HostCall) -> JsonValue:
        """读取后复核归属，写入前复核原计划和当前权限。"""
        if call.ref not in self.refs:
            raise CoreError("ACCESS_DENIED", "文件成员未发布")
        if self.personal and self.personal.owns(call.address.agent_id):
            _, identity = self.prepare(call)
            result = await self.personal.invoke(call, identity["project_id"])
            if (
                call.ref in READS
                and asdict(
                    self.access.for_instance(call.address.agent_id, call.address.instance_id)
                )
                != identity
            ):
                raise CoreError("ACCESS_DENIED", "读取期间项目归属改变")
            return result
        if call.ref in READS and call.approval is None:
            owner, identity = self.prepare(call)
            result = await self.effects.read_file_page(
                owner,
                **identity,
                member=call.ref.member,
                version=call.ref.version,
                arguments=call.arguments,
                paged=call.ref in PAGED_READS,
            )
            call.authorize()
            if (
                asdict(self.access.for_instance(call.address.agent_id, call.address.instance_id))
                != identity
            ):
                raise CoreError("ACCESS_DENIED", "读取期间项目归属改变")
            return result
        if call.ref not in (WRITE, EDIT, *REQUEST_WRITES) or call.approval is None:
            raise CoreError("ACCESS_DENIED", "文件成员或原调用批准无效")
        owner, identity = self.prepare(call)
        if isinstance(call.approval, DirectPlan):
            if call.ref not in REQUEST_WRITES:
                raise CoreError("ACCESS_DENIED", "旧版文件写入需要审批")
            receipt = self.effects.file_create_direct(
                owner,
                **identity,
                arguments=call.arguments,
                plan=call.approval,
                version=call.ref.version,
            )
        elif call.ref == EDIT:
            receipt = self.effects.file_edit_execute(
                owner,
                **identity,
                arguments=call.arguments,
                version=call.ref.version,
                **asdict(call.approval),
            )
        else:
            receipt = self.effects.file_write_execute(
                owner,
                **identity,
                arguments=call.arguments,
                version=call.ref.version,
                **asdict(call.approval),
            )
        if receipt.reported_effect != "EFFECT_OCCURRED":
            raise ProviderFault("TOOL_EFFECT_UNKNOWN", "缺少文件写入效果证据")
        return receipt.value
