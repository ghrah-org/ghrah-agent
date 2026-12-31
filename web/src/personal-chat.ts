// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, defineComponent, h, nextTick, onMounted, onUnmounted, ref, renderSlot, shallowRef, watch, type PropType } from "vue";
import { managementApi, room } from "./api.ts";
import { readDraft, writeDraft } from "./composer/draft.ts";
import avatar from "./icons/project.svg";
import greeting from "./personal-greeting.svg";
import { accepted, chatList, draftEndpoint, forkedChat, formatRelativeAge, newId, restoreDraft, type Chat, type Send } from "./personal-data.ts";
import {
  PersonalApprovalMenu, readApprovalMode, shouldAutoApproveTool, shouldAutoRunDesktopPlan,
  writeApprovalMode, type ApprovalMode,
} from "./personal-approval.ts";
import { personalStyles } from "./personal-styles.ts";
import { object, type Attachment } from "./room/attachment-data.ts";
import { deliveryLabel, isTurnControlTarget, type TurnData } from "./room/turn-data.ts";
import { personalApproval, personalInput, usePersonalHistory } from "./personal-history.ts";
import { usePersonalDirectories } from "./personal-directories.ts";
import { usePersonalFiles } from "./personal-files.ts";
import { WorkspaceApproval } from "./room/workspace-approval.ts";
import { HumanInputForm } from "./room/human-input-form.ts";
import type { ApprovalAnswer, AskAnswer } from "./room/human-input-data.ts";
import { PersonalModelMenu } from "./personal-model-menu.ts";
import { RoomCard, roomCardStyles } from "./room/room-card.ts";
import { actionIcon } from "./room/card/activity.ts";
import { attachmentErrors, turnCard } from "./room/turn-card.ts";
import { usePersonalAttachments } from "./personal-attachments.ts";
import { PersonalSkillsPage, skillsNavIcon } from "./personal-skills.ts";
import { PersonalOptions } from "./personal-options.ts";
import { PersonalSplitPane } from "./personal-split-pane.ts";
import { usePersonalVoice } from "./personal-voice.ts";
import { decodeTranscript } from "./room/project-room.ts";
import { readTurnDetail } from "./room/room-turn-detail.ts";
import {
  EMPTY_QUEUE, armNextDelivery, clearQueuedRequests, enqueueItem, evaluateQueueAutoDispatch,
  pauseQueue, popQueuedItem, queuePauseLabels, removeQueuedItem, restoreFailedHead,
  resumeQueueAuto, updateQueuedItem, type ChatQueue, type QueuedMessage,
} from "./personal-queue.ts";
import { usePersonalStepDetails } from "./personal-step-details.ts";
import {
  formatFollowupReceipt, needsDesktopFollowup, sanitizeDesktopPreview,
  stripDesktopContext, usePersonalDesktop, type DesktopTakeoverPlan,
} from "./personal-desktop.ts";
import type { ChatConnectionsScope } from "./settings-contract.ts";
import { templatesApi } from "./template-client.ts";
import { scopedStorageKey, userScopeId } from "./user-scope.ts";

function code(error: unknown) {
  return object(error) && typeof error.code === "string" ? error.code : "";
}

function sendIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M12 19V5M6 11l6-6 6 6" }),
  ]);
}

function stopIcon() {
  return h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }, [
    h("rect", { x: 4.5, y: 4.5, width: 15, height: 15, rx: 3 }),
  ]);
}

function newChatIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" }),
    h("path", { d: "M18.375 2.625a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z" }),
  ]);
}

function workbenchIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
    h("path", { d: "M9 4v16M14 10h4M14 14h4" }),
  ]);
}

function copyIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 9, y: 5, width: 10, height: 12, rx: 2 }),
    h("path", { d: "M5 9v9a2 2 0 0 0 2 2h8" }),
  ]);
}

function checkIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "m5 12 5 5L20 7" }),
  ]);
}

function forkIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.85, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M14 20V5" }),
    h("path", { d: "m10 9 4-4 4 4" }),
    h("path", { d: "M14 15c0-3.2-2.2-5-5.5-5H5" }),
    h("path", { d: "M8.5 6.5 5 10l3.5 3.5" }),
  ]);
}

function retryIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2.1, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }),
    h("path", { d: "M21 3v6h-6" }),
  ]);
}

function spinnerIcon() {
  return h("svg", { class: "pc-spin", width: 15, height: 15, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M21 12a9 9 0 1 1-6.22-8.56" }),
  ]);
}

function runningHalfIcon() {
  return h("svg", { class: "pc-spin", width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" }, [
    h("circle", { cx: 12, cy: 12, r: 8.5, stroke: "currentColor", "stroke-width": 2 }),
    h("path", { d: "M12 3.5a8.5 8.5 0 0 0 0 17Z", fill: "currentColor" }),
  ]);
}

function doneSmallIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "m5.5 12.5 4.2 4.2L18.5 7.5" }),
  ]);
}

function pinIcon(pinned: boolean) {
  return h("svg", { width: 13, height: 13, viewBox: "0 0 24 24", fill: pinned ? "currentColor" : "none",
    stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M12 17v5" }),
    h("path", { d: "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" }),
  ]);
}

function slidersIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M4 6h16M4 12h16M4 18h16" }),
    h("circle", { cx: 9, cy: 6, r: 2, fill: "var(--pc-sidebar)" }),
    h("circle", { cx: 15, cy: 12, r: 2, fill: "var(--pc-sidebar)" }),
    h("circle", { cx: 10, cy: 18, r: 2, fill: "var(--pc-sidebar)" }),
  ]);
}

function chevronIcon(open: boolean) {
  return h("svg", {
    class: ["pc-chevron", open && "is-open"], width: 12, height: 12, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
  }, [
    h("path", { d: "m9 6 6 6-6 6" }),
  ]);
}

function archiveBoxIcon(restore = false) {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 3.5, y: 4, width: 17, height: 16, rx: 2.5 }),
    h("path", { d: "M3.5 9h17" }),
    restore
      ? h("path", { d: "M12 17v-5m-2.5 2.5L12 12l2.5 2.5" })
      : h("path", { d: "M12 12v5m-2.5-2.5L12 17l2.5-2.5" }),
  ]);
}

function moreVertIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }, [
    h("circle", { cx: 12, cy: 5.5, r: 1.65 }),
    h("circle", { cx: 12, cy: 12, r: 1.65 }),
    h("circle", { cx: 12, cy: 18.5, r: 1.65 }),
  ]);
}

function submenuArrowIcon() {
  return h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "m9 6 6 6-6 6" }),
  ]);
}

const PINNED_STORAGE_KEY = "ghrah.personal.pinned.v1";
const UNREAD_STORAGE_KEY = "ghrah.personal.unread.v1";

function readIdList(host: ObserverHost, baseKey: string): string[] {
  try {
    const raw = localStorage.getItem(scopedStorageKey(baseKey, userScopeId(host)));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && !!id) : [];
  } catch {
    return [];
  }
}

function writeIdList(host: ObserverHost, baseKey: string, ids: readonly string[]) {
  try {
    localStorage.setItem(scopedStorageKey(baseKey, userScopeId(host)), JSON.stringify(ids));
  } catch { /* 禁用存储时保留本次会话状态。 */ }
}

function readPinnedIds(host: ObserverHost): string[] {
  return readIdList(host, PINNED_STORAGE_KEY);
}

function writePinnedIds(host: ObserverHost, ids: readonly string[]) {
  writeIdList(host, PINNED_STORAGE_KEY, ids);
}

function readUnreadIds(host: ObserverHost): string[] {
  return readIdList(host, UNREAD_STORAGE_KEY);
}

function writeUnreadIds(host: ObserverHost, ids: readonly string[]) {
  writeIdList(host, UNREAD_STORAGE_KEY, ids);
}

const errors: Record<string, string> = {
  ATTACHMENT_NOT_FOUND: "此对话的附件不可用，请移除后重新添加。",
  WORKSPACE_UNAVAILABLE: "工作目录无法使用，请重新选择。消息已保留。",
  WORKSPACE_CHANGED: "工作区已经改变，请核对当前目录后再发送。",
  PRESET_CHANGED: "新会话权限已更新。请点击左侧工作区的 ＋，核对权限后再发送。草稿已保留。",
  START_REQUIRED: "助手已停用。要重新启动并发送这条消息吗？",
  MODEL_CHANGED: "对话的模型已变更，请核对模型后再发送。",
  REVISION_CONFLICT: "对话已在其他窗口修改，请核对后重试。",
  CHAT_PENDING: "暂未收到投递回执。请直接重试以核对原消息。",
  CHAT_BUSY: "请先等待或停止当前回复。",
  ROOM_READ_ONLY: "当前对话已无法继续，可以另开对话。",
  INVALID_ARGUMENT: "请检查输入内容和消息长度。",
  AGENT_UNAVAILABLE: "助手暂未就绪，请稍后重试。",
  ACCESS_DENIED: "当前没有发送权限。",
  IDEMPOTENCY_CONFLICT: "请求与原消息不符，请先查看历史记录。",
};

export const PersonalChat = defineComponent({
  props: { host: { type: Object as PropType<ObserverHost>, required: true } },
  emits: ["workbench"],
  setup({ host }, { emit, slots }) {
    const api = managementApi(host);
    const life = new AbortController();
    const { signal } = life;
    const name = ref("小九");
    const list = shallowRef<Chat[]>([]);
    const before = ref<number | null>(null);
    const listing = ref(false);
    const archived = ref(false);
    let directory: AbortController | undefined;
    let selection: AbortController | undefined;
    const listError = ref(false);
    const current = shallowRef<Chat | null>(null);
    const models = shallowRef<readonly string[]>([]);
    const endpoint = ref("");
    const checking = ref(false);
    const modelError = ref(false);
    const configuring = ref(false);
    const skillsEnabled = ref(false);
    const activeView = ref<"chat" | "skills">("chat");
    const pinnedIds = shallowRef<readonly string[]>(readPinnedIds(host));
    const unreadIds = shallowRef<readonly string[]>(readUnreadIds(host));
    const runningExpanded = ref(true);
    const idleExpanded = ref(true);
    const completedIds = shallowRef<ReadonlySet<string>>(new Set());
    const relNow = ref(Date.now());
    const rowMenu = shallowRef<{ chat: Chat; x: number; y: number } | null>(null);
    const openSubmenu = ref<"copy" | "fork" | "split" | null>(null);
    const renamingChatId = ref<string | null>(null);
    const renamingTitle = ref("");
    const renamingBusy = ref(false);
    const renameInput = ref<HTMLInputElement>();
    const splitChat = shallowRef<Chat | null>(null);
    const deletingChat = shallowRef<Chat | null>(null);
    const deleteDialog = ref<HTMLDialogElement>();
    const deletingBusy = ref(false);
    const deleteError = ref("");
    const rowActionBusyId = ref<string | null>(null);
    const sidebarToast = ref("");
    let toastTimer: number | undefined;
    const forkEnabled = ref(false);
    const forking = ref(false);
    const forkError = ref("");
    const approvalMode = ref<ApprovalMode>(readApprovalMode(host));
    const settingsReady = ref(false);
    const sessionDeliveries = new Set<string>();
    const autoHandledPlans = new Set<string>();
    const autoHandledApprovals = new Set<string>();
    let catalog: AbortController | undefined;
    const input = ref<HTMLTextAreaElement>();
    const history = usePersonalHistory(host, current);
    const { log, turns, reading, waiting, active } = history;
    const files = usePersonalFiles(host, current, turns, log);
    const stepDetails = usePersonalStepDetails(host, current);
    const desktop = usePersonalDesktop(host, current);
    const nav = ref<HTMLElement>();
    const text = ref("");
    const busy = ref(false);
    const problem = ref("");
    let attempt: Send | null = null;
    const outgoing = shallowRef<Send | null>(null);
    const queues = shallowRef<ReadonlyMap<string, ChatQueue>>(new Map());
    const editingQueueId = ref<string | null>(null);
    const editingQueueText = ref("");
    const editingQueueAttachments = shallowRef<readonly Attachment[]>([]);
    const lastAcceptedDelivery = new Map<string, string>();
    const away = ref(false);
    const copied = ref("");
    const copyFailed = ref("");
    let copyTimer: number | undefined;
    let relTimer: number | undefined;

    function togglePin(chatId: string) {
      const next = pinnedIds.value.includes(chatId)
        ? pinnedIds.value.filter(id => id !== chatId)
        : [chatId, ...pinnedIds.value];
      pinnedIds.value = next;
      writePinnedIds(host, next);
    }

    function setUnread(chatId: string, unread: boolean) {
      const has = unreadIds.value.includes(chatId);
      if (unread === has) return;
      const next = unread ? [chatId, ...unreadIds.value] : unreadIds.value.filter(id => id !== chatId);
      unreadIds.value = next;
      writeUnreadIds(host, next);
    }

    function showToast(msg: string) {
      sidebarToast.value = msg;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => { sidebarToast.value = ""; }, 2200);
    }

    function closeRowMenu() {
      rowMenu.value = null;
      openSubmenu.value = null;
    }

    function openRowMenuAt(chat: Chat, x: number, y: number) {
      const menuW = 216;
      const menuH = 312;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
      const vh = typeof window !== "undefined" ? window.innerHeight : 800;
      rowMenu.value = {
        chat,
        x: Math.max(8, Math.min(x, vw - menuW - 8)),
        y: Math.max(8, Math.min(y, vh - menuH - 8)),
      };
      openSubmenu.value = null;
    }

    function openRowMenuFromButton(chat: Chat, e: MouseEvent) {
      e.stopPropagation();
      if (rowMenu.value?.chat.chat_id === chat.chat_id) {
        closeRowMenu();
        return;
      }
      const btn = e.currentTarget as HTMLElement | null;
      const btnRect = btn?.getBoundingClientRect();
      const rowRect = btn?.closest(".pc-chat-row")?.getBoundingClientRect();
      const anchor = btnRect && btnRect.width > 0 ? btnRect : rowRect;
      if (anchor && anchor.width > 0) {
        openRowMenuAt(chat, Math.max(12, anchor.right - 204), anchor.bottom + 4);
      } else {
        openRowMenuAt(chat, e.clientX, e.clientY);
      }
    }

    watch(rowMenu, (menu, _, cleanup) => {
      if (!menu) return;
      const onDown = (e: Event) => {
        const target = e.target;
        if (target instanceof Element && !target.closest(".pc-row-menu") && !target.closest(".pc-row-more-btn")) {
          closeRowMenu();
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") { e.preventDefault(); closeRowMenu(); }
      };
      document.addEventListener("pointerdown", onDown, true);
      document.addEventListener("keydown", onKey, true);
      cleanup(() => {
        document.removeEventListener("pointerdown", onDown, true);
        document.removeEventListener("keydown", onKey, true);
      });
    });

    function startInlineRename(chat: Chat) {
      closeRowMenu();
      if (chat.archived || renamingBusy.value) return;
      renamingChatId.value = chat.chat_id;
      renamingTitle.value = chat.title;
      void nextTick(() => {
        renameInput.value?.focus();
        renameInput.value?.select();
      });
    }

    function cancelInlineRename() {
      renamingChatId.value = null;
      renamingTitle.value = "";
    }

    async function commitInlineRename(chat: Chat) {
      if (renamingBusy.value || renamingChatId.value !== chat.chat_id) return;
      const nextName = renamingTitle.value.trim();
      const byteLen = new TextEncoder().encode(nextName).length;
      if (!nextName || nextName === chat.title || byteLen > 160) {
        cancelInlineRename();
        if (byteLen > 160) showToast("对话名称不能超过 160 字节");
        return;
      }
      renamingBusy.value = true;
      try {
        let revision = chat.revision;
        if (revision === null) {
          const latest = await api.room(chat.project_id, chat.room_id, signal);
          revision = latest.revision;
        }
        const updated = room(await api.call("room-update", {
          project_id: chat.project_id,
          room_id: chat.room_id,
          expected_revision: revision,
          name: nextName,
        }, signal));
        if (signal.aborted) return;
        const patched: Chat = { ...chat, title: updated.name, revision: updated.revision, archived: updated.archived };
        list.value = list.value.map(item => item.chat_id === chat.chat_id ? patched : item);
        if (current.value?.chat_id === chat.chat_id) current.value = patched;
        if (splitChat.value?.chat_id === chat.chat_id) splitChat.value = patched;
        showToast("已重命名");
      } catch {
        if (!signal.aborted) showToast("重命名失败，请稍后重试");
      } finally {
        renamingBusy.value = false;
        cancelInlineRename();
      }
    }

    async function toggleArchiveChat(chat: Chat) {
      closeRowMenu();
      if (rowActionBusyId.value || busy.value) return;
      if (!chat.archived && isChatRunning(chat)) {
        showToast("对话仍在运行中，请先停止后再归档");
        return;
      }
      rowActionBusyId.value = chat.chat_id;
      try {
        let revision = chat.revision;
        if (revision === null) {
          const latest = await api.room(chat.project_id, chat.room_id, signal);
          revision = latest.revision;
        }
        const action = chat.archived ? "room-restore" : "room-archive";
        const updated = room(await api.call(action, {
          project_id: chat.project_id,
          room_id: chat.room_id,
          expected_revision: revision,
        }, signal));
        if (signal.aborted) return;
        const patched: Chat = { ...chat, title: updated.name, revision: updated.revision, archived: updated.archived };
        if (patched.archived && queueOf(patched.chat_id).items.length) {
          setQueue(patched.chat_id, pauseQueue(queueOf(patched.chat_id), "switched"));
          if (current.value?.chat_id === patched.chat_id) cancelEditQueued();
        }
        if (current.value?.chat_id === patched.chat_id) {
          current.value = patched;
          void history.read();
        }
        if (splitChat.value?.chat_id === patched.chat_id) splitChat.value = patched;
        if (archived.value !== patched.archived) {
          list.value = list.value.filter(item => item.chat_id !== patched.chat_id);
        } else {
          list.value = list.value.map(item => item.chat_id === patched.chat_id ? patched : item);
        }
        showToast(patched.archived ? "已归档" : "已恢复对话");
      } catch {
        if (!signal.aborted) showToast("操作失败，请刷新后重试");
      } finally {
        rowActionBusyId.value = null;
      }
    }

    function requestDeleteChat(chat: Chat) {
      closeRowMenu();
      if (!chat.archived && isChatRunning(chat)) {
        showToast("对话仍在运行中，请先停止后再删除");
        return;
      }
      deletingChat.value = chat;
      deleteError.value = "";
      void nextTick(() => deleteDialog.value?.showModal());
    }

    async function confirmDeleteChat() {
      const targetChat = deletingChat.value;
      if (!targetChat || deletingBusy.value) return;
      deletingBusy.value = true;
      deleteError.value = "";
      try {
        await api.call("personal-chat-delete", { chat_id: targetChat.chat_id }, signal);
        if (signal.aborted) return;
        deleteDialog.value?.close();
        deletingChat.value = null;
        list.value = list.value.filter(item => item.chat_id !== targetChat.chat_id);
        if (pinnedIds.value.includes(targetChat.chat_id)) togglePin(targetChat.chat_id);
        setUnread(targetChat.chat_id, false);
        setQueue(targetChat.chat_id, EMPTY_QUEUE);
        if (splitChat.value?.chat_id === targetChat.chat_id) splitChat.value = null;
        if (current.value?.chat_id === targetChat.chat_id) select(null);
        showToast("已删除对话");
      } catch (error) {
        if (!signal.aborted) {
          deleteError.value = object(error) && error.code === "CHAT_BUSY"
            ? "对话仍在运行，请先停止后再删除。"
            : "删除失败，请稍后重试。";
        }
      } finally {
        if (!signal.aborted) deletingBusy.value = false;
      }
    }

    async function loadLatestTurnsForChat(chat: Chat): Promise<readonly TurnData[]> {
      if (current.value?.chat_id === chat.chat_id && (turns.value.length || history.inheritedTurns.value.length)) {
        return turns.value.length ? turns.value : history.inheritedTurns.value;
      }
      const scope = { projectId: chat.project_id, roomId: chat.room_id };
      const page = decodeTranscript(await host.request("/api/project-room/transcript", "POST", {
        body: { project_id: chat.project_id, room_id: chat.room_id, before: null }, signal,
      }), scope);
      const own = await Promise.all(page.turns.map(row => row.detail_pending ? readTurnDetail(host, scope, row, signal) : row));
      if (own.length || !chat.forked || !chat.agent_id || !chat.branch_id) return own;
      const inherited = await api.call("project-agent-branch-transcript", {
        project_id: chat.project_id,
        agent_id: chat.agent_id,
        branch_id: chat.branch_id,
      }, signal);
      if (object(inherited) && Array.isArray(inherited.turns)) {
        return inherited.turns.filter((row): row is TurnData => object(row) && typeof row.delivery_id === "string");
      }
      return own;
    }

    async function copyChatField(chat: Chat, kind: "title" | "reply" | "id") {
      closeRowMenu();
      try {
        let value = kind === "title" ? chat.title : kind === "id" ? chat.chat_id : "";
        if (kind === "reply") {
          const rows = await loadLatestTurnsForChat(chat);
          const latest = [...rows].reverse().find(r => !!r.reply?.text?.trim());
          if (!latest?.reply?.text) {
            showToast("该对话暂无可复制的回复");
            return;
          }
          value = latest.reply.text;
        }
        await navigator.clipboard.writeText(value);
        showToast(kind === "title" ? "已复制标题" : kind === "reply" ? "已复制最新回复" : "已复制对话 ID");
      } catch {
        showToast("复制失败，请检查剪贴板权限");
      }
    }

    async function forkChatFromSidebar(chat: Chat, openInSplit = false) {
      closeRowMenu();
      if (!forkEnabled.value || chat.archived || forking.value || busy.value) return;
      forking.value = true;
      try {
        const rows = await loadLatestTurnsForChat(chat);
        const settled = [...rows].reverse().find(
          r => !!r.turn_id && ["completed", "failed", "interrupted"].includes(r.state),
        );
        if (!settled?.turn_id) {
          showToast("暂无已结算回复可分叉");
          return;
        }
        const created = forkedChat(await api.call("personal-chat-fork", {
          chat_id: chat.chat_id,
          turn_id: settled.turn_id,
          new_chat_id: newId(),
        }, signal));
        if (signal.aborted) return;
        if (archived.value) showList(false);
        list.value = [created, ...list.value.filter(c => c.chat_id !== created.chat_id)];
        if (openInSplit) {
          activeView.value = "chat";
          splitChat.value = created;
          showToast("已在右侧分屏打开分叉对话");
        } else {
          select(created);
          showToast("已创建分叉对话");
        }
      } catch {
        if (!signal.aborted) showToast("分叉失败，请稍后重试");
      } finally {
        if (!signal.aborted) forking.value = false;
      }
    }

    function openInSplitPane(chat: Chat) {
      closeRowMenu();
      activeView.value = "chat";
      splitChat.value = chat;
    }

    function promoteSplitToMain(chat: Chat) {
      const prev = current.value;
      splitChat.value = prev && prev.chat_id !== chat.chat_id ? prev : null;
      select(chat);
    }

    function markCompleted(chatId: string, done: boolean) {
      const next = new Set(completedIds.value);
      if (done) next.add(chatId);
      else next.delete(chatId);
      completedIds.value = next;
    }

    function patchChatMeta(chatId: string, patch: Partial<Pick<Chat, "running" | "updated_at">>) {
      list.value = list.value.map(c => c.chat_id === chatId ? { ...c, ...patch } : c);
    }

    function queueOf(chatId: string | undefined): ChatQueue {
      return chatId ? (queues.value.get(chatId) ?? EMPTY_QUEUE) : EMPTY_QUEUE;
    }
    function setQueue(chatId: string, next: ChatQueue) {
      const map = new Map(queues.value);
      if (next.items.length) map.set(chatId, next);
      else map.delete(chatId);
      queues.value = map;
    }
    const currentQueue = computed(() => queueOf(current.value?.chat_id));
    const inFlight = computed(() => waiting.value || (!busy.value && !!outgoing.value));
    function isChatRunning(c: Chat): boolean {
      if (c.chat_id === current.value?.chat_id) return inFlight.value || history.stopping.value;
      return !!c.running;
    }
    const hasPendingApproval = computed(() => turns.value.some(t => !!personalInput(t)));
    const hasPendingDesktopPlan = computed(() => desktop.hasPendingPlan(current.value, turns.value));
    function currentActiveDeliveryId(): string | null {
      const pending = [...turns.value].reverse().find(t => t.state === "pending");
      return active.value?.delivery_id ?? pending?.delivery_id
        ?? (current.value ? lastAcceptedDelivery.get(current.value.chat_id) ?? null : null);
    }
    function cancelEditQueued() {
      editingQueueId.value = null;
      editingQueueText.value = "";
      editingQueueAttachments.value = [];
    }
    function startEditQueued(item: QueuedMessage) {
      editingQueueId.value = item.id;
      editingQueueText.value = item.text;
      editingQueueAttachments.value = [...item.attachments];
    }
    function saveEditQueued() {
      const chat = current.value;
      const id = editingQueueId.value;
      if (!chat || !id || (!editingQueueText.value.trim() && !editingQueueAttachments.value.length)) return;
      setQueue(chat.chat_id, updateQueuedItem(queueOf(chat.chat_id), id, editingQueueText.value, editingQueueAttachments.value));
      cancelEditQueued();
    }
    function removeQueued(id: string) {
      const chat = current.value;
      if (!chat) return;
      if (editingQueueId.value === id) cancelEditQueued();
      setQueue(chat.chat_id, removeQueuedItem(queueOf(chat.chat_id), id));
    }
    function clearQueue() {
      const chat = current.value;
      if (!chat) return;
      cancelEditQueued();
      setQueue(chat.chat_id, EMPTY_QUEUE);
    }
    function resumeAuto() {
      const chat = current.value;
      if (!chat || !inFlight.value || history.stopping.value) return;
      setQueue(chat.chat_id, resumeQueueAuto(queueOf(chat.chat_id), currentActiveDeliveryId()));
    }

    function trackScroll() {
      const el = log.value;
      away.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 100;
    }
    function toBottom() {
      if (log.value) log.value.scrollTop = log.value.scrollHeight;
      away.value = false;
    }
    watch(turns, rows => {
      const request = outgoing.value;
      if (request && rows.some(row => row.client_request_id === request.client_request_id)) {
        outgoing.value = null;
      }
    });
    watch(waiting, (nowWaiting, prevWaiting) => {
      const chat = current.value;
      if (!chat) return;
      if (nowWaiting) {
        markCompleted(chat.chat_id, false);
        patchChatMeta(chat.chat_id, { running: true });
      } else if (prevWaiting) {
        const last = turns.value[turns.value.length - 1];
        patchChatMeta(chat.chat_id, { running: false, updated_at: new Date().toISOString() });
        if (last?.state === "completed") markCompleted(chat.chat_id, true);
      }
    });
    async function copyReply(id: string, value: string) {
      const chat = current.value?.chat_id;
      let ok = false;
      try { await navigator.clipboard.writeText(value); ok = true; } catch { /* 保留手动复制。 */ }
      if (signal.aborted || current.value?.chat_id !== chat) return;
      copied.value = ok ? id : "";
      copyFailed.value = ok ? "" : id;
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => { copied.value = copyFailed.value = ""; }, 2000);
    }
    onUnmounted(() => { window.clearTimeout(copyTimer); window.clearInterval(relTimer); window.clearTimeout(toastTimer); });
    const voice = usePersonalVoice({
      host,
      getText: () => text.value,
      setText: next => edit(next),
      disabled: computed(() => busy.value || configuring.value || !!current.value?.archived || history.readOnly.value),
    });
    const attachments = usePersonalAttachments(host, current, busy, () => edit(text.value));
    const folders = usePersonalDirectories(host, current, waiting, () => {
      edit(text.value);
      if (current.value) {
        const q = queueOf(current.value.chat_id);
        if (q.items.length) {
          setQueue(current.value.chat_id, pauseQueue(clearQueuedRequests(q), "workspace_changed"));
        }
        files.changed();
      }
      focus();
    });

    function key() { return "ghrah.personal.v1." + (current.value?.chat_id ?? "new"); }
    function save() {
      const draft = { text: text.value, attempt, attachments: attachments.draft.value, directory: folders.draft.value, endpoint: endpoint.value, base: current.value?.endpoint };
      try { writeDraft(host, key(), JSON.stringify(draft)); }
      catch { /* 禁用存储时仍可在当前页面重试。 */ }
    }
    function resizeInput() {
      const el = input.value;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 168) + "px";
    }
    function edit(value: string) {
      text.value = value;
      attempt = null;
      problem.value = "";
      save();
      void nextTick(resizeInput);
    }
    function focus() { void nextTick(() => { resizeInput(); input.value?.focus(); }); }
    watch([text, busy], () => void nextTick(resizeInput));

    async function loadList() {
      if (listing.value) return;
      directory = new AbortController();
      const pending = directory.signal;
      listing.value = true;
      listError.value = false;
      try {
        const page = chatList(await api.call("personal-chat-list", { before: before.value, archived: archived.value }, pending));
        if (pending.aborted) return;
        name.value = page.name;
        skillsEnabled.value = page.skills;
        forkEnabled.value = page.fork;
        attachments.enabled.value = page.attachments;
        const ids = new Set(list.value.map(c => c.chat_id));
        list.value = list.value.concat(page.items.filter(c => !ids.has(c.chat_id)));
        before.value = page.next;
      } catch {
        if (!pending.aborted) listError.value = true;
      } finally { if (!pending.aborted) listing.value = false; }
    }

    function showList(archive: boolean) {
      directory?.abort();
      listing.value = false;
      listError.value = false;
      archived.value = archive;
      before.value = null;
      list.value = [];
      void loadList();
    }

    function update(chat: Chat) {
      if (chat.chat_id !== current.value?.chat_id) return;
      current.value = chat;
      if (archived.value !== chat.archived) showList(chat.archived);
      else list.value = list.value.map(c => c.chat_id === chat.chat_id ? chat : c);
    }

    async function refreshChat(conflict = "REVISION_CONFLICT") {
      const chat = current.value;
      if (!chat) return;
      selection?.abort();
      selection = new AbortController();
      const pending = selection.signal;
      try {
        const [latest] = chatList(await api.call("personal-chat-list", { chat_id: chat.chat_id }, pending)).items;
        if (pending.aborted) return;
        if (!latest || latest.chat_id !== chat.chat_id || latest.room_id !== chat.room_id
            || latest.project_id !== chat.project_id) throw new TypeError();
        update(latest);
        if (chat.endpoint !== latest.endpoint && !attempt) conflict = "MODEL_CHANGED";
        if (conflict) {
          if (conflict === "MODEL_CHANGED") {
            endpoint.value = latest.endpoint;
            attempt = null;
            save();
          }
          problem.value = conflict;
          void history.read();
        }
      } catch { if (!pending.aborted && conflict) problem.value = conflict; }
    }

    async function refreshModels() {
      catalog?.abort();
      catalog = new AbortController();
      const request = catalog.signal;
      checking.value = true;
      modelError.value = false;
      try {
        const options = await templatesApi(host).endpoints(request);
        if (request.aborted) return;
        models.value = options;
        endpoint.value = draftEndpoint(options, endpoint.value, attempt);
        if (!current.value && text.value) save();
      } catch {
        if (!request.aborted) modelError.value = true;
      } finally {
        if (!request.aborted) checking.value = false;
      }
    }

    const connections: ChatConnectionsScope = {
      connectionsOnly: true, open: true, route: "connections",
      setAvailable() { settingsReady.value = true; },
      close() {
        if (!configuring.value || signal.aborted) return;
        configuring.value = false;
        void refreshModels();
        focus();
      },
    };

    function select(chat: Chat | null, sending = false) {
      activeView.value = "chat";
      closeRowMenu();
      if (voice.listening.value) voice.stop();
      if (chat) setUnread(chat.chat_id, false);
      const previousChatId = current.value?.chat_id;
      if (!sending && previousChatId && previousChatId !== chat?.chat_id) {
        const previousQueue = queueOf(previousChatId);
        if (previousQueue.items.length) setQueue(previousChatId, pauseQueue(previousQueue, "switched"));
        cancelEditQueued();
      }
      if (!sending) outgoing.value = null;
      away.value = false;
      copied.value = copyFailed.value = "";
      selection?.abort();
      history.reset();
      if (!chat && archived.value) showList(false);
      current.value = chat;
      if (!sending && chat) {
        const targetQueue = queueOf(chat.chat_id);
        if (targetQueue.items.length && targetQueue.armedDeliveryId) {
          setQueue(chat.chat_id, pauseQueue(targetQueue, "switched"));
        }
      }
      problem.value = "";
      let raw = null;
      try { raw = readDraft(host, key()); } catch { /* 存储不可用。 */ }
      const draft = restoreDraft(raw, chat);
      folders.reset(draft.directory);
      attachments.reset(draft.attachments);
      text.value = draft.text;
      attempt = draft.attempt;
      endpoint.value = chat ? draft.endpoint || chat.endpoint : draftEndpoint(models.value, draft.endpoint, attempt);
      if (attempt) problem.value = "UNKNOWN";
      if (chat) {
        void history.read();
        void refreshChat("");
        void nextTick(() => nav.value?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
      }
      focus();
    }

    function canSend(model: string) {
      return !folders.applying.value && !folders.loading.value && !folders.failed.value
        && (!folders.current.value.path || folders.current.value.available || !!attempt)
        && !busy.value && !inFlight.value && !history.controlling.value && !current.value?.archived
        && !history.readOnly.value && !history.failed.value && !(reading.value && !history.older.value)
        && !configuring.value && !modelError.value && !checking.value
        && !attachments.blocked.value && (!!text.value.trim() || !!attachments.ids.value.length)
        && (!attempt || JSON.stringify(attempt.attachment_ids ?? []) === JSON.stringify(attachments.ids.value))
        && models.value.includes(model);
    }

    function canQueue() {
      return !!current.value && !current.value.archived && !history.readOnly.value
        && !busy.value && !configuring.value && !attempt && !attachments.blocked.value
        && (inFlight.value || history.stopping.value)
        && (!!text.value.trim() || !!attachments.ids.value.length);
    }

    function canDispatchQueued(item: QueuedMessage, model: string) {
      const hasAttachments = item.attachments.length > 0;
      return !!current.value && !current.value.archived && !history.readOnly.value
        && !folders.applying.value && !folders.loading.value && !folders.failed.value
        && (!folders.current.value.path || folders.current.value.available || !!item.request)
        && !busy.value && !inFlight.value && !history.stopping.value
        && !history.failed.value && !(reading.value && !history.older.value)
        && !configuring.value && !modelError.value && !checking.value
        && !attempt && !hasPendingApproval.value && !hasPendingDesktopPlan.value
        && (!hasAttachments || attachments.enabled.value)
        && (!!item.text.trim() || hasAttachments)
        && models.value.includes(model);
    }

    function enqueue() {
      const chat = current.value;
      if (voice.listening.value) voice.stop();
      if (!chat || !canQueue()) return;
      const readyFiles = attachments.ready.value;
      setQueue(chat.chat_id, enqueueItem(
        queueOf(chat.chat_id),
        { text: text.value, attachments: readyFiles },
        currentActiveDeliveryId(),
      ));
      if (readyFiles.length) attachments.remove(readyFiles.map(a => a.attachment_id));
      edit("");
      focus();
    }

    function stopCurrentTurn(target: TurnData) {
      const chat = current.value;
      if (chat && queueOf(chat.chat_id).items.length) {
        setQueue(chat.chat_id, pauseQueue(queueOf(chat.chat_id), "stopped"));
      }
      void history.stop(target);
    }

    async function respondToApproval(turn: TurnData, answer: ApprovalAnswer) {
      const chat = current.value;
      if (!answer.approve && chat && queueOf(chat.chat_id).items.length) {
        setQueue(chat.chat_id, pauseQueue(queueOf(chat.chat_id), "approval_denied"));
      }
      return history.respond(turn, answer);
    }

    async function sendDesktopFollowup(rawText: string, followup = true) {
      const chat = current.value;
      const model = endpoint.value;
      if (!chat || chat.archived || history.readOnly.value || busy.value || inFlight.value
        || history.stopping.value || !models.value.includes(model)) return;
      const payloadText = desktop.attachContextIfNeeded(rawText, followup);
      const request: Send = {
        chat_id: chat.chat_id,
        client_request_id: newId(),
        ...(folders.current.value.revision ? { workspace_revision: folders.current.value.revision } : {}),
        mode: "existing",
        endpoint: model,
        text: payloadText,
        ...(model !== chat.endpoint ? { expected_endpoint: chat.endpoint } : {}),
      };
      selection?.abort();
      busy.value = true;
      outgoing.value = request;
      void nextTick(toBottom);
      problem.value = "";
      try {
        const ack = await api.call("personal-chat-send", { ...request, confirm_start: false }, signal);
        if (signal.aborted) return;
        const updated: Chat = { ...accepted(ack, request, chat), running: true };
        const deliveryId = object(ack) && typeof ack.delivery_id === "string" ? ack.delivery_id : null;
        if (deliveryId) {
          lastAcceptedDelivery.set(updated.chat_id, deliveryId);
          sessionDeliveries.add(deliveryId);
        }
        markCompleted(updated.chat_id, false);
        list.value = [updated, ...list.value.filter(c => c.chat_id !== updated.chat_id)];
        current.value = updated;
        setQueue(updated.chat_id, armNextDelivery(queueOf(updated.chat_id), deliveryId));
        void history.read(false, true);
      } catch (error) {
        outgoing.value = null;
        problem.value = code(error) || "UNKNOWN";
      } finally {
        busy.value = false;
      }
    }

    async function runDesktopPlan(plan: DesktopTakeoverPlan, turn: TurnData, onlyIndex?: number) {
      const chat = current.value;
      if (!desktop.controller || !chat || desktop.running.value) return;
      const result = await desktop.controller.runPlan(plan, turn.turn_id ?? turn.delivery_id, onlyIndex);
      if (signal.aborted || current.value?.chat_id !== chat.chat_id) return;
      if (result.status === "failed" || result.status === "partial") {
        if (queueOf(chat.chat_id).items.length) {
          setQueue(chat.chat_id, pauseQueue(queueOf(chat.chat_id), "turn_failed"));
        }
        return;
      }
      if (onlyIndex === undefined && needsDesktopFollowup(plan, result)) {
        const rounds = desktop.followupRounds.get(chat.chat_id) ?? 0;
        if (rounds < 3) {
          desktop.followupRounds.set(chat.chat_id, rounds + 1);
          await sendDesktopFollowup(formatFollowupReceipt(result), true);
        }
      }
    }

    async function rejectDesktopPlan(plan: DesktopTakeoverPlan, turn: TurnData) {
      const chat = current.value;
      if (!desktop.controller || !chat) return;
      if (queueOf(chat.chat_id).items.length) {
        setQueue(chat.chat_id, pauseQueue(queueOf(chat.chat_id), "approval_denied"));
      }
      await desktop.controller.rejectPlan(plan, turn.turn_id ?? turn.delivery_id);
    }

    async function undoDesktopPlan(planId: string) {
      if (!desktop.controller || desktop.running.value) return;
      await desktop.controller.undoPlan(planId);
    }

    async function retryDesktopPlan(turn: TurnData) {
      const original = stripDesktopContext(turn.text).userText.trim();
      const prompt = original
        ? `${original}\n请重新按上下文 caps 与 desktop_batch 工具格式规划桌面操作，不要输出无效 JSON。`
        : "请重新按上下文 caps 与 desktop_batch 工具格式规划桌面操作。";
      await sendDesktopFollowup(prompt, true);
    }

    async function dispatchQueued(itemId?: string, confirm = false) {
      const chat = current.value;
      const model = endpoint.value;
      if (!chat) return;
      const beforeQueue = queueOf(chat.chat_id);
      const targetItem = itemId ? beforeQueue.items.find(i => i.id === itemId) : beforeQueue.items[0];
      if (!targetItem || !canDispatchQueued(targetItem, model)) return;
      const isHead = beforeQueue.items[0]?.id === targetItem.id;
      if (isHead && beforeQueue.error === "START_REQUIRED" && !confirm) return;
      const wireText = desktop.attachContextIfNeeded(targetItem.text);
      const request: Send = targetItem.request ?? {
        chat_id: chat.chat_id,
        client_request_id: targetItem.client_request_id,
        ...(targetItem.attachments.length ? { attachment_ids: targetItem.attachments.map(a => a.attachment_id) } : {}),
        ...(folders.current.value.revision ? { workspace_revision: folders.current.value.revision } : {}),
        mode: "existing",
        endpoint: model,
        text: wireText,
        ...(model !== chat.endpoint ? { expected_endpoint: chat.endpoint } : {}),
      };
      if (editingQueueId.value === targetItem.id) cancelEditQueued();
      const { next } = popQueuedItem(beforeQueue, targetItem.id);
      setQueue(chat.chat_id, next);
      selection?.abort();
      busy.value = true;
      outgoing.value = request;
      void nextTick(toBottom);
      problem.value = "";
      try {
        const ack = await api.call("personal-chat-send", { ...request, confirm_start: confirm }, signal);
        if (signal.aborted) return;
        const updated: Chat = { ...accepted(ack, request, chat), running: true };
        const deliveryId = object(ack) && typeof ack.delivery_id === "string" ? ack.delivery_id : null;
        if (deliveryId) {
          lastAcceptedDelivery.set(updated.chat_id, deliveryId);
          sessionDeliveries.add(deliveryId);
        }
        markCompleted(updated.chat_id, false);
        if (archived.value) showList(false);
        list.value = [updated, ...list.value.filter(c => c.chat_id !== updated.chat_id)];
        current.value = updated;
        setQueue(updated.chat_id, armNextDelivery(queueOf(updated.chat_id), deliveryId));
        void history.read(false, true);
      } catch (error) {
        outgoing.value = null;
        let errCode = code(error) || "UNKNOWN";
        if (["BRANCH_CONFIGURATION_CONFLICT", "BRANCH_HEAD_CONFLICT"].includes(errCode)) errCode = "MODEL_CHANGED";
        const invalidateRequest = ["REVISION_CONFLICT", "WORKSPACE_UNAVAILABLE", "MODEL_CHANGED",
          "MODEL_UNAVAILABLE", "ATTACHMENT_NOT_FOUND"].includes(errCode);
        if (errCode === "REVISION_CONFLICT") errCode = "WORKSPACE_CHANGED";
        setQueue(chat.chat_id, restoreFailedHead(queueOf(chat.chat_id), targetItem, invalidateRequest ? null : request, errCode));
        if (errCode === "MODEL_CHANGED" || errCode === "ROOM_READ_ONLY") {
          await refreshChat(errCode);
        } else if (errCode === "WORKSPACE_CHANGED" || errCode === "WORKSPACE_UNAVAILABLE") {
          await folders.load();
          if (current.value) files.changed();
        } else if (errCode === "CHAT_BUSY") {
          await history.read();
        } else if (errCode === "MODEL_UNAVAILABLE") {
          void refreshModels();
        }
      } finally {
        busy.value = false;
        focus();
      }
    }

    async function send(confirm = false) {
      if (voice.listening.value) voice.stop();
      const model = endpoint.value;
      if (!canSend(model) || (problem.value === "START_REQUIRED" && !confirm)) return;
      if (current.value) desktop.followupRounds.delete(current.value.chat_id);
      const wireText = desktop.attachContextIfNeeded(text.value);
      const request = attempt ?? {
        chat_id: current.value?.chat_id ?? attachments.draft.value?.chat_id ?? newId(), client_request_id: newId(),
        ...(attachments.ids.value.length ? { attachment_ids: attachments.ids.value } : {}),
        ...(current.value ? (folders.current.value.revision ? { workspace_revision: folders.current.value.revision } : {})
          : folders.draft.value ? { directory: folders.draft.value } : {}),
        mode: current.value ? "existing" : "new", endpoint: model, text: wireText,
        ...(current.value && model !== current.value.endpoint ? { expected_endpoint: current.value.endpoint } : {}),
      };
      selection?.abort();
      attempt = request;
      save();
      busy.value = true;
      outgoing.value = request;
      void nextTick(toBottom);
      problem.value = "";
      try {
        const ack = await api.call("personal-chat-send", { ...request, confirm_start: confirm }, signal);
        if (signal.aborted) return;
        const chat: Chat = { ...accepted(ack, request, current.value), running: true };
        const deliveryId = object(ack) && typeof ack.delivery_id === "string" ? ack.delivery_id : null;
        if (deliveryId) {
          lastAcceptedDelivery.set(chat.chat_id, deliveryId);
          sessionDeliveries.add(deliveryId);
        }
        markCompleted(chat.chat_id, false);
        const draft = attachments.draft.value;
        if (draft) {
          if (draft.project_id !== chat.project_id || draft.room_id !== chat.room_id) throw new TypeError();
          chat.title = draft.title;
        }
        attachments.remove(request.attachment_ids ?? []);
        if (archived.value) showList(false);
        list.value = [chat, ...list.value.filter(c => c.chat_id !== chat.chat_id)];
        const continuing = !!current.value;
        if (continuing) current.value = chat;
        else {
          endpoint.value = "";
          folders.draft.value = undefined;
        }
        edit("");
        if (continuing) void history.read(false, true);
        else select(chat, true);
      } catch (error) {
        outgoing.value = null;
        problem.value = code(error) || "UNKNOWN";
        if (["BRANCH_CONFIGURATION_CONFLICT", "BRANCH_HEAD_CONFLICT"].includes(problem.value)) {
          problem.value = "MODEL_CHANGED";
        }
        if (problem.value === "MODEL_CHANGED" || problem.value === "ROOM_READ_ONLY") {
          await refreshChat(problem.value);
        } else if (problem.value === "REVISION_CONFLICT" || problem.value === "WORKSPACE_UNAVAILABLE") {
          if (problem.value === "REVISION_CONFLICT") {
            problem.value = !current.value && request.directory?.preset_revision ? "PRESET_CHANGED" : "WORKSPACE_CHANGED";
          }
          attempt = null;
          save();
          await folders.load();
          if (current.value) files.changed();
          else if (problem.value === "PRESET_CHANGED") showList(false);
        } else if (problem.value === "CHAT_BUSY") {
          await history.read();
        } else if (problem.value === "MODEL_UNAVAILABLE") {
          problem.value = "";
          void refreshModels();
        }
      }
      finally { busy.value = false; focus(); }
    }

    async function forkFromTurn(turn: TurnData) {
      const chat = current.value;
      if (!chat || !turn.turn_id || forking.value || busy.value || waiting.value) return;
      forking.value = true;
      forkError.value = "";
      try {
        const created = forkedChat(await api.call("personal-chat-fork", {
          chat_id: chat.chat_id,
          turn_id: turn.turn_id,
          new_chat_id: newId(),
        }, signal));
        if (signal.aborted) return;
        if (archived.value) showList(false);
        list.value = [created, ...list.value.filter(c => c.chat_id !== created.chat_id)];
        select(created);
      } catch (error) {
        if (!signal.aborted) {
          forkError.value = object(error) && typeof error.message === "string" && error.message.trim()
            ? error.message : "暂时无法从此回复分叉，请稍后重试。";
        }
      } finally {
        if (!signal.aborted) forking.value = false;
      }
    }

    function changeApprovalMode(next: ApprovalMode) {
      approvalMode.value = next;
      writeApprovalMode(host, next);
    }

    watch(
      [turns, approvalMode, () => desktop.running.value, () => history.canRespond.value, () => history.stopping.value],
      () => {
        const chat = current.value;
        const mode = approvalMode.value;
        if (!chat || chat.archived || history.readOnly.value || history.stopping.value || mode === "ask") return;
        for (const t of turns.value) {
          if (!sessionDeliveries.has(t.delivery_id)) continue;
          const approval = personalApproval(t);
          if (
            approval && history.canRespond.value && folders.current.value.access !== "off"
            && !autoHandledApprovals.has(approval.request_id)
            && shouldAutoApproveTool(mode, approval)
          ) {
            autoHandledApprovals.add(approval.request_id);
            void respondToApproval(t, { approve: true });
          }
          if (desktop.controller && !desktop.running.value && !waiting.value) {
            const parsed = desktop.parseTurnReply(chat, t);
            if (parsed?.plan && !autoHandledPlans.has(parsed.plan.id)) {
              const planState = desktop.controller.ensurePlanState(parsed.plan, t.turn_id ?? t.delivery_id);
              if (planState.status === "pending" && shouldAutoRunDesktopPlan(mode, planState.steps)) {
                autoHandledPlans.add(parsed.plan.id);
                void runDesktopPlan(parsed.plan, t);
              }
            }
          }
        }
      },
      { flush: "post" },
    );

    watch(
      () => {
        const chat = current.value;
        const q = queueOf(chat?.chat_id);
        const head = q.items[0];
        return {
          chatId: chat?.chat_id ?? "",
          decision: chat ? evaluateQueueAutoDispatch({
            queue: q,
            turns: turns.value,
            waiting: waiting.value,
            busy: busy.value,
            outgoing: !!outgoing.value,
            reading: reading.value,
            historyFailed: history.failed.value,
            stopping: history.stopping.value,
            readOnly: !!(chat.archived || history.readOnly.value),
            configuring: configuring.value,
            hasAttempt: !!attempt,
            hasApproval: hasPendingApproval.value || hasPendingDesktopPlan.value,
            editing: editingQueueId.value !== null,
            canDispatchHead: !!head && canDispatchQueued(head, endpoint.value),
          }) : { action: "noop" as const },
        };
      },
      ({ chatId, decision }) => {
        if (!chatId || decision.action === "noop") return;
        if (decision.action === "pause") {
          setQueue(chatId, pauseQueue(queueOf(chatId), decision.reason));
        } else if (decision.action === "dispatch") {
          void dispatchQueued(decision.item.id);
        }
      },
      { flush: "post" },
    );

    function onGlobalKeydown(e: KeyboardEvent) {
      if (e.isComposing || !e.altKey || !e.metaKey) return;
      const activeChat = current.value;
      if (!activeChat) return;
      if (e.code === "KeyP") {
        e.preventDefault();
        togglePin(activeChat.chat_id);
        showToast(pinnedIds.value.includes(activeChat.chat_id) ? "已固定当前对话" : "已取消固定");
      } else if (e.code === "KeyA") {
        e.preventDefault();
        void toggleArchiveChat(activeChat);
      }
    }

    onMounted(() => {
      select(null);
      void loadList();
      void refreshModels();
      relTimer = window.setInterval(() => { relNow.value = Date.now(); }, 60_000);
      window.addEventListener("keydown", onGlobalKeydown);
    });
    onUnmounted(() => {
      life.abort();
      catalog?.abort();
      directory?.abort();
      selection?.abort();
      window.removeEventListener("keydown", onGlobalKeydown);
    });

    function face() { return h("img", { class: "pc-avatar", src: avatar, alt: "", draggable: false }); }
    function message(value: string | ReturnType<typeof attachments.message>, mine = false) {
      return h("div", { class: ["pc-message", mine && "pc-mine"] }, [
        !mine && face(), h("div", { class: "pc-bubble" }, value),
      ]);
    }
    function opening() {
      return h("div", { class: "pc-greeting" }, [
        h("img", { class: "illustration", src: greeting, alt: "", draggable: false }),
        h("h2", { class: "pc-greeting-title" }, "嗨，我是" + name.value),
        h("p", { class: "pc-greeting-sub" }, "想聊点什么？也可以直接把任务发给我。"),
        !text.value && h("div", { class: "pc-prompts" }, ["整理会议记录", "一起写点东西", "制定学习计划"].map(label =>
          h("button", { disabled: busy.value, onClick: () => { edit(label === "整理会议记录" ? "请把下面的会议记录整理成行动清单，保存为 Markdown 文件。\n\n" : label + "，"); focus(); } }, label))),
      ]);
    }
    return () => {
      const chat = current.value;
      const model = endpoint.value;
      const target = active.value;
      const pending = outgoing.value;
      const queue = currentQueue.value;
      const readOnly = chat?.archived || history.readOnly.value;
      const unavailable = !!model && !models.value.includes(model);
      const missing = !checking.value && !modelError.value && (unavailable || !models.value.length);
      const confirm = problem.value === "START_REQUIRED";
      const queueHint = queue.paused ? queuePauseLabels[queue.paused]
        : (hasPendingApproval.value || hasPendingDesktopPlan.value) ? "等待审批确认，暂不自动发送"
        : editingQueueId.value ? "正在修改排队消息，暂不自动发送"
        : "当前回复完成后自动发送";
      const pinnedSet = new Set(pinnedIds.value);
      const unreadSet = new Set(unreadIds.value);
      const pinnedItems = archived.value ? [] : list.value.filter(c => pinnedSet.has(c.chat_id));
      const runningItems = archived.value ? [] : list.value.filter(c => !pinnedSet.has(c.chat_id) && isChatRunning(c));
      const idleItems = archived.value ? list.value : list.value.filter(c => !pinnedSet.has(c.chat_id) && !isChatRunning(c));
      const activeMenu = rowMenu.value;
      const renderChatRow = (c: Chat) => {
        const running = !archived.value && isChatRunning(c);
        const done = !archived.value && !running && completedIds.value.has(c.chat_id);
        const unread = !archived.value && unreadSet.has(c.chat_id);
        const isCurrent = activeView.value === "chat" && chat?.chat_id === c.chat_id;
        const isMenuOpen = activeMenu?.chat.chat_id === c.chat_id;
        const isRenaming = renamingChatId.value === c.chat_id;
        const age = formatRelativeAge(c.updated_at, relNow.value);
        if (isRenaming) {
          return h("div", { key: c.chat_id, class: ["pc-chat-row is-renaming", isCurrent && "is-current"] }, [
            h("input", {
              ref: renameInput,
              class: "pc-chat-rename-input",
              type: "text",
              "aria-label": "重命名对话",
              value: renamingTitle.value,
              disabled: renamingBusy.value,
              onInput: (e: Event) => { renamingTitle.value = (e.target as HTMLInputElement).value; },
              onBlur: () => void commitInlineRename(c),
              onKeydown: (e: KeyboardEvent) => {
                if (e.key === "Escape") { e.preventDefault(); cancelInlineRename(); }
                else if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  void commitInlineRename(c);
                }
              },
            }),
          ]);
        }
        return h("div", {
          key: c.chat_id,
          class: ["pc-chat-row", isCurrent && "is-current", isMenuOpen && "is-menu-open", unread && "is-unread"],
          onContextmenu: (e: MouseEvent) => {
            e.preventDefault();
            openRowMenuAt(c, e.clientX, e.clientY);
          },
        }, [
          h("button", {
            type: "button",
            class: "pc-chat-main",
            title: c.title,
            disabled: busy.value,
            "aria-current": isCurrent ? "true" : undefined,
            onClick: () => select(c),
          }, [
            running ? h("span", { class: "pc-chat-status pc-chat-running", title: "运行中", "aria-label": "运行中" }, runningHalfIcon())
              : done ? h("span", { class: "pc-chat-status pc-chat-done", title: "已完成", "aria-label": "已完成" }, doneSmallIcon())
              : unread ? h("span", { class: "pc-chat-unread-dot", title: "未读", "aria-label": "未读" })
              : null,
            h("span", { class: "pc-chat-title" }, c.title),
            age && h("span", { class: "pc-chat-age" }, age),
          ]),
          h("div", { class: "pc-row-actions" }, [
            h("button", {
              type: "button",
              class: "pc-row-action",
              disabled: busy.value || rowActionBusyId.value === c.chat_id || (!c.archived && running),
              title: c.archived ? "恢复对话" : "归档对话 (⌥⌘A)",
              "aria-label": c.archived ? `恢复 ${c.title}` : `归档 ${c.title}`,
              onClick: (e: MouseEvent) => { e.stopPropagation(); void toggleArchiveChat(c); },
            }, archiveBoxIcon(c.archived)),
            h("button", {
              type: "button",
              class: "pc-row-action pc-row-more-btn",
              disabled: busy.value,
              title: "更多操作",
              "aria-label": `更多操作 ${c.title}`,
              "aria-haspopup": "menu",
              "aria-expanded": isMenuOpen,
              onClick: (e: MouseEvent) => openRowMenuFromButton(c, e),
            }, moreVertIcon()),
          ]),
        ]);
      };
      const renderRowMenu = () => {
        if (!activeMenu) return null;
        const c = activeMenu.chat;
        const isPinned = pinnedSet.has(c.chat_id);
        const isUnread = unreadSet.has(c.chat_id);
        const isRunning = !c.archived && isChatRunning(c);
        const isSplitTarget = splitChat.value?.chat_id === c.chat_id;
        return h("div", {
          class: "pc-row-menu",
          role: "menu",
          "aria-label": "对话操作菜单",
          style: { left: `${activeMenu.x}px`, top: `${activeMenu.y}px` },
        }, [
          !c.archived && h("button", {
            type: "button", role: "menuitem", class: "pc-row-menu-item",
            onMouseenter: () => { openSubmenu.value = null; },
            onClick: () => startInlineRename(c),
          }, [h("span", "重命名")]),
          !c.archived && h("button", {
            type: "button", role: "menuitem", class: "pc-row-menu-item",
            onMouseenter: () => { openSubmenu.value = null; },
            onClick: () => { togglePin(c.chat_id); closeRowMenu(); },
          }, [
            h("span", isPinned ? "取消固定" : "固定"),
            h("span", { class: "pc-row-menu-kbd" }, "⌥⌘P"),
          ]),
          !c.archived && h("button", {
            type: "button", role: "menuitem", class: "pc-row-menu-item",
            onMouseenter: () => { openSubmenu.value = null; },
            onClick: () => { setUnread(c.chat_id, !isUnread); closeRowMenu(); },
          }, [h("span", isUnread ? "标记为已读" : "标记为未读")]),
          !c.archived && h("div", { class: "pc-row-menu-sep", role: "separator" }),
          h("div", {
            class: "pc-row-menu-subwrap",
            onMouseenter: () => { openSubmenu.value = "copy"; },
          }, [
            h("button", {
              type: "button", role: "menuitem", class: ["pc-row-menu-item", openSubmenu.value === "copy" && "is-open"],
              "aria-haspopup": "menu", "aria-expanded": openSubmenu.value === "copy",
              onClick: () => { openSubmenu.value = openSubmenu.value === "copy" ? null : "copy"; },
            }, [h("span", "复制"), submenuArrowIcon()]),
            openSubmenu.value === "copy" && h("div", { class: "pc-row-submenu", role: "menu" }, [
              h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item", onClick: () => void copyChatField(c, "title") }, "复制标题"),
              h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item", onClick: () => void copyChatField(c, "reply") }, "复制最新回复"),
              h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item", onClick: () => void copyChatField(c, "id") }, "复制对话 ID"),
            ]),
          ]),
          forkEnabled.value && !c.archived && h("div", {
            class: "pc-row-menu-subwrap",
            onMouseenter: () => { openSubmenu.value = "fork"; },
          }, [
            h("button", {
              type: "button", role: "menuitem", class: ["pc-row-menu-item", openSubmenu.value === "fork" && "is-open"],
              "aria-haspopup": "menu", "aria-expanded": openSubmenu.value === "fork",
              disabled: forking.value || isRunning,
              onClick: () => { openSubmenu.value = openSubmenu.value === "fork" ? null : "fork"; },
            }, [h("span", "Fork"), submenuArrowIcon()]),
            openSubmenu.value === "fork" && h("div", { class: "pc-row-submenu", role: "menu" }, [
              h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item", disabled: forking.value || isRunning,
                onClick: () => void forkChatFromSidebar(c, false) }, "从最新回复分叉"),
              h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item", disabled: forking.value || isRunning,
                onClick: () => void forkChatFromSidebar(c, true) }, "在分屏中分叉打开"),
            ]),
          ]),
          h("div", {
            class: "pc-row-menu-subwrap",
            onMouseenter: () => { openSubmenu.value = "split"; },
          }, [
            h("button", {
              type: "button", role: "menuitem", class: ["pc-row-menu-item", openSubmenu.value === "split" && "is-open"],
              "aria-haspopup": "menu", "aria-expanded": openSubmenu.value === "split",
              onClick: () => { openSubmenu.value = openSubmenu.value === "split" ? null : "split"; },
            }, [h("span", "分屏"), submenuArrowIcon()]),
            openSubmenu.value === "split" && h("div", { class: "pc-row-submenu", role: "menu" }, [
              !isSplitTarget && h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item",
                onClick: () => openInSplitPane(c) }, "向右分屏打开"),
              isSplitTarget && h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item",
                onClick: () => { closeRowMenu(); promoteSplitToMain(c); } }, "切换为主对话"),
              splitChat.value && h("button", { type: "button", role: "menuitem", class: "pc-row-menu-item",
                onClick: () => { closeRowMenu(); splitChat.value = null; } }, "关闭分屏"),
            ]),
          ]),
          h("div", { class: "pc-row-menu-sep", role: "separator" }),
          h("button", {
            type: "button", role: "menuitem", class: "pc-row-menu-item",
            disabled: !c.archived && isRunning,
            onMouseenter: () => { openSubmenu.value = null; },
            onClick: () => void toggleArchiveChat(c),
          }, [
            h("span", c.archived ? "恢复对话" : "归档"),
            !c.archived && h("span", { class: "pc-row-menu-kbd" }, "⌥⌘A"),
          ]),
          h("button", {
            type: "button", role: "menuitem", class: "pc-row-menu-item is-danger",
            disabled: !c.archived && isRunning,
            onMouseenter: () => { openSubmenu.value = null; },
            onClick: () => requestDeleteChat(c),
          }, [h("span", "删除")]),
        ]);
      };
      return h("section", { class: "subject-direct", "aria-label": "私聊" }, [
        h("style", roomCardStyles + personalStyles),
        files.dialog(),
        folders.panel(files.shellUnavailable.value),
        h("dialog", {
          ref: deleteDialog, class: "pc-delete-dialog", "aria-label": "删除对话",
          onCancel(e: Event) { if (deletingBusy.value) e.preventDefault(); },
        }, [
          h("strong", "删除对话"),
          h("p", deletingChat.value ? `确认删除「${deletingChat.value.title}」？删除后将从对话列表和已归档中永久移除。` : ""),
          deleteError.value && h("small", { role: "alert", class: "pc-dir-error" }, deleteError.value),
          h("footer", [
            h("button", {
              type: "button", disabled: deletingBusy.value,
              onClick: () => { deleteDialog.value?.close(); deletingChat.value = null; },
            }, "取消"),
            h("button", {
              type: "button", class: "pc-delete-confirm", disabled: deletingBusy.value,
              onClick: () => void confirmDeleteChat(),
            }, deletingBusy.value ? "正在删除…" : "确认删除"),
          ]),
        ]),
        renderRowMenu(),
        h("aside", [
          h("div", { class: "pc-aside-actions" }, [
            h("button", {
              type: "button", class: "pc-nav-item pc-new",
              disabled: busy.value || (!chat && activeView.value === "chat"),
              onClick: () => select(null),
            }, [newChatIcon(), h("span", "新对话")]),
            skillsEnabled.value && h("button", {
              type: "button", class: "pc-nav-item pc-skills-nav",
              "aria-current": activeView.value === "skills" ? "page" : undefined,
              disabled: busy.value || configuring.value,
              onClick: () => { activeView.value = "skills"; },
            }, [skillsNavIcon(), h("span", "技能")]),
          ]),
          sidebarToast.value && h("div", { class: "pc-sidebar-toast", role: "status" }, sidebarToast.value),
          h("nav", { ref: nav, "aria-label": archived.value ? "已归档" : "对话列表" }, archived.value ? [
            h("div", { class: "pc-sidebar-group" }, [
              h("div", { class: "pc-group-head" }, [
                h("span", { class: "pc-group-label" }, "已归档"),
                h("button", {
                  type: "button", class: "pc-archive-toggle", disabled: busy.value,
                  onClick: () => showList(false),
                }, "返回对话"),
              ]),
              ...idleItems.map(c => renderChatRow(c)),
              !list.value.length && !listing.value && !listError.value && h("small", { class: "pc-group-empty" }, "暂无归档对话"),
              (before.value || listError.value) && h("button", { type: "button", class: "pc-load-more", disabled: listing.value, onClick: loadList },
                listError.value ? "重试读取对话" : "加载更多"),
            ]),
          ] : [
            h("div", { class: "pc-sidebar-group" }, [
              h("div", { class: "pc-group-head" }, [
                h("span", { class: "pc-group-label" }, "已固定"),
                h("button", {
                  type: "button", class: "pc-group-filter", disabled: busy.value,
                  title: "查看已归档对话", "aria-label": "查看已归档对话",
                  onClick: () => showList(true),
                }, slidersIcon()),
              ]),
              ...(pinnedItems.length
                ? pinnedItems.map(c => renderChatRow(c))
                : [h("small", { class: "pc-group-empty" }, "在对话菜单中选择「固定」")]),
            ]),
            h("div", { class: "pc-sidebar-group" }, [
              h("div", { class: "pc-group-head" }, [
                h("button", {
                  type: "button", class: "pc-group-toggle",
                  "aria-expanded": runningExpanded.value && runningItems.length > 0,
                  onClick: () => { runningExpanded.value = !runningExpanded.value; },
                }, [
                  h("span", "运行中"),
                  runningItems.length > 0 && h("span", { class: "pc-group-count is-running" }, String(runningItems.length)),
                  chevronIcon(runningExpanded.value && runningItems.length > 0),
                ]),
              ]),
              ...(runningExpanded.value ? runningItems.map(c => renderChatRow(c)) : []),
            ]),
            h("div", { class: "pc-sidebar-group" }, [
              h("div", { class: "pc-group-head" }, [
                h("button", {
                  type: "button", class: "pc-group-toggle",
                  "aria-expanded": idleExpanded.value,
                  onClick: () => { idleExpanded.value = !idleExpanded.value; },
                }, [
                  h("span", "空闲"),
                  chevronIcon(idleExpanded.value),
                ]),
              ]),
              ...(idleExpanded.value ? [
                ...idleItems.map(c => renderChatRow(c)),
                !list.value.length && !listing.value && !listError.value && h("small", { class: "pc-group-empty" }, "发出消息后，对话会保存在这里"),
                (before.value || listError.value) && h("button", { type: "button", class: "pc-load-more", disabled: listing.value, onClick: loadList },
                  listError.value ? "重试读取对话" : "加载更多"),
              ] : []),
            ]),
          ]),
          h("div", { class: "pc-aside-foot" }, [
            h("button", { type: "button", class: "pc-nav-item", disabled: busy.value, onClick: () => emit("workbench") },
              [workbenchIcon(), h("span", "项目工作台")]),
          ]),
        ]),
        h("div", { class: ["pc-workspace-panes", activeView.value === "chat" && splitChat.value && "is-split"] }, [
          h("div", { class: ["pc-main", activeView.value === "skills" && "is-skills"] }, activeView.value === "skills" ? [
            h(PersonalSkillsPage, { host, disabled: busy.value || configuring.value }),
          ] : [
          h("header", [
            face(),
            chat ? h("span", { class: "pc-header-title", title: chat.title }, chat.title)
              : h("span", { class: "pc-header-title" }, name.value),
            chat && files.status(!folders.enabled.value || !!readOnly),
            chat && h(PersonalOptions, { key: chat.chat_id, host, chat, disabled: busy.value || configuring.value,
              waiting: waiting.value || !!attempt || reading.value || history.failed.value,
              onUpdated(c: Chat) {
                selection?.abort();
                update(c);
                problem.value = "";
                if (c.archived && queueOf(c.chat_id).items.length) {
                  setQueue(c.chat_id, pauseQueue(queueOf(c.chat_id), "switched"));
                  cancelEditQueued();
                }
                if (c.archived !== chat.archived) void history.read();
                if (!c.archived) focus();
              },
              onRefresh: () => void refreshChat(),
            }),
          ]),
          h("div", { class: "pc-history room-card-surface", ref: log, onScroll: trackScroll }, [
            h("div", { class: "pc-width", role: "log" }, [
              !chat && !pending && opening(),
              history.before.value && h("button", { class: "pc-earlier", disabled: reading.value,
                onClick: () => history.read(true) },
              history.older.value ? "正在读取…" : history.earlierFailed.value ? "重试读取更早的消息" : "加载更早的消息"),
              ...history.inheritedTurns.value.map(t => {
                const parsedDesktop = desktop.parseTurnReply(chat, t);
                const displayTurn = parsedDesktop && t.reply && (parsedDesktop.plan || parsedDesktop.parseError)
                  ? {
                    ...t,
                    reply: {
                      ...t.reply,
                      text: parsedDesktop.parseError
                        ? parsedDesktop.parseError
                        : parsedDesktop.prose || `已生成桌面操作计划：${parsedDesktop.plan!.summary}`,
                    },
                  }
                  : t;
                const card = turnCard(displayTurn, name.value);
                const copyText = parsedDesktop?.plan
                  ? (parsedDesktop.prose || parsedDesktop.plan.summary)
                  : (displayTurn.reply?.text ?? "");
                const canFork = forkEnabled.value && !readOnly && !!t.turn_id
                  && ["completed", "failed", "interrupted"].includes(t.state);
                return h("div", { key: "inh-" + t.delivery_id, class: "pc-inherited-turn" }, [
                  message(attachments.message(t), true),
                  chat && card && h("div", { class: "pc-message" }, [
                    face(), h(RoomCard, {
                      ...card, roomId: t.room_id ?? chat.room_id, projectId: chat.project_id, direct: true, now: history.now.value,
                    }),
                  ]),
                  ((copyText && !parsedDesktop?.parseError) || canFork) && h("div", { class: "pc-msg-actions" }, [
                    copyText && !parsedDesktop?.parseError && h("button", {
                      type: "button", class: "pc-msg-icon-btn",
                      "aria-label": copied.value === t.delivery_id ? "已复制" : "复制回复",
                      title: copied.value === t.delivery_id ? "已复制" : "复制回复",
                      onClick: () => copyReply(t.delivery_id, copyText),
                    }, copied.value === t.delivery_id ? checkIcon() : copyIcon()),
                    canFork && h("button", {
                      type: "button", class: "pc-msg-icon-btn",
                      disabled: busy.value || forking.value || waiting.value,
                      "aria-label": "从此处分叉对话", title: "从此处分叉对话",
                      onClick: () => void forkFromTurn(t),
                    }, forkIcon()),
                  ]),
                ]);
              }),
              history.inheritedTurns.value.length > 0 && h("div", { class: "pc-fork-divider", role: "separator" }, [
                h("span", "已从此处分叉"),
              ]),
              ...turns.value.map(t => {
                const parsedDesktop = desktop.parseTurnReply(chat, t);
                const displayTurn = parsedDesktop && t.reply && (parsedDesktop.plan || parsedDesktop.parseError)
                  ? {
                    ...t,
                    reply: {
                      ...t.reply,
                      text: parsedDesktop.parseError
                        ? parsedDesktop.parseError
                        : parsedDesktop.prose || `已生成桌面操作计划：${parsedDesktop.plan!.summary}`,
                    },
                  }
                  : t;
                const card = turnCard(displayTurn, name.value, sanitizeDesktopPreview(history.preview(t)), stepDetails.forTurn(t.turn_id));
                const request = personalInput(t);
                const canRespond = !readOnly && t === target && history.canRespond.value
                  && !history.controlling.value && !!request && request.expires_at * 1000 > history.now.value;
                const inputKey = request && JSON.stringify([request.request_id, t.generation, t.instance_id]);
                const copyText = parsedDesktop?.plan
                  ? (parsedDesktop.prose || parsedDesktop.plan.summary)
                  : (displayTurn.reply?.text ?? "");
                const refillText = stripDesktopContext(t.text).userText;
                return h("div", { key: t.delivery_id }, [
                  message(attachments.message(t), true),
                  chat && card ? h("div", { class: "pc-message" }, [
                    face(), h(RoomCard, {
                      ...card, roomId: chat.room_id, projectId: chat.project_id, direct: true,
                      now: history.now.value, actions: { loadDetail: () => void stepDetails.load(t) },
                      activity: history.failed.value && card.activity
                        ? { ...card.activity, phase: "stale" } : card.activity,
                    }),
                  ]) : !t.error && !t.turn_id && t.state === "pending" ? h("div", { class: "pc-message" }, [
                    face(), h("article", { class: "turn-card tc-direct", "aria-label": name.value, "data-status": "pending" }, [
                      h("div", { class: "tc-progress" }, [
                        h("span", { class: "tc-current", role: "status" }, [actionIcon("wait"), "已送达，等待" + name.value + "处理…"]),
                      ]),
                    ]),
                  ]) : message(t.error && attachmentErrors[t.error] || deliveryLabel(t)),
                  parsedDesktop?.plan && desktop.renderPlanCard(parsedDesktop.plan, t, {
                    disabled: busy.value || waiting.value || history.stopping.value,
                    readOnly: !!readOnly,
                    onRun: (plan, row, idx) => void runDesktopPlan(plan, row, idx),
                    onReject: (plan, row) => void rejectDesktopPlan(plan, row),
                    onUndo: (planId) => void undoDesktopPlan(planId),
                    onStop: () => desktop.controller?.stop(),
                  }),
                  parsedDesktop?.parseError && !readOnly && desktop.available && h("div", { class: "pc-actions" }, [
                    h("button", {
                      type: "button", disabled: busy.value || inFlight.value || history.stopping.value,
                      onClick: () => void retryDesktopPlan(t),
                    }, "重试桌面规划"),
                  ]),
                  request && ("questions" in request
                    ? h(HumanInputForm, {
                        key: inputKey, request, canRespond,
                        respond: (answers: AskAnswer[] | null) => history.respond(t, answers),
                      })
                    : h(WorkspaceApproval, {
                        key: inputKey, request,
                        canRespond: canRespond && folders.current.value.access !== "off",
                        respond: (answer: ApprovalAnswer) => respondToApproval(t, answer),
                      })),
                  files.cards(t.delivery_id),
                  ((copyText && !parsedDesktop?.parseError)
                    || (forkEnabled.value && !readOnly && !!t.turn_id && ["completed", "failed", "interrupted"].includes(t.state)))
                    && h("div", { class: "pc-msg-actions" }, [
                      copyText && !parsedDesktop?.parseError && h("button", {
                        type: "button", class: "pc-msg-icon-btn",
                        "aria-label": copied.value === t.delivery_id ? "已复制" : "复制回复",
                        title: copied.value === t.delivery_id ? "已复制" : "复制回复",
                        onClick: () => copyReply(t.delivery_id, copyText),
                      }, copied.value === t.delivery_id ? checkIcon() : copyIcon()),
                      forkEnabled.value && !readOnly && !!t.turn_id
                        && ["completed", "failed", "interrupted"].includes(t.state) && h("button", {
                          type: "button", class: "pc-msg-icon-btn",
                          disabled: busy.value || forking.value || waiting.value,
                          "aria-label": "从此处分叉对话", title: "从此处分叉对话",
                          onClick: () => void forkFromTurn(t),
                        }, forkIcon()),
                      copyFailed.value === t.delivery_id && h("small", "复制失败"),
                    ]),
                  !readOnly && (t.state === "failed" || t.state === "interrupted") && refillText.trim()
                    && h("div", { class: "pc-actions" }, [
                      h("button", { type: "button", disabled: busy.value || !!attempt || !!text.value || !!attachments.ids.value.length,
                        onClick: () => { edit(refillText); focus(); } }, "重新填入文本"),
                      t.blocks?.some(b => b.type !== "text") && h("small", "附件需重新添加"),
                    ]),
                ]);
              }),
              pending && h("div", { key: pending.client_request_id }, [
                message([stripDesktopContext(pending.text).observation ? "已回传桌面读取结果" : stripDesktopContext(pending.text).userText, pending.attachment_ids?.length ? "附件 × " + pending.attachment_ids.length : ""].filter(Boolean).join("\n"), true),
                h("small", { class: "pc-pending", role: "status" },
                  busy.value ? "正在发送…" : history.failed.value ? "已发送，等待同步" : "已发送，等待回复…"),
              ]),
              !pending && reading.value && !turns.value.length && h("small", "正在读取对话…"),
              history.failed.value && h("button", { onClick: () => history.read() }, "暂时无法读取回复，点击重试"),
            ]),
            away.value && h("button", { type: "button", class: "pc-jump", onClick: toBottom }, "↓ 回到底部"),
          ]),
          readOnly ? h("div", { class: "pc-width pc-bottom" }, [
            h("small", chat?.archived ? "这段对话已归档。恢复后可继续发送消息。" : "当前对话只读。"),
          ]) : h("div", { class: "pc-width pc-bottom" }, [
            history.stopFailed.value && target && h("div", { role: "alert" }, "未能确认停止，请查看回复状态后重试。"),
            chat && model !== chat.endpoint && !missing && h("div", { role: "status" },
              "从下一条消息起，此对话将使用 " + model + "。"),
            configuring.value && h("div", { class: "pc-config", role: "status" }, [
              renderSlot(slots, "navigation", { ...connections }, () => [
                h("span", "当前实例未提供 AgentConf Client 配置入口。"),
              ]),
              !settingsReady.value && h("button", { type: "button", onClick: connections.close }, "取消打开"),
            ]),
            !configuring.value && (missing || modelError.value) && h("div", { role: "status" }, [
              modelError.value ? "暂时无法读取模型列表。" : unavailable
                ? "原模型不可用，请重新选择或配置模型。"
                : "先写下想说的话，连接模型后再发送。",
              h("button", { disabled: checking.value, onClick: refreshModels }, "刷新模型"),
            ]),
            forkError.value && h("div", { role: "alert" }, forkError.value),
            problem.value && h("div", { role: "alert" }, [
              errors[problem.value] ?? "还未确认发送结果。可用原消息重试。",
              confirm && h("button", { disabled: !canSend(model), onClick: () => send(true) }, "启动并发送"),
            ]),
            queue.items.length > 0 && h("section", { class: "pc-queue", role: "region", "aria-label": "排队消息" }, [
              h("div", { class: "pc-queue-head" }, [
                h("span", { class: "pc-queue-title" }, [
                  h("strong", `待发送（${queue.items.length}）`),
                  h("small", { role: "status" }, queueHint),
                ]),
                h("div", { class: "pc-queue-head-actions" }, [
                  queue.paused && inFlight.value && !history.stopping.value && h("button", {
                    type: "button", class: "pc-queue-link", onClick: resumeAuto,
                  }, "恢复自动发送"),
                  (queue.items.length > 1 || queue.paused) && h("button", {
                    type: "button", class: "pc-queue-link", disabled: busy.value, onClick: clearQueue,
                  }, "清空"),
                ]),
              ]),
              queue.error && h("div", { class: "pc-queue-error", role: "alert" }, [
                errors[queue.error] ?? "还未确认发送结果。可用原消息重试。",
                queue.error === "START_REQUIRED" && queue.items[0] && h("button", {
                  type: "button",
                  disabled: !canDispatchQueued(queue.items[0], model),
                  onClick: () => void dispatchQueued(queue.items[0]!.id, true),
                }, "启动并发送"),
              ]),
              h("ol", { class: "pc-queue-list" }, queue.items.map((item, idx) => {
                const isEditing = editingQueueId.value === item.id;
                const isHead = idx === 0;
                const canSendItem = !inFlight.value && !history.stopping.value
                  && canDispatchQueued(item, model)
                  && !(isHead && queue.error === "START_REQUIRED");
                return h("li", { key: item.id, class: ["pc-queue-item", isEditing && "is-editing"] }, isEditing ? [
                  h("textarea", {
                    class: "pc-queue-edit", rows: 2, value: editingQueueText.value,
                    "aria-label": "修改排队消息",
                    onInput: (e: Event) => { editingQueueText.value = (e.target as HTMLTextAreaElement).value; },
                    onKeydown(e: KeyboardEvent) {
                      if (e.key === "Escape") { e.preventDefault(); cancelEditQueued(); }
                      else if (e.key === "Enter" && !e.isComposing && !e.shiftKey && e.keyCode !== 229) {
                        e.preventDefault();
                        saveEditQueued();
                      }
                    },
                  }),
                  editingQueueAttachments.value.length > 0 && h("div", { class: "pc-queue-edit-files" },
                    editingQueueAttachments.value.map(att => h("span", { key: att.attachment_id, class: "pc-queue-file-chip" }, [
                      h("bdi", att.filename),
                      h("button", {
                        type: "button", "aria-label": "移除排队附件 " + att.filename,
                        onClick: () => {
                          editingQueueAttachments.value = editingQueueAttachments.value.filter(a => a.attachment_id !== att.attachment_id);
                        },
                      }, "×"),
                    ]))),
                  h("div", { class: "pc-queue-actions" }, [
                    h("button", {
                      type: "button", class: "pc-queue-save",
                      disabled: !editingQueueText.value.trim() && !editingQueueAttachments.value.length,
                      onClick: saveEditQueued,
                    }, "保存"),
                    h("button", { type: "button", onClick: cancelEditQueued }, "取消修改"),
                  ]),
                ] : [
                  h("span", { class: "pc-queue-index", "aria-hidden": "true" }, String(idx + 1)),
                  h("div", { class: "pc-queue-body" }, [
                    item.text && h("div", { class: "pc-queue-text" }, item.text),
                    item.attachments.length > 0 && h("small", { class: "pc-queue-att" },
                      "附件：" + item.attachments.map(a => a.filename).join("、")),
                  ]),
                  h("div", { class: "pc-queue-actions" }, [
                    !inFlight.value && !history.stopping.value && h("button", {
                      type: "button", disabled: !canSendItem,
                      onClick: () => void dispatchQueued(item.id),
                    }, item.request ? "重试发送" : "立即发送"),
                    h("button", { type: "button", disabled: busy.value, onClick: () => startEditQueued(item) }, "修改"),
                    h("button", { type: "button", disabled: busy.value, onClick: () => removeQueued(item.id) }, "取消"),
                  ]),
                ]);
              })),
            ]),
            h("div", { class: "pc-composer-shell" }, [
              folders.statusBar(busy.value || configuring.value),
              h("div", {
                class: "pc-compose",
                onDragover(e: DragEvent) { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); },
                onDrop(e: DragEvent) {
                  if (!e.dataTransfer?.files.length) return;
                  e.preventDefault();
                  void attachments.add(Array.from(e.dataTransfer.files));
                },
              }, [
                voice.statusBar(),
                ...attachments.tray(),
                h("textarea", {
                  ref: input, rows: 1, value: busy.value ? "" : text.value, readOnly: busy.value, "aria-label": "消息",
                  placeholder: inFlight.value ? "继续输入，回复完成后自动发送…" : "给" + name.value + "发消息…",
                  onInput: (e: Event) => edit((e.target as HTMLTextAreaElement).value),
                  onPaste(e: ClipboardEvent) {
                    if (!attachments.enabled.value || e.clipboardData?.getData("text/plain")) return;
                    const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith("image/"));
                    if (images.length) { e.preventDefault(); void attachments.add(images); }
                  },
                  onKeydown(e: KeyboardEvent) {
                    if (e.key === "Enter" && !e.isComposing && !e.shiftKey && e.keyCode !== 229) {
                      e.preventDefault();
                      if (inFlight.value || history.stopping.value) enqueue();
                      else void send();
                    }
                  },
                }),
                h("footer", [
                  h("div", { class: "pc-compose-left" }, [
                    attachments.button(busy.value || configuring.value),
                    h(PersonalApprovalMenu, {
                      mode: approvalMode.value,
                      disabled: busy.value || configuring.value,
                      onChange: changeApprovalMode,
                    }),
                  ]),
                  h("div", { class: "pc-compose-right" }, [
                    h(PersonalModelMenu, {
                      key: chat?.chat_id ?? "new", model, models: models.value,
                      disabled: busy.value || configuring.value, locked: waiting.value || history.stopping.value,
                      checking: checking.value, failed: modelError.value,
                      onConfigure() { settingsReady.value = false; configuring.value = true; },
                      onChoose(name: string) {
                        endpoint.value = name;
                        if (current.value) {
                          const q = queueOf(current.value.chat_id);
                          if (q.items.length) setQueue(current.value.chat_id, clearQueuedRequests(q));
                        }
                        edit(text.value);
                        focus();
                      },
                    }),
                    voice.button(busy.value || configuring.value),
                    inFlight.value ? [
                      canQueue() && h("button", {
                        type: "button", class: "pc-queue-add pc-icon-btn", key: "enqueue",
                        "aria-label": "排队发送", title: "回复完成后自动发送 (Enter)",
                        onClick: enqueue,
                      }, sendIcon()),
                      h("button", {
                        type: "button", class: "pc-stop pc-icon-btn", key: "stop",
                        "aria-label": history.action.value === "respond" ? "正在提交答复…" : history.stopping.value ? "正在停止…" : target ? "停止回复" : "等待回复…",
                        title: history.action.value === "respond" ? "正在提交答复…" : history.stopping.value ? "正在停止…" : target ? "停止回复" : "等待回复…",
                        disabled: !isTurnControlTarget(target) || history.stopping.value,
                        onClick: () => target && stopCurrentTurn(target),
                      }, history.stopping.value ? spinnerIcon() : stopIcon()),
                    ] : h("button", {
                      type: "button", class: "pc-send pc-icon-btn", key: "send",
                      "aria-label": busy.value ? "正在发送…" : attempt ? "重试发送" : "发送",
                      title: busy.value ? "正在发送…" : attempt ? "重试发送" : "发送 (Enter)",
                      disabled: !canSend(model) || confirm, onClick: () => send(),
                    }, busy.value ? spinnerIcon() : attempt ? retryIcon() : sendIcon()),
                  ]),
                ]),
              ]),
            ]),
          ]),
          ]),
          activeView.value === "chat" && splitChat.value && h(PersonalSplitPane, {
            key: "split-" + splitChat.value.chat_id,
            host,
            chat: splitChat.value,
            assistantName: name.value,
            onFocusMain: (c: Chat) => promoteSplitToMain(c),
            onClose: () => { splitChat.value = null; },
          }),
        ]),
      ]);
    };
  },
});
