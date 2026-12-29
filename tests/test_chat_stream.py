# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""验证 Chat Completions 的分片边界、兼容降级和临时正文寿命。"""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from ghrah.legacy.agents.service.model_tool_wire import read_chat_calls
from ghrah.legacy.chat.actor import ModelError

from ghrah_subject.agent_runtime.chat_stream import read_chat_stream
from ghrah_subject.agent_runtime.model_stream import (
    Draft,
    WorkerPreviews,
    current_draft,
)
from ghrah_subject.agent_runtime.models import EndpointModel


class _Bytes:
    def __init__(self, wire: bytes) -> None:
        self.wire = wire

    async def iter_chunked(self, size: int):
        for byte in self.wire:
            yield bytes([byte])


def _frame(delta: dict, finish: str | None = None) -> bytes:
    choice = {"index": 0, "delta": delta, "finish_reason": finish}
    return (
        b'data: {"choices":\r\ndata: '
        + json.dumps([choice], ensure_ascii=False).encode()
        + b"}\r\n\r\n"
    )


_DONE = b"data: [DONE]\n\n"


async def test_interleaved_calls() -> None:
    """按索引还原函数和 JSON，参数及隐藏推理不参加预览。"""
    draft = Draft()
    wire = (
        b": heartbeat\r\n\r\n"
        + _frame(
            {
                "role": "assistant",
                "reasoning_content": "隐藏",
                "content": "正在",
                "tool_calls": [
                    {
                        "index": 1,
                        "id": "b",
                        "type": "function",
                        "function": {"name": "read_", "arguments": '{"file_path":"'},
                    }
                ],
            }
        )
        + _frame(
            {
                "content": "整理",
                "tool_calls": [
                    {
                        "index": 0,
                        "id": "a",
                        "function": {"name": "list_directory", "arguments": "{"},
                    }
                ],
            }
        )
        + _frame(
            {
                "tool_calls": [
                    {"index": 0, "function": {"arguments": "}"}},
                    {
                        "index": 1,
                        "function": {"name": "file", "arguments": '内容.md"}'},
                    },
                ]
            },
            "tool_calls",
        )
        + b'data: {"choices":[],"usage":{"completion_tokens":9}}\n\n'
        + _DONE
    )
    result = await read_chat_stream(_Bytes(wire), draft)
    calls = read_chat_calls(result["choices"][0]["message"])
    assert [c.call_id for c in calls] == ["a", "b"]
    assert calls[1].name == "read_file" and calls[1].arguments == {"file_path": "内容.md"}
    assert draft.text.decode() == calls[0].visible_text == "正在整理"
    assert result["usage"] == {"completion_tokens": 9}


@pytest.mark.parametrize(
    "wire",
    [
        _frame({"content": "中途"}),
        _frame({"content": "尾部"}, "stop"),
        _frame({"content": "中途"}) + _DONE,
        _frame({}, "stop") + _frame({"content": "覆盖"}) + _DONE,
        _frame(
            {
                "tool_calls": [
                    {
                        "index": 1,
                        "id": "a",
                        "function": {"name": "write_file", "arguments": "{}"},
                    }
                ]
            },
            "tool_calls",
        )
        + _DONE,
        _frame(
            {
                "tool_calls": [
                    {
                        "index": 0,
                        "id": "a",
                        "function": {"name": "write_file", "arguments": "{}"},
                    }
                ]
            },
            "tool_calls",
        ),
        _frame({"content": "部分"}) + b'data: {"error":{"message":"hidden"}}\n\n' + _DONE,
        b"data: bad\n\n" + _DONE,
    ],
)
async def test_incomplete_never_commits(wire: bytes) -> None:
    """缺少结束标记、工具索引不完整或端点失败都不能交付。"""
    with pytest.raises(ModelError, match="^(MODEL_INCOMPLETE|INVALID_MODEL_OUTPUT)$"):
        await read_chat_stream(_Bytes(wire), Draft())


def test_private_snapshot() -> None:
    """慢读者只看到有界尾部，错会话、错域或过期令牌均读不到。"""
    registry = WorkerPreviews()
    ctx = SimpleNamespace(session_id="session", caller_domain_id="domain")
    request = {"call_id": "id", "read_preview": "token", "after": 0}
    with registry.capture(ctx, "id", "token"):
        draft = current_draft.get()
        draft.append("九" * 3000)
        result = registry.read(ctx, request)
        assert result["truncated"] and result["text"] == "九" * (8192 // 3)
        assert not registry.read(ctx, {**request, "after": result["seq"]})
        assert not registry.read(ctx, {**request, "read_preview": "another"})
        for k in vars(ctx):
            assert not registry.read(SimpleNamespace(**{**vars(ctx), k: "other"}), request)
    assert current_draft.get() is None and not registry.read(ctx, request)


async def test_explicit_stream_rejection() -> None:
    """兼容不支持用量扩展或流式开关的旧端点，其余错误不能重发。"""
    responses = []
    requests = []
    for status, body in [
        (400, {"error": {"param": "stream_options"}}),
        (422, {"error": {"param": "stream"}}),
        (200, {"choices": []}),
        (400, {"error": {"param": "tools"}}),
    ]:
        response = MagicMock(status=status)
        response.json = AsyncMock(return_value=body)
        cm = MagicMock()
        cm.__aenter__.return_value = response
        responses.append(cm)

    def post(url, **opts):
        requests.append(dict(opts["json"]))
        return responses.pop(0)

    endpoint = SimpleNamespace(
        session=SimpleNamespace(post=post), url="", headers={}, query={}, timeout=None
    )

    async def send():
        return await EndpointModel._post(
            endpoint,
            {"stream": True, "stream_options": {"include_usage": True}},
            Draft(),
        )

    assert await send() == {"choices": []}
    assert requests[1:] == [{"stream": True}, {}]
    with pytest.raises(ModelError, match="MODEL_REQUEST_FAILED"):
        await send()
