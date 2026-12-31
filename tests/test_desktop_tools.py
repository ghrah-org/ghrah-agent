# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""验证自描述桌面能力协议：任意新应用零硬编码、容错归一化、参数校验和日志诊断。"""

import json

from ghrah.legacy.agents.entity.turn_state import ToolCall
from ghrah.legacy.chat.actor import Message

from ghrah_subject.agent_runtime.desktop_tools import (
    BATCH,
    BEGIN,
    END,
    HEADER,
    INVALID,
    client_reply,
    desktop_tools,
    model_tools,
    sanitize_desktop_history,
)
from ghrah_subject.agent_runtime.model_receipts import EndpointReply


def _ctx(payload: dict) -> Message:
    return Message("user", "请操作桌面\n" + BEGIN + json.dumps(payload, ensure_ascii=False) + END)


def test_normal_chat_registers_no_desktop_tools() -> None:
    inputs = (Message("user", "帮我解释一下 Raft 共识算法"),)
    assert desktop_tools(inputs, ()) == {}


def test_self_describing_new_app_needs_zero_backend_hardcoding() -> None:
    """全新桌面应用 music_player 只需在 caps 自描述类型、枚举、必填和 content_ref!。"""
    ctx = _ctx(
        {
            "client_tools": "v2",
            "caps": {
                "desktop": ["open_app(app!)"],
                "music_player": [
                    "set_playback(mode:play|pause|stop!,volume:num,shuffle:bool,tags:str[])",
                    "save_lyrics(content_ref!)",
                ],
            },
        }
    )
    registry = desktop_tools((ctx,), ())
    assert [t["name"] for t in model_tools(registry)] == [BATCH]

    valid = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall(
                "c1",
                BATCH,
                {
                    "summary": "播放音乐并保存歌词",
                    "continue": None,  # 容忍可选 null
                    "steps": [
                        {
                            "target": "music_player",
                            "action": "set_playback",
                            "args": {"mode": "play", "volume": 80, "shuffle": True, "tags": ["jazz"], "extra_none": None},
                            "reason": None,
                        },
                        {
                            "target": "music_player",
                            "action": "save_lyrics",
                            "args": {"content_ref": "reply"},
                        },
                    ],
                },
                visible_text="第一段歌词\n带\\反斜杠",
            ),
        ),
    )
    encoded = client_reply(valid, registry)
    assert encoded.tool_calls == ()
    assert encoded.text is not None and encoded.text.startswith(HEADER)
    head, draft = encoded.text.split("\n", 1)
    plan = json.loads(head.removeprefix(HEADER))
    assert plan["steps"][0]["args"] == {"mode": "play", "volume": 80, "shuffle": True, "tags": ["jazz"]}
    assert draft == "第一段歌词\n带\\反斜杠"

    # 非法枚举或类型不匹配仍然严格拦截
    bad = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall(
                "c2",
                BATCH,
                {"steps": [{"target": "music_player", "action": "set_playback", "args": {"mode": "invalid"}}]},
            ),
        ),
    )
    rejected = client_reply(bad, registry)
    assert rejected.text == INVALID
    assert rejected.diagnostic and "set_playback" in rejected.diagnostic


def test_open_app_misplaced_target_and_valid_fence_and_empty_args_are_normalized() -> None:
    ctx = _ctx(
        {
            "client_tools": "v2",
            "caps": {
                "desktop": ["open_app(app!)"],
                "preferences": ["set_wallpaper(wallpaper!,fit:cover|contain)"],
                "widgets": ["read_widgets", "write_note(content_ref!)"],
            },
        }
    )
    registry = desktop_tools((ctx,), ())

    # 模型把打开桌面设置误写成 target=preferences, action=open_app -> 归位到 desktop.open_app
    misplaced = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall("c1", BATCH, {"steps": [{"target": "preferences", "action": "open_app"}]}),
        ),
    )
    fixed = client_reply(misplaced, registry)
    assert fixed.text and fixed.text.startswith(HEADER)
    plan = json.loads(fixed.text.split("\n", 1)[0].removeprefix(HEADER))
    assert plan["steps"] == [{"target": "desktop", "action": "open_app", "args": {"app": "preferences"}}]

    # 无参动作省略 args -> 补 {}
    omitted_args = EndpointReply(
        None,
        None,
        tool_calls=(ToolCall("c2", BATCH, {"steps": [{"target": "widgets", "action": "read_widgets"}]}),),
    )
    ok_read = client_reply(omitted_args, registry)
    assert ok_read.text and ok_read.text.startswith(HEADER)

    # 合法的文本 desktop-actions 围栏经同套 Schema 校验后放行
    valid_fence = EndpointReply(
        '好的，帮你打开设置。\n```desktop-actions\n{"steps":[{"target":"desktop","action":"open_app","args":{"app":"preferences"}}]}\n```',
        None,
    )
    ok_fence = client_reply(valid_fence, registry)
    assert ok_fence.text and ok_fence.text.startswith(HEADER)

    # 空 steps 围栏、缺少正文或未注册动作仍严格拒绝
    assert client_reply(EndpointReply('```desktop-actions\n{"steps":[]}\n```', None), registry).text == INVALID
    assert (
        client_reply(
            EndpointReply(
                None,
                None,
                tool_calls=(
                    ToolCall("c3", BATCH, {"steps": [{"target": "widgets", "action": "write_note", "args": {"content_ref": "reply"}}]}),
                ),
            ),
            registry,
        ).text
        == INVALID
    )
    assert (
        client_reply(
            EndpointReply(
                None,
                None,
                tool_calls=(
                    ToolCall("c4", BATCH, {"steps": [{"target": "unknown", "action": "hack", "args": {}}]}),
                ),
            ),
            registry,
        ).text
        == INVALID
    )


def test_sanitize_desktop_history_and_text_plan_validation() -> None:
    ctx = _ctx(
        {
            "client_tools": "v2",
            "caps": {
                "desktop": ["open_app(app!)", "arrange_windows(layout:side-by-side|cascade|grid!)"],
                "widgets": ["write_note(content_ref!)"],
            },
        }
    )
    registry = desktop_tools((ctx,), ())

    # 历史消息中的协议头转为可读摘要，避免多轮对话中模型把 [[OBSERVER_PLAN_V1]] 当成普通文本模仿
    history = (
        Message("user", "帮我打开桌面设置"),
        Message("assistant", HEADER + '{"steps":[{"target":"desktop","action":"open_app","args":{"app":"preferences"}}],"summary":"打开桌面设置"}\n'),
        Message("assistant", HEADER + '{"steps":[{"target":"widgets","action":"write_note","args":{"content_ref":"reply"}}]}\n明天十点开会'),
        Message("assistant", INVALID),
        ctx,
    )
    sanitized = sanitize_desktop_history(history)
    assert sanitized[0] == history[0]
    assert sanitized[1].text == "（已提交桌面操作计划：打开桌面设置）"
    assert sanitized[2].text == "（已提交桌面操作计划：1 步桌面操作计划）\n明天十点开会"
    assert sanitized[3].text == "（上一次桌面操作规划参数无效，未执行）"
    assert sanitized[4] == ctx

    # 若模型直接吐出结构合法的 [[OBSERVER_PLAN_V1]] 文本头，经同套 Schema 校验后放行；非法则拒绝
    valid_text_plan = EndpointReply(
        HEADER + '{"steps":[{"target":"desktop","action":"arrange_windows","args":{"layout":"side-by-side"}}]}\n',
        None,
    )
    ok = client_reply(valid_text_plan, registry)
    assert ok.text and ok.text.startswith(HEADER)
    bad_text_plan = EndpointReply(
        HEADER + '{"steps":[{"target":"desktop","action":"arrange_windows","args":{"layout":"diagonal"}}]}\n',
        None,
    )
    assert client_reply(bad_text_plan, registry).text == INVALID
