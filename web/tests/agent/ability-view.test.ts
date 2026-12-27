import assert from "node:assert/strict";
import test from "node:test";
import type { AgentAbility } from "../../src/agent-manager-client.ts";
import {
  abilityCounts, abilityKindLabel, abilityLeaf, abilityMatches, abilityMonogram, abilityProblem, memberEditState,
} from "../../src/agent-ability-view.ts";

function ability(member: string, changes: Partial<AgentAbility> = {}): AgentAbility {
  return {
    ref: { package: "ghrah.core", version: "0.4.0", member: `ghrah.core.${member}` },
    description: "说明", kind: "operation", visible: true, bind: false, available: true,
    problem: null, versions: ["0.4.0"], bindings: [], ...changes,
  };
}

test("成员概览区分已授权、未授权、可见与异常", () => {
  const rows = [
    ability("read_file", { bind: true, bindings: ["read_note"] }),
    ability("write_file", { visible: false, problem: "实现缺失", available: false, bind: true }),
    ability("search_files"),
  ];
  assert.deepEqual(abilityCounts(rows), { total: 3, bound: 2, unbound: 1, visible: 2, attention: 1 });
});

test("状态筛选与搜索覆盖完整成员名、说明、调用名和异常原因", () => {
  const bound = ability("read_file", { bind: true, bindings: ["read_note"] });
  const missing = ability("write_file", { problem: "端口未登记", available: false });
  assert.equal(abilityMatches(bound, "bound", ""), true);
  assert.equal(abilityMatches(bound, "unbound", ""), false);
  assert.equal(abilityMatches(missing, "attention", ""), true);
  assert.equal(abilityMatches(bound, "all", "GHRAH.CORE.READ"), true);
  assert.equal(abilityMatches(bound, "all", "read_note"), true);
  assert.equal(abilityMatches(missing, "all", "端口"), true);
  assert.equal(abilityMatches(bound, "all", "不存在"), false);
});

test("成员标题、包标识和类型标签保持稳定", () => {
  assert.equal(abilityLeaf("ghrah.core.read_file"), "read_file");
  assert.equal(abilityLeaf("plain"), "plain");
  assert.equal(abilityMonogram("ghrah.core"), "C");
  assert.equal(abilityMonogram("ghrah.ability-builder"), "A");
  assert.equal(abilityKindLabel("operation"), "工具");
  assert.equal(abilityKindLabel("skill"), "技能");
  assert.equal(abilityKindLabel("mcp"), "MCP");
});

test("服务明确拒绝授予时可搜索原因，保留原有授权和具体错误", () => {
  const blocked = ability("write_file", { grantable: false, bind: true });
  const legacy = ability("read_file", { available: false });
  const detail = ability("search_files", { grantable: false, problem: "版本已卸载" });
  assert.equal(abilityProblem(detail), "版本已卸载");
  assert.equal(abilityMatches(blocked, "attention", "暂不可授予"), true);
  assert.equal(abilityMatches(blocked, "bound", ""), true);
  assert.equal(abilityMatches(legacy, "attention", ""), false);
  assert.equal(abilityCounts([blocked, legacy, detail]).attention, 2);
});

test("旧列表在读取失败时禁止写入，未读完时不能整表替换", () => {
  for (const cursor of [null, "下一页"]) {
    const failed = memberEditState("读取失败", cursor);
    assert.equal(failed.edit, false);
    assert.equal(failed.replace, false);
    assert.match(failed.hint, /刷新能力/);
  }
  const partial = memberEditState("", "下一页");
  assert.equal(partial.edit, true);
  assert.equal(partial.replace, false);
  assert.deepEqual(memberEditState("", null), { edit: true, replace: true, hint: "" });
});
