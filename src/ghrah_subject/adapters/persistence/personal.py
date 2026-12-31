# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""在主库记录个人空间的创建进度。消息和投递事实仍来自原有表。"""

import hashlib
import json
import sqlite3
from uuid import uuid4

from ...entity.common import SubjectError
from ...entity.personal_chat import (
    Accepted,
    Assistant,
    Chat,
    Conversation,
    PersonalChatListInputDTO,
    PersonalChatListOutputDTO,
    PersonalChatSendInputDTO,
)
from ...entity.room_attachments import Attachment
from ...storage import transaction
from .attachments import SQLiteAttachmentReader


class PersonalStore:
    """一份 Project 主库对应一个个人助手，未确认投递不进入列表。"""

    def __init__(self, db: sqlite3.Connection):
        self.db = db

    def setup_done(self, agent_id: str, step: str) -> bool:
        """只查首次装配命令是否完成，避免用户移除成员后自动重新添加。"""
        return (
            self.db.execute(
                "SELECT 1 FROM requests WHERE principal='personal' AND action=? AND request_id=?",
                ("setup_" + step, agent_id),
            ).fetchone()
            is not None
        )

    def finish_setup(self, agent_id: str, step: str) -> None:
        """复用主库幂等回执，不保存能力状态、版本或权限副本。"""
        self.db.execute(
            """INSERT OR IGNORE INTO requests(principal,action,request_id,arguments,result)
               VALUES('personal',?,?,'{}','{}')""",
            ("setup_" + step, agent_id),
        )

    def recent(self, request: PersonalChatListInputDTO) -> PersonalChatListOutputDTO:
        """先检索已确认或已分叉的会话，再以最后序号定位分页，同名时最近的排在前面。"""
        name = self.db.execute("""SELECT a.name FROM personal_assistant p
            JOIN project_agents a USING(agent_id)""").fetchone()
        condition, ordering = {
            "recent": ("last_seq < :cursor", "last_seq DESC"),
            "oldest": ("last_seq > :cursor", "last_seq ASC"),
            "title": (
                """(title COLLATE NOCASE, -last_seq) >
                   (SELECT title, -last_seq FROM chats WHERE last_seq=:cursor)""",
                "title COLLATE NOCASE, last_seq DESC",
            ),
        }[request.order]
        rows = self.db.execute(
            f"""WITH chats AS (
              SELECT c.chat_id,r.name AS title,r.project_id,r.room_id,c.endpoint,r.revision,
                     r.archived,max(s.seq) AS last_seq,a.agent_id,c.branch_id,
                     max(CASE WHEN s.request_id='fork:' || c.chat_id THEN 1 ELSE 0 END) AS forked
              FROM personal_sends s JOIN personal_chats c USING(chat_id)
              JOIN rooms r USING(room_id)
              JOIN personal_assistant a ON a.project_id=r.project_id
              LEFT JOIN room_turns t ON t.client_request_id=s.request_id AND t.room_id=c.room_id
                  AND t.agent_id=a.agent_id AND t.branch_id=c.branch_id
              WHERE (t.delivery_id IS NOT NULL OR s.request_id='fork:' || c.chat_id)
                AND (c.chat_id=:id OR (:id IS NULL AND (:archived IS NULL OR r.archived=:archived)
                     AND (:query='' OR instr(lower(r.name),lower(:query))>0)))
              GROUP BY c.chat_id
            )
            SELECT * FROM chats WHERE :cursor IS NULL OR {condition}
            ORDER BY {ordering} LIMIT 31""",
            {
                "id": request.chat_id,
                "archived": request.archived,
                "query": request.query.strip(),
                "cursor": request.before,
            },
        ).fetchall()
        return PersonalChatListOutputDTO(
            name[0] if name else "小九",
            tuple(
                Chat(*row[:6], bool(row[6]), row[8], row[9], bool(row[10]))
                for row in rows[:30]
            ),
            rows[29][7] if len(rows) > 30 else None,
        )

    def receipt(self, req: PersonalChatSendInputDTO) -> Accepted | None:
        """原号只能匹配相同内容、端点、会话和操作。"""
        row = self.db.execute(
            """SELECT s.fingerprint,r.project_id,c.room_id,t.message_id,t.delivery_id
            FROM personal_sends s JOIN personal_chats c USING(chat_id)
            LEFT JOIN rooms r USING(room_id)
            LEFT JOIN room_turns t ON t.client_request_id=s.request_id AND t.room_id=c.room_id
                AND t.branch_id=c.branch_id AND t.agent_id=(SELECT agent_id FROM personal_assistant)
            WHERE s.request_id=?""",
            (req.client_request_id,),
        ).fetchone()
        if row is not None:
            if row[0] != _fingerprint(req):
                raise SubjectError("IDEMPOTENCY_CONFLICT", "原请求已用于另一条消息")
            if row[4]:
                return Accepted(req.chat_id, row[1], row[2], req.client_request_id, row[3], row[4])
        return None

    def reserve_assistant(self) -> bool:
        """显式打开技能设置时可先认领助手，不创建对话。"""
        return (
            self.db.execute(
                "INSERT OR IGNORE INTO personal_assistant(singleton,seed) VALUES(1,?)",
                (uuid4().hex,),
            ).rowcount
            == 1
        )

    def draft(self, chat_id: str, title: str) -> Conversation:
        """附件草稿只占用一个空室。冒号不能出现在真实发送请求号中。"""
        with transaction(self.db):
            self.reserve_assistant()
            self.db.execute(
                """INSERT OR IGNORE INTO personal_chats(chat_id,first_request,title,endpoint)
                   VALUES (?,?,?,'')""",
                (chat_id, "draft:" + chat_id, title),
            )
            chat = self.chat(chat_id)
            if chat.first_request != "draft:" + chat_id:
                raise SubjectError("CONFLICT", "此草稿已经发送，请查看最近对话")
            return chat

    def attachment(self, chat_id: str, attachment_id: str) -> Attachment:
        """只读本会话已经提交的附件，拒绝尚未准备地址的会话。"""
        row = self.db.execute(
            """SELECT p.project_id,c.room_id FROM personal_chats c
               JOIN rooms r USING(room_id) JOIN personal_assistant p USING(project_id)
               WHERE c.chat_id=?""",
            (chat_id,),
        ).fetchone()
        item = SQLiteAttachmentReader(self.db).describe(*row, attachment_id) if row else None
        if item is None:
            raise SubjectError("ATTACHMENT_NOT_FOUND", "此对话没有该附件")
        return item

    def reserve(self, req: PersonalChatSendInputDTO) -> tuple[Conversation, int]:
        """原子认领首次请求，不持有跨调用的写事务。"""
        with transaction(self.db):
            retry = self.db.execute(
                "SELECT seq FROM personal_sends WHERE request_id=?",
                (req.client_request_id,),
            ).fetchone()
            old = self.db.execute(
                "SELECT * FROM personal_chats WHERE chat_id=?", (req.chat_id,)
            ).fetchone()
            if old and old["first_request"] == "draft:" + req.chat_id and req.mode == "new":
                if not req.attachment_ids:
                    raise SubjectError("INVALID_ARGUMENT", "附件草稿需要附带文件")
                self.db.execute(
                    "UPDATE personal_chats SET first_request=?,endpoint=? WHERE chat_id=?",
                    (req.client_request_id, req.endpoint, req.chat_id),
                )
            elif old is None:
                if req.mode != "new":
                    raise SubjectError("NOT_FOUND", "私聊不存在")
                title = req.text.strip().splitlines()[0][:36]
                self.reserve_assistant()
                self.db.execute(
                    """INSERT INTO personal_chats(chat_id,first_request,title,endpoint)
                    VALUES (?,?,?,?)""",
                    (req.chat_id, req.client_request_id, title, req.endpoint),
                )
            else:
                if req.mode == "new" and old["first_request"] != req.client_request_id:
                    raise SubjectError("IDEMPOTENCY_CONFLICT", "此会话已有首发请求")
                if (
                    req.mode == "existing"
                    and not (old["first_request"].startswith("fork:") and old["bound"] == 1)
                    and not self.db.execute(
                        """SELECT 1 FROM room_turns WHERE client_request_id=?
                        AND room_id=? AND branch_id=? AND delivery_id IS NOT NULL""",
                        (old["first_request"], old["room_id"], old["branch_id"]),
                    ).fetchone()
                ):
                    raise SubjectError("CHAT_PENDING", "请先确认首条消息")
                expected = req.expected_endpoint or req.endpoint
                if old["endpoint"] != expected and not (retry and old["endpoint"] == req.endpoint):
                    raise SubjectError("MODEL_CHANGED", "请核对当前私聊模型")
            if retry:
                sequence = retry[0]
            else:
                if self.db.execute(
                    "SELECT 1 FROM room_turns WHERE client_request_id=?",
                    (req.client_request_id,),
                ).fetchone():
                    raise SubjectError("IDEMPOTENCY_CONFLICT", "此消息编号已被使用")
                sequence = self.db.execute(
                    "INSERT INTO personal_sends(request_id,chat_id,fingerprint) VALUES(?,?,?)",
                    (req.client_request_id, req.chat_id, _fingerprint(req)),
                ).lastrowid
            return self.chat(req.chat_id), sequence

    def personal_project(self) -> str | None:
        """首次发送前没有个人项目，查询不提前认领。"""
        row = self.db.execute("SELECT project_id FROM personal_assistant").fetchone()
        return row[0] if row else None

    def assistant(self) -> Assistant:
        """读取已认领的单例。"""
        return Assistant(
            *self.db.execute(
                "SELECT seed,project_id,template_id,agent_id,started FROM personal_assistant"
            ).fetchone()
        )

    def chat(self, chat_id: str) -> Conversation:
        """读取本次准备进度。"""
        return Conversation(
            *self.db.execute("SELECT * FROM personal_chats WHERE chat_id=?", (chat_id,)).fetchone()
        )

    def save_assistant(self, value: Assistant) -> None:
        """记录一次已确认的装配步骤，停用标记不会被旧写覆盖。"""
        self.db.execute(
            """UPDATE personal_assistant SET project_id=?,template_id=?,agent_id=?,
            started=max(started,?) WHERE seed=?""",
            (
                value.project_id,
                value.template_id,
                value.agent_id,
                value.started,
                value.seed,
            ),
        )

    def save_chat(self, value: Conversation) -> None:
        """记录已核定的地址和已回读的模型。"""
        self.db.execute(
            "UPDATE personal_chats SET room_id=?,branch_id=?,bound=?,endpoint=? WHERE chat_id=?",
            (value.room_id, value.branch_id, value.bound, value.endpoint, value.chat_id),
        )

    def save_forked_chat(self, value: Conversation, source_chat_id: str, turn_id: str) -> None:
        """原子记录已绑定完成的分叉会话及其列表排序占位。"""
        marker = "fork:" + value.chat_id
        fingerprint = hashlib.sha256(
            f"fork:{value.chat_id}:{source_chat_id}:{turn_id}".encode()
        ).hexdigest()
        with transaction(self.db):
            self.db.execute(
                """INSERT INTO personal_chats(chat_id,first_request,title,endpoint,room_id,branch_id,bound)
                   VALUES (?,?,?,?,?,?,1)""",
                (
                    value.chat_id,
                    marker,
                    value.title,
                    value.endpoint,
                    value.room_id,
                    value.branch_id,
                ),
            )
            self.db.execute(
                "INSERT INTO personal_sends(request_id,chat_id,fingerprint) VALUES(?,?,?)",
                (marker, value.chat_id, fingerprint),
            )

    def membership(self, chat: Conversation, assistant: Assistant) -> bool:
        """仅全新空室可以继续首次入房。任何冲突均不得自动修复。"""
        row = self.db.execute(
            """SELECT r.revision,r.archived,p.archived,a.archived,d.agent_id
            FROM rooms r JOIN projects p USING(project_id) JOIN project_agents a USING(project_id)
            LEFT JOIN agent_deletions d ON d.agent_id=a.agent_id
            WHERE r.room_id=? AND r.project_id=? AND a.agent_id=?""",
            (chat.room_id, assistant.project_id, assistant.agent_id),
        ).fetchone()
        if row and not any(row[1:]):
            members = self.db.execute(
                "SELECT agent_id,default_branch_id,active FROM room_members WHERE room_id=?",
                (chat.room_id,),
            ).fetchall()
            if not members and not chat.bound and row[0] == 0:
                return False
            if len(members) == 1 and tuple(members[0]) == (
                assistant.agent_id,
                chat.branch_id,
                1,
            ):
                return True
        raise SubjectError("ROOM_READ_ONLY", "私聊成员或归属已变化，请先核对")


    def delete_chat(self, chat_id: str) -> bool:
        """原子移除私聊记录与发送索引，不影响房间和链上历史外键。"""
        with transaction(self.db):
            self.db.execute("DELETE FROM personal_sends WHERE chat_id=?", (chat_id,))
            deleted = self.db.execute(
                "DELETE FROM personal_chats WHERE chat_id=?", (chat_id,)
            ).rowcount
            return deleted > 0


def _fingerprint(req: PersonalChatSendInputDTO) -> str:
    parts = [req.chat_id, req.mode, req.endpoint, req.text]
    if req.expected_endpoint is not None:
        parts.append(req.expected_endpoint)
    if req.workspace_revision or req.directory:
        folder = req.directory
        parts.append(
            [req.workspace_revision, [folder.path, folder.token, folder.write] if folder else None]
        )
        if folder and folder.preset_revision is not None:
            parts.append({"preset_revision": folder.preset_revision})
    if req.attachment_ids:
        parts.append({"attachment_ids": req.attachment_ids})
    payload = json.dumps(parts, ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def guard_private(db: sqlite3.Connection, action: str, args: dict) -> None:
    """普通入口不得借私聊地址改收件人或绕过私聊的模型确认。"""
    if action not in {
        "room_member_add",
        "room_member_remove",
        "room_member_set_default_branch",
        "room_chat_send",
        "project_agent_branch_configure",
        "project_agent_branch_update",
        "message_send",
        "project_agent_managed_message_send",
    }:
        return
    inner = args.get("arguments")
    branch = args.get("branch_id")
    if isinstance(inner, dict):
        branch = inner.get("branch_id", branch)
    room = args.get("room_id")
    row = db.execute(
        """SELECT 1 FROM personal_chats WHERE room_id=? OR branch_id=?""",
        (
            room if isinstance(room, str) else None,
            branch if isinstance(branch, str) else None,
        ),
    ).fetchone()
    if row:
        raise SubjectError("ACCESS_DENIED", "请通过私聊入口操作此会话")
