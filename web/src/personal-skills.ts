// SPDX-License-Identifier: Apache-2.0
/** 默认助手的技能面板。服务返回当前可操作的组，浏览器不选择版本或拼装成员授权。 */
import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, onUnmounted, ref, shallowRef, type PropType } from "vue";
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

function skillsIcon() {
  return h("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 3, y: 3, width: 7, height: 7, rx: 1.6 }),
    h("rect", { x: 14, y: 3, width: 7, height: 7, rx: 1.6 }),
    h("rect", { x: 3, y: 14, width: 7, height: 7, rx: 1.6 }),
    h("path", { d: "M17.5 14v7M14 17.5h7" }),
  ]);
}

export const PersonalSkills = defineComponent({
  props: { host: { type: Object as PropType<ObserverHost>, required: true }, disabled: Boolean },
  setup(props) {
    const api = managementApi(props.host);
    const dialog = ref<HTMLDialogElement>();
    const page = shallowRef<ReturnType<typeof skillPage>>();
    const query = ref("");
    const pending = ref("");
    const notice = ref("");
    const failure = ref("");
    let operation: AbortController | undefined;
    onUnmounted(() => operation?.abort());

    async function refresh(item?: Skill, enabled = false) {
      if (pending.value || props.disabled) return;
      operation = new AbortController();
      const { signal } = operation;
      pending.value = item?.key ?? "list";
      failure.value = notice.value = "";
      try {
        if (item && page.value) {
          const result = await api.call("personal-chat-skill-set", {
            key: item.key, expected_revision: page.value.revision, enabled,
          }, signal);
          if (!object(result) || result.key !== item.key || result.enabled !== enabled) throw new TypeError();
        }
        const latest = skillPage(await api.call("personal-chat-skills", {}, signal));
        if (signal.aborted) return;
        // 初次打开优先展示正在使用的技能。切换时保留原顺序和焦点位置。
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
        page.value = undefined;
        failure.value = object(error) && error.code === "REVISION_CONFLICT"
          ? "技能已在别处更新，请刷新后重新选择。"
          : item ? "暂时无法确认更改，请刷新查看最新设置。" : "暂时无法读取技能，请稍后重试。";
      } finally {
        if (!signal.aborted) pending.value = "";
      }
    }

    function toggle(item: Skill, enabled: boolean, label: string) {
      return h("button", {
        type: "button", class: enabled ? "pc-skill-enable" : "pc-skill-disable",
        "aria-label": label + " " + item.title, disabled: !!pending.value || props.disabled,
        onClick: () => void refresh(item, enabled),
      }, label);
    }

    return () => {
      const term = query.value.trim().toLocaleLowerCase();
      const items = page.value?.items.filter(row =>
        [row.title, ...row.descriptions].some(text => text.toLocaleLowerCase().includes(term)));
      return h("div", { class: "pc-skills" }, [
        h("button", { type: "button", class: "pc-nav-item", "aria-haspopup": "dialog", disabled: props.disabled, onClick() {
          query.value = "";
          page.value = undefined;
          dialog.value?.showModal();
          void refresh();
        } }, [skillsIcon(), h("span", "技能")]),
        h("dialog", { ref: dialog, "aria-label": "助手技能", onClose() {
          operation?.abort();
          pending.value = "";
        } }, [
          h("div", { class: "pc-skill-heading" }, [
            h("strong", "助手技能"),
            h("button", { type: "button", "aria-label": "关闭技能", onClick: () => dialog.value?.close() }, "×"),
          ]),
          h("p", "适用于所有私聊。小九会按需查找和使用已启用的技能。启用技能不会开放命令执行或文件权限。"),
          h("input", { type: "search", "aria-label": "搜索技能", placeholder: "搜索技能名称或用途",
            value: query.value, onInput: (e: Event) => { query.value = (e.target as HTMLInputElement).value; } }),
          h("div", { role: "status", class: "pc-skill-status" }, pending.value
            ? pending.value === "list" ? "正在读取技能…" : "正在保存…"
            : notice.value || (items?.length ? "" : page.value?.items.length ? "没有匹配的技能" : page.value ? "暂无可用技能" : "")),
          failure.value && h("div", { role: "alert" }, [failure.value,
            h("button", { type: "button", onClick: () => void refresh() }, "刷新")]),
          h("ul", items?.map(item => h("li", { key: item.key }, [
            h("div", [
              h("div", { class: "pc-skill-heading" }, [
                h("b", item.title + (item.total > 1 ? " · " + item.total + " 项" : "")),
                h("small", { class: item.ready && item.enabled ? "pc-skill-on" : "" }, skillStatus(item)),
              ]),
              ...item.descriptions.map(description => h("p", description)),
            ]),
            h("div", { class: "pc-skill-actions" }, [
              item.enabled > 0 && toggle(item, false, item.total > 1 ? "全部停用" : "停用"),
              item.can_enable && (!item.ready || item.enabled < item.total)
                && toggle(item, true, item.total > 1 ? "全部启用" : item.enabled ? "恢复使用" : "启用"),
              !item.can_enable && (!item.ready || item.enabled < item.total)
                && h("small", "请检查技能是否可用或联系管理员。"),
            ]),
          ]))),
        ]),
      ]);
    };
  },
});
