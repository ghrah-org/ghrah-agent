"""Subject 执行 Core 已核准的单次模型步骤。"""

import logging
from dataclasses import asdict

from ghrah.legacy.agents.service.model_tool_wire import (
    call_wire,
    read_inputs,
    read_tools,
)
from ghrah.legacy.chat.actor import MAX_REPLY_BYTES, Message, ModelError, TextModel
from ghrah.legacy.errors import CoreError
from ghrah.legacy.validation import encoded_size
from ghrah.project_runtime.model_contract import MAX_INPUT_BYTES
from ghrah_kernel.payloads import encode_payload
from ghrah_kernel.provider import ProviderFault, ProviderResult

from .model_assets import ReadBlock
from .model_stream import current_draft
from .models import EndpointModel

LOGGER = logging.getLogger(__name__)


async def generate_step(
    model: TextModel,
    endpoint: str | None,
    arguments: dict,
    read_asset: ReadBlock,
    *,
    mapped: bool = False,
) -> ProviderResult:
    """在已验证的领取范围内执行单次模型调用。"""
    try:
        inputs = read_inputs(arguments["messages"])
        tools = read_tools(arguments.get("tools", []))
    except (CoreError, ModelError) as exc:
        raise ProviderFault("INVALID_ARGUMENT", "模型步骤输入格式无效", effect="NO_EFFECT") from exc
    messages = tuple(item for item in inputs if isinstance(item, Message))
    structured = bool(tools) or len(messages) != len(inputs)
    if structured and arguments["purpose"] != "dialogue":
        raise ProviderFault("INVALID_ARGUMENT", "当前模型步骤不允许工具", effect="NO_EFFECT")
    calls = ()
    usage = None
    model_name = model.model if isinstance(model, EndpointModel) else None
    diagnostic = None
    try:
        token = arguments.get("attachment_token")
        if structured:
            if not isinstance(model, EndpointModel):
                raise ModelError("MODEL_TOOLS_UNSUPPORTED")
            received = await model.generate_tool_step(inputs, tools, token, read_asset)
            result, usage, error, calls = (
                received.text,
                received.usage,
                received.error,
                received.tool_calls,
            )
            diagnostic = received.diagnostic
        elif isinstance(model, EndpointModel):
            received = await model.generate_measured(messages, token, read_asset)
            result, usage, error = received.text, received.usage, received.error
            diagnostic = received.diagnostic
        elif any(message.blocks for message in messages):
            generate_with_assets = getattr(model, "generate_with_assets", None)
            if generate_with_assets is None or not isinstance(token, str):
                raise ModelError("MODEL_ATTACHMENT_UNSUPPORTED")
            result, error = await generate_with_assets(tuple(messages), token, read_asset), None
        else:
            result, error = await model.generate(tuple(messages)), None
    except ModelError as exc:
        LOGGER.warning(
            "模型步骤请求失败 call_id=%s error=%s stage=request",
            arguments.get("call_id"),
            exc.code,
        )
        raise ProviderFault(exc.code, "模型执行失败", effect="NO_EFFECT") from exc
    if error is None and not calls:
        error = _reply_error(result, mapped=mapped)
    reply = {
        "text": result if error is None else None,
        "error": error,
        "endpoint": endpoint or None,
        "model": model_name,
        "usage": asdict(usage) if usage is not None else None,
    }
    if calls:
        reply["tool_calls"] = [call_wire(call) for call in calls]
        if not mapped and (
            len(encode_payload(reply)) > MAX_INPUT_BYTES
            or any(encoded_size(call.visible_text) > MAX_REPLY_BYTES for call in calls)
        ):
            del reply["tool_calls"]
            reply["error"] = "REPLY_TOO_LARGE"
    draft = current_draft.get()
    if reply["error"] is None and draft is not None and draft.thinking_summary is not None:
        thoughts = draft.thoughts(preview=False)
        if mapped:
            reply.update(thoughts)
        else:
            _fit_thoughts(reply, thoughts)
    if reply["error"] is not None:
        reply["diagnostic"] = diagnostic or "stage=model_port"
        LOGGER.warning(
            "模型响应无法用于执行 call_id=%s error=%s %s",
            arguments.get("call_id"),
            reply["error"],
            diagnostic or "stage=model_port",
        )
    return ProviderResult(reply, "NO_EFFECT")


def _fit_thoughts(reply: dict, thoughts: dict[str, str]) -> None:
    """旧内核没有结果窗口时优先送达回复和工具调用，为思考字段均分余量。"""
    if len(encode_payload({**reply, **thoughts})) <= MAX_INPUT_BYTES:
        reply.update(thoughts)
        return
    for count, (key, value) in enumerate(thoughts.items()):
        free = MAX_INPUT_BYTES - len(encode_payload({**reply, key: ""}))
        if free < 3:
            continue
        budget = free // (len(thoughts) - count)
        if len(encode_payload(value)) - 2 > budget:
            # 以实际 JSON 转义后的长度为准。
            low, high = 0, min(len(value), budget)
            while low < high:
                mid = (low + high + 1) // 2
                if len(encode_payload(value[:mid] + "…")) - 2 <= budget:
                    low = mid
                else:
                    high = mid - 1
            value = value[:low] + "…"
        reply[key] = value


def _reply_error(result: object, *, mapped: bool) -> str | None:
    if not isinstance(result, str):
        return "INVALID_MODEL_OUTPUT"
    try:
        size = encoded_size(result)
    except UnicodeError:
        return "INVALID_REPLY"
    return "REPLY_TOO_LARGE" if not mapped and size > MAX_REPLY_BYTES else None
