// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, h, onUnmounted, ref, shallowRef, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { directoryGrant, preset, workspace, type Chat, type ChatWorkspace, type DirectoryGrant, type Preset } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";

const assistant: ChatWorkspace = { name: "助手文件", revision: 0, access: "default", path: null, available: true };

export function folderIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" }),
  ]);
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
  changed: () => void, sidebar?: {
    locate(chat: Chat, item: ChatWorkspace): void;
    remember(directory: DirectoryGrant, revision: number): void;
    preset(path: string): Preset | undefined;
    refresh(): void;
    registered(dir: DirectoryGrant, revision: number, start: boolean): void;
  }) {
  const api = managementApi(host);
  const dialog = ref<HTMLDialogElement>();
  const recent = shallowRef<string[]>([]);
  const selected = shallowRef(assistant);
  const draft = shallowRef<DirectoryGrant>();
  const candidate = shallowRef<DirectoryGrant>();
  const inspected = shallowRef<Preset>();
  const registering = ref(false);
  const editing = ref(false);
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
      if (chat.value) sidebar?.locate(chat.value, selected.value);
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
    registering.value = editing.value = false;
    selected.value = assistant;
    draft.value = directory;
    recent.value = [];
    checking.value = applying.value = false;
    void load();
  }

  function open(register = false, folder?: string) {
    if (failed.value && !register) { void load(); return; }
    registering.value = register;
    editing.value = !!folder && !!sidebar?.preset(folder);
    path.value = folder ?? "";
    candidate.value = undefined;
    error.value = "";
    dialog.value?.showModal();
    if (folder) void inspect(folder);
  }

  async function inspect(value?: string, permissions = false) {
    if (checking.value || applying.value || (!registering.value && waiting.value)) return;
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
        chat_id: registering.value ? null : chat.value?.chat_id ?? null, path: path.value,
      }, signal);
      if (signal.aborted || !dialog.value?.open) return;
      if (!object(data) || !directoryGrant(data.candidate)) throw new TypeError();
      if (!registering.value && chat.value && workspace(data.current).revision !== selected.value.revision) {
        await load();
        throw { code: "REVISION_CONFLICT" };
      }
      const dir = data.candidate;
      const same = !registering.value && dir.path === current.value.path && current.value.available;
      if (same && !permissions) { dialog.value.close(); return; }
      const entry = Array.isArray(data.presets) ? data.presets.find(p => preset(p) && p.directory.path === dir.path) : undefined;
      inspected.value = entry;
      if (entry) sidebar?.remember(entry.directory, entry.revision);
      const previous = inspected.value?.directory;
      candidate.value = dir;
      write.value = dir.write && (same ? current.value.access === "write"
        : previous?.token === dir.token && previous.write);
    } catch (e) {
      if (!signal.aborted) error.value = problem(e);
    } finally {
      if (!signal.aborted) checking.value = false;
    }
  }

  async function apply(revoke = false) {
    if (applying.value || checking.value || loading.value || (!registering.value && !revoke && waiting.value)) return;
    const { signal } = life;
    const directory = candidate.value ? { ...candidate.value, write: write.value } : undefined;
    applying.value = true;
    error.value = "";
    try {
      if (registering.value && directory && sidebar) {
        const previous = inspected.value;
        if (previous && previous.directory.token === directory.token && previous.directory.write === directory.write) {
          dialog.value?.close();
          sidebar.registered(directory, previous.revision, !editing.value);
          return;
        }
        const result = workspace(await api.call("personal-chat-switch", { chat_id: null, register: true,
          expected_revision: previous?.revision ?? 0, directory }, signal));
        if (signal.aborted) return;
        if (result.path !== directory.path || result.access !== (directory.write ? "write" : "read")) throw new TypeError();
        dialog.value?.close();
        sidebar.registered(directory, result.revision, !editing.value);
        return;
      }
      if (chat.value) {
        if (directory && directory.path === selected.value.path && selected.value.available
          && directory.write === (selected.value.access === "write")) { dialog.value?.close(); return; }
        const result = await api.call("personal-chat-switch", { chat_id: chat.value.chat_id,
          expected_revision: selected.value.revision, directory: directory ?? null, revoke }, signal);
        if (signal.aborted) return;
        selected.value = workspace(result);
        sidebar?.locate(chat.value, selected.value);
        if (directory) recent.value = [directory.path, ...recent.value.filter(p => p !== directory.path)].slice(0, 8);
      } else draft.value = directory;
      dialog.value?.close();
      changed();
    } catch (e) {
      if (signal.aborted) return;
      error.value = problem(e);
      candidate.value = undefined;
      if (registering.value) sidebar?.refresh();
      if (chat.value) await load();
    } finally {
      if (!signal.aborted) applying.value = false;
    }
  }

  function statusBar() {
    if (!enabled.value && !draft.value) return null;
    const item = current.value;
    const path = failed.value ? "工作区读取失败" : loading.value ? "读取中…" : item.path ?? item.name;
    const access = loading.value || failed.value || item.access === "off" ? null
      : !item.available ? "不可用" : item.access === "read" ? "只读" : item.access === "write" ? "可修改" : null;
    return h("div", { class: "pc-directory", title: path, role: "status", "aria-label": "当前工作区" }, [
      folderIcon(),
      h("span", { class: "pc-path" }, h("bdi", { dir: "ltr" }, path)),
      access && h("span", { class: "pc-access" }, access),
    ]);
  }

  function panel() {
    const item = current.value;
    const dir = candidate.value;
    const busy = applying.value || checking.value || loading.value;
    const registeringNow = registering.value;
    const waitingHere = !registeringNow && waiting.value;
    const locked = busy || waitingHere;
    const title = registeringNow ? editing.value ? "新会话权限" : "新建工作区" : "本对话的工作区";
    const choices = recent.value.filter(p => registeringNow || p !== item.path);
    return h("dialog", { ref: dialog, class: "pc-directories", "aria-label": title,
      onCancel(e: Event) { if (busy) e.preventDefault(); } }, [
      h("div", { class: "pc-directory-title" }, [
        h("strong", dir && !registeringNow ? "确认目录权限" : title),
        h("button", { type: "button", disabled: busy, "aria-label": "关闭工作区选择", onClick: () => dialog.value?.close() }, "×"),
      ]),
      !host.pickDirectory && globalThis.location?.host && h("small", ["九夏服务端 ", h("bdi", globalThis.location.host)]),
      dir ? [
        h("div", { class: "pc-current-path" }, [folderIcon(), h("bdi", dir.path)]),
        h("p", "小九可读取此目录及其子目录。已授权范围内的命令会在禁网沙箱中直接执行，临时访问其他目录需确认。"),
        h("label", { class: "pc-grant" }, [
          h("input", { type: "checkbox", checked: write.value, disabled: busy || !dir.write,
            onChange(e: Event) { write.value = (e.target as HTMLInputElement).checked; } }),
          dir.write ? "允许新建、修改和删除文件" : "此目录只允许读取",
        ]),
        write.value && h("small", "命令可直接覆盖或删除文件。使用文件工具覆盖文件或补建文件夹时仍会单独确认。"),
        h("p", registeringNow ? "以后在此工作区新建的会话将使用以上权限。已有会话保持原权限。"
          : "仅影响本对话之后的任务。此前读入的内容仍保留在对话历史中。"),
        h("footer", [
          h("button", { disabled: busy, onClick: () => { if (editing.value) dialog.value?.close(); else candidate.value = undefined; } }, editing.value ? "取消" : "返回"),
          h("button", { class: "pc-send", disabled: locked, onClick: () => apply() }, registeringNow ? editing.value ? "保存权限" : "创建并新建会话" : write.value ? "允许修改并使用" : "只读使用"),
        ]),
      ] : [
        !registeringNow && h("div", { class: "pc-current-path" }, [folderIcon(), h("bdi", item.path ?? item.name)]),
        !registeringNow && !waitingHere && item.path && item.available && h("button", {
          disabled: locked, onClick: () => inspect(item.path!, true),
        }, "调整本对话权限 · " + (item.access === "write" ? "可修改" : "只读")),
        waitingHere && h("p", "回复结束后可以切换目录。撤销会停止本对话正在执行的命令，已写入的文件会保留。"),
        !registeringNow && chat.value && !waitingHere && h("p", "切换后保留对话历史和草稿。"),
        !editing.value && !waitingHere && host.pickDirectory && h("button", {
          type: "button", class: "pc-send pc-pick-directory", disabled: locked, onClick: () => inspect(),
        }, [folderIcon(), "选择文件夹…"]),
        !editing.value && !waitingHere && h("form", { onSubmit(e: Event) { e.preventDefault(); void inspect(path.value); } }, [
          h("label", [host.pickDirectory ? "或手动输入目录" : "九夏所在机器上的目录", h("input", { type: "text", required: true,
            autocomplete: "off", spellcheck: false, disabled: locked, value: path.value,
            placeholder: "输入目录的绝对路径", onInput(e: Event) { path.value = (e.target as HTMLInputElement).value; } })]),
          h("button", { class: "pc-send", disabled: locked || !path.value.trim() }, checking.value ? "正在核对…" : "下一步"),
        ]),
        !editing.value && !waitingHere && h("div", { class: "pc-recent-dirs" }, [
          !registeringNow && h("button", { disabled: locked || (!item.path && item.access !== "off"), onClick: () => apply() },
            ["助手文件", h("small", "使用此目录的对话共享文件")]),
          choices.length > 0 && h("small", "最近使用"),
          ...choices.map(p => h("button", { key: p, disabled: locked, onClick: () => inspect(p) }, h("bdi", p))),
        ]),
        !registeringNow && chat.value && item.access !== "off" && h("button", { class: "pc-revoke", disabled: busy,
          onClick: () => apply(true) }, "撤销本对话的工作区访问"),
      ],
      error.value && h("p", { role: "alert" }, error.value),
    ]);
  }
  return { draft, enabled, current, reset, load, open, panel, statusBar, loading, applying, failed };
}
