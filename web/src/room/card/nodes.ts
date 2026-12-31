// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
//
// SPDX-License-Identifier: Apache-2.0

import type { ActionNode } from "./types.ts";

type ActionChainAbilityClass = "write" | "read" | "converse" | "unknown";
export type AbilityClass =
  ActionChainAbilityClass | "think" | "execute" | "tool" | "spawn" | "compact";
export type NodeClass = AbilityClass | "diagnose";

const managed = new Map<string, [string, AbilityClass, string]>([
  ["list_directory", ["ghrah.fs", "read", "浏览目录"]],
  ["search_files", ["ghrah.fs", "read", "查找文件"]],
  ["read_file", ["ghrah.fs", "read", "读取文件"]],
  ["write_file", ["ghrah.fs", "write", "写入文件"]],
  ["edit_file", ["ghrah.fs", "write", "编辑文件"]],
  ["move_file", ["ghrah.fs", "write", "移动文件"]],
  ["delete_file", ["ghrah.fs", "write", "删除文件"]],
  ["search_skills", ["ghrah.skill", "read", "搜索技能"]],
  ["load_skill", ["ghrah.skill", "read", "加载技能"]],
  ["execute_command", ["ghrah.shell", "execute", "执行命令"]],
  ["ask", ["ghrah.human_input", "tool", "向你提问"]],
  ["read_payload", ["ghrah.core", "read", "读取折叠正文"]],
]);

/** 有能力引用时以绑定为准。旧历史只匹配已知的完整工具名。 */
export function managedAction(name: string, target?: { package: string; member: string } | null) {
  // load_skill 的目标是被加载的 Skill 本身。转发调用的目标才是待执行工具。
  if (name === "load_skill") return name;
  const key = target ? target.member : name;
  const tool = managed.get(key);
  return tool && (!target || target.package === tool[0]) ? key : "";
}

export function actionOf(node: ActionNode) {
  const name = typeof node.metadata.action === "string" ? node.metadata.action : node.ability_names[0] ?? "";
  const tool = managed.get(name);
  return { name, kind: tool?.[1] ?? "tool", label: tool?.[2] ?? "调用工具" };
}

function classifyAbilityName(name: string): ActionChainAbilityClass {
  const n = name.toLowerCase();
  if (
    n.startsWith("write_") ||
    n.startsWith("edit_") ||
    n.startsWith("delete_") ||
    n.startsWith("move_") ||
    n.startsWith("apply_patch")
  ) {
    return "write";
  }
  if (
    n.startsWith("read_") ||
    n.startsWith("list_") ||
    n.startsWith("query_") ||
    n.startsWith("search")
  ) {
    return "read";
  }
  if (
    n === "conversation" ||
    n.startsWith("send_") ||
    n.startsWith("broadcast_")
  ) {
    return "converse";
  }
  return "unknown";
}

function classifyNodeAbilityName(name: string): AbilityClass {
  const member = (name.split(".").at(-1) ?? name).toLowerCase();
  const existing = classifyAbilityName(member);
  if (existing !== "unknown") return existing;

  if (/^(think|reason|plan)(_|$)/.test(member)) return "think";
  if (/^(execute|run|shell|command)(_|$)/.test(member)) return "execute";
  if (/^(spawn_agent|delegate)(_|$)/.test(member)) return "spawn";
  if (/^(mcp|tool)_/.test(member)) return "tool";
  if (member === "send" || member === "agent_response") return "converse";

  return "unknown";
}

const PRIORITY: Record<AbilityClass, number> = {
  compact: 8,
  write: 7,
  execute: 6,
  spawn: 5,
  read: 4,
  converse: 3,
  think: 2,
  tool: 1,
  unknown: 0,
};

export function nodeClass(node: ActionNode): NodeClass {
  if (node.metadata.node_kind === "incomplete") return "diagnose";
  if (isCompactNode(node)) return "compact";
  if (node.metadata.node_kind === "managed_tool") return actionOf(node).kind;
  let best: AbilityClass = "unknown";
  for (const name of node.ability_names) {
    const cls = classifyNodeAbilityName(name);
    if (PRIORITY[cls] > PRIORITY[best]) best = cls;
  }
  return best;
}

export function chainToken(cls: NodeClass): string {
  if (cls === "diagnose") return "var(--chain-error)";
  return `var(--chain-${cls === "execute" ? "tool" : cls})`;
}

export function nodeError(node: ActionNode | undefined): string | null {
  const error = node?.metadata.error;
  if (typeof error === "string" && error.trim()) return error;
  const reason = node?.metadata.incomplete_reason;
  return typeof reason === "string" && reason.trim() ? reason : null;
}

export type NodeStatus = "queued" | "running" | "completed" | "failed" | "skipped" | "unknown";
const nodeStatuses: ReadonlySet<unknown> = new Set<NodeStatus>([
  "queued", "running", "completed", "failed", "skipped", "unknown",
]);

export function isNodeStatus(value: unknown): value is NodeStatus {
  return nodeStatuses.has(value);
}

export function nodeStatus(node: ActionNode): NodeStatus | undefined {
  if (node.metadata.node_kind === "incomplete") return "failed";
  const explicit = node.metadata.status;
  if (isNodeStatus(explicit)) return explicit;
  if (
    nodeError(node) ||
    node.action_results.some(
      (result) => result.action_result?.outcome === "failure",
    )
  )
    return "failed";
}

export function isCompactNode(node: ActionNode | null | undefined): boolean {
  return node?.is_snapshot === true || node?.metadata.node_kind === "compact";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function range(value: unknown): readonly [string, string] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const start = text(value[0]);
  const end = text(value[1]);
  return start === null || end === null ? null : [start, end];
}

export function compactMetrics(node: ActionNode) {
  const metadata = node.metadata;
  return {
    tokensBefore: count(metadata.tokens_before),
    tokensAfter: count(metadata.tokens_after),
    triggerSource: text(metadata.trigger_source),
    postCheck: text(metadata.post_check),
    summarizedRange: range(metadata.summarized_range),
    keptRecentNodes: count(metadata.kept_recent_nodes),
  };
}

export function compactWarnings(node: ActionNode) {
  const metadata = node.metadata;
  return {
    degraded: metadata.degraded === true,
    overBudget: metadata.post_check === "over_budget",
    truncatedSummaryInput: metadata.truncated_summary_input === true,
  };
}
