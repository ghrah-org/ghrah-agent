import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_PANEL_TABS, agentPanelPaneId, agentPanelTabForKey, agentPanelTabId,
} from "../../src/agent-panel-tabs.ts";

test("Agent 详情页签固定为五个且顺序稳定", () => {
  assert.deepEqual(AGENT_PANEL_TABS.map((tab) => tab.label), ["概览", "分支", "能力", "权限", "设置"]);
  assert.deepEqual(AGENT_PANEL_TABS.map((tab) => tab.id), ["overview", "branches", "abilities", "permissions", "settings"]);
});

test("页签左右键循环，Home 与 End 跳到两端", () => {
  assert.equal(agentPanelTabForKey("overview", "ArrowLeft"), "settings");
  assert.equal(agentPanelTabForKey("settings", "ArrowRight"), "overview");
  assert.equal(agentPanelTabForKey("branches", "ArrowRight"), "abilities");
  assert.equal(agentPanelTabForKey("permissions", "Home"), "overview");
  assert.equal(agentPanelTabForKey("overview", "End"), "settings");
  assert.equal(agentPanelTabForKey("branches", "Enter"), null);
});

test("页签与面板的关联 ID 由同一前缀导出", () => {
  assert.equal(agentPanelTabId("panel", "abilities"), "panel-agent-tab-abilities");
  assert.equal(agentPanelPaneId("panel", "abilities"), "panel-agent-panel-abilities");
});
