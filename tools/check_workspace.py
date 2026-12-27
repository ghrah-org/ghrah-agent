# SPDX-License-Identifier: Apache-2.0
"""从已安装的默认组合启动匿名实例，经 Room 复验模板选版、文件权限与实际批准。"""

import argparse
import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agentconf import AgentsConfig
from aiohttp import ClientSession, web
from check_instance import _env, _running

_OPERATIONS = {"list_directory", "read_file", "search_files", "write_file"}


class _Model:
    """本机模型替身。只从真实的模型请求中取工具名、工具结果和游标。"""

    def __init__(self, work: Path) -> None:
        self.tools = {}
        self.observed = {}
        read = {"file_path": "source", "limit": 1}
        search = {"path": str(work / "reports"), "pattern": "item", "max_results": 1}
        report = str(work / "reports" / "result")
        outside = str(work / "reference")
        write = {"file_path": report, "content": "完成", "request_reason": "保存报告"}
        self.commands = {
            "list": ("list_directory", {"dir_path": "."}),
            "read": ("read_file", read),
            "read2": ("read_file", read),
            "search": ("search_files", search),
            "search2": ("search_files", search),
            "outside": ("read_file", {"file_path": outside}),
            "blocked": ("write_file", {**write, "file_path": outside}),
            "denied": ("write_file", write),
            "approved": ("write_file", write),
            "verify": ("read_file", {"file_path": report}),
            "restricted": ("read_file", {"file_path": outside}),
            "readonly": ("write_file", {**write, "content": "被拒绝"}),
            "full": ("write_file", {**write, "file_path": str(work / "outside-result")}),
            "revoked": ("read_file", {"file_path": report}),
        }

    async def infer(self, request: web.Request) -> web.Response:
        """每轮仅发送一次工具调用，保留运行时返回的原始结果。"""
        body = await request.json()
        last = body["messages"][-1]
        if last["role"] == "tool":
            key = last["tool_call_id"]
            assert key not in self.observed
            self.observed[key] = json.loads(last["content"])
            message = {"content": "已收到"}
        else:
            key = last["content"]
            names = [tool["function"]["name"] for tool in body["tools"]]
            assert "execute_tool" in names and not any(n.endswith("conversation") for n in names)
            self.tools[key] = names
            member, args = self.commands[key]
            if key in ("read2", "search2"):
                args = {**args, "cursor": self.observed[key[:-1]]["next_cursor"]}
            name = next(name for name in names if name.endswith(member))
            function = {"name": name, "arguments": json.dumps(args)}
            message = {
                "content": None,
                "tool_calls": [{"id": key, "type": "function", "function": function}],
            }
        return web.json_response(
            {
                "choices": [{"message": message}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 3},
            }
        )


async def _exercise(client: ClientSession, work: Path, model: _Model) -> tuple[dict, dict]:
    async def api(action: str, /, **args) -> dict:
        path = (
            action
            if action.startswith("/")
            else "/api/subject/" + (action if "/" in action else "project/" + action)
        )
        async with client.post(path, json=args) as response:
            data = await response.json()
            assert response.ok, (action, data)
            return data

    groups = await api("agent-templates/member-options")
    core = next(pkg for pkg in groups["items"] if pkg["full_name"] == "ghrah.core")
    default = next(item for item in core["versions"] if item["selectable"])
    assert default["key"] == "0.6.0"
    core_ops = [op for op in default["operations"] if op["key"] in {"conversation", "execute_tool"}]
    assert {op["key"] for op in core_ops} == {"conversation", "execute_tool"}
    package = next(pkg for pkg in groups["items"] if pkg["full_name"] == "ghrah.fs")
    version = next(item for item in package["versions"] if item["selectable"])
    ops = version["operations"]
    assert version["is_latest"] and version["key"] == "0.4.0"
    assert {op["key"] for op in ops} == _OPERATIONS
    # 经由受管转调请求写入，审批仍须展示实际路径和正文。完全访问一轮保留直接调用。
    for key in ("denied", "approved"):
        member, arguments = model.commands[key]
        model.commands[key] = (
            "execute_tool",
            {
                "ref": {"package": "ghrah.fs", "version": version["key"], "member": member},
                "arguments": arguments,
            },
        )
    template = await api(
        "agent-templates/create",
        request_id="template",
        config={
            "metadata": {"namespace": "demo", "name": "files"},
            "model": {"endpoint_name": "sample-model"},
            "prompt": {"system_prompt": "本机离线测试"},
            "available_members": [
                {
                    "namespace": "ghrah",
                    "name": "core",
                    "member": op["member"],
                    "type": op["type"],
                    "version": default["recorded_version"],
                    "ability_type": core["ability_type"],
                }
                for op in core_ops
            ]
            + [
                {
                    "namespace": "ghrah",
                    "name": "fs",
                    "member": op["member"],
                    "type": op["type"],
                    "version": version["key"],
                    "ability_type": package["ability_type"],
                }
                for op in ops
            ],
        },
    )
    project = await api("project-create", name="文件测试", request_id="project")
    project_id = project["project_id"]
    selected = []
    for index, name in enumerate(("sources", "reports")):
        root = work / name
        root.mkdir()
        (root / "source").write_text("item 1\nitem 2\n")
        row = await api(
            "workspace-attach",
            project_id=project_id,
            name=name,
            path=str(root),
            expected_revision=index,
            request_id=name,
        )
        selected.append({"workspace_id": row["workspace_id"], "access": "inherit"})
    reference = work / "reference"
    reference.write_text("参考")
    created = await api(
        "project-agent-create",
        project_id=project_id,
        name="文件助手",
        request_id="agent",
        template_id=template["template_id"],
        template_revision=1,
        abilities=[
            {
                "package": "ghrah.core",
                "version": default["key"],
                "member": op["key"],
                "kind": "operation",
            }
            for op in core_ops
        ]
        + [
            {
                "package": "ghrah.fs",
                "version": version["key"],
                "member": op["key"],
                "kind": "operation",
            }
            for op in ops
        ],
    )
    agent = {"project_id": project_id, "agent_id": created["agent_id"]}
    grants = await api("project-agent-ability-list", **agent, cursor=None)
    assert {
        item["ref"]["member"].split(".")[-1]
        for item in grants["items"]
        if item["bind"] and item["ref"]["version"] == version["key"]
    } == _OPERATIONS

    async def configure(mode: str) -> None:
        current = await api("workspace-agent-get", **agent)
        result = await api(
            "workspace-agent-configure",
            **agent,
            expected_revision=current["revision"],
            override=None,
            file_policy={"mode": mode, "workspaces": selected},
        )
        assert result == await api("workspace-agent-get", **agent)
        assert result["file_policy"]["mode"] == mode

    await configure("workspace_write")
    room = await api("room-create", project_id=project_id, name="测试", request_id="room")
    branch = await api("project-agent-branch-create", **agent, name="测试", request_id="branch")
    target = {**agent, "room_id": room["room_id"]}
    await api("room-member-add", **target, branch_id=branch["branch_id"], expected_revision=0)
    await api("project-agent-start", **agent)
    report = work / "reports" / "result"
    outside_result = work / "outside-result"
    for key in model.commands:
        if key == "restricted":
            await configure("workspace_read")
        elif key == "readonly":
            await configure("read_only")
        elif key == "full":
            await configure("full_access")
        elif key == "revoked":
            await api(
                "project-agent-ability-revoke",
                **agent,
                expected_revision=(await api("project-agent-ability-list", **agent, cursor=None))[
                    "revision"
                ],
                ref={"package": "ghrah.fs", "version": version["key"], "member": "write_file"},
            )
        await api("/api/project-room/messages", **target, client_request_id=key, text=key)
        responded = False
        async with asyncio.timeout(20):
            while True:
                await asyncio.sleep(0.1)
                turns = (
                    await api(
                        "/api/project-room/transcript",
                        project_id=project_id,
                        room_id=room["room_id"],
                    )
                )["turns"]
                turn = next(
                    (
                        row
                        for row in turns
                        if any(call["call_id"] == key for call in row.get("tool_calls", ()))
                    ),
                    None,
                )
                if turn and turn.get("human_input") and not responded:
                    prompt = turn["human_input"]
                    destination = outside_result if key == "full" else report
                    assert key in ("denied", "approved", "full") and not destination.exists()
                    assert prompt["file_path"] == str(destination) and prompt["preview"] == "完成"
                    await api(
                        "/api/project-room/respond",
                        **target,
                        kind=prompt["kind"],
                        request_id=prompt["request_id"],
                        answers={"approve": key != "denied"},
                    )
                    responded = True
                if turn and turn.get("reply") and key in model.observed:
                    break
                if turns and turns[-1].get("error") not in (None, "WAITING_HUMAN_INPUT"):
                    raise AssertionError((key, turns[-1]["error"], model.tools))
        assert responded == (key in ("denied", "approved", "full"))
        if key == "denied":
            assert not report.exists()
        print(key, model.observed[key].get("error", "通过"), flush=True)

    results = model.observed
    assert [row["name"] for row in results["list"]["entries"]] == ["source"]
    assert results["read2"]["content"] == "2: item 2"
    assert results["search2"]["matches"][0]["line"] == 2
    assert results["outside"]["content"] == reference.read_text() == "参考"
    assert results["blocked"]["requestable"] is False
    assert results["denied"]["error"] == "APPROVAL_DENIED"
    assert results["approved"]["bytes_written"] == len("完成".encode())
    assert results["verify"]["content"] == report.read_text() == "完成"
    assert results["restricted"]["error"] == "ACCESS_DENIED"
    assert results["readonly"]["requestable"] is False
    assert results["full"]["bytes_written"] == len("完成".encode())
    assert outside_result.read_text() == results["revoked"]["content"] == "完成"
    assert not any(name.endswith("write_file") for name in model.tools["revoked"])
    await api("project-agent-stop", **agent)
    return agent, (await api("workspace-agent-get", **agent))["file_policy"]


async def _check_versions(client: ClientSession, agent: dict) -> dict:
    """通过实际网关核对撤权冲突、换版预览与提交，返回重启后应保留的状态。"""

    async def request(action: str, *, conflict: str = "", **args) -> dict:
        path = "/api/subject/project/project-agent-ability-" + action
        async with client.post(path, json={**agent, **args}) as response:
            result = await response.json()
            if conflict:
                assert response.status == 409 and result["error"] == conflict, result
                assert result["effect"] == "PROVIDER_REPORTED_NO_EFFECT"
            else:
                assert response.ok, (action, result)
            return result

    original = await request("list", cursor=None)
    members = [{key: row[key] for key in ("ref", "visible", "bind")} for row in original["items"]]
    rest = [row for row in members if row["ref"]["package"] != "ghrah.fs"]
    files = [row for row in members if row["ref"]["package"] == "ghrah.fs"]
    assert len(files) == 4
    ref = {"package": "ghrah.fs", "member": "read_file", "version": "0.2.0"}
    await request(
        "revoke",
        ref=ref,
        expected_revision=original["revision"],
        conflict="ABILITY_VERSION_MISMATCH",
    )
    assert await request("list", cursor=None) == original

    # 另一窗口先撤销读取。旧窗口不能通过重新保存整表恢复它。
    await request("revoke", ref={**ref, "version": "0.4.0"}, expected_revision=original["revision"])
    current = await request("list", cursor=None)
    await request(
        "update-members",
        members=members,
        expected_revision=original["revision"],
        conflict="REVISION_CONFLICT",
    )
    assert current["revision"] != original["revision"]
    assert await request("list", cursor=None) == current

    for version in ("0.2.0", "0.4.0"):
        desired = rest.copy()
        for row in files:
            name = row["ref"]["member"].rsplit(".", 1)[-1]
            if version == "0.2.0" and name not in {"read_file", "search_files"}:
                continue
            desired.append(
                {
                    **row,
                    "ref": {**row["ref"], "version": version},
                    "bind": name == "search_files",
                }
            )
        draft = {"members": desired, "expected_revision": current["revision"]}
        preview = await request("update-members", preview=True, **draft)
        assert not preview["changed"] and len(preview["preview"]) == len(desired)
        assert await request("list", cursor=None) == current
        assert (await request("update-members", **draft))["changed"]
        current = await request("list", cursor=None)
        assert current["revision"] != draft["expected_revision"]
        assert {(r["ref"]["member"], r["ref"]["version"], r["bind"]) for r in current["items"]} == {
            (r["ref"]["member"], r["ref"]["version"], r["bind"]) for r in desired
        }
        assert {r["ref"]["member"]: r["bindings"] for r in preview["preview"]} == {
            r["ref"]["member"]: r["bindings"] for r in current["items"]
        }
    return current


async def _run(generation: Path, work: Path) -> None:
    model = _Model(work)
    app = web.Application()
    app.router.add_post("/v1/chat/completions", model.infer)
    server = web.AppRunner(app)
    await server.setup()
    try:
        await web.TCPSite(server, "127.0.0.1", 0).start()
        env = _env(work)
        database = work / env["GHRAH_SUBJECT_AGENTCONF_DB_PATH"]
        database.parent.mkdir()
        with AgentsConfig(database) as config:
            config.create_provider(
                "local", "openai", f"http://127.0.0.1:{server.addresses[0][1]}/v1"
            )
            config.create_model_endpoint(
                "local", "sample-model", "local", "openai.chat_completions"
            )
        with _running(generation, work, env) as url:
            async with ClientSession(url) as client:
                agent, policy = await _exercise(client, work, model)
                members = await _check_versions(client, agent)
        with _running(generation, work, env) as url:
            async with (
                ClientSession(url) as client,
                client.post("/api/subject/project/workspace-agent-get", json=agent) as response,
            ):
                assert response.ok and (await response.json())["file_policy"] == policy
                async with client.post(
                    "/api/subject/project/project-agent-ability-list",
                    json={**agent, "cursor": None},
                ) as saved:
                    assert saved.ok and await saved.json() == members
    finally:
        await server.cleanup()


def main() -> None:
    """用安装代的解释器运行。测试数据和本机模型仅在本次验收期间存在。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generation", type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error("验收需要启用断言")
    with TemporaryDirectory(prefix="ghrah-room-") as root:
        asyncio.run(_run(args.generation.resolve(strict=True), Path(root)))
    print("完整文件包、四档权限、跨工作区读写、审批、精确撤权、冲突、换版和重启回读通过")


if __name__ == "__main__":
    main()
