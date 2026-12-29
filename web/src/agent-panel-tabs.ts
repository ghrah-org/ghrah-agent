/** Agent 管理的固定页签顺序。 */
export const AGENT_PANEL_TABS = [
  { id: "overview", label: "概览" },
  { id: "branches", label: "分支" },
  { id: "abilities", label: "能力" },
  { id: "permissions", label: "权限" },
  { id: "settings", label: "设置" },
] as const;

export type AgentPanelTab = (typeof AGENT_PANEL_TABS)[number]["id"];

export function agentPanelTabId(panelId: string, tab: AgentPanelTab): string {
  return `${panelId}-agent-tab-${tab}`;
}

export function agentPanelPaneId(panelId: string, tab: AgentPanelTab): string {
  return `${panelId}-agent-panel-${tab}`;
}

/**
 * 将页签键盘操作映射到目标页签；左右键循环，Home/End 到两端。
 * 未处理的键返回 null，让浏览器保留自身的滚动等行为。
 */
export function agentPanelTabForKey(current: AgentPanelTab, key: string): AgentPanelTab | null {
  const index = AGENT_PANEL_TABS.findIndex((tab) => tab.id === current);
  const last = AGENT_PANEL_TABS.length - 1;
  if (key === "ArrowRight") return AGENT_PANEL_TABS[(index + 1) % AGENT_PANEL_TABS.length]!.id;
  if (key === "ArrowLeft") return AGENT_PANEL_TABS[(index - 1 + AGENT_PANEL_TABS.length) % AGENT_PANEL_TABS.length]!.id;
  if (key === "Home") return AGENT_PANEL_TABS[0]!.id;
  if (key === "End") return AGENT_PANEL_TABS[last]!.id;
  return null;
}
