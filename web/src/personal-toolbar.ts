// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, ref, useId, watch, type PropType } from "vue";

const orders = { recent: "最近活跃优先", oldest: "最早活跃优先", title: "按标题排序" };
const filters = { active: "未归档", archive: "已归档", all: "全部会话" };
export type ChatOrder = keyof typeof orders;
export type ChatFilter = keyof typeof filters;

const paths = {
  plus: "M12 5v14M5 12h14",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21",
  sort: "M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4",
  filter: "M3 5h18l-7 8v5l-4 2v-7Z",
  create: "M12 19H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v3M18 14v8m-4-4h8",
};

export function toolbarIcon(name: keyof typeof paths) {
  return h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": true },
    [h("path", { d: paths[name] })]);
}

const Choice = defineComponent({
  props: {
    icon: { type: String as PropType<"sort" | "filter">, required: true },
    label: { type: String, required: true },
    choices: { type: Object as PropType<Record<string, string>>, required: true },
    value: { type: String, required: true },
    active: Boolean,
  },
  emits: ["choose"],
  setup(props, { emit }) {
    const root = ref<HTMLElement>();
    const open = ref(false);
    const name = useId();
    function close() {
      open.value = false;
      root.value?.querySelector("button")?.focus();
    }
    watch(open, (visible, _, cleanup) => {
      if (!visible) return;
      function outside(e: Event) {
        if (e.target instanceof Node && !root.value?.contains(e.target)) open.value = false;
      }
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("focusin", outside);
      cleanup(() => {
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("focusin", outside);
      });
      void nextTick(() => root.value?.querySelector<HTMLInputElement>(":checked")?.focus());
    });
    return () => h("div", { ref: root, onKeydown(e: KeyboardEvent) {
      if (e.key === "Escape" && open.value) { e.stopPropagation(); close(); }
    } }, [
      h("button", { class: ["pc-tool", props.active && "pc-set"], title: props.label + " · " + props.choices[props.value],
        "aria-label": props.label, "aria-expanded": open.value, onClick: () => { open.value = !open.value; } },
        [toolbarIcon(props.icon)]),
      open.value && h("div", { class: "pc-choices", role: "radiogroup", "aria-label": props.label }, [
        h("small", props.label),
        ...Object.entries(props.choices).map(([key, label]) => h("label", { key }, [
          h("input", { type: "radio", name, checked: key === props.value,
            onClick(e: MouseEvent) {
              if (props.value !== key) emit("choose", key);
              if (e.detail) close();
            },
            onKeydown(e: KeyboardEvent) {
              if (e.key === "Enter" || e.key === " ") { e.preventDefault(); close(); }
            } }),
          label,
        ])),
      ]),
    ]);
  },
});

export const PersonalToolbar = defineComponent({
  props: {
    order: { type: String as PropType<ChatOrder>, required: true },
    filter: { type: String as PropType<ChatFilter>, required: true },
    query: { type: String, required: true },
    supported: Boolean, disabled: Boolean,
  },
  emits: ["search", "order", "filter", "create"],
  setup(props, { emit }) {
    function search(e: Event) {
      if (!(e as InputEvent).isComposing) emit("search", (e.target as HTMLInputElement).value);
    }
    return () => h("div", { class: "pc-tools", role: "group", "aria-label": "工作区和会话管理" }, [
      h("label", { class: "pc-search" }, [
        toolbarIcon("search"),
        h("input", { type: "search", "aria-label": "搜索会话标题", placeholder: "搜索会话", title: "搜索会话标题",
          maxlength: 256, value: props.query, onInput: search, onCompositionend: search,
          onKeydown(e: KeyboardEvent) {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            if (!e.isComposing && props.query) { e.preventDefault(); emit("search", ""); }
            else if (!e.isComposing) (e.target as HTMLInputElement).blur();
          } }),
      ]),
      h(Choice, { icon: "sort", label: "排序会话", choices: orders, value: props.order,
        active: props.order !== "recent", onChoose: (value: ChatOrder) => emit("order", value) }),
      h(Choice, { icon: "filter", label: "筛选会话", choices: filters, value: props.filter,
        active: props.filter !== "active", onChoose: (value: ChatFilter) => emit("filter", value) }),
      props.supported && h("button", { class: "pc-tool pc-create", disabled: props.disabled,
        "aria-label": "新建工作区", title: "新建工作区", onClick: () => emit("create") }, [toolbarIcon("create")]),
    ]);
  },
});
