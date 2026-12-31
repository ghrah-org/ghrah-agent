# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""私聊首发直接提问，验证渠道、跨重启续答与独立撤权。"""

import json

import pytest
from aiohttp import web
from project_execution_fixture import change_member
from test_personal_files import SEND, edition
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply

from ghrah_subject.linux_sandbox import backend_available

ASK = {"package": "ghrah.human_input", "version": "0.1.0", "member": "ask"}
QUESTIONS = [
    {
        "id": "format",
        "kind": "choice",
        "prompt": "输出格式？",
        "options": [
            {"value": "md", "label": "Markdown"},
            {"value": "txt", "label": "纯文本"},
        ],
    },
    {"id": "name", "kind": "text", "prompt": "文件名？"},
]
ANSWERS = [{"id": "format", "selected": ["md"]}, {"id": "name", "text": "会议记录"}]
RESPOND = "/api/project-room/respond"


@pytest.mark.parametrize("files", [True, False])
async def test_personal_ask(tmp_path, files):
    results = {}
    tools = {}

    async def infer(request):
        body = await request.json()
        last = next(m for m in reversed(body["messages"]) if m["role"] in {"user", "tool"})
        if last["role"] == "tool":
            results[last["tool_call_id"]] = json.loads(last["content"])
            if last["tool_call_id"] == "long":
                ref = results["long"]["answers"]["file_ref"]
                return _reply(
                    calls=[
                        _function(
                            "read", "read_payload", json.dumps({"file_ref": ref, "limit": 80})
                        )
                    ]
                )
            return _reply(text="完成")
        key = last["content"]
        tools[key] = [t["function"]["name"] for t in body["tools"]]
        if key in {"no-channel", "revoked"}:
            return _reply(text="已就绪")
        return _reply(calls=[_function(key, "ask", json.dumps({"questions": QUESTIONS}))])

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = edition(tmp_path, runner.addresses[0][1])
        if not files:
            manifest.write_text(manifest.read_text().replace('"personal_chat_files",', ""))
        db = tmp_path / "core/core.sqlite3"

        async def send(key):
            ack = await call(
                SEND,
                {
                    "chat_id": "f" * 32,
                    "endpoint": "fixture-model",
                    "workspace_revision": 0,
                    "client_request_id": key,
                    "text": key,
                    "mode": "new" if key == ("question" if files else "no-channel") else "existing",
                },
            )
            await _wait_delivery(
                db,
                ack["delivery_id"],
                "completed" if key in {"no-channel", "revoked"} else "paused",
            )
            return ack

        async def pending():
            page = await call("/api/project-room/transcript", scope)
            assert page["human_input_enabled"] and not page["read_only"]
            turn = page["turns"][-1]
            assert turn["state"] == "paused" and turn["error"] == "WAITING_HUMAN_INPUT"
            req = turn["human_input"]
            assert req["questions"] == QUESTIONS and "kind" not in req, req
            return dict(
                **scope,
                agent_id=turn["agent_id"],
                request_id=req["request_id"],
                kind="ask",
            )

        if not files:
            enabled = manifest.read_text()
            manifest.write_text(enabled.replace('"room_human_input_respond",', ""))
            async with _edition(manifest, {}) as call:
                await send("no-channel")
                assert set(tools["no-channel"]) == {"search_skills", "load_skill"}
            manifest.write_text(enabled)

        async with _edition(manifest, {}) as call:
            ack = await send("question")
            assert tools["question"].count("ask") == tools["question"].count("read_payload") == 1
            assert ("execute_command" in tools["question"]) == (files and backend_available())
            scope = {k: ack[k] for k in ("project_id", "room_id")}
            [member] = (await call("project/room-member-list", scope))["items"]
            agent = {"project_id": ack["project_id"], "agent_id": member["agent_id"]}
            page = await call("project/project-agent-ability-list", agent)
            [ask] = [r for r in page["items"] if r["ref"]["package"] == ASK["package"]]
            assert ask["ref"]["version"] == ASK["version"] and ask["bindings"] == ["ask"]
            original = await pending()

        async with _edition(manifest, {}) as call:
            params = await pending()
            assert original == params
            await call(
                RESPOND,
                {**params, "answers": {"approve": True}},
                expected_error="INVALID_ARGUMENT",
            )
            await call(
                RESPOND,
                {**params, "kind": "workspace_shell", "answers": {"approve": True}},
                expected_error="NOT_FOUND",
            )
            for _ in range(2):
                await call(RESPOND, {**params, "answers": ANSWERS[::-1]})
            await call(
                RESPOND,
                {**params, "answers": None},
                expected_error="IDEMPOTENCY_CONFLICT",
            )
            await _wait_delivery(db, ack["delivery_id"], "completed")
            assert results["question"] == {
                "request_id": params["request_id"],
                "status": "responded",
                "answers": ANSWERS,
            }
            ack = await send("cancel")
            other = await pending()
            assert other["request_id"] != params["request_id"]
            await call(RESPOND, {**other, "answers": None})
            await _wait_delivery(db, ack["delivery_id"], "completed")
            assert results["cancel"] == {
                "request_id": other["request_id"],
                "status": "cancelled",
            }
            if files:
                # 夹具端点未设上下文预算，超过 4096 字节的答复由 Core 折叠。
                ack = await send("long")
                answers = [ANSWERS[0], {"id": "name", "text": "会议记录" * 500}]
                await call(RESPOND, {**await pending(), "answers": answers})
                await _wait_delivery(db, ack["delivery_id"], "completed")
                assert (
                    "会议记录" in results["read"]["text"] and results["read"]["next_offset"] == 80
                )
            await change_member(call, "revoke", {**agent, "ref": ASK})
        async with _edition(manifest, {}) as call:
            await send("revoked")
            assert "ask" not in tools["revoked"]
    finally:
        await runner.cleanup()


@pytest.mark.parametrize("mode", ["denied", "alias", "removed", "reader_revoked", "incomplete"])
async def test_ask_setup_respects_prior_choices(mode):
    """首次补缺尊重已有决定，不凭不完整快照授权，已移除的成员不会重新出现。"""
    from unittest.mock import AsyncMock, Mock

    from ghrah_subject.personal_abilities import PersonalAbilities

    store = Mock()
    store.setup_done.return_value = mode == "removed"
    row = {
        "ref": ASK,
        "visible": True,
        "bind": False,
        "allowed": False,
        "bindings": [],
        "admin_denied": True,
        "kind": "operation",
    }
    if mode in {"alias", "reader_revoked"}:
        row["ref"] = {"package": "ghrah.core", "version": "0.6.0", "member": "read_payload"}
        if mode == "alias":
            row.update(bind=True, allowed=True, admin_denied=False, bindings=["ask"])
    call = AsyncMock(
        return_value={
            "revision": "r1",
            "items": [row],
            "next_cursor": "more" if mode == "incomplete" else None,
        }
    )
    abilities = PersonalAbilities(Mock(), None, call, store)
    await abilities.prepare_ask(None, {"agent_id": "personal"})
    if mode == "removed":
        call.assert_not_awaited()
    elif mode == "reader_revoked":
        assert call.await_count == 2
        _, action, args = call.await_args.args
        assert action == "project_agent_ability_update_members"
        assert args["expected_revision"] == "r1"
        [reader, ask] = args["members"]
        assert not reader["bind"] and ask["ref"] == ASK and ask["bind"]
    else:
        assert call.await_count == 1 and call.await_args.args[1] == "project_agent_ability_list"
    if mode in {"removed", "incomplete"}:
        store.finish_setup.assert_not_called()
    else:
        store.finish_setup.assert_called_once_with("personal", "ask")
