// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, h, onUnmounted, ref, shallowRef, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { directoryGrant, preset, workspace, type Chat, type ChatWorkspace, type DirectoryGrant, type Preset } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";

const assistant: ChatWorkspace = { name: "选择项目", revision: 0, access: "default", path: null, available: true };

export function folderIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" }),
  ]);
}

function folderPlusIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }),
    h("path", { d: "M12 11v6M9 14h6" }),
  ]);
}

function leafName(path: string | null | undefined): string {
  if (!path) return "";
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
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
  const browsing = ref(false);
  const browseLoading = ref(false);
  const browseDir = ref("");
  const browseParent = ref<string | null>(null);
  const browseEntries = shallowRef<readonly string[]>([]);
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
    checking.value = applying.value = browsing.value = browseLoading.value = false;
    browseDir.value = "";
    browseParent.value = null;
    browseEntries.value = [];
    void load();
  }

  function open(register = false, folder?: string) {
    if (failed.value && !register) { void load(); return; }
    registering.value = register;
    editing.value = !!folder && !!sidebar?.preset(folder);
    path.value = folder ?? "";
    candidate.value = undefined;
    browsing.value = false;
    error.value = "";
    dialog.value?.showModal();
    if (folder) void inspect(folder);
  }

  async function browseFolder(target = "") {
    if (browseLoading.value || waiting.value) return;
    const { signal } = life;
    browseLoading.value = true;
    error.value = "";
    try {
      const data = await api.call("personal-chat-workspaces", {
        chat_id: chat.value?.chat_id ?? null,
        browse: target,
      }, signal);
      if (signal.aborted || !dialog.value?.open) return;
      if (!object(data) || typeof data.browse_dir !== "string" || !Array.isArray(data.browse_entries)) {
        throw new TypeError();
      }
      browseDir.value = data.browse_dir;
      browseParent.value = typeof data.browse_parent === "string" ? data.browse_parent : null;
      browseEntries.value = data.browse_entries.filter((item): item is string => typeof item === "string");
      browsing.value = true;
    } catch (e) {
      if (!signal.aborted) error.value = problem(e);
    } finally {
      if (!signal.aborted) browseLoading.value = false;
    }
  }

  function joinPath(base: string, child: string): string {
    return base.endsWith("/") || base.endsWith("\\") ? base + child : base + "/" + child;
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
      browsing.value = false;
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

  function statusBar(disabled = false) {
    if (!enabled.value && !draft.value) return null;
    const item = current.value;
    const isLocked = disabled || applying.value || loading.value;
    const hasCustom = !!item.path;
    const fullPath = failed.value ? "重试读取目录" : loading.value ? "读取中…" : item.path ?? "选择项目";
    const folderTitle = failed.value ? "重试读取" : loading.value ? "读取中…" : hasCustom ? item.path! : item.access === "off" ? "已暂停访问" : "选择项目";
    const access = loading.value || failed.value || item.access === "off" ? null
      : !item.available ? "不可用" : item.access === "read" ? "只读" : item.access === "write" ? "可修改" : null;
    return h("div", { class: "pc-workspace-strip", role: "group", "aria-label": "项目目录" }, [
      h("button", {
        type: "button",
        class: ["pc-strip-item pc-directory", (hasCustom || item.access === "off") && "is-active"],
        title: fullPath,
        "aria-label": "切换工作区",
        "aria-description": access ? fullPath + "，" + access : fullPath,
        "aria-haspopup": "dialog",
        disabled: isLocked,
        onClick: () => open(),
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
    const busy = applying.value || checking.value || loading.value || browseLoading.value;
    const locked = busy || waiting.value;
    const note = typeof shellNote === "string" && shellNote.trim() ? shellNote.trim() : null;
    const projectName = dir ? leafName(dir.path) : leafName(item.path);
    return h("dialog", { ref: dialog, class: "pc-directories pc-project-modal", "aria-label": "选择项目",
      onCancel(e: Event) { if (busy) e.preventDefault(); } }, [
      h("div", { class: "pc-directory-title" }, [
        h("strong", "选择项目"),
        h("button", { type: "button", disabled: busy, "aria-label": "关闭工作区选择", onClick: () => dialog.value?.close() }, "×"),
      ]),
      note && h("small", { class: "pc-shell-note", role: "status" }, note),
      h("div", { class: "pc-project-field" }, [
        h("span", { class: "pc-field-label" }, "项目名称"),
        h("div", { class: ["pc-project-name-box", !projectName && "is-placeholder"] }, [
          h("span", { class: "pc-project-name-icon" }, folderIcon()),
          h("span", { class: "pc-project-name-val" }, projectName || "添加目录后自动识别"),
        ]),
      ]),
      h("div", { class: "pc-project-field" }, [
        h("span", { class: "pc-field-label" }, "源文件夹"),
        waiting.value ? h("div", { class: "pc-source-box" }, [
          h("p", "回复结束后可以切换目录。撤销会停止本对话正在执行的命令，已写入的文件会保留。"),
        ]) : dir ? h("div", { class: "pc-source-box is-picked" }, [
          h("div", { class: "pc-source-picked-row" }, [
            folderIcon(),
            h("bdi", { class: "pc-source-path" }, dir.path),
            h("button", {
              type: "button", class: "pc-source-change", disabled: busy,
              onClick: () => { candidate.value = undefined; if (host.pickDirectory) void inspect(); else void browseFolder(browseDir.value); },
            }, "更换"),
          ]),
          h("label", { class: "pc-grant" }, [
            h("input", { type: "checkbox", checked: write.value, disabled: busy || !dir.write,
              onChange(e: Event) { write.value = (e.target as HTMLInputElement).checked; } }),
            dir.write ? "允许新建和修改文件" : "此目录只允许读取",
          ]),
          h("small", chat.value ? "仅影响本对话之后的任务，此前读入的内容保留在对话历史中。" : "发送第一条消息时生效。"),
        ]) : browsing.value ? h("div", { class: "pc-source-box is-browsing" }, [
          h("div", { class: "pc-browser-bar" }, [
            h("button", {
              type: "button", class: "pc-browser-up",
              disabled: locked || !browseParent.value,
              onClick: () => browseParent.value && void browseFolder(browseParent.value),
            }, "← 上一级"),
            h("span", { class: "pc-browser-cwd", title: browseDir.value }, h("bdi", { dir: "ltr" }, browseDir.value)),
            h("button", {
              type: "button", class: "pc-browser-select", disabled: locked || !browseDir.value,
              onClick: () => void inspect(browseDir.value),
            }, "选择此目录"),
          ]),
          h("div", { class: "pc-browser-list" }, browseEntries.value.length
            ? browseEntries.value.map(name => h("button", {
                key: name, type: "button", class: "pc-browser-entry", disabled: locked,
                onClick: () => void browseFolder(joinPath(browseDir.value, name)),
              }, [folderIcon(), h("span", name)]))
            : h("small", { class: "pc-browser-empty" }, "当前目录下没有子文件夹，可直接点击右上角「选择此目录」")),
        ]) : h("div", { class: "pc-source-box is-empty" }, [
          h("p", { class: "pc-source-hint" }, "在此电脑上添加文件夹"),
          h("button", {
            type: "button", class: "pc-source-add-btn", disabled: locked,
            onClick: () => (host.pickDirectory ? void inspect() : void browseFolder(item.path ?? "")),
          }, [folderPlusIcon(), h("span", host.pickDirectory ? "选择文件夹…" : "添加")]),
          item.path && h("small", { class: "pc-source-current" }, ["当前：", h("bdi", item.path)]),
        ]),
      ]),
      !waiting.value && !dir && recent.value.length > 0 && h("div", { class: "pc-recent-dirs" }, [
        h("small", "最近使用的项目"),
        ...recent.value.map(p => h("button", { key: p, type: "button", disabled: locked, onClick: () => void inspect(p) }, [
          folderIcon(),
          h("span", { class: "pc-recent-dir-text" }, [h("strong", leafName(p)), h("bdi", p)]),
        ])),
      ]),
      !waiting.value && !dir && h("details", { class: "pc-manual-path" }, [
        h("summary", host.pickDirectory ? "或手动输入目录" : "手动输入目录路径"),
        h("form", { onSubmit(e: Event) { e.preventDefault(); void inspect(path.value); } }, [
          h("label", [host.pickDirectory ? "或手动输入目录" : "九夏所在机器上的目录", h("input", { type: "text", required: true,
            autocomplete: "off", spellcheck: false, disabled: locked, value: path.value,
            placeholder: "输入目录的绝对路径", onInput(e: Event) { path.value = (e.target as HTMLInputElement).value; } })]),
          h("button", { class: "pc-send", disabled: locked || !path.value.trim() }, checking.value ? "正在核对…" : "下一步"),
        ]),
      ]),
      error.value && h("p", { role: "alert", class: "pc-dir-error" }, error.value),
      h("footer", { class: "pc-project-footer" }, [
        !dir && (item.path || item.access === "off") && !waiting.value && h("button", {
          type: "button", class: "pc-revoke", disabled: locked, onClick: () => void apply(),
        }, "清除项目绑定"),
        !dir && chat.value && item.access !== "off" && h("button", {
          type: "button", class: "pc-revoke", disabled: busy, onClick: () => void apply(true),
        }, "暂停目录访问"),
        dir && h("button", {
          type: "button", class: "pc-send pc-project-confirm", disabled: locked, onClick: () => void apply(),
        }, write.value ? "确认项目（可修改）" : "确认项目"),
      ]),
    ]);
  }
  return { draft, enabled, current, reset, load, open, panel, statusBar, loading, applying, failed };
}
