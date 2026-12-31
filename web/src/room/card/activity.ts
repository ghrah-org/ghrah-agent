// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { h } from "vue";
import { formatDuration, phaseText, type Phase, type Translate } from "./model.ts";
import { nodeError, nodeStatus, actionOf } from "./nodes.ts";
import type { ActionNode } from "./types.ts";

type Icon = "read" | "write" | "execute" | "tool" | "done" | "warn" | "wait" | "thinking" | "search";

export function actionIcon(icon: Icon, moving = false) {
  const line = (d: string, move = false) => h("path", { d, class: move ? "tc-motion" : undefined });
  const circle = (cx: number, cy: number, r: number) => h("circle", { cx, cy, r });
  const shapes = () => {
    switch (icon) {
      case "read": return [line("M5 3h9l5 5v13H5z M14 3v6h5 M9 12h6 M9 16h4"), line("M3 7h18", true)];
      case "write": return [line("M4 20h16"), line("M5 16l1-4 10-10 4 4-10 10-5 1z M14 4l4 4", true)];
      case "execute": return [line("M3 4h18v16H3z M7 9l3 3-3 3"), line("M13 15h4", true)];
      case "search": return [h("g", { class: "tc-motion" }, [circle(10, 10, 6), line("M15 15l5 5")])];
      case "tool": return [circle(12, 12, 3), line("M12 3a9 9 0 1 1-9 9", true)];
      case "thinking": return [5, 12, 19].map(cx => circle(cx, 12, 1.3));
      case "done": return [circle(12, 12, 9), line("M8 12l3 3 5-6")];
      case "warn": return [circle(12, 12, 9), line("M12 7v6m0 4h.01")];
      case "wait": return [circle(12, 12, 9), line("M12 6v6l4 2")];
    }
  };
  return h("svg", { class: ["tc-symbol", moving && "tc-moving"], "data-action": icon, "aria-hidden": "true",
    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8,
    "stroke-linejoin": "round", "stroke-linecap": "round" }, shapes());
}

export function toolIcon(node: ActionNode, moving = false) {
  const { kind, name } = actionOf(node);
  return actionIcon(name === "search_files" || name === "search_skills" ? "search" :
    kind === "read" || kind === "write" || kind === "execute" ? kind : "tool", moving);
}

/** 只使用当前轮次的公开状态。没有正文快照时不推断模型是否正在思考。 */
export function directProgress(
  phase: Phase,
  nodes: readonly ActionNode[],
  preview: string | undefined,
  t: Translate,
  waitingLabel?: string | null,
) {
  const running = nodes.filter(n => nodeStatus(n) === "running");
  const active = phase.kind === "acting" && running[0];
  const queued = nodes.find(n => nodeStatus(n) === "queued");
  const completed = nodes.filter(n => nodeStatus(n) === "completed");
  const errors = nodes.filter(n => ["unknown", "failed"].includes(nodeStatus(n) ?? ""));
  const interrupted = ["aborted", "interrupted", "failed", "rolled_back"].includes(phase.kind);
  const draft = (phase.kind === "drafting" || phase.kind === "generating") ? preview : undefined;
  let label = phaseText(phase, t);
  if (active) {
    if (running.length > 1) {
      label = nodes.length > running.length
        ? `正在执行 ${running.length} 个工具（共 ${nodes.length} 步）`
        : "正在执行 " + running.length + " 个工具";
    } else {
      const idx = nodes.indexOf(active);
      const target = typeof active.metadata.step_target === "string" && active.metadata.step_target
        ? " · " + active.metadata.step_target : "";
      const step = nodes.length > 1 ? `（第 ${idx + 1}/${nodes.length} 步）` : "";
      label = "正在" + actionOf(active).label + target + step;
    }
  } else if (phase.kind === "done" && nodes.length) label = nodes.length + " 次工具调用";
  else if (phase.kind === "aborted") label = "已停止回复";
  else if (phase.kind === "waiting_human_input") {
    if (phase.awaitingAnswer) {
      label = "等待答复";
    } else {
      const pendingTool = running[0] ?? queued;
      label = waitingLabel ? "等待确认 · " + waitingLabel
        : pendingTool ? "等待确认 · " + actionOf(pendingTool).label : "等待确认";
    }
  } else if (draft) label = "正在回复";
  else if (phase.kind === "generating" || phase.kind === "thinking") {
    if (queued) {
      label = completed.length > 0
        ? `已完成 ${completed.length} 步 · 等待${actionOf(queued).label}`
        : "工具等待执行 · " + actionOf(queued).label;
    } else if (completed.length > 0) {
      const last = completed.at(-1)!;
      label = `已完成 ${completed.length} 步（${actionOf(last).label}）· ${phase.kind === "thinking" ? "思考中" : "等待模型响应"}`;
    } else if (phase.kind === "generating") {
      label = "等待模型响应";
    }
  }
  const icon = active ? toolIcon(active, true) : phase.kind === "thinking" ? actionIcon("thinking", true)
    : actionIcon(interrupted ? "warn" : phase.kind === "done" ? "done" : "wait");
  const trail = nodes.length > 1 && !interrupted ? nodes.slice(-5).map(node => {
    const status = nodeStatus(node);
    const title = actionOf(node).label + (status ? " · " + t("room.node.status." + status) : "");
    return h("span", { key: node.id, title, "data-status": status }, toolIcon(node));
  }) : [];
  const unknown = errors.filter(n => nodeStatus(n) === "unknown").length;
  const failed = errors.filter(n => nodeStatus(n) === "failed");
  const firstFailReason = failed.length === 1 ? nodeError(failed[0]) : null;
  const issues = [
    unknown && (unknown + " 项结果未知"),
    failed.length && (firstFailReason ? `${failed.length} 项失败（${firstFailReason}）` : `${failed.length} 项失败`),
  ];
  const draftIcon = h("span", { class: "tc-live-dot", "aria-hidden": "true" });
  return { label, icon: draft ? draftIcon : icon, draft, issues: issues.filter(Boolean).join(" · "), trail };
}

export function progressLine(
  state: ReturnType<typeof directProgress>, elapsed: number | null,
  expand?: { expanded: boolean; bodyId: string; toggle(): void },
) {
  return h("div", { class: "tc-progress" }, [
    h("span", { class: "tc-current", role: "status" }, [state.icon, state.label]),
    !expand?.expanded && state.trail.length > 0 &&
      h("span", { class: "tc-trail", "aria-hidden": "true" }, state.trail),
    state.issues && h("span", { class: "tc-problem" }, state.issues),
    elapsed !== null && h("span", { class: "tc-elapsed" }, formatDuration(elapsed)),
    expand && h("button", { class: "tc-process", type: "button", onClick: expand.toggle,
      "aria-expanded": expand.expanded, "aria-controls": expand.bodyId },
      [expand.expanded ? "收起过程" : "查看过程", h("span", { "aria-hidden": "true" }, "⌄")]),
  ]);
}
