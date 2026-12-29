import type { ObserverHost } from "@ghrah/observer-web/host";
import type { PropType, VNode } from "vue";
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, shallowRef, useId } from "vue";
import { AgentAbilities } from "./agent-abilities.ts";
import { AgentBranches } from "./agent-branches.ts";
import type { AgentBranchSections } from "./agent-branches.ts";
import { AgentCreation } from "./agent-creation.ts";
import type { AgentDetail } from "./agent-detail.ts";
import { agentCard, agentFilters, agentPhaseLabel } from "./agent-directory.ts";
import type { AgentAbility } from "./agent-manager-client.ts";
import { AgentOverview } from "./agent-overview.ts";
import {
  AGENT_PANEL_TABS, agentPanelPaneId, agentPanelTabForKey, agentPanelTabId,
} from "./agent-panel-tabs.ts";
import type { AgentPanelTab } from "./agent-panel-tabs.ts";
import { AgentUsage } from "./agent-usage.ts";
import { AgentWorkspace } from "./agent-workspace.ts";
import { createdAgent } from "./api.ts";
import type { AgentFilters, ManagementApi, ProjectAgent } from "./api.ts";
import { more, notice, useCommands, usePage } from "./controls.ts";
import { isTurnControlTarget } from "./room/turn-data.ts";
import { templatesApi } from "./template-client.ts";

const STATUS_INTERVAL = 2000;

export const AgentPanel = defineComponent({
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    api: { type: Object as PropType<ManagementApi>, required: true },
    projectId: { type: String, required: true },
    projectName: String,
    archived: { type: Boolean, required: true },
    deleteEnabled: Boolean,
    usageEnabled: Boolean,
    branchReadEnabled: Boolean,
    actionChainEnabled: Boolean,
    contextWriteEnabled: Boolean,
    branchForkEnabled: Boolean,
    roomDefaultBranchWrite: Boolean,
    branchUpdateEnabled: Boolean,
    branchConfigurationEnabled: Boolean,
    branchCompactionEnabled: Boolean,
    branchCompactionEditable: Boolean,
    turnControlEnabled: Boolean,
    executionWriteEnabled: Boolean,
    abilityAccess: { type: String as PropType<"read" | "write"> },
    workspaceAccess: { type: String as PropType<"read" | "write"> },
  },
  setup(props) {
    const panelId = useId();
    const detailId = `${panelId}-agent-detail`;
    const searchId = `${panelId}-agent-search`;
    const cardId = (agentId: string) => `${panelId}-agent-card-${agentId}`;
    const tabElementId = (tab: AgentPanelTab) => agentPanelTabId(panelId, tab);
    const paneElementId = (tab: AgentPanelTab) => agentPanelPaneId(panelId, tab);
    const activeTab = ref<AgentPanelTab>("overview");
    const filters = shallowRef<AgentFilters>({ query: "", phase: null, archive_state: "all" });
    const list = usePage((cursor, signal) => props.api.agents(props.projectId, cursor, signal, filters.value));
    const detail = shallowRef<AgentDetail | null>(null);
    const live = shallowRef<AgentDetail | null>(null);
    const selected = ref<string | null>(null);
    const workspace = shallowRef<{ agentId: string; hasFiles: boolean; focusFiles: () => void } | null>(null);
    const members = shallowRef<{ agentId: string; items: AgentAbility[] | null } | null>(null);
    const error = ref("");
    const creating = ref(false);
    const names = shallowRef<string[] | null>(null);
    const detailVersion = ref(0);
    let reading: AbortController | undefined;
    let catalog: AbortController | undefined;
    let timer: number | undefined;

    function updateFilters(next: AgentFilters) {
      const previous = filters.value;
      if (next.query === previous.query && next.phase === previous.phase &&
          next.archive_state === previous.archive_state) return;
      filters.value = next;
      list.data.value = { items: [], next: null, revision: null };
      void list.read();
    }

    function readEndpoints() {
      catalog?.abort();
      names.value = null;
      const request = new AbortController();
      catalog = request;
      void templatesApi(props.host).endpoints(request.signal).then((options) => {
        if (!request.signal.aborted) names.value = options;
      }, () => {
        if (!request.signal.aborted) names.value = null;
      });
    }

    async function readDetail(statusOnly = false) {
      if (statusOnly && reading) return;
      reading?.abort();
      if (!selected.value) return;
      const load = new AbortController();
      reading = load;
      try {
        const value = await props.api.call("project-agent-get", {
          project_id: props.projectId, agent_id: selected.value,
        }, load.signal);
        if (load.signal.aborted) return;
        const next = value as AgentDetail;
        if (next.agent_id !== selected.value || next.project_id !== props.projectId) {
          throw new TypeError("详情与选中身份不符");
        }
        const previous = live.value;
        live.value = next;
        if (next.deletion_state === "deleted") {
          closeDetail();
          void list.read();
          return;
        }
        if (!statusOnly || !detail.value) detail.value = next;
        const page = list.data.value;
        const row = page.items.find((item) => item.agent_id === next.agent_id);
        const changedSummary = previous && (previous.name !== next.name ||
          previous.description !== next.description || previous.archived !== next.archived);
        const changedFilterMatch = previous && filters.value.phase &&
          previous.runtime.phase !== next.runtime.phase;
        if (statusOnly && (changedSummary || changedFilterMatch)) {
          void list.read();
        } else if (statusOnly && row && row.runtime?.phase !== next.runtime.phase) {
          list.data.value = {
            ...page,
            items: page.items.map((item) => item === row
              ? { ...item, runtime: { ...item.runtime, phase: next.runtime.phase } }
              : item),
          };
        }
        error.value = "";
      } catch {
        if (!load.signal.aborted) error.value = "无法读取 Agent 详情。";
      } finally {
        if (reading === load) reading = undefined;
      }
    }

    const command = useCommands(props.api, async () => {
      await Promise.all([list.read(), readDetail()]);
      return !list.error.value && !error.value;
    });

    function refreshVisible() {
      if (!document.hidden && !command.busy.value) void readDetail(true);
    }

    onMounted(() => {
      void list.read();
      timer = window.setInterval(refreshVisible, STATUS_INTERVAL);
      document.addEventListener("visibilitychange", refreshVisible);
    });
    onUnmounted(() => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      reading?.abort();
      catalog?.abort();
    });

    function select(agent_id: string, load = true) {
      selected.value = agent_id;
      detail.value = null;
      live.value = null;
      error.value = "";
      creating.value = false;
      activeTab.value = "overview";
      if (load) void readDetail();
      readEndpoints();
      void nextTick(() => {
        if (selected.value === agent_id) document.getElementById(detailId)?.focus();
      });
    }

    function closeDetail() {
      const previous = selected.value;
      selected.value = null;
      reading?.abort();
      catalog?.abort();
      detail.value = null;
      live.value = null;
      error.value = "";
      activeTab.value = "overview";
      void nextTick(() => {
        if (selected.value !== null || !previous) return;
        (document.getElementById(cardId(previous)) ?? document.getElementById(searchId))?.focus();
      });
    }

    function chooseAgent(agentId: string) {
      if (selected.value === agentId) {
        document.getElementById(detailId)?.focus();
        return;
      }
      select(agentId);
    }

    async function changeLifecycle(action: "start" | "stop", item: ProjectAgent) {
      await command.run(`project-agent-${action}`, {
        project_id: item.project_id, agent_id: item.agent_id,
      });
      if (command.error.value) await readDetail();
    }

    function refreshDetail() {
      detailVersion.value += 1;
      void readDetail();
    }

    function switchTab(next: AgentPanelTab, focus = false) {
      const changed = activeTab.value !== next;
      activeTab.value = next;
      void nextTick(() => {
        if (selected.value === null) return;
        if (focus) document.getElementById(tabElementId(next))?.focus();
        if (!changed) return;
        const pane = document.getElementById(paneElementId(next));
        if (pane && !pane.hidden) pane.scrollIntoView({ block: "nearest" });
      });
    }

    function tabKeydown(tab: AgentPanelTab, event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const next = agentPanelTabForKey(tab, event.key);
      if (next === null) return;
      event.preventDefault();
      switchTab(next, true);
    }

    function openWorkspace() {
      switchTab("permissions");
      void nextTick(() => {
        const target = workspace.value;
        if (target && target.agentId === selected.value && target.hasFiles) {
          target.focusFiles();
          return;
        }
        document.getElementById(tabElementId("permissions"))?.focus();
      });
    }

    function unavailable(tab: AgentPanelTab, title: string, message: string) {
      return h("section", {
        key: "unavailable:" + tab, class: "project-agent-block project-agent-unavailable",
        "aria-label": title,
      }, [h("h4", title), h("p", { class: "ac-muted" }, message)]);
    }

    function heroView(item: AgentDetail, current: AgentDetail, editable: boolean) {
      const state = current.runtime;
      const busy = command.busy.value;
      return h("header", { class: "project-agent-hero" }, [
        h("button", { class: "project-agent-back", type: "button", onClick: closeDetail }, "← 返回 Agent 目录"),
        h("div", { class: "project-agent-hero-main" }, [
          h("span", { class: "project-agent-hero-tile", "aria-hidden": "true" },
            Array.from(current.name).slice(0, 2).join("").toUpperCase()),
          h("div", { class: "project-agent-hero-copy" }, [
            h("div", { class: "project-agent-hero-title" }, [
              h("h4", current.name),
              h("span", { role: "status", class: "project-status-chip" }, agentPhaseLabel(state.phase)),
              current.archived && h("span", { class: "project-status-chip" }, "已归档"),
            ]),
            current.description && h("p", { class: "project-agent-hero-description" }, current.description),
          ]),
        ]),
        h("div", { class: "project-agent-hero-actions" }, [
          h("button", { type: "button", disabled: busy, onClick: refreshDetail }, "刷新详情"),
          editable && (state.phase === "disabled" || state.phase === "failed") && h("button", {
            type: "button", disabled: busy || !!error.value,
            onClick: () => void changeLifecycle("start", item),
          }, "启动 Agent"),
          (state.desired_state === "running" || state.phase === "ready" || state.instance_id) && h("button", {
            type: "button", disabled: busy || !!error.value,
            onClick: () => void changeLifecycle("stop", item),
          }, "停止 Agent"),
        ]),
      ]);
    }

    function tabsView() {
      return h("div", {
        class: "project-agent-tabs", role: "tablist", "aria-label": "Agent 详情页签",
      }, AGENT_PANEL_TABS.map((tab) => h("button", {
        key: tab.id, id: tabElementId(tab.id), type: "button", role: "tab",
        "aria-selected": activeTab.value === tab.id,
        "aria-controls": paneElementId(tab.id),
        tabindex: activeTab.value === tab.id ? 0 : -1,
        onClick: () => switchTab(tab.id),
        onKeydown: (event: KeyboardEvent) => tabKeydown(tab.id, event),
      }, tab.label)));
    }

    function detailView(item: AgentDetail, current: AgentDetail) {
      const scope = { project_id: item.project_id, agent_id: item.agent_id };
      const editable = !props.archived && !current.archived && !current.deletion_state;
      const state = current.runtime;
      const busy = command.busy.value;
      const turns = [...(state.active_turns ?? []), ...(state.suspended_turns ?? [])].filter(isTurnControlTarget);
      const branchSettingsVisible = !!props.branchReadEnabled && props.branchConfigurationEnabled;
      const overview = h(AgentOverview, {
        key: "overview:" + item.agent_id, item, current, projectId: item.project_id, api: props.api,
        projectName: props.projectName, editable, busy, modelNames: names.value, run: command.run,
        executionWriteEnabled: props.executionWriteEnabled, turnControlEnabled: props.turnControlEnabled,
        actionChainEnabled: !!props.actionChainEnabled, branchSettingsVisible,
        controlBlocked: !!error.value, turns, refreshStatus: () => readDetail(true),
      });
      const branches = props.branchReadEnabled ? h(AgentBranches, {
        key: item.agent_id, host: props.host, api: props.api, projectId: item.project_id, agentId: item.agent_id,
        executingBranchId: state.executing_branch_id,
        executionKnown: !error.value && (state.busy === false || !!state.executing_branch_id),
        actionChainEnabled: props.actionChainEnabled,
        contextEditable: editable && props.contextWriteEnabled,
        forkEditable: editable && props.branchForkEnabled,
        roomDefaultBranchEditable: editable && props.roomDefaultBranchWrite,
        branchUpdateEnabled: editable && props.branchUpdateEnabled,
        branchConfigurationEnabled: props.branchConfigurationEnabled,
        branchConfigurationEditable: editable,
        branchCompactionEnabled: props.branchCompactionEnabled,
        branchCompactionEditable: editable && props.branchCompactionEditable,
        modelNames: names.value,
        refreshVersion: detailVersion.value,
        turns, controlEnabled: props.turnControlEnabled && !error.value,
        abortOnly: !editable, refreshAgent: () => readDetail(true),
      }, {
        default: ({ configuration, chain }: Partial<AgentBranchSections> = {}) => h("div", {
          class: "project-agent-tab-stack project-agent-branch-tab",
        }, [
          chain,
          configuration && h("section", {
            class: "project-agent-block project-agent-branch-settings", "aria-label": "分支配置",
          }, [h("details", { class: "project-agent-branch-config" }, [
            h("summary", [
              h("strong", "分支配置"),
              h("span", { class: "project-agent-branch-config-hint" }, "模型、提示词与工具策略"),
            ]),
            h("div", { class: "project-agent-branch-config-body" }, [configuration]),
          ])]),
        ]),
      }) : unavailable("branches", "分支", "当前身份无权读取分支与 ActionChain。");
      const abilities = props.abilityAccess ? h(AgentAbilities, {
        key: item.agent_id, api: props.api, scope,
        editable: editable && props.abilityAccess === "write",
        onMembers: (items: AgentAbility[] | null) => { members.value = { agentId: item.agent_id, items }; },
        openWorkspace: props.workspaceAccess ? openWorkspace : undefined,
      }) : unavailable("abilities", "能力", "当前身份无权查看能力与权限。");
      const permissions = props.workspaceAccess ? h(AgentWorkspace, {
        key: item.agent_id, ref: workspace, api: props.api, projectId: item.project_id, agentId: item.agent_id,
        abilities: props.abilityAccess && members.value?.agentId === item.agent_id ? members.value.items : null,
        runtime: current.workspace, editable: editable && props.workspaceAccess === "write",
        refreshAgent: () => readDetail(true),
      }) : unavailable("permissions", "权限", "当前身份无权查看工作区与路径权限。");

      const archiveDisabled = busy || props.archived || !!current.deletion_state;
      const deleteDisabled = busy || state.busy === true || !props.deleteEnabled || props.archived;
      const archiveHint = props.archived ? "项目已归档，请先恢复项目后再管理 Agent。"
        : current.deletion_state ? "Agent 正在删除，不能再变更归档状态。"
        : current.archived ? "恢复后该 Agent 会重新出现在项目目录中，已保存的历史不会丢失。"
        : "归档后该 Agent 会从默认目录中移除，历史记录仍会保留。";
      const deleteHint = !props.deleteEnabled ? "当前身份无权永久删除 Agent。"
        : props.archived ? "项目已归档，请先恢复项目后再删除 Agent。"
        : current.deletion_state === "deleting" ? "Agent 正在删除，可以继续完成删除流程。"
        : "永久删除会停止 Agent 并移除其授权及 Room 成员关系；历史消息会保留。";
      const settings = h("section", {
        class: "project-danger-zone", "aria-label": "归档与删除 Agent",
      }, [
        h("h3", "归档与删除"),
        h("div", { class: "project-danger-row" }, [
          h("div", { class: "project-danger-copy" }, [
            h("strong", current.archived ? "恢复 Agent" : "归档 Agent"), h("p", archiveHint),
          ]),
          h("button", {
            type: "button", class: "project-danger-action", disabled: archiveDisabled,
            onClick: () => void command.run("project-agent-archive", {
              ...scope, expected_revision: current.revision, archived: !current.archived,
            }),
          }, current.archived ? "恢复 Agent" : "归档 Agent"),
        ]),
        h("div", { class: "project-danger-row" }, [
          h("div", { class: "project-danger-copy" }, [
            h("strong", "永久删除 Agent"), h("p", deleteHint),
          ]),
          h("button", {
            type: "button", class: "project-danger-action", disabled: deleteDisabled,
            onClick: () => {
              if (current.deletion_state !== "deleting" &&
                  !window.confirm(`永久删除「${item.name}」？会停止 Agent 并移除其授权及 Room 成员关系。历史消息会保留。`)) return;
              void command.run("project-agent-delete", {
                ...scope, expected_revision: current.revision, confirm: true,
              }, closeDetail);
            },
          }, current.deletion_state === "deleting" ? "继续删除 Agent" : "永久删除 Agent"),
        ]),
      ]);

      const panes: Record<AgentPanelTab, VNode | VNode[]> = {
        overview: props.usageEnabled ? [overview, h(AgentUsage, {
          key: "usage:" + item.agent_id, api: props.api, projectId: item.project_id, agentId: item.agent_id,
        })] : overview,
        branches,
        abilities,
        permissions,
        settings,
      };
      return [
        heroView(item, current, editable),
        notice(error.value),
        tabsView(),
        h("div", { class: "project-agent-tab-panels" }, AGENT_PANEL_TABS.map((tab) => h("div", {
          key: tab.id, id: paneElementId(tab.id), role: "tabpanel",
          "aria-labelledby": tabElementId(tab.id), class: "project-agent-tab-panel",
          hidden: activeTab.value !== tab.id,
        }, panes[tab.id]))),
      ];
    }

    return () => h("section", { class: "project-panel project-agent-panel", "aria-label": "Agent 管理" }, [
      h("header", { class: "project-agent-panel-head" }, [
        h("h3", "Agent 管理"),
        !props.archived && h("button", { type: "button", disabled: command.busy.value,
          "aria-expanded": creating.value, onClick: () => { creating.value = !creating.value; },
        }, creating.value ? "关闭创建表单" : "新建 Agent"),
      ]),
      notice(command.error.value),
      command.retryCreation.value && h("div", { class: "agent-builder-actions" }, [
        h("button", {
          type: "button", disabled: command.busy.value,
          onClick: () => command.retryCreation.value?.(),
        }, "按原请求重试"),
        h("button", {
          type: "button", disabled: command.busy.value, onClick: () => list.read(),
        }, "核对项目目录"),
      ]),
      creating.value && h(AgentCreation, {
        host: props.host, busy: command.busy.value,
        create: (input) => {
          const request = { ...input, project_id: props.projectId };
          return command.run("project-agent-create", request, (result) => {
            const item = createdAgent(result, request);
            if (item.project_id !== props.projectId) return;
            if (item.deletion_state) {
              creating.value = false;
              command.error.value = "原请求对应的 Agent 已进入删除流程。";
              return;
            }
            select(item.agent_id, false);
          }, true);
        },
        cancel: () => { creating.value = false; },
      }),
      h("div", { class: "project-agent-layout" }, [
        h("div", { class: "project-agent-directory" }, [
          agentFilters(searchId, filters.value, updateFilters),
          notice(list.error.value),
          list.error.value && h("button", { type: "button", onClick: () => list.read() }, "重新读取目录"),
          h("ul", { class: "project-agent-cards", "aria-label": "项目 Agent", "aria-busy": list.loading.value },
            list.data.value.items.map((item) => agentCard(
              item, cardId(item.agent_id), detailId, selected.value === item.agent_id,
              () => chooseAgent(item.agent_id),
            ))),
          !list.loading.value && !list.error.value && !list.data.value.items.length && h("p", {
            class: "project-agent-empty",
          }, list.data.value.next !== null ? "当前批次没有匹配结果，可继续加载。" : "暂无符合条件的 Agent"),
          more(list.data.value.next !== null, list.loading.value, () => list.read(true)),
        ]),
        selected.value ? h("section", {
          id: detailId, class: "project-agent-detail", "aria-label": "Agent 详情", tabindex: -1,
        }, [
          detail.value && live.value ? detailView(detail.value, live.value) : error.value
            ? [notice(error.value), h("button", { type: "button", onClick: () => readDetail() }, "重新读取详情")]
            : h("p", { role: "status", class: "project-agent-loading" }, "正在读取 Agent 详情…"),
        ]) : h("section", {
          class: "project-agent-detail project-agent-placeholder", "aria-label": "Agent 详情",
        }, [
          h("h4", "选择一个 Agent 开始管理"),
          h("p", { class: "ac-muted" }, "从左侧目录选择 Agent，查看概览、分支、能力、权限与设置。"),
        ]),
      ]),
    ]);
  },
});
