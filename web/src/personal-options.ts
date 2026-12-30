// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, nextTick, onUnmounted, ref, type PropType } from "vue";
import { managementApi, room } from "./api.ts";
import type { Chat } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";

export const PersonalOptions = defineComponent({
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    chat: { type: Object as PropType<Chat>, required: true },
    disabled: Boolean,
    waiting: Boolean,
  },
  emits: ["updated", "refresh"],
  setup(props, { emit }) {
    const dialog = ref<HTMLDialogElement>();
    const input = ref<HTMLInputElement>();
    const title = ref("");
    const error = ref("");
    const archiving = ref(false);
    const busy = ref(false);
    const life = new AbortController();
    onUnmounted(() => life.abort());

    function open() {
      title.value = props.chat.title;
      archiving.value = false;
      error.value = "";
      dialog.value?.showModal();
      void nextTick(() => input.value?.select());
    }

    async function apply() {
      const chat = props.chat;
      const rename = !chat.archived && !archiving.value;
      if (busy.value || props.disabled || (archiving.value && props.waiting)) return;
      const action = rename ? "room-update" : chat.archived ? "room-restore" : "room-archive";
      busy.value = true;
      error.value = "";
      try {
        const api = managementApi(props.host);
        const { project_id, room_id } = chat;
        let revision = chat.revision;
        if (revision === null) {
          const latest = await api.room(project_id, room_id, life.signal);
          if (latest.name !== chat.title || latest.archived !== chat.archived) throw { code: "REVISION_CONFLICT" };
          revision = latest.revision;
        }
        const updated = room(await api.call(action, {
          project_id, room_id, expected_revision: revision, ...(rename ? { name: title.value.trim() } : {}),
        }, life.signal));
        if (updated.room_id !== room_id || updated.project_id !== project_id) throw new TypeError();
        if (life.signal.aborted) return;
        dialog.value?.close();
        emit("updated", { ...chat, title: updated.name, revision: updated.revision, archived: updated.archived });
      } catch (e) {
        if (life.signal.aborted) return;
        if (object(e) && ["REVISION_CONFLICT", "ROOM_ARCHIVED"].includes(String(e.code))) {
          dialog.value?.close();
          emit("refresh");
        } else error.value = object(e) && e.code === "CHAT_BUSY"
          ? "请先等待或停止当前回复。" : "暂时无法保存，请稍后重试。";
      } finally { busy.value = false; }
    }

    return () => {
      const restore = props.chat.archived;
      const rename = !restore && !archiving.value;
      const label = restore ? "恢复对话" : rename ? "重命名对话" : "归档对话";
      const size = new TextEncoder().encode(title.value.trim()).length;
      const invalid = rename && (!size || size > 160 || title.value.trim() === props.chat.title);
      return h("div", { class: "pc-options" }, [
        h("button", { disabled: props.disabled, "aria-haspopup": "dialog",
          "aria-label": restore ? label : "对话选项", title: restore ? label : "重命名或归档对话", onClick: open },
          restore ? label : "•••"),
        h("dialog", { ref: dialog, "aria-label": label,
          onCancel(e: Event) { if (busy.value) e.preventDefault(); } }, [
          h("form", { onSubmit(e: Event) { e.preventDefault(); if (!invalid) void apply(); } }, [
            h("strong", label),
            rename ? h("input", { ref: input, "aria-label": "对话名称", value: title.value, disabled: busy.value,
              onInput(e: Event) { title.value = (e.target as HTMLInputElement).value; } })
              : h("p", restore ? "恢复后，对话将回到最近对话，可以继续发送消息。" : "归档后仍能查看历史，恢复后可以继续对话。"),
            rename && size > 160 && h("small", "名称太长，请缩短后再保存。"),
            rename && props.waiting && h("small", "当前消息处理完毕后可以归档。"),
            error.value && h("small", { role: "alert" }, error.value),
            h("footer", [
              rename && h("button", { type: "button", disabled: busy.value || props.waiting,
                onClick() { archiving.value = true; error.value = ""; } }, "归档对话"),
              h("button", { type: "button", disabled: busy.value, onClick: () => dialog.value?.close() }, "取消"),
              h("button", { class: "pc-send", type: "submit",
                disabled: busy.value || invalid || (archiving.value && props.waiting) },
              rename ? "保存" : restore ? "确认恢复" : "确认归档"),
            ]),
          ]),
        ]),
      ]);
    };
  },
});
