"""Subject 执行 Core 已核准的单次模型步骤。"""

import logging
from dataclasses import asdict

from ghrah.legacy.agents.entity.model_usage import TokenUsage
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

from .desktop_tools import INVALID, client_reply, desktop_tools, model_tools, sanitize_desktop_history
from .model_assets import ReadBlock
from .model_receipts import EndpointReply
from .model_stream import current_draft
from .models import EndpointModel

LOGGER = logging.getLogger(__name__)


def _merge_usage(first: TokenUsage | None, second: TokenUsage | None) -> TokenUsage | None:
    if first is None:
        return second
    if second is None:
        return first
    return TokenUsage(
        input_tokens=first.input_tokens + second.input_tokens,
        output_tokens=first.output_tokens + second.output_tokens,
        cache_read_tokens=(
            None
            if first.cache_read_tokens is None and second.cache_read_tokens is None
            else (first.cache_read_tokens or 0) + (second.cache_read_tokens or 0)
        ),
        cache_write_tokens=(
            None
            if first.cache_write_tokens is None and second.cache_write_tokens is None
            else (first.cache_write_tokens or 0) + (second.cache_write_tokens or 0)
        ),
    )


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
        inputs = sanitize_desktop_history(read_inputs(arguments["messages"]))
        tools = read_tools(arguments.get("tools", []))
    except (CoreError, ModelError) as exc:
        raise ProviderFault("INVALID_ARGUMENT", "模型步骤输入格式无效", effect="NO_EFFECT") from exc
    messages = tuple(item for item in inputs if isinstance(item, Message))
    registry = {}
    core_names = frozenset(t["name"] for t in tools)
    if (
        arguments["purpose"] == "dialogue"
        and isinstance(model, EndpointModel)
        and model.supports_tool_calls
    ):
        registry = desktop_tools(inputs, tools)
        if registry:
            tools = (*tools, *model_tools(registry))
            limits = model.token_limits
            if (
                limits
                and limits.measure({**arguments, "tools": list(tools)}, None).fits_model_context
                is False
            ):
                raise ProviderFault(
                    "MODEL_CONTEXT_BUDGET_EXCEEDED",
                    "桌面工具及消息超过模型窗口",
                    effect="NO_EFFECT",
                )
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
            if registry:
                received = client_reply(received, registry, core_names)
                if received.text == INVALID and received.error is None:
                    hint = received.diagnostic or "请按 caps 传合法参数"
                    retry_inputs = (
                        *inputs,
                        Message("assistant", "刚才的桌面动作参数未通过校验。"),
                        Message(
                            "user",
                            f"上一次桌面工具调用参数无效（{hint}）。请严格按上下文 caps 只调用一次 desktop_batch；"
                            '打开/聚焦/关闭/排布应用一律使用 target="desktop"，不要传 null 或未声明参数。',
                        ),
                    )
                    second = await model.generate_tool_step(retry_inputs, tools, token, read_asset)
                    second = client_reply(second, registry, core_names)
                    received = EndpointReply(
                        second.text,
                        _merge_usage(received.usage, second.usage),
                        error=second.error,
                        tool_calls=second.tool_calls,
                        diagnostic=second.diagnostic,
                    )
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
        reply["thinking_summary"] = draft.thinking_summary
        if not mapped and len(encode_payload(reply)) > MAX_INPUT_BYTES:
            del reply["thinking_summary"]
    if reply["error"] is not None:
        reply["diagnostic"] = diagnostic or "stage=model_port"
        LOGGER.warning(
            "模型响应无法用于执行 call_id=%s error=%s %s",
            arguments.get("call_id"),
            reply["error"],
            diagnostic or "stage=model_port",
        )
    return ProviderResult(reply, "NO_EFFECT")


def _reply_error(result: object, *, mapped: bool) -> str | None:
    if not isinstance(result, str):
        return "INVALID_MODEL_OUTPUT"
    try:
        size = encoded_size(result)
    except UnicodeError:
        return "INVALID_REPLY"
    return "REPLY_TOO_LARGE" if not mapped and size > MAX_REPLY_BYTES else None
