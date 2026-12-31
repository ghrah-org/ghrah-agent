// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import { RoomCard } from "../../src/room/room-card.ts";
import { closeStreamingMarkdown } from "../../src/room/card/content.ts";
import { initialWorkspace, startsInChat } from "../../src/workspace-tabs.ts";
import { turnCard } from "../../src/room/turn-card.ts";
import { isTurnData, type TurnData } from "../../src/room/turn-data.ts";

const opened = "2026-12-29T10:00:00Z";
const row: TurnData = {
  turn_id: "t", agent_id: "a", branch_id: "b", instance_id: "i", generation: 1, room_id: "r",
  sequence: "1", delivery_id: "d", message_id: "m", client_request_id: "c", text: "整理会议记录",
  state: "processing", started_at: opened, submitted_at: opened, finished_at: null, pause_mode: null,
  error: null, reply: null,
};
const read = { call_id: "one", name: "read_file", state: "completed", error: null } as const;
const write = { call_id: "two", name: "write_file", state: "running", error: null } as const;
async function render(input: Partial<TurnData> = {}, preview?: string) {
  const card = turnCard({ ...row, ...input }, "小九")!;
  return renderToString(h(RoomCard, {
    ...card, direct: true, roomId: "r", projectId: "p", now: Date.parse(opened) + 1200,
    activity: { phase: "generating", steps: 0, startedAt: Date.parse(opened), preview },
  }));
}

test("已读完并开始写入时，写入优先于前一步和模型预览", async () => {
  const html = await render({ tool_calls: [read, write] }, "上一步正文");
  assert.match(html, /正在写入文件/);
  assert.match(html, /data-action="write"/);
  assert.equal(html.match(/tc-moving/g)?.length, 1);
  assert.doesNotMatch(html, /上一步正文/);
  assert.match(await render({ tool_calls: [{...read, state: "running"}, write] }), /正在执行 2 个工具/);
});

test("动作按绑定分类，未知包同名工具不冒充文件操作", async () => {
  const target_ref = { package: "ghrah.skill", version: "0.1.0", member: "load_skill" };
  assert.match(await render({ tool_calls: [{ ...write, target_ref }] }), /正在加载技能/);
  assert.match(await render({ tool_calls: [{ ...write, target_ref: { ...target_ref, package: "other" } }] }),
    /正在调用工具/);
  const skill = { ...write, name: "load_skill", target_ref: { ...target_ref, package: "jiuxia.office",
    member: "jiuxia.office.meeting-notes" } };
  assert.match(await render({ tool_calls: [skill] }), /正在加载技能/);
  assert.equal(isTurnData({ ...row, tool_calls: [{ ...write, target_ref }] }), true);
  assert.equal(isTurnData({ ...row, tool_calls: [{ ...write, target_ref: { member: false } }] }), false);
});

test("正在生成的公开预览实时渲染安全 Markdown，终态折叠时也只显示完整回复", async () => {
  assert.match(await render(), /等待模型响应/);
  const draft = await render({}, "<img>**正文**");
  assert.match(draft, /&lt;img&gt;<strong>正文<\/strong>/);
  assert.doesNotMatch(draft, /<img/);
  const text = "完整".repeat(160);
  const html = await render({ state: "completed", tool_calls: [read],
    reply: { text: "**结论**\n\n" + text, message_id: "r" } }, "过期片段");
  assert.match(html, /data-expanded="false"/);
  assert.match(html, /<strong>结论<\/strong>/);
  assert.equal(html.split(text).length, 2);
  assert.doesNotMatch(html, /过期片段|tc-draft|tc-moving/);
});

test("流式 Markdown 补全未闭合语法，避免半截标记裸露", () => {
  assert.equal(closeStreamingMarkdown("1. **虚拟内存"), "1. **虚拟内存**");
  assert.equal(closeStreamingMarkdown("1. **虚拟内存*"), "1. **虚拟内存**");
  assert.equal(closeStreamingMarkdown("1. **"), "1. ");
  assert.equal(closeStreamingMarkdown("示例 `code"), "示例 `code`");
  assert.equal(closeStreamingMarkdown("```ts\nconst x = 1"), "```ts\nconst x = 1\n```");
  assert.equal(closeStreamingMarkdown("```ts\nconst x = **1**\n```"), "```ts\nconst x = **1**\n```");
});

test("审批或终止时停止动画，未知结果保持可见，补充投递不再建卡", async () => {
  const paused = await render({ state: "paused", error: "WAITING_HUMAN_INPUT", tool_calls: [write] });
  assert.match(paused, /等待确认/);
  const question = await render({ state: "paused", error: "WAITING_HUMAN_INPUT", human_input: {
    request_id: "q", expires_at: 12345, questions: [{ id: "q", kind: "text", prompt: "请补充" }],
  }, tool_calls: [{ ...write, name: "ask", state: "queued" }] });
  assert.match(question, /等待答复/);
  assert.doesNotMatch(question, /等待确认/);
  assert.doesNotMatch(paused, /tc-moving/);
  const stopped = await render({ state: "interrupted", error: "TURN_ABORTED", tool_calls: [
    { ...write, state: "unknown" }] }, "迟到正文");
  assert.match(stopped, /已停止回复/);
  assert.match(stopped, /1 项结果未知/);
  assert.doesNotMatch(stopped, /迟到正文|tc-moving/);
  assert.equal(turnCard({ ...row, position: 1 }, "小九"), null);
  assert.equal(turnCard({ ...row, turn_id: null, state: "pending" }, "小九"), null);
});

test("私聊和正式 Room 同步显示流式安全 Markdown 草稿，终态不采纳迟到快照", async () => {
  const card = turnCard(row, "小九", "首段\n<em>后续</em>")!;
  assert.equal(card.activity?.phase, "drafting");
  for (const direct of [true, false]) {
    const html = await renderToString(h(RoomCard, {
      ...card, direct, roomId: "r", projectId: "p", now: Date.parse(opened) + 1200,
    }));
    assert.match(html, /tc-draft/);
    assert.match(html, /首段<br>\n?&lt;em&gt;后续&lt;\/em&gt;/);
    assert.doesNotMatch(html, /<em>/);
  }
  assert.equal(turnCard({ ...row, state: "completed" }, "小九", "迟到")!.activity, undefined);
});

test("中间说明和公开摘要按调用顺序恢复，最终正文只显示一次", async () => {
  const model_steps = [
    { before_call: "one", text: "先核对原文", thinking_summary: "比较<日期>" },
    { before_call: "two", text: "正在保存", thinking_summary: "" },
    { before_call: null, text: "", thinking_summary: "核对写入结果" },
  ];
  const input = { ...row, state: "completed" as const, model_steps, tool_calls: [read, { ...write, state: "completed" as const }],
    reply: { message_id: "r", text: "保存完毕" } };
  assert.ok(isTurnData(input));
  assert.equal(isTurnData({ ...input, model_steps: [{ ...model_steps[0], thinking_summary: 1 }] }), false);
  const html = await render(input);
  assert.match(html, /比较&lt;日期&gt;.*先核对原文.*data-turn-node="one".*已思考.*正在保存.*data-turn-node="two".*核对写入结果.*保存完毕/s);
  assert.equal(html.split("保存完毕").length, 2);
  assert.match(await render({ ...input, tool_calls: [], model_steps: model_steps.slice(-1) }), /核对写入结果/);
  const same = await render({ ...input, model_steps: [{ ...model_steps[0]!, text: "保存完毕" }] });
  assert.equal(same.split("保存完毕").length, 2);
});

test("仅收到思考信号时可显示阶段，普通等待不推断思考", () => {
  assert.equal(turnCard(row, "小九", "")?.activity?.phase, "thinking");
  assert.equal(turnCard(row, "小九")?.activity?.phase, "generating");
});

test("多步执行、审批目标、失败自动展开和步骤输出详情正确展示", async () => {
  const stepTwo = await render({ tool_calls: [read, write] });
  assert.match(stepTwo, /正在写入文件（第 2\/2 步）/);

  const afterTool = await render({ tool_calls: [read] });
  assert.match(afterTool, /已完成 1 步（读取文件）· 等待模型响应/);

  const approvalHtml = await render({
    state: "paused",
    error: "WAITING_HUMAN_INPUT",
    tool_calls: [write],
    human_input: {
      kind: "workspace_write", request_id: "req", expires_at: 9999999999,
      file_path: "/work/notes.md", bytes: 12, overwrite: false, preview: "hello", truncated: false,
    },
  });
  assert.match(approvalHtml, /等待确认 · 写入文件 · notes\.md/);

  const failedHtml = await render({
    state: "completed",
    tool_calls: [read, { call_id: "two", name: "execute_command", state: "failed", error: "TOOL_TIMEOUT" }],
    reply: { message_id: "r", text: "命令超时了" },
  });
  assert.match(failedHtml, /data-expanded="true"/);
  assert.match(failedHtml, /1 项失败（工具执行超时）/);

  const cardWithDetail = turnCard(
    { ...row, state: "completed", tool_calls: [read], reply: { message_id: "r", text: "已读完" } },
    "小九",
    undefined,
    { one: { target: "README.md", badge: "18 行", durationMs: 120, output: "README.md\n\n内容", recordedAt: opened } },
  )!;
  const detailHtml = await renderToString(h(RoomCard, {
    ...cardWithDetail, direct: true, roomId: "r", projectId: "p", now: Date.parse(opened) + 1200,
    detail: { ...cardWithDetail.detail, model_steps: [{ before_call: "one", text: "先看一下文档", thinking_summary: null }] },
  }));
  assert.match(detailHtml, /README\.md/);
  assert.match(detailHtml, /18 行/);
  assert.match(detailHtml, /120ms/);
  assert.match(detailHtml, /查看输出/);
});

test("旧项目和 Room 标签不接管首屏，明确的 Room 链接与借还仍进工作台", (t) => {
  const projectId = "a".repeat(32), roomId = "b".repeat(32);
  const saved = { selected: projectId, tabs: [{ kind: "room", projectId, roomId }],
    activeKey: "room:" + projectId + ":" + roomId };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => JSON.stringify(saved) } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const url = new URL("http://localhost/desktop");
  assert.deepEqual(initialWorkspace(url), saved);
  assert.ok(startsInChat(url, {}));
  assert.ok(!startsInChat(url, { borrowed: true }));
  assert.ok(!startsInChat(url, { hosting: true }));
  url.searchParams.set("project", projectId);
  assert.ok(startsInChat(url, {}));
  url.searchParams.set("room", roomId);
  assert.ok(!startsInChat(url, {}));
});
