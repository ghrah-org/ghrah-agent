# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""将 Observer 的自描述客户端桌面动作声明为本轮模型工具，执行权留在原桌面。"""

import json
import logging
import re
from dataclasses import dataclass, replace

from ghrah.legacy.agents.entity.model_tool_wire import ToolDefinition
from ghrah.legacy.agents.entity.turn_state import ModelInput
from ghrah.legacy.chat.actor import Message
from jsonschema import Draft202012Validator

from .model_receipts import EndpointReply

LOGGER = logging.getLogger(__name__)

HEADER = "[[OBSERVER_PLAN_V1]]"
INVALID = "[[OBSERVER_INVALID_PLAN]]"
BEGIN = "[[OBSERVER_DESKTOP_CONTEXT]]\n"
END = "\n[[/OBSERVER_DESKTOP_CONTEXT]]"
BATCH = "desktop_batch"
MAX_STEPS = 12
_PARAM_RE = re.compile(
    r"^(?P<name>[A-Za-z_][A-Za-z0-9_]*)(?::(?P<type>bool|num|str\[\]|[A-Za-z0-9_|-]+))?(?P<req>!)?$"
)
_FENCE_RE = re.compile(r"```desktop-actions?[ \t]*\r?\n([\s\S]*?)```", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class DesktopActionEntry:
    target: str
    action: str
    tool: ToolDefinition
    content_ref: bool = False


type Registry = dict[str, DesktopActionEntry]


def _batch_tool() -> ToolDefinition:
    return {
        "name": BATCH,
        "description": (
            "按上下文 caps 顺序提交一批桌面动作。打开/聚焦/关闭/排布应用一律使用 target='desktop'。"
            "标有 (content_ref!) 的写正文动作，正文只放在 assistant 回复文本中，args 仅传 content_ref='reply'。"
            "可选参数不需要时直接省略，不要传 null。仅末步读取后还需继续分析时设置 continue=true。"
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
                        "required": ["target", "action"],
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


def _param_schema(type_spec: str | None) -> dict:
    if type_spec is None:
        return {"type": "string", "minLength": 1}
    if type_spec == "bool":
        return {"type": "boolean"}
    if type_spec == "num":
        return {"type": "number"}
    if type_spec == "str[]":
        return {"type": "array", "items": {"type": "string"}}
    options = [opt for opt in type_spec.split("|") if opt]
    if options:
        return {"type": "string", "enum": options}
    return {"type": "string", "minLength": 1}


def model_tools(registry: Registry) -> tuple[ToolDefinition, ...]:
    """批量模式只向模型发送一个工具，具体动作的参数约束保留在本地。"""
    if BATCH in registry:
        return (registry[BATCH].tool,)
    return tuple(entry.tool for entry in registry.values())


def desktop_tools(inputs: tuple[ModelInput, ...], tools: tuple[ToolDefinition, ...]) -> Registry:
    """从最近一条用户消息的自描述 caps 动态生成校验 Schema，普通对话零注入。"""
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
            if not isinstance(spec, str):
                continue
            action, sep, raw_fields = spec.partition("(")
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", action):
                continue
            if sep and not raw_fields.endswith(")"):
                continue
            name = f"{target}_{action}"
            if len(name) > 64 or name in reserved or name in registry or len(registry) >= 64:
                continue
            props: dict[str, dict] = {}
            required: list[str] = []
            uses_content_ref = False
            tokens = [t.strip() for t in raw_fields[:-1].split(",") if t.strip()] if sep else []
            valid_spec = True
            for token in tokens:
                match = _PARAM_RE.match(token)
                if not match:
                    valid_spec = False
                    break
                p_name = match.group("name")
                p_type = match.group("type")
                p_req = bool(match.group("req"))
                if p_name == "content_ref":
                    uses_content_ref = True
                    props["content_ref"] = {"type": "string", "enum": ["reply"]}
                    required.append("content_ref")
                else:
                    props[p_name] = _param_schema(p_type)
                    if p_req:
                        required.append(p_name)
            if not valid_spec:
                continue
            schema: dict = {"type": "object", "properties": props, "additionalProperties": False}
            if required:
                schema["required"] = required
            desc = f"请求客户端执行 {target}.{action}，等待桌面审批和回执。"
            if uses_content_ref:
                desc += "正文放回复文本，args 仅传 content_ref=reply。"
            registry[name] = DesktopActionEntry(
                target=target,
                action=action,
                tool={"name": name, "description": desc, "parameters": schema},
                content_ref=uses_content_ref,
            )
    if batch and registry:
        registry[BATCH] = DesktopActionEntry("", "", _batch_tool(), False)
    return registry


def _clean_step_args(raw: object) -> dict | None:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        return None
    return {k: v for k, v in raw.items() if v is not None}


def _normalize_batch_args(raw: object) -> dict | None:
    if not isinstance(raw, dict):
        return None
    out: dict = {}
    if isinstance(raw.get("continue"), bool):
        out["continue"] = raw["continue"]
    elif raw.get("continue") is not None:
        return None
    if isinstance(raw.get("summary"), str) and raw["summary"].strip():
        out["summary"] = raw["summary"].strip()
    elif raw.get("summary") is not None and not isinstance(raw.get("summary"), str):
        return None
    raw_steps = raw.get("steps")
    if not isinstance(raw_steps, list):
        return None
    steps = []
    for item in raw_steps:
        if not isinstance(item, dict):
            return None
        cleaned_args = _clean_step_args(item.get("args"))
        if cleaned_args is None:
            return None
        step: dict = {
            "target": item.get("target"),
            "action": item.get("action"),
            "args": cleaned_args,
        }
        if isinstance(item.get("reason"), str) and item["reason"].strip():
            step["reason"] = item["reason"].strip()
        elif item.get("reason") is not None and not isinstance(item.get("reason"), str):
            return None
        steps.append(step)
    out["steps"] = steps
    return out


def _validate_steps(
    steps: list[dict],
    registry: Registry,
    visible_text: str,
) -> tuple[list[dict], str] | tuple[None, str]:
    validated: list[dict] = []
    draft = ""
    for index, step in enumerate(steps):
        target = step.get("target")
        action = step.get("action")
        args = step.get("args")
        if not isinstance(target, str) or not isinstance(action, str) or not isinstance(args, dict):
            return None, f"step[{index}] 缺少合法的 target/action/args"
        target_clean = target.strip().lower()
        action_clean = action.strip()
        entry = registry.get(f"{target_clean}_{action_clean}")
        # 容错：模型把「打开某应用」写成 target=preferences, action=open_app 时，安全归位到 desktop.open_app
        if (
            entry is None
            and action_clean == "open_app"
            and target_clean != "desktop"
            and "desktop_open_app" in registry
        ):
            entry = registry["desktop_open_app"]
            args = {**args, "app": args.get("app") or target_clean}
            target_clean = "desktop"
        if not entry or (entry.target, entry.action) != (target_clean, action_clean):
            return None, f"step[{index}] 未注册的桌面动作 {target_clean}.{action_clean}"
        validator = Draft202012Validator(entry.tool["parameters"])
        errors = list(validator.iter_errors(args))
        if errors:
            return None, f"step[{index}] {target_clean}.{action_clean} 参数无效: {errors[0].message}"
        if entry.content_ref:
            if draft or not visible_text.strip():
                return None, f"step[{index}] {target_clean}.{action_clean} 缺少回复正文或重复引用 content_ref"
            draft = visible_text
        clean_step: dict = {"target": target_clean, "action": action_clean, "args": args}
        if "reason" in step:
            clean_step["reason"] = step["reason"]
        validated.append(clean_step)
    return validated, draft


def sanitize_desktop_history(inputs: tuple[ModelInput, ...]) -> tuple[ModelInput, ...]:
    """发给模型前把历史 assistant 里的内部计划头转为自然摘要，避免后续轮次模仿输出原始协议头。"""
    cleaned: list[ModelInput] = []
    changed = False
    for item in inputs:
        if isinstance(item, Message) and item.role == "assistant" and isinstance(item.text, str):
            if item.text.startswith(HEADER):
                head, _, draft = item.text.partition("\n")
                summary = "桌面操作计划"
                try:
                    parsed = json.loads(head.removeprefix(HEADER))
                    if isinstance(parsed, dict):
                        raw_summary = parsed.get("summary")
                        if isinstance(raw_summary, str) and raw_summary.strip():
                            summary = raw_summary.strip()
                        elif isinstance(parsed.get("steps"), list):
                            summary = f"{len(parsed['steps'])} 步桌面操作计划"
                except ValueError:
                    pass
                note = f"（已提交桌面操作计划：{summary}）"
                if draft.strip():
                    note = f"{note}\n{draft.strip()}"
                cleaned.append(replace(item, text=note))
                changed = True
                continue
            if item.text.strip() == INVALID:
                cleaned.append(replace(item, text="（上一次桌面操作规划参数无效，未执行）"))
                changed = True
                continue
        cleaned.append(item)
    return tuple(cleaned) if changed else inputs


def _validate_text_plan(
    raw_json: str,
    draft_text: str,
    registry: Registry,
    reply: EndpointReply,
    source_label: str,
) -> tuple[EndpointReply | None, str]:
    try:
        raw_obj = json.loads(raw_json)
    except ValueError:
        return None, f"{source_label} JSON 语法无效"
    normalized = _normalize_batch_args(raw_obj)
    if not normalized or not Draft202012Validator(registry[BATCH].tool["parameters"]).is_valid(normalized):
        return None, f"{source_label}结构不符合 desktop_batch 契约"
    steps, draft_or_err = _validate_steps(normalized["steps"], registry, draft_text)
    if steps is None:
        return None, draft_or_err
    payload: dict = {"steps": steps, "continue": normalized.get("continue", False)}
    if "summary" in normalized:
        payload["summary"] = normalized["summary"]
    header = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return replace(reply, text=HEADER + header + "\n" + draft_or_err, tool_calls=()), ""


def client_reply(
    reply: EndpointReply, registry: Registry, core_names: frozenset[str] = frozenset()
) -> EndpointReply:
    """将已校验的客户端请求封装为单行计划头和原文，绝不在服务端执行。"""

    def invalid(reason: str) -> EndpointReply:
        LOGGER.warning(
            "桌面动作计划校验未通过 reason=%s calls=%s text_preview=%r",
            reason,
            [(c.name, c.arguments) for c in reply.tool_calls],
            (reply.text or "")[:180],
        )
        return EndpointReply(INVALID, reply.usage, diagnostic=reason)

    if reply.error:
        if reply.error == "INVALID_MODEL_OUTPUT" and (reply.diagnostic or "").startswith(
            ("stage=tool_calls", "stage=stream_tool_calls", "stage=responses_tool_calls")
        ):
            return invalid(f"模型工具输出解析失败({reply.diagnostic})")
        return reply

    batch = BATCH in registry
    if not any(call.name in registry for call in reply.tool_calls):
        if batch:
            bare_actions = {entry.action for entry in registry.values() if entry.action} - core_names
            if any(call.name in bare_actions for call in reply.tool_calls):
                return invalid(f"模型调用了裸动作名 {[c.name for c in reply.tool_calls]}，须通过 desktop_batch 调用")
        if reply.text:
            if reply.text.startswith(HEADER):
                head, _, draft = reply.text.partition("\n")
                if batch:
                    ok_reply, err = _validate_text_plan(
                        head.removeprefix(HEADER).strip(), draft, registry, reply, "文本计划头"
                    )
                    if ok_reply is not None:
                        return ok_reply
                    return invalid(err)
                return invalid("模型直接输出了内部计划头 [[OBSERVER_PLAN_V1]]")
            fence_match = _FENCE_RE.search(reply.text)
            if fence_match and batch:
                prose = (reply.text[: fence_match.start()] + reply.text[fence_match.end() :]).strip()
                ok_reply, err = _validate_text_plan(
                    fence_match.group(1).strip(), prose, registry, reply, "文本 desktop-actions 围栏"
                )
                if ok_reply is not None:
                    return ok_reply
                return invalid(err)
            if re.search(r"```desktop-actions?\b", reply.text, re.I):
                return invalid("存在未闭合的 desktop-actions 围栏")
        return reply

    if len(reply.tool_calls) != 1:
        return invalid(f"期望单次工具调用，实际收到 {len(reply.tool_calls)} 次")
    call = reply.tool_calls[0]
    if batch:
        if call.name != BATCH:
            return invalid(f"批量模式下调用了非 desktop_batch 工具: {call.name}")
        normalized = _normalize_batch_args(call.arguments)
        if not normalized:
            return invalid(f"desktop_batch 顶层参数结构无效: {call.arguments}")
        batch_errors = list(Draft202012Validator(registry[BATCH].tool["parameters"]).iter_errors(normalized))
        if batch_errors:
            return invalid(f"desktop_batch 参数校验失败: {batch_errors[0].message}")
        raw_steps = normalized["steps"]
        follow = normalized.get("continue", False)
        summary = normalized.get("summary")
    else:
        entry = registry[call.name]
        cleaned_args = _clean_step_args(call.arguments)
        if cleaned_args is None:
            return invalid(f"{call.name} 参数必须为对象")
        raw_steps = [{"target": entry.target, "action": entry.action, "args": cleaned_args}]
        follow = entry.action in {"read_document", "read_widgets"}
        summary = None

    validated_steps, draft_or_err = _validate_steps(raw_steps, registry, call.visible_text)
    if validated_steps is None:
        return invalid(draft_or_err)
    payload = {"steps": validated_steps, "continue": follow}
    if isinstance(summary, str) and summary.strip():
        payload["summary"] = summary.strip()
    header = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return replace(reply, text=HEADER + header + "\n" + draft_or_err, tool_calls=())
