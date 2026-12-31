// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ActionNode, RoomActivity, TranscriptEntryView, TurnCardView } from "./room-card.ts";
import { turnControlErrors } from "./turn-controls.ts";
import { managedAction } from "./card/nodes.ts";
import type { TurnData } from "./turn-data.ts";

function entry(
  entry_id: string, author: string, author_type: "human" | "agent", content: string, timestamp: number,
): TranscriptEntryView {
  return { entry_id, author, author_type, content, timestamp, targets: [], deliveries: [] };
}

export const attachmentErrors: Readonly<Record<string, string>> = {
  MODEL_IMAGE_UNSUPPORTED: "当前模型不支持图像输入",
  MODEL_FILE_UNSUPPORTED: "当前模型只能读取不超过 64 KiB 的 UTF-8 文本附件",
  MODEL_ATTACHMENT_UNSUPPORTED: "当前模型运行方式不支持附件",
  MODEL_ATTACHMENT_UNAVAILABLE: "附件读取失败",
};

export const toolErrors: Readonly<Record<string, string>> = {
  ABILITY_DENIED: "工具授权不可用",
  ACCESS_DENIED: "路径或工具授权不可用",
  APPROVAL_DENIED: "审批已拒绝",
  APPROVAL_EXPIRED: "审批已到期",
  EXECUTION_TIMEOUT: "执行超时",
  INVALID_ARGUMENT: "工具参数无效",
  INVALID_TOOL_ARGUMENTS: "工具参数无效",
  MODEL_INCOMPLETE: "模型回复中断，未完成输出",
  MODEL_REQUEST_FAILED: "模型请求失败",
  MODEL_UNAVAILABLE: "模型暂不可用",
  NOT_FOUND: "目标文件或目录不存在",
  SANDBOX_START_FAILED: "终端沙箱启动失败",
  SANDBOX_UNAVAILABLE: "当前环境不支持终端沙箱",
  TOOL_FAILED: "工具执行失败",
  TOOL_INTERRUPTED: "工具调用中断",
  TOOL_EFFECT_UNKNOWN: "工具执行结果待确认",
  TOOL_PAYLOAD_TOO_LARGE: "文件或输出超出上限",
  TOOL_TIMEOUT: "工具执行超时",
  TOOL_UNAVAILABLE: "工作区工具暂不可用",
  WORKSPACE_PLAN_CHANGED: "执行计划已改变",
};

export interface ToolFeedbackView {
  readonly target?: string;
  readonly badge?: string;
  readonly badgeKind?: "ok" | "err" | "warn";
  readonly durationMs?: number | null;
  readonly output?: string;
  readonly recordedAt?: string;
}

function waitingLabelOf(row: TurnData): string | null {
  const input = row.human_input;
  if (!input) return null;
  if (input.kind === "workspace_write") {
    const file = input.file_path.split(/[\\/]/).at(-1) || input.file_path;
    return file ? `写入文件 · ${file}` : "写入文件";
  }
  if (input.kind === "workspace_shell") {
    const cmd = input.command.trim();
    const clipped = cmd.length > 32 ? cmd.slice(0, 32) + "…" : cmd;
    return clipped ? `执行命令 · ${clipped}` : "执行命令";
  }
  if (input.kind === "operation_request") {
    return input.operation ? `执行操作 · ${input.operation}` : "执行外部操作";
  }
  return null;
}

/** 主投递独占一张轮次卡，补充消息只保留自己的消息气泡。 */
export function turnCard(
  row: TurnData,
  name: string,
  preview?: string,
  feedback?: Readonly<Record<string, ToolFeedbackView>>,
) {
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
  const nodes: ActionNode[] = (row.tool_calls ?? []).map((call) => {
    const step = feedback?.[call.call_id];
    return {
      id: call.call_id,
      ...(step?.recordedAt ? { timestamp: step.recordedAt } : {}),
      metadata: {
        node_kind: "managed_tool",
        action: managedAction(call.name, call.target_ref),
        status: call.state,
        error: call.error && (toolErrors[call.error] ?? call.error),
        ...(step?.target ? { step_target: step.target } : {}),
        ...(step?.badge ? { step_badge: step.badge } : {}),
        ...(step?.badgeKind ? { step_badge_kind: step.badgeKind } : {}),
        ...(step?.durationMs != null ? { step_duration_ms: step.durationMs } : {}),
        ...(step?.output ? { step_output: step.output } : {}),
      },
      ability_names: [call.name],
      messages_delta: [],
      action_results: [],
    };
  });
  const turn: TurnCardView = {
    turn_id: row.turn_id, agent_name: name, branch_id: row.branch_id,
    awaitingAnswer: !!row.human_input && "questions" in row.human_input,
    status, turn_index: Number(row.sequence), opened_at: row.submitted_at ?? "",
    ...(status === "waiting_human_input" ? { waiting_label: waitingLabelOf(row) } : {}),
    abort_reason: row.error && (attachmentErrors[row.error] ?? turnControlErrors[row.error] ?? toolErrors[row.error] ?? row.error), stats: {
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
  const model_steps = row.model_steps?.map((step, i, all) =>
    i === all.length - 1 && step.text === row.reply?.text ? { ...step, text: "" } : step
  ).filter(step => step.text || step.thinking_summary !== null);
  return { turn, opener, replies: reply ? [reply] : [], activity, detail: { turn, nodes, model_steps } };
}
