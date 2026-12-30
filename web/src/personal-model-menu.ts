// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, ref, watch, type PropType } from "vue";

function settingsIcon() {
  return h("svg", { class: "pc-menu-icon", viewBox: "0 0 20 20", width: 15, height: 15, fill: "none", stroke: "currentColor",
    "stroke-width": 1.6, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M2 6h3m5 0h8M2 14h8m5 0h3" }),
    h("circle", { cx: 7.5, cy: 6, r: 2.3 }), h("circle", { cx: 12.5, cy: 14, r: 2.3 }),
  ]);
}

export const PersonalModelMenu = defineComponent({
  props: {
    models: { type: Array as PropType<readonly string[]>, required: true },
    model: { type: String, required: true },
    disabled: Boolean, locked: Boolean, checking: Boolean, failed: Boolean,
  },
  emits: ["choose", "configure"],
  setup(props, { emit }) {
    const trigger = ref<HTMLButtonElement>();
    const menu = ref<HTMLElement>();
    const open = ref(false);

    function close() {
      open.value = false;
      trigger.value?.focus();
    }
    function configure() {
      close();
      emit("configure");
    }
    watch(open, (visible, _, cleanup) => {
      if (!visible) return;
      function outside(event: Event) {
        const target = event.target;
        if (target instanceof Node && !trigger.value?.contains(target) && !menu.value?.contains(target)) {
          open.value = false;
        }
      }
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("focusin", outside);
      cleanup(() => {
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("focusin", outside);
      });
    });
    watch(() => props.disabled || !props.models.length, hidden => { if (hidden) open.value = false; });

    function items() {
      return Array.from(menu.value?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []);
    }
    function show(last = false) {
      open.value = true;
      void nextTick(() => {
        const buttons = items();
        const checked = buttons.find(button => button.getAttribute("aria-checked") === "true");
        (last ? buttons.at(-1) : checked ?? buttons[0])?.focus();
      });
    }
    function keydown(event: KeyboardEvent) {
      const key = event.key;
      if (!open.value) {
        if (key === "ArrowDown" || key === "ArrowUp") {
          event.preventDefault();
          show(key === "ArrowUp");
        }
        return;
      }
      if (key === "Tab") return close();
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return close();
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
      event.preventDefault();
      const buttons = items();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const offset = key === "ArrowDown" ? 1 : -1;
      buttons[key === "Home" ? 0 : key === "End" ? buttons.length - 1
        : (index + offset + buttons.length) % buttons.length]?.focus();
    }

    return () => {
      const { model, models, checking, failed, disabled } = props;
      if (!models.length) return h("button", {
        class: "pc-connect", type: "button", disabled: disabled || checking, onClick: configure,
      }, [settingsIcon(), checking ? "读取模型…" : failed ? "模型设置" : "连接模型"]);

      const label = !model ? "选择模型" : models.includes(model) ? model : model + "（不可用）";
      return h("div", { class: "pc-model", onKeydown: keydown }, [
        h("button", {
          ref: trigger, type: "button", class: "pc-model-trigger", title: label, disabled,
          "aria-label": "模型", "aria-description": label, "aria-haspopup": "menu", "aria-expanded": open.value,
          onClick: () => open.value ? close() : show(),
        }, label),
        open.value && h("div", { class: "pc-model-menu", role: "menu", "aria-label": "模型", ref: menu }, [
          h("div", { class: "pc-model-list" }, models.map(name => h("button", {
            key: name, type: "button", role: "menuitemradio", tabindex: -1, "aria-checked": model === name,
            disabled: props.locked || checking || failed, title: name,
            onClick() {
              close();
              if (name !== model) emit("choose", name);
            },
          }, [h("bdi", name), model === name && h("svg", {
            class: "pc-menu-check", viewBox: "0 0 16 16", width: 15, height: 15, fill: "none", stroke: "currentColor",
            "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
          }, h("path", { d: "m3 8 3 3 7-7" }))]))),
          h("button", { type: "button", class: "pc-model-settings", role: "menuitem", tabindex: -1, onClick: configure },
            [settingsIcon(), h("span", "模型设置")]),
        ]),
      ]);
    };
  },
});
