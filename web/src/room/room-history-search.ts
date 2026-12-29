import type { PropType } from "vue";
import { defineComponent, h, nextTick, onMounted, ref } from "vue";

export interface SearchableTurn {
  readonly turn_id: string | null;
  readonly delivery_id?: string;
  readonly agent_name: string;
  readonly text: string;
  readonly blocks?: readonly { readonly type: string; readonly text?: string }[];
  readonly reply?: { readonly text: string } | null;
}

export function matchTurnIds(turns: readonly SearchableTurn[], rawQuery: string): string[] {
  const keyword = rawQuery.trim().toLocaleLowerCase();
  if (!keyword) return [];
  const matched: string[] = [];
  for (const row of turns) {
    const pieces = [
      row.text,
      row.agent_name,
      row.reply?.text ?? "",
      ...(row.blocks ?? []).map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : "")),
    ];
    if (pieces.some((piece) => piece.toLocaleLowerCase().includes(keyword))) {
      const id = row.turn_id ?? row.delivery_id;
      if (id) matched.push(id);
    }
  }
  return matched;
}

export const RoomHistorySearch = defineComponent({
  props: {
    id: { type: String, required: true },
    query: { type: String, required: true },
    matchCount: { type: Number, required: true },
    activeIndex: { type: Number, required: true },
    hasEarlier: { type: Boolean, required: true },
    loadingOlder: { type: Boolean, required: true },
  },
  emits: {
    "update:query": (_value: string) => true,
    step: (_delta: -1 | 1) => true,
    earlier: () => true,
    close: () => true,
  },
  setup(props, { emit }) {
    const input = ref<HTMLInputElement | null>(null);

    onMounted(() => {
      void nextTick(() => input.value?.focus());
    });

    return () => {
      const hasQuery = props.query.trim().length > 0;
      const summary = !hasQuery
        ? (props.hasEarlier ? "仅检索已加载消息，可继续加载更早历史" : "输入关键词定位历史消息")
        : props.matchCount > 0
          ? `${props.activeIndex + 1} / ${props.matchCount}`
          : props.hasEarlier
            ? "已加载消息中无匹配，可继续加载更早历史"
            : "全部历史消息中未找到匹配项";
      return h("div", {
        id: props.id, class: "project-room-search", role: "search", "aria-label": "查找历史消息",
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === "Escape" && !event.isComposing) {
            event.preventDefault();
            emit("close");
          }
        },
      }, [
        h("input", {
          ref: input, class: "project-room-search-input", type: "search",
          "aria-label": "查找聊天记录", placeholder: "搜索消息内容或助手名称",
          value: props.query,
          onInput: (event: Event) => {
            if (event.target instanceof HTMLInputElement) emit("update:query", event.target.value);
          },
          onKeydown: (event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.isComposing && props.matchCount > 0) {
              event.preventDefault();
              emit("step", event.shiftKey ? -1 : 1);
            }
          },
        }),
        h("span", { class: "project-room-search-status", role: "status" }, summary),
        h("div", { class: "project-room-search-actions" }, [
          h("button", {
            type: "button", disabled: props.matchCount === 0, "aria-label": "上一条匹配",
            onClick: () => emit("step", -1),
          }, "上一条"),
          h("button", {
            type: "button", disabled: props.matchCount === 0, "aria-label": "下一条匹配",
            onClick: () => emit("step", 1),
          }, "下一条"),
          props.hasEarlier && h("button", {
            type: "button", disabled: props.loadingOlder,
            onClick: () => emit("earlier"),
          }, props.loadingOlder ? "正在加载…" : "加载更早历史"),
          h("button", {
            type: "button", "aria-label": "关闭查找消息",
            onClick: () => emit("close"),
          }, "×"),
        ]),
      ]);
    };
  },
});
