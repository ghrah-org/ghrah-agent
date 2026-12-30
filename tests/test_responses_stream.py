# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""验证 Responses 事件流、工具结算和错误边界。"""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from ghrah.legacy.chat.actor import Message, ModelError

from ghrah_subject.agent_runtime.endpoint_options import RESPONSES
from ghrah_subject.agent_runtime.model_stream import Draft, current_draft
from ghrah_subject.agent_runtime.models import EndpointModel
from ghrah_subject.agent_runtime.responses_stream import read_responses_stream

_USAGE = {"input_tokens": 20, "output_tokens": 5, "input_tokens_details": {"cached_tokens": 8}}
_CALL = {
    "type": "function_call",
    "call_id": "save",
    "id": "fc",
    "name": "write_file",
    "arguments": '{"file_path":"记录.md","content":"内部参数"}',
}


class _Stream:
    def __init__(self, wire: bytes) -> None:
        self.wire = wire

    async def iter_chunked(self, size: int) -> AsyncIterator[bytes]:
        for byte in self.wire:
            yield bytes([byte])


def _frame(kind: str, **payload: object) -> bytes:
    data = json.dumps({"type": kind, **payload}, ensure_ascii=False)
    return f"event: {kind}\r\ndata: {data}\r\n\r\n".encode()


def _end(*output: dict, status: str = "completed", identity: str = "resp") -> bytes:
    return _frame(
        f"response.{status}",
        response={"status": status, "id": identity, "output": output, "usage": _USAGE},
    )


def _message(text: str) -> dict:
    return {
        "type": "message",
        "role": "assistant",
        "content": [{"type": "output_text", "text": text}],
    }


def _model(post) -> EndpointModel:
    model = object.__new__(EndpointModel)
    model.session = SimpleNamespace(post=post)
    model.model = "local"
    model.format = RESPONSES
    model.url = "https://example.test/v1/responses"
    model.headers = model.timeout = model.query = model.token_limits = None
    model.parameters = {}
    return model


async def _read(wire: bytes, draft: Draft):
    @asynccontextmanager
    async def post(url, *, json, **kwargs):
        assert json["stream"] and json["store"] is False and "stream_options" not in json
        yield SimpleNamespace(status=200, content_type="text/event-stream", content=_Stream(wire))

    token = current_draft.set(draft)
    try:
        return await _model(post).generate_measured((Message("user", "早上好"),))
    finally:
        current_draft.reset(token)


async def test_responses_public_text_and_authoritative_output() -> None:
    """多段正文按分段显示，不重复 done 文本，最终以完整输出为准。"""
    draft = Draft()
    wire = (
        b": heartbeat\r\n\r\n"
        + _frame("response.created", sequence_number=0, response={"id": "resp"})
        + _frame("response.reasoning_summary_text.delta", delta="推理摘要")
        + _frame("response.reasoning_text.delta", delta="隐藏")
        + _frame(
            "response.output_text.delta",
            sequence_number=5,
            output_index=1,
            content_index=0,
            delta="第",
        )
        + _frame(
            "response.output_text.delta",
            sequence_number=6,
            output_index=1,
            content_index=0,
            delta="一段",
        )
        + _frame("response.output_text.done", text="第一段")
        + _frame("response.output_text.delta", output_index=1, content_index=1, delta="第二段")
        + _frame("response.content_part.done", part={"type": "output_text", "text": "第二段"})
        + _end(_message("第一段"), _message("第二段。"))
    )
    reply = await _read(wire, draft)
    assert (
        draft.text.decode() == "第一段\n第二段"
        and draft.seq == 4
        and draft.thinking_summary == "推理摘要"
    )
    assert reply.text == "第一段\n第二段。" and reply.error is None
    assert reply.usage.cache_read_tokens == 8 and reply.usage.output_tokens == 5


async def test_responses_refusal() -> None:
    """端点明确给用户的拒绝说明可以预览和回读。"""
    draft = Draft()
    reply = await _read(
        _frame("response.refusal.delta", delta="无法回答")
        + _end({"type": "message", "content": [{"type": "refusal", "refusal": "无法回答。"}]}),
        draft,
    )
    assert draft.text.decode() == "无法回答"
    assert reply.text == "无法回答。"


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("incomplete", "MODEL_INCOMPLETE"),
        ("failed", "MODEL_REQUEST_FAILED"),
        ("cancelled", "MODEL_INCOMPLETE"),
    ],
)
async def test_unsuccessful_terminal_keeps_only_usage(status: str, code: str) -> None:
    """未成功的终态可计量，但不得采用任何输出。"""
    draft = Draft()
    reply = await _read(
        _frame("response.function_call_arguments.delta", delta="内部参数")
        + _frame("response.output_item.done", item=_CALL)
        + _end(_CALL, status=status),
        draft,
    )
    assert draft.seq == 0 and not reply.tool_calls and reply.text is None
    assert reply.error == code and reply.usage.input_tokens == 20
    assert "内部参数" not in str(reply)


@pytest.mark.parametrize(
    "wire",
    [
        _frame("response.output_text.done", text="半句"),
        _frame("response.function_call_arguments.done", arguments=_CALL["arguments"])
        + _frame("response.output_item.done", item=_CALL),
        _frame("response.output_text.delta", delta="中途") + b"data: [DONE]\n\n",
        _frame("error", message="内部参数") + _end(_CALL),
        _frame("response.created", response={"id": "other"}) + _end(_CALL),
        _frame("response.completed", response={"status": "in_progress", "output": [_CALL]}),
        _end({**_CALL, "status": "incomplete"}),
        _frame("response.output_text.delta", sequence_number=7, delta="答") * 2 + _end(_CALL),
        _frame("response.output_text.delta", delta=42) + _end(_CALL),
        b"event: response.reasoning_text.delta\n"
        b'data: {"type":"response.output_text.delta","delta":"hidden"}\n\n' + _end(_CALL),
        b"data: {invalid}\n\n",
    ],
)
async def test_no_commit_on_broken_stream(wire: bytes) -> None:
    """缺少完整终态、串流、错序或类型冲突时不执行工具。"""
    with pytest.raises(
        ModelError, match="^(MODEL_INCOMPLETE|INVALID_MODEL_OUTPUT|MODEL_REQUEST_FAILED)$"
    ):
        await read_responses_stream(_Stream(wire), Draft())


async def test_responses_non_streaming_compatibility() -> None:
    """仅在端点明确拒绝 stream 时重发普通请求；非受管调用不主动开流。"""
    requests = []

    @asynccontextmanager
    async def post(url, *, json, **kwargs):
        requests.append(dict(json))
        if json.get("stream"):
            yield SimpleNamespace(
                status=400, json=AsyncMock(return_value={"error": {"param": "stream"}})
            )
        else:
            yield SimpleNamespace(
                status=200, json=AsyncMock(return_value={"output": [_message("完成")]})
            )

    model = _model(post)
    messages = (Message("user", "问"),)
    token = current_draft.set(Draft())
    try:
        assert (await model.generate_measured(messages)).text == "完成"
    finally:
        current_draft.reset(token)
    assert (await model.generate_measured(messages)).text == "完成"
    assert [r.get("stream") for r in requests] == [True, None, None]
