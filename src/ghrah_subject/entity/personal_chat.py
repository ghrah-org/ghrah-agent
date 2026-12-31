# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""个人私聊只接收用户意图，执行地址由 Subject 核定。"""

from dataclasses import dataclass
from typing import Literal

from .common import CommandResult
from .identifiers import resource_id


@dataclass(frozen=True, slots=True)
class PersonalChatListInputDTO:
    before: int | None = None
    archived: bool | None = False
    chat_id: str | None = None
    query: str = ""
    order: Literal["recent", "oldest", "title"] = "recent"


@dataclass(frozen=True, slots=True)
class Chat:
    chat_id: str
    title: str
    project_id: str
    room_id: str
    endpoint: str
    revision: int
    archived: bool
    agent_id: str | None = None
    branch_id: str | None = None
    forked: bool = False
    running: bool = False
    updated_at: str | None = None


@dataclass(frozen=True, slots=True)
class PersonalChatListOutputDTO:
    name: str
    items: tuple[Chat, ...]
    next_before: int | None
    attachments_enabled: bool = False
    skills_enabled: bool = False
    fork_enabled: bool = False


@dataclass(frozen=True, slots=True)
class PersonalChatForkInputDTO:
    chat_id: str
    turn_id: str
    new_chat_id: str
    title: str | None = None


@dataclass(frozen=True, slots=True)
class PersonalChatForkOutputDTO(CommandResult):
    value: Chat


@dataclass(frozen=True, slots=True)
class PersonalChatDeleteInputDTO:
    chat_id: str


@dataclass(frozen=True, slots=True)
class DeletedChat:
    chat_id: str


@dataclass(frozen=True, slots=True)
class PersonalChatDeleteOutputDTO(CommandResult):
    value: DeletedChat


@dataclass(frozen=True, slots=True)
class PersonalChatSkillsInputDTO:
    """准备默认助手的技能设置，不接受外部地址。"""


@dataclass(frozen=True, slots=True)
class SkillGroup:
    key: str
    title: str
    descriptions: tuple[str, ...]
    total: int
    enabled: int
    can_enable: bool
    ready: bool


@dataclass(frozen=True, slots=True)
class SkillPage:
    revision: str
    items: tuple[SkillGroup, ...]


@dataclass(frozen=True, slots=True)
class PersonalChatSkillsOutputDTO(CommandResult):
    value: SkillPage


@dataclass(frozen=True, slots=True)
class PersonalChatSkillSetInputDTO:
    key: str
    expected_revision: str
    enabled: bool


@dataclass(frozen=True, slots=True)
class SkillSelection:
    key: str
    enabled: bool


@dataclass(frozen=True, slots=True)
class PersonalChatSkillSetOutputDTO(CommandResult):
    value: SkillSelection


@dataclass(frozen=True, slots=True)
class DirectoryGrant:
    path: str
    token: str
    write: bool
    preset_revision: int | None = None


@dataclass(frozen=True, slots=True)
class ChatWorkspace:
    revision: int
    name: str
    path: str | None
    access: Literal["default", "read", "write", "off"]
    available: bool


@dataclass(frozen=True, slots=True)
class PersonalChatWorkspacesInputDTO:
    chat_id: str | None = None
    path: str | None = None
    browse: str | None = None
    chat_ids: tuple[str, ...] = ()
    after: int | None = None


@dataclass(frozen=True, slots=True)
class WorkspaceGroup:
    chat_id: str
    path: str | None
    revoked: bool


@dataclass(frozen=True, slots=True)
class WorkspacePreset:
    directory: DirectoryGrant
    revision: int


@dataclass(frozen=True, slots=True)
class PersonalChatWorkspacesOutputDTO:
    current: ChatWorkspace
    recent: tuple[str, ...]
    candidate: DirectoryGrant | None = None
    groups: tuple[WorkspaceGroup, ...] = ()
    presets: tuple[WorkspacePreset, ...] = ()
    next_after: int | None = None
    browse_dir: str | None = None
    browse_parent: str | None = None
    browse_entries: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class PersonalChatSwitchInputDTO:
    chat_id: str | None
    expected_revision: int
    directory: DirectoryGrant | None = None
    revoke: bool = False
    register: bool = False


@dataclass(frozen=True, slots=True)
class PersonalChatSwitchOutputDTO(CommandResult):
    value: ChatWorkspace


@dataclass(frozen=True, slots=True)
class PersonalChatSendInputDTO:
    chat_id: str
    client_request_id: str
    mode: Literal["new", "existing"]
    endpoint: str
    text: str
    confirm_start: bool = False
    expected_endpoint: str | None = None
    directory: DirectoryGrant | None = None
    workspace_revision: int = 0
    attachment_ids: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class PersonalChatDraftInputDTO:
    chat_id: str
    title: str


@dataclass(frozen=True, slots=True)
class DraftAddress:
    title: str
    chat_id: str
    project_id: str
    room_id: str


@dataclass(frozen=True, slots=True)
class PersonalChatDraftOutputDTO(CommandResult):
    value: DraftAddress


@dataclass(frozen=True, slots=True)
class Accepted:
    chat_id: str
    project_id: str
    room_id: str
    client_request_id: str
    message_id: str
    delivery_id: str


@dataclass(frozen=True, slots=True)
class PersonalChatSendOutputDTO(CommandResult):
    value: Accepted


@dataclass(frozen=True, slots=True)
class Assistant:
    seed: str
    project_id: str | None
    template_id: str | None
    agent_id: str | None
    started: int


@dataclass(frozen=True, slots=True)
class Conversation:
    chat_id: str
    first_request: str
    title: str
    endpoint: str
    room_id: str | None
    branch_id: str | None
    bound: int

    def address(self, assistant: Assistant) -> dict[str, str]:
        """仅对完整的会话绑定生成显式收件地址。"""
        if not (assistant.project_id and assistant.agent_id and self.room_id and self.branch_id):
            raise ValueError("个人助手执行地址尚未装配")
        return {
            "project_id": resource_id(assistant.project_id),
            "agent_id": resource_id(assistant.agent_id),
            "room_id": resource_id(self.room_id),
            "branch_id": resource_id(self.branch_id),
        }


@dataclass(frozen=True, slots=True)
class PersonalChatFilesInputDTO:
    chat_id: str
    file_id: str | None = None
    offset: int = 0
    before: int | None = None


@dataclass(frozen=True, slots=True)
class Artifact:
    file_id: str
    delivery_id: str
    name: str
    size: int
    workspace: str = ""
    current: bool = True


@dataclass(frozen=True, slots=True)
class ArtifactPage:
    """工作区返回的成果及分块内容。"""

    workspace: str | None
    items: tuple[Artifact, ...]
    next_before: int | None = None
    data: str | None = None
    next_offset: int | None = None
    shell_unavailable: str | None = None
    shell_backend: str | None = None


@dataclass(frozen=True, slots=True)
class PersonalChatFilesOutputDTO:
    workspace: str | None
    skill: bool
    items: tuple[Artifact, ...]
    next_before: int | None = None
    data: str | None = None
    next_offset: int | None = None
    shell_unavailable: str | None = None
    shell_backend: str | None = None
