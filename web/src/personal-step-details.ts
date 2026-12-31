// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { onUnmounted, shallowRef, watch, type Ref } from "vue";
import { managementApi } from "./api.ts";
import type { Chat } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";
import { toolErrors } from "./room/turn-card.ts";
import type { TurnData } from "./room/turn-data.ts";

export interface StepFeedback {
  readonly target: string;
  readonly badge: string;
  readonly badgeKind?: "ok" | "err" | "warn";
  readonly durationMs: number | null;
  readonly output: string;
  readonly recordedAt: string;
}

interface RawStep {
  readonly event_id: string;
  readonly call_id: string | null;
  readonly kind: string;
  readonly recorded_at: string;
  readonly tool_name: string | null;
  readonly error_code: string | null;
  readonly output: string | null;
}

function basenameOf(path: string): string {
  const clean = path.trim().replace(/[\\/]+$/, "");
  return clean.split(/[\\/]/).at(-1) || clean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} 字节`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function clip(value: string, limit = 600): string {
  const trimmed = value.trim();
  return trimmed.length > limit ? trimmed.slice(0, limit) + "…" : trimmed;
}

function leafName(name: string | null): string {
  return name ? (name.split(".").at(-1) ?? name) : "";
}

function parseJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return object(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractFallbackTarget(raw: string): string {
  const match = /"(?:file_path|dir_path|path|command|pattern|skill)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(raw);
  if (!match?.[1]) return "";
  try {
    const decoded = JSON.parse(`"${match[1]}"`) as string;
    return raw.includes('"command"') ? clip(decoded, 44) : basenameOf(decoded);
  } catch {
    return "";
  }
}

export function formatToolOutput(
  toolName: string | null,
  output: string | null,
  errorCode: string | null,
  durationMs: number | null,
  recordedAt: string,
): StepFeedback | null {
  const raw = (output ?? "").trim();
  const leaf = leafName(toolName);
  const parsed = raw ? parseJson(raw) : null;

  if (errorCode) {
    const errText = typeof parsed?.message === "string" && parsed.message.trim()
      ? parsed.message.trim()
      : raw || (toolErrors[errorCode] ?? errorCode);
    return {
      target: extractFallbackTarget(raw),
      badge: toolErrors[errorCode] ?? errorCode,
      badgeKind: "err",
      durationMs,
      output: clip(errText),
      recordedAt,
    };
  }

  if (!raw && durationMs === null && !recordedAt) return null;

  if (leaf === "execute_command" && parsed) {
    const cmd = typeof parsed.command === "string" ? parsed.command.trim() : "";
    const exitCode = typeof parsed.exit_code === "number" ? parsed.exit_code : null;
    const timedOut = parsed.timed_out === true;
    const cwd = typeof parsed.working_dir === "string" ? parsed.working_dir.trim() : "";
    const stdout = typeof parsed.stdout === "string" ? parsed.stdout.trim() : "";
    const stderr = typeof parsed.stderr === "string" ? parsed.stderr.trim() : "";
    const parts: string[] = [];
    if (cmd) parts.push(`$ ${cmd}`);
    if (cwd) parts.push(`目录：${cwd}`);
    if (stdout) parts.push(stdout);
    if (stderr) parts.push(`[stderr]\n${stderr}`);
    if (!stdout && !stderr) parts.push("（无输出）");
    return {
      target: clip(cmd, 44),
      badge: timedOut ? "超时" : exitCode !== null ? `exit ${exitCode}` : "",
      badgeKind: timedOut || (exitCode !== null && exitCode !== 0) ? "err" : "ok",
      durationMs,
      output: clip(parts.join("\n")),
      recordedAt,
    };
  }

  if ((leaf === "write_file" || leaf === "edit_file") && parsed) {
    const fp = typeof parsed.file_path === "string" ? parsed.file_path : "";
    const bytes = typeof parsed.bytes_written === "number" ? formatBytes(parsed.bytes_written) : "";
    const reps = typeof parsed.replacements === "number" ? `替换 ${parsed.replacements} 处` : "";
    return {
      target: fp ? basenameOf(fp) : "",
      badge: bytes || reps,
      badgeKind: "ok",
      durationMs,
      output: clip([fp, bytes || reps].filter(Boolean).join("\n")),
      recordedAt,
    };
  }

  if (leaf === "read_file" && parsed) {
    const fp = typeof parsed.file_path === "string" ? parsed.file_path : "";
    const total = typeof parsed.total_lines === "number" ? `${parsed.total_lines} 行` : "";
    const content = typeof parsed.content === "string" ? parsed.content : "";
    return {
      target: fp ? basenameOf(fp) : "",
      badge: total,
      durationMs,
      output: clip([fp, content].filter(Boolean).join("\n\n")),
      recordedAt,
    };
  }

  if (leaf === "list_directory" && parsed) {
    const dir = typeof parsed.dir_path === "string" ? parsed.dir_path : "";
    const total = typeof parsed.total_entries === "number" ? `${parsed.total_entries} 项` : "";
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries
          .filter((entry): entry is Record<string, unknown> => object(entry))
          .slice(0, 16)
          .map((entry) => `${entry.type === "directory" ? "▸ " : "  "}${String(entry.name ?? entry.path ?? "")}`)
      : [];
    return {
      target: dir ? basenameOf(dir) : "",
      badge: total,
      durationMs,
      output: clip([dir, ...entries].filter(Boolean).join("\n")),
      recordedAt,
    };
  }

  if (leaf === "search_files" && parsed) {
    const pattern = typeof parsed.pattern === "string" ? parsed.pattern : "";
    const total = typeof parsed.total === "number" ? `${parsed.total} 处匹配` : "";
    const matches = Array.isArray(parsed.matches)
      ? parsed.matches
          .filter((match): match is Record<string, unknown> => object(match))
          .slice(0, 10)
          .map((match) => `${basenameOf(String(match.file ?? ""))}:${String(match.line ?? "")}  ${String(match.text ?? "").trim()}`)
      : [];
    return {
      target: clip(pattern, 40),
      badge: total,
      durationMs,
      output: clip(matches.length ? matches.join("\n") : raw),
      recordedAt,
    };
  }

  return {
    target: extractFallbackTarget(raw),
    badge: "",
    durationMs,
    output: clip(raw),
    recordedAt,
  };
}

export function extractToolFeedback(steps: readonly RawStep[]): Readonly<Record<string, StepFeedback>> {
  const startedAt = new Map<string, number>();
  const result: Record<string, StepFeedback> = {};
  for (const step of steps) {
    if (!step.call_id) continue;
    if (step.kind === "tool_requested" || step.kind === "tool_received") {
      const ts = Date.parse(step.recorded_at);
      if (Number.isFinite(ts) && !startedAt.has(step.call_id)) startedAt.set(step.call_id, ts);
    } else if (step.kind === "tool_returned") {
      const endTs = Date.parse(step.recorded_at);
      const startTs = startedAt.get(step.call_id);
      const durationMs = startTs !== undefined && Number.isFinite(endTs) ? Math.max(0, endTs - startTs) : null;
      const formatted = formatToolOutput(step.tool_name, step.output, step.error_code, durationMs, step.recorded_at);
      if (formatted) result[step.call_id] = formatted;
    }
  }
  return result;
}

function decodeSteps(value: unknown): { steps: RawStep[]; nextBefore: string | null } | null {
  if (!object(value) || !Array.isArray(value.steps)) return null;
  const steps: RawStep[] = [];
  for (const row of value.steps) {
    if (!object(row) || typeof row.event_id !== "string" || typeof row.kind !== "string"
      || typeof row.recorded_at !== "string") continue;
    steps.push({
      event_id: row.event_id,
      call_id: typeof row.call_id === "string" ? row.call_id : null,
      kind: row.kind,
      recorded_at: row.recorded_at,
      tool_name: typeof row.tool_name === "string" ? row.tool_name : null,
      error_code: typeof row.error_code === "string" ? row.error_code : null,
      output: typeof row.output === "string" ? row.output : null,
    });
  }
  const nextBefore = typeof value.next_before === "string" ? value.next_before : null;
  return { steps, nextBefore };
}

/** 按需拉取私聊轮次的工具执行详情，接口不可用时静默降级到基础状态。 */
export function usePersonalStepDetails(host: ObserverHost, current: Ref<Chat | null>) {
  const api = managementApi(host);
  const byTurn = shallowRef<ReadonlyMap<string, Readonly<Record<string, StepFeedback>>>>(new Map());
  const loadedState = new Map<string, string>();
  const inflight = new Set<string>();
  let unsupported = false;
  let life = new AbortController();

  function reset() {
    life.abort();
    life = new AbortController();
    inflight.clear();
    loadedState.clear();
    byTurn.value = new Map();
  }

  onUnmounted(reset);
  watch(() => current.value?.chat_id, reset, { flush: "sync" });

  async function load(turn: TurnData) {
    const chat = current.value;
    if (unsupported || !chat || !turn.turn_id || !turn.tool_calls?.length) return;
    const signature = `${turn.state}:${turn.tool_calls.map((c) => `${c.call_id}=${c.state}`).join(",")}`;
    if (loadedState.get(turn.turn_id) === signature || inflight.has(turn.turn_id)) return;
    const { signal } = life;
    const turnId = turn.turn_id;
    inflight.add(turnId);
    try {
      let collected: RawStep[] = [];
      let before: string | null = null;
      for (let pageIndex = 0; pageIndex < 4; pageIndex++) {
        const res = await api.call("project-agent-chain-turn", {
          project_id: chat.project_id,
          agent_id: turn.agent_id,
          branch_id: turn.branch_id,
          turn_id: turnId,
          ...(before ? { before_step: before } : {}),
        }, signal);
        if (signal.aborted) return;
        const decoded = decodeSteps(res);
        if (!decoded) return;
        collected = [...decoded.steps, ...collected];
        before = decoded.nextBefore;
        if (!before) break;
      }
      const feedback = extractToolFeedback(collected);
      loadedState.set(turnId, signature);
      const next = new Map(byTurn.value);
      next.set(turnId, feedback);
      byTurn.value = next;
    } catch (error) {
      if (signal.aborted) return;
      if (object(error) && (error.status === 403 || error.status === 404
        || ["ACCESS_DENIED", "NOT_SUPPORTED", "ROUTE_UNAVAILABLE", "NOT_FOUND"].includes(String(error.code)))) {
        unsupported = true;
      }
    } finally {
      inflight.delete(turnId);
    }
  }

  return {
    forTurn: (turnId: string | null) => (turnId ? byTurn.value.get(turnId) : undefined),
    load,
  };
}
