// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
/** 个人助手分屏对照面板：在右侧并排展示另一段对话的历史与回复，支持一键切换为主对话或复制回复。 */

import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, onMounted, onUnmounted, ref, toRef, watch, type PropType } from "vue";
import avatar from "./icons/project.svg";
import type { Chat } from "./personal-data.ts";
import { usePersonalHistory } from "./personal-history.ts";
import { RoomCard } from "./room/room-card.ts";
import { turnCard } from "./room/turn-card.ts";
import { stripDesktopContext } from "./personal-desktop.ts";

function swapIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M7 16V4m0 0-3 3m3-3 3 3M17 8v12m0 0-3-3m3 3 3-3" }),
  ]);
}

function closeIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.9, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M18 6 6 18M6 6l12 12" }),
  ]);
}

function copySmallIcon() {
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 9, y: 5, width: 10, height: 12, rx: 2 }),
    h("path", { d: "M5 9v9a2 2 0 0 0 2 2h8" }),
  ]);
}

export const PersonalSplitPane = defineComponent({
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    chat: { type: Object as PropType<Chat>, required: true },
    assistantName: { type: String, required: true },
  },
  emits: ["focusMain", "close"],
  setup(props, { emit }) {
    const chatRef = toRef(props, "chat");
    const history = usePersonalHistory(props.host, chatRef);
    const copied = ref("");
    let copyTimer: ReturnType<typeof setTimeout> | undefined;

    watch(() => props.chat.chat_id, () => {
      history.reset();
      void history.read();
    });

    onMounted(() => { void history.read(); });
    onUnmounted(() => { if (copyTimer !== undefined) clearTimeout(copyTimer); });

    async function copyText(id: string, value: string) {
      try {
        await navigator.clipboard.writeText(value);
        copied.value = id;
        if (copyTimer !== undefined) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => { copied.value = ""; }, 1800);
      } catch { /* ignore */ }
    }

    function face() { return h("img", { class: "pc-avatar", src: avatar, alt: "", draggable: false }); }

    function renderTurn(t: (typeof history.turns.value)[number], keyPrefix: string) {
      const card = turnCard(t, props.assistantName);
      const userText = stripDesktopContext(t.text).userText || t.text;
      const replyText = t.reply?.text ?? "";
      return h("div", { key: keyPrefix + t.delivery_id, class: keyPrefix ? "pc-inherited-turn" : undefined }, [
        h("div", { class: "pc-message pc-mine" }, [
          h("div", { class: "pc-bubble" }, userText),
        ]),
        card && h("div", { class: "pc-message" }, [
          face(),
          h(RoomCard, {
            ...card,
            roomId: t.room_id ?? props.chat.room_id,
            projectId: props.chat.project_id,
            direct: true,
            now: history.now.value,
          }),
        ]),
        replyText && h("div", { class: "pc-msg-actions" }, [
          h("button", {
            type: "button", class: "pc-msg-icon-btn",
            title: copied.value === t.delivery_id ? "已复制" : "复制回复",
            "aria-label": copied.value === t.delivery_id ? "已复制" : "复制回复",
            onClick: () => void copyText(t.delivery_id, replyText),
          }, copySmallIcon()),
          copied.value === t.delivery_id && h("small", "已复制"),
        ]),
      ]);
    }

    return () => h("section", { class: "pc-split-pane", "aria-label": "分屏对照对话" }, [
      h("header", { class: "pc-split-head" }, [
        face(),
        h("span", { class: "pc-header-title", title: props.chat.title }, props.chat.title),
        h("span", { class: "pc-split-tag" }, "分屏"),
        h("button", {
          type: "button", class: "pc-split-action",
          title: "切换为主对话继续输入", "aria-label": "切换为主对话",
          onClick: () => emit("focusMain", props.chat),
        }, [swapIcon(), h("span", "切为主对话")]),
        h("button", {
          type: "button", class: "pc-split-close",
          title: "关闭分屏", "aria-label": "关闭分屏",
          onClick: () => emit("close"),
        }, closeIcon()),
      ]),
      h("div", { class: "pc-history room-card-surface", ref: history.log }, [
        h("div", { class: "pc-width pc-split-width", role: "log" }, [
          history.before.value && h("button", {
            type: "button", class: "pc-earlier", disabled: history.reading.value,
            onClick: () => void history.read(true),
          }, history.older.value ? "正在读取…" : "加载更早的消息"),
          ...history.inheritedTurns.value.map(t => renderTurn(t, "split-inh-")),
          history.inheritedTurns.value.length > 0 && h("div", { class: "pc-fork-divider", role: "separator" }, [
            h("span", "已从此处分叉"),
          ]),
          ...history.turns.value.map(t => renderTurn(t, "")),
          history.reading.value && !history.turns.value.length && h("small", "正在读取对话…"),
          !history.reading.value && !history.turns.value.length && !history.inheritedTurns.value.length
            && h("small", "该对话暂无可展示的消息"),
          history.failed.value && h("button", { type: "button", onClick: () => void history.read() }, "读取失败，点击重试"),
        ]),
      ]),
    ]);
  },
});
