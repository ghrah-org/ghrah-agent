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
    """按索引还原函数和 JSON，参数不参加预览，思考与正文隔离。"""
    draft = Draft()
    wire = (
        b": heartbeat\r\n\r\n"
        + _frame(
            {
                "role": "assistant",
                "reasoning_content": "按序读取",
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
    assert draft.thoughts(preview=True) == {"reasoning_content": "按序读取"}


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


@pytest.mark.parametrize(
    "body,error,code",
    [
        ({"reasoning_effort": "max"}, {"param": "reasoning_effort"}, "MODEL_EFFORT_UNSUPPORTED"),
        (
            {"reasoning": {"effort": "max"}},
            {"param": "reasoning.effort"},
            "MODEL_EFFORT_UNSUPPORTED",
        ),
        (
            {"output_config": {"effort": "max"}},
            {"message": "Invalid output_config.effort"},
            "MODEL_EFFORT_UNSUPPORTED",
        ),
        ({"reasoning_effort": "max"}, {"param": "tools"}, "MODEL_REQUEST_FAILED"),
        ({}, {"param": "reasoning_effort"}, "MODEL_REQUEST_FAILED"),
    ],
)
async def test_effort_rejection_is_not_replayed(body, error, code):
    """拒绝档位时不擅自降低强度或重放请求，其他字段错误单独处理。"""
    post = MagicMock()
    post.return_value.__aenter__.return_value = SimpleNamespace(
        status=400, json=AsyncMock(return_value={"error": error})
    )
    endpoint = SimpleNamespace(
        session=SimpleNamespace(post=post), url="", headers={}, query={}, timeout=None
    )
    with pytest.raises(ModelError, match=code):
        await EndpointModel._post(endpoint, body, None)
    post.assert_called_once()


def test_thinking_revisions_and_limits() -> None:
    """没有回复正文时也逐次发布新快照，长文本单独保留完整值。"""
    from ghrah.project_runtime.model_contract import MAX_INPUT_BYTES
    from ghrah_kernel.payloads import encode_payload

    from ghrah_subject.agent_runtime.project_model import _fit_thoughts

    registry = WorkerPreviews()
    ctx = SimpleNamespace(session_id="session", caller_domain_id="domain")
    request = {"call_id": "id", "read_preview": "token", "after": 0}
    with registry.capture(ctx, "id", "token"):
        draft = current_draft.get()
        draft.chat_thinking({"reasoning": "开头", "reasoning_content": {"secret": "不可见"}})
        first = registry.read(ctx, request)
        assert first["reasoning"] == "开头" and "reasoning_content" not in first
        draft.chat_thinking({"reasoning": "续段", "reasoning_summary": "摘要"})
        second = registry.read(ctx, {**request, "after": first["seq"]})
        assert second["reasoning"] == "开头续段" and second["thinking_summary"] == "摘要"
        assert second["text"] == "" and not registry.read(ctx, {**request, "after": second["seq"]})
        long = "九" * 23000
        draft.chat_thinking({"reasoning_content": long, "reasoning": "\x01" * 10000})
        tail = registry.read(ctx, request)
        assert len(encode_payload(tail)) < MAX_INPUT_BYTES
        assert tail["reasoning_content"].startswith("…") and "�" not in tail["reasoning_content"]
        full = draft.thoughts(preview=False)
        assert full["reasoning_content"] == long
        reply = {"text": "正式回复"}
        _fit_thoughts(reply, full)
        assert len(encode_payload(reply)) <= MAX_INPUT_BYTES and reply["text"] == "正式回复"
        assert reply["reasoning_content"].endswith("…") and reply["reasoning"].endswith("…")
