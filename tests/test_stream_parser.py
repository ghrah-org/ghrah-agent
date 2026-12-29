"""验证 OpenAI Chat / Responses / Anthropic Messages SSE 流式解析与降级回退。"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator

import pytest
from agentconf import AgentsConfig
from aiohttp import ClientSession, web

from ghrah_subject.agent_runtime.endpoint_options import CHAT, MESSAGES, RESPONSES
from ghrah_subject.agent_runtime.models import EndpointModel
from ghrah_subject.agent_runtime.settings import AgentSettings, resolve_endpoint
from ghrah_subject.agent_runtime.stream_parser import parse_sse_reply


async def _chunks(parts: list[bytes]) -> AsyncIterator[bytes]:
    for part in parts:
        yield part


def _sse(payload: dict, *, event: str | None = None) -> bytes:
    prefix = f"event: {event}\n" if event else ""
    return f"{prefix}data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode()


@pytest.mark.asyncio
async def test_parse_chat_sse_text_reasoning_and_usage() -> None:
    events = [
        _sse({"choices": [{"delta": {"reasoning_content": "先想"}}]}),
        _sse({"choices": [{"delta": {"content": "你好"}}]}),
        _sse({"choices": [{"delta": {"content": "，世界"}, "finish_reason": "stop"}]}),
        _sse({"choices": [], "usage": {"prompt_tokens": 120, "completion_tokens": 34}}),
        b"data: [DONE]\n\n",
    ]
    # 刻意把 UTF-8 多字节字符切在中间验证流缓冲
    joined = b"".join(events)
    split = [joined[i : i + 7] for i in range(0, len(joined), 7)]
    previews: list[tuple[str, str, tuple[str, ...]]] = []

    async def on_preview(text: str, reasoning: str, tools: tuple[str, ...]) -> None:
        previews.append((text, reasoning, tools))

    reply = await parse_sse_reply(CHAT, _chunks(split), tools_enabled=True, on_preview=on_preview)
    assert reply.error is None
    assert reply.text == "你好，世界"
    assert reply.usage is not None
    assert (reply.usage.input_tokens, reply.usage.output_tokens) == (120, 34)
    assert any(r == "先想" for _, r, _ in previews)
    assert previews[-1][0] == "你好，世界"


@pytest.mark.asyncio
async def test_parse_chat_sse_chunked_tool_calls() -> None:
    tc1 = {
        "index": 0,
        "id": "call_1",
        "type": "function",
        "function": {"name": "read_", "arguments": '{"file_'},
    }
    tc2 = {
        "index": 0,
        "function": {"name": "file", "arguments": 'path":"a.txt"}'},
    }
    events = [
        _sse({"choices": [{"delta": {"content": "我来读取"}}]}),
        _sse({"choices": [{"delta": {"tool_calls": [tc1]}}]}),
        _sse({"choices": [{"delta": {"tool_calls": [tc2]}, "finish_reason": "tool_calls"}]}),
        b"data: [DONE]\n\n",
    ]
    seen_tools: list[tuple[str, ...]] = []

    async def on_preview(_text: str, _reasoning: str, tools: tuple[str, ...]) -> None:
        seen_tools.append(tools)

    reply = await parse_sse_reply(CHAT, _chunks(events), tools_enabled=True, on_preview=on_preview)
    assert reply.error is None
    assert len(reply.tool_calls) == 1
    assert reply.tool_calls[0].name == "read_file"
    assert reply.tool_calls[0].arguments == {"file_path": "a.txt"}
    assert reply.tool_calls[0].visible_text == "我来读取"
    assert any("read_file" in names for names in seen_tools)


@pytest.mark.asyncio
async def test_parse_responses_and_anthropic_sse() -> None:
    responses_events = [
        _sse(
            {"type": "response.reasoning_summary_text.delta", "delta": "推理"},
            event="response.reasoning_summary_text.delta",
        ),
        _sse(
            {"type": "response.output_text.delta", "delta": "结论"},
            event="response.output_text.delta",
        ),
        _sse(
            {
                "type": "response.completed",
                "response": {
                    "status": "completed",
                    "output": [
                        {
                            "type": "message",
                            "content": [{"type": "output_text", "text": "结论"}],
                        }
                    ],
                    "usage": {"input_tokens": 50, "output_tokens": 12},
                },
            },
            event="response.completed",
        ),
    ]
    r_previews: list[tuple[str, str]] = []

    async def on_r(t: str, r: str, _tools: tuple[str, ...]) -> None:
        r_previews.append((t, r))

    r_reply = await parse_sse_reply(
        RESPONSES, _chunks(responses_events), tools_enabled=False, on_preview=on_r
    )
    assert r_reply.error is None
    assert r_reply.text == "结论"
    assert r_reply.usage is not None and r_reply.usage.input_tokens == 50
    assert any(r == "推理" for _, r in r_previews)

    anthropic_events = [
        _sse(
            {
                "type": "message_start",
                "message": {"usage": {"input_tokens": 80, "cache_read_input_tokens": 20}},
            },
            event="message_start",
        ),
        _sse(
            {
                "type": "content_block_delta",
                "delta": {"type": "thinking_delta", "thinking": "思考"},
            },
            event="content_block_delta",
        ),
        _sse(
            {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "回复"}},
            event="content_block_delta",
        ),
        _sse(
            {
                "type": "message_delta",
                "delta": {"stop_reason": "end_turn"},
                "usage": {"output_tokens": 15},
            },
            event="message_delta",
        ),
    ]
    a_reply = await parse_sse_reply(MESSAGES, _chunks(anthropic_events), tools_enabled=False)
    assert a_reply.error is None
    assert a_reply.text == "回复"
    assert a_reply.usage is not None
    assert (a_reply.usage.input_tokens, a_reply.usage.output_tokens) == (100, 15)


@pytest.mark.asyncio
async def test_endpoint_model_retries_without_stream_options_on_400_and_streams(tmp_path) -> None:
    seen_bodies: list[dict] = []

    async def handler(request: web.Request) -> web.StreamResponse:
        body = await request.json()
        seen_bodies.append(body)
        if "stream_options" in body:
            return web.json_response({"error": "unsupported stream_options"}, status=400)
        resp = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
        await resp.prepare(request)
        await resp.write(_sse({"choices": [{"delta": {"content": "A"}}]}))
        await resp.write(_sse({"choices": [{"delta": {"content": "B"}, "finish_reason": "stop"}]}))
        await resp.write(b"data: [DONE]\n\n")
        await resp.write_eof()
        return resp

    app = web.Application()
    app.router.add_post("/v1/chat/completions", handler)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        port = runner.addresses[0][1]
        db = tmp_path / "agentconf.db"
        with AgentsConfig(db) as config:
            config.create_provider("local", "openai", f"http://127.0.0.1:{port}/v1")
            config.create_model_endpoint("local", "demo", "demo-v1", CHAT)
        endpoint = resolve_endpoint(AgentSettings("", "", "demo", db))
        got: list[str] = []

        async def on_preview(text: str, _reasoning: str, _tools: tuple[str, ...]) -> None:
            got.append(text)

        from ghrah.legacy.chat.actor import Message

        async with ClientSession() as session:
            model = EndpointModel(session, endpoint, managed=True)
            reply = await model.generate_measured((Message("user", "hi"),), on_preview=on_preview)
        assert reply.error is None
        assert reply.text == "AB"
        assert len(seen_bodies) == 2
        assert "stream_options" in seen_bodies[0]
        assert seen_bodies[1].get("stream") is True and "stream_options" not in seen_bodies[1]
        assert got[-1] == "AB"
    finally:
        await runner.cleanup()
