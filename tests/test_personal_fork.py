# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""验证个人会话分叉（personal_chat_fork）存储、幂等与工作区继承。"""

import asyncio
import sqlite3
from uuid import uuid4

from ghrah_subject.adapters.persistence.personal import PersonalStore
from ghrah_subject.entity.common import CallContext
from ghrah_subject.entity.personal_chat import (
    Conversation,
    PersonalChatForkInputDTO,
    PersonalChatSendInputDTO,
)
from ghrah_subject.service.personal_chat import PersonalChat
from ghrah_subject.storage import (
    AGENT_SCHEMA,
    PERSONAL_SCHEMA,
    ROOM_MEMBERS_SCHEMA,
    SCHEMA,
    TEMPLATE_SCHEMA,
)


def _make_db() -> tuple[sqlite3.Connection, dict[str, str]]:
    db = sqlite3.connect(":memory:", isolation_level=None)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA + TEMPLATE_SCHEMA + AGENT_SCHEMA + ROOM_MEMBERS_SCHEMA + PERSONAL_SCHEMA)
    ids = {
        "project_id": uuid4().hex,
        "agent_id": uuid4().hex,
        "room_id": uuid4().hex,
        "branch_id": uuid4().hex,
        "chat_id": uuid4().hex,
        "req_id": uuid4().hex,
        "msg_id": uuid4().hex,
        "deliv_id": uuid4().hex,
        "turn_id": uuid4().hex,
    }
    db.execute("INSERT INTO projects VALUES(?,'个人空间','',0,0,0)", (ids["project_id"],))
    db.execute(
        "INSERT INTO agent_templates VALUES(?,1,1,'v1','{}','{}','{}','{}','[]','{}','{}',1,'2026-01-01','2026-01-01',NULL)",
        ("tpl1",),
    )
    db.execute(
        "INSERT INTO project_agents VALUES(?,?,'tpl1',1,'小九','',0,0)",
        (ids["agent_id"], ids["project_id"]),
    )
    db.execute("INSERT INTO rooms VALUES(?,?,'原对话',0,0)", (ids["room_id"], ids["project_id"]))
    db.execute(
        "INSERT INTO personal_assistant VALUES(1,'seed1',?,'tpl1',?,1)",
        (ids["project_id"], ids["agent_id"]),
    )
    db.execute(
        "INSERT INTO personal_chats VALUES(?,?,?,'glm-5.3',?,?,1)",
        (ids["chat_id"], ids["req_id"], "原对话", ids["room_id"], ids["branch_id"]),
    )
    db.execute(
        "INSERT INTO personal_sends(request_id,chat_id,fingerprint) VALUES(?,?,'fp1')",
        (ids["req_id"], ids["chat_id"]),
    )
    db.execute(
        "INSERT INTO room_turns VALUES(?,?,?,?,1,?,?,?)",
        (
            ids["req_id"],
            ids["room_id"],
            ids["agent_id"],
            ids["branch_id"],
            ids["msg_id"],
            ids["turn_id"],
            ids["deliv_id"],
        ),
    )
    db.execute(
        "INSERT INTO room_members VALUES(?,?,?,1)",
        (ids["room_id"], ids["agent_id"], ids["branch_id"]),
    )
    return db, ids


def test_personal_chat_fork_and_subsequent_send_reserve() -> None:
    db, ids = _make_db()
    store = PersonalStore(db)
    new_chat_id = uuid4().hex
    new_branch_id = uuid4().hex
    new_room_id = uuid4().hex
    node_id = uuid4().hex
    calls: list[tuple[str, dict]] = []

    async def fake_call(_ctx: CallContext, action: str, args: dict) -> dict:
        calls.append((action, args))
        if action == "project_agent_chain_history":
            return {"items": [{"node_id": node_id, "turn_id": ids["turn_id"], "settlement": "completed"}], "next_cursor": None}
        if action == "project_agent_chain_turn":
            return {"steps": [{"node_id": node_id, "kind": "turn_completed"}]}
        if action == "project_agent_chain_fork":
            assert args["request_id"] == "fork_seed1" + new_chat_id
            return {"branch_id": new_branch_id}
        if action == "room_create":
            db.execute(
                "INSERT INTO rooms VALUES(?,?,?,0,0)",
                (new_room_id, ids["project_id"], args["name"]),
            )
            return {"room_id": new_room_id}
        if action == "room_member_add":
            db.execute(
                "INSERT INTO room_members VALUES(?,?,?,1)",
                (new_room_id, ids["agent_id"], new_branch_id),
            )
            return {"ok": True}
        raise AssertionError(f"unexpected action {action}")

    service = PersonalChat(store, fake_call, asyncio.Lock(), skills=None)  # type: ignore[arg-type]
    service.fork_enabled = True
    ctx = CallContext(principal="observer", resource="/project", invocation_id="inv1", deadline=None)
    out = asyncio.run(
        service.fork(ctx, PersonalChatForkInputDTO(ids["chat_id"], ids["turn_id"], new_chat_id))
    )
    assert out.changed is True
    assert out.value.chat_id == new_chat_id
    assert out.value.room_id == new_room_id
    assert out.value.branch_id == new_branch_id
    assert out.value.forked is True
    assert out.value.title == "原对话（分叉）"

    # 分叉会话立即出现在最近对话顶部且标记 forked=True
    listing = service.recent(None, False, None)
    assert listing.fork_enabled is True
    assert [c.chat_id for c in listing.items] == [new_chat_id, ids["chat_id"]]
    assert listing.items[0].forked is True

    # 幂等重放直接返回原分叉会话，不重复创建分支
    again = asyncio.run(
        service.fork(ctx, PersonalChatForkInputDTO(ids["chat_id"], ids["turn_id"], new_chat_id))
    )
    assert again.changed is False
    assert again.value.chat_id == new_chat_id

    # 分叉会话可以直接继续发送消息（mode="existing" 不报 CHAT_PENDING）
    conv, seq = store.reserve(
        PersonalChatSendInputDTO(
            chat_id=new_chat_id,
            client_request_id=uuid4().hex,
            mode="existing",
            endpoint="glm-5.3",
            text="在分叉里继续讨论",
        )
    )
    assert isinstance(conv, Conversation) and conv.branch_id == new_branch_id and seq > 0
