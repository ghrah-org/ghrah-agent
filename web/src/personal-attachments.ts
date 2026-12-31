// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, h, onUnmounted, ref, shallowRef, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { fileProblem, useRoomUploads } from "./composer/room-uploads.ts";
import { attachmentDraft, newId, type AttachmentDraft, type Chat } from "./personal-data.ts";
import { stripDesktopContext } from "./personal-desktop.ts";
import { AttachmentView } from "./room/attachment-view.ts";
import type { TurnData } from "./room/turn-data.ts";

function scope(address: AttachmentDraft) {
  return { projectId: address.project_id, roomId: address.room_id };
}

export function usePersonalAttachments(host: ObserverHost, chat: Ref<Chat | null>, busy: Ref<boolean>,
  changed: () => void) {
  const api = managementApi(host);
  const enabled = ref(false);
  const draft = shallowRef<AttachmentDraft>();
  const uploads = shallowRef<ReturnType<typeof useRoomUploads>>();
  const input = ref<HTMLInputElement>();
  const preparing = ref(false);
  const error = ref("");
  let pending: AbortController | undefined;
  const items = computed(() => uploads.value?.items.value ?? []);
  const ready = computed(() => uploads.value?.ready() ?? []);
  const ids = computed(() => ready.value.map(a => a.attachment_id));
  const blocked = computed(() => preparing.value || items.value.length !== ids.value.length ||
    (!enabled.value && items.value.length > 0));

  function start(address: AttachmentDraft) {
    return useRoomUploads(host, scope(address), "ghrah.personal.files." + address.room_id);
  }
  function reset(value?: AttachmentDraft) {
    pending?.abort();
    preparing.value = false;
    error.value = "";
    draft.value = value;
    const address = chat.value ?? value;
    uploads.value = address ? start(address) : undefined;
    if (value && !items.value.length) {
      draft.value = undefined;
      uploads.value = undefined;
      error.value = "附件未完成上传，请重新添加。";
    }
  }
  onUnmounted(() => pending?.abort());

  async function add(files: readonly File[]) {
    if (busy.value || !enabled.value || preparing.value || !files.length) return;
    error.value = "";
    if (!uploads.value) {
      const file = files.find(f => !fileProblem(f));
      if (!file) { error.value = fileProblem(files[0]!); return; }
      const chat_id = newId();
      const title = Array.from(file.name.trim()).slice(0, 36).join("");
      pending = new AbortController();
      const { signal } = pending;
      preparing.value = true;
      try {
        const result = await api.call("personal-chat-draft", { chat_id, title }, signal);
        if (signal.aborted) return;
        if (!attachmentDraft(result) || result.chat_id !== chat_id) throw new TypeError();
        draft.value = result;
        uploads.value = start(result);
      } catch {
        if (!signal.aborted) error.value = "未能准备附件，请重新选择。";
        return;
      } finally {
        if (!signal.aborted) preparing.value = false;
      }
    }
    uploads.value.add(files);
    changed();
  }

  function remove(keys: string[]) {
    uploads.value?.remove(keys);
    if (uploads.value) uploads.value.issue.value = "";
    if (!items.value.length && !chat.value) reset();
  }
  function button(disabled: boolean) {
    if (!enabled.value) return null;
    return [
      h("button", { type: "button", class: "pc-add", title: "添加附件", "aria-label": "添加附件",
        disabled: disabled || preparing.value, onClick: () => input.value?.click() },
      h("svg", { width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        "stroke-width": 2, "stroke-linecap": "round", "aria-hidden": "true" },
      h("path", { d: "M12 5v14M5 12h14" }))),
      h("input", { type: "file", hidden: true, multiple: true, ref: input, "aria-label": "选择附件",
        onChange(e: Event) {
          const field = e.currentTarget as HTMLInputElement;
          if (field.files) void add(Array.from(field.files));
          field.value = "";
        },
      }),
    ];
  }
  function tray() {
    const address = chat.value ?? draft.value;
    const issue = error.value || uploads.value?.issue.value ||
      (!enabled.value && items.value.length ? "当前无法发送附件，请移除附件后重试。" : "");
    return [
      preparing.value && h("small", { role: "status" }, "正在准备附件…"),
      issue && h("small", { role: "alert" }, issue),
      address && items.value.length > 0 && h("div", { class: "pc-uploads", "aria-label": "附件草稿", role: "region" },
        items.value.map(item => h("div", { class: "pc-upload", key: item.key }, [
          enabled.value && item.attachment?.mime.startsWith("image/") && h(AttachmentView, {
            host, scope: scope(address), attachmentId: item.attachment.attachment_id,
            image: true, draft: true, metadata: item.attachment,
          }),
          h("div", { class: "pc-upload-info" }, [
            h("bdi", { title: item.filename }, item.filename),
            item.status === "uploading" && h("progress", { max: 1, value: item.progress, "aria-label": "附件上传进度" }),
            item.attachment && h("small", item.attachment.size < 1024
              ? item.attachment.size + " 字节" : Math.ceil(item.attachment.size / 1024) + " KiB"),
            item.error && h("small", { role: "alert" }, item.error),
          ]),
          item.status === "failed" && h("button", { disabled: busy.value || !enabled.value,
            onClick: () => uploads.value?.upload(item) }, "重试上传"),
          h("button", { type: "button", disabled: busy.value, "aria-label": "移除附件 " + item.filename,
            title: "移除附件", onClick: () => { remove([item.key]); changed(); } }, "×"),
        ]))),
    ];
  }
  function formatUserText(raw: string) {
    const split = stripDesktopContext(raw);
    if (split.observation) return h("small", { class: "pc-context-tag" }, "已回传桌面读取结果");
    if (!split.hasContext) return split.userText;
    return [
      split.userText ? h("div", split.userText) : null,
      h("small", { class: "pc-context-tag" }, "已附带桌面上下文"),
    ];
  }
  function message(turn: TurnData) {
    const current = chat.value;
    if (!turn.blocks?.length || !current) return formatUserText(turn.text);
    return turn.blocks.map(block => block.type === "text" ? h("div", formatUserText(block.text)) :
      enabled.value ? h(AttachmentView, {
        key: block.attachment_id, host, scope: scope(current), attachmentId: block.attachment_id,
        image: block.type === "image",
      }) : h("small", "当前无法查看附件"));
  }
  return { enabled, draft, ready, ids, blocked, reset, add, remove, button, tray, message };
}
