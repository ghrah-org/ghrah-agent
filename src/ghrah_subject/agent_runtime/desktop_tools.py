# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""将 Observer 的客户端桌面动作声明为本轮模型工具，执行权留在原桌面。"""

import json
import re
from dataclasses import replace

from ghrah.legacy.agents.entity.model_tool_wire import ToolDefinition
from ghrah.legacy.agents.entity.turn_state import ModelInput
from ghrah.legacy.chat.actor import Message
from jsonschema import Draft202012Validator

from .model_receipts import EndpointReply

HEADER = "[[OBSERVER_PLAN_V1]]"
INVALID = "[[OBSERVER_INVALID_PLAN]]"
BEGIN = "[[OBSERVER_DESKTOP_CONTEXT]]\n"
END = "\n[[/OBSERVER_DESKTOP_CONTEXT]]"
CONTENT_REF_WRITES = {
    ("editor", "write_document"),
    ("editor", "append_text"),
    ("editor", "replace_selection"),
    ("widgets", "write_note"),
    ("widgets", "append_note"),
}
REQUIRED = {
    ("desktop", "open_app"): ["app"],
    ("desktop", "new_window"): ["app"],
    ("desktop", "maximize_window"): ["app"],
    ("desktop", "arrange_windows"): ["layout"],
    ("desktop", "transfer_text"): ["from_app", "to_app"],
    ("preferences", "set_wallpaper"): ["wallpaper"],
    ("widgets", "focus_timer"): ["action"],
}
TYPES: dict[str, dict] = {
    "apps": {"type": "array", "items": {"type": "string"}},
    "maximized": {"type": "boolean"},
    "auto_hide": {"type": "boolean"},
    "show_shortcuts": {"type": "boolean"},
    "compact_dock": {"type": "boolean"},
    "calendar": {"type": "boolean"},
    "focus": {"type": "boolean"},
    "note": {"type": "boolean"},
    "text_scale": {"type": "number"},
    "fit": {"type": "string", "enum": ["cover", "contain"]},
    "action": {"type": "string", "enum": ["start", "pause", "reset", "toggle"]},
}
type Registry = dict[str, tuple[str, str, ToolDefinition]]
BATCH = "desktop_batch"
MAX_STEPS = 12


def _batch_tool() -> ToolDefinition:
    return {
        "name": BATCH,
        "description": (
            "按上下文 caps 顺序提交一批桌面动作。未启动的应用可自动打开。"
            "写入编辑器或便签长文本时，正文只放在 assistant 消息中，args 仅传 content_ref=reply。"
            "只在需要根据最后一步读取结果继续分析时设置 continue=true。"
        ),
        "parameters": {
            "type": "object",
            "additionalProperties": False,
            "required": ["steps"],
            "properties": {
                "continue": {"type": "boolean"},
                "summary": {"type": "string"},
                "steps": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": MAX_STEPS,
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["target", "action", "args"],
                        "properties": {
                            "target": {"type": "string"},
                            "action": {"type": "string"},
                            "args": {"type": "object"},
                            "reason": {"type": "string"},
                        },
                    },
                },
            },
        },
    }


def model_tools(registry: Registry) -> tuple[ToolDefinition, ...]:
    """批量模式只向模型发送一个工具，具体动作的参数约束保留在本地。"""
    if BATCH in registry:
        return (registry[BATCH][2],)
    return tuple(entry[2] for entry in registry.values())


def desktop_tools(inputs: tuple[ModelInput, ...], tools: tuple[ToolDefinition, ...]) -> Registry:
    """仅对明确请求客户端工具的最近一条用户消息生成工具，普通对话零注入。"""
    text = next(
        (m.text for m in reversed(inputs) if isinstance(m, Message) and m.role == "user"), ""
    )
    _, marker, tail = text.rpartition(BEGIN)
    if not marker or not tail.rstrip().endswith(END):
        return {}
    try:
        ctx = json.loads(tail.partition(END)[0])
    except ValueError, RecursionError:
        return {}
    if not isinstance(ctx, dict) or ctx.get("client_tools") not in ("v1", "v2"):
        return {}
    caps = ctx.get("caps")
    if not isinstance(caps, dict):
        return {}
    reserved = {tool["name"] for tool in tools}
    batch = ctx["client_tools"] == "v2"
    if batch and BATCH in reserved:
        return {}
    reserved.add(BATCH)
    registry: Registry = {}
    for target, specs in caps.items():
        if not re.fullmatch(r"[a-z][a-z0-9_-]*", target) or not isinstance(specs, list):
            continue
        for spec in specs:
            if not isinstance(spec, str) or not re.fullmatch(
                r"\w+(?:\(\w+(?:,\w+)*\))?", spec, re.ASCII
            ):
                continue
            action, _, fields = spec.partition("(")
            name = f"{target}_{action}"
            if len(name) > 64 or name in reserved or name in registry or len(registry) >= 48:
                continue
            field_names = [k for k in fields.rstrip(")").split(",") if k]
            props = {k: TYPES.get(k, {"type": "string", "minLength": 1}) for k in field_names}
            schema: dict = {"type": "object", "properties": props, "additionalProperties": False}
            desc = f"请求客户端执行 {target}.{action}，等待桌面审批和回执。"
            if (target, action) in CONTENT_REF_WRITES:
                props.pop("text", None)
                props["content_ref"] = {"type": "string", "enum": ["reply"]}
                schema["required"] = ["content_ref"]
                desc += "正文只放待写原文，不加引言，使用 content_ref=reply 引用。"
            else:
                req = REQUIRED.get((target, action))
                if req:
                    schema["required"] = req
                if target == "desktop" and action in {
                    "focus_window",
                    "minimize_window",
                    "close_window",
                    "new_tab",
                }:
                    schema["anyOf"] = [{"required": ["app"]}, {"required": ["window_id"]}]
                if target == "preferences" and action in {"set_layout", "set_widgets"}:
                    schema["minProperties"] = 1
            registry[name] = (
                target,
                action,
                {"name": name, "description": desc, "parameters": schema},
            )
    if batch and registry:
        registry[BATCH] = ("", "", _batch_tool())
    return registry


def client_reply(
    reply: EndpointReply, registry: Registry, core_names: frozenset[str] = frozenset()
) -> EndpointReply:
    """将已校验的客户端请求封装为单行计划头和原文，绝不在服务端执行。"""

    def invalid() -> EndpointReply:
        return EndpointReply(INVALID, reply.usage)

    if reply.error:
        if reply.error == "INVALID_MODEL_OUTPUT" and (reply.diagnostic or "").startswith(
            ("stage=tool_calls", "stage=stream_tool_calls", "stage=responses_tool_calls")
        ):
            return invalid()
        return reply
    batch = BATCH in registry
    if batch:
        actions = {entry[1] for entry in registry.values()} - core_names
        if any(call.name in actions for call in reply.tool_calls):
            return invalid()
    if not any(call.name in registry for call in reply.tool_calls):
        if reply.text and (
            reply.text.startswith(HEADER) or re.search(r"```desktop-actions?\b", reply.text, re.I)
        ):
            return invalid()
        return reply
    if len(reply.tool_calls) != 1:
        return invalid()
    call = reply.tool_calls[0]
    if batch:
        if call.name != BATCH or not Draft202012Validator(
            registry[BATCH][2]["parameters"]
        ).is_valid(call.arguments):
            return invalid()
        steps = call.arguments["steps"]
        follow = call.arguments.get("continue", False)
        summary = call.arguments.get("summary")
    else:
        target, action, _ = registry[call.name]
        steps = [{"target": target, "action": action, "args": call.arguments}]
        follow = action in {"read_document", "read_widgets"}
        summary = None
    draft = ""
    for step in steps:
        target, action, args = step["target"], step["action"], step["args"]
        entry = registry.get(f"{target}_{action}")
        if not entry or entry[:2] != (target, action):
            return invalid()
        if not Draft202012Validator(entry[2]["parameters"]).is_valid(args):
            return invalid()
        if (target, action) in CONTENT_REF_WRITES:
            if draft or not call.visible_text.strip():
                return invalid()
            draft = call.visible_text
    payload: dict = {"steps": steps, "continue": follow}
    if isinstance(summary, str) and summary.strip():
        payload["summary"] = summary.strip()
    header = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return replace(reply, text=HEADER + header + "\n" + draft, tool_calls=())
