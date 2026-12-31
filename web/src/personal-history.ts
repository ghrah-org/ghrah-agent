// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { mergeHistory, newId, type Chat } from "./personal-data.ts";
import { usePreviews } from "./room/previews.ts";
import { decodeTranscript } from "./room/project-room.ts";
import { readTurnDetail } from "./room/room-turn-detail.ts";
import { object } from "./room/attachment-data.ts";
import type { ApprovalAnswer, AskAnswer } from "./room/human-input-data.ts";
import { isTurnControlTarget, isTurnData, sameTurn, type TurnData } from "./room/turn-data.ts";

type PersonalAnswer = AskAnswer[] | ApprovalAnswer | null;

export function personalInput(turn: TurnData) {
  const request = turn.human_input;
  if (turn.state !== "paused" || turn.error !== "WAITING_HUMAN_INPUT") return;
  if (request && "questions" in request) return request.kind === undefined || request.kind === "ask" ? request : undefined;
  if (request?.kind === "workspace_write" || request?.kind === "workspace_shell") return request;
}

export function personalApproval(turn: TurnData) {
  const request = personalInput(turn);
  return request && !("questions" in request) ? request : undefined;
}

// 只重试只读的历史查询。发送、停止和审批必须各自核对操作回执。
export function historyRetryDelay(error: unknown, failures: number) {
  if (!object(error) || failures >= 2) return null;
  if (error.kind !== "transport" && ![502, 503, 504].includes(Number(error.status))) return null;
  return failures === 0 ? 400 : 1200;
}

export function historyPollDelay(state: TurnData["state"] | undefined, checks: number, light: boolean) {
  if (!light || state === "paused") return 1200;
  if (checks < 2) return state === "processing" ? 200 : 120;
  return state === "processing" ? 600 : 450;
}

export function usePersonalHistory(host: ObserverHost, current: Ref<Chat | null>) {
  const api = managementApi(host);
  const now = ref(Date.now());
  const log = ref<HTMLElement>();
  const turns = shallowRef<readonly TurnData[]>([]);
  const inheritedTurns = shallowRef<readonly TurnData[]>([]);
  let inheritedFor = "";
  let inheritedReader: AbortController | undefined;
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
  let clock: number | undefined;
  let compactPage = false;
  let checked = "";
  let checks = 0;
  let failures = 0;
  let reader: AbortController | undefined;
  let control: AbortController | undefined;

  watch(waiting, (activeWaiting) => {
    window.clearInterval(clock);
    clock = undefined;
    if (activeWaiting) {
      now.value = Date.now();
      clock = window.setInterval(() => { now.value = Date.now(); }, 1000);
    }
  });

  function reset() {
    checked = "";
    checks = failures = 0;
    canRespond.value = false;
    reader?.abort();
    inheritedReader?.abort();
    control?.abort();
    window.clearTimeout(timer);
    window.clearInterval(clock);
    clock = undefined;
    action.value = null;
    reading.value = older.value = readOnly.value = false;
    failed.value = earlierFailed.value = stopFailed.value = false;
    before.value = null;
    turns.value = [];
    inheritedTurns.value = [];
    inheritedFor = "";
  }
  onUnmounted(reset);

  async function loadInherited(chat: Chat) {
    if (!chat.forked || !chat.agent_id || !chat.branch_id) {
      inheritedTurns.value = [];
      inheritedFor = "";
      return;
    }
    const key = `${chat.chat_id}:${chat.branch_id}`;
    if (inheritedFor === key) return;
    inheritedReader?.abort();
    inheritedReader = new AbortController();
    const { signal } = inheritedReader;
    try {
      const res = await api.call("project-agent-branch-transcript", {
        project_id: chat.project_id,
        agent_id: chat.agent_id,
        branch_id: chat.branch_id,
      }, signal);
      if (signal.aborted || current.value?.chat_id !== chat.chat_id) return;
      if (object(res) && Array.isArray(res.turns)) {
        const ancestors = res.turns.filter(
          (row): row is TurnData => isTurnData(row) && row.room_id !== chat.room_id,
        );
        inheritedTurns.value = ancestors;
        inheritedFor = key;
      }
    } catch {
      /* 祖先预览加载失败不影响当前分支对话与发送。 */
    }
  }

  async function read(earlier = false, follow = false) {
    const chat = current.value;
    const cursor = earlier ? before.value : null;
    if (!chat || (earlier && (!cursor || reading.value))) return;
    if (!earlier && chat.forked) void loadInherited(chat);
    window.clearTimeout(timer);
    reader?.abort();
    reader = new AbortController();
    const { signal } = reader;
    reading.value = true;
    older.value = earlier;
    let retry: number | null = null;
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
      if (!earlier) failures = 0;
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
    } catch (cause) {
      if (signal.aborted) return;
      if (!earlier) retry = historyRetryDelay(cause, failures);
      if (retry !== null) failures++;
      else {
        error.value = true;
        if (!earlier) canRespond.value = false;
      }
    } finally {
      if (!signal.aborted) {
        reading.value = older.value = false;
        if (retry !== null) {
          // 保持发送禁用，直到读回已投递消息或明确显示恢复入口。
          reading.value = true;
          timer = window.setTimeout(() => void read(false, follow), retry);
        } else if (!failed.value && waiting.value) {
          const turn = active.value;
          const key = (turn?.delivery_id ?? turns.value.at(-1)?.delivery_id) + "/" + turn?.state;
          if (key !== checked) { checked = key; checks = 0; }
          const light = compactPage && !document.hidden && !(turn && preview(turn));
          timer = window.setTimeout(() => void read(), historyPollDelay(turn?.state, checks++, light));
        }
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
  return { log, now, turns, inheritedTurns, preview, canRespond, respond, active, waiting, reading, older, before, failed, earlierFailed,
    controlling, stopping: controlling, action, stopFailed, readOnly, reset, read, stop };
}
