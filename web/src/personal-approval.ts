// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
/** 对标 Codex 的三档操作审批策略（请求批准 / 按风险批准 / 完全访问权限）。 */

import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, nextTick, ref, watch, type PropType } from "vue";
import type { ApprovalInput } from "./room/human-input-data.ts";
import { scopedStorageKey, userScopeId } from "./user-scope.ts";

export type ApprovalMode = "ask" | "smart" | "full";

const STORAGE_KEY = "ghrah.personal.approval.v1";

export interface ApprovalModeOption {
  readonly id: ApprovalMode;
  readonly shortLabel: string;
  readonly title: string;
  readonly description: string;
  readonly danger?: boolean;
}

export const APPROVAL_OPTIONS: readonly ApprovalModeOption[] = [
  {
    id: "ask",
    shortLabel: "请求批准",
    title: "请求批准",
    description: "桌面修改、文件写入和命令执行前始终询问确认",
  },
  {
    id: "smart",
    shortLabel: "按风险批准",
    title: "按风险批准",
    description: "常规桌面操作与新建文件自动执行，覆盖、破坏性操作和命令仍请求批准",
  },
  {
    id: "full",
    shortLabel: "完全访问",
    title: "完全访问权限",
    description: "自动批准本会话的桌面操作、文件写入和命令执行",
    danger: true,
  },
];

export function isApprovalMode(value: unknown): value is ApprovalMode {
  return value === "ask" || value === "smart" || value === "full";
}

export function readApprovalMode(host: ObserverHost): ApprovalMode {
  try {
    const raw = localStorage.getItem(scopedStorageKey(STORAGE_KEY, userScopeId(host)));
    return isApprovalMode(raw) ? raw : "ask";
  } catch {
    return "ask";
  }
}

export function writeApprovalMode(host: ObserverHost, mode: ApprovalMode): void {
  try {
    localStorage.setItem(scopedStorageKey(STORAGE_KEY, userScopeId(host)), mode);
  } catch { /* 存储不可用时仅在当前页生效。 */ }
}

export function shouldAutoRunDesktopPlan(
  mode: ApprovalMode,
  steps: readonly { readonly risk: "read" | "write" | "destructive" }[],
): boolean {
  if (!steps.length || mode === "ask") return false;
  if (mode === "full") return true;
  return steps.every(step => step.risk !== "destructive");
}

export function shouldAutoApproveTool(mode: ApprovalMode, request: ApprovalInput): boolean {
  if (mode === "ask") return false;
  if (mode === "smart") return request.kind === "workspace_write" && !request.overwrite;
  return request.kind === "workspace_write" || request.kind === "workspace_shell";
}

function shieldIcon(mode: ApprovalMode) {
  if (mode === "full") {
    return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
      h("path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" }),
      h("path", { d: "M12 8v4m0 4h.01" }),
    ]);
  }
  return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" }),
    mode === "smart" && h("path", { d: "m9 12 2 2 4-4" }),
  ]);
}

function checkIcon() {
  return h("svg", { class: "pc-approval-check", width: 15, height: 15, viewBox: "0 0 16 16", fill: "none",
    stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round",
    "aria-hidden": "true" }, h("path", { d: "m3 8 3 3 7-7" }));
}

export const PersonalApprovalMenu = defineComponent({
  props: {
    mode: { type: String as PropType<ApprovalMode>, required: true },
    disabled: Boolean,
  },
  emits: ["change"],
  setup(props, { emit }) {
    const trigger = ref<HTMLButtonElement>();
    const menu = ref<HTMLElement>();
    const open = ref(false);

    function close() {
      open.value = false;
      trigger.value?.focus();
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

    function keydown(event: KeyboardEvent) {
      if (!open.value) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab") {
        close();
      }
    }

    function openMenu() {
      open.value = true;
      void nextTick(() => {
        const checked = menu.value?.querySelector<HTMLButtonElement>("button[aria-checked='true']");
        checked?.focus();
      });
    }

    return () => {
      const current = APPROVAL_OPTIONS.find(o => o.id === props.mode) ?? APPROVAL_OPTIONS[0]!;
      return h("div", { class: "pc-approval", onKeydown: keydown }, [
        h("button", {
          ref: trigger,
          type: "button",
          class: ["pc-approval-trigger", current.danger && "is-danger"],
          disabled: props.disabled,
          "aria-label": "操作审批方式",
          "aria-description": current.title,
          "aria-haspopup": "menu",
          "aria-expanded": open.value,
          title: `${current.title}：${current.description}`,
          onClick: () => (open.value ? close() : openMenu()),
        }, [
          shieldIcon(current.id),
          h("span", current.shortLabel),
        ]),
        open.value && h("div", {
          ref: menu,
          class: "pc-approval-menu",
          role: "menu",
          "aria-label": "应如何批准操作",
        }, [
          h("div", { class: "pc-approval-head" }, [
            h("span", "应如何批准操作？"),
          ]),
          ...APPROVAL_OPTIONS.map(opt => h("button", {
            key: opt.id,
            type: "button",
            role: "menuitemradio",
            class: ["pc-approval-opt", opt.danger && "is-danger"],
            "aria-checked": props.mode === opt.id,
            onClick() {
              close();
              if (opt.id !== props.mode) emit("change", opt.id);
            },
          }, [
            h("span", { class: "pc-approval-opt-text" }, [
              h("strong", opt.title),
              h("small", opt.description),
            ]),
            props.mode === opt.id && checkIcon(),
          ])),
          h("div", { class: "pc-approval-foot" }, "受保护目录、只读限制与危险命令拦截仍由服务端强制生效"),
        ]),
      ]);
    };
  },
});
