// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, ref, watch, type PropType } from "vue";
import { effortLabels, type EffortChoice } from "./personal-data.ts";

const choices = Object.keys(effortLabels) as EffortChoice[];

function settingsIcon() {
  return h("svg", { viewBox: "0 0 20 20", width: 16, height: 16, fill: "none", stroke: "currentColor",
    "stroke-width": 1.6, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M2 6h3m5 0h8M2 14h8m5 0h3" }),
    h("circle", { cx: 7.5, cy: 6, r: 2.3 }), h("circle", { cx: 12.5, cy: 14, r: 2.3 }),
  ]);
}

export const PersonalModelMenu = defineComponent({
  props: {
    models: { type: Array as PropType<readonly string[]>, required: true },
    model: { type: String, required: true },
    effort: { type: String as PropType<EffortChoice>, default: "default" },
    supported: Boolean,
    disabled: Boolean, locked: Boolean, checking: Boolean, failed: Boolean,
  },
  emits: ["choose", "effort", "configure"],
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
      if (key === "ArrowLeft" || key === "ArrowRight") {
        const row = Array.from(menu.value?.querySelectorAll<HTMLButtonElement>(".pc-efforts button:enabled") ?? []);
        const index = row.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0) return;
        event.preventDefault();
        row[(index + (key === "ArrowLeft" ? -1 : 1) + row.length) % row.length]?.focus();
        return;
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

      const locked = props.locked || checking || failed;
      const showEffort = models.includes(model) && (props.supported || props.effort !== "default");
      const label = !model ? "选择模型" : models.includes(model) ? model : model + "（不可用）";
      const description = showEffort ? label + " · 推理强度 " + effortLabels[props.effort] : label;
      return h("div", { class: "pc-model", onKeydown: keydown }, [
        h("button", {
          ref: trigger, type: "button", class: "pc-model-trigger", title: description, disabled,
          "aria-label": "模型", "aria-description": description, "aria-haspopup": "menu", "aria-expanded": open.value,
          onClick: () => open.value ? close() : show(),
        }, [
          h("bdi", label),
          showEffort && h("span", { class: "pc-effort-label" }, "· " + effortLabels[props.effort]),
        ]),
        open.value && h("div", { class: "pc-model-menu", role: "menu", "aria-label": "模型", ref: menu }, [
          h("div", { class: "pc-model-list", role: "group", "aria-label": "可用模型" }, models.map(name => h("button", {
            key: name, type: "button", role: "menuitemradio", tabindex: -1, "aria-checked": model === name,
            disabled: locked, title: name,
            onClick() {
              if (name === model) close();
              else emit("choose", name);
            },
          }, [h("bdi", name), model === name && h("svg", {
            viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor",
            "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
          }, h("path", { d: "m3 8 3 3 7-7" }))]))),
          showEffort && h("div", { class: "pc-effort-group", role: "group", "aria-label": "推理强度" }, [
            h("div", { class: "pc-effort-heading" }, [
              h("strong", "推理强度"),
              h("small", props.supported ? "支持档位因模型而异" : "请恢复默认"),
            ]),
            h("div", { class: "pc-efforts" }, choices.map(key => h("button", {
              key, type: "button", role: "menuitemradio", tabindex: -1,
              "aria-checked": key === props.effort, disabled: locked || (!props.supported && key !== "default"),
              onClick() {
                close();
                if (key !== props.effort) emit("effort", key);
              },
            }, effortLabels[key]))),
          ]),
          h("button", { type: "button", role: "menuitem", tabindex: -1, onClick: configure },
            [settingsIcon(), "模型设置"]),
        ]),
      ]);
    };
  },
});
