# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""同一助手两个分支分别操作同名文件，核对确认、撤销和续接。"""

import json

from aiohttp import web
from test_personal_files import FILES, SEND, edition
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _function, _reply

WORKSPACES = "project/personal-chat-workspaces"
SWITCH = "project/personal-chat-switch"


def setup_directories(root, port):
    manifest = edition(root, port)
    manifest.write_text(
        manifest.read_text().replace(
            '"personal_chat_files",',
            '"personal_chat_files","personal_chat_switch","personal_chat_workspaces",',
        )
    )
    for folder in ("资料甲", "资料乙"):
        path = root / folder
        path.mkdir()
        (path / "记录.md").write_text(folder)
    return manifest


def model(observed):
    async def infer(request):
        body = await request.json()
        messages = [
            m for m in body["messages"] if not str(m.get("content")).startswith("<system-reminder>")
        ]
        prompt = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        last = messages[-1]
        if last["role"] == "tool":
            result = json.loads(last["content"])
            observed[prompt] = result
            return _reply(
                text=result.get("content")
                or ("已保存" if result.get("bytes_written") else "访问被拒绝")
            )
        if prompt.startswith("保存"):
            func = "write_file"
            args = dict(file_path="清单.md", content=prompt, request_reason="保存清单")
        else:
            func = "read_file"
            args = dict(file_path=prompt if prompt.startswith("/") else "记录.md")
        return _reply(calls=[_function("request", func, json.dumps(args))])

    return infer


async def test_separate_directories(tmp_path):
    observed = {}
    app = web.Application()
    app.router.add_post("/v1/chat/completions", model(observed))
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = setup_directories(tmp_path, runner.addresses[0][1])
        database = tmp_path / "core/core.sqlite3"
        a, b = (dict(chat_id=letter * 32) for letter in "ab")
        left, right = tmp_path / "资料甲", tmp_path / "资料乙"

        async def send(chat, prompt, revision=1, folder=None, state="completed"):
            req = dict(
                **chat,
                mode="new" if folder else "existing",
                text=prompt,
                client_request_id=f"test{len(sent)}",
                endpoint="fixture-model",
                workspace_revision=0 if folder else revision,
                directory=folder,
            )
            sent.append(req)
            ack = await call(SEND, req)
            await _wait_delivery(database, ack["delivery_id"], state)
            return ack

        sent = []
        async with _edition(manifest, {}) as call:
            assert (await call(WORKSPACES, {}))["recent"] == []
            first = (await call(WORKSPACES, {"path": str(left)}))["candidate"]
            second = (await call(WORKSPACES, {"path": str(right)}))["candidate"]
            assert not (tmp_path / "workspace").exists()
            await call(WORKSPACES, {"path": "../relative"}, expected_error="INVALID_ARGUMENT")
            await call(
                WORKSPACES, {"path": str(tmp_path / "subject")}, expected_error="ACCESS_DENIED"
            )
            await call(
                SEND,
                dict(
                    **a,
                    mode="new",
                    text="不应发送",
                    client_request_id="invalid",
                    endpoint="fixture-model",
                    directory={**first, "token": "0" * 64},
                ),
                expected_error="WORKSPACE_UNAVAILABLE",
            )
            assert not (tmp_path / "workspace").exists()
            one = await send(a, "读取甲", folder=first)
            assert observed["读取甲"]["content"] == "资料甲", observed
            await send(b, "读取乙", folder={**second, "write": False})
            assert observed["读取乙"]["content"] == "资料乙"
            await send(a, str(right / "记录.md"))
            assert observed[str(right / "记录.md")]["error"] == "ACCESS_DENIED"
            await send(b, "保存只读")
            assert not (right / "清单.md").exists()
            await send(a, "保存甲")
            assert (left / "清单.md").read_text() == "保存甲"
            switch = await call(SWITCH, dict(**b, directory=second, expected_revision=1))
            assert switch["revision"] == 2
            await send(b, "保存乙", 2)
            assert (right / "清单.md").read_text() == "保存乙"
            await call(SWITCH, dict(**b, expected_revision=1), expected_error="REVISION_CONFLICT")
            await call(
                SEND,
                {**sent[-1], "client_request_id": "stale", "workspace_revision": 1},
                expected_error="REVISION_CONFLICT",
            )
            await call(
                SEND,
                {**sent[-1], "client_request_id": "legacy", "workspace_revision": 0},
                expected_error="REVISION_CONFLICT",
            )
            assert await call(SEND, sent[0]) == one
            (item,) = (await call(FILES, a))["items"]
            await call(SWITCH, dict(**a, directory=second, expected_revision=1))
            assert not (await call(FILES, a))["items"][0]["current"]
            await call(FILES, {**a, "file_id": item["file_id"]}, expected_error="ACCESS_DENIED")
            await send(a, "读取切换", 2)
            assert observed["读取切换"]["content"] == "资料乙"
            await call(SWITCH, dict(**a, expected_revision=2))
            assert (await call(WORKSPACES, a))["current"]["access"] == "default"
        async with _edition(manifest, {}) as call:
            assert (await call(WORKSPACES, b))["current"]["path"] == str(right)
            await send(b, "重启后", 2)
            assert observed["重启后"]["content"] == "资料乙"
            pending = await send(b, "保存覆盖", 2, state="paused")
            await call(SWITCH, dict(**b, expected_revision=2), expected_error="CHAT_BUSY")
            await call(SWITCH, dict(**b, revoke=True, expected_revision=2))
            assert (await call(WORKSPACES, b))["current"]["access"] == "off"
            scope = dict(project_id=pending["project_id"], room_id=pending["room_id"])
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
            await _wait_delivery(database, pending["delivery_id"], "completed")
            assert not observed["保存覆盖"].get("bytes_written")
            assert (right / "清单.md").read_text() == "保存乙"
            await call(SWITCH, dict(**a, directory=first, expected_revision=3))
            left.rename(tmp_path / "旧目录")
            left.mkdir()
            await call(
                SEND,
                dict(
                    **a,
                    mode="existing",
                    workspace_revision=4,
                    client_request_id="changed",
                    endpoint="fixture-model",
                    text="读取",
                ),
                expected_error="WORKSPACE_UNAVAILABLE",
            )
            assert not (await call(WORKSPACES, a))["current"]["available"]
    finally:
        await runner.cleanup()


def test_v5_workspace_keeps_requests_and_independent_mount_revisions(tmp_path):
    """已有回执和挂载修订随旧库保留，切换或撤销仅使对应分支的计划过期。"""
    from ghrah_subject.personal_directories import (
        choose,
        inspect_directory,
        resolve_mount,
        upgrade,
    )
    from ghrah_subject.personal_workspace import PersonalWorkspace
    from ghrah_subject.projects import Projects
    from ghrah_subject.storage import open_database, transaction
    from ghrah_subject.workspaces import Workspaces

    with open_database(tmp_path / "project.sqlite3") as main:
        project = Projects(main).create("user", request_id="p", name="个人空间").value["project_id"]
        spaces = Workspaces(main)
        docs = PersonalWorkspace(
            main, spaces, tmp_path / "workspace", None, None, None, enabled=True
        )
        with spaces.open(project, writable=True) as db:
            docs._create(db, "a" * 32)
            db.execute("UPDATE mounts SET direct_create=0")
            db.execute("UPDATE assistant_files SET files=1")
            key = db.execute("SELECT workspace_id FROM assistant_files").fetchone()[0]
            db.execute("INSERT INTO file_requests VALUES('old','left',?,2,1)", (key,))
            db.execute(
                "INSERT INTO artifacts VALUES(1,'receipt','left','delivery',?,'清单.md',0,'digest')",
                (key,),
            )
        folder = tmp_path / "其他"
        folder.mkdir()
        with spaces.open(project, writable=True) as db:
            upgrade(db)
            upgrade(db)
            assert tuple(db.execute("SELECT * FROM file_requests").fetchone()) == (
                "old",
                "left",
                key,
                2,
                1,
                0,
            )
            assert (
                db.execute("SELECT name FROM artifacts WHERE file_id='receipt'").fetchone()[0]
                == "清单.md"
            )
            grant = inspect_directory(spaces, str(folder), db)
            with transaction(db):
                choose(spaces, db, "right", 0, grant)
                db.execute("UPDATE mounts SET read_only=1 WHERE workspace_id!=?", (key,))
                db.execute("UPDATE mounts SET read_only=0 WHERE workspace_id!=?", (key,))
            left, _ = resolve_mount(spaces, db, "left")
            right, _ = resolve_mount(spaces, db, "right")
            assert (left["mount_revision"], left["chat_revision"]) == (2, 0)
            assert (right["mount_revision"], right["chat_revision"]) == (3, 1)
