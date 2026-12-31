// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { MAX_ROOM_BLOCKS, object } from "./room/attachment-data.ts";

export interface Chat {
  chat_id: string;
  project_id: string;
  room_id: string;
  title: string;
  endpoint: string;
  revision: number | null;
  archived: boolean;
  agent_id?: string | null;
  branch_id?: string | null;
  forked?: boolean;
  running?: boolean;
  updated_at?: string | null;
}
export type DirectoryGrant = { path: string; token: string; write: boolean; preset_revision?: number | null };
export type Preset = { directory: DirectoryGrant; revision: number };
export function preset(value: unknown): value is Preset {
  return object(value) && directoryGrant(value.directory) && typeof value.revision === "number"
    && Number.isSafeInteger(value.revision) && value.revision > 0;
}
export type ChatWorkspace = {
  name: string;
  revision: number;
  path: string | null;
  access: "read" | "write" | "default" | "off";
  available: boolean;
};

export function directoryGrant(value: unknown): value is DirectoryGrant {
  return object(value) && typeof value.path === "string" && !!value.path
    && (value.preset_revision == null || (typeof value.preset_revision === "number"
      && Number.isSafeInteger(value.preset_revision) && value.preset_revision > 0))
    && typeof value.token === "string" && /^[a-f0-9]{64}$/.test(value.token) && typeof value.write === "boolean";
}

export function workspace(value: unknown): ChatWorkspace {
  if (!object(value) || typeof value.name !== "string" || !value.name || typeof value.available !== "boolean"
    || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !(value.path === null || (typeof value.path === "string" && value.path))
    || !(value.access === "read" || value.access === "write" || value.access === "off" || value.access === "default")
    || (value.path && (value.access === "default" || value.access === "off"))
    || (value.access === "write" && !value.path)) throw new TypeError("工作区状态不完整");
  return { name: value.name, path: value.path, revision: value.revision, access: value.access, available: value.available };
}

export type AttachmentDraft = Pick<Chat, "chat_id" | "room_id" | "project_id" | "title">;

export function attachmentDraft(value: unknown): value is AttachmentDraft {
  return object(value) && valid(value.chat_id) && valid(value.project_id) && valid(value.room_id)
    && typeof value.title === "string" && !!value.title;
}

export type Send = {
  attachment_ids?: string[];
  directory?: DirectoryGrant;
  workspace_revision?: number;
  chat_id: string;
  client_request_id: string;
  mode: "new" | "existing";
  endpoint: string;
  text: string;
  expected_endpoint?: string;
};

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}

export function formatRelativeAge(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h`;
  return `${Math.floor(diffHour / 24)}d`;
}

const valid = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
function chat(item: unknown): item is Chat {
  return object(item) && valid(item.chat_id) && valid(item.project_id) && valid(item.room_id)
    && Number.isSafeInteger(item.revision) && Number(item.revision) >= 0 && typeof item.archived === "boolean"
    && typeof item.title === "string" && typeof item.endpoint === "string" && !!item.endpoint
    && (item.agent_id === undefined || item.agent_id === null || valid(item.agent_id))
    && (item.branch_id === undefined || item.branch_id === null || valid(item.branch_id))
    && (item.forked === undefined || typeof item.forked === "boolean")
    && (item.running === undefined || typeof item.running === "boolean")
    && (item.updated_at === undefined || item.updated_at === null || typeof item.updated_at === "string");
}

export function forkedChat(value: unknown): Chat {
  if (!chat(value)) throw new TypeError("无法确认分叉对话");
  return value;
}

export function chatList(value: unknown) {
  if (!object(value) || typeof value.name !== "string" || !Array.isArray(value.items)
    || !value.items.every(chat) || !(value.next_before === null
      || (typeof value.next_before === "number" && Number.isSafeInteger(value.next_before) && value.next_before > 0))) {
    throw new TypeError("无法读取私聊列表");
  }
  return {
    name: value.name, items: value.items, next: value.next_before,
    attachments: value.attachments_enabled === true,
    skills: value.skills_enabled === true,
    fork: value.fork_enabled === true,
  };
}

export function accepted(value: unknown, request: Send, previous: Chat | null): Chat {
  if (!object(value) || value.chat_id !== request.chat_id || value.client_request_id !== request.client_request_id
    || !valid(value.project_id) || !valid(value.room_id) || !valid(value.message_id) || !valid(value.delivery_id)
    || (previous && (previous.room_id !== value.room_id || previous.project_id !== value.project_id
      || previous.chat_id !== value.chat_id))) throw new TypeError("无法确认消息回执");
  return {
    chat_id: request.chat_id, project_id: value.project_id, room_id: value.room_id,
    revision: previous?.revision ?? null, archived: previous?.archived ?? false,
    title: previous?.title ?? Array.from(request.text.trim().split(/\r?\n/)[0]!).slice(0, 36).join(""),
    endpoint: request.endpoint,
    ...(previous?.agent_id ? { agent_id: previous.agent_id } : {}),
    ...(previous?.branch_id ? { branch_id: previous.branch_id } : {}),
    ...(previous?.forked ? { forked: previous.forked } : {}),
    updated_at: new Date().toISOString(),
  };
}

const DESKTOP_CONTEXT_BEGIN = "[[OBSERVER_DESKTOP_CONTEXT]]";
const DESKTOP_CONTEXT_END = "[[/OBSERVER_DESKTOP_CONTEXT]]";

function matchesDraftText(attemptText: string, draftText: string) {
  if (attemptText === draftText) return true;
  const start = attemptText.indexOf(DESKTOP_CONTEXT_BEGIN);
  const end = attemptText.indexOf(DESKTOP_CONTEXT_END);
  if (start === -1 || end === -1 || end < start) return false;
  return (attemptText.slice(0, start) + attemptText.slice(end + DESKTOP_CONTEXT_END.length)).trim() === draftText.trim();
}
export function restoreDraft(raw: string | null, current: Chat | null) {
  const empty: { text: string; endpoint: string; attempt: Send | null; directory?: DirectoryGrant; attachments?: AttachmentDraft } =
    { text: "", endpoint: "", attempt: null };
  if (!raw) return empty;
  try {
    const value: unknown = JSON.parse(raw);
    if (!object(value) || typeof value.text !== "string") return empty;
    const a = value.attempt;
    if (!current && attachmentDraft(value.attachments)) empty.attachments = value.attachments;
    if (!current && directoryGrant(value.directory)) empty.directory = value.directory;
    empty.text = value.text;
    if ((!current || value.base === current.endpoint) && typeof value.endpoint === "string") {
      empty.endpoint = value.endpoint;
    }
    if (object(a) && valid(a.chat_id) && valid(a.client_request_id)
      && typeof a.text === "string" && matchesDraftText(a.text, value.text)
      && (a.attachment_ids === undefined || (Array.isArray(a.attachment_ids) && a.attachment_ids.length > 0
        && a.attachment_ids.length < MAX_ROOM_BLOCKS && a.attachment_ids.every(valid)
        && new Set(a.attachment_ids).size === a.attachment_ids.length
        && (current || empty.attachments?.chat_id === a.chat_id)))
      && (a.directory === undefined || (!current && directoryGrant(a.directory)))
      && (a.workspace_revision === undefined || (current && typeof a.workspace_revision === "number"
        && Number.isSafeInteger(a.workspace_revision) && a.workspace_revision >= 0))
      && typeof a.endpoint === "string" && a.endpoint && (current
        ? a.mode === "existing" && a.chat_id === current.chat_id && (a.endpoint === current.endpoint || a.expected_endpoint === current.endpoint)
        : a.mode === "new")) {
      empty.attempt = { chat_id: a.chat_id, client_request_id: a.client_request_id,
        mode: current ? "existing" : "new", text: a.text, endpoint: a.endpoint,
        ...(current && typeof a.expected_endpoint === "string" ? { expected_endpoint: a.expected_endpoint } : {}) };
      if (Array.isArray(a.attachment_ids)) empty.attempt.attachment_ids = a.attachment_ids;
      if (directoryGrant(a.directory)) empty.directory = empty.attempt.directory = a.directory;
      if (typeof a.workspace_revision === "number") empty.attempt.workspace_revision = a.workspace_revision;
      empty.endpoint = a.endpoint;
    }
  } catch { /* 忽略损坏的暂存内容。 */ }
  return empty;
}

/** 兼容旧版只有草稿、没有选中记录的页面。发送结果未确认时保留原请求。 */
export function openingSelection(saved: string | null, draft: ReturnType<typeof restoreDraft>) {
  if (saved === "new" || (saved && /^new-[a-f0-9]{64}$/.test(saved))) return { draftId: saved, resume: false };
  const chatId = valid(saved) ? saved : null;
  const resume = !draft.attempt && (!!chatId || !(draft.text || draft.attachments || draft.directory || draft.endpoint));
  return { draftId: "new", chatId, resume };
}

/** 仅为新草稿预选唯一可用模型，不替换旧会话或待核对的发送目标。 */
export function draftEndpoint(options: readonly string[], selected: string, attempt: Send | null) {
  if (attempt?.mode === "new") return attempt.endpoint;
  if (selected) return selected;
  return options.length === 1 ? options[0]! : "";
}

/** 新页与已读历史相接时保留最早的游标。跨窗口新增整页时重新以新页为起点，避免漏读中间的消息。 */
export function mergeHistory<T extends { delivery_id: string; sequence: string }>(
  old: readonly T[], rows: readonly T[], earlier: boolean, before: string | null, next: string | null,
) {
  const byId = new Map(old.map(row => [row.delivery_id, row]));
  const overlap = earlier || rows.some(row => byId.has(row.delivery_id));
  if (!overlap) byId.clear();
  for (const row of rows) byId.set(row.delivery_id, row);
  const turns = [...byId.values()].sort((a, b) => Number(BigInt(a.sequence) - BigInt(b.sequence)));
  const expanded = turns[0] && old[0] && BigInt(turns[0].sequence) < BigInt(old[0].sequence);
  return { turns, before: earlier || !overlap || expanded ? next : before };
}

export interface Artifact {
  workspace?: string;
  current?: boolean;
  file_id: string;
  delivery_id: string;
  name: string;
  size: number;
}

export function filePage(value: unknown, before: number | null = null) {
  if (!object(value) || !(value.workspace === null || typeof value.workspace === "string")
    || typeof value.skill !== "boolean" || !Array.isArray(value.items) || value.items.length > 20
    || !value.items.every((f): f is Artifact => object(f) && valid(f.file_id) && valid(f.delivery_id)
      && (f.current === undefined || typeof f.current === "boolean")
      && (f.workspace === undefined || typeof f.workspace === "string")
      && typeof f.name === "string" && !!f.name && typeof f.size === "number"
      && Number.isSafeInteger(f.size) && f.size >= 0 && f.size <= 1048576)
    || !(value.next_before === null || (typeof value.next_before === "number"
      && Number.isSafeInteger(value.next_before) && value.next_before > 0
      && (!before || value.next_before < before)))) throw new TypeError("无法读取文件清单");
  const unavailable = value.shell_unavailable;
  if (unavailable != null && typeof unavailable !== "string") throw new TypeError("无法读取命令隔离状态");
  return { workspace: value.workspace, skill: value.skill, items: value.items, next: value.next_before,
    shellUnavailable: unavailable ?? null,
    powershellCompat: !unavailable && value.shell_backend === "mxc-windows-pwsh-compat" };
}

export async function readArtifact(file: Artifact, fetchBlock: (offset: number) => Promise<unknown>) {
  const bytes = new Uint8Array(file.size);
  let offset = 0;
  do {
    const block = await fetchBlock(offset);
    const { items } = filePage(block);
    if (!object(block) || typeof block.data !== "string" || items.length !== 1 || !items[0]
      || items[0].file_id !== file.file_id || items[0].delivery_id !== file.delivery_id
      || items[0].size !== file.size || items[0].name !== file.name) throw new TypeError("文件不匹配");
    const chunk = Uint8Array.from(atob(block.data), c => c.charCodeAt(0));
    bytes.set(chunk, offset);
    offset += chunk.length;
    if ((!chunk.length && file.size) || block.next_offset !== (offset === file.size ? null : offset)) {
      throw new TypeError("文件内容不完整");
    }
  } while (offset < file.size);
  return bytes;
}
