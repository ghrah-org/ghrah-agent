import assert from "node:assert/strict";
import test from "node:test";
import type { ManagementApi } from "../../src/api.ts";
import { agentManagerApi } from "../../src/agent-manager-client.ts";

test("实例成员池解析嵌套引用并保留版本、可见和绑定状态", async () => {
  const response = {
    revision: "member-revision",
    items: [{
      admin_denied: true,
      ref: { package: "ghrah.core", version: "0.2.0", member: "ghrah.core.describe_tool" },
      description: "读取工具定义", kind: "operation", visible: true, bind: false,
      available: true, problem: null, versions: ["0.2.0", "0.1.0"], bindings: [],
    }],
    next_cursor: null,
  };
  const api = {
    call: async () => response,
  } as unknown as ManagementApi;
  const result = await agentManagerApi(api).abilities({
    project_id: "project", agent_id: "agent",
  }, null, new AbortController().signal);
  assert.equal(result.revision, "member-revision");
  assert.equal(result.items[0]?.adminDenied, true);
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.items[0]?.ref, response.items[0]?.ref);
  assert.equal(result.items[0]?.visible, true);
  assert.equal(result.items[0]?.bind, false);
  assert.deepEqual(result.items[0]?.versions, ["0.2.0", "0.1.0"]);
  assert.equal(result.items[0]?.problem, null);
  assert.equal(result.items[0]?.grantable, undefined);
});

test("授予资格独立于工具名绑定和模板候选状态", async () => {
  const api = { call: async () => ({
    items: [false, true].map((grantable, index) => ({
      ref: { package: "ghrah.fs", version: "0.2.0", member: ["read_file", "search_files"][index] },
      description: "", kind: "operation", visible: true, bind: false, grantable,
      available: false, bindable: false, problem: null, versions: ["0.2.0"], bindings: [],
    })), next_cursor: null,
  }) } as unknown as ManagementApi;
  const result = await agentManagerApi(api).abilities({
    project_id: "project", agent_id: "agent",
  }, null, new AbortController().signal);
  assert.deepEqual(result.items.map((item) => item.grantable), [false, true]);
});

test("实例成员池保留缺失实现原因供页面列出", async () => {
  const response = {
    items: [{
      ref: { package: "ghrah.core", version: "0.2.0", member: "ghrah.core.describe_tool" },
      description: "读取工具定义", kind: "operation", visible: true, bind: true,
      available: false, problem: "可执行实现未装配", versions: ["0.2.0"], bindings: [],
    }],
    next_cursor: null,
  };
  const api = { call: async () => response } as unknown as ManagementApi;
  const result = await agentManagerApi(api).abilities({
    project_id: "project", agent_id: "agent",
  }, null, new AbortController().signal);
  assert.equal(result.items[0]?.bind, true);
  assert.equal(result.items[0]?.available, false);
  assert.equal(result.items[0]?.problem, "可执行实现未装配");
});

test("按需技能显示为已授权，整表编辑保留未绑定和按需读取", async () => {
  const { abilityCounts, abilityMatches, memberInput } = await import("../../src/agent-ability-view.ts");
  const ref = { package: "a.b", version: "1.0.0", member: "a.b.guide" };
  const api = { call: async () => ({
    items: [{ ref, description: "", kind: "skill", visible: true, bind: false, allowed: true,
      available: true, problem: null, versions: ["1.0.0"], bindings: [] }], next_cursor: null,
  }) } as unknown as ManagementApi;
  const page = await agentManagerApi(api).abilities({
    project_id: "project", agent_id: "agent",
  }, null, new AbortController().signal);
  const item = page.items[0]!;
  assert.equal(abilityCounts(page.items).bound, 1);
  assert.equal(abilityMatches(item, "bound", "guide"), true);
  assert.equal(abilityMatches(item, "unbound", ""), false);
  assert.deepEqual(memberInput(item), { ref, visible: true, bind: false, allowed: true });
  assert.deepEqual(memberInput({ ...item, allowed: false }), { ref, visible: true, bind: false });
});
