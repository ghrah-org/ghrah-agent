// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost, ObserverJson } from "@ghrah/observer-web/host";
import { computed, h, onUnmounted, reactive, ref, watch, type Ref } from "vue";
import type { Chat } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";
import type { TurnData } from "./room/turn-data.ts";

export const DESKTOP_CONTEXT_BEGIN = "[[OBSERVER_DESKTOP_CONTEXT]]";
export const DESKTOP_CONTEXT_END = "[[/OBSERVER_DESKTOP_CONTEXT]]";
const PLAN_HEADER = "[[OBSERVER_PLAN_V1]]";
const INVALID_PLAN = "[[OBSERVER_INVALID_PLAN]]";

export interface DesktopTakeoverStep {
  readonly target: string;
  readonly action: string;
  readonly args: Readonly<Record<string, ObserverJson>>;
  readonly reason: string;
}

export interface DesktopTakeoverPlan {
  readonly id: string;
  readonly summary: string;
  readonly continueAfter: boolean;
  readonly steps: readonly DesktopTakeoverStep[];
}

export interface DesktopStepExecution {
  readonly index: number;
  readonly target: string;
  readonly action: string;
  readonly args: Readonly<Record<string, ObserverJson>>;
  readonly reason: string;
  readonly risk: "read" | "write" | "destructive";
  readonly status: "pending" | "running" | "done" | "failed" | "skipped" | "undone";
  readonly summary: string;
  readonly data?: ObserverJson;
  readonly canUndo: boolean;
}

export interface DesktopPlanState {
  readonly planId: string;
  readonly turnId: string;
  readonly status: "pending" | "running" | "executed" | "partial" | "failed" | "rejected" | "undone";
  readonly summary: string;
  readonly steps: readonly DesktopStepExecution[];
}

export interface ParsedDesktopReply {
  readonly prose: string;
  readonly plan: DesktopTakeoverPlan | null;
  readonly parseError: string | null;
}

export interface DesktopTakeoverController {
  readonly isRunning: boolean;
  readonly runningPlanId: string | null;
  shouldAttachContext(text: string, options?: { readonly followup?: boolean }): boolean;
  buildContextPreamble(): string;
  parseReply(replyText: string, planKeyPrefix: string): ParsedDesktopReply;
  humanizeStep(step: Pick<DesktopTakeoverStep, "target" | "action" | "reason">): {
    readonly appLabel: string;
    readonly actionLabel: string;
  };
  ensurePlanState(plan: DesktopTakeoverPlan, turnId: string): DesktopPlanState;
  runPlan(plan: DesktopTakeoverPlan, turnId: string, onlyIndex?: number): Promise<DesktopPlanState>;
  rejectPlan(plan: DesktopTakeoverPlan, turnId: string): Promise<void>;
  undoPlan(planId: string): Promise<void>;
  canUndo(planId: string): boolean;
  stop(): void;
  loadAudit(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function resolveTakeover(host: ObserverHost): DesktopTakeoverController | null {
  const desktop = host.desktop as (ObserverHost["desktop"] & { readonly takeover?: unknown }) | undefined;
  const candidate = desktop?.takeover;
  if (!object(candidate)) return null;
  if (typeof candidate.shouldAttachContext !== "function"
    || typeof candidate.buildContextPreamble !== "function"
    || typeof candidate.parseReply !== "function"
    || typeof candidate.runPlan !== "function"
    || typeof candidate.rejectPlan !== "function"
    || typeof candidate.subscribe !== "function") {
    return null;
  }
  return candidate as unknown as DesktopTakeoverController;
}

/** 剥离附在用户消息末尾的桌面实时上下文块，保持展示和草稿整洁。 */
export function stripDesktopContext(raw: string): {
  readonly userText: string;
  readonly hasContext: boolean;
  readonly observation: boolean;
} {
  const start = raw.indexOf(DESKTOP_CONTEXT_BEGIN);
  const end = raw.indexOf(DESKTOP_CONTEXT_END);
  if (start === -1 || end === -1 || end < start) {
    return {
      userText: raw,
      hasContext: false,
      observation: raw.startsWith("[桌面执行回执]"),
    };
  }
  const userText = (raw.slice(0, start) + raw.slice(end + DESKTOP_CONTEXT_END.length)).trim();
  return {
    userText,
    hasContext: true,
    observation: userText.startsWith("[桌面执行回执]"),
  };
}

/** 隐藏流式阶段尚未闭合的桌面计划头或 JSON 围栏，避免界面闪烁原始协议文本。 */
export function sanitizeDesktopPreview(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (raw.startsWith(PLAN_HEADER)) {
    const boundary = raw.indexOf("\n");
    return boundary < 0 ? "" : raw.slice(boundary + 1);
  }
  if (raw.trim() === INVALID_PLAN) return "";
  let cleaned = raw.replace(/```desktop-actions?[ \t]*\r?\n[\s\S]*?```/gi, "");
  const openIdx = cleaned.search(/(?:^|\r?\n)[ \t]*```desktop-actions?\b/i);
  if (openIdx !== -1) cleaned = cleaned.slice(0, openIdx);
  return cleaned.trimEnd();
}

export function needsDesktopFollowup(plan: DesktopTakeoverPlan, result: DesktopPlanState): boolean {
  const last = result.steps.at(-1);
  return plan.continueAfter && result.status === "executed" && last?.status === "done"
    && (last.risk === "read" || last.action === "read_document" || last.action === "read_widgets")
    && last.data != null;
}

export function formatFollowupReceipt(result: DesktopPlanState): string {
  const last = result.steps.at(-1)!;
  const serialized = JSON.stringify(last.data);
  const clipped = serialized.length > 600 ? serialized.slice(0, 600) + "（已截断）" : serialized;
  return `[桌面执行回执] ${last.target}.${last.action} ${last.summary}\n${clipped}\n根据读取结果继续回答或操作，勿重复已完成步骤。`;
}

/** 在缺少桌面宿主桥（例如独立网页回看历史）时，仍可读出纯文本与摘要，不暴露原始协议头。 */
export function fallbackParseDesktopReply(replyText: string): ParsedDesktopReply {
  if (replyText.trim() === INVALID_PLAN) {
    return { prose: "", plan: null, parseError: "桌面动作参数无效，未执行任何操作。" };
  }
  if (replyText.startsWith(PLAN_HEADER)) {
    const boundary = replyText.indexOf("\n");
    const rawJson = replyText.slice(PLAN_HEADER.length, boundary < 0 ? undefined : boundary);
    const draft = boundary >= 0 ? replyText.slice(boundary + 1).trim() : "";
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (object(parsed) && Array.isArray(parsed.steps)) {
        const summary = typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim() : `桌面操作计划（${parsed.steps.length} 步）`;
        return { prose: draft || summary, plan: null, parseError: null };
      }
    } catch { /* 忽略无法解析的历史计划头。 */ }
    return { prose: draft || "桌面操作计划", plan: null, parseError: null };
  }
  return { prose: replyText, plan: null, parseError: null };
}

const statusLabels: Readonly<Record<DesktopPlanState["status"], string>> = {
  pending: "待确认",
  running: "执行中",
  executed: "已执行",
  partial: "部分完成",
  failed: "执行失败",
  rejected: "已拒绝",
  undone: "已撤销",
};

function formatStepArgs(args: Readonly<Record<string, ObserverJson>>): string {
  const entries = Object.entries(args).filter(([key]) => key !== "text");
  if (!entries.length) return "";
  return entries.map(([key, val]) => `${key}: ${typeof val === "object" ? JSON.stringify(val) : String(val)}`).join(" · ");
}

export function usePersonalDesktop(host: ObserverHost, current: Ref<Chat | null>) {
  const controller = resolveTakeover(host);
  const revision = ref(0);
  const expanded = reactive(new Set<string>());
  const followupRounds = new Map<string, number>();

  let unsubscribe: (() => void) | undefined;
  if (controller) {
    unsubscribe = controller.subscribe(() => { revision.value += 1; });
    void controller.loadAudit();
  }
  onUnmounted(() => unsubscribe?.());
  watch(() => current.value?.chat_id, () => {
    expanded.clear();
  });

  const running = computed(() => {
    void revision.value;
    return Boolean(controller?.isRunning);
  });

  function attachContextIfNeeded(rawText: string, followup = false): string {
    if (!controller) return rawText;
    if (!controller.shouldAttachContext(rawText, { followup })) return rawText;
    const preamble = controller.buildContextPreamble();
    if (!preamble) return rawText;
    return rawText.trim() ? `${rawText}\n${preamble}` : preamble;
  }

  function parseTurnReply(chat: Chat | null, turn: TurnData): ParsedDesktopReply | null {
    const raw = turn.reply?.text;
    if (!raw) return null;
    if (!controller || !chat) return fallbackParseDesktopReply(raw);
    return controller.parseReply(raw, `${chat.chat_id}:${turn.delivery_id}`);
  }

  function hasPendingPlan(chat: Chat | null, turns: readonly TurnData[]): boolean {
    void revision.value;
    if (!controller || !chat) return false;
    if (controller.isRunning) return true;
    const latest = turns.at(-1);
    if (!latest || latest.state !== "completed" || !latest.reply?.text) return false;
    const parsed = parseTurnReply(chat, latest);
    if (!parsed?.plan) return false;
    const state = controller.ensurePlanState(parsed.plan, latest.turn_id ?? latest.delivery_id);
    return state.status === "pending" || state.status === "running";
  }

  function renderPlanCard(
    plan: DesktopTakeoverPlan,
    turn: TurnData,
    opts: {
      readonly disabled: boolean;
      readonly readOnly: boolean;
      readonly onRun: (plan: DesktopTakeoverPlan, turn: TurnData, index?: number) => void;
      readonly onReject: (plan: DesktopTakeoverPlan, turn: TurnData) => void;
      readonly onUndo: (planId: string) => void;
      readonly onStop: () => void;
    },
  ) {
    void revision.value;
    if (!controller) return null;
    const turnKey = turn.turn_id ?? turn.delivery_id;
    const state = controller.ensurePlanState(plan, turnKey);
    const isRunning = controller.runningPlanId === plan.id || state.status === "running";
    const settled = ["executed", "rejected", "undone"].includes(state.status);
    const canUndo = !isRunning && controller.canUndo(plan.id);
    const canRun = !opts.readOnly && !opts.disabled && !controller.isRunning
      && ["pending", "partial", "failed"].includes(state.status)
      && state.steps.some((s) => s.status === "pending" || s.status === "failed");
    const isOpen = !settled || expanded.has(plan.id);
    const toggle = () => {
      if (expanded.has(plan.id)) expanded.delete(plan.id);
      else expanded.add(plan.id);
    };
    const partialUndo = state.steps.some((s) => s.status === "done" && !s.canUndo && s.risk !== "read");
    const statusLabel = state.status === "undone" && partialUndo ? "已撤销（部分保留）" : statusLabels[state.status];
    const headline = state.status === "executed"
      ? (state.steps.map((s) => s.summary).filter(Boolean).join(" · ") || plan.summary)
      : plan.summary;

    return h("section", {
      class: ["pc-desktop-plan", `is-${state.status}`],
      role: "region",
      "aria-label": "桌面操作计划",
      "data-plan-id": plan.id,
      "data-plan-status": state.status,
    }, [
      h("div", { class: "pc-desktop-plan-head" }, [
        h("strong", headline),
        h("span", { class: "pc-desktop-plan-status", role: "status" }, statusLabel),
        settled && h("button", {
          type: "button", class: "pc-desktop-plan-toggle",
          "aria-expanded": isOpen, onClick: toggle,
        }, isOpen ? "收起步骤" : "查看步骤"),
      ]),
      isOpen && h("ol", { class: "pc-desktop-plan-steps" }, state.steps.map((step, i) => {
        const { appLabel, actionLabel } = controller.humanizeStep(step);
        const args = plan.steps[i]?.args ?? {};
        const textArg = typeof args.text === "string" ? args.text : "";
        const argSummary = formatStepArgs(args);
        return h("li", { key: i, class: ["pc-desktop-step", `is-${step.status}`] }, [
          h("div", { class: "pc-desktop-step-main" }, [
            h("span", { class: "pc-desktop-step-title" }, `${appLabel} · ${actionLabel}`),
            argSummary && h("code", { class: "pc-desktop-step-args" }, argSummary),
            (step.summary || step.reason) && h("small", step.summary || step.reason),
            textArg && h("details", { class: "pc-desktop-step-text", open: state.status === "pending" }, [
              h("summary", `查看写入正文（${textArg.length} 字）`),
              h("pre", textArg),
            ]),
            step.risk === "destructive" && state.status === "pending" && h("small", { class: "pc-desktop-risk" }, "敏感操作，请确认影响范围"),
          ]),
          canRun && state.steps.length > 1 && step.status === "pending" && h("button", {
            type: "button", class: "pc-desktop-step-btn",
            onClick: () => opts.onRun(plan, turn, step.index),
          }, "单步执行"),
        ]);
      })),
      (canRun || state.status === "pending" || isRunning || canUndo) && h("footer", { class: "pc-desktop-plan-actions" }, [
        canRun && h("button", {
          type: "button", class: "pc-send",
          onClick: () => opts.onRun(plan, turn),
        }, state.status === "pending" ? "批准并执行" : "继续执行"),
        state.status === "pending" && !opts.readOnly && h("button", {
          type: "button", disabled: opts.disabled || isRunning,
          onClick: () => opts.onReject(plan, turn),
        }, "拒绝"),
        isRunning && h("button", {
          type: "button", onClick: opts.onStop,
        }, "停止操作"),
        canUndo && h("button", {
          type: "button", disabled: opts.disabled,
          onClick: () => opts.onUndo(plan.id),
        }, partialUndo ? "撤销可恢复操作" : "撤销操作"),
      ]),
    ]);
  }

  return {
    available: Boolean(controller),
    controller,
    running,
    followupRounds,
    attachContextIfNeeded,
    parseTurnReply,
    hasPendingPlan,
    renderPlanCard,
  };
}
