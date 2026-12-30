# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""从未安装 Skill 的空库发出会议任务，经真实的能力宿主创建并查看文件。"""

import base64
import json

from aiohttp import web
from project_execution_fixture import model_edition
from test_personal_chat import LIST, SEND, allow_personal
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply

from ghrah_subject.linux_sandbox import backend_available

FILES = "project/personal-chat-files"
PROMPT = "把会议记录整理成行动清单，保存成 Markdown。周五发布说明，负责人未定。"
DOC = "# 会议行动清单\n\n|任务|负责人|截止时间|\n|---|---|---|\n|发布说明|待定|周五|\n"
EXPECTED = {
    "ask",
    "read_payload",
    "list_directory",
    "search_files",
    "read_file",
    "write_file",
    "load_skill",
    "search_skills",
}
if backend_available():
    EXPECTED.add("execute_command")


def edition(root, port):
    manifest = model_edition(root, port)
    allow_personal(manifest)
    manifest.write_text(
        manifest.read_text()
        .replace('"personal_chat_list",', '"personal_chat_list", "personal_chat_files",')
        .replace(
            '"catalog_groups", "agent_create"',
            '"catalog_groups", "import_begin", "import_append", "import_finish", "import_abort", "agent_create"',
        )
        .replace(
            "[settings.subject]\n", f'[settings.subject]\nworkspace_root = "{root}/workspace"\n'
        )
    )
    return manifest


def model(observed):
    def tool(key, name, **args):
        return _reply(calls=[_function(key, name, json.dumps(args))])

    async def infer(request):
        body = await request.json()
        observed["tools"] = {t["function"]["name"] for t in body.get("tools", [])}
        messages = [
            m for m in body["messages"] if not str(m.get("content")).startswith("<system-reminder>")
        ]
        if observed["tools"] != EXPECTED:
            return _reply(text="未装配")
        prompt = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        last = messages[-1]
        if last["role"] == "tool":
            key = last["tool_call_id"]
            result = json.loads(last["content"])
            observed[key] = result
            if key == "find" and result.get("items"):
                return tool(
                    "load",
                    "load_skill",
                    ref=result["items"][0]["ref"],
                    path="references/checklist.md",
                )
            if key == "load" and "待定" in result.get("content", ""):
                return tool("write", "write_file", file_path="会议行动清单.md", content=DOC)
            if key == "write" and "bytes_written" in result:
                return tool("read", "read_file", file_path="会议行动清单.md")
            return _reply(text="操作已结束")
        if prompt == "更新清单":
            return tool(
                "change",
                "write_file",
                file_path="会议行动清单.md",
                content=DOC.replace("待定", "小王"),
                request_reason="按用户要求更新负责人",
            )
        if prompt == "长文":
            return tool("long", "write_file", file_path="长文.md", content="记" * 5500)
        if prompt == "区外":
            return tool("outside", "read_file", file_path="../外部.md")
        return tool("find", "search_skills", query="会议")

    return infer


async def test_personal_documents(tmp_path):
    observed = {}
    app = web.Application()
    app.router.add_post("/v1/chat/completions", model(observed))
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = edition(tmp_path, runner.addresses[0][1])
        database = tmp_path / "core/core.sqlite3"
        req = {
            "chat_id": "a" * 32,
            "client_request_id": "initial",
            "mode": "new",
            "endpoint": "fixture-model",
            "text": PROMPT,
        }
        chat = {"chat_id": req["chat_id"]}
        async with _edition(manifest, {}) as call:
            assert not (await call(LIST, {}))["items"]
            assert not (tmp_path / "workspace").exists()
            ack = await call(SEND, req)
            await _wait_delivery(database, ack["delivery_id"], "completed")
            info = await call(FILES, chat)
            assert observed["tools"] == EXPECTED, (observed, info)
            assert observed.get("read", {}).get("content") == DOC, (observed, info)
            assert observed["find"]["items"][0]["scripts"] == []
            assert info["workspace"] == "助手文件" and info["skill"]
            (item,) = info["items"]
            assert item["delivery_id"] == ack["delivery_id"]
            (path,) = (tmp_path / "workspace").glob("*/会议行动清单.md")
            assert path.read_text() == DOC
            original = {**chat, "file_id": item["file_id"]}
            assert base64.b64decode((await call(FILES, original))["data"]).decode() == DOC
            assert await call(SEND, req) == ack
            other = await call(
                SEND, {**req, "chat_id": "b" * 32, "client_request_id": "outside", "text": "区外"}
            )
            await _wait_delivery(database, other["delivery_id"], "completed")
            assert observed["outside"]["error"] == "ACCESS_DENIED"
            await call(FILES, {**original, "chat_id": "b" * 32}, expected_error="NOT_FOUND")
        async with _edition(manifest, {}) as call:
            assert base64.b64decode((await call(FILES, original))["data"]).decode() == DOC
            change = await call(
                SEND, {**req, "mode": "existing", "client_request_id": "change", "text": "更新清单"}
            )
            await _wait_delivery(database, change["delivery_id"], "paused")
            assert path.read_text() == DOC
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            turn = (await call("/api/project-room/transcript", scope))["turns"][-1]
            approval = turn["human_input"]
            await call(
                "/api/project-room/respond",
                dict(
                    **scope,
                    agent_id=turn["agent_id"],
                    kind=approval["kind"],
                    request_id=approval["request_id"],
                    answers={"approve": True},
                ),
            )
            await _wait_delivery(database, change["delivery_id"], "completed")
            assert "小王" in path.read_text()
            await call(FILES, original, expected_error="WORKSPACE_PLAN_CHANGED")
            agent = {"project_id": ack["project_id"], "agent_id": turn["agent_id"]}
            config = await call("project/workspace-agent-get", agent)
            assert not config["write_roots"] and not config["read_roots"]
            await call(
                "project/workspace-agent-configure",
                {
                    **agent,
                    "expected_revision": config["revision"],
                    "override": None,
                    "file_policy": {"mode": "workspace_read", "workspaces": []},
                },
            )
            assert not (await call(FILES, chat))["workspace"]
            await call(FILES, original, expected_error="WORKSPACE_UNAVAILABLE")
            follow = await call(
                SEND, {**req, "mode": "existing", "client_request_id": "again", "text": "更新清单"}
            )
            await _wait_delivery(database, follow["delivery_id"], "completed")
            assert not (await call(FILES, chat))["workspace"]
    finally:
        await runner.cleanup()


async def test_existing_chat_gets_files_without_recreating_assistant(tmp_path):
    """先启用技能，再沿原分支启用文件，保留按需授权。"""
    observed = {}
    app = web.Application()
    app.router.add_post("/v1/chat/completions", model(observed))
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = edition(tmp_path, runner.addresses[0][1])
        enabled = manifest.read_text().replace(f'workspace_root = "{tmp_path}/workspace"\n', "")
        manifest.write_text(enabled.replace('"personal_chat_files",', ""))
        database = tmp_path / "core/core.sqlite3"
        req = {
            "chat_id": "c" * 32,
            "client_request_id": "before",
            "mode": "new",
            "endpoint": "fixture-model",
            "text": "你好",
        }
        async with _edition(manifest, {}) as call:
            first = await call(SEND, req)
            await _wait_delivery(database, first["delivery_id"], "completed")
            assert observed["tools"] == {"search_skills", "load_skill", "ask", "read_payload"}
        manifest.write_text(enabled)
        async with _edition(manifest, {}) as call:
            second = await call(
                SEND, {**req, "mode": "existing", "text": PROMPT, "client_request_id": "after"}
            )
            assert first["room_id"] == second["room_id"]
            await _wait_delivery(database, second["delivery_id"], "completed")
            assert observed.get("read", {}).get("content") == DOC, observed
            scope = {"project_id": second["project_id"], "room_id": second["room_id"]}
            one, two = (await call("/api/project-room/transcript", scope))["turns"]
            assert one["agent_id"] == two["agent_id"] and one["branch_id"] == two["branch_id"]
    finally:
        await runner.cleanup()


async def test_files_without_import_and_rejected_overwrite(tmp_path):
    """没有能力包导入权限时仍可直接交付普通文件，拒绝覆盖不产生新回执。"""
    observed = {}
    app = web.Application()
    app.router.add_post("/v1/chat/completions", model(observed))
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = edition(tmp_path, runner.addresses[0][1])
        manifest.write_text(
            manifest.read_text().replace(
                '"catalog_groups", "import_begin", "import_append", "import_finish", "import_abort", "agent_create"',
                '"catalog_groups", "agent_create"',
            )
        )
        database = tmp_path / "core/core.sqlite3"
        chat = {"chat_id": "d" * 32}
        async with _edition(manifest, {}) as call:
            ack = await call(
                SEND,
                dict(
                    **chat,
                    client_request_id="long",
                    mode="new",
                    endpoint="fixture-model",
                    text="长文",
                ),
            )
            await _wait_delivery(database, ack["delivery_id"], "completed")
            page = await call(FILES, chat)
            assert page["workspace"] and not page["skill"]
            (item,) = page["items"]
            req = {**chat, "file_id": item["file_id"]}
            first = await call(FILES, req)
            assert first["next_offset"] == 16384
            second = await call(FILES, {**req, "offset": first["next_offset"]})
            assert second["next_offset"] is None
            assert (
                b"".join(base64.b64decode(b["data"]) for b in (first, second)).decode()
                == "记" * 5500
            )
            (folder,) = (tmp_path / "workspace").glob("assistant-*")
            original = folder / "长文.md"
            archived = tmp_path / "原件.md"
            original.rename(archived)
            original.symlink_to(archived)
            await call(FILES, req, expected_error="WORKSPACE_PLAN_CHANGED")
            target = folder / "会议行动清单.md"
            target.write_text("原文")
            change = await call(
                SEND,
                dict(
                    **chat,
                    client_request_id="decline",
                    mode="existing",
                    endpoint="fixture-model",
                    text="更新清单",
                ),
            )
            await _wait_delivery(database, change["delivery_id"], "paused")
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            turn = (await call("/api/project-room/transcript", scope))["turns"][-1]
            request = turn["human_input"]
            await call(
                "/api/project-room/respond",
                dict(
                    **scope,
                    agent_id=turn["agent_id"],
                    kind=request["kind"],
                    request_id=request["request_id"],
                    answers={"approve": False},
                ),
            )
            await _wait_delivery(database, change["delivery_id"], "completed")
            assert target.read_text() == "原文"
            assert (await call(FILES, chat))["items"] == [item]
    finally:
        await runner.cleanup()
