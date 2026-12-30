# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""默认私聊用真实隔离进程验证工作区直执、单次扩权、只读挂载、跨分支与撤权。"""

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
    extra = tmp_path / "额外目录"
    extra.mkdir()
    commands = {
        "pwd": "pwd",
        "write": "printf hello > direct.txt && cat direct.txt",
        "again": f"cat '{extra}/output.txt'",
        "missing": "pwd",
        "approve": f"printf approved >> '{extra}/output.txt' && printf done",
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
            if result["tool_call_id"] == "pwd":
                return _reply(calls=[_function("pwd2", "execute_command", '{"command":"pwd"}')])
            return _reply(text="命令已处理")
        key = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        [shell] = [
            t["function"] for t in body["tools"] if t["function"]["name"] == "execute_command"
        ]
        assert {"extra_read_dir", "extra_write_dir", "request_reason"} <= set(
            shell["parameters"]["properties"]
        )
        args = {"command": commands[key]}
        if key in {"approve", "reject", "revoked"}:
            args.update(extra_write_dir=str(extra), request_reason="导出结果")
        if key == "missing":
            args["working_dir"] = str(extra)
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
            if key == "running":
                return {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            if key not in {"approve", "reject", "revoked"}:
                await _wait_delivery(database, delivery, "completed")
                return
            await _wait_delivery(database, delivery, "paused")
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            turn = (await call("/api/project-room/transcript", scope))["turns"][-1]
            request = turn["human_input"]
            assert request["kind"] == "workspace_shell"
            assert request["command"] == commands[key]
            assert request["timeout_ms"] == 300_000
            assert request["request_reason"] == "导出结果"
            assert str(extra) in request["reason"]
            assert (
                set(request["read_roots"])
                == set(request["write_roots"])
                == {request["cwd"], str(extra)}
            )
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
            await send(a, "pwd", new=True)
            await send(a, "write")
            assert results["write"]["stdout"] == "hello"
            assert results["pwd"]["stdout"] == results["pwd2"]["stdout"]
            assert results["pwd"]["receipt"]["backend"] == "bubblewrap"
            assert results["pwd"]["receipt"]["call_id"] != results["pwd2"]["receipt"]["call_id"]
            await send(a, "missing")
            assert results["missing"]["requestable"] and results["missing"]["effect"] == "none"
            rejected = await send(a, "reject")
            (root,) = (tmp_path / "workspace").iterdir()
            assert rejected[1] == str(root)
            await answer(rejected, False)
            assert results["reject"] == {"error": "APPROVAL_DENIED"}
            assert not (root / "rejected.txt").exists()
            approved = await send(a, "approve")
            assert not (extra / "output.txt").exists()

        async with _edition(manifest, {}) as call:
            await answer(approved)
            assert results["approve"]["stdout"] == "done"
            assert (extra / "output.txt").read_text() == "approved"
            await call(RESPOND, dict(**approved[2], answers={"approve": True}))
            assert (extra / "output.txt").read_text() == "approved"
            await send(a, "again")
            assert results["again"]["exit_code"] != 0
            assert str(extra) not in results["again"]["receipt"]["actual"]["read_roots"]
            first = (await call(WORKSPACES, {"path": str(left)}))["candidate"]
            second = (await call(WORKSPACES, {"path": str(right)}))["candidate"]
            await send(b, "readonly", new=True, directory={**second, "write": False})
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
            async with asyncio.timeout(6):
                while not (root / "started.txt").exists():
                    await asyncio.sleep(0.025)
            await call(SWITCH, dict(**a, revoke=True, expected_revision=0))
            await asyncio.sleep(2.1)
            assert not (root / "late.txt").exists()
            snapshot = await call(
                "/api/project-room/transcript",
                running,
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
            unexpected,
            enabled=True,
            shell=object(),
            shell_status=Availability("unavailable", False, "没有可用沙箱"),
        )
        assert docs.shell_unavailable == "没有可用沙箱"
        assert not await docs._prepare_shell(None, db, {})
        db.execute("CREATE TABLE workspace_shell_requests(request_id TEXT PRIMARY KEY)")
        docs.shell_unavailable = None
        assert await docs._prepare_shell(None, db, {})


@pytest.mark.parametrize(
    "mode", ["first", "enabled", "current", "removed", "denied", "unbound", "custom"]
)
async def test_select_default_shell(mode):
    """初装和升级都选 0.2.0，保留完整修订、撤权决定和按需 Skill。"""
    from ghrah_subject.personal_abilities import prepare_default_shell

    shell = {
        "ref": {
            "package": "ghrah.shell",
            "version": "0.2.0" if mode == "current" else "0.1.0",
            "member": "ghrah.shell.execute_command",
        },
        "visible": True,
        "bind": mode != "unbound",
        "available": True,
        "admin_denied": mode == "denied",
        "kind": "operation",
        "bindings": ["custom" if mode == "custom" else "execute_command"],
    }
    skill = {
        "ref": {"package": "demo.test", "version": "0.1.0", "member": "demo.test.notes"},
        "visible": True,
        "bind": False,
        "allowed": True,
        "kind": "skill",
    }
    writes = []

    async def call(ctx, action, args):
        if action == "project_agent_ability_list":
            items = [skill] if mode in {"first", "removed"} else [skill, shell]
            return {"revision": "r1", "items": items}
        assert action == "project_agent_ability_update_members"
        writes.append(args)

    assert await prepare_default_shell(
        None, call, {"agent_id": "agent", "project_id": "project"}, registered=mode != "first"
    )
    if mode not in {"first", "enabled"}:
        assert not writes
        return
    [write] = writes
    assert write["expected_revision"] == "r1"
    saved, updated = write["members"]
    assert saved["allowed"] and not saved["bind"]
    assert updated["bind"] and updated["visible"]
    assert updated["ref"] == {
        "package": "ghrah.shell",
        "version": "0.2.0",
        "member": "execute_command" if mode == "first" else "ghrah.shell.execute_command",
    }
