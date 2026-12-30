// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import { object } from "./attachment-data.ts";
import type { TurnData } from "./turn-data.ts";

interface Scope { project_id: string; room_id: string }
export interface Draft {
  revision: string;
  text: string;
  reasoning_content?: string;
  reasoning?: string;
  thinking_summary?: string;
}

function address(t: TurnData) {
  if (t.state !== "processing" || !t.instance_id || !t.turn_id || t.position || t.reply) return [];
  const { agent_id, branch_id, turn_id, instance_id, generation, delivery_id } = t;
  return [{ agent_id, branch_id, turn_id, instance_id, generation, delivery_id }];
}

/** 活动草稿只属于当前可见视图，轮次详情、翻页缓存和历史页均不含草稿。 */
export function usePreviews(
  host: ObserverHost, scope: () => Scope | null, turns: Ref<readonly TurnData[]>,
  log: Ref<HTMLElement | null | undefined>, reconcile: () => void,
) {
  const drafts = shallowRef(new Map<string, Draft>());
  const visible = ref(!document.hidden);
  const visibility = () => { visible.value = !document.hidden; };
  document.addEventListener("visibilitychange", visibility);
  onUnmounted(() => document.removeEventListener("visibilitychange", visibility));
  function update(id: string, value?: Draft) {
    if (!value && !drafts.value.has(id)) return;
    const el = log.value;
    const follow = el && el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    const next = new Map(drafts.value);
    if (value) next.set(id, value);
    else next.delete(id);
    drafts.value = next;
    if (el && follow) void nextTick(() => { if (log.value === el) el.scrollTop = el.scrollHeight; });
  }
  function targets() {
    const room = scope();
    if (!visible.value || !room) return [];
    const { project_id, room_id } = room;
    return turns.value.flatMap(t => t.room_id === room_id ? address(t) : [])
      .map(activity => ({ project_id, room_id, activity }));
  }
  watch(() => JSON.stringify(targets()), (_, __, cleanup) => {
    const rows = targets();
    drafts.value = new Map();
    if (!rows.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let index = 0;
    cleanup(() => { controller.abort(); window.clearTimeout(timer); });
    async function poll() {
      const row = rows[index++ % rows.length]!;
      const id = row.activity.delivery_id;
      const after = drafts.value.get(id)?.revision ?? "";
      let delay = 160;
      try {
        const data = await host.request("/api/project-room/transcript", "POST", {
          signal, body: { ...row, activity: { ...row.activity, after } },
        });
        if (signal.aborted) return;
        if (!object(data) || data.delivery_id !== id || typeof data.revision !== "string" || !data.revision) {
          update(id);
          if (after) reconcile();
        } else if (data.revision !== after) {
          update(id, typeof data.text === "string"
            ? {
              revision: data.revision, text: (data.truncated ? "…" : "") + data.text,
              ...(typeof data.reasoning_content === "string" && { reasoning_content: data.reasoning_content }),
              ...(typeof data.reasoning === "string" && { reasoning: data.reasoning }),
              ...(typeof data.thinking_summary === "string" && { thinking_summary: data.thinking_summary }),
            } : undefined);
        }
      } catch {
        if (signal.aborted) return;
        update(id);
        delay = 1500;
      }
      timer = window.setTimeout(poll, delay);
    }
    void poll();
  }, { immediate: true });
  return (turn: TurnData) => drafts.value.get(turn.delivery_id);
}
