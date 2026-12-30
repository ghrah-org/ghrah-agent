# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""模型在输出中途暂停，只有从真实 Room 预览读到片段才允许继续。"""

import asyncio
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from agentconf import AgentsConfig
from aiohttp import web
from test_personal_attachments import attachment_edition
from test_personal_chat import SEND
from test_project_execution import _edition, _wait_delivery

_READ = "/api/project-room/transcript"


def _frame(delta: dict, finish: str | None = None) -> bytes:
    item = {"index": 0, "delta": delta, "finish_reason": finish}
    return ("data: " + json.dumps({"choices": [item]}, ensure_ascii=False) + "\r\n\r\n").encode()


async def _responses(
    stream: web.StreamResponse,
    step: int,
    gate: asyncio.Event,
    started: asyncio.Event,
    disconnected: bool,
) -> None:
    async def emit(kind: str, **fields: object) -> None:
        event = {"type": "response." + kind, **fields}
        data = json.dumps(event, ensure_ascii=False)
        await stream.write(f"event: response.{kind}\ndata: {data}\n\n".encode())

    text = ("我来保存", "会议记录", "临时文字")[step - 1]
    await emit("reasoning_text.delta", delta="隐藏")
    await emit(
        "reasoning_summary_text.delta", delta="核对保存位置" if step == 1 else "确认写入结果"
    )
    await emit("output_text.delta", delta=text, output_index=0, content_index=0, item_id="msg")
    message = {
        "id": "msg",
        "type": "message",
        "role": "assistant",
        "content": [{"type": "output_text", "text": text}],
    }
    output = [message]
    if step == 1:
        args = '{"file_path":"记录.md","content":"机密内容"}'
        tool = {"id": "fc", "call_id": "save", "type": "function_call", "name": "write_file"}
        await emit("output_item.added", output_index=1, item={**tool, "arguments": ""})
        for fragment in (args[:21], args[21:]):
            await emit(
                "function_call_arguments.delta", item_id="fc", output_index=1, delta=fragment
            )
        await emit("function_call_arguments.done", item_id="fc", output_index=1, arguments=args)
        output.append({**tool, "arguments": args})
        await emit("output_item.done", output_index=1, item=output[1])
    started.set()
    await gate.wait()
    if step == 3 or disconnected:
        return
    if step == 2:
        await emit(
            "output_text.delta", delta="已保存。", output_index=0, content_index=0, item_id="msg"
        )
        message["content"][0]["text"] += "已保存。"
    await emit(
        "completed",
        response={
            "status": "completed",
            "output": output,
            "usage": {"input_tokens": 21, "output_tokens": 7},
        },
    )


@pytest.mark.parametrize("mode", ["chat", "responses", "responses-disconnect"])
async def test_live_chat_tool_and_final_reply(tmp_path: Path, mode: str) -> None:
    """模型的临时输出不能触发写入，完整回执可以续跑，取消后旧地址失效。"""
    responses = mode != "chat"
    disconnected = mode == "responses-disconnect"
    started, release_tool, release_text, stop = (asyncio.Event() for _ in range(4))
    bodies = []

    async def chat(stream: web.StreamResponse, step: int) -> None:
        if step == 1:
            await stream.write(
                _frame(
                    {
                        "role": "assistant",
                        "content": "我来保存",
                        "reasoning_content": "拆解步骤",
                        "reasoning": "核对目标",
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "save",
                                "type": "function",
                                "function": {
                                    "name": "write_file",
                                    "arguments": '{"file_path":"记录.md","content":"机密',
                                },
                            }
                        ],
                    }
                )
            )
            started.set()
            await release_tool.wait()
            await stream.write(
                _frame(
                    {"tool_calls": [{"index": 0, "function": {"arguments": '内容"}'}}]},
                    "tool_calls",
                )
            )
        elif step == 2:
            await stream.write(_frame({"content": "会议记录"}))
            await release_text.wait()
            await stream.write(_frame({"content": "已保存。"}, "stop"))
        else:
            await stream.write(_frame({"content": "临时文字", "reasoning": "取消前片段"}))
            await stop.wait()
            return
        await stream.write(
            b'data: {"choices":[],"usage":{"prompt_tokens":21,"completion_tokens":7}}\n\n'
            b"data: [DONE]\n\n"
        )

    async def infer(request: web.Request) -> web.StreamResponse:
        bodies.append(await request.json())
        stream = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
        await stream.prepare(request)
        step = len(bodies)
        if responses:
            await _responses(
                stream, step, (release_tool, release_text, stop)[step - 1], started, disconnected
            )
        else:
            await chat(stream, step)
        return stream

    app = web.Application()
    app.router.add_post("/v1/responses" if responses else "/v1/chat/completions", infer)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        manifest = attachment_edition(tmp_path, runner.addresses[0][1])
        if responses:
            with AgentsConfig(tmp_path / "agentconf.db") as config:
                config.create_model_endpoint(
                    "test-provider", "fixture-responses", "test-model", "openai.responses"
                )
        db = tmp_path / "core/core.sqlite3"
        async with _edition(manifest, {}) as call:
            first = {
                "chat_id": "a" * 32,
                "client_request_id": "first",
                "endpoint": "fixture-responses" if responses else "fixture-model",
                "reasoning_effort": "max",
                "mode": "new",
                "text": "保存会议记录",
            }
            ack = await call(SEND, first)
            scope = {"project_id": ack["project_id"], "room_id": ack["room_id"]}
            await asyncio.wait_for(started.wait(), 10)

            async def preview(text: str, after: str = "") -> tuple[dict, dict]:
                async with asyncio.timeout(8):
                    while True:
                        row = (await call(_READ, scope))["turns"][-1]
                        assert row["reply"] is None
                        if row["state"] == "processing":
                            target = {
                                k: row[k]
                                for k in (
                                    "agent_id",
                                    "branch_id",
                                    "turn_id",
                                    "delivery_id",
                                    "instance_id",
                                    "generation",
                                )
                            }
                            draft = await call(
                                _READ, {**scope, "activity": {**target, "after": after}}
                            )
                            if draft["text"] == text:
                                return target, draft
                        await asyncio.sleep(0.08)

            target, draft = await preview("我来保存")
            assert not list((tmp_path / "workspace").glob("*/记录.md"))
            assert "机密" not in str(draft) and "隐藏" not in str(draft)
            if responses:
                assert draft["thinking_summary"] == "核对保存位置"
            else:
                assert draft["reasoning_content"] == "拆解步骤"
                assert draft["reasoning"] == "核对目标"
            unchanged = await call(
                _READ, {**scope, "activity": {**target, "after": draft["revision"]}}
            )
            assert unchanged["text"] is None
            assert not {"reasoning_content", "reasoning", "thinking_summary"} & unchanged.keys()
            for wrong in (
                {"generation": target["generation"] + 1},
                {"instance_id": "b" * 32},
            ):
                assert not (await call(_READ, {**scope, "activity": {**target, **wrong}}))[
                    "revision"
                ]
            await call(
                _READ,
                {**scope, "activity": target, "summary": True},
                expected_error="INVALID_ARGUMENT",
            )
            release_tool.set()
            if disconnected:
                await _wait_delivery(db, ack["delivery_id"], "failed")
                assert len(bodies) == 1
                assert not list((tmp_path / "workspace").glob("*/记录.md"))
                assert not (await call(_READ, {**scope, "activity": target}))["revision"]
                (row,) = (await call(_READ, scope))["turns"]
                assert row["reply"] is None and not row.get("tool_calls")
                assert row["error"] == "MODEL_INCOMPLETE"
                return
            _, second = await preview("会议记录", draft["revision"])
            assert second["revision"] != draft["revision"]
            (path,) = (tmp_path / "workspace").glob("*/记录.md")
            assert path.read_text() == "机密内容"
            release_text.set()
            turn = await _wait_delivery(db, ack["delivery_id"], "completed")
            assert len(bodies) == 2 and all(b["stream"] for b in bodies)
            if responses:
                assert all(b["reasoning"]["effort"] == "max" for b in bodies)
                assert all(b["store"] is False and "stream_options" not in b for b in bodies)
                assert [
                    item["call_id"]
                    for item in bodies[1]["input"]
                    if item.get("type") == "function_call_output"
                ] == ["save"]
            else:
                assert all(b["reasoning_effort"] == "max" for b in bodies)
                assert all(b["stream_options"]["include_usage"] for b in bodies)
            assert (await call(_READ, {**scope, "activity": target}))["text"] is None
            (row,) = (await call(_READ, scope))["turns"]
            assert row["reply"]["text"] == "会议记录已保存。"
            expected = [
                {
                    "before_call": "save",
                    "text": "我来保存",
                    "thinking_summary": "核对保存位置" if responses else "",
                }
            ]
            if responses:
                expected.append(
                    {"before_call": None, "text": "", "thinking_summary": "确认写入结果"}
                )
            else:
                expected[0].update(reasoning_content="拆解步骤", reasoning="核对目标")
                assert "拆解步骤" not in str(bodies[1]) and "核对目标" not in str(bodies[1])
                assert "reasoning_content" not in second and "reasoning" not in second
            assert row["model_steps"] == expected
            assert "机密内容" not in str(row)
            assert "核对保存位置" not in str(bodies[1])
            assert "model_steps" not in (await call(_READ, {**scope, "summary": True}))["turns"][0]
            assert len(row["tool_calls"]) == 1 and "隐藏" not in str(row)
            with closing(sqlite3.connect(db)) as conn:
                assert (
                    conn.execute(
                        "SELECT input_tokens,output_tokens FROM model_usage WHERE turn_id=?",
                        (turn,),
                    ).fetchall()
                    == [(21, 7)] * 2
                )

            next_ack = await call(
                SEND,
                {
                    **first,
                    "chat_id": "b" * 32,
                    "client_request_id": "next",
                    "text": "继续",
                },
            )
            # 新私聊有独立的 Room，旧室始终无法窥见下一轮。
            assert not (await call(_READ, {**scope, "activity": target}))["revision"]
            old = scope
            scope = {
                "project_id": next_ack["project_id"],
                "room_id": next_ack["room_id"],
            }
            pending, live = await preview("临时文字")
            if not responses:
                assert live["reasoning"] == "取消前片段"
            await call(_READ, {**old, "activity": pending}, expected_error="TURN_NOT_FOUND")
            await call(
                "project/project-agent-turn-abort",
                {**scope, **pending, "request_id": "stop"},
            )
            await _wait_delivery(db, next_ack["delivery_id"], "interrupted")
            assert not (await call(_READ, {**scope, "activity": pending}))["revision"]
            cancelled = (await call(_READ, scope))["turns"][0]
            assert cancelled["reply"] is None and not cancelled.get("model_steps")
            with closing(sqlite3.connect(db)) as conn:
                assert not conn.execute(
                    "SELECT 1 FROM model_receipts WHERE instr(payload,'取消前片段')"
                ).fetchall()
    finally:
        release_tool.set()
        release_text.set()
        stop.set()
        await runner.cleanup()
