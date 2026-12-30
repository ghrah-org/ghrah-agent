// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ActionNode, RoomActivity, TranscriptEntryView, TurnCardView } from "./room-card.ts";
import { turnControlErrors } from "./turn-controls.ts";
import { managedAction } from "./card/nodes.ts";
import type { Draft } from "./previews.ts";
import type { ModelStep } from "./card/types.ts";
import type { TurnData } from "./turn-data.ts";

function entry(
  entry_id: string, author: string, author_type: "human" | "agent", content: string, timestamp: number,
): TranscriptEntryView {
  return { entry_id, author, author_type, content, timestamp, targets: [], deliveries: [] };
}

export const modelErrors: Readonly<Record<string, string>> = {
  MODEL_EFFORT_UNSUPPORTED: "模型拒绝了所选推理强度。请在模型菜单中换档或恢复默认后重新发送。",
  MODEL_IMAGE_UNSUPPORTED: "当前模型不支持图像输入",
  MODEL_FILE_UNSUPPORTED: "当前模型只能读取不超过 64 KiB 的 UTF-8 文本附件",
  MODEL_ATTACHMENT_UNSUPPORTED: "当前模型运行方式不支持附件",
  MODEL_ATTACHMENT_UNAVAILABLE: "附件读取失败",
};

const toolErrors: Readonly<Record<string, string>> = {
  ABILITY_DENIED: "工具授权不可用",
  ACCESS_DENIED: "路径或工具授权不可用",
  APPROVAL_DENIED: "审批已拒绝",
  APPROVAL_EXPIRED: "审批已到期",
  INVALID_TOOL_ARGUMENTS: "工具参数无效",
  TOOL_INTERRUPTED: "工具调用中断",
  TOOL_EFFECT_UNKNOWN: "工具执行结果待确认",
  WORKSPACE_PLAN_CHANGED: "执行计划已改变",
};

/** 主投递独占一张轮次卡，补充消息只保留自己的消息气泡。 */
export function turnCard(row: TurnData, name: string, draft?: Draft | string) {
  const preview = typeof draft === "string" ? draft : draft?.text;
  if (!row.turn_id || row.position) return null;
  const submitted = Date.parse(row.submitted_at ?? "");
  const started = Date.parse(row.started_at ?? "");
  const finished = Date.parse(row.finished_at ?? "");
  const opener = entry(row.message_id, "你", "human", row.text, submitted);
  const reply = row.reply && entry(row.reply.message_id, name, "agent", row.reply.text, finished);
  const status = row.state === "completed" ? "closed"
    : row.error === "TURN_ABORTED" ? "aborted"
    : row.state === "failed" ? "failed"
    : row.state === "interrupted" ? "interrupted"
    : row.state === "paused" && row.error === "WAITING_HUMAN_INPUT" ? "waiting_human_input" : "open";
  const nodes: ActionNode[] = (row.tool_calls ?? []).map((call) => ({
    id: call.call_id,
    metadata: {
      node_kind: "managed_tool",
      action: managedAction(call.name, call.target_ref),
      status: call.state,
      error: call.error && (toolErrors[call.error] ?? call.error),
    },
    ability_names: [call.name],
    messages_delta: [],
    action_results: [],
  }));
  const turn: TurnCardView = {
    turn_id: row.turn_id, agent_name: name, branch_id: row.branch_id,
    awaitingAnswer: !!row.human_input && "questions" in row.human_input,
    status, turn_index: Number(row.sequence), opened_at: row.submitted_at ?? "",
    abort_reason: row.error && (modelErrors[row.error] ?? turnControlErrors[row.error] ?? row.error), stats: {
      node_count: nodes.length, steps: nodes.length,
      duration_ms: Number.isFinite(finished - started) ? Math.max(0, finished - started) : null,
      token_input: null, token_output: null, cache_hit_rate: null,
    },
  };
  const phases: Partial<Record<TurnData["state"], RoomActivity["phase"]>> = {
    pending: "queued", processing: "generating", paused: "paused", pausing: "pausing", resume_queued: "resume_queued",
  };
  const phase = phases[row.state];
  const activity: RoomActivity | undefined = status === "open" && phase ? {
    phase: preview !== undefined && phase === "generating" ? (preview ? "drafting" : "thinking") : phase,
    ...(preview && phase === "generating" ? { preview } : {}),
    startedAt: Number.isFinite(started) ? started : submitted, steps: nodes.length,
  } : undefined;
  // 结束工具可能把最后一段模型正文直接用作最终答案。
  const model_steps: ModelStep[] = (row.model_steps ?? []).map((step, i, all) =>
    i === all.length - 1 && step.text === row.reply?.text ? { ...step, text: "" } : step
  ).filter(step => step.text || step.thinking_summary !== null || step.reasoning_content || step.reasoning);
  // 只合并到本次渲染的副本。工具接管或历史已回读末步时，不再展示该次草稿。
  if (phase === "generating" && !row.reply && typeof draft === "object"
    && (draft.reasoning_content || draft.reasoning || draft.thinking_summary)
    && !nodes.some(node => node.metadata.status === "running")
    && !model_steps.some(step => step.before_call === null)) {
    model_steps.push({
      before_call: null, text: "", thinking_summary: draft.thinking_summary ?? "",
      reasoning_content: draft.reasoning_content, reasoning: draft.reasoning,
    });
  }
  return { turn, opener, replies: reply ? [reply] : [], activity, detail: { turn, nodes, model_steps } };
}
