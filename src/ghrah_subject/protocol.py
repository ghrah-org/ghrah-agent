"""Project Scheme 的资源定位、动作与项目归属校验。"""

import asyncio
import re
import sqlite3
from collections.abc import Awaitable, Callable
from inspect import Signature, isawaitable, signature
from pathlib import Path

from ghrah.project_runtime.contracts import PROJECT_MOUNT
from ghrah.project_runtime.manager_contract import (
    ABILITY_WRITES,
    BRANCH_COMPACT,
    BRANCH_CONFIGURE,
    BRANCH_DIRECTORY,
    BRANCH_TRANSCRIPT,
    BRANCH_UPDATE,
    CHAIN_FORK,
    TURN_ADMISSION,
)
from ghrah_kernel.context import ProviderContext
from ghrah_kernel.kernel_client import KernelClient
from ghrah_kernel.provider import ProviderResult

from . import agent_messages, appearance, project_members, workspace_preview
from .adapters.persistence.personal import guard_private
from .agent_access import ProjectAgentAccess
from .agent_deletion import DELETE, AgentDeletions
from .agent_manager_contract import (
    BRANCH_CREATE,
    EXECUTION_CONFIGURE,
    MANAGER_ACTIONS,
    TURN_ACTIONS,
)
from .agent_store import AgentStore
from .bootstrap import room_attachments
from .bootstrap.provider_host import invoke_project
from .bootstrap.room_chat import ACTIONS as CHAT_ACTIONS
from .bootstrap.room_chat import ARCHIVE, RESPOND, SEND, SET_DEFAULT
from .bootstrap.room_queries import RoomQueries, room_queries
from .bootstrap.rooms import attachment_commands, directory_dispatcher
from .entity.common import CallContext
from .entity.room_directory import RoomGetInputDTO
from .legacy_handlers import unique_handlers
from .project_agents import ACTIONS as PROJECT_AGENT_ACTIONS
from .project_agents import COLLECTION, MEMBER, USAGE, AgentControl, ProjectAgents
from .projects import Projects
from .routing.actions import Action
from .routing.dispatch import Dispatcher
from .sandbox import default_sandbox
from .service.personal_chat import require_idle
from .service.room_attachments.commands import RoomAttachmentCommands
from .storage import SubjectError, Write
from .workspace_effects import DEFAULT_TIMEOUT, WorkspaceEffects
from .workspace_runs import WorkspaceRuns
from .workspaces import Workspaces

MOUNT = PROJECT_MOUNT
BROWSER = "/browser"
PATH_ID = r"[0-9a-f]{32}"
PROJECT = rf"/projects/(?P<project_id>{PATH_ID})"
BINDING = PROJECT + r"/agents/(?P<agent_id>[A-Za-z0-9_-]{1,128})/workspace"
WORKSPACE_CONFIG = ("workspace_agent_get", "workspace_agent_configure")
# 这三个动作由项目管理入口发布，切换默认分支仍受聊天入口许可约束。
ROOM_MEMBER_ACTIONS = (
    Action.ROOM_MEMBER_LIST.value,
    Action.ROOM_MEMBER_ADD.value,
    Action.ROOM_MEMBER_REMOVE.value,
)
ROOM_COLLECTION = (Action.ROOM_LIST.value, Action.ROOM_CREATE.value)
ROOM_ITEM = (
    Action.ROOM_GET.value,
    Action.ROOM_UPDATE.value,
    Action.ROOM_ARCHIVE.value,
    Action.ROOM_RESTORE.value,
)
SCOPES = (
    (r"/", ("project_list", "project_create", agent_messages.MANAGED_SEND, TURN_ADMISSION)),
    (
        PROJECT,
        (
            "project_get",
            "project_update",
            "project_archive",
            "project_restore",
            *project_members.ACTIONS,
            agent_messages.SEND,
            agent_messages.GET,
        ),
    ),
    (PROJECT + r"/rooms", ROOM_COLLECTION),
    (
        PROJECT + rf"/rooms/(?P<room_id>{PATH_ID})",
        (
            *ROOM_ITEM,
            *ROOM_MEMBER_ACTIONS,
            *CHAT_ACTIONS,
            room_attachments.READ,
        ),
    ),
    (PROJECT + r"/workspaces", ("workspace_list", "workspace_attach", "workspace_set_default")),
    (
        PROJECT + rf"/workspaces/(?P<workspace_id>{PATH_ID})",
        ("workspace_get", "workspace_update", "workspace_detach", *workspace_preview.ACTIONS),
    ),
)
ACTIONS = tuple(
    action
    for _, group in SCOPES
    for action in group
    if action
    not in (
        TURN_ADMISSION,
        *ROOM_MEMBER_ACTIONS,
        *CHAT_ACTIONS,
        *agent_messages.ACTIONS,
        room_attachments.READ,
        *workspace_preview.ACTIONS,
        *project_members.ACTIONS,
    )
)
SCOPES += (
    (BINDING, WORKSPACE_CONFIG),
    (PROJECT + r"/agents", COLLECTION),
    (
        PROJECT + rf"/agents/(?P<agent_id>{PATH_ID})",
        (
            *MEMBER,
            DELETE,
            USAGE,
            *MANAGER_ACTIONS,
            BRANCH_CREATE,
            BRANCH_DIRECTORY,
            BRANCH_TRANSCRIPT,
        ),
    ),
)
_CHAT_STEPS = frozenset(
    {
        "project_create",
        "template_endpoints",
        "template_create",
        "project_agent_create",
        "project_agent_get",
        "project_agent_start",
        "room_create",
        "project_agent_branch_create",
        "room_member_add",
        "project_agent_branch_configuration",
        "project_agent_branch_configure",
        "room_chat_send",
        "room_chat_read",
    }
)
_CHAT_ACTIONS = (Action.PERSONAL_CHAT_LIST.value, Action.PERSONAL_CHAT_SEND.value)
PERSONAL_REQUIRED = _CHAT_STEPS.union(_CHAT_ACTIONS)
PERSONAL_ACTIONS = (
    *_CHAT_ACTIONS,
    Action.PERSONAL_CHAT_FILES.value,
    Action.PERSONAL_CHAT_WORKSPACES.value,
    Action.PERSONAL_CHAT_SWITCH.value,
    Action.PERSONAL_CHAT_DRAFT.value,
    Action.PERSONAL_CHAT_SKILLS.value,
    Action.PERSONAL_CHAT_SKILL_SET.value,
    Action.PERSONAL_CHAT_FORK.value,
    Action.PERSONAL_CHAT_DELETE.value,
)
PERSONAL_STEPS = _CHAT_STEPS.union(
    {
        "project_agent_ability_list",
        "project_agent_ability_update_members",
        "project_agent_chain_turn",
        "project_agent_chain_history",
        "project_agent_chain_fork",
        "project_agent_branch_directory",
        "room_archive",
    }
)
AGENT_REQUIRED = (
    *PERSONAL_ACTIONS,
    *PROJECT_AGENT_ACTIONS,
    *ROOM_MEMBER_ACTIONS,
    *CHAT_ACTIONS,
    *agent_messages.ACTIONS,
)
REQUEST_ACTIONS = frozenset({"project_create", "workspace_attach"})

ADMISSION_WRITES = frozenset(
    (
        EXECUTION_CONFIGURE,
        BRANCH_COMPACT,
        SEND,
        ARCHIVE,
        RESPOND,
        SET_DEFAULT,
        agent_messages.SEND,
        agent_messages.MANAGED_SEND,
        "room_member_add",
        "room_member_remove",
        "room_archive",
        "room_restore",
        "project_archive",
        "project_restore",
        "project_agent_archive",
        DELETE,
        "workspace_agent_configure",
        *ABILITY_WRITES,
        CHAIN_FORK,
        BRANCH_CREATE,
        BRANCH_CONFIGURE,
        BRANCH_UPDATE,
        *TURN_ACTIONS,
    )
)


def _resource(path: str) -> tuple[dict[str, str], tuple[str, ...]]:
    if path == BROWSER:
        return {}, (
            *ACTIONS,
            *PROJECT_AGENT_ACTIONS,
            *ROOM_MEMBER_ACTIONS,
            *room_attachments.ACTIONS,
            *appearance.ACTIONS,
            *PERSONAL_ACTIONS,
            *WORKSPACE_CONFIG,
            *workspace_preview.ACTIONS,
            *project_members.ACTIONS,
            *CHAT_ACTIONS,
        )
    for pattern, actions in SCOPES:
        match = re.fullmatch(pattern, path)
        if match:
            return match.groupdict(), actions
    raise SubjectError("NOT_FOUND", "Project 管理资源不存在")


class ProjectProtocol:
    """将句柄上的资源标识投影到同一套 Subject 应用服务。"""

    def __init__(
        self,
        db: sqlite3.Connection,
        protected: list[str] | None = None,
        *,
        personal_lifecycle: asyncio.Lock | None = None,
        shell_timeout: float = DEFAULT_TIMEOUT,
        can_attach: bool = False,
        data_dir: Path,
        project_data_root: Path | None = None,
        human_input_enabled: bool = False,
        lookup_endpoint: Callable[[str], Awaitable[dict | None]] | None = None,
        dispatcher: Dispatcher | None = None,
        queries: RoomQueries | None = None,
        uploads: RoomAttachmentCommands | None = None,
        agent_management: tuple[KernelClient, str, dict] | None = None,
    ) -> None:
        if agent_management and (
            dispatcher is None or not dispatcher.enabled(Action.PROJECT_AGENT_CREATE)
        ):
            raise ValueError("project_agent_create 缺少受管创建服务")
        self._admission = asyncio.Lock()
        self._db = db
        self._personal_lifecycle = personal_lifecycle or asyncio.Lock()
        self._projects = Projects(db)
        self.members = project_members.ProjectMembers(db)
        queries = queries or room_queries(db)
        self._directory = queries.directory
        self.attachments = uploads or attachment_commands(db, data_dir)
        self.appearance = appearance.Appearance(db)
        self.workspaces = Workspaces(db, protected, project_data_root=project_data_root)
        self._workspace_preview = workspace_preview.WorkspacePreview(self.workspaces)
        runs = WorkspaceRuns(self.workspaces, can_attach=can_attach)
        effects = WorkspaceEffects(runs, shell_timeout, sandbox=default_sandbox(data_dir))
        self.workspace_effects = effects
        self._agents = AgentStore(db)
        self.agent_deletions: AgentDeletions | None = None
        self.agent_access = ProjectAgentAccess(self._agents)
        groups = [
            ("Appearance", self.appearance.handlers().items()),
            ("ProjectMembers", self.members.handlers().items()),
            ("Projects", self._projects.handlers().items()),
            (
                "Workspaces",
                (
                    ("workspace_list", self.workspaces.list),
                    ("workspace_get", self.workspaces.get),
                    ("workspace_attach", self.workspaces.attach),
                    ("workspace_update", self.workspaces.update),
                    ("workspace_set_default", self.workspaces.set_default),
                    ("workspace_detach", self.workspaces.detach),
                    (workspace_preview.BROWSE, self._workspace_preview.browse),
                    (workspace_preview.PREVIEW, self._workspace_preview.preview),
                    ("workspace_agent_get", runs.get),
                    ("workspace_agent_configure", runs.configure),
                ),
            ),
        ]
        self._dispatcher = dispatcher or directory_dispatcher(db, queries, self.attachments)
        self._agent_enabled = agent_management is not None
        if agent_management:
            caller, target, control = agent_management
            agents = ProjectAgents(
                self._agents,
                runs,
                caller,
                target,
                AgentControl(control),
                queries,
                human_input_enabled=human_input_enabled,
                lookup_endpoint=lookup_endpoint,
            )
            groups.append(("ProjectAgents", agents.handlers().items()))
            self.agent_deletions = agents.deletions(db, self.workspaces)
            groups.append(("AgentDeletions", [(DELETE, self.agent_deletions.delete)]))
            messages = agent_messages.AgentMessages(
                caller,
                self.agent_access,
                self._agents,
                self._directory,
            )
            groups.append(
                (
                    "AgentMessages",
                    (
                        (agent_messages.SEND, messages.send),
                        (agent_messages.GET, messages.get),
                        (agent_messages.MANAGED_SEND, messages.send_managed),
                    ),
                )
            )
        candidates = unique_handlers(*groups)
        if duplicates := self._dispatcher.routes.keys() & candidates.keys():
            raise ValueError(f"新旧分派重复动作 {sorted(duplicates)}")
        self._handlers: dict[str, tuple[Callable, Signature]] = {}
        for action, handler in candidates.items():
            self._handlers[action] = (handler, signature(handler))

    def _enabled(self, action: str) -> bool:
        if action in self._dispatcher.routes:
            return self._dispatcher.enabled(action) and (
                self._agent_enabled or action not in AGENT_REQUIRED
            )
        return action in self._handlers

    @property
    def legacy_actions(self) -> frozenset[str]:
        """仅旧处理器，供启动时核对新旧分派的完整性。"""
        return frozenset(self._handlers)

    @property
    def actions(self) -> frozenset[str]:
        """装配后实际可通过项目资源调用的动作，尚未与调用者许可取交集。"""
        _, browser = _resource(BROWSER)
        scoped = {action for _, actions in SCOPES for action in actions}
        return frozenset(a for a in scoped.union(browser) if self._enabled(a))

    def open(self, path: str, granted: list[str]) -> list[str]:
        """打开已存在的业务资源，返回入口许可和资源动作的交集。"""
        scope, actions = _resource(path)
        allowed = [action for action in actions if action in granted and self._enabled(action)]
        if not allowed:
            raise SubjectError("ACCESS_DENIED", "调用者没有此资源的动作许可")
        self._require_resource(scope, path)
        return allowed

    def _require_resource(self, scope: dict[str, str], path: str) -> None:
        if "room_id" in scope:
            self._directory.get(RoomGetInputDTO(**scope))
        elif "workspace_id" in scope:
            self.workspaces.get(**scope)
        elif "agent_id" in scope and path.endswith(scope["agent_id"]):
            self._agents.get(**scope)
        elif "project_id" in scope:
            self._projects.queries.status(scope["project_id"])

    def attachment_scope(self, path: str) -> dict[str, str]:
        """下载和分块读取共用单室句柄及已装配的读权限。"""
        scope, actions = _resource(path)
        if (
            room_attachments.READ not in actions
            or not self._enabled(room_attachments.READ)
            or scope.keys() != {"project_id", "room_id"}
        ):
            raise SubjectError("ACCESS_DENIED", "附件下载需要 Room 资源")
        return scope

    async def invoke(
        self,
        path: str,
        context: ProviderContext,
        action: str,
        arguments: dict,
        *,
        actor: dict | None = None,
    ) -> dict | Write | ProviderResult:
        """按资源句柄限定输入、校验用户项目权限并交给对应领域服务。"""
        scope, actions = _resource(path)
        if action not in actions or not self._enabled(action):
            raise SubjectError("ACCESS_DENIED", "动作不属于此管理资源")
        if not isinstance(arguments, dict) or any(
            key in arguments and arguments[key] != value for key, value in scope.items()
        ):
            raise SubjectError("INVALID_ARGUMENT", "请求与资源句柄的归属不一致")
        if scope and ("room_id" in scope or action in ROOM_COLLECTION):
            self._require_resource(scope, path)
        parameters = {**arguments, **scope}
        if (
            action in ("project_agent_start", "project_agent_stop")
            and self._db.execute(
                "SELECT 1 FROM personal_assistant WHERE agent_id=?",
                (
                    parameters.get("agent_id")
                    if isinstance(parameters.get("agent_id"), str)
                    else None,
                ),
            ).fetchone()
        ):
            async with self._personal_lifecycle:
                result = await self._dispatch(path, context, action, parameters, actor=actor)
                self._db.execute("UPDATE personal_assistant SET started=1")
                return result
        room_id = parameters.get("room_id")
        if (
            action == "room_archive"
            and isinstance(room_id, str)
            and self._db.execute(
                "SELECT 1 FROM personal_chats WHERE room_id=?", (room_id,)
            ).fetchone()
        ):
            # 与私聊发送保持相同的取锁顺序，避免在切换模型与提交消息之间归档。
            async with self._personal_lifecycle, self._admission:
                page = await self._dispatch(
                    path,
                    context,
                    "room_chat_read",
                    {
                        "project_id": parameters.get("project_id"),
                        "room_id": room_id,
                        "summary": True,
                    },
                    actor=actor,
                )
                require_idle(page)
                return await self._dispatch(path, context, action, parameters, actor=actor)
        if action in ADMISSION_WRITES:
            async with self._admission:
                guard_private(self._db, action, parameters)
                return await self._dispatch(path, context, action, parameters, actor=actor)
        return await self._dispatch(path, context, action, parameters, actor=actor)

    async def personal_step(self, ctx: CallContext, action: str, parameters: dict) -> dict:
        """只供已核准的私聊命令复用项目服务，不经 HTTP 或重复获取准入锁。"""
        if ctx.resource != BROWSER or action not in PERSONAL_STEPS or not self._enabled(action):
            raise SubjectError("ACCESS_DENIED", "个人助手所需动作未启用")
        if action in ADMISSION_WRITES:
            async with self._admission:
                result = await self._dispatch(BROWSER, ctx, action, parameters)
        else:
            result = await self._dispatch(BROWSER, ctx, action, parameters)
        return result.value if isinstance(result, (Write, ProviderResult)) else result

    async def _dispatch(
        self,
        path: str,
        context: ProviderContext | CallContext,
        action: str,
        parameters: dict,
        *,
        actor: dict | None = None,
    ) -> dict | Write | ProviderResult:
        effective_principal = (
            f"{context.principal}:user:{actor['user_id']}"
            if actor is not None
            else context.principal
        )
        member_role = None
        if actor is not None:
            if action == "project_list":
                self.members.claim_legacy_projects(actor)
                return self._projects.list_for_user(actor["user_id"], **parameters)
            if action == "project_create":
                return self._projects.create_for_user(effective_principal, actor, **parameters)
            target_project_id = self._actor_project_id(action, parameters)
            if target_project_id is not None:
                member_role = self.members.require_access(
                    target_project_id,
                    actor,
                    owner_only=action in project_members.OWNER_ACTIONS,
                )
        if action in self._dispatcher.routes:
            ctx = CallContext(effective_principal, path, context.invocation_id, context.deadline)
            return await invoke_project(self._dispatcher, ctx, action, parameters)
        if action == TURN_ADMISSION:
            if context.principal != agent_messages.CORE_PRINCIPAL:
                raise SubjectError("ACCESS_DENIED", "轮次准入仅供 Core 查询")
            if parameters.keys() != {"agent_id", "instance_id", "branch_id", "room_id"}:
                raise SubjectError("INVALID_ARGUMENT", "轮次准入需指定精确的 Agent 实例和分支")
            instance = self.agent_access.for_instance(
                parameters["agent_id"], parameters.pop("instance_id")
            )
            parameters["project_id"] = instance.project_id
        handler, handler_signature = self._handlers[action]
        positional = (
            (effective_principal,)
            if action in REQUEST_ACTIONS
            else (context,)
            if action in agent_messages.ACTIONS
            else ()
        )
        try:
            handler_signature.bind(*positional, **parameters)
        except TypeError as exc:
            raise SubjectError("INVALID_ARGUMENT", "管理动作的参数不完整或多余") from exc
        if path == BROWSER and action == "workspace_agent_get":
            self._agents.get(project_id=parameters["project_id"], agent_id=parameters["agent_id"])
        if action == "workspace_agent_configure":
            if path == BROWSER:
                self._agents.writable(parameters["project_id"], parameters["agent_id"])
            else:
                self._agents.require_not_retired(parameters["agent_id"])
        result = handler(*positional, **parameters)
        outcome = await result if isawaitable(result) else result
        if member_role is not None and action in (
            "project_get",
            "project_update",
            "project_archive",
            "project_restore",
        ):
            if isinstance(outcome, Write):
                return Write({**outcome.value, "member_role": member_role}, outcome.changed)
            if isinstance(outcome, dict):
                return {**outcome, "member_role": member_role}
        return outcome

    def _actor_project_id(self, action: str, parameters: dict) -> str | None:
        if "project_id" in parameters:
            return parameters["project_id"]
        if action == room_attachments.BEGIN:
            return self.attachments.project_for_upload(parameters["upload_token"])
        if action in (room_attachments.APPEND, room_attachments.FINISH, room_attachments.ABORT):
            return self.attachments.project_for_upload(parameters["upload_id"])
        return None

    async def recover(self) -> None:
        """与正常写动作串行恢复 Agent 删除。"""
        if self.agent_deletions is None:
            return
        while True:
            await asyncio.sleep(1)
            async with self._admission:
                await self.agent_deletions.recover_next()
