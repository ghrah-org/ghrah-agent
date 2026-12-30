# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""从空实例只调用个人入口，再经 Room 历史读取实际回复。"""

import asyncio
import sqlite3
from contextlib import closing

from aiohttp import web
from project_execution_fixture import model_edition
from test_project_execution import _edition, _wait_delivery, _wait_state
from test_project_managed_tools import _reply

from ghrah_subject import storage
from ghrah_subject.adapters.persistence.personal import PersonalStore
from ghrah_subject.entity.personal_chat import PersonalChatListInputDTO

LIST = "project/personal-chat-list"
SEND = "project/personal-chat-send"


def test_personal_chat_search_and_pagination():
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript("""
            CREATE TABLE personal_assistant AS SELECT 1 project_id, 2 agent_id;
            CREATE TABLE project_agents AS SELECT 2 agent_id, '小九' name;
            CREATE TABLE rooms(room_id, name, archived, project_id DEFAULT 1, revision DEFAULT 1);
            CREATE TABLE personal_chats AS SELECT NULL chat_id, NULL room_id, 3 branch_id, 'm' endpoint;
            CREATE TABLE personal_sends(seq, chat_id, request_id);
            CREATE TABLE room_turns(room_id, client_request_id, delivery_id, branch_id, agent_id);
        """)
        for i in range(1, 36):
            title = {1: "ABC%_报告", 2: "abc存档", 3: "置顶"}.get(i, "同名")
            db.execute("INSERT INTO rooms VALUES(?,?,?,1,1)", (i, title, i == 2))
            db.execute("INSERT INTO personal_chats VALUES(?,?,3,'m')", (str(i), i))
            db.execute("INSERT INTO personal_sends VALUES(?,?,?)", (i, str(i), i))
            db.execute("INSERT INTO room_turns VALUES(?,?,?,3,2)", (i, i, i if i < 35 else None))
        store = PersonalStore(db)

        def ids(**kwargs):
            page = store.recent(PersonalChatListInputDTO(**kwargs))
            result = [int(c.chat_id) for c in page.items]
            if page.next_before:
                assert len(result) == 30
                more = store.recent(PersonalChatListInputDTO(before=page.next_before, **kwargs))
                assert more.next_before is None
                result.extend(int(c.chat_id) for c in more.items)
            return result

        assert ids() == [*range(34, 2, -1), 1]
        assert ids(order="oldest") == [1, *range(3, 35)]
        assert ids(order="title", archived=None) == [1, 2, *range(34, 3, -1), 3]
        assert ids(query="同名", order="title") == list(range(34, 3, -1))
        assert ids(query=" abc%_ ") == [1]
        assert ids(query="ABC", archived=True) == [2]
        assert ids(query="ABC", archived=None) == [2, 1]
        assert ids(chat_id="2") == [2]


async def test_personal_chat_first_send(tmp_path):
    calls = []

    async def infer(request):
        body = await request.json()
        assert {t["function"]["name"] for t in body["tools"]} == {
            "search_skills",
            "load_skill",
            "ask",
            "read_payload",
        }
        calls.append(
            (
                body["model"],
                [m["content"] for m in body["messages"] if m["role"] == "user"],
            )
        )
        return _reply(text="小九收到")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = model_edition(tmp_path, runner.addresses[0][1])
        allow_personal(manifest)
        db = tmp_path / "core/core.sqlite3"

        async def completed(ack):
            turn = await _wait_delivery(db, ack["delivery_id"])
            await _wait_state(db, turn, "completed")

        first = {
            "chat_id": "a" * 32,
            "client_request_id": "first",
            "endpoint": "fixture-model",
            "mode": "new",
            "text": "你好",
        }
        async with _edition(manifest, {}) as call:
            page = await call(LIST, {})
            assert not page["items"] and not page["attachments_enabled"]
            await call(
                SEND,
                {**first, "attachment_ids": ["a" * 32]},
                expected_error="NOT_SUPPORTED",
            )
            await call(
                SEND,
                {**first, "endpoint": "unknown"},
                expected_error="MODEL_UNAVAILABLE",
            )
            assert not (await call("project/project-list", {}))["items"]
            ack, again = await asyncio.gather(call(SEND, first), call(SEND, first))
            assert again == ack
            assert not (await call("agent-templates/list", {}))["items"]
            assert not (await call("project/project-list", {}))["items"]
            await completed(ack)
            await call(
                SEND,
                {**first, "text": "其他内容"},
                expected_error="IDEMPOTENCY_CONFLICT",
            )
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            view = await call("/api/project-room/transcript", scope)
            assert view["turns"][0]["reply"]["text"] == "小九收到"
            (member,) = (await call("project/room-member-list", scope))["items"]
            await call(
                "/api/project-room/messages",
                {
                    **scope,
                    "agent_id": member["agent_id"],
                    "text": "绕行",
                    "client_request_id": "other",
                },
                expected_error="ACCESS_DENIED",
            )
            second = await call(
                SEND,
                {
                    "chat_id": "b" * 32,
                    "client_request_id": "second",
                    "endpoint": "future",
                    "mode": "new",
                    "text": "乙",
                },
            )
            await completed(second)
            assert second["project_id"] == ack["project_id"] and second["room_id"] != ack["room_id"]
            result = await call(LIST, {"archived": None, "order": "oldest", "query": "好"})
            assert [c["title"] for c in result["items"]] == ["你好"]
            agents = await call("project/project-agent-list", {"project_id": ack["project_id"]})
            assert [a["agent_id"] for a in agents["items"]] == [member["agent_id"]]
        async with _edition(manifest, {}) as call:
            assert [c["title"] for c in (await call(LIST, {}))["items"]] == [
                "乙",
                "你好",
            ]
            assert await call(SEND, first) == ack
            third = {
                **first,
                "mode": "existing",
                "client_request_id": "third",
                "text": "继续",
            }
            await call(SEND, {**third, "endpoint": "future"}, expected_error="MODEL_CHANGED")
            await completed(await call(SEND, third))
            assert calls == [
                ("test-model", ["你好"]),
                ("future", ["乙"]),
                ("test-model", ["你好", "继续"]),
            ]
            agent = {"project_id": ack["project_id"], "agent_id": member["agent_id"]}
            await call("project/project-agent-stop", agent)
            last = {**third, "client_request_id": "last"}
            await call(SEND, last, expected_error="START_REQUIRED")
            await completed(await call(SEND, {**last, "confirm_start": True}))
    finally:
        await runner.cleanup()


def test_personal_migration_preserves_same_name_and_backup(tmp_path):

    path = tmp_path / "project.sqlite3"
    with closing(sqlite3.connect(path, isolation_level=None)) as old:
        old.executescript(storage.V15_SCHEMA)
        old.execute(f"PRAGMA application_id={storage.APPLICATION_ID}")
        old.execute("PRAGMA user_version=15")
        old.execute(
            "INSERT INTO projects(project_id,name,description) VALUES(?,?,?)",
            ("a" * 32, "个人空间", "原有数据"),
        )
    for _ in range(2):
        with storage.open_database(path) as db:
            assert db.execute("PRAGMA user_version").fetchone()[0] == 16
            assert db.execute("SELECT description FROM projects").fetchone()[0] == "原有数据"
            assert db.execute("SELECT * FROM personal_assistant").fetchone() is None
    (backup,) = tmp_path.glob("project.sqlite3.v15-*.bak")
    with closing(sqlite3.connect(backup)) as snapshot:
        assert snapshot.execute("PRAGMA user_version").fetchone()[0] == 15
        assert snapshot.execute("SELECT description FROM projects").fetchone()[0] == "原有数据"
        assert not snapshot.execute(
            "SELECT name FROM sqlite_schema WHERE name LIKE 'personal_%'"
        ).fetchall()


def allow_personal(manifest):
    """旧版测试组合需要显式授予新增的应用动作。"""
    manifest.write_text(
        manifest.read_text().replace(
            '"room_chat_read", "room_chat_send",',
            '"room_chat_read", "room_chat_send","personal_chat_list","personal_chat_model","personal_chat_send",',
        )
    )


async def test_personal_resume_after_each_creation_step(tmp_path):
    """在每个子命令提交后阻断装配进度落盘，进程重启后用同一个首发请求继续。"""
    calls = []

    async def infer(request):
        calls.append(await request.json())
        return _reply(text="ok")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = model_edition(tmp_path, runner.addresses[0][1])
        allow_personal(manifest)
        path = tmp_path / "subject/project.sqlite3"
        first = {
            "chat_id": "c" * 32,
            "client_request_id": "resume",
            "mode": "new",
            "endpoint": "fixture-model",
            "text": "请继续",
        }
        for table, field in [
            ("personal_assistant", "project_id"),
            ("personal_assistant", "template_id"),
            ("personal_assistant", "agent_id"),
            ("personal_chats", "room_id"),
            ("personal_chats", "branch_id"),
            ("personal_chats", "bound"),
            ("personal_assistant", "started"),
        ]:
            with storage.open_database(path) as db:
                db.execute(f"""CREATE TRIGGER fail_step BEFORE UPDATE ON {table}
                    WHEN OLD.{field} IS NOT NEW.{field}
                    BEGIN SELECT RAISE(ABORT, 'test interruption'); END""")
            async with _edition(manifest, {}) as call:
                await call(SEND, first, expected_error="STORAGE_UNAVAILABLE")
                assert not (await call(LIST, {}))["items"]
                assert not calls
            with storage.open_database(path) as db:
                db.execute("DROP TRIGGER fail_step")
        async with _edition(manifest, {}) as call:
            ack = await call(SEND, first)
            await _wait_delivery(tmp_path / "core/core.sqlite3", ack["delivery_id"], "completed")
            assert len(calls) == 1
        with storage.open_database(path) as db:
            for table in (
                "projects",
                "project_agents",
                "rooms",
                "room_members",
                "room_turns",
                "personal_chats",
                "personal_sends",
            ):
                assert db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 1
    finally:
        await runner.cleanup()


async def test_personal_manage_and_switch(tmp_path):
    """轮次控制只针对原执行，改名和归档只改目录，换模型保留上下文。"""
    calls = []
    entered = asyncio.Event()
    release = asyncio.Event()

    async def infer(request):
        body = await request.json()
        prompts = [m["content"] for m in body["messages"] if m["role"] == "user"]
        calls.append((body["model"], prompts))
        if prompts[-1] == "长任务":
            entered.set()
            await release.wait()
        return _reply(text="已收到")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app, handler_cancellation=True)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = model_edition(tmp_path, runner.addresses[0][1])
        allow_personal(manifest)
        db = tmp_path / "core/core.sqlite3"
        async with _edition(manifest, {}) as call:
            first = {
                "chat_id": "d" * 32,
                "client_request_id": "initial",
                "mode": "new",
                "endpoint": "fixture-model",
                "text": "开始",
            }
            ack = await call(SEND, first)
            await _wait_delivery(db, ack["delivery_id"], "completed")
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            (item,) = (await call(LIST, {}))["items"]
            revision = dict(**scope, expected_revision=item["revision"])
            renamed = await call("project/room-update", dict(**revision, name="新的名字"))
            await call("project/room-archive", revision, expected_error="REVISION_CONFLICT")
            revision["expected_revision"] = renamed["revision"]
            more = {**first, "mode": "existing", "client_request_id": "next", "text": "后续"}
            switch = {**more, "expected_endpoint": "fixture-model", "endpoint": "future"}
            result = await call(SEND, switch)
            await _wait_delivery(db, result["delivery_id"], "completed")
            assert calls[-1] == ("future", ["开始", "后续"])
            assert await call(SEND, switch) == result
            await call(SEND, {**more, "client_request_id": "stale"}, expected_error="MODEL_CHANGED")
            assert len(calls) == 2
            another = await call(SEND, {**first, "chat_id": "e" * 32, "client_request_id": "other"})
            await _wait_delivery(db, another["delivery_id"], "completed")
            assert calls[-1] == ("test-model", ["开始"])
            active = await call(
                SEND, {**more, "client_request_id": "slow", "endpoint": "future", "text": "长任务"}
            )
            await asyncio.wait_for(entered.wait(), 10)
            back = {**more, "client_request_id": "back", "expected_endpoint": "future"}
            await call(SEND, back, expected_error="CHAT_BUSY")
            await call(
                SEND,
                {
                    **more,
                    "client_request_id": "busy",
                    "endpoint": "future",
                    "reasoning_effort": "low",
                },
                expected_error="CHAT_BUSY",
            )
            await call("project/room-archive", revision, expected_error="CHAT_BUSY")
            turns = (await call("/api/project-room/transcript", scope))["turns"]
            target = {
                key: turns[-1][key]
                for key in (
                    "agent_id",
                    "branch_id",
                    "turn_id",
                    "delivery_id",
                    "instance_id",
                    "generation",
                )
            }
            abort = {**scope, **target, "request_id": "abort"}
            await call(
                "project/project-agent-turn-abort",
                {**abort, "room_id": another["room_id"]},
                expected_error="TURN_NOT_FOUND",
            )
            stopped = await call("project/project-agent-turn-abort", abort)
            assert stopped["state"] == "interrupted"
            await _wait_delivery(db, active["delivery_id"], "interrupted")
            archived = await call("project/room-archive", revision)
            (other,) = (await call(LIST, {}))["items"]
            assert other["chat_id"] == another["chat_id"] and other["endpoint"] == "fixture-model"
            (old,) = (await call(LIST, {"archived": True}))["items"]
            assert old["title"] == "新的名字" and old["archived"] and old["endpoint"] == "future"
            assert (await call(LIST, {"chat_id": first["chat_id"]}))["items"] == [old]
            await call(SEND, back, expected_error="ROOM_READ_ONLY")
            history = await call(
                "/api/project-room/transcript", {**scope, "before": turns[-1]["sequence"]}
            )
            assert history["read_only"] and [t["text"] for t in history["turns"]] == [
                "开始",
                "后续",
            ]
            await call("project/room-restore", {**scope, "expected_revision": archived["revision"]})
            continued = await call(SEND, back)
            await _wait_delivery(db, continued["delivery_id"], "completed")
            assert calls[-1][0] == "test-model"
            (latest,) = (await call(LIST, {"chat_id": first["chat_id"]}))["items"]
            assert latest["title"] == "新的名字" and latest["endpoint"] == "fixture-model"
    finally:
        release.set()
        await runner.cleanup()


async def test_personal_reasoning_effort(tmp_path):
    """推理强度随分支生效，换模型清除，重试和并发修改不能覆盖原选择。"""
    from agentconf import AgentsConfig, CapabilityProfile

    calls = []

    async def infer(request):
        calls.append(await request.json())
        return _reply(text="已收到")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = model_edition(tmp_path, runner.addresses[0][1])
        allow_personal(manifest)
        with AgentsConfig(tmp_path / "agentconf.db") as config:
            config.catalog_create(
                CapabilityProfile(
                    model_key="local/plain", display_name="普通", supports_reasoning=False
                )
            )
            config.create_model_endpoint(
                "test-provider",
                "plain",
                "plain",
                "openai.chat_completions",
                capabilities_key="local/plain",
            )
        model = "project/personal-chat-model"
        target = {"endpoint": "fixture-model"}
        chat = {**target, "chat_id": "f" * 32}
        first = {
            **chat,
            "mode": "new",
            "text": "开始",
            "client_request_id": "first",
            "reasoning_effort": "high",
        }
        db = tmp_path / "core/core.sqlite3"
        async with _edition(manifest, {}) as call:
            assert await call(model, target) == {"supported": True, "reasoning_effort": None}
            assert not (await call(model, {"endpoint": "plain"}))["supported"]
            await call(
                SEND, {**first, "reasoning_effort": "ultra"}, expected_error="INVALID_ARGUMENT"
            )
            await call(SEND, {**first, "endpoint": "plain"}, expected_error="REASONING_UNAVAILABLE")
            assert not (await call(LIST, {}))["items"]
            ack = await call(SEND, first)
            await _wait_delivery(db, ack["delivery_id"], "completed")
            assert calls[-1]["reasoning_effort"] == "high"
            assert await call(SEND, first) == ack
            await call(
                SEND, {**first, "reasoning_effort": "low"}, expected_error="IDEMPOTENCY_CONFLICT"
            )
            assert len(calls) == 1
        async with _edition(manifest, {}) as call:
            assert await call(model, chat) == {"supported": True, "reasoning_effort": "high"}
            more = {**chat, "mode": "existing", "text": "继续"}

            async def send(key, **changes):
                ack = await call(SEND, {**more, "client_request_id": key, **changes})
                await _wait_delivery(db, ack["delivery_id"], "completed")
                return calls[-1]

            assert (await send("legacy"))["reasoning_effort"] == "high"
            maximum = await send(
                "maximum", reasoning_effort="max", expected_reasoning_effort="high"
            )
            assert maximum["reasoning_effort"] == "max"
            assert (await call(model, chat))["reasoning_effort"] == "max"
            low = await send("lower", reasoning_effort="low", expected_reasoning_effort="max")
            assert low["reasoning_effort"] == "low"
            await call(
                SEND,
                {
                    **more,
                    "client_request_id": "stale",
                    "reasoning_effort": "medium",
                    "expected_reasoning_effort": "high",
                },
                expected_error="MODEL_CHANGED",
            )
            assert (await call(model, chat))["reasoning_effort"] == "low"
            reset = await send("reset", reasoning_effort="default", expected_reasoning_effort="low")
            assert "reasoning_effort" not in reset
            assert (await send("medium", reasoning_effort="medium"))["reasoning_effort"] == "medium"
            switch = await send("switch", expected_endpoint="fixture-model", endpoint="plain")
            assert "reasoning_effort" not in switch and switch["model"] == "plain"
            assert len(calls) == 7
    finally:
        await runner.cleanup()
