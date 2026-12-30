"""验证项目成员权限、跨用户 project_id 隔离、幂等隔离及 v14 升级。"""

import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from ghrah_kernel.context import ProviderContext

from ghrah_subject.project_members import extract_actor
from ghrah_subject.protocol import BROWSER, ProjectProtocol
from ghrah_subject.storage import (
    AGENT_DELETION_UPGRADE,
    AGENT_SCHEMA,
    APPEARANCE_UPGRADE,
    APPLICATION_ID,
    PROJECT_RECOVERY_UPGRADE,
    ROOM_ATTACHMENTS_SCHEMA,
    ROOM_MEMBERS_SCHEMA,
    SCHEMA,
    SCHEMA_VERSION,
    TEMPLATE_SCHEMA,
    SubjectError,
    open_database,
)

ALICE = {
    "user_id": "1" * 32,
    "username": "alice",
    "display_name": "爱丽丝",
    "is_admin": True,
}
BOB = {
    "user_id": "2" * 32,
    "username": "bob",
    "display_name": "鲍勃",
    "is_admin": False,
}
CHARLIE = {
    "user_id": "3" * 32,
    "username": "charlie",
    "display_name": "查理",
    "is_admin": False,
}


def _browser_context() -> ProviderContext:
    return ProviderContext(
        "ghrah:observer:service",
        "session:1",
        "domain:1",
        "system",
        "scheme:1",
        BROWSER,
    )


def _create_v14_database(path: Path) -> str:
    project_id = "a" * 32
    with closing(sqlite3.connect(path, isolation_level=None)) as db:
        db.executescript(
            f"BEGIN IMMEDIATE; {SCHEMA} {TEMPLATE_SCHEMA} {AGENT_SCHEMA} "
            f"{ROOM_MEMBERS_SCHEMA} {ROOM_ATTACHMENTS_SCHEMA} {PROJECT_RECOVERY_UPGRADE} "
            f"{AGENT_DELETION_UPGRADE} {APPEARANCE_UPGRADE} "
            f"PRAGMA application_id = {APPLICATION_ID}; "
            f"PRAGMA user_version = 14; COMMIT;"
        )
        db.execute(
            "INSERT INTO projects (project_id, name, description) VALUES (?, ?, ?)",
            (project_id, "遗留项目", "升级前数据"),
        )
    return project_id


async def test_v14_upgrade_and_legacy_admin_claim(tmp_path):
    db_path = tmp_path / "subject.sqlite3"
    legacy_id = _create_v14_database(db_path)
    with open_database(db_path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        proto = ProjectProtocol(db, data_dir=tmp_path)
        ctx = _browser_context()

        bob_list = await proto.invoke(BROWSER, ctx, "project_list", {}, actor=BOB)
        assert bob_list["items"] == []
        with pytest.raises(SubjectError) as exc:
            await proto.invoke(BROWSER, ctx, "project_get", {"project_id": legacy_id}, actor=BOB)
        assert exc.value.code == "ACCESS_DENIED"

        alice_list = await proto.invoke(BROWSER, ctx, "project_list", {}, actor=ALICE)
        assert [item["project_id"] for item in alice_list["items"]] == [legacy_id]
        assert alice_list["items"][0]["member_role"] == "owner"

        with pytest.raises(SubjectError) as exc:
            await proto.invoke(BROWSER, ctx, "project_get", {"project_id": legacy_id}, actor=BOB)
        assert exc.value.code == "ACCESS_DENIED"


async def test_cross_user_isolation_and_member_grant_revoke(tmp_path):
    ws_dir = tmp_path / "ws"
    ws_dir.mkdir()
    (ws_dir / "note.txt").write_text("secret", encoding="utf-8")
    with open_database(tmp_path / "subject.sqlite3") as db:
        proto = ProjectProtocol(db, data_dir=tmp_path)
        ctx = _browser_context()

        created = await proto.invoke(
            BROWSER,
            ctx,
            "project_create",
            {"request_id": "req-1", "name": "Alice 项目"},
            actor=ALICE,
        )
        pid = created.value["project_id"]
        assert created.value["member_role"] == "owner"

        bob_created = await proto.invoke(
            BROWSER,
            ctx,
            "project_create",
            {"request_id": "req-1", "name": "Bob 项目"},
            actor=BOB,
        )
        assert bob_created.value["project_id"] != pid

        room = await proto.invoke(
            BROWSER,
            ctx,
            "room_create",
            {"request_id": "room-1", "project_id": pid, "name": "讨论区"},
            actor=ALICE,
        )
        rid = room.value["room_id"]
        ws = await proto.invoke(
            BROWSER,
            ctx,
            "workspace_attach",
            {
                "request_id": "ws-1",
                "project_id": pid,
                "expected_revision": 0,
                "name": "代码库",
                "path": str(ws_dir),
            },
            actor=ALICE,
        )
        wid = ws.value["workspace_id"]
        reserved = await proto.invoke(
            BROWSER,
            ctx,
            "room_attachment_reserve",
            {"project_id": pid, "room_id": rid},
            actor=ALICE,
        )
        upload_token = reserved.value["upload_token"]

        for action, args in (
            ("project_get", {"project_id": pid}),
            (
                "project_update",
                {"project_id": pid, "expected_revision": 0, "name": "篡改", "description": ""},
            ),
            ("project_archive", {"project_id": pid, "expected_revision": 0}),
            ("room_list", {"project_id": pid}),
            ("room_get", {"project_id": pid, "room_id": rid}),
            ("workspace_list", {"project_id": pid}),
            ("workspace_browse", {"project_id": pid, "workspace_id": wid}),
            (
                "workspace_file_preview",
                {"project_id": pid, "workspace_id": wid, "path": "note.txt"},
            ),
            ("project_member_list", {"project_id": pid}),
            (
                "room_attachment_begin",
                {"filename": "hack.txt", "upload_token": upload_token},
            ),
        ):
            with pytest.raises(SubjectError) as exc:
                await proto.invoke(BROWSER, ctx, action, args, actor=BOB)
            assert exc.value.code == "ACCESS_DENIED", action

        added = await proto.invoke(
            BROWSER,
            ctx,
            "project_member_add",
            {
                "project_id": pid,
                "user_id": BOB["user_id"],
                "username": BOB["username"],
                "display_name": BOB["display_name"],
                "role": "member",
            },
            actor=ALICE,
        )
        assert added.changed is True
        assert added.value["role"] == "member"

        bob_proj = await proto.invoke(BROWSER, ctx, "project_get", {"project_id": pid}, actor=BOB)
        assert bob_proj["member_role"] == "member"
        bob_rooms = await proto.invoke(BROWSER, ctx, "room_list", {"project_id": pid}, actor=BOB)
        assert [item["room_id"] for item in bob_rooms["items"]] == [rid]
        preview = await proto.invoke(
            BROWSER,
            ctx,
            "workspace_file_preview",
            {"project_id": pid, "workspace_id": wid, "path": "note.txt"},
            actor=BOB,
        )
        assert preview["content"] == "secret"

        for owner_action, args in (
            (
                "project_update",
                {"project_id": pid, "expected_revision": 0, "name": "改名", "description": ""},
            ),
            ("project_archive", {"project_id": pid, "expected_revision": 0}),
            (
                "project_member_add",
                {
                    "project_id": pid,
                    "user_id": CHARLIE["user_id"],
                    "username": CHARLIE["username"],
                    "display_name": CHARLIE["display_name"],
                    "role": "member",
                },
            ),
            ("project_member_remove", {"project_id": pid, "user_id": ALICE["user_id"]}),
        ):
            with pytest.raises(SubjectError) as exc:
                await proto.invoke(BROWSER, ctx, owner_action, args, actor=BOB)
            assert exc.value.code == "ACCESS_DENIED", owner_action

        with pytest.raises(SubjectError) as exc:
            await proto.invoke(
                BROWSER,
                ctx,
                "project_member_remove",
                {"project_id": pid, "user_id": ALICE["user_id"]},
                actor=ALICE,
            )
        assert exc.value.code == "CONFLICT"

        removed = await proto.invoke(
            BROWSER,
            ctx,
            "project_member_remove",
            {"project_id": pid, "user_id": BOB["user_id"]},
            actor=ALICE,
        )
        assert removed.changed is True
        with pytest.raises(SubjectError) as exc:
            await proto.invoke(BROWSER, ctx, "project_get", {"project_id": pid}, actor=BOB)
        assert exc.value.code == "ACCESS_DENIED"


def test_extract_actor_rejects_untrusted_callers():
    with pytest.raises(SubjectError) as exc:
        extract_actor({"_actor": ALICE}, allow=False)
    assert exc.value.code == "INVALID_ARGUMENT"
    actor, clean = extract_actor({"limit": 10, "_actor": ALICE}, allow=True)
    assert actor == ALICE
    assert clean == {"limit": 10}


async def test_v15_members_survive_personal_chat_upgrade(tmp_path):
    from ghrah_subject.storage import PROJECT_MEMBERS_SCHEMA

    path = tmp_path / "subject.sqlite3"
    pid = _create_v14_database(path)
    with closing(sqlite3.connect(path, isolation_level=None)) as old:
        old.executescript(PROJECT_MEMBERS_SCHEMA)
        old.execute("PRAGMA user_version = 15")
        old.execute(
            "INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,'owner')",
            (pid, ALICE["user_id"]),
        )
    with open_database(path) as db:
        proto = ProjectProtocol(db, data_dir=tmp_path)
        assert proto.members.role(pid, ALICE["user_id"]) == "owner"
        db.execute(
            "INSERT INTO personal_assistant(singleton,seed,project_id) VALUES(1,'test',?)",
            (pid,),
        )
        result = await proto.invoke(BROWSER, _browser_context(), "project_list", {}, actor=ALICE)
        assert result["items"] == []
    assert len(list(tmp_path.glob("subject.sqlite3.v15-*.bak"))) == 1
