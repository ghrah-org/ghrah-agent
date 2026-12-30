// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, nextTick, onUnmounted, ref, shallowRef, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { mergeHistory, newId, type Chat } from "./personal-data.ts";
import { usePreviews } from "./room/previews.ts";
import { decodeTranscript } from "./room/project-room.ts";
import { readTurnDetail } from "./room/room-turn-detail.ts";
import { object } from "./room/attachment-data.ts";
import type { ApprovalAnswer, AskAnswer } from "./room/human-input-data.ts";
import { isTurnControlTarget, sameTurn, type TurnData } from "./room/turn-data.ts";

type PersonalAnswer = AskAnswer[] | ApprovalAnswer | null;

export function personalInput(turn: TurnData) {
  const request = turn.human_input;
  if (turn.state !== "paused" || turn.error !== "WAITING_HUMAN_INPUT") return;
  if (request && "questions" in request) return request.kind === undefined || request.kind === "ask" ? request : undefined;
  if (request?.kind === "workspace_write" || request?.kind === "workspace_shell") return request;
}

export function usePersonalHistory(host: ObserverHost, current: Ref<Chat | null>) {
  const api = managementApi(host);
  const now = ref(Date.now());
  const log = ref<HTMLElement>();
  const turns = shallowRef<readonly TurnData[]>([]);
  const active = computed(() => turns.value.find(t =>
    ["processing", "pausing", "paused", "resume_queued"].includes(t.state)));
  const waiting = computed(() => !!active.value || turns.value.some(t => t.state === "pending"));
  const reading = ref(false);
  const older = ref(false);
  const before = ref<string | null>(null);
  const failed = ref(false);
  const earlierFailed = ref(false);
  const action = ref<"stop" | "respond" | null>(null);
  const controlling = computed(() => !!action.value);
  const stopFailed = ref(false);
  const canRespond = ref(false);
  const readOnly = ref(false);
  const preview = usePreviews(host, () => current.value?.archived || failed.value || readOnly.value
    || controlling.value ? null : current.value, turns, log, () => { if (!reading.value) void read(); });
  let timer: number | undefined;
  let compactPage = false;
  let reader: AbortController | undefined;
  let control: AbortController | undefined;

  function reset() {
    canRespond.value = false;
    reader?.abort();
    control?.abort();
    window.clearTimeout(timer);
    action.value = null;
    reading.value = older.value = readOnly.value = false;
    failed.value = earlierFailed.value = stopFailed.value = false;
    before.value = null;
    turns.value = [];
  }
  onUnmounted(reset);

  async function read(earlier = false, follow = false) {
    const chat = current.value;
    const cursor = earlier ? before.value : null;
    if (!chat || (earlier && (!cursor || reading.value))) return;
    window.clearTimeout(timer);
    reader?.abort();
    reader = new AbortController();
    const { signal } = reader;
    reading.value = true;
    older.value = earlier;
    const error = earlier ? earlierFailed : failed;
    error.value = false;
    const scope = { projectId: chat.project_id, roomId: chat.room_id };
    try {
      const page = decodeTranscript(await host.request("/api/project-room/transcript", "POST", {
        body: { project_id: chat.project_id, room_id: chat.room_id, before: cursor }, signal,
      }), scope);
      if (cursor && page.next_before && BigInt(page.next_before) >= BigInt(cursor)) {
        throw new TypeError("历史游标没有前进");
      }
      if (!earlier) compactPage = !page.turns.some(row => row.detail_pending);
      const rows = await Promise.all(page.turns.map(row => row.detail_pending
        ? readTurnDetail(host, scope, row, signal) : row));
      if (signal.aborted) return;
      readOnly.value = page.read_only;
      canRespond.value = !!page.human_input_enabled && !page.read_only;
      const el = log.value;
      const top = el?.scrollTop ?? 0;
      const height = el?.scrollHeight ?? 0;
      const bottom = follow || !turns.value.length || height - top - (el?.clientHeight ?? 0) < 60;
      const merged = mergeHistory(turns.value, rows, earlier, before.value, page.next_before);
      now.value = Date.now();
      turns.value = merged.turns;
      before.value = merged.before;
      await nextTick();
      if (signal.aborted || !el) return;
      if (earlier) el.scrollTop = top + el.scrollHeight - height;
      else if (bottom) el.scrollTop = el.scrollHeight;
    } catch {
      if (!signal.aborted) {
        error.value = true;
        if (!earlier) canRespond.value = false;
      }
    } finally {
      if (!signal.aborted) {
        reading.value = older.value = false;
        if (!failed.value && waiting.value) timer = window.setTimeout(() => void read(),
          !compactPage || document.hidden ? 1200 : !active.value ? 250
            : active.value.state === "processing" && !preview(active.value) ? 500 : 1200);
      }
    }
  }

  async function stop(target: TurnData) {
    const chat = current.value;
    if (!chat || chat.archived || target !== active.value || target.room_id !== chat.room_id
      || controlling.value || !isTurnControlTarget(target)) return;
    const { agent_id, branch_id, turn_id, delivery_id, instance_id, generation } = target;
    control = new AbortController();
    const { signal } = control;
    action.value = "stop";
    stopFailed.value = false;
    try {
      await api.call("project-agent-turn-abort", {
        project_id: chat.project_id, room_id: chat.room_id, agent_id, branch_id, turn_id,
        delivery_id, instance_id, generation, request_id: newId(),
      }, signal);
    } catch { if (!signal.aborted) stopFailed.value = true; }
    finally {
      if (!signal.aborted) {
        await read();
        if (!signal.aborted) action.value = null;
      }
    }
  }
  async function respond(target: TurnData, answers: PersonalAnswer) {
    const chat = current.value;
    const turn = active.value;
    const request = turn && personalInput(turn);
    const original = personalInput(target);
    if (!chat || chat.archived || !canRespond.value || controlling.value || !turn || !sameTurn(turn, target)
      || turn.room_id !== chat.room_id || !request || !original || request.expires_at * 1000 <= Date.now()
      || (request.kind ?? "ask") !== (original.kind ?? "ask") || request.request_id !== original.request_id) {
      throw new Error("答复请求已失效");
    }
    const kind = request.kind ?? "ask";
    if ((kind === "ask") !== (answers === null || Array.isArray(answers))) throw new Error("答复类型不匹配");
    control = new AbortController();
    const { signal } = control;
    action.value = "respond";
    try {
      const result = await host.request("/api/project-room/respond", "POST", {
        body: { project_id: chat.project_id, room_id: chat.room_id, agent_id: turn.agent_id,
          kind, request_id: request.request_id, answers }, signal,
      });
      if (!object(result) || result.request_id !== request.request_id) throw new Error("答复回执不符");
    } finally {
      if (!signal.aborted) await read();
      if (!signal.aborted) action.value = null;
    }
  }
  return { log, now, turns, preview, canRespond, respond, active, waiting, reading, older, before, failed, earlierFailed,
    controlling, action, stopFailed, readOnly, reset, read, stop };
}
