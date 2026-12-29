"""解析 OpenAI Chat、OpenAI Responses 与 Anthropic Messages 的 SSE 流并节流产出预览。"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from time import monotonic
from typing import Any

from ghrah.legacy.agents.service.model_tool_wire import read_chat_calls, read_responses_calls
from ghrah.legacy.chat.actor import ModelError

from .endpoint_options import CHAT, MESSAGES, RESPONSES
from .model_receipts import EndpointReply, read_usage

PreviewCallback = Callable[[str, str, tuple[str, ...]], Awaitable[None]]

PREVIEW_INTERVAL_S = 0.08
PREVIEW_MIN_CHARS = 48


@dataclass(slots=True)
class _ToolSlot:
    index: int
    call_id: str = ""
    tool_type: str = "function"
    name: str = ""
    arguments: str = ""


@dataclass(slots=True)
class _PreviewThrottle:
    on_preview: PreviewCallback | None
    last_sent_at: float = 0.0
    last_text_len: int = 0
    last_reasoning_len: int = 0
    last_tools: tuple[str, ...] = ()

    async def maybe_emit(
        self, text: str, reasoning: str, tool_names: tuple[str, ...], *, force: bool = False
    ) -> None:
        if self.on_preview is None:
            return
        if not text and not reasoning and not tool_names:
            return
        now = monotonic()
        first_visible = (
            (bool(text) and self.last_text_len == 0)
            or (bool(reasoning) and self.last_reasoning_len == 0)
            or (tool_names != self.last_tools)
        )
        delta_chars = (len(text) - self.last_text_len) + (len(reasoning) - self.last_reasoning_len)
        if not force and not first_visible:
            if delta_chars <= 0:
                return
            if delta_chars < PREVIEW_MIN_CHARS and (now - self.last_sent_at) < PREVIEW_INTERVAL_S:
                return
        self.last_sent_at = now
        self.last_text_len = len(text)
        self.last_reasoning_len = len(reasoning)
        self.last_tools = tool_names
        await self.on_preview(text, reasoning, tool_names)


async def iter_sse_events(chunks: AsyncIterator[bytes]) -> AsyncIterator[tuple[str | None, str]]:
    """按标准 SSE 帧边界逐事件解码 UTF-8 字节流。"""
    buffer = bytearray()
    event_name: str | None = None
    data_lines: list[str] = []

    def consume_line(raw_line: bytes) -> tuple[str | None, str] | None:
        nonlocal event_name, data_lines
        line = raw_line.rstrip(b"\r\n").decode("utf-8", errors="replace")
        if line == "":
            if not data_lines:
                event_name = None
                return None
            ev = (event_name, "\n".join(data_lines))
            event_name = None
            data_lines = []
            return ev
        if line.startswith(":"):
            return None
        field_name, sep, value = line.partition(":")
        if sep and value.startswith(" "):
            value = value[1:]
        if field_name == "event":
            event_name = value
        elif field_name == "data":
            data_lines.append(value)
        return None

    async for chunk in chunks:
        if not chunk:
            continue
        buffer.extend(chunk)
        while True:
            idx = buffer.find(b"\n")
            if idx == -1:
                break
            raw_line = bytes(buffer[: idx + 1])
            del buffer[: idx + 1]
            ev = consume_line(raw_line)
            if ev is not None:
                yield ev

    if buffer:
        ev = consume_line(bytes(buffer))
        if ev is not None:
            yield ev
    if data_lines:
        yield (event_name, "\n".join(data_lines))


@dataclass(slots=True)
class _ChatAccumulator:
    text_parts: list[str] = field(default_factory=list)
    refusal_parts: list[str] = field(default_factory=list)
    reasoning_parts: list[str] = field(default_factory=list)
    tools: dict[int, _ToolSlot] = field(default_factory=dict)
    finish_reason: str | None = None
    usage_raw: dict[str, Any] | None = None
    seen_event: bool = False

    def tool_names(self) -> tuple[str, ...]:
        seen: list[str] = []
        for idx in sorted(self.tools):
            name = self.tools[idx].name.strip()
            if name and name not in seen:
                seen.append(name)
        return tuple(seen)

    def feed(self, payload: dict[str, Any]) -> None:
        self.seen_event = True
        if isinstance(payload.get("usage"), dict):
            self.usage_raw = payload["usage"]
        choices = payload.get("choices")
        if not isinstance(choices, list) or not choices:
            return
        choice = choices[0]
        if not isinstance(choice, dict):
            return
        if isinstance(choice.get("finish_reason"), str) and choice["finish_reason"]:
            self.finish_reason = choice["finish_reason"]
        delta = choice.get("delta")
        if not isinstance(delta, dict):
            return
        content = delta.get("content")
        if isinstance(content, str) and content:
            self.text_parts.append(content)
        refusal = delta.get("refusal")
        if isinstance(refusal, str) and refusal:
            self.refusal_parts.append(refusal)
        reasoning = delta.get("reasoning_content")
        if not isinstance(reasoning, str):
            reasoning = delta.get("reasoning")
        if isinstance(reasoning, str) and reasoning:
            self.reasoning_parts.append(reasoning)
        raw_calls = delta.get("tool_calls")
        if isinstance(raw_calls, list):
            for pos, item in enumerate(raw_calls):
                if not isinstance(item, dict):
                    continue
                index = item.get("index")
                slot_idx = index if type(index) is int and index >= 0 else pos
                slot = self.tools.get(slot_idx)
                if slot is None:
                    slot = _ToolSlot(index=slot_idx)
                    self.tools[slot_idx] = slot
                if isinstance(item.get("id"), str) and item["id"]:
                    slot.call_id = item["id"]
                if isinstance(item.get("type"), str) and item["type"]:
                    slot.tool_type = item["type"]
                func = item.get("function")
                if isinstance(func, dict):
                    if isinstance(func.get("name"), str) and func["name"]:
                        slot.name += func["name"]
                    if isinstance(func.get("arguments"), str) and func["arguments"]:
                        slot.arguments += func["arguments"]

    def build_reply(self, *, tools_enabled: bool) -> EndpointReply:
        usage = read_usage(CHAT, self.usage_raw) if self.usage_raw is not None else None
        if not self.seen_event:
            return EndpointReply(None, usage, "MODEL_UNAVAILABLE", diagnostic="stage=stream empty")
        if self.finish_reason == "length":
            return EndpointReply(
                None, usage, "MODEL_INCOMPLETE", diagnostic="stage=stream finish=length"
            )
        text = "".join(self.text_parts)
        refusal = "".join(self.refusal_parts)
        if self.tools:
            if not tools_enabled:
                return EndpointReply(
                    None, usage, "MODEL_TOOLS_UNSUPPORTED", diagnostic="stage=stream tool_calls"
                )
            message = {
                "content": text or None,
                "tool_calls": [
                    {
                        "id": slot.call_id,
                        "type": slot.tool_type or "function",
                        "function": {"name": slot.name, "arguments": slot.arguments},
                    }
                    for _, slot in sorted(self.tools.items())
                ],
            }
            try:
                calls = read_chat_calls(message)
            except ModelError as exc:
                return EndpointReply(None, usage, exc.code, diagnostic="stage=stream_tool_calls")
            return EndpointReply(None, usage, tool_calls=calls)
        return EndpointReply(text or refusal, usage)


async def parse_sse_reply(
    api_format: str,
    chunks: AsyncIterator[bytes],
    *,
    tools_enabled: bool,
    on_preview: PreviewCallback | None = None,
) -> EndpointReply:
    """消费 SSE 字节流，实时回调预览并返回与非流式一致的 EndpointReply。"""
    throttle = _PreviewThrottle(on_preview)

    if api_format == CHAT:
        acc = _ChatAccumulator()
        async for _, data in iter_sse_events(chunks):
            trimmed = data.strip()
            if not trimmed or trimmed == "[DONE]":
                continue
            try:
                payload = json.loads(trimmed)
            except ValueError:
                continue
            if not isinstance(payload, dict):
                continue
            if isinstance(payload.get("error"), dict):
                return EndpointReply(
                    None, None, "MODEL_REQUEST_FAILED", diagnostic="stage=stream_error"
                )
            acc.feed(payload)
            await throttle.maybe_emit(
                "".join(acc.text_parts),
                "".join(acc.reasoning_parts),
                acc.tool_names(),
            )
        await throttle.maybe_emit(
            "".join(acc.text_parts),
            "".join(acc.reasoning_parts),
            acc.tool_names(),
            force=True,
        )
        return acc.build_reply(tools_enabled=tools_enabled)

    if api_format == RESPONSES:
        text_parts: list[str] = []
        reasoning_parts: list[str] = []
        tool_names: list[str] = []
        final_response: dict[str, Any] | None = None
        async for event_name, data in iter_sse_events(chunks):
            trimmed = data.strip()
            if not trimmed or trimmed == "[DONE]":
                continue
            try:
                payload = json.loads(trimmed)
            except ValueError:
                continue
            if not isinstance(payload, dict):
                continue
            kind = payload.get("type") or event_name
            if kind == "response.output_text.delta" and isinstance(payload.get("delta"), str):
                text_parts.append(payload["delta"])
                await throttle.maybe_emit(
                    "".join(text_parts), "".join(reasoning_parts), tuple(tool_names)
                )
            elif kind in (
                "response.reasoning_summary_text.delta",
                "response.reasoning_text.delta",
            ) and isinstance(payload.get("delta"), str):
                reasoning_parts.append(payload["delta"])
                await throttle.maybe_emit(
                    "".join(text_parts), "".join(reasoning_parts), tuple(tool_names)
                )
            elif kind == "response.output_item.added" and isinstance(payload.get("item"), dict):
                item = payload["item"]
                if item.get("type") == "function_call" and isinstance(item.get("name"), str):
                    name = item["name"].strip()
                    if name and name not in tool_names:
                        tool_names.append(name)
                        await throttle.maybe_emit(
                            "".join(text_parts), "".join(reasoning_parts), tuple(tool_names)
                        )
            elif kind in ("response.completed", "response.incomplete") and isinstance(
                payload.get("response"), dict
            ):
                final_response = payload["response"]
            elif kind == "response.failed":
                return EndpointReply(
                    None, None, "MODEL_REQUEST_FAILED", diagnostic="stage=stream_failed"
                )
        await throttle.maybe_emit(
            "".join(text_parts), "".join(reasoning_parts), tuple(tool_names), force=True
        )
        if final_response is None:
            if text_parts:
                return EndpointReply("".join(text_parts), None)
            return EndpointReply(
                None, None, "MODEL_INCOMPLETE", diagnostic="stage=responses_stream_eof"
            )
        usage = read_usage(RESPONSES, final_response.get("usage"))
        if final_response.get("status", "completed") != "completed":
            return EndpointReply(
                None,
                usage,
                "MODEL_INCOMPLETE",
                diagnostic=f"stage=responses_stream status={final_response.get('status')}",
            )
        output = final_response.get("output")
        items = output if isinstance(output, list) else []
        calls = [
            item for item in items if isinstance(item, dict) and item.get("type") == "function_call"
        ]
        if calls:
            if not tools_enabled:
                return EndpointReply(
                    None, usage, "MODEL_TOOLS_UNSUPPORTED", diagnostic="stage=responses_tools"
                )
            try:
                return EndpointReply(None, usage, tool_calls=read_responses_calls(final_response))
            except ModelError as exc:
                return EndpointReply(None, usage, exc.code, diagnostic="stage=responses_tool_calls")
        text = "\n".join(
            "\n".join(
                part["text"]
                for part in item.get("content", [])
                if isinstance(part, dict)
                and part.get("type") == "output_text"
                and isinstance(part.get("text"), str)
            )
            for item in items
            if isinstance(item, dict) and item.get("type") == "message"
        )
        return EndpointReply(text or "".join(text_parts), usage)

    if api_format == MESSAGES:
        text_parts = []
        reasoning_parts = []
        stop_reason: str | None = None
        usage_merged: dict[str, Any] = {}
        seen_msg = False
        async for event_name, data in iter_sse_events(chunks):
            trimmed = data.strip()
            if not trimmed or trimmed == "[DONE]":
                continue
            try:
                payload = json.loads(trimmed)
            except ValueError:
                continue
            if not isinstance(payload, dict):
                continue
            kind = payload.get("type") or event_name
            if kind == "message_start" and isinstance(payload.get("message"), dict):
                seen_msg = True
                if isinstance(payload["message"].get("usage"), dict):
                    usage_merged.update(payload["message"]["usage"])
            elif kind == "content_block_delta" and isinstance(payload.get("delta"), dict):
                seen_msg = True
                delta = payload["delta"]
                dtype = delta.get("type")
                if dtype == "text_delta" and isinstance(delta.get("text"), str):
                    text_parts.append(delta["text"])
                    await throttle.maybe_emit("".join(text_parts), "".join(reasoning_parts), ())
                elif dtype == "thinking_delta" and isinstance(delta.get("thinking"), str):
                    reasoning_parts.append(delta["thinking"])
                    await throttle.maybe_emit("".join(text_parts), "".join(reasoning_parts), ())
            elif kind == "message_delta":
                seen_msg = True
                if isinstance(payload.get("delta"), dict) and isinstance(
                    payload["delta"].get("stop_reason"), str
                ):
                    stop_reason = payload["delta"]["stop_reason"]
                if isinstance(payload.get("usage"), dict):
                    usage_merged.update(payload["usage"])
            elif kind == "error":
                return EndpointReply(
                    None, None, "MODEL_REQUEST_FAILED", diagnostic="stage=anthropic_stream_error"
                )
        await throttle.maybe_emit("".join(text_parts), "".join(reasoning_parts), (), force=True)
        usage = read_usage(MESSAGES, usage_merged) if usage_merged else None
        if not seen_msg:
            return EndpointReply(
                None, usage, "MODEL_UNAVAILABLE", diagnostic="stage=anthropic_stream_empty"
            )
        if stop_reason == "max_tokens":
            return EndpointReply(None, usage, "MODEL_INCOMPLETE", diagnostic="finish=max_tokens")
        return EndpointReply("".join(text_parts), usage)

    return EndpointReply(
        None, None, "MODEL_UNAVAILABLE", diagnostic="stage=unsupported_stream_format"
    )
