// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { h, ref, shallowRef, watch, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { preset as isPreset, type Chat, type DirectoryGrant, type ChatWorkspace, type Preset } from "./personal-data.ts";
import { folderIcon } from "./personal-directories.ts";
import { object } from "./room/attachment-data.ts";

type Group = { key: string; label: string; items: Chat[] };
const assistant = "default";
const revoked = "off";

export function workspaceGroups(chats: Chat[], paths: ReadonlyMap<string, string>, presets: Preset[],
  active: string | undefined, archived: boolean) {
  const groups = new Map<string, Group>();
  function ensure(key: string) {
    let group = groups.get(key);
    if (!group) {
      const label = key === assistant ? "助手文件" : key === revoked ? "已撤销访问"
        : key.split(/[\\/]/).at(-1) || key;
      group = { key, label, items: [] };
      groups.set(key, group);
    }
    return group;
  }
  if (!archived) {
    ensure(assistant);
    for (const preset of presets) ensure(preset.directory.path);
    if (active) ensure(active);
  }
  for (const chat of chats) ensure(paths.get(chat.chat_id) ?? assistant).items.push(chat);
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of groups.values()) {
    if (names.has(label)) duplicates.add(label);
    names.add(label);
  }
  for (const group of groups.values()) {
    if (duplicates.has(group.label) && ![assistant, revoked].includes(group.key)) group.label = group.key;
  }
  return [...groups.values()];
}

export function useWorkspaceSidebar(host: ObserverHost, current: Ref<Chat | null>, archived: Ref<boolean | null>,
  select: (chat: Chat | null, folder?: DirectoryGrant) => void, query = ref("")) {
  const api = managementApi(host);
  const presets = shallowRef<Preset[]>([]);
  const paths = ref(new Map<string, string>());
  const folded = ref(new Set<string>());
  const searchFolded = ref(new Set<string>());
  watch(query, () => searchFolded.value.clear());
  const drawer = ref(false);
  const failed = ref(false);
  const supported = ref(false);
  const nav = ref<HTMLElement>();
  function remember(directory: DirectoryGrant, revision: number) {
    const entries = [...presets.value];
    const index = entries.findIndex(p => p.directory.path === directory.path);
    entries[index < 0 ? entries.length : index] = { directory, revision };
    presets.value = entries;
  }
  function preset(path: string) { return presets.value.find(p => p.directory.path === path); }
  function locate(chat: Chat, item: ChatWorkspace) {
    const key = item.access === "off" ? revoked : item.path ?? assistant;
    paths.value.set(chat.chat_id, key);
    folded.value.delete(key);
  }

  async function load(items: Chat[], signal: AbortSignal, first: boolean) {
    const pending = items.map(c => c.chat_id);
    const entries: Preset[] = [];
    let after: number | null = first ? 0 : null;
    try {
      do {
        const ids = pending.splice(0, 30);
        const data = await api.call("personal-chat-workspaces", { chat_ids: ids, after }, signal);
        if (signal.aborted) return;
        if (!object(data) || !Array.isArray(data.groups) || !Array.isArray(data.presets)) throw new TypeError();
        for (const id of ids) paths.value.delete(id);
        for (const group of data.groups) {
          if (!object(group) || typeof group.chat_id !== "string" || !ids.includes(group.chat_id)
            || !(group.path === null || typeof group.path === "string") || typeof group.revoked !== "boolean") throw new TypeError();
          paths.value.set(group.chat_id, group.revoked ? revoked : group.path ?? assistant);
        }
        for (const entry of data.presets) {
          if (!isPreset(entry)) throw new TypeError();
          entries.push(entry);
        }
        const next = data.next_after;
        if (next !== null && (typeof next !== "number" || !Number.isSafeInteger(next)
          || after === null || next <= after)) throw new TypeError();
        after = next;
      } while (after !== null || pending.length);
      if (first) presets.value = entries;
      supported.value = true;
      failed.value = false;
    } catch (e) {
      if (!signal.aborted && !(object(e) && (e.status === 404 || ["NOT_FOUND", "NOT_SUPPORTED", "ACCESS_DENIED"].includes(String(e.code))))) {
        failed.value = true;
      }
    }
  }

  function render(chats: Chat[], draftPath: string | undefined, disabled: boolean,
    add: (path?: string) => void, manage: () => void) {
    const active = current.value ? paths.value.get(current.value.chat_id) ?? assistant : draftPath ?? assistant;
    const searching = !!query.value.trim();
    const collapsed = searching ? searchFolded.value : folded.value;
    const groups = workspaceGroups(chats, paths.value, presets.value, active, !!archived.value);
    function titleOf(c: Chat) {
      const title = c.title || "未命名";
      return c.archived && archived.value === null ? "已归档 · " + title : title;
    }
    if (failed.value || !supported.value) {
      return chats.map(chat => h("button", { key: chat.chat_id, disabled, title: chat.title,
        "aria-current": current.value?.chat_id === chat.chat_id, onClick: () => select(chat) }, titleOf(chat)));
    }
    return groups.map(({ key, label, items }) => {
      if (searching && !items.length) return null;
      const expanded = !collapsed.has(key);
      const entry = preset(key);
      const title = key === assistant || key === revoked ? label : key;
      const action = "在“" + label + "”中新建会话";
      return h("section", { key, class: "pc-group", "aria-label": title }, [
        h("div", { class: ["pc-group-row", active === key && "pc-here"] }, [
          h("button", { class: "pc-fold", title, "aria-expanded": expanded,
            onClick: () => expanded ? collapsed.add(key) : collapsed.delete(key) }, [
            h("span", { "aria-hidden": true }, expanded ? "⌄" : "›"), folderIcon(), h("bdi", label),
          ]),
          !archived.value && entry && h("button", { class: "pc-icon", disabled,
            title: "新会话权限 · " + (entry.directory.write ? "可修改" : "只读"),
            "aria-label": "设置“" + label + "”的新会话权限", onClick: () => add(key) }, "•••"),
          !archived.value && key !== revoked && h("button", { class: "pc-icon pc-plus", disabled,
            title: action, "aria-label": action,
            onClick: () => entry ? select(null, { ...entry.directory, preset_revision: entry.revision })
              : key === assistant ? select(null) : add(key) }, "＋"),
        ]),
        expanded && h("div", { class: "pc-children" }, [
          !searching && !current.value && !archived.value && key === active && h("div", { class: "pc-blank", "aria-current": true }, "新会话"),
          ...items.map(c => {
            const selected = current.value?.chat_id === c.chat_id;
            return h("div", { key: c.chat_id, class: "pc-chat-row" }, [
              h("button", { class: "pc-title", disabled, title: c.title, "aria-current": selected,
                onClick: () => select(c) }, titleOf(c)),
              selected && !c.archived && supported.value && h("button", { class: "pc-icon", disabled,
                "aria-label": "管理本对话的工作区", title: "管理本对话的工作区", onClick: manage }, "•••"),
            ]);
          }),
        ]),
      ]);
    });
  }
  return { nav, drawer, supported, failed, load, render, locate, remember, preset, folded };
}
