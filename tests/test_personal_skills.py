# SPDX-License-Identifier: Apache-2.0
"""从空实例核对私聊技能、按需加载、撤权和重启，不依赖文件服务。"""

import json

from aiohttp import web
from project_execution_fixture import change_member
from test_personal_chat import SEND
from test_personal_files import FILES, edition
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply

from ghrah_subject.linux_sandbox import backend_available

REF = {"package": "jiuxia.office", "version": "0.1.0", "member": "meeting-notes"}
SHELL = {"package": "ghrah.shell", "version": "0.2.0", "member": "ghrah.shell.execute_command"}
MEMBERS = "project/project-agent-ability-list"


async def test_skill_without_workspace_and_revoke(tmp_path):
    """只有通用工具可见，按搜索结果加载，撤权后已知精确引用也失效。"""
    seen = {}
    names = []

    def tool(key, name, **args):
        return _reply(calls=[_function(key, name, json.dumps(args))])

    async def infer(request):
        payload = await request.json()
        names.append({t["function"]["name"] for t in payload["tools"]})
        messages = payload["messages"]
        assert not any("<bound_skills>" in str(m.get("content")) for m in messages)
        last = messages[-1]
        if last["role"] == "user":
            return tool("find", "search_skills", query="会议")
        key = last["tool_call_id"]
        value = seen[key] = json.loads(last["content"])
        if key == "find":
            if not value["items"]:
                return tool("stale", "load_skill", ref=REF)
            return tool("body", "load_skill", ref=value["items"][0]["ref"])
        if key == "body":
            return tool("rules", "load_skill", ref=REF, path="references/checklist.md")
        return _reply(text="完成")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = edition(tmp_path, runner.addresses[0][1])
        full = manifest.read_text()
        manifest.write_text(full.replace('"personal_chat_files",', ""))
        db = tmp_path / "core/core.sqlite3"
        chat = {"chat_id": "b" * 32}
        req = {**chat, "endpoint": "fixture-model", "text": "整理会议纪要"}

        async def send(call, key, mode="existing"):
            ack = await call(SEND, {**req, "client_request_id": key, "mode": mode})
            await _wait_delivery(db, ack["delivery_id"], "completed")
            return ack

        async with _edition(manifest, {}) as call:
            ack = await send(call, "first", "new")
            assert not (tmp_path / "workspace").exists()
            assert names and all(
                n == {"search_skills", "load_skill", "ask", "read_payload"} for n in names
            )
            [item] = seen["find"]["items"]
            assert item["ref"] == REF and item["in_load_scope"]
            assert "整理会议记录" in seen["body"]["content"]
            assert "待定" in seen["rules"]["content"]
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            [member] = (await call("project/room-member-list", scope))["items"]
            agent = {"project_id": ack["project_id"], "agent_id": member["agent_id"]}
            page = await call(MEMBERS, agent)
            [skill] = [r for r in page["items"] if r["kind"] == "skill"]
            assert skill["allowed"] and not skill["bind"]

        # 新增文件成员的整表写入不能把原有技能变为常驻或撤销。
        manifest.write_text(
            full.replace(
                '"personal_chat_files",',
                '"personal_chat_files", "personal_chat_skills", "personal_chat_skill_set",',
            )
        )
        async with _edition(manifest, {}) as call:
            await send(call, "with-files")
            assert (await call(FILES, chat))["skill"]
            page = await call(MEMBERS, agent)
            [skill] = [r for r in page["items"] if r["kind"] == "skill"]
            assert skill["allowed"] and not skill["bind"]
            if backend_available():
                [shell] = [r for r in page["items"] if r["ref"] == SHELL]
                assert shell["bind"] and "execute_command" in names[-1]

                # 面板切换只改技能，不撤销命令，也不能恢复独立撤销的命令。
                async def toggle(enabled):
                    settings = await call("project/personal-chat-skills", {})
                    group = next(r for r in settings["items"] if "会议" in str(r["descriptions"]))
                    await call(
                        "project/personal-chat-skill-set",
                        {
                            "key": group["key"],
                            "expected_revision": settings["revision"],
                            "enabled": enabled,
                        },
                    )
                    rows = (await call(MEMBERS, agent))["items"]
                    [current] = [r for r in rows if r["kind"] == "skill"]
                    assert current["allowed"] is enabled and not current["bind"]
                    return next(r for r in rows if r["ref"] == SHELL)

                assert (await toggle(False))["bind"]
                await change_member(call, "revoke", {**agent, "ref": SHELL})
                command = await toggle(True)
                assert not command["bind"] and not command["allowed"]
            await change_member(call, "revoke", {**agent, "ref": REF})
            assert not (await call(FILES, chat))["skill"]
            page = await call(MEMBERS, agent)
            [skill] = [r for r in page["items"] if r["kind"] == "skill"]
            assert not skill["allowed"] and not skill["bind"]

        seen.clear()
        async with _edition(manifest, {}) as call:
            await send(call, "revoked")
            assert "execute_command" not in names[-1]
            assert not seen["find"]["items"]
            assert seen["stale"] == {"error": "ABILITY_DENIED"}
            assert not (await call(FILES, chat))["skill"]
            page = await call(MEMBERS, agent)
            await call(
                "project/project-agent-ability-update-members",
                {
                    **agent,
                    "expected_revision": page["revision"],
                    "members": [
                        {k: r[k] for k in ("ref", "bind", "visible")}
                        for r in page["items"]
                        if r["kind"] != "skill" and r["ref"] != SHELL
                    ],
                },
            )
            await send(call, "removed")
            items = (await call(MEMBERS, agent))["items"]
            assert not any(r["kind"] == "skill" or r["ref"] == SHELL for r in items)
            assert "execute_command" not in names[-1]
    finally:
        await runner.cleanup()


async def test_import_preserves_member_revision(monkeypatch):
    """导入期间权限变更时丢弃旧装配，不能覆盖新修订或写入成功回执。"""
    from unittest.mock import Mock

    from ghrah_subject import personal_abilities as skills
    from ghrah_subject.entity.common import CallContext, SubjectError

    store = Mock()
    store.setup_done.side_effect = lambda agent, step: step == "discovery"
    revision = "before"
    attempts = []

    async def install(ctx, caller, target):
        nonlocal revision
        revision = "after"

    async def call(ctx, action, args):
        if action == "project_agent_ability_list":
            return {
                "revision": revision,
                "items": [
                    {
                        "ref": {"package": pkg, "version": version, "member": name},
                        "kind": "tool",
                        "visible": True,
                        "available": True,
                        "bind": True,
                    }
                    for pkg, version, name in skills.DISCOVERY
                ],
            }
        assert action == "project_agent_ability_update_members"
        attempts.append(args["expected_revision"])
        if args["expected_revision"] != revision:
            raise SubjectError("REVISION_CONFLICT", "成员修订已变更")
        raise AssertionError("不能用新修订覆盖导入期间的修改")

    monkeypatch.setattr(skills, "install_skill", install)
    service = skills.PersonalAbilities(Mock(), "/catalog", call, store)
    await service.prepare_skills(CallContext("test", "project", None, None), {"agent_id": "a"})
    assert attempts == ["before"]
    store.finish_setup.assert_not_called()
