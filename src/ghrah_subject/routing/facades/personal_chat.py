# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""Observer 个人助手入口。"""

from dataclasses import dataclass

from ...entity import personal_chat as dto
from ...entity.common import CallContext
from ...service.personal_chat import PersonalChat
from ..actions import Action, implements


@dataclass(frozen=True, slots=True)
class PersonalChatFacade:
    service: PersonalChat

    @implements(Action.PERSONAL_CHAT_LIST)
    async def list(
        self, ctx: CallContext, request: dto.PersonalChatListInputDTO
    ) -> dto.PersonalChatListOutputDTO:
        """读取个人会话摘要及分支运行状态。"""
        return await self.service.recent_live(ctx, request.before, request.archived, request.chat_id)

    @implements(Action.PERSONAL_CHAT_SKILLS)
    async def skills(
        self, ctx: CallContext, request: dto.PersonalChatSkillsInputDTO
    ) -> dto.PersonalChatSkillsOutputDTO:
        """打开助手技能设置，首次使用可在发送前准备助手。"""
        return await self.service.open_skills(ctx)

    @implements(Action.PERSONAL_CHAT_SKILL_SET)
    async def set_skill(
        self, ctx: CallContext, request: dto.PersonalChatSkillSetInputDTO
    ) -> dto.PersonalChatSkillSetOutputDTO:
        """切换一组纯文本技能。"""
        return await self.service.set_skill(ctx, request)

    @implements(Action.PERSONAL_CHAT_WORKSPACES)
    async def workspaces(
        self, ctx: CallContext, request: dto.PersonalChatWorkspacesInputDTO
    ) -> dto.PersonalChatWorkspacesOutputDTO:
        """获取本对话的有效目录，也可在首次发送前核对候选路径。"""
        return self.service.workspaces(request)

    @implements(Action.PERSONAL_CHAT_SWITCH)
    async def switch(
        self, ctx: CallContext, request: dto.PersonalChatSwitchInputDTO
    ) -> dto.PersonalChatSwitchOutputDTO:
        """只更改指定私聊的文件范围。"""
        return await self.service.switch(ctx, request)

    @implements(Action.PERSONAL_CHAT_FILES)
    async def files(
        self, ctx: CallContext, request: dto.PersonalChatFilesInputDTO
    ) -> dto.PersonalChatFilesOutputDTO:
        """查看本段私聊已确认写入的文件。"""
        return await self.service.files(ctx, request)

    @implements(Action.PERSONAL_CHAT_DRAFT)
    async def draft(
        self, ctx: CallContext, request: dto.PersonalChatDraftInputDTO
    ) -> dto.PersonalChatDraftOutputDTO:
        """为首次发送的附件准备上传地址。"""
        return await self.service.draft(ctx, request)

    @implements(Action.PERSONAL_CHAT_SEND)
    async def send(
        self, ctx: CallContext, request: dto.PersonalChatSendInputDTO
    ) -> dto.PersonalChatSendOutputDTO:
        """发送私聊消息和本会话附件。"""
        return await self.service.send(ctx, request)

    @implements(Action.PERSONAL_CHAT_FORK)
    async def fork(
        self, ctx: CallContext, request: dto.PersonalChatForkInputDTO
    ) -> dto.PersonalChatForkOutputDTO:
        """从指定轮次派生新私聊分支。"""
        return await self.service.fork(ctx, request)

    @implements(Action.PERSONAL_CHAT_DELETE)
    async def delete(
        self, ctx: CallContext, request: dto.PersonalChatDeleteInputDTO
    ) -> dto.PersonalChatDeleteOutputDTO:
        """删除一条私聊会话。"""
        return await self.service.delete(ctx, request)
