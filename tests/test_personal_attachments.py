# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""用私聊声明准备新会话，实际附件仍走 Room 的全套传输和投递。"""

from pathlib import Path

from aiohttp import FormData, web
from test_personal_chat import LIST, SEND
from test_personal_directories import setup_directories
from test_project_execution import _edition, _wait_delivery
from test_project_managed_tools import _reply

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
                if m["role"] == "user" and isinstance(m["content"], list)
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
                form = FormData()
                form.add_field("file", content, filename=name)
                stored = await call(
                    "/api/project-room/attachment-upload?upload_token=" + token["upload_token"],
                    form=form,
                )
                return stored["attachment_id"]

            first = await upload("notes.txt", b"Monday")
            second = await upload("more.txt", b"Tuesday")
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
            assert prompts == [
                [
                    {"type": "text", "text": "总结"},
                    {
                        "type": "text",
                        "text": "附件 notes.txt（正文已随消息提供，无需到工作目录查找）\nMonday",
                    },
                    {
                        "type": "text",
                        "text": "附件 more.txt（正文已随消息提供，无需到工作目录查找）\nTuesday",
                    },
                ]
            ]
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
            assert prompts[-1] == [
                {
                    "type": "text",
                    "text": "附件 more.txt（正文已随消息提供，无需到工作目录查找）\nTuesday",
                }
            ]
            page = await call("/api/project-room/transcript", scope)
            assert len(page["turns"]) == 2
            assert page["turns"][-1]["blocks"] == [{"type": "file", "attachment_id": second}]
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
    finally:
        await runner.cleanup()
