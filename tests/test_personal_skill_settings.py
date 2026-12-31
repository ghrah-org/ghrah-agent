# SPDX-License-Identifier: Apache-2.0
"""默认助手在首次发送前启停技能，使用真实目录、模型请求和交付历史。"""

import asyncio
import json
import os
import re
import sqlite3
from contextlib import closing

import pytest
from aiohttp import ClientSession, web
from project_execution_fixture import change_member
from test_personal_chat import LIST, SEND
from test_personal_files import edition
from test_personal_skills import MEMBERS, REF
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply
from test_project_package_host import _packages

OPEN = "project/personal-chat-skills"
SET = "project/personal-chat-skill-set"


def settings(root, port):
    manifest = edition(root, port)
    manifest.write_text(
        manifest.read_text().replace(
            '"personal_chat_files",', '"personal_chat_skills", "personal_chat_skill_set",'
        )
    )
    return manifest


def switch(page, row, enabled):
    return {"key": row["key"], "expected_revision": page["revision"], "enabled": enabled}


def assert_workflow(messages, reply):
    """从真实工具回包还原成功路径，允许模型换关键词重试，不能只凭最终文本通过。"""
    assert "<bound_skills>" not in str(messages)
    calls = {}
    found = body = rules = False
    for msg in messages:
        for call in msg.get("tool_calls", []):
            calls[call["id"]] = call["function"]
        if msg["role"] != "tool":
            continue
        fn = calls[msg["tool_call_id"]]
        value = json.loads(msg["content"])
        args = json.loads(fn["arguments"])
        if fn["name"] == "search_skills":
            found |= any(r["ref"] == REF and r["in_load_scope"] for r in value.get("items", []))
        if fn["name"] == "load_skill" and args.get("ref") == REF:
            if not args.get("path") and "references/checklist.md" in value.get("content", ""):
                assert found, "应先从搜索结果确定引用"
                body = True
            if args.get("path") == "references/checklist.md" and "待定" in value.get("content", ""):
                assert body, "应先加载正文，再按正文指引读取清单"
                rules = True
    assert found and body and rules, "没有完成搜索、加载正文与参考资料"
    compact = re.sub(r"[ *]+", "", reply)
    assert "任务|负责人|截止时间" in compact
    assert any("发布说明" in line and "|待定|周五" in line for line in compact.splitlines())


async def test_open_before_send_and_use_skill(tmp_path):
    """模型夹具按工具说明、精确引用和载入的规则组织答复，用户不提工具名。"""
    observed = []
    history = []

    def tool(name, **args):
        return _reply(
            calls=[_function("rules" if "path" in args else name, name, json.dumps(args))]
        )

    async def infer(request):
        body = await request.json()
        messages = body["messages"]
        history[:] = messages
        assert "<bound_skills>" not in str(messages)
        tools = {t["function"]["name"]: t["function"]["description"] for t in body["tools"]}
        assert set(tools) == {"search_skills", "load_skill", "ask", "read_payload"}
        last = messages[-1]
        if last["role"] == "user":
            observed.append("user")
            if "主动" not in tools["search_skills"]:
                return _reply(text="普通回复")
            assert "in_load_scope" in tools["search_skills"]
            assert "实际任务" in tools["load_skill"]
            return tool("search_skills", query="会议")
        result = json.loads(last["content"])
        observed.append(last["tool_call_id"])
        if last["tool_call_id"] == "search_skills":
            [match] = result["items"]
            assert match["in_load_scope"] and match["ref"] == REF
            return tool("load_skill", ref=match["ref"])
        content = result["content"]
        if "references/" in content:
            path = re.search(r"references/[a-z]+\.md", content).group()
            return tool("load_skill", ref=REF, path=path)
        columns = re.search(r"按「(.+?)」生成 Markdown 表格", content)[1]
        missing = re.search(r"填“(.+?)”", content)[1]
        return _reply(text=f"| {columns} |\n|---|---|---|\n| 发布说明 | {missing} | 周五 |")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = settings(tmp_path, runner.addresses[0][1])
        database = tmp_path / "core/core.sqlite3"

        async def send(call, char):
            ack = await call(
                SEND,
                {
                    "chat_id": char * 32,
                    "client_request_id": "send" + char,
                    "mode": "new",
                    "endpoint": "fixture-model",
                    "text": "整理会议记录，周五发布说明，负责人未定。",
                },
            )
            await _wait_delivery(database, ack["delivery_id"], "completed")
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            view = await call("/api/project-room/transcript", scope)
            return view["turns"][0]["reply"]["text"]

        async with _edition(manifest, {}) as call:
            assert (await call(LIST, {}))["skills_enabled"]
            page = await call(OPEN, {})
            assert not (await call(LIST, {}))["items"] and not observed
            skill = next(r for r in page["items"] if "会议" in str(r["descriptions"]))
            assert skill["enabled"] == 1 and skill["ready"]
            disable = switch(page, skill, False)
            await call(SET, disable)
            await call(SET, disable, expected_error="REVISION_CONFLICT")
            assert await send(call, "a") == "普通回复"
        async with _edition(manifest, {}) as call:
            page = await call(OPEN, {})
            row = next(r for r in page["items"] if r["key"] == skill["key"])
            assert not row["enabled"] and row["can_enable"]
            await call(SET, switch(page, row, True))
            reply = await send(call, "b")
            assert_workflow(history, reply)
            assert observed == ["user", "user", "search_skills", "load_skill", "rules"]
            assert not (tmp_path / "workspace").exists()
    finally:
        await runner.cleanup()


async def test_skills_only_in_mixed_group(tmp_path):
    """启用混合包不授予同包工具或脚本，撤销仍可操作。"""
    _packages(tmp_path / "abilities")
    manifest = settings(tmp_path, 1)
    async with _edition(manifest, {}) as call:
        page = await call(OPEN, {})
        group = next(r for r in page["items"] if r["total"] == 2 and "测试技能" in str(r))
        assert group["enabled"] == 0 and group["can_enable"]
        enable = switch(page, group, True)
        await call(SET, {**enable, "key": "forged"}, expected_error="REVISION_CONFLICT")
        await call(SET, {**enable, "agent_id": "a" * 32}, expected_error="INVALID_ARGUMENT")
        with closing(sqlite3.connect(tmp_path / "subject/project.sqlite3")) as db:
            project, agent_id = db.execute(
                "SELECT project_id,agent_id FROM personal_assistant"
            ).fetchone()
        agent = {"project_id": project, "agent_id": agent_id}
        search = {"package": "ghrah.skill", "version": "0.1.0", "member": "search_skills"}
        await change_member(call, "revoke", {**agent, "ref": search})
        page = await call(OPEN, {})
        await call(SET, switch(page, group, True))
        rows = (await call(MEMBERS, agent))["items"]
        added = [r for r in rows if r["ref"]["package"] == "example.report"]
        assert len(added) == 2
        assert all(r["kind"] == "skill" and r["allowed"] and not r["bind"] for r in added)
        assert not any(r["ref"]["member"].endswith(".run_script") for r in rows)
        assert any(r["ref"]["member"].endswith(".search_skills") and r["allowed"] for r in rows)
        await change_member(
            call,
            "revoke",
            {
                **agent,
                "ref": {"package": "example.report", "version": "1.0.0", "member": "review-guide"},
            },
        )
        page = await call(OPEN, {})
        partial = next(r for r in page["items"] if r["key"] == group["key"])
        assert partial["enabled"] == 1 and partial["can_enable"]
        await call(SET, switch(page, partial, True))
        page = await call(OPEN, {})
        group = next(r for r in page["items"] if r["key"] == group["key"])
        assert group["enabled"] == 2 and group["ready"]
        await call(SET, switch(page, group, False))
        latest = await call(OPEN, {})
        assert not next(r for r in latest["items"] if r["key"] == group["key"])["enabled"]


async def test_local_model_chooses_skill(tmp_path):
    """可选实测，向显式指定的本机模型转发普通请求，不提供工具选择、回复或历史。"""
    port = os.getenv("GHRAH_SKILL_TEST_PORT")
    model = os.getenv("GHRAH_SKILL_TEST_MODEL")
    if not port or not model:
        pytest.skip("未指定本机 Chat Completions 模型")
    url = f"http://127.0.0.1:{int(port)}/v1/chat/completions"
    history = []

    async def relay(request):
        body = await request.json()
        history[:] = body["messages"]
        body.update(model=model, stream=False)
        body.pop("stream_options", None)
        async with client.post(url, json=body, allow_redirects=False) as response:
            response.raise_for_status()
            return web.json_response(await response.json())

    app = web.Application()
    app.router.add_post("/v1/chat/completions", relay)
    runner = web.AppRunner(app)
    async with ClientSession() as client:
        await runner.setup()
        try:
            await web.TCPSite(runner, "127.0.0.1", 0).start()
            manifest = settings(tmp_path, runner.addresses[0][1])
            async with _edition(manifest, {}) as call:
                ack = await call(
                    SEND,
                    {
                        "chat_id": "c" * 32,
                        "client_request_id": "live",
                        "mode": "new",
                        "endpoint": "fixture-model",
                        "text": "整理会议记录，周五发布说明，负责人未定。",
                    },
                )
                scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
                async with asyncio.timeout(180):
                    while True:
                        view = await call("/api/project-room/transcript", scope)
                        if view["turns"]:
                            turn = view["turns"][0]
                            assert turn["state"] not in ("failed", "cancelled"), turn["state"]
                            if turn.get("reply"):
                                assert_workflow(history, turn["reply"]["text"])
                                break
                        await asyncio.sleep(0.5)
        finally:
            await runner.cleanup()
