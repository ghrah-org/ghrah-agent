# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""默认私聊用真实隔离进程验证逐次审批、只读挂载、跨分支与撤权。"""

import asyncio
import json

import pytest
from aiohttp import web
from test_personal_directories import SWITCH, WORKSPACES, setup_directories
from test_personal_files import SEND
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply

from ghrah_subject.linux_sandbox import backend_available

RESPOND = "/api/project-room/respond"


@pytest.mark.skipif(not backend_available(), reason="需要 Linux Bubblewrap")
async def test_personal_shell(tmp_path):
    commands = {
        "approve": "printf approved >> result.txt && printf done",
        "reject": "printf rejected > rejected.txt",
        "readonly": "cat 记录.md && printf changed > other.txt",
        "outside": "printf wrong > wrong.txt",
        "revoked": "printf revoked > revoked.txt",
        "running": "printf started > started.txt && sleep 2 && printf late > late.txt",
    }
    results = {}

    async def infer(request):
        body = await request.json()
        messages = [
            m for m in body["messages"] if not str(m.get("content")).startswith("<system-reminder>")
        ]
        if messages[-1]["role"] == "tool":
            result = messages[-1]
            results[result["tool_call_id"]] = json.loads(result["content"])
            return _reply(text="命令已处理")
        key = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        assert "execute_command" in {t["function"]["name"] for t in body["tools"]}
        args = {"command": commands[key]}
        if key == "outside":
            args["working_dir"] = str(tmp_path / "资料乙")
        return _reply(calls=[_function(key, "execute_command", json.dumps(args))])

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = setup_directories(tmp_path, runner.addresses[0][1])
        database = tmp_path / "core/core.sqlite3"
        left, right = tmp_path / "资料甲", tmp_path / "资料乙"
        a, b, c = ({"chat_id": letter * 32} for letter in "abc")

        async def send(chat, key, *, new=False, directory=None, revision=0):
            ack = await call(
                SEND,
                dict(
                    **chat,
                    client_request_id=key,
                    endpoint="fixture-model",
                    mode="new" if new else "existing",
                    text=key,
                    directory=directory,
                    workspace_revision=revision,
                ),
            )
            delivery = ack["delivery_id"]
            if key == "outside":
                await _wait_delivery(database, delivery, "completed")
                return
            await _wait_delivery(database, delivery, "paused")
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            turn = (await call("/api/project-room/transcript", scope))["turns"][-1]
            request = turn["human_input"]
            assert request["kind"] == "workspace_shell"
            assert request["command"] == commands[key]
            assert request["timeout_ms"] == 300_000
            assert request["read_roots"] == [request["cwd"]]
            assert request["write_roots"] == ([] if key == "readonly" else [request["cwd"]])
            return (
                delivery,
                request["cwd"],
                dict(
                    **scope,
                    agent_id=turn["agent_id"],
                    kind=request["kind"],
                    request_id=request["request_id"],
                ),
            )

        async def answer(pending, approve=True):
            delivery, _, args = pending
            await call(RESPOND, dict(**args, answers={"approve": approve}))
            await _wait_delivery(database, delivery, "completed")

        async with _edition(manifest, {}) as call:
            rejected = await send(a, "reject", new=True)
            (root,) = (tmp_path / "workspace").iterdir()
            assert rejected[1] == str(root)
            await answer(rejected, False)
            assert results["reject"] == {"error": "APPROVAL_DENIED"}
            assert not (root / "rejected.txt").exists()
            approved = await send(a, "approve")
            assert not (root / "result.txt").exists()

        async with _edition(manifest, {}) as call:
            await answer(approved)
            assert results["approve"]["stdout"] == "done"
            assert (root / "result.txt").read_text() == "approved"
            await call(RESPOND, dict(**approved[2], answers={"approve": True}))
            assert (root / "result.txt").read_text() == "approved"
            first = (await call(WORKSPACES, {"path": str(left)}))["candidate"]
            second = (await call(WORKSPACES, {"path": str(right)}))["candidate"]
            readonly = await send(b, "readonly", new=True, directory={**second, "write": False})
            assert readonly[1] == str(right)
            await answer(readonly)
            assert results["readonly"]["stdout"] == "资料乙"
            assert results["readonly"]["exit_code"] != 0 and not (right / "other.txt").exists()
            await send(c, "outside", new=True, directory=first)
            assert results["outside"]["error"] == "ACCESS_DENIED"
            assert not (right / "wrong.txt").exists()
            pending = await send(c, "revoked", revision=1)
            assert pending[1] == str(left)
            await call(SWITCH, dict(**c, revoke=True, expected_revision=1))
            await answer(pending)
            assert "error" in results["revoked"] and not (left / "revoked.txt").exists()
            running = await send(a, "running")
            await call(RESPOND, dict(**running[2], answers={"approve": True}))
            async with asyncio.timeout(6):
                while not (root / "started.txt").exists():
                    await asyncio.sleep(0.025)
            await call(SWITCH, dict(**a, revoke=True, expected_revision=0))
            await asyncio.sleep(2.1)
            assert not (root / "late.txt").exists()
            snapshot = await call(
                "/api/project-room/transcript",
                {"project_id": running[2]["project_id"], "room_id": running[2]["room_id"]},
            )
            last = snapshot["turns"][-1]
            assert last["state"] in ("completed", "failed", "interrupted"), last
    finally:
        await runner.cleanup()


async def test_unavailable_and_already_registered_do_not_grant_again(tmp_path):
    import sqlite3
    from contextlib import closing

    from ghrah_subject.personal_workspace import PersonalWorkspace
    from ghrah_subject.sandbox import Availability

    async def unexpected(*args):
        pytest.fail("不应请求授权")

    with closing(sqlite3.connect(":memory:")) as db:
        docs = PersonalWorkspace(
            db,
            None,
            tmp_path,
            None,
            None,
            unexpected,
            enabled=True,
            shell=object(),
            shell_status=Availability("unavailable", False, "没有可用沙箱"),
        )
        assert docs.shell_unavailable == "没有可用沙箱"
        assert not await docs._prepare_shell(None, db, {})
        db.execute("CREATE TABLE shell_requests(request_id TEXT PRIMARY KEY)")
        docs.shell_unavailable = None
        assert await docs._prepare_shell(None, db, {})
