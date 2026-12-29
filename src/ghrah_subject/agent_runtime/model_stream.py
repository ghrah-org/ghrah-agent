# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""受管模型共用的有界 SSE 分帧与临时正文发布。"""

from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from aiohttp import StreamReader
from ghrah.legacy.chat.actor import ModelError
from ghrah_kernel.context import ProviderContext
from ghrah_kernel.provider import ProviderFault

_MAX_FRAME = 1024 * 1024
_MAX_STREAM = 16 * _MAX_FRAME
_TAIL = 8192


@dataclass(slots=True)
class Draft:
    """仅保留一段 UTF-8 正文，慢读者可直接追上最新版本。"""

    seq: int = 0
    text: bytes = b""
    truncated: bool = False
    thinking_summary: str | None = None

    def thinking(self, summary: object = None, *, complete: bool = False) -> None:
        """首个思考信号触发空正文快照。仅接收明确公开的摘要，不接收推理原文。"""
        if self.thinking_summary is None:
            self.thinking_summary = ""
            if not self.text:
                self.seq += 1
        if isinstance(summary, str) and summary:
            prefix = "" if complete else self.thinking_summary
            value = prefix + summary[:4097]
            self.thinking_summary = (
                (value[:4095] + "…" if len(value) > 4096 else value)
                .encode(errors="replace")
                .decode()
            )

    def append(self, fragment: str) -> None:
        """在字符边界截取可见尾部。"""
        data = self.text + fragment.encode()
        self.truncated |= len(data) > _TAIL
        self.text = data[-_TAIL:]
        self.seq += 1


current_draft: ContextVar[Draft | None] = ContextVar("chat_draft", default=None)


class WorkerPreviews:
    """只允许同一 Core 会话读取进行中的确切调用。"""

    def __init__(self) -> None:
        self._live: dict[tuple, Draft] = {}

    @contextmanager
    def capture(self, context: ProviderContext, call_id: str, token: str | None) -> Iterator[None]:
        """把本次推理的草稿绑定到当前协程，退出或取消即移除。"""
        if token is None:
            yield
            return
        key = (context.session_id, context.caller_domain_id, call_id, token)
        if key in self._live:
            raise ProviderFault("INVALID_ARGUMENT", "重复的预览请求", effect="NO_EFFECT")
        draft = self._live[key] = Draft()
        reset = current_draft.set(draft)
        try:
            yield
        finally:
            current_draft.reset(reset)
            del self._live[key]

    def read(self, context: ProviderContext, request: dict) -> dict:
        """仅在版本变动时返回正文。"""
        token, call_id, after = (request.get(k) for k in ("read_preview", "call_id", "after"))
        if (
            len(request) != 3
            or not isinstance(token, str)
            or not isinstance(call_id, str)
            or type(after) is not int
            or after < 0
        ):
            raise ProviderFault("INVALID_ARGUMENT", "预览地址无效", effect="NO_EFFECT")
        draft = self._live.get((context.session_id, context.caller_domain_id, call_id, token))
        if draft is None or draft.seq <= after:
            return {}
        return {
            "seq": draft.seq,
            "text": draft.text.decode(errors="ignore"),
            "truncated": draft.truncated,
        }


async def sse_events(content: StreamReader) -> AsyncIterator[tuple[bytes, bytes]]:
    """在 UTF-8 解码前按完整事件分帧，协议解码器必须自行确认结束事件。"""
    name = b""
    pending = bytearray()
    fields = []
    total = size = 0
    async for block in content.iter_chunked(16384):
        total += len(block)
        if total > _MAX_STREAM:
            raise ModelError("REPLY_TOO_LARGE")
        pending.extend(block)
        lines = pending.split(b"\n")
        pending = lines.pop()
        for raw in lines:
            size += len(raw) + 1
            if size > _MAX_FRAME:
                raise ModelError("REPLY_TOO_LARGE")
            line = bytes(raw).removesuffix(b"\r")
            if not line:
                size = 0
                if fields:
                    yield name, b"\n".join(fields)
                    fields.clear()
                name = b""
            elif line.startswith(b"event:"):
                name = line[6:].strip()
            elif line.startswith(b"data:"):
                fields.append(line[5:].removeprefix(b" "))
        if len(pending) > _MAX_FRAME:
            raise ModelError("REPLY_TOO_LARGE")
    raise ModelError("MODEL_INCOMPLETE")
