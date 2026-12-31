// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { newId, type Send } from "./personal-data.ts";
import type { Attachment } from "./room/attachment-data.ts";
import type { TurnData } from "./room/turn-data.ts";

export type QueuePauseReason =
  | "switched"
  | "stopped"
  | "approval_denied"
  | "turn_failed"
  | "turn_interrupted"
  | "send_failed"
  | "workspace_changed"
  | "editing"
  | "read_failed";

export interface QueuedMessage {
  readonly id: string;
  readonly client_request_id: string;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** 发送未确认时保留原请求，保证重试沿用原 client_request_id。 */
  readonly request: Send | null;
}

export interface ChatQueue {
  readonly items: readonly QueuedMessage[];
  readonly paused: QueuePauseReason | null;
  readonly error: string;
  /** 仅当该投递在同一会话内完整观测到结算为 completed 时，才自动发出下一条。 */
  readonly armedDeliveryId: string | null;
}

export const EMPTY_QUEUE: ChatQueue = {
  items: [],
  paused: null,
  error: "",
  armedDeliveryId: null,
};

export const queuePauseLabels: Readonly<Record<QueuePauseReason, string>> = {
  switched: "切换过会话，已暂停自动发送",
  stopped: "已停止回复，暂停自动发送",
  approval_denied: "已拒绝本轮审批，暂停自动发送",
  turn_failed: "上一轮未完成，已暂停自动发送",
  turn_interrupted: "上一轮已中断，已暂停自动发送",
  send_failed: "上一条排队消息未送达，已暂停自动发送",
  workspace_changed: "工作区已变更，已暂停自动发送",
  editing: "修改已完成，确认后发送",
  read_failed: "回复同步曾中断，请确认后发送",
};

export function enqueueItem(
  queue: ChatQueue,
  input: { readonly text: string; readonly attachments?: readonly Attachment[]; readonly id?: string; readonly client_request_id?: string },
  activeDeliveryId: string | null,
): ChatQueue {
  const attachments = input.attachments ? [...input.attachments] : [];
  if (!input.text.trim() && !attachments.length) return queue;
  const item: QueuedMessage = {
    id: input.id ?? newId(),
    client_request_id: input.client_request_id ?? newId(),
    text: input.text,
    attachments,
    request: null,
  };
  return {
    items: [...queue.items, item],
    paused: queue.paused,
    error: queue.error,
    armedDeliveryId: queue.paused === null ? (queue.armedDeliveryId ?? activeDeliveryId) : null,
  };
}

export function updateQueuedItem(
  queue: ChatQueue,
  id: string,
  text: string,
  attachments: readonly Attachment[],
): ChatQueue {
  if (!text.trim() && !attachments.length) return queue;
  let changed = false;
  let headChanged = false;
  const items = queue.items.map((item, index) => {
    if (item.id !== id) return item;
    const sameText = item.text === text;
    const sameFiles = item.attachments.length === attachments.length
      && item.attachments.every((a, i) => a.attachment_id === attachments[i]?.attachment_id);
    if (sameText && sameFiles) return item;
    changed = true;
    if (index === 0) headChanged = true;
    return {
      ...item,
      client_request_id: newId(),
      text,
      attachments: [...attachments],
      request: null,
    };
  });
  if (!changed) return queue;
  return {
    ...queue,
    items,
    error: headChanged ? "" : queue.error,
  };
}

export function removeQueuedItem(queue: ChatQueue, id: string): ChatQueue {
  const headRemoved = queue.items[0]?.id === id;
  const items = queue.items.filter((item) => item.id !== id);
  if (items.length === queue.items.length) return queue;
  if (!items.length) return EMPTY_QUEUE;
  return {
    ...queue,
    items,
    error: headRemoved ? "" : queue.error,
  };
}

export function pauseQueue(queue: ChatQueue, reason: QueuePauseReason, error?: string): ChatQueue {
  if (!queue.items.length) return EMPTY_QUEUE;
  return {
    ...queue,
    paused: reason,
    error: error !== undefined ? error : queue.error,
    armedDeliveryId: null,
  };
}

export function resumeQueueAuto(queue: ChatQueue, activeDeliveryId: string | null): ChatQueue {
  if (!queue.items.length) return EMPTY_QUEUE;
  return {
    ...queue,
    paused: null,
    error: "",
    armedDeliveryId: activeDeliveryId,
  };
}

export function clearQueuedRequests(queue: ChatQueue): ChatQueue {
  if (!queue.items.some((item) => item.request !== null)) return queue;
  return {
    ...queue,
    items: queue.items.map((item) => (item.request ? { ...item, request: null } : item)),
  };
}

export function popQueuedItem(queue: ChatQueue, id?: string): { readonly item: QueuedMessage | null; readonly next: ChatQueue } {
  const index = id ? queue.items.findIndex((item) => item.id === id) : 0;
  if (index < 0) return { item: null, next: queue };
  const item = queue.items[index]!;
  const items = [...queue.items.slice(0, index), ...queue.items.slice(index + 1)];
  if (!items.length) return { item, next: EMPTY_QUEUE };
  return {
    item,
    next: {
      items,
      paused: queue.paused,
      error: index === 0 ? "" : queue.error,
      armedDeliveryId: null,
    },
  };
}

export function restoreFailedHead(
  queue: ChatQueue,
  item: QueuedMessage,
  request: Send | null,
  error: string,
): ChatQueue {
  const restored: QueuedMessage = {
    ...item,
    client_request_id: request?.client_request_id ?? item.client_request_id,
    request,
  };
  return {
    items: [restored, ...queue.items.filter((entry) => entry.id !== item.id)],
    paused: "send_failed",
    error,
    armedDeliveryId: null,
  };
}

export function armNextDelivery(queue: ChatQueue, deliveryId: string | null): ChatQueue {
  if (!queue.items.length) return EMPTY_QUEUE;
  if (queue.paused !== null) return { ...queue, armedDeliveryId: null };
  return { ...queue, armedDeliveryId: deliveryId };
}

export type QueueAutoDecision =
  | { readonly action: "noop" }
  | { readonly action: "pause"; readonly reason: QueuePauseReason }
  | { readonly action: "dispatch"; readonly item: QueuedMessage };

export interface QueueAutoContext {
  readonly queue: ChatQueue;
  readonly turns: readonly TurnData[];
  readonly waiting: boolean;
  readonly busy: boolean;
  readonly outgoing: boolean;
  readonly reading: boolean;
  readonly historyFailed: boolean;
  readonly stopping: boolean;
  readonly readOnly: boolean;
  readonly configuring: boolean;
  readonly hasAttempt: boolean;
  readonly hasApproval: boolean;
  readonly editing: boolean;
  readonly canDispatchHead: boolean;
}

/**
 * 判定当前会话是否可以自动发出队首消息。
 * 任何暂停标记、切会话、审批中、停止中、失败/中断、编辑中或未观测到目标轮次完成的状态，都禁止自动发出。
 */
export function evaluateQueueAutoDispatch(ctx: QueueAutoContext): QueueAutoDecision {
  const { queue } = ctx;
  if (!queue.items.length) return { action: "noop" };
  if (ctx.historyFailed && queue.paused === null) {
    return { action: "pause", reason: "read_failed" };
  }
  if (queue.paused !== null || !queue.armedDeliveryId) return { action: "noop" };
  if (ctx.readOnly || ctx.busy || ctx.outgoing || ctx.reading || ctx.stopping || ctx.hasApproval) {
    return { action: "noop" };
  }
  const watched = ctx.turns.find((turn) => turn.delivery_id === queue.armedDeliveryId);
  if (!watched) return { action: "noop" };
  if (watched.state === "failed") return { action: "pause", reason: "turn_failed" };
  if (watched.state === "interrupted") return { action: "pause", reason: "turn_interrupted" };
  if (watched.state !== "completed" || ctx.waiting) return { action: "noop" };
  if (ctx.editing) return { action: "pause", reason: "editing" };
  if (ctx.configuring || ctx.hasAttempt || !ctx.canDispatchHead) {
    return { action: "pause", reason: "send_failed" };
  }
  return { action: "dispatch", item: queue.items[0]! };
}
