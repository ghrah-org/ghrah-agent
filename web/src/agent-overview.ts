import type { PropType } from "vue";
import { defineComponent, h, useId } from "vue";
import type { AgentDetail } from "./agent-detail.ts";
import { agentPhaseLabel } from "./agent-directory.ts";
import { ModelOptionFields, readModelOptions } from "./agent-model-options.ts";
import type { ManagementApi } from "./api.ts";
import { fieldValue, notice, submit, useCommands } from "./controls.ts";
import { TurnControls, turnControlErrors } from "./room/turn-controls.ts";
import type { TurnControlTarget } from "./room/turn-data.ts";
import { turnStateLabels } from "./room/turn-data.ts";

const WAIT_REASONS: Readonly<Record<string, string>> = {
  agent_offline: "Agent 尚未运行",
  branch_head: "等待分支队首",
  slot_limit: "已达执行槽位上限",
  exclusive_running: "等待独占轮次结束",
  exclusive_wait: "独占轮次正在等待其他槽收尾",
  compaction: "正在独占压缩上下文",
};

const AgentDefaultConfiguration = defineComponent({
  props: {
    item: { type: Object as PropType<AgentDetail>, required: true },
    busy: { type: Boolean, required: true },
    editable: Boolean,
    modelNames: { type: Array as PropType<string[] | null>, default: null },
    run: { type: Function as PropType<ReturnType<typeof useCommands>["run"]>, required: true },
  },
  setup(props) {
    const listId = "agent-model-options-" + useId();
    return () => {
      const { item, busy, modelNames } = props;
      const scope = { project_id: item.project_id, agent_id: item.agent_id };
      const core = item.core;
      return core && h("form", {
        class: "project-agent-config-form",
        key: "core:" + core.config_revision, onSubmit: (event: Event) => submit(event, async (data) => {
          if (!props.editable) return;
          await props.run("project-agent-configure", {
            ...scope, expected_revision: core.config_revision,
            model_endpoint: fieldValue(data, "modelEndpoint") || null,
            model_options: readModelOptions(data),
            system_prompt: fieldValue(data, "prompt"),
          });
        }),
      }, [
        h("label", ["模型端点", h("input", {
          name: "modelEndpoint", defaultValue: core.model_endpoint ?? "", list: listId, readonly: !props.editable,
        })]),
        h("datalist", { id: listId }, (modelNames ?? []).map((name) => h("option", { value: name }))),
        core.model_endpoint && modelNames && !modelNames.includes(core.model_endpoint) &&
          h("p", "当前端点不在可选目录中。请核对端点名称与接口格式。"),
        h(ModelOptionFields, {
          endpointList: listId,
          options: core.model_options, profile: core.endpoint_profile, editable: props.editable,
          source: "新建空白分支时采用这些默认值。",
        }),
        h("label", ["系统提示词", h("textarea", {
          "aria-label": "系统提示词",
          name: "prompt", rows: 8, defaultValue: core.system_prompt, readonly: !props.editable,
        })]),
        props.editable && h("button", { type: "submit", disabled: busy }, "保存新分支默认配置"),
      ]);
    };
  },
});

/** 「概览」页签：展示真实运行状态、Agent 展示信息、默认模型与并发配置。 */
export const AgentOverview = defineComponent({
  props: {
    item: { type: Object as PropType<AgentDetail>, required: true },
    current: { type: Object as PropType<AgentDetail>, required: true },
    projectId: { type: String, required: true },
    api: { type: Object as PropType<ManagementApi>, required: true },
    projectName: String,
    editable: Boolean,
    busy: { type: Boolean, required: true },
    modelNames: { type: Array as PropType<string[] | null>, default: null },
    run: { type: Function as PropType<ReturnType<typeof useCommands>["run"]>, required: true },
    executionWriteEnabled: Boolean,
    turnControlEnabled: Boolean,
    actionChainEnabled: Boolean,
    branchSettingsVisible: Boolean,
    controlBlocked: Boolean,
    turns: { type: Array as PropType<TurnControlTarget[]>, default: () => [] },
    refreshStatus: { type: Function as PropType<() => Promise<void>>, required: true },
  },
  setup(props) {
    return () => {
      const { item, current, busy, editable } = props;
      const state = current.runtime;
      const scope = { project_id: current.project_id, agent_id: current.agent_id };
      const policy = current.core?.execution_policy;
      const formPolicy = item.core?.execution_policy;
      const configRevision = state.phase === "ready" ? state.details?.config_revision : undefined;
      return h("section", { class: "project-agent-block project-agent-overview", "aria-label": "Agent 概览" }, [
        h("div", { class: "project-agent-block-head" }, [
          h("h4", "Agent 概览"),
          h("code", { class: "project-agent-identity" }, current.agent_id),
        ]),
        h("p", { class: "ac-muted" }, [
          props.projectName && "项目 " + props.projectName + " · ",
          item.template_id && "模板 " + item.template_id + " · ",
          "模板修订 v" + item.template_revision,
        ]),
        h("div", { class: "project-agent-status" }, [
          h("span", { role: "status", class: "project-status-chip" }, agentPhaseLabel(state.phase)),
          h("span", { class: "project-status-chip" }, "期望状态 · " + (
            state.desired_state === "running" ? "保持运行" :
            state.desired_state === "stopped" ? "保持停止" : "暂不可用"
          )),
          state.phase === "ready" && h("span", { role: "status", class: "project-status-chip" },
            state.busy === true ? "处理中" : state.busy === false ? "空闲" : "忙碌状态暂不可用"),
          state.phase === "ready" && state.occupied_slots != null && state.turn_slots != null &&
            h("span", { class: "project-status-chip" }, "执行槽 " + state.occupied_slots + " / " + state.turn_slots),
          state.executing_branch_id &&
            h("span", { class: "project-status-chip" }, "执行分支 · " + state.executing_branch_id),
          current.archived && h("span", { class: "project-status-chip" }, "已归档"),
        ]),
        state.error && notice(state.error),
        state.recovery === "pause" && h("p", "本次重启已暂停恢复，等待手动启动。"),
        state.recovery === "drop" && h("p", "按项目设置跳过了本次重启恢复。"),
        current.core === null && h("p", "Core 配置暂不可用。"),
        current.core && configRevision !== undefined && configRevision !== current.core.config_revision &&
          h("p", "已保存的新配置用于之后创建的分支。"),
        editable && h("form", {
          class: "project-agent-config-form project-agent-display-form",
          key: "display:" + item.revision,
          onSubmit: (event: Event) => submit(event, (data) =>
            props.run("project-agent-update", {
              ...scope, expected_revision: item.revision, name: fieldValue(data, "displayName"),
              description: fieldValue(data, "description"),
            })),
        }, [
          h("label", ["展示名称", h("input", { name: "displayName", required: true, defaultValue: item.name })]),
          h("label", ["说明", h("input", { name: "description", defaultValue: item.description })]),
          h("button", { type: "submit", disabled: busy }, "保存展示"),
        ]),
        h("section", { class: "project-agent-subsection", "aria-label": "模型与系统提示词" }, [
          h("h5", "模型与系统提示词"),
          h("details", { open: !props.branchSettingsVisible, class: "project-agent-stack" }, [
            h("summary", "Agent 模型默认值"),
            h(AgentDefaultConfiguration, { item, busy, editable, modelNames: props.modelNames, run: props.run }),
          ]),
        ]),
        policy && h("section", { class: "project-agent-subsection", "aria-label": "Agent 并发配置" }, [
          h("h5", "并发配置"),
          h("p", [
            policy.configured_slots === null ? "继承发行版" : "Agent 已配置 " + policy.configured_slots,
            " · 有效上限 " + policy.effective_slots + " · 发行版默认 " + policy.default_slots +
              " · 发行版上限 " + policy.max_slots,
          ]),
          policy.configured_slots !== null && policy.configured_slots > policy.max_slots &&
            h("p", "当前发行版限制了已保存的并发上限。"),
          state.wait_reason && WAIT_REASONS[state.wait_reason] &&
            h("p", { role: "status" }, WAIT_REASONS[state.wait_reason]),
          editable && props.executionWriteEnabled && formPolicy && h("form", {
            key: "execution:" + formPolicy.revision,
            onSubmit: (event: Event) => submit(event, (data) => {
              const value = fieldValue(data, "configuredSlots");
              return props.run("project-agent-execution-configure", {
                ...scope, configured_slots: value === "" ? null : Number(value),
                expected_revision: formPolicy.revision,
              });
            }),
          }, [
            h("label", ["并发槽位上限", h("input", {
              name: "configuredSlots", type: "number", min: 1, max: policy.max_slots, step: 1,
              defaultValue: formPolicy.configured_slots ?? "", placeholder: "留空继承发行版",
            })]),
            h("button", { type: "submit", disabled: busy || props.controlBlocked }, "保存并发配置"),
          ]),
        ]),
        !props.actionChainEnabled && props.turns.length > 0 &&
          h("ul", { "aria-label": "活动与挂起轮次" }, props.turns.map((turn) => h("li", {
            key: turn.turn_id,
          }, [
            h("p", [
              turnStateLabels[turn.state], " · 分支 ", h("code", turn.branch_id),
              turn.error && " · " + (turnControlErrors[turn.error] ?? turn.error),
            ]),
            props.turnControlEnabled && !props.controlBlocked && h(TurnControls, {
              api: props.api, projectId: props.projectId, target: turn, surface: "management",
              abortOnly: !editable,
              refresh: props.refreshStatus,
            }),
          ]))),
      ]);
    };
  },
});
