# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""用私聊声明准备新会话，实际附件仍走 Room 的全套传输和投递。"""

from pathlib import Path

import pytest
from aiohttp import FormData, web
from test_personal_chat import LIST, SEND
from test_personal_directories import WORKSPACES, setup_directories
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _reply

from ghrah_subject.entity.common import SubjectError
from ghrah_subject.entity.room_attachments import Attachment
from ghrah_subject.personal_attachments import _copy
from ghrah_subject.workspace_policy import Scope

DRAFT = "project/personal-chat-draft"


def attachment_edition(root: Path, port: int) -> Path:
    """显式启用附件草稿，沿用原有 Room 附件动作。"""
    manifest = setup_directories(root, port)
    manifest.write_text(
        manifest.read_text().replace(
            '"personal_chat_send",', '"personal_chat_send","personal_chat_draft",'
        )
    )
    return manifest


async def test_first_upload_and_retry(tmp_path: Path) -> None:
    """未发出前不显示空会话，核对真实模型输入、跨会话拒绝和同号重试。"""
    prompts = []

    async def infer(request):
        body = await request.json()
        prompts.append(
            next(
                m["content"]
                for m in reversed(body["messages"])
                if m["role"] == "user" and not str(m["content"]).startswith("<system-reminder>")
            )
        )
        return _reply(text="已读")

    app = web.Application()
    app.router.add_post("/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = attachment_edition(tmp_path, runner.addresses[0][1])
        async with _edition(manifest, {}) as call:
            assert (await call(LIST, {}))["attachments_enabled"]
            draft = {"chat_id": "a" * 32, "title": "记录.txt"}
            address = await call(DRAFT, draft)
            assert await call(DRAFT, draft) == address
            assert (await call(LIST, {}))["items"] == []
            scope = {k: address[k] for k in ("project_id", "room_id")}

            async def upload(name, content):
                token = await call("/api/project-room/attachment-reserve", scope)
                form = FormData(quote_fields=False)
                form.add_field("file", content, filename=name)
                stored = await call(
                    "/api/project-room/attachment-upload?upload_token=" + token["upload_token"],
                    form=form,
                )
                return stored["attachment_id"]

            first = await upload("notes.txt", b"Monday")
            second = await upload("notes.txt", b"Tuesday")
            assert not list(tmp_path.rglob("notes.txt"))
            request = {
                "chat_id": draft["chat_id"],
                "client_request_id": "first",
                "mode": "new",
                "endpoint": "fixture-model",
                "text": "总结",
                "attachment_ids": [first, second],
            }
            await call(
                SEND,
                {**request, "attachment_ids": [first, first]},
                expected_error="INVALID_ARGUMENT",
            )
            other = await call(DRAFT, {**draft, "chat_id": "b" * 32})
            await call(
                SEND,
                {**request, "chat_id": other["chat_id"]},
                expected_error="ATTACHMENT_NOT_FOUND",
            )
            ack = await call(SEND, request)
            assert ack["room_id"] == scope["room_id"]
            assert await call(SEND, request) == ack
            await call(
                SEND,
                {**request, "attachment_ids": [second, first]},
                expected_error="IDEMPOTENCY_CONFLICT",
            )
            database = tmp_path / "core/core.sqlite3"
            await _wait_delivery(database, ack["delivery_id"], "completed")
            assert len(prompts) == 1 and isinstance(prompts[0], str)
            assert "总结" in prompts[0] and "read_file" in prompts[0]
            (folder,) = (tmp_path / "workspace").glob("assistant-*")
            for key, data in ((first, b"Monday"), (second, b"Tuesday")):
                path = f"attachments/{key}/notes.txt"
                assert path in prompts[0] and data.decode() not in prompts[0]
                assert (folder / path).read_bytes() == data
            ack = await call(
                SEND,
                {
                    **request,
                    "mode": "existing",
                    "text": "",
                    "attachment_ids": [second],
                    "client_request_id": "next",
                },
            )
            await _wait_delivery(database, ack["delivery_id"], "completed")
            assert f"attachments/{second}/notes.txt" in prompts[-1]
            page = await call("/api/project-room/transcript", scope)
            assert len(page["turns"]) == 2
            assert page["turns"][-1]["blocks"] == [{"type": "file", "attachment_id": second}]
            binary = bytes(range(256)) * 300
            key = await upload("大文件.bin", binary)
            ack = await call(
                SEND,
                {
                    **request,
                    "mode": "existing",
                    "client_request_id": "binary",
                    "attachment_ids": [key],
                },
            )
            await _wait_delivery(database, ack["delivery_id"], "completed")
            path = f"attachments/{key}/大文件.bin"
            assert path in prompts[-1] and (folder / path).read_bytes() == binary
            await call(DRAFT, draft, expected_error="CONFLICT")
            await call(
                SEND,
                {**request, "attachment_ids": [str(i) * 32 for i in range(8)]},
                expected_error="IDEMPOTENCY_CONFLICT",
            )
            await call(
                SEND,
                {
                    **request,
                    "client_request_id": "too-many",
                    "attachment_ids": [str(i) * 32 for i in range(8)],
                },
                expected_error="INVALID_ARGUMENT",
            )
            # 只读目录沿用 Room 文本正文，禁止写入选定目录或回退到共享目录。
            scope = {k: other[k] for k in ("project_id", "room_id")}
            left = tmp_path / "资料甲"
            candidate = (await call(WORKSPACES, {"path": str(left)}))["candidate"]
            key = await upload("只读.txt", b"ReadOnly")
            ack = await call(
                SEND,
                {
                    **request,
                    "chat_id": other["chat_id"],
                    "client_request_id": "readonly",
                    "attachment_ids": [key],
                    "directory": {**candidate, "write": False},
                },
            )
            await _wait_delivery(database, ack["delivery_id"], "completed")
            assert not list(tmp_path.rglob("只读.txt"))
            assert isinstance(prompts[-1], list) and "ReadOnly" in prompts[-1][-1]["text"]
    finally:
        await runner.cleanup()


def test_keep_edited_copy_and_reject_links(tmp_path: Path) -> None:
    """同名重传、符号链接和受保护目录均不可借上传覆盖其他文件。"""
    root = tmp_path / "source"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    scope = Scope(root, (root,), (root,), (), "workspace", False, True)
    item = Attachment("a" * 32, "notes.txt", "text/plain", 3)
    _copy(scope, item, b"abc")
    target = root / "attachments" / item.attachment_id / item.filename
    target.write_bytes(b"xyz")
    with pytest.raises(SubjectError, match="已改变"):
        _copy(scope, item, b"abc")
    assert target.read_bytes() == b"xyz"
    forbidden = Scope(root, (root,), (root,), (root / "attachments",), "workspace", False, True)
    with pytest.raises(SubjectError, match="受保护"):
        _copy(forbidden, item, b"abc")
    link = root / "attachments" / ("b" * 32)
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("当前系统不支持目录符号链接")
    with pytest.raises(OSError):
        _copy(scope, Attachment(link.name, "notes.txt", "text/plain", 3), b"abc")
    assert not list(outside.iterdir())
