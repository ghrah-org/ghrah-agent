// SPDX-License-Identifier: Apache-2.0
/** 默认助手的技能目录页（对标 Codex 右侧全页双列卡片布局）。 */
import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, onMounted, onUnmounted, ref, shallowRef, watch, type PropType } from "vue";
import { managementApi } from "./api.ts";
import { object } from "./room/attachment-data.ts";

interface Skill {
  key: string;
  title: string;
  descriptions: string[];
  total: number;
  enabled: number;
  ready: boolean;
  can_enable: boolean;
}

export function skillPage(data: unknown): { revision: string; items: Skill[] } {
  const keys = new Set<string>();
  if (!object(data) || typeof data.revision !== "string" || !data.revision || !Array.isArray(data.items))
    throw new TypeError("无法确认技能设置");
  for (const row of data.items) {
    if (!object(row) || typeof row.key !== "string" || !row.key || keys.has(row.key)
      || typeof row.title !== "string" || !Array.isArray(row.descriptions)
      || !row.descriptions.every((d: unknown) => typeof d === "string")
      || typeof row.enabled !== "number" || !Number.isSafeInteger(row.enabled)
      || typeof row.total !== "number" || !Number.isSafeInteger(row.total) || row.total < 1
      || row.enabled < 0 || row.enabled > row.total
      || typeof row.ready !== "boolean" || typeof row.can_enable !== "boolean")
      throw new TypeError("技能信息不完整");
    keys.add(row.key);
  }
  return { revision: data.revision, items: data.items };
}

export function skillStatus(item: Skill): string {
  if (item.enabled && !item.ready) return "暂不可用";
  if (item.enabled === item.total) return "已启用";
  if (item.enabled) return "已启用 " + item.enabled + " / " + item.total + " 项";
  return item.can_enable ? "未启用" : "暂不可用";
}

export function skillsNavIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 3, y: 3, width: 7, height: 7, rx: 1.6 }),
    h("rect", { x: 14, y: 3, width: 7, height: 7, rx: 1.6 }),
    h("rect", { x: 3, y: 14, width: 7, height: 7, rx: 1.6 }),
    h("path", { d: "M17.5 14v7M14 17.5h7" }),
  ]);
}

function searchIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("circle", { cx: 11, cy: 11, r: 7 }),
    h("path", { d: "m20 20-3.5-3.5" }),
  ]);
}

function refreshIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }),
    h("path", { d: "M21 3v6h-6" }),
  ]);
}

function plusIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.9, "stroke-linecap": "round", "aria-hidden": "true" }, [
    h("path", { d: "M12 5v14M5 12h14" }),
  ]);
}

function dotsIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }, [
    h("circle", { cx: 6, cy: 12, r: 1.5 }),
    h("circle", { cx: 12, cy: 12, r: 1.5 }),
    h("circle", { cx: 18, cy: 12, r: 1.5 }),
  ]);
}

function skillTileIcon(item: Skill) {
  let hash = 0;
  for (let i = 0; i < item.key.length; i++) hash = ((hash << 5) - hash + item.key.charCodeAt(i)) | 0;
  const tone = Math.abs(hash) % 6;
  const glyph = Math.abs(hash >> 3) % 4;
  const paths = glyph === 0
    ? [h("path", { d: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" }), h("path", { d: "M14 3v5h5M9 13h6M9 17h4" })]
    : glyph === 1
      ? [h("path", { d: "m12 3 2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5z" })]
      : glyph === 2
        ? [h("rect", { x: 4, y: 5, width: 16, height: 14, rx: 2.5 }), h("path", { d: "m8 10 3 2.5L8 15M13 15h3" })]
        : [h("circle", { cx: 12, cy: 12, r: 8 }), h("path", { d: "M8.5 12h7M12 8.5v7" })];
  return h("span", { class: ["pc-skill-tile", `is-tone-${tone}`], "aria-hidden": "true" }, [
    h("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round" }, paths),
  ]);
}

type FilterTab = "all" | "enabled" | "available";

export const PersonalSkillsPage = defineComponent({
  props: { host: { type: Object as PropType<ObserverHost>, required: true }, disabled: Boolean },
  setup(props) {
    const api = managementApi(props.host);
    const page = shallowRef<ReturnType<typeof skillPage>>();
    const query = ref("");
    const filter = ref<FilterTab>("all");
    const pending = ref("");
    const notice = ref("");
    const failure = ref("");
    const menuKey = ref<string | null>(null);
    let operation: AbortController | undefined;

    function closeMenu() { menuKey.value = null; }
    watch(menuKey, (key, _, cleanup) => {
      if (!key) return;
      const onDown = (e: Event) => {
        const target = e.target;
        if (target instanceof Element && !target.closest(".pc-skill-menu-wrap")) closeMenu();
      };
      document.addEventListener("pointerdown", onDown, true);
      cleanup(() => document.removeEventListener("pointerdown", onDown, true));
    });

    onUnmounted(() => operation?.abort());

    async function refresh(item?: Skill, enabled = false) {
      if (pending.value || props.disabled) return;
      operation?.abort();
      operation = new AbortController();
      const { signal } = operation;
      pending.value = item?.key ?? "list";
      failure.value = notice.value = "";
      closeMenu();
      try {
        if (item && page.value) {
          const result = await api.call("personal-chat-skill-set", {
            key: item.key, expected_revision: page.value.revision, enabled,
          }, signal);
          if (!object(result) || result.key !== item.key || result.enabled !== enabled) throw new TypeError();
        }
        const latest = skillPage(await api.call("personal-chat-skills", {}, signal));
        if (signal.aborted) return;
        const order = new Map(page.value?.items.map((row, index) => [row.key, index]));
        latest.items.sort((a, b) => order.size
          ? (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity)
          : Number(b.enabled > 0) - Number(a.enabled > 0));
        page.value = latest;
        if (item) {
          const row = latest.items.find(r => r.key === item.key);
          if (!row || (enabled ? !row.ready || row.enabled !== row.total : row.enabled !== 0))
            notice.value = "技能状态已更新，请核对当前设置。";
          else notice.value = item.title + (enabled ? "已启用，下次发消息时可用。" : "已停用。");
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!item) page.value = undefined;
        failure.value = object(error) && error.code === "REVISION_CONFLICT"
          ? "技能已在别处更新，请刷新后重新选择。"
          : item ? "暂时无法确认更改，请刷新查看最新设置。" : "暂时无法读取技能，请稍后重试。";
      } finally {
        if (!signal.aborted) pending.value = "";
      }
    }

    onMounted(() => { void refresh(); });

    function renderCard(item: Skill) {
      const desc = item.descriptions.join(" · ") || "按需为对话提供扩展能力";
      const isEnabled = item.enabled > 0;
      const isBusy = pending.value === item.key || props.disabled;
      const showPlus = !isEnabled && item.can_enable;
      const showMenu = isEnabled;
      return h("article", { key: item.key, class: ["pc-skill-card", isEnabled && "is-enabled"] }, [
        skillTileIcon(item),
        h("div", { class: "pc-skill-card-body" }, [
          h("div", { class: "pc-skill-card-head" }, [
            h("strong", item.title),
            item.total > 1 && h("span", { class: "pc-skill-count" }, `${item.total} 项`),
            isEnabled && (!item.ready || item.enabled < item.total)
              && h("span", { class: "pc-skill-badge" }, skillStatus(item)),
          ]),
          h("p", { title: desc }, desc),
          !item.can_enable && !isEnabled && h("small", "需管理员开放"),
        ]),
        h("div", { class: "pc-skill-menu-wrap" }, [
          showPlus && h("button", {
            type: "button", class: "pc-skill-icon-action",
            "aria-label": "启用 " + item.title, title: "启用 " + item.title,
            disabled: !!pending.value || props.disabled,
            onClick: () => void refresh(item, true),
          }, plusIcon()),
          showMenu && h("button", {
            type: "button", class: "pc-skill-icon-action",
            "aria-label": "管理 " + item.title, title: "管理 " + item.title,
            "aria-haspopup": "menu", "aria-expanded": menuKey.value === item.key,
            disabled: isBusy,
            onClick: () => { menuKey.value = menuKey.value === item.key ? null : item.key; },
          }, dotsIcon()),
          menuKey.value === item.key && h("div", { class: "pc-skill-popover", role: "menu" }, [
            item.can_enable && (!item.ready || item.enabled < item.total) && h("button", {
              type: "button", role: "menuitem",
              onClick: () => void refresh(item, true),
            }, item.total > 1 ? "全部启用" : "恢复启用"),
            h("button", {
              type: "button", role: "menuitem", class: "is-danger",
              onClick: () => void refresh(item, false),
            }, item.total > 1 ? "全部停用" : "停用技能"),
          ]),
        ]),
      ]);
    }

    return () => {
      const term = query.value.trim().toLocaleLowerCase();
      const all = page.value?.items ?? [];
      const searched = all.filter(row =>
        !term || [row.title, ...row.descriptions].some(text => text.toLocaleLowerCase().includes(term)));
      const enabledItems = searched.filter(r => r.enabled > 0);
      const availableItems = searched.filter(r => r.enabled === 0);
      const filtered = filter.value === "enabled" ? enabledItems
        : filter.value === "available" ? availableItems : searched;
      const splitSections = filter.value === "all" && enabledItems.length > 0 && availableItems.length > 0;
      const totalEnabled = all.filter(r => r.enabled > 0).length;

      return h("section", { class: "pc-skills-page", "aria-label": "技能" }, [
        h("div", { class: "pc-skills-inner" }, [
          h("div", { class: "pc-skills-topbar" }, [
            h("h1", "技能"),
            h("div", { class: "pc-skills-controls" }, [
              h("label", { class: "pc-skills-search" }, [
                searchIcon(),
                h("input", {
                  type: "search", "aria-label": "搜索技能", placeholder: "搜索技能",
                  value: query.value,
                  onInput: (e: Event) => { query.value = (e.target as HTMLInputElement).value; },
                }),
              ]),
              h("button", {
                type: "button", class: "pc-skills-refresh", title: "刷新技能列表", "aria-label": "刷新技能列表",
                disabled: !!pending.value || props.disabled,
                onClick: () => void refresh(),
              }, refreshIcon()),
            ]),
          ]),
          h("div", { class: "pc-skills-tabs-bar" }, [
            h("div", { class: "pc-skills-tabs", role: "tablist", "aria-label": "筛选技能" }, [
              (["all", "enabled", "available"] as const).map(tab => h("button", {
                key: tab, type: "button", role: "tab",
                class: ["pc-skills-tab", filter.value === tab && "is-active"],
                "aria-selected": filter.value === tab,
                onClick: () => { filter.value = tab; },
              }, tab === "all" ? "全部" : tab === "enabled" ? "已启用" : "未启用")),
            ]),
            page.value && h("small", { class: "pc-skills-summary" }, `已启用 ${totalEnabled} / ${all.length} · 启用技能不会开放命令执行或文件权限`),
          ]),
          (notice.value || pending.value === "list") && h("div", { role: "status", class: "pc-skill-status" },
            pending.value === "list" ? "正在读取技能…" : notice.value),
          failure.value && h("div", { role: "alert", class: "pc-skill-error" }, [
            h("span", failure.value),
            h("button", { type: "button", onClick: () => void refresh() }, "重试"),
          ]),
          !failure.value && page.value && !filtered.length && h("div", { class: "pc-skills-empty" },
            all.length ? "没有匹配的技能" : "暂无可用技能"),
          splitSections ? [
            h("div", { class: "pc-skills-group" }, [
              h("h2", ["已启用", h("span", { "aria-hidden": "true" }, "›")]),
              h("div", { class: "pc-skills-grid" }, enabledItems.map(renderCard)),
            ]),
            h("div", { class: "pc-skills-group" }, [
              h("h2", ["可用技能", h("span", { "aria-hidden": "true" }, "›")]),
              h("div", { class: "pc-skills-grid" }, availableItems.map(renderCard)),
            ]),
          ] : filtered.length > 0 && h("div", { class: "pc-skills-group" }, [
            h("h2", [filter.value === "enabled" ? "已启用" : filter.value === "available" ? "未启用" : "全部技能",
              h("span", { "aria-hidden": "true" }, "›")]),
            h("div", { class: "pc-skills-grid" }, filtered.map(renderCard)),
          ]),
        ]),
      ]);
    };
  },
});

export const PersonalSkills = PersonalSkillsPage;
