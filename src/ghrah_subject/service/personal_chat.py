# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""首次发送按原请求逐步准备身份、空分支和唯一收件地址。"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import replace
from typing import Protocol

from ..entity.common import CallContext, SubjectError
from ..entity.identifiers import request_key, resource_id, text
from ..entity.personal_chat import (
    Accepted,
    ArtifactPage,
    Assistant,
    Chat,
    ChatWorkspace,
    Conversation,
    DeletedChat,
    DraftAddress,
    PersonalChatDeleteInputDTO,
    PersonalChatDeleteOutputDTO,
    PersonalChatDraftInputDTO,
    PersonalChatDraftOutputDTO,
    PersonalChatFilesInputDTO,
    PersonalChatFilesOutputDTO,
    PersonalChatForkInputDTO,
    PersonalChatForkOutputDTO,
    PersonalChatListInputDTO,
    PersonalChatListOutputDTO,
    PersonalChatSendInputDTO,
    PersonalChatSendOutputDTO,
    PersonalChatSkillSetInputDTO,
    PersonalChatSkillSetOutputDTO,
    PersonalChatSkillsOutputDTO,
    PersonalChatSwitchInputDTO,
    PersonalChatSwitchOutputDTO,
    PersonalChatWorkspacesInputDTO,
    PersonalChatWorkspacesOutputDTO,
    SkillPage,
    SkillSelection,
)
from ..entity.room_attachments import Attachment
from ..entity.room_dispatch import ChatError
from ..entity.template_config import is_endpoint_name

type Call = Callable[[CallContext, str, dict], Awaitable[dict]]


class Abilities(Protocol):
    async def page(self, ctx: CallContext, agent: dict) -> SkillPage: ...
    async def change(
        self, ctx: CallContext, agent: dict, request: PersonalChatSkillSetInputDTO
    ) -> bool: ...
    async def prepare_ask(self, ctx: CallContext, agent: dict) -> None: ...
    async def prepare_skills(self, ctx: CallContext, agent: dict) -> None: ...
    async def available(self, ctx: CallContext, agent: dict) -> bool: ...


class Documents(Protocol):
    async def prepare(
        self, ctx: CallContext, address: dict, request: PersonalChatSendInputDTO
    ) -> None: ...
    def stage_attachments(self, address: dict, request: PersonalChatSendInputDTO) -> None: ...
    def attachment_path(
        self, project: str, room: str, delivery: str, item: Attachment
    ) -> str | None: ...
    def workspaces(
        self, project: str | None, branch: str | None, request: PersonalChatWorkspacesInputDTO
    ) -> PersonalChatWorkspacesOutputDTO: ...
    def register(self, project: str, request: PersonalChatSwitchInputDTO) -> ChatWorkspace: ...
    async def switch(self, address: dict, request: PersonalChatSwitchInputDTO) -> ChatWorkspace: ...
    def inherit_branch(self, project: str, source_branch: str, target_branch: str) -> None: ...
    def files(self, request: PersonalChatFilesInputDTO) -> ArtifactPage: ...


class Store(Protocol):
    def reserve_assistant(self) -> bool: ...
    def setup_done(self, agent_id: str, step: str) -> bool: ...
    def finish_setup(self, agent_id: str, step: str) -> None: ...
    def recent(self, request: PersonalChatListInputDTO) -> PersonalChatListOutputDTO: ...
    def draft(self, chat_id: str, title: str) -> Conversation: ...
    def attachment(self, chat_id: str, attachment_id: str) -> Attachment: ...
    def receipt(self, req: PersonalChatSendInputDTO) -> Accepted | None: ...
    def reserve(self, req: PersonalChatSendInputDTO) -> tuple[Conversation, int]: ...
    def personal_project(self) -> str | None: ...
    def assistant(self) -> Assistant: ...
    def chat(self, chat_id: str) -> Conversation: ...
    def save_assistant(self, value: Assistant) -> None: ...
    def save_chat(self, value: Conversation) -> None: ...
    def save_forked_chat(self, value: Conversation, source_chat_id: str, turn_id: str) -> None: ...
    def delete_chat(self, chat_id: str) -> bool: ...
    def membership(self, chat: Conversation, assistant: Assistant) -> bool: ...


def require_idle(page: dict) -> None:
    """分支仍有未结算投递时，保留用户继续处理当前回复的入口。"""
    if any(t["state"] not in {"completed", "failed", "interrupted"} for t in page["turns"]):
        raise SubjectError("CHAT_BUSY", "请先等待或停止当前回复")


class PersonalChat:
    def __init__(
        self, store: Store, call: Call, lifecycle: asyncio.Lock, abilities: Abilities
    ) -> None:
        self.abilities = abilities
        self.ask_enabled = False
        self.documents: Documents | None = None
        self.directory_selection = False
        self.attachments_enabled = False
        self.skills_enabled = False
        self.fork_enabled = False
        self.store = store
        self.call = call
        self.lifecycle = lifecycle
        self._sending = asyncio.Lock()

    def recent(self, request: PersonalChatListInputDTO) -> PersonalChatListOutputDTO:
        """列表查询不创建助手或发送请求。"""
        before = request.before
        if len(request.query) > 256:
            raise SubjectError("INVALID_ARGUMENT", "搜索内容过长")
        if before is not None and not 0 < before < 2**63:
            raise SubjectError("INVALID_ARGUMENT", "会话游标无效")
        if request.chat_id is not None:
            resource_id(request.chat_id)
        return replace(
            self.store.recent(request),
            attachments_enabled=self.attachments_enabled,
            skills_enabled=self.skills_enabled,
            fork_enabled=self.fork_enabled,
        )

    async def recent_live(
        self, ctx: CallContext, request: PersonalChatListInputDTO
    ) -> PersonalChatListOutputDTO:
        """读取个人会话列表，并尽力补齐各分支实时运行态与最近活跃时间。"""
        page = self.recent(request)
        if not page.items:
            return page
        project = self.store.personal_project()
        if not project:
            return page
        assistant = self.store.assistant()
        if not (assistant.project_id and assistant.agent_id):
            return page
        running_branches: set[str] = set()
        activity_by_branch: dict[str, str] = {}
        try:
            state = await self.call(
                ctx,
                "project_agent_get",
                {"project_id": assistant.project_id, "agent_id": assistant.agent_id},
            )
            runtime = state.get("runtime") if isinstance(state, dict) else None
            if isinstance(runtime, dict):
                exec_branch = runtime.get("executing_branch_id")
                if isinstance(exec_branch, str) and exec_branch:
                    running_branches.add(exec_branch)
                for key in ("active_turns", "suspended_turns"):
                    rows = runtime.get(key)
                    if isinstance(rows, list):
                        for item in rows:
                            if isinstance(item, dict) and isinstance(item.get("branch_id"), str):
                                running_branches.add(item["branch_id"])
        except Exception:
            pass
        try:
            cursor: str | None = None
            wanted = {item.branch_id for item in page.items if item.branch_id}
            for _ in range(4):
                directory = await self.call(
                    ctx,
                    "project_agent_branch_directory",
                    {
                        "project_id": assistant.project_id,
                        "agent_id": assistant.agent_id,
                        "order": "activity",
                        **({"cursor": cursor} if cursor else {}),
                    },
                )
                rows = directory.get("items") if isinstance(directory, dict) else None
                if isinstance(rows, list):
                    for row in rows:
                        if not isinstance(row, dict):
                            continue
                        bid = row.get("branch_id")
                        ts = row.get("activity_at") or row.get("received_at")
                        if isinstance(bid, str) and isinstance(ts, str) and bid not in activity_by_branch:
                            activity_by_branch[bid] = ts
                cursor = directory.get("next_cursor") if isinstance(directory, dict) else None
                if wanted <= activity_by_branch.keys() or not cursor:
                    break
        except Exception:
            pass
        if not running_branches and not activity_by_branch:
            return page
        return replace(
            page,
            items=tuple(
                replace(
                    item,
                    running=bool(item.branch_id and item.branch_id in running_branches),
                    updated_at=activity_by_branch.get(item.branch_id) if item.branch_id else None,
                )
                for item in page.items
            ),
        )

    async def fork(
        self, ctx: CallContext, req: PersonalChatForkInputDTO
    ) -> PersonalChatForkOutputDTO:
        """从指定已结算轮次派生真实分支与独立新对话，完整保留分叉前上下文。"""
        if not self.fork_enabled:
            raise SubjectError("NOT_SUPPORTED", "当前组合未开放对话分叉")
        source_id = resource_id(req.chat_id)
        turn_id = resource_id(req.turn_id)
        new_id = resource_id(req.new_chat_id)
        if new_id == source_id:
            raise SubjectError("INVALID_ARGUMENT", "新对话标识不能与原对话相同")
        async with self._sending, self.lifecycle:
            existing = self.store.recent(PersonalChatListInputDTO(chat_id=new_id)).items
            if existing:
                return PersonalChatForkOutputDTO(existing[0], False)
            src = self._confirmed(source_id)
            a = self.store.assistant()
            if not (a.project_id and a.agent_id and src.branch_id):
                raise SubjectError("NOT_FOUND", "原对话尚未绑定有效分支")
            node_id: str | None = None
            cursor = None
            for _ in range(10):
                history_page = await self.call(
                    ctx,
                    "project_agent_chain_history",
                    {
                        "project_id": a.project_id,
                        "agent_id": a.agent_id,
                        "branch_id": src.branch_id,
                        **({"before": cursor} if cursor else {}),
                    },
                )
                items = history_page.get("items") if isinstance(history_page, dict) else None
                if isinstance(items, list):
                    for node in items:
                        if (
                            isinstance(node, dict)
                            and node.get("turn_id") == turn_id
                            and node.get("settlement")
                            and isinstance(node.get("node_id"), str)
                        ):
                            node_id = node["node_id"]
                            break
                cursor = history_page.get("next_cursor") if isinstance(history_page, dict) else None
                if node_id or not cursor:
                    break
            if not node_id:
                turn_info = await self.call(
                    ctx,
                    "project_agent_chain_turn",
                    {
                        "project_id": a.project_id,
                        "agent_id": a.agent_id,
                        "branch_id": src.branch_id,
                        "turn_id": turn_id,
                    },
                )
                steps = turn_info.get("steps") if isinstance(turn_info, dict) else None
                if isinstance(steps, list):
                    candidates = [
                        step["node_id"]
                        for step in steps
                        if isinstance(step, dict) and isinstance(step.get("node_id"), str) and step["node_id"]
                    ]
                    if candidates:
                        node_id = candidates[-1]
            if not node_id:
                raise SubjectError("INVALID_ARGUMENT", "该轮次尚未结算，暂无法从此分叉")
            forked = await self.call(
                ctx,
                "project_agent_chain_fork",
                {
                    "project_id": a.project_id,
                    "agent_id": a.agent_id,
                    "branch_id": src.branch_id,
                    "node_id": node_id,
                    "request_id": "fork_" + a.seed + new_id,
                    "terminal_only": True,
                    "name": "chat-" + new_id,
                },
            )
            new_branch_id = resource_id(forked["branch_id"])
            base_title = src.title.removesuffix("（分叉）").strip() or "新对话"
            new_title = (
                text(req.title, 160)[:36]
                if req.title and req.title.strip()
                else f"{base_title[:30]}（分叉）"
            )
            room = await self.call(
                ctx,
                "room_create",
                {
                    "project_id": a.project_id,
                    "request_id": "room_" + a.seed + new_id,
                    "name": new_title,
                },
            )
            new_room_id = resource_id(room["room_id"])
            await self.call(
                ctx,
                "room_member_add",
                {
                    "project_id": a.project_id,
                    "agent_id": a.agent_id,
                    "room_id": new_room_id,
                    "branch_id": new_branch_id,
                    "expected_revision": 0,
                },
            )
            if self.documents is not None:
                self.documents.inherit_branch(a.project_id, src.branch_id, new_branch_id)
            conv = Conversation(
                chat_id=new_id,
                first_request="fork:" + new_id,
                title=new_title,
                endpoint=src.endpoint,
                room_id=new_room_id,
                branch_id=new_branch_id,
                bound=1,
            )
            self.store.save_forked_chat(conv, source_id, turn_id)
            return PersonalChatForkOutputDTO(
                Chat(
                    chat_id=new_id,
                    title=new_title,
                    project_id=a.project_id,
                    room_id=new_room_id,
                    endpoint=src.endpoint,
                    revision=0,
                    archived=False,
                    agent_id=a.agent_id,
                    branch_id=new_branch_id,
                    forked=True,
                ),
                True,
            )

    async def delete(
        self, ctx: CallContext, req: PersonalChatDeleteInputDTO
    ) -> PersonalChatDeleteOutputDTO:
        """删除一条私聊会话：若仍在运行则拒绝，否则先归档房间再移除私聊索引。"""
        chat_id = resource_id(req.chat_id)
        async with self._sending, self.lifecycle:
            items = self.store.recent(PersonalChatListInputDTO(chat_id=chat_id)).items
            if not items:
                return PersonalChatDeleteOutputDTO(DeletedChat(chat_id), False)
            chat = items[0]
            a = self.store.assistant()
            if a.project_id and a.agent_id and chat.branch_id:
                try:
                    state = await self.call(
                        ctx,
                        "project_agent_get",
                        {"project_id": a.project_id, "agent_id": a.agent_id},
                    )
                    runtime = state.get("runtime") if isinstance(state, dict) else None
                    if isinstance(runtime, dict):
                        busy_branches: set[str] = set()
                        exec_branch = runtime.get("executing_branch_id")
                        if isinstance(exec_branch, str) and exec_branch:
                            busy_branches.add(exec_branch)
                        for key in ("active_turns", "suspended_turns"):
                            rows = runtime.get(key)
                            if isinstance(rows, list):
                                for item in rows:
                                    if isinstance(item, dict) and isinstance(item.get("branch_id"), str):
                                        busy_branches.add(item["branch_id"])
                        if chat.branch_id in busy_branches:
                            raise SubjectError("CHAT_BUSY", "当前对话仍在运行，请先停止后再删除")
                except SubjectError:
                    raise
                except Exception:
                    pass
            if not chat.archived:
                try:
                    await self.call(
                        ctx,
                        "room_archive",
                        {
                            "project_id": chat.project_id,
                            "room_id": chat.room_id,
                            "expected_revision": chat.revision,
                        },
                    )
                except Exception:
                    pass
            removed = self.store.delete_chat(chat_id)
            return PersonalChatDeleteOutputDTO(DeletedChat(chat_id), removed)

    async def open_skills(self, ctx: CallContext) -> PersonalChatSkillsOutputDTO:
        """只在用户打开技能面板时准备助手，不创建对话或启动推理。"""
        if not self.skills_enabled:
            raise SubjectError("NOT_SUPPORTED", "当前组合未开放技能设置")
        async with self._sending, self.lifecycle:
            self.store.reserve_assistant()
            before = self.store.assistant()
            a = await self._assistant(ctx)
            agent = {"project_id": a.project_id, "agent_id": a.agent_id}
            steps = ("discovery", "meeting")
            pending = [step for step in steps if not self.store.setup_done(a.agent_id, step)]
            await self.abilities.prepare_skills(ctx, agent)
            changed = not before.agent_id or any(
                self.store.setup_done(a.agent_id, step) for step in pending
            )
            return PersonalChatSkillsOutputDTO(await self.abilities.page(ctx, agent), changed)

    async def set_skill(
        self, ctx: CallContext, request: PersonalChatSkillSetInputDTO
    ) -> PersonalChatSkillSetOutputDTO:
        """按用户看过的修订修改同一位助手，不能由浏览器指定 Agent。"""
        if not self.skills_enabled:
            raise SubjectError("NOT_SUPPORTED", "当前组合未开放技能设置")
        async with self._sending, self.lifecycle:
            a = self.store.assistant() if self.store.personal_project() else None
            if not a or not a.agent_id:
                raise SubjectError("REVISION_CONFLICT", "请先打开技能列表")
            agent = {"project_id": a.project_id, "agent_id": a.agent_id}
            changed = await self.abilities.change(ctx, agent, request)
            return PersonalChatSkillSetOutputDTO(
                SkillSelection(request.key, request.enabled), changed
            )

    async def files(
        self, ctx: CallContext, request: PersonalChatFilesInputDTO
    ) -> PersonalChatFilesOutputDTO:
        """文件回执沿用原协议，技能状态使用当前助手的实时授权。"""
        if self.documents is None:
            raise SubjectError("NOT_SUPPORTED", "未启用助手文件")
        page = self.documents.files(request)
        assistant = self.store.assistant()
        agent = {"project_id": assistant.project_id, "agent_id": assistant.agent_id}
        return PersonalChatFilesOutputDTO(
            workspace=page.workspace,
            skill=await self.abilities.available(ctx, agent),
            items=page.items,
            next_before=page.next_before,
            data=page.data,
            next_offset=page.next_offset,
            shell_unavailable=page.shell_unavailable,
            shell_backend=page.shell_backend,
        )

    def _confirmed(self, chat_id: str) -> Conversation:
        if not self.recent(PersonalChatListInputDTO(chat_id=chat_id)).items:
            raise SubjectError("NOT_FOUND", "没有此对话")
        return self.store.chat(chat_id)

    def workspaces(
        self, request: PersonalChatWorkspacesInputDTO
    ) -> PersonalChatWorkspacesOutputDTO:
        """查询时只使用系统认领的项目和会话。"""
        if not self.documents or not self.directory_selection:
            raise SubjectError("NOT_SUPPORTED", "当前组合未启用工作区选择")
        branch = self._confirmed(request.chat_id).branch_id if request.chat_id is not None else None
        return self.documents.workspaces(self.store.personal_project(), branch, request)

    async def switch(
        self, ctx: CallContext, request: PersonalChatSwitchInputDTO
    ) -> PersonalChatSwitchOutputDTO:
        """与发送和归档共用准入顺序。撤销对正在进行的任务立即生效。"""
        if not self.documents or not self.directory_selection:
            raise SubjectError("NOT_SUPPORTED", "当前组合未启用工作区选择")
        async with self._sending, self.lifecycle:
            if request.register:
                if request.chat_id is not None or request.revoke or not request.directory:
                    raise SubjectError("INVALID_ARGUMENT", "登记工作区不能修改对话")
                self.store.reserve_assistant()
                assistant = await self._project(ctx)
                result = self.documents.register(resource_id(assistant.project_id), request)
                return PersonalChatSwitchOutputDTO(result, True)
            if request.chat_id is None:
                raise SubjectError("INVALID_ARGUMENT", "缺少对话标识")
            chat = self._confirmed(request.chat_id)
            assistant = self.store.assistant()
            self.store.membership(chat, assistant)
            address = chat.address(assistant)
            if not request.revoke:
                require_idle(
                    await self.call(
                        ctx,
                        "room_chat_read",
                        {
                            "project_id": address["project_id"],
                            "room_id": address["room_id"],
                            "summary": True,
                        },
                    )
                )
            self.store.membership(chat, assistant)
            return PersonalChatSwitchOutputDTO(await self.documents.switch(address, request), True)

    async def _project(self, ctx: CallContext) -> Assistant:
        a = self.store.assistant()
        if not a.project_id:
            p = await self.call(
                ctx,
                "project_create",
                {"request_id": "personal_" + a.seed, "name": "个人空间"},
            )
            a = replace(a, project_id=p["project_id"])
            self.store.save_assistant(a)
        return a

    async def draft(
        self, ctx: CallContext, req: PersonalChatDraftInputDTO
    ) -> PersonalChatDraftOutputDTO:
        """首次添加附件时取得专属上传地址，不创建助手、分支或投递。"""
        if not self.attachments_enabled:
            raise SubjectError("NOT_SUPPORTED", "此组合未开放附件")
        async with self._sending:
            c = self.store.draft(resource_id(req.chat_id), text(req.title, 160)[:36])
            a = await self._project(ctx)
            room = await self._room(ctx, a, c)
            return PersonalChatDraftOutputDTO(
                DraftAddress(
                    c.title, c.chat_id, resource_id(a.project_id), resource_id(room.room_id)
                ),
                not c.room_id,
            )

    async def _assistant(self, ctx: CallContext) -> Assistant:
        a = await self._project(ctx)
        if not a.template_id:
            t = await self.call(
                ctx,
                "template_create",
                {
                    "request_id": "template_" + a.seed,
                    "config": {
                        "metadata": {
                            "namespace": "personal",
                            "name": "chat_" + a.seed,
                            "title": "个人助手",
                        },
                        "prompt": {
                            "system_prompt": "你是小九，九夏的个人助手。帮助用户梳理问题和完成文字工作。如实说明能力边界。"
                        },
                        "available_members": [
                            {
                                "namespace": "ghrah",
                                "name": "core",
                                "member": "ghrah.core.conversation",
                                "version": "0.6.0",
                                "type": "operation",
                                "ability_type": "kernel",
                            }
                        ],
                    },
                },
            )
            a = replace(a, template_id=t["template_id"])
            self.store.save_assistant(a)
        if not a.agent_id:
            agent = await self.call(
                ctx,
                "project_agent_create",
                {
                    "project_id": a.project_id,
                    "request_id": "agent_" + a.seed,
                    "template_id": a.template_id,
                    "template_revision": 1,
                    "name": "小九",
                },
            )
            a = replace(a, agent_id=agent["agent_id"])
            self.store.save_assistant(a)
        return a

    async def _room(self, ctx: CallContext, a: Assistant, c: Conversation) -> Conversation:
        if not c.room_id:
            room = await self.call(
                ctx,
                "room_create",
                {
                    "project_id": a.project_id,
                    "request_id": "room_" + a.seed + c.chat_id,
                    "name": c.title,
                },
            )
            c = replace(c, room_id=room["room_id"])
            self.store.save_chat(c)
        return c

    async def _bind(self, ctx: CallContext, a: Assistant, c: Conversation) -> Conversation:
        c = await self._room(ctx, a, c)
        if not c.branch_id:
            branch = await self.call(
                ctx,
                "project_agent_branch_create",
                {
                    "project_id": a.project_id,
                    "agent_id": a.agent_id,
                    "request_id": "branch_" + a.seed + c.chat_id,
                    "name": "chat-" + c.chat_id,
                },
            )
            c = replace(c, branch_id=branch["branch_id"])
            self.store.save_chat(c)
        address = c.address(a)
        if not self.store.membership(c, a):
            await self.call(ctx, "room_member_add", {**address, "expected_revision": 0})
        if not c.bound:
            if not self.store.membership(c, a):
                raise SubjectError("ROOM_READ_ONLY", "未能确认私聊成员")
            c = replace(c, bound=1)
            self.store.save_chat(c)
        return c

    async def _model(
        self, ctx: CallContext, address: dict, req: PersonalChatSendInputDTO, sequence: int
    ) -> None:
        current = await self.call(ctx, "project_agent_branch_configuration", address)
        if current.get("pending_configuration"):
            raise SubjectError("MODEL_CHANGED", "模型变更尚未生效")
        if current["configuration"]["model_endpoint"] != req.endpoint:
            operation = "model_" + req.chat_id
            if req.mode == "existing":
                if req.expected_endpoint != current["configuration"]["model_endpoint"]:
                    raise SubjectError("MODEL_CHANGED", "当前对话的模型已变更")
                page = await self.call(
                    ctx,
                    "room_chat_read",
                    {
                        "project_id": address["project_id"],
                        "room_id": address["room_id"],
                        "summary": True,
                    },
                )
                require_idle(page)
                operation = f"switch_{req.chat_id}_{sequence}"
            await self.call(
                ctx,
                "project_agent_branch_configure",
                {
                    **address,
                    "request_id": operation,
                    "expected_head": current["head_node_id"],
                    **(
                        {"expected_revision": current["source_node_id"]}
                        if req.mode == "existing"
                        else {}
                    ),
                    "configuration": {
                        **current["configuration"],
                        "model_endpoint": req.endpoint,
                    },
                    "tool_policy_editable": False,
                },
            )
            current = await self.call(ctx, "project_agent_branch_configuration", address)
            if (
                current.get("pending_configuration")
                or current["configuration"]["model_endpoint"] != req.endpoint
            ):
                raise SubjectError("MODEL_CHANGED", "模型变更尚未生效")

    async def _ready(self, ctx: CallContext, a: Assistant, confirm: bool) -> None:
        scope = {"project_id": a.project_id, "agent_id": a.agent_id}
        state = await self.call(ctx, "project_agent_get", scope)
        run = state["runtime"]
        if run["phase"] == "unavailable" or not state["core"]:
            raise SubjectError("AGENT_UNAVAILABLE", "助手状态暂时不可用")
        needs_confirmation = run.get("recovery") or (
            a.started and run.get("desired_state") == "stopped"
        )
        if needs_confirmation and not confirm:
            raise SubjectError("START_REQUIRED", "助手已停用，请确认启动并发送")
        if run["phase"] != "ready" or run.get("desired_state") != "running":
            if run["phase"] in ("starting", "stopping"):
                raise SubjectError("AGENT_UNAVAILABLE", "助手状态正在变化，请稍后重试")
            self.store.save_assistant(replace(a, started=1))
            await self.call(ctx, "project_agent_start", scope)
            state = await self.call(ctx, "project_agent_get", scope)
            run = state["runtime"]
        if (
            run["phase"] != "ready"
            or run.get("desired_state") != "running"
            or not run.get("instance_id")
            or run["instance_id"] != (state["core"] or {}).get("instance_id")
        ):
            raise SubjectError("AGENT_UNAVAILABLE", "助手尚未就绪，请稍后重试")

    async def send(
        self, ctx: CallContext, req: PersonalChatSendInputDTO
    ) -> PersonalChatSendOutputDTO:
        """同一助手仅串行准备和受理，不等模型回复。"""
        resource_id(req.chat_id)
        request_key(req.client_request_id)
        if (
            req.workspace_revision < 0
            or (req.mode == "new" and req.workspace_revision)
            or (req.mode == "existing" and req.directory)
        ):
            raise SubjectError("INVALID_ARGUMENT", "只能在首次发送时指定目录")
        if req.expected_endpoint is not None and (
            req.mode != "existing" or not is_endpoint_name(req.expected_endpoint)
        ):
            raise SubjectError("INVALID_ARGUMENT", "切换模型需要核对原端点")
        if (
            (not req.text.strip() and not req.attachment_ids)
            or "\0" in req.text
            or not is_endpoint_name(req.endpoint)
        ):
            raise SubjectError("INVALID_ARGUMENT", "需要有效模型和正文或附件")
        async with self._sending:
            previous = self.store.receipt(req)
            if previous:
                return PersonalChatSendOutputDTO(previous, False)
            content: dict = {"text": req.text}
            if req.attachment_ids:
                if not self.attachments_enabled:
                    raise SubjectError("NOT_SUPPORTED", "此组合未开放附件")
                ids = req.attachment_ids
                if len(ids) > 7 or len(set(ids)) != len(ids):
                    raise SubjectError("INVALID_ARGUMENT", "每条消息最多七个不同附件")
                blocks = [{"type": "text", "text": req.text}] if req.text.strip() else []
                for id_ in ids:
                    item = self.store.attachment(req.chat_id, resource_id(id_))
                    kind = "image" if item.mime.startswith("image/") else "file"
                    blocks.append({"type": kind, "attachment_id": item.attachment_id})
                content = {"blocks": blocks}
            if (req.directory or req.workspace_revision) and not self.directory_selection:
                raise SubjectError("ACCESS_DENIED", "未启用工作区选择")
            if req.directory:
                page = self.workspaces(PersonalChatWorkspacesInputDTO(path=req.directory.path))
                candidate = page.candidate
                if not candidate or candidate.token != req.directory.token:
                    raise SubjectError("WORKSPACE_UNAVAILABLE", "目录已改变，请重新核对")
                if req.directory.preset_revision is not None and not any(
                    preset.revision == req.directory.preset_revision
                    and preset.directory == replace(req.directory, preset_revision=None)
                    for preset in page.presets
                ):
                    raise SubjectError("REVISION_CONFLICT", "工作区的新会话权限已改变")
                if req.directory.write and not candidate.write:
                    raise SubjectError("ACCESS_DENIED", "此目录只读")
            cursor = None
            while True:
                page = await self.call(ctx, "template_endpoints", {"cursor": cursor})
                if req.endpoint in page["items"]:
                    break
                cursor = page["next_cursor"]
                if cursor is None:
                    raise SubjectError("MODEL_UNAVAILABLE", "所选模型不可用，请重新选择")
            chat, sequence = self.store.reserve(req)
            try:
                a = await self._assistant(ctx)
                chat = await self._bind(ctx, a, chat)
                address = chat.address(a)
                async with self.lifecycle:
                    self.store.membership(chat, a)
                    agent = {"project_id": a.project_id, "agent_id": a.agent_id}
                    if self.ask_enabled:
                        await self.abilities.prepare_ask(ctx, agent)
                    await self.abilities.prepare_skills(ctx, agent)
                    if self.documents is not None:
                        await self.documents.prepare(ctx, address, req)
                    if req.mode == "new":
                        await self._model(ctx, address, req, sequence)
                    await self._ready(ctx, self.store.assistant(), req.confirm_start)
                    self.store.membership(chat, a)
                    if req.mode == "existing":
                        await self._model(ctx, address, req, sequence)
                        if chat.endpoint != req.endpoint:
                            self.store.save_chat(replace(chat, endpoint=req.endpoint))
                    if req.attachment_ids and self.documents is not None:
                        self.documents.stage_attachments(address, req)
                    await self.call(
                        ctx,
                        "room_chat_send",
                        {
                            **address,
                            "client_request_id": req.client_request_id,
                            **content,
                        },
                    )
            except SubjectError as exc:
                raise ChatError(exc.code, str(exc), "EFFECT_OCCURRED") from exc
            receipt = self.store.receipt(req)
            if not receipt:
                raise ChatError("CHAT_PENDING", "请用原请求核对投递结果")
            return PersonalChatSendOutputDTO(receipt, True)
