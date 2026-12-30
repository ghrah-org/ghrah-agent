# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""验证桌面批量工具声明的零开销隔离、参数校验和长文本 content_ref 封装。"""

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
)
from ghrah_subject.agent_runtime.model_receipts import EndpointReply


def _ctx(payload: dict) -> Message:
    return Message("user", "请操作桌面\n" + BEGIN + json.dumps(payload, ensure_ascii=False) + END)


def test_normal_chat_registers_no_desktop_tools() -> None:
    inputs = (Message("user", "帮我解释一下 Raft 共识算法"),)
    assert desktop_tools(inputs, ()) == {}


def test_batch_tool_validates_preferences_widgets_and_content_ref() -> None:
    ctx = _ctx(
        {
            "client_tools": "v2",
            "caps": {
                "desktop": ["open_app(app)", "arrange_windows(layout,apps)"],
                "preferences": ["set_wallpaper(wallpaper,fit)", "set_widgets(calendar,focus,note)"],
                "widgets": ["read_widgets", "write_note(content_ref)", "focus_timer(action)"],
            },
        }
    )
    registry = desktop_tools((ctx,), ())
    declared = model_tools(registry)
    assert [t["name"] for t in declared] == [BATCH]

    # 合法批量调用：写便签走 content_ref=reply + 启动专注计时
    valid = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall(
                "c1",
                BATCH,
                {
                    "summary": "记录便签并开始专注",
                    "continue": False,
                    "steps": [
                        {"target": "widgets", "action": "write_note", "args": {"content_ref": "reply"}},
                        {"target": "widgets", "action": "focus_timer", "args": {"action": "start"}},
                        {"target": "preferences", "action": "set_wallpaper", "args": {"wallpaper": "morning-at-sea", "fit": "cover"}},
                    ],
                },
                visible_text="明天 10:00 评审桌面方案\n注意检查 \\转义字符",
            ),
        ),
    )
    encoded = client_reply(valid, registry)
    assert encoded.tool_calls == ()
    assert encoded.text is not None and encoded.text.startswith(HEADER)
    head, draft = encoded.text.split("\n", 1)
    plan = json.loads(head.removeprefix(HEADER))
    assert plan["summary"] == "记录便签并开始专注"
    assert len(plan["steps"]) == 3
    assert draft == "明天 10:00 评审桌面方案\n注意检查 \\转义字符"


def test_invalid_arguments_and_raw_fences_are_rejected() -> None:
    ctx = _ctx(
        {
            "client_tools": "v2",
            "caps": {
                "widgets": ["write_note(content_ref)", "focus_timer(action)"],
                "preferences": ["set_layout(auto_hide,compact_dock,show_shortcuts)"],
            },
        }
    )
    registry = desktop_tools((ctx,), ())

    # write_note 缺少正文 visible_text
    empty_draft = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall("c1", BATCH, {"steps": [{"target": "widgets", "action": "write_note", "args": {"content_ref": "reply"}}]}),
        ),
    )
    assert client_reply(empty_draft, registry).text == INVALID

    # focus_timer 非法枚举值
    bad_enum = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall("c2", BATCH, {"steps": [{"target": "widgets", "action": "focus_timer", "args": {"action": "explode"}}]}),
        ),
    )
    assert client_reply(bad_enum, registry).text == INVALID

    # set_layout 空参数对象
    empty_layout = EndpointReply(
        None,
        None,
        tool_calls=(
            ToolCall("c3", BATCH, {"steps": [{"target": "preferences", "action": "set_layout", "args": {}}]}),
        ),
    )
    assert client_reply(empty_layout, registry).text == INVALID

    # 模型直接输出伪造围栏或计划头
    fake_fence = EndpointReply("```desktop-actions\n{\"steps\":[]}\n```", None)
    assert client_reply(fake_fence, registry).text == INVALID
