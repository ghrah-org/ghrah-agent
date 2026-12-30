// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ObserverHost } from "@ghrah/observer-web/host";
import { createSSRApp, effectScope, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { personalInput, usePersonalHistory } from "../../src/personal-history.ts";
import type { TurnData } from "../../src/room/turn-data.ts";
import { usePersonalReasoning } from "../../src/personal-reasoning.ts";
import { PersonalModelMenu } from "../../src/personal-model-menu.ts";
import { PersonalToolbar } from "../../src/personal-toolbar.ts";
import { workspaceGroups, useWorkspaceSidebar } from "../../src/personal-sidebar.ts";
import { usePersonalDirectories } from "../../src/personal-directories.ts";
import { workspace, directoryGrant, filePage, readArtifact, accepted, chatList, draftEndpoint, mergeHistory, newId, openingSelection, restoreDraft, type Send } from "../../src/personal-data.ts";

const attempt: Send = {
  chat_id: newId(), client_request_id: newId(), mode: "new", endpoint: "example", text: "你好",
};
const receipt = {
  chat_id: attempt.chat_id, client_request_id: attempt.client_request_id,
  project_id: newId(), room_id: newId(), delivery_id: newId(), message_id: newId(),
};

test("只接受原发送的回执和原会话的地址", () => {
  const chat = accepted(receipt, attempt, null);
  assert.equal(chat.title, attempt.text);
  for (const key of ["chat_id", "client_request_id", "room_id", "project_id"]) {
    assert.throws(() => accepted({ ...receipt, [key]: newId() }, attempt, chat));
  }
  assert.throws(() => accepted({ ...receipt, delivery_id: null }, attempt, null));
  const page = { name: "小九", items: [{ ...chat, revision: 1 }], next_before: 36 };
  assert.equal(chatList(page).next, 36);
  assert.throws(() => chatList({ ...page, items: [{ ...chat, chat_id: "bad" }] }));
});

test("启动优先恢复选中的会话或工作区草稿，无选择时只在空白页续接最近对话", () => {
  const empty = restoreDraft(null, null);
  const text = { ...empty, text: "正在输入" };
  const key = "new-" + "a".repeat(64);
  assert.equal(openingSelection(null, empty).resume, true);
  assert.equal(openingSelection(null, text).resume, false);
  assert.equal(openingSelection("new", empty).resume, false);
  assert.deepEqual(openingSelection(key, empty), { draftId: key, resume: false });
  assert.equal(openingSelection(attempt.chat_id, text).chatId, attempt.chat_id);
  assert.equal(openingSelection(attempt.chat_id, { ...text, attempt }).resume, false);
});

test("恢复工作区首发时保留原权限修订，拒绝损坏的修订", () => {
  const directory = { path: "/甲", write: true, token: "a".repeat(64), preset_revision: 2 };
  const raw = JSON.stringify({ text: attempt.text, attempt: { ...attempt, directory } });
  assert.deepEqual(restoreDraft(raw, null).attempt?.directory, directory);
  assert.equal(directoryGrant({ ...directory, preset_revision: -1 }), false);
});

test("私聊附件仅在服务明确支持时启用，重试保留同一草稿的附件顺序", () => {
  const page = { name: "小九", items: [], next_before: null };
  assert.equal(chatList(page).attachments, false);
  assert.equal(chatList({ ...page, attachments_enabled: true }).attachments, true);
  const attachments = { ...receipt, title: "会议记录.md" };
  const first = newId(), second = newId();
  const restore = (ids: string[], address = attachments) => restoreDraft(JSON.stringify({
    text: "", attempt: { ...attempt, text: "", attachment_ids: ids }, attachments: address,
  }), null);
  const ids = [second, first];
  assert.deepEqual(restore(ids).attempt, { ...attempt, text: "", attachment_ids: ids });
  assert.equal(restore(ids, { ...attachments, chat_id: newId() }).attempt, null);
  assert.equal(restore(ids, { ...attachments, room_id: "bad" }).attempt, null);
  for (const invalid of [[], [first, first], ["bad"], Array.from({ length: 8 }, () => newId())]) {
    assert.equal(restore(invalid).attempt, null);
  }
});

test("回执断开后按原号恢复，跨会话或改稿不复用请求", () => {
  const chat = accepted(receipt, attempt, null);
  const raw = JSON.stringify({ text: attempt.text, attempt });
  assert.deepEqual(restoreDraft(raw, null).attempt, attempt);
  assert.equal(restoreDraft(raw, chat).attempt, null);
  assert.deepEqual(restoreDraft(JSON.stringify({ text: "新消息", attempt }), null),
    { text: "新消息", endpoint: "", attempt: null });
  const existing = JSON.stringify({ text: attempt.text, attempt: { ...attempt, mode: "existing" } });
  assert.equal(restoreDraft(existing, chat).attempt?.client_request_id, attempt.client_request_id);
  assert.equal(restoreDraft(existing, { ...chat, chat_id: newId() }).attempt, null);
});

test("返回输入框只预选唯一模型，有多项时保留已有选择或等用户选择", () => {
  assert.equal(draftEndpoint([], "", null), "");
  assert.equal(draftEndpoint(["本机"], "", null), "本机");
  assert.equal(draftEndpoint(["本机", "远程"], "", null), "");
  assert.equal(draftEndpoint(["本机", "远程"], "远程", null), "远程");
  assert.equal(draftEndpoint(["甲"], "已删除", null), "已删除");
});

test("重试必须保留原端点，即使目录现在只有一个新模型", () => {
  assert.equal(draftEndpoint(["备用"], "", attempt), attempt.endpoint);
  assert.equal(draftEndpoint(["甲", "乙"], "甲", { ...attempt, mode: "existing" }), "甲");
});

test("草稿的模型随输入保留，打开历史会话忽略暂存的模型选择", () => {
  const chat = accepted(receipt, attempt, null);
  const saved = JSON.stringify({ text: "未发出", endpoint: "本机", attempt: null });
  assert.equal(restoreDraft(saved, null).endpoint, "本机");
  assert.equal(restoreDraft(saved, chat).endpoint, "");
});

test("私聊换模型的未发草稿核对原端点，发送中断后保留目标和原请求号", () => {
  const chat = accepted(receipt, attempt, null);
  const change: Send = { ...attempt, mode: "existing", expected_endpoint: chat.endpoint, endpoint: "备用" };
  const draft = { text: change.text, endpoint: change.endpoint, base: chat.endpoint };
  assert.equal(restoreDraft(JSON.stringify(draft), chat).endpoint, change.endpoint);
  assert.equal(restoreDraft(JSON.stringify(draft), { ...chat, endpoint: "其他" }).endpoint, "");
  const raw = JSON.stringify({ ...draft, attempt: change });
  const updated = accepted(receipt, change, chat);
  assert.equal(updated.endpoint, change.endpoint);
  assert.deepEqual(restoreDraft(raw, chat).attempt, change);
  assert.deepEqual(restoreDraft(raw, updated).attempt, change);
  assert.equal(restoreDraft(raw, { ...chat, chat_id: newId() }).attempt, null);
});

test("历史翻页按投递去重，正在生成的回复刷新时保留已加载的更早消息和游标", () => {
  const turn = (id: number, text = "") => ({ delivery_id: String(id), sequence: String(2n ** 53n + BigInt(id)), text });
  const recent = [turn(3), turn(4)];
  const previous = mergeHistory(recent, [turn(3), turn(2)], true, turn(3).sequence, turn(2).sequence);
  const reply = mergeHistory(previous.turns, [turn(4, "回复"), turn(5)], false, previous.before, turn(4).sequence);
  assert.deepEqual(reply.turns, [turn(2), turn(3), turn(4, "回复"), turn(5)]);
  assert.equal(reply.before, turn(2).sequence);
  const start = mergeHistory(reply.turns, [turn(1)], true, reply.before, null);
  assert.equal(start.before, null);
  assert.equal(mergeHistory(start.turns, recent, false, null, turn(3).sequence).before, null);
  assert.deepEqual(mergeHistory(start.turns, [turn(9)], false, null, turn(9).sequence),
    { turns: [turn(9)], before: turn(9).sequence });
});

test("拒绝缺少修订或归档状态不明确的对话记录", () => {
  const item = accepted(receipt, attempt, null);
  const page = (fields: object) => chatList({ name: "小九", items: [{ ...item, ...fields }], next_before: null });
  assert.throws(() => page({}));
  assert.throws(() => page({ revision: -1 }));
  assert.throws(() => page({ revision: 2, archived: "false" }));
  assert.equal(page({ revision: 2, archived: true }).items[0]?.archived, true);
});

test("成果分片按字节拼接，核对原始回执、分页方向和文件长度", async () => {
  const file = { file_id: newId(), name: "清单.md", delivery_id: receipt.delivery_id, size: 3 };
  const page = { workspace: "助手文件", skill: true, items: [file], next_before: null };
  const bytes = await readArtifact(file, async offset => ({
    ...page, data: offset ? "v6o=" : "5A==", next_offset: offset ? null : 1,
  }));
  assert.equal(new TextDecoder().decode(bytes), "俪");
  assert.throws(() => filePage({ ...page, next_before: 3 }, 3));
  for (const change of [{ data: "" }, { data: "5A==" }, { next_offset: 1 },
    { items: [{ ...file, delivery_id: newId() }] }, { items: [{ ...file, file_id: newId() }] }]) {
    await assert.rejects(readArtifact(file, async () => ({ ...page, data: "5L+q", next_offset: null, ...change })));
  }
});

test("草稿和首次重试保留已核对的目录身份与只读选择，切到历史不会带入", () => {
  const directory = { path: "/data/资料甲", write: false, token: "c".repeat(64) };
  const first = { ...attempt, directory };
  const saved = JSON.stringify({ text: attempt.text, directory, attempt: first });
  const draft = restoreDraft(saved, null);
  assert.deepEqual(draft.directory, directory);
  assert.deepEqual(draft.attempt, first);
  const existing = restoreDraft(saved, accepted(receipt, attempt, null));
  assert.equal(existing.directory, undefined);
  assert.equal(existing.attempt, null);
  assert.ok(!directoryGrant({ ...directory, write: 1 }));
  assert.ok(!directoryGrant({ ...directory, token: "" }));
});

test("原消息重试保留工作区修订，拒绝无法判定工作范围的返回值", () => {
  const chat = accepted(receipt, attempt, null);
  const send = { ...attempt, mode: "existing", workspace_revision: 4 };
  const draft = restoreDraft(JSON.stringify({ text: send.text, attempt: send }), chat);
  assert.deepEqual(draft.attempt, send);
  const data = { path: "/data/资料甲", name: "资料甲", revision: 4, available: true, access: "read" };
  assert.deepEqual(workspace(data), data);
  for (const invalid of [{ revision: -1 }, { revision: "4" }, { access: "default" },
    { access: "enabled" }, { available: null }, { path: "" }]) {
    assert.throws(() => workspace({ ...data, ...invalid }));
  }
});

test("目录选择按宿主能力出现，等待回复时隐藏选择和输入入口", async () => {
  const render = (native: boolean, waiting = false) => renderToString(createSSRApp({
    setup() {
      const host = native ? { pickDirectory() { assert.fail("渲染不得弹出对话框"); } } : {};
      const directories = usePersonalDirectories(host as ObserverHost, ref(null), ref(waiting), () => {});
      return directories.panel;
    },
  }));
  const web = await render(false);
  assert.match(web, /九夏所在机器上的目录/);
  assert.doesNotMatch(web, /选择文件夹/);
  const desktop = await render(true);
  assert.match(desktop, /选择文件夹/);
  assert.match(desktop, /手动输入目录/);
  assert.doesNotMatch(await render(true, true), /选择文件夹|手动输入目录/);
  assert.match(await render(true, true), /撤销会停止本对话正在执行的命令/);
});

test("状态栏只显示工作区路径和权限，不提供交互入口", async () => {
  const path = "/资料/会议记录/本周";
  for (const write of [false, true]) {
    const html = await renderToString(createSSRApp({
      setup() {
        const folders = usePersonalDirectories({} as ObserverHost, ref(null), ref(false), () => {});
        folders.draft.value = { path, token: "a".repeat(64), write };
        return () => folders.statusBar();
      },
    }));
    assert.match(html, /role="status" aria-label="当前工作区"/);
    assert.doesNotMatch(html, /button|aria-haspopup|切换工作区/);
    assert.ok(html.includes(">" + path + "<"));
    assert.ok(html.includes(write ? ">可修改<" : ">只读<"));
  }
});

test("没有模型时可直接连接，有模型时只显示菜单入口", async () => {
  const render = (models: string[], model = "") => renderToString(createSSRApp(PersonalModelMenu, { models, model }));
  const empty = await render([]);
  assert.match(empty, /连接模型/);
  assert.doesNotMatch(empty, /aria-haspopup/);
  for (const model of ["", "当前模型", "旧模型"]) {
    const html = await render(["当前模型", "备用模型"], model);
    assert.match(html, /aria-haspopup="menu"/);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /模型设置|连接模型/);
    assert.ok(html.includes(model === "旧模型" ? "旧模型（不可用）" : model || "选择模型"));
  }
});

test("私聊文件列表兼容旧服务，显示当前主机的命令限制", () => {
  const page = { workspace: "助手文件", skill: true, items: [], next_before: null };
  assert.equal(filePage(page).shellUnavailable, null);
  assert.equal(filePage({ ...page, shell_unavailable: "没有可用沙箱" }).shellUnavailable, "没有可用沙箱");
  assert.equal(filePage(page).powershellCompat, false);
  const compat = { ...page, shell_backend: "mxc-windows-pwsh-compat" };
  assert.equal(filePage(compat).powershellCompat, true);
  assert.equal(filePage({ ...compat, shell_unavailable: "已停用" }).powershellCompat, false);
  assert.equal(filePage({ ...page, shell_unavailable: "没有可用沙箱" }).shellUnavailable, "没有可用沙箱");
  assert.throws(() => filePage({ ...page, shell_unavailable: true }));
});

test("私聊只响应等待中的提问、命令和文件审批", () => {
  const input = { kind: "workspace_shell", request_id: "r", command: "pwd", cwd: "/work",
    read_roots: ["/work"], write_roots: [], expires_at: 1234, timeout_ms: 300000 } as const;
  const turn = { state: "paused", error: "WAITING_HUMAN_INPUT", human_input: input } as TurnData;
  assert.equal(personalInput(turn), input);
  assert.equal(personalInput({ ...turn, state: "completed" }), undefined);
  assert.equal(personalInput({ ...turn, error: "OTHER" }), undefined);
  assert.equal(personalInput({ ...turn, human_input: undefined }), undefined);
  const ask = { request_id: "r2", expires_at: 1234,
    questions: [{ id: "text", kind: "text", prompt: "需要什么格式？" }] } as const;
  assert.equal(personalInput({ ...turn, human_input: ask }), ask);
  assert.equal(personalInput({ ...turn, human_input: { ...ask, kind: "ask" } })?.request_id, "r2");
  assert.equal(personalInput({ ...turn, human_input: { ...input, kind: "operation_request",
    principal: "svc", operation: "run", effects: ["write"], target: "a", impact: "b",
    reason: "c", request_reason: "d" } }), undefined);
});

test("私聊答复按原请求提交，隔离过期、跨会话、换代、只读及审批混用", async t => {
  for (const [key, value] of [["document", new EventTarget()], ["window", globalThis]] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const chat = accepted(receipt, attempt, null);
  const current = ref(chat);
  const ask = { request_id: "one", expires_at: Math.floor(Date.now() / 1000) + 600,
    questions: [{ id: "title", kind: "text", prompt: "文件名？" }] } as const;
  const turn = { room_id: chat.room_id, agent_id: "a", instance_id: "i", generation: 1,
    state: "paused", error: "WAITING_HUMAN_INPUT", human_input: ask } as TurnData;
  const sent: unknown[] = [];
  const host = { async request(path: string, method: string, { body }: { body: unknown }) {
    if (path === "/api/project-room/respond") {
      assert.equal(method, "POST");
      sent.push(body);
      return { request_id: "one" };
    }
    return { project_id: chat.project_id, room_id: chat.room_id, title: "标题", read_only: false,
      human_input_enabled: true, turns: [], next_before: null };
  }} as unknown as ObserverHost;
  let history!: ReturnType<typeof usePersonalHistory>;
  await renderToString(createSSRApp({ setup() {
    history = usePersonalHistory(host, current);
    return () => null;
  }}));
  history.turns.value = [turn];
  await assert.rejects(history.respond(turn, null));
  history.canRespond.value = true;
  await assert.rejects(history.respond(turn, { approve: true }));
  await assert.rejects(history.respond({ ...turn, generation: 2 }, null));
  await assert.rejects(history.respond({ ...turn, human_input: { ...ask, request_id: "two" } }, null));
  current.value = { ...chat, room_id: newId() };
  await assert.rejects(history.respond(turn, null));
  current.value = { ...chat, archived: true };
  await assert.rejects(history.respond(turn, null));
  current.value = chat;
  history.turns.value = [{ ...turn, human_input: { ...ask, expires_at: 1 } }];
  await assert.rejects(history.respond(turn, null));
  history.turns.value = [turn];
  const answers = [{ id: "title", text: "记录" }];
  const pending = history.respond(turn, answers);
  await assert.rejects(history.respond(turn, null));
  await pending;
  history.turns.value = [turn];
  await history.respond(turn, null);
  assert.deepEqual(sent, [answers, null].map(answers => ({
    project_id: chat.project_id, room_id: chat.room_id, agent_id: "a", kind: "ask", request_id: "one", answers,
  })));
});

test("旧组合隐藏技能入口，面板能区分部分启用、不可用和未启用", async () => {
  const { skillPage, skillStatus } = await import("../../src/personal-skills.ts");
  const chats = { name: "小九", items: [], next_before: null };
  assert.equal(chatList(chats).skills, false);
  assert.equal(chatList({ ...chats, skills_enabled: true }).skills, true);
  const group = { key: "example", title: "报告", total: 2, descriptions: ["编写报告"], enabled: 1, ready: true, can_enable: true };
  const data = { revision: "one", items: [group] };
  assert.equal(skillStatus(skillPage(data).items[0]!), "已启用 1 / 2 项");
  assert.equal(skillStatus({ ...group, enabled: 0 }), "未启用");
  assert.equal(skillStatus({ ...group, ready: false }), "暂不可用");
  assert.equal(skillStatus({ ...group, enabled: 2 }), "已启用");
  assert.throws(() => skillPage({ ...data, revision: "" }));
  assert.throws(() => skillPage({ ...data, items: [group, group] }));
  assert.throws(() => skillPage({ ...data, items: [{ ...group, enabled: 3 }] }));
});

test("按完整路径分组，区分同名目录，保留空组、未迁移会话和撤权记录", () => {
  const a = accepted(receipt, attempt, null);
  const b = { ...a, chat_id: newId() }, c = { ...a, chat_id: newId() };
  const paths = new Map([[a.chat_id, "/甲/资料"], [b.chat_id, "off"]]);
  const directory = { path: "/乙/资料", token: "a".repeat(64), write: false };
  const presets = [{ directory, revision: 1 }];
  const groups = workspaceGroups([a, b, c], paths, presets, undefined, false);
  assert.deepEqual(groups.map(g => [g.label, g.items]), [
    ["助手文件", [c]], ["/乙/资料", []], ["/甲/资料", [a]], ["已撤销访问", [b]],
  ]);
  assert.deepEqual(workspaceGroups([a], paths, presets, undefined, true).map(g => g.key), ["/甲/资料"]);
});

test("工作区管理行显示搜索与当前排序筛选，旧组合隐藏新建工作区", async () => {
  const render = (supported: boolean) => renderToString(createSSRApp(PersonalToolbar, {
    order: "title", filter: "archive", query: "收据", supported,
  }));
  const html = await render(true);
  assert.match(html, /aria-label="搜索会话标题".*value="收据"/);
  assert.match(html, /排序会话 · 按标题排序/);
  assert.match(html, /筛选会话 · 已归档/);
  assert.match(html, /aria-label="新建工作区"/);
  assert.doesNotMatch(await render(false), /新建工作区/);
});

test("搜索临时展开匹配组，隐藏空组和草稿，清空后恢复折叠", async () => {
  const chat = { ...accepted(receipt, attempt, null), archived: true };
  const query = ref("你好");
  const sidebar = useWorkspaceSidebar({} as ObserverHost, ref(null), ref(null), () => assert.fail(), query);
  sidebar.supported.value = true;
  sidebar.folded.value.add("default");
  const render = () => renderToString(createSSRApp({
    render: () => sidebar.render([chat], "/甲/资料", false, () => assert.fail(), () => assert.fail()),
  }));
  const result = await render();
  assert.match(result, /已归档 · 你好/);
  assert.doesNotMatch(result, /资料|pc-blank/);
  query.value = "";
  const restored = await render();
  assert.doesNotMatch(restored, /已归档 · 你好/);
  assert.match(restored, /pc-blank/);
  assert.match(restored, /资料/);
});

test("侧栏按页读取归属和默认权限，分组浏览不发切换请求", async () => {
  const chat = accepted(receipt, attempt, null);
  const directory = { path: "/甲/资料", token: "a".repeat(64), write: true };
  const host = { async request(url: string, method: string, { body }: { body: { chat_ids: string[]; after: number } }) {
    assert.match(url, /personal-chat-workspaces$/);
    assert.equal(method, "POST");
    if (body.after === 0) {
      assert.deepEqual(body.chat_ids, [chat.chat_id]);
      return { groups: [{ chat_id: chat.chat_id, path: directory.path, revoked: false }], presets: [], next_after: 8 };
    }
    assert.equal(body.after, 8);
    return { groups: [], presets: [{ directory, revision: 1 }], next_after: null };
  } };
  const sidebar = useWorkspaceSidebar(host as unknown as ObserverHost, ref(chat), ref(false), () => assert.fail());
  await sidebar.load([chat], new AbortController().signal, true);
  assert.deepEqual(sidebar.preset(directory.path)?.directory, directory);
  const html = await renderToString(createSSRApp({
    render: () => sidebar.render([chat], undefined, false, () => assert.fail(), () => assert.fail()),
  }));
  assert.match(html, /在“资料”中新建会话/);
  assert.match(html, /管理本对话的工作区/);
  assert.match(html, /aria-current="true"/);
});

test("推理档位随草稿和原号重试恢复，不沿用其他端点的覆盖", () => {
  const chat = accepted(receipt, attempt, null);
  const choice = { reasoning_effort: "default", expected_reasoning_effort: "high" };
  const draft = { text: "续聊", base: chat.endpoint, endpoint: chat.endpoint, ...choice };
  assert.deepEqual(restoreDraft(JSON.stringify(draft), chat).reasoning, choice);
  assert.equal(restoreDraft(JSON.stringify(draft), { ...chat, endpoint: "另一个" }).reasoning, undefined);
  const retry = { ...attempt, mode: "existing", text: draft.text, ...choice };
  const restore = (a: object) => restoreDraft(JSON.stringify({ text: draft.text, attempt: a }), chat);
  assert.deepEqual(restore(retry).attempt, retry);
  const maximum = { ...retry, reasoning_effort: "max" };
  assert.deepEqual(restore(maximum).attempt, maximum);
  assert.equal(restore({ ...retry, reasoning_effort: "ultra" }).attempt, null);
  assert.equal(restore({ ...retry, expected_reasoning_effort: "default" }).attempt, null);
  assert.equal(restore({ ...retry, reasoning_effort: undefined }).attempt, null);
});

test("延迟返回的旧模型能力不会覆盖当前选择，关闭推理后仍可恢复默认", async () => {
  const scope = effectScope();
  const chat = ref(accepted(receipt, attempt, null));
  const model = ref(chat.value.endpoint);
  const pending = Promise.withResolvers<unknown>();
  let info = { supported: true, reasoning_effort: "high" };
  const api = { call: async (_action: string, args: Record<string, unknown>) =>
    args.endpoint === "旧模型" ? pending.promise : info };
  const reasoning = scope.run(() => usePersonalReasoning(api, chat, model,
    ref([model.value, "旧模型"]), () => {}))!;
  try {
    await nextTick();
    assert.deepEqual(reasoning.fields(), { reasoning_effort: "high", expected_reasoning_effort: "high" });
    assert.equal(reasoning.supported.value, true);
    model.value = "旧模型";
    await nextTick();
    assert.equal(reasoning.effort.value, "default");
    assert.equal(reasoning.supported.value, false);
    model.value = chat.value.endpoint;
    info = { supported: false, reasoning_effort: "high" };
    await nextTick();
    pending.resolve({ supported: true, reasoning_effort: "low" });
    await pending.promise;
    await nextTick();
    assert.equal(reasoning.effort.value, "high");
    reasoning.choose("low");
    assert.equal(reasoning.fields().reasoning_effort, "high");
    reasoning.choose("default");
    assert.deepEqual(reasoning.fields(), { reasoning_effort: "default", expected_reasoning_effort: "high" });
    assert.equal(reasoning.effort.value, "default");
    assert.equal(reasoning.supported.value, false);
  } finally { scope.stop(); }
});


test("模型与 Max 共用一个菜单按钮，未启用推理的端点只显示模型名", async () => {
  const props = { models: ["示例"], model: "示例" };
  const html = await renderToString(createSSRApp(PersonalModelMenu, { ...props, supported: true, effort: "max" }));
  assert.equal(html.match(/<button/g)?.length, 1);
  assert.match(html, /示例 · 推理强度 Max/);
  assert.doesNotMatch(html, /<select/);
  assert.doesNotMatch(await renderToString(createSSRApp(PersonalModelMenu, props)), /推理强度/);
});
