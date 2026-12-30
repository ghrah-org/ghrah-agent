// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, h, onUnmounted, ref, shallowRef, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { directoryGrant, workspace, type Chat, type ChatWorkspace, type DirectoryGrant } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";

const assistant: ChatWorkspace = { name: "此计算机", revision: 0, access: "default", path: null, available: true };

function laptopIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 4, y: 5, width: 16, height: 11, rx: 1.8 }),
    h("path", { d: "M2 19h20" }),
  ]);
}

function folderIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" }),
  ]);
}

function displayLabel(item: ChatWorkspace): string {
  if (item.path) return item.path.split(/[\\/]/).filter(Boolean).pop() || item.path;
  if (item.access === "off") return "已暂停访问";
  return "此计算机";
}

function problem(e: unknown) {
  switch (object(e) && e.code) {
    case "CONFLICT": return "目录与已有工作区重叠，请选择其他目录。";
    case "ACCESS_DENIED": return "此目录受保护或未授权，请核对目录和权限。";
    case "CHAT_BUSY": return "请等待回复结束或先停止回复。";
    case "REVISION_CONFLICT": return "另一窗口更改了工作区，请核对后再选择。";
    case "INVALID_ARGUMENT": return "请输入已有目录的完整绝对路径。";
    case "WORKSPACE_UNAVAILABLE": return "目录不存在、已被替换或无法访问，请重新选择。";
    default: return "未能确认工作区，请重试。";
  }
}

export function usePersonalDirectories(host: ObserverHost, chat: Ref<Chat | null>, waiting: Ref<boolean>,
  changed: () => void) {
  const api = managementApi(host);
  const dialog = ref<HTMLDialogElement>();
  const recent = shallowRef<string[]>([]);
  const selected = shallowRef(assistant);
  const draft = shallowRef<DirectoryGrant>();
  const candidate = shallowRef<DirectoryGrant>();
  const write = ref(false);
  const path = ref("");
  const error = ref("");
  const loading = ref(false);
  const failed = ref(false);
  const enabled = ref(true);
  const applying = ref(false);
  const checking = ref(false);
  let life = new AbortController();
  onUnmounted(() => life.abort());

  const current = computed<ChatWorkspace>(() => {
    const dir = draft.value;
    if (!dir || chat.value) return selected.value;
    return { name: dir.path.split(/[\\/]/).pop() || dir.path, path: dir.path,
      available: true, revision: 0, access: dir.write ? "write" : "read" };
  });

  async function load() {
    const { signal } = life;
    loading.value = true;
    failed.value = false;
    try {
      const data = await api.call("personal-chat-workspaces", { chat_id: chat.value?.chat_id ?? null }, signal);
      if (signal.aborted) return;
      if (!object(data) || !Array.isArray(data.recent) || !data.recent.every(p => typeof p === "string")) {
        throw new TypeError();
      }
      selected.value = workspace(data.current);
      recent.value = data.recent;
      enabled.value = true;
    } catch (e) {
      if (signal.aborted) return;
      if (object(e) && (e.status === 404 || e.code === "NOT_FOUND" || e.code === "NOT_SUPPORTED" || e.code === "ACCESS_DENIED")) {
        enabled.value = false;
      } else failed.value = true;
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }

  function reset(directory?: DirectoryGrant) {
    life.abort();
    life = new AbortController();
    dialog.value?.close();
    selected.value = assistant;
    draft.value = directory;
    recent.value = [];
    checking.value = applying.value = false;
    void load();
  }

  function open() {
    if (failed.value) { void load(); return; }
    path.value = current.value.path ?? "";
    candidate.value = undefined;
    error.value = "";
    dialog.value?.showModal();
  }

  async function inspect(value?: string) {
    if (checking.value || applying.value || waiting.value) return;
    const { signal } = life;
    checking.value = true;
    error.value = "";
    try {
      if (value === undefined) {
        try {
          value = await host.pickDirectory?.();
        } catch {
          if (!signal.aborted) error.value = "无法打开文件夹选择器，请重试或手动输入目录。";
          return;
        }
        if (signal.aborted || !dialog.value?.open || value === undefined) return;
      }
      path.value = value;
      const data = await api.call("personal-chat-workspaces", {
        chat_id: chat.value?.chat_id ?? null, path: path.value,
      }, signal);
      if (signal.aborted || !dialog.value?.open) return;
      if (!object(data) || !directoryGrant(data.candidate)) throw new TypeError();
      if (chat.value && workspace(data.current).revision !== selected.value.revision) {
        await load();
        throw { code: "REVISION_CONFLICT" };
      }
      candidate.value = data.candidate;
      write.value = false;
    } catch (e) {
      if (!signal.aborted) error.value = problem(e);
    } finally {
      if (!signal.aborted) checking.value = false;
    }
  }

  async function apply(revoke = false) {
    if (applying.value || checking.value || loading.value || (!revoke && waiting.value)) return;
    const { signal } = life;
    const directory = candidate.value ? { ...candidate.value, write: write.value } : undefined;
    applying.value = true;
    error.value = "";
    try {
      if (chat.value) {
        const result = await api.call("personal-chat-switch", { chat_id: chat.value.chat_id,
          expected_revision: selected.value.revision, directory: directory ?? null, revoke }, signal);
        if (signal.aborted) return;
        selected.value = workspace(result);
        if (directory) recent.value = [directory.path, ...recent.value.filter(p => p !== directory.path)].slice(0, 8);
      } else draft.value = directory;
      dialog.value?.close();
      changed();
    } catch (e) {
      if (signal.aborted) return;
      error.value = problem(e);
      candidate.value = undefined;
      if (chat.value) await load();
    } finally {
      if (!signal.aborted) applying.value = false;
    }
  }

  function statusBar(disabled: boolean) {
    if (!enabled.value && !draft.value) return null;
    const item = current.value;
    const isLocked = disabled || applying.value || loading.value;
    const hasCustom = !!item.path;
    const isDefault = !hasCustom && item.access === "default";
    const fullPath = failed.value ? "重试读取目录" : loading.value ? "读取中…" : item.path ?? "此计算机（默认工作目录）";
    const folderTitle = failed.value ? "重试读取" : loading.value ? "读取中…" : hasCustom ? item.path! : item.access === "off" ? "已暂停访问" : "选择项目";
    const access = loading.value || failed.value || item.access === "off" ? null
      : !item.available ? "不可用" : item.access === "read" ? "只读" : item.access === "write" ? "可修改" : null;
    return h("div", { class: "pc-workspace-strip", role: "group", "aria-label": "运行位置与项目目录" }, [
      h("button", {
        type: "button",
        class: ["pc-strip-item", isDefault && "is-active"],
        title: "此计算机（默认工作目录）",
        "aria-label": "此计算机",
        disabled: isLocked,
        onClick: open,
      }, [laptopIcon(), h("span", "此计算机")]),
      h("button", {
        type: "button",
        class: ["pc-strip-item pc-directory", (hasCustom || item.access === "off") && "is-active"],
        title: fullPath,
        "aria-label": "切换工作区",
        "aria-description": access ? fullPath + "，" + access : fullPath,
        "aria-haspopup": "dialog",
        disabled: isLocked,
        onClick: open,
      }, [
        folderIcon(),
        h("span", { class: "pc-path" }, h("bdi", { dir: "ltr" }, folderTitle)),
        access && h("span", { class: "pc-access" }, access),
      ]),
    ]);
  }

  function panel(shellNote?: unknown) {
    const item = current.value;
    const dir = candidate.value;
    const busy = applying.value || checking.value || loading.value;
    const locked = busy || waiting.value;
    const note = typeof shellNote === "string" && shellNote.trim() ? shellNote.trim() : null;
    return h("dialog", { ref: dialog, class: "pc-directories", "aria-label": "选择工作目录",
      onCancel(e: Event) { if (busy) e.preventDefault(); } }, [
      h("div", { class: "pc-directory-title" }, [
        h("strong", dir ? "确认目录权限" : "选择工作目录"),
        h("button", { type: "button", disabled: busy, "aria-label": "关闭工作区选择", onClick: () => dialog.value?.close() }, "×"),
      ]),
      !host.pickDirectory && globalThis.location?.host && h("small", ["本地服务端 ", h("bdi", globalThis.location.host)]),
      note && h("small", { class: "pc-shell-note", role: "status" }, note),
      dir ? [
        h("div", { class: "pc-current-path" }, [folderIcon(), h("bdi", dir.path)]),
        h("p", "小九可以读取这个目录和子目录中的文件，写入与命令执行按当前审批策略处理。"),
        h("label", { class: "pc-grant" }, [
          h("input", { type: "checkbox", checked: write.value, disabled: busy || !dir.write,
            onChange(e: Event) { write.value = (e.target as HTMLInputElement).checked; } }),
          dir.write ? "允许新建和修改文件" : "此目录只允许读取",
        ]),
        write.value && h("small", "覆盖文件、补建文件夹或受保护目录仍按策略校验。"),
        h("p", chat.value ? "仅影响本对话之后的任务，此前读入的内容保留在对话历史中。" : "发送第一条消息时生效。"),
        h("footer", [
          h("button", { disabled: busy, onClick: () => { candidate.value = undefined; } }, "返回"),
          h("button", { class: "pc-send", disabled: locked, onClick: () => apply() }, write.value ? "允许修改并使用" : "只读使用"),
        ]),
      ] : [
        h("div", { class: "pc-current-path" }, [item.path ? folderIcon() : laptopIcon(), h("bdi", item.path ?? "此计算机（默认目录）")]),
        waiting.value && h("p", "回复结束后可以切换目录。撤销会停止本对话正在执行的命令，已写入的文件会保留。"),
        chat.value && !waiting.value && h("p", "切换目录会保留当前对话历史和输入草稿。"),
        !waiting.value && host.pickDirectory && h("button", {
          type: "button", class: "pc-send pc-pick-directory", disabled: locked, onClick: () => inspect(),
        }, [folderIcon(), "选择文件夹…"]),
        !waiting.value && h("form", { onSubmit(e: Event) { e.preventDefault(); void inspect(path.value); } }, [
          h("label", [host.pickDirectory ? "或手动输入目录" : "九夏所在机器上的目录", h("input", { type: "text", required: true,
            autocomplete: "off", spellcheck: false, disabled: locked, value: path.value,
            placeholder: "输入目录的绝对路径", onInput(e: Event) { path.value = (e.target as HTMLInputElement).value; } })]),
          h("button", { class: "pc-send", disabled: locked || !path.value.trim() }, checking.value ? "正在核对…" : "下一步"),
        ]),
        !waiting.value && h("div", { class: "pc-recent-dirs" }, [
          (item.path || item.access === "off") && h("button", { disabled: locked, onClick: () => apply() },
            ["此计算机（默认目录）", h("small", "恢复使用当前机器上的默认共享工作目录")]),
          recent.value.length > 0 && h("small", "最近使用的项目"),
          ...recent.value.map(p => h("button", { key: p, disabled: locked, onClick: () => inspect(p) }, h("bdi", p))),
        ]),
        chat.value && item.access !== "off" && h("button", { class: "pc-revoke", disabled: busy,
          onClick: () => apply(true) }, "暂停本对话的目录访问"),
      ],
      error.value && h("p", { role: "alert" }, error.value),
    ]);
  }
  return { draft, enabled, current, reset, load, panel, statusBar, loading, applying, failed };
}
