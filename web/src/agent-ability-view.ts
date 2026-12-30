import type { AgentAbility } from "./agent-manager-client.ts";

/** Skill 可以只授予按需读取。旧回执没有独立授权字段。 */
export function granted(item: AgentAbility): boolean {
  return !item.adminDenied && (item.allowed ?? item.bind);
}

/** 只有按需授权需要扩展字段，普通成员保持原提交格式。 */
export function memberInput(item: AgentAbility) {
  const { ref, visible, bind } = item;
  return { ref: { ...ref }, visible, bind,
    ...(item.kind === "skill" && !bind && granted(item) ? { allowed: true } : {}) };
}

export type AbilityFilter = "all" | "bound" | "unbound" | "attention";

export const abilityFilters: readonly { key: AbilityFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "bound", label: "已授权" },
  { key: "unbound", label: "未授权" },
  { key: "attention", label: "不可用" },
];

export interface AbilityCounts {
  total: number;
  bound: number;
  unbound: number;
  visible: number;
  attention: number;
}

/** 旧服务未返回授予资格时，保留原有的服务端裁决。 */
export function abilityProblem(item: AgentAbility): string | null {
  if (item.adminDenied) return "管理员已撤销此版本的授权，请由管理员重新授予。";
  return item.problem || (item.grantable === false ? "当前版本暂不可授予，请核对成员版本和安装状态。" : null);
}

/** 回读失败时暂停所有编辑，列表不完整时只暂停整表替换。 */
export function memberEditState(error: string, next: string | null) {
  if (error) return {
    edit: false, replace: false, hint: "成员列表未能更新，已暂停编辑。请点击「刷新能力」重新读取。",
  };
  if (next !== null) return {
    edit: true, replace: false, hint: "请先加载全部成员，再添加、移除或切换版本。",
  };
  return { edit: true, replace: true, hint: "" };
}

/** 统计实例成员池的授权、可见性与不可用成员数量。 */
export function abilityCounts(items: AgentAbility[]): AbilityCounts {
  const bound = items.filter(granted).length;
  return {
    total: items.length,
    bound,
    unbound: items.length - bound,
    visible: items.filter((item) => item.visible).length,
    attention: items.filter((item) => abilityProblem(item) !== null).length,
  };
}

/** 判断成员是否命中当前状态筛选与关键词。 */
export function abilityMatches(item: AgentAbility, filter: AbilityFilter, rawQuery: string): boolean {
  const matchesFilter = filter === "all"
    || (filter === "bound" && granted(item))
    || (filter === "unbound" && !granted(item))
    || (filter === "attention" && abilityProblem(item) !== null);
  if (!matchesFilter) return false;
  const query = rawQuery.trim().toLocaleLowerCase();
  if (!query) return true;
  return [
    item.ref.package, item.ref.member, item.ref.version, item.description, abilityProblem(item) ?? "",
    ...item.bindings,
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

/** 取成员名的末段作为列表中的短标题，完整名称仍单独展示。 */
export function abilityLeaf(member: string): string {
  const index = member.lastIndexOf(".");
  return index >= 0 && index < member.length - 1 ? member.slice(index + 1) : member;
}

/** 取能力包名末段的首字母作为轻量包标识。 */
export function abilityMonogram(packageName: string): string {
  const leaf = packageName.slice(packageName.lastIndexOf(".") + 1);
  return (leaf[0] ?? packageName[0] ?? "•").toLocaleUpperCase();
}

/** 返回界面统一使用的成员类型名称。 */
export function abilityKindLabel(kind: AgentAbility["kind"]): string {
  return kind === "skill" ? "技能" : kind === "mcp" ? "MCP" : "工具";
}
