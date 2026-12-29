# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""Responses 流只预览公开正文。完整输出、函数调用和计量以完成事件为准。"""

import json

from aiohttp import StreamReader
from ghrah.legacy.chat.actor import ModelError

from .model_stream import Draft, sse_events


def _require(condition: bool) -> None:
    if not condition:
        raise ModelError("INVALID_MODEL_OUTPUT")


def _event(name: bytes, data: bytes) -> dict:
    if data.strip() == b"[DONE]":
        raise ModelError("MODEL_INCOMPLETE")
    try:
        event = json.loads(data.decode())
    except (ValueError, RecursionError) as exc:
        raise ModelError("INVALID_MODEL_OUTPUT") from exc
    _require(isinstance(event, dict) and isinstance(event.get("type"), str))
    _require(name in (b"", b"message", event["type"].encode()))
    return event


def _completed(response: dict) -> dict:
    _require(response.get("status") == "completed" and response.get("error") is None)
    output = response.get("output")
    _require(isinstance(output, list))
    for item in output:
        _require(isinstance(item, dict) and isinstance(item.get("type"), str))
        if item["type"] in ("message", "function_call"):
            _require(item.get("status", "completed") == "completed")
        if item["type"] == "message":
            _require(
                item.get("role", "assistant") == "assistant"
                and isinstance(item.get("content"), list)
            )
    return response


async def read_responses_stream(content: StreamReader, draft: Draft) -> dict:
    """按事件类型处理正文增量。单项结束、参数完成或连接关闭都不能触发工具。"""
    sequence = -1
    response_id = None
    previous = None
    async for name, data in sse_events(content):
        event = _event(name, data)
        kind = event["type"]
        if "sequence_number" in event:
            number = event["sequence_number"]
            _require(type(number) is int and number > sequence)
            sequence = number
        if kind in ("error", "response.error"):
            raise ModelError("MODEL_REQUEST_FAILED")
        if kind in (
            "response.created",
            "response.in_progress",
            "response.completed",
            "response.failed",
            "response.incomplete",
            "response.cancelled",
        ):
            response = event.get("response")
            _require(isinstance(response, dict))
            if (identity := response.get("id")) is not None:
                _require(isinstance(identity, str) and response_id in (None, identity))
                response_id = identity
            if kind == "response.completed":
                return _completed(response)
            if kind in ("response.failed", "response.incomplete", "response.cancelled"):
                # 只保留端点回报的计量，不带回错误原文或部分调用。
                return {"status": kind.removeprefix("response."), "usage": response.get("usage")}
        elif kind == "response.reasoning_summary_text.delta" and event.get("delta"):
            draft.thinking(event["delta"])
        elif kind == "response.reasoning_text.delta" and event.get("delta"):
            draft.thinking()
        elif kind in ("response.output_text.delta", "response.refusal.delta"):
            output = event.get("output_index", 0)
            part = event.get("content_index", 0)
            delta = event.get("delta")
            _require(type(output) is int and output >= 0 and type(part) is int and part >= 0)
            _require(isinstance(delta, str))
            if delta:
                key = (output, part)
                draft.append(("\n" if previous is not None and previous != key else "") + delta)
                previous = key
    raise ModelError("MODEL_INCOMPLETE")
