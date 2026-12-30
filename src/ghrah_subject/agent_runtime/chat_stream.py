# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""按 Chat Completions 的 SSE 边界组装单个候选，独立发布可撤回的可见正文。"""

import json

from aiohttp import StreamReader
from ghrah.legacy.chat.actor import ModelError

from .model_stream import Draft, sse_events


def _require(condition: bool) -> None:
    if not condition:
        raise ModelError("INVALID_MODEL_OUTPUT")


def _merge(calls: dict, delta: dict) -> None:
    _require(isinstance(delta, dict) and delta.get("type", "function") == "function")
    index = delta.get("index")
    _require(type(index) is int and 0 <= index < 128)
    call = calls.setdefault(index, {"type": "function", "function": {"name": [], "arguments": []}})
    if (identifier := delta.get("id")) is not None:
        _require(
            isinstance(identifier, str) and identifier and call.get("id", identifier) == identifier
        )
        call["id"] = identifier
    function = delta.get("function", {})
    _require(isinstance(function, dict))
    for key in ("name", "arguments"):
        part = function.get(key)
        if part is not None:
            _require(isinstance(part, str))
            call["function"][key].append(part)


async def read_chat_stream(content: StreamReader, draft: Draft) -> dict:
    """仅在完整结束后交付模型回执和函数调用，推理字段与函数参数不进入草稿。"""
    texts, calls = [], {}
    finish = usage = None
    async for _, data in sse_events(content):
        if data.strip() == b"[DONE]":
            if finish == "length":
                return {"choices": [{"finish_reason": finish}], "usage": usage}
            if finish not in ("stop", "tool_calls"):
                raise ModelError("MODEL_INCOMPLETE")
            _require(bool(calls) == (finish == "tool_calls"))
            _require(set(calls) == set(range(len(calls))))
            message = {"role": "assistant", "content": "".join(texts)}
            if calls:
                for call in calls.values():
                    call["function"] = {k: "".join(v) for k, v in call["function"].items()}
                    _require(bool(call.get("id") and call["function"]["name"]))
                message["tool_calls"] = [calls[i] for i in range(len(calls))]
            return {
                "choices": [{"message": message, "finish_reason": finish}],
                "usage": usage,
            }
        try:
            event = json.loads(data.decode())
        except (ValueError, RecursionError) as exc:
            raise ModelError("INVALID_MODEL_OUTPUT") from exc
        _require(isinstance(event, dict) and "error" not in event)
        if event.get("usage") is not None:
            usage = event["usage"]
        choices = event.get("choices")
        _require(isinstance(choices, list))
        if not choices:
            continue
        _require(finish is None and len(choices) == 1 and isinstance(choices[0], dict))
        choice = choices[0]
        _require(type(choice.get("index", 0)) is int and choice.get("index", 0) == 0)
        delta = choice.get("delta", {})
        _require(
            isinstance(delta, dict)
            and delta.get("role", "assistant") in ("assistant", None)
            and "function_call" not in delta
        )
        if (
            delta.get("reasoning_content")
            or delta.get("reasoning")
            or delta.get("reasoning_summary")
        ):
            draft.thinking(delta.get("reasoning_summary"))
        text = delta.get("content")
        if text is not None:
            _require(isinstance(text, str))
            if text:
                texts.append(text)
                draft.append(text)
        fragments = delta.get("tool_calls")
        if fragments is not None:
            _require(isinstance(fragments, list))
            for part in fragments:
                _merge(calls, part)
        finish = choice.get("finish_reason")
    raise ModelError("MODEL_INCOMPLETE")
