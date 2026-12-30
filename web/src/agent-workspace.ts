import type { PropType } from "vue";
import { computed, defineComponent, h, onMounted, onUnmounted, ref, shallowRef } from "vue";
import type { AgentAbility } from "./agent-manager-client.ts";
import { AgentFileSettings } from "./agent-file-settings.ts";
import { directoryProblem, fileGrants, relativePath, type FileDraft } from "./workspace-file-policy.ts";
import { useWorkspaceAttach } from "./workspace-panel.ts";
import type {
  AgentWorkspaceConfig, AgentWorkspaceStatus, ManagementApi, Workspace, WorkspaceLocation,
} from "./api.ts";
import { fieldValue, notice, submit, useCommands } from "./controls.ts";

type Grant = "read" | "write" | "remove";
const grantLabels = { read: "只读", write: "读写", remove: "撤销" };

function locationText(mounts: Workspace[], location: WorkspaceLocation | null): string {
  if (!location) return "继承项目默认 Workspace";
  const workspace = mounts.find((item) => item.workspace_id === location.workspace_id);
  if (!workspace) return `挂载已解除 · ${location.workspace_id}/${location.subpath}`;
  return location.subpath === "." ? workspace.name : `${workspace.name} / ${location.subpath}`;
}

function savedGrants(config: AgentWorkspaceConfig): Map<string, Grant> {
  const grants = new Map<string, Grant>(config.read_roots.map((path) => [path, "read"]));
  for (const path of config.write_roots) grants.set(path, "write");
  return grants;
}

export const AgentWorkspace = defineComponent({
  props: {
    api: { type: Object as PropType<ManagementApi>, required: true },
    projectId: { type: String, required: true },
    agentId: { type: String, required: true },
    editable: { type: Boolean, required: true },
    abilities: { type: Array as PropType<AgentAbility[] | null>, default: null },
    runtime: { type: Object as PropType<AgentWorkspaceStatus>, required: true },
    refreshAgent: { type: Function as PropType<() => Promise<void>>, required: true },
  },
  setup(props, { expose }) {
    const config = shallowRef<AgentWorkspaceConfig | null>(null);
    const mounts = shallowRef<Workspace[]>([]);
    const fileSettings = ref<HTMLElement | null>(null);
    const policyDraft = shallowRef<FileDraft | null>(null);
    const grants = computed(() => props.abilities && config.value
      ? fileGrants(config.value.file_members, props.abilities) : null);
    const directoryDraft = ref<WorkspaceLocation | null | undefined>(undefined);
    const grantDraft = shallowRef(new Map<string, Grant>());
    const loading = ref(false);
    const readError = ref("");
    const inputError = ref("");
    const saved = ref("");
    const lifetime = new AbortController();
    onUnmounted(() => lifetime.abort());
    expose({
      agentId: props.agentId,
      hasFiles: computed(() => !!grants.value?.length && config.value?.file_policy !== undefined
        && !readError.value && !loading.value),
      focusFiles() {
        fileSettings.value?.focus({ preventScroll: true });
        fileSettings.value?.scrollIntoView({ block: "start" });
      },
    });

    async function load() {
      if (loading.value || lifetime.signal.aborted) return;
      loading.value = true;
      readError.value = "";
      try {
        const { projectId, agentId, api } = props;
        const signal = lifetime.signal;
        const snapshot = await api.agentWorkspace(projectId, agentId, signal);
        const workspaces: Workspace[] = [];
        const seen = new Set<string>();
        const cursors = new Set<string>();
        let cursor: string | null = null;
        do {
          const page = await api.workspaces(projectId, cursor, signal);
          if (page.revision !== snapshot.revision) {
            readError.value = "读取期间 Workspace 配置已变化，请重新读取。";
            return;
          }
          for (const item of page.items) {
            if (item.project_id !== projectId || seen.has(item.workspace_id)) throw new TypeError("项目挂载身份错误");
            workspaces.push(item);
            seen.add(item.workspace_id);
          }
          cursor = page.next;
          if (cursor !== null) {
            if (cursors.has(cursor)) throw new TypeError("项目挂载游标重复");
            cursors.add(cursor);
          }
        } while (cursor !== null && !signal.aborted);
        if (!signal.aborted) {
          mounts.value = workspaces;
          config.value = snapshot;
        }
      } catch (error) {
        if (error instanceof Error && "code" in error && (error.code === "ACCESS_DENIED" || error.code === "NOT_FOUND")) {
          config.value = null;
          mounts.value = [];
          policyDraft.value = null;
          directoryDraft.value = undefined;
          grantDraft.value = new Map();
        }
        if (!lifetime.signal.aborted) readError.value = "无法读取 Agent 的 Workspace 配置。";
      } finally {
        loading.value = false;
      }
    }
    onMounted(() => { void load(); });

    const command = useCommands(props.api, async () => {
      await Promise.all([load(), props.refreshAgent()]);
      return !readError.value;
    });
    const attach = useWorkspaceAttach(command, () => {
      saved.value = "已关联项目目录，请在工作区列表中选择是否添加。";
    });

    function updateDraft(next: FileDraft | null) {
      saved.value = "";
      inputError.value = "";
      policyDraft.value = next;
    }

    async function saveFiles() {
      const current = config.value;
      const draft = policyDraft.value;
      if (!current || current.file_policy === undefined || !draft || !props.editable
        || (!current.file_policy && !grants.value?.length)
        || loading.value || readError.value || command.busy.value || directoryProblem(draft, mounts.value)) return;
      const override = draft.override;
      await command.run("workspace-agent-configure", {
        project_id: props.projectId, agent_id: props.agentId, expected_revision: current.revision,
        override: override && { ...override, subpath: relativePath(override.subpath) },
        file_policy: draft.file_policy,
      }, () => {
        updateDraft(null);
        saved.value = "文件权限已保存。若工作目录有变化，请重启 Agent。";
      });
    }

    function changeGrant(path: string, mode?: Grant) {
      const changes = new Map(grantDraft.value);
      if (mode) changes.set(path, mode);
      else changes.delete(path);
      grantDraft.value = changes;
      inputError.value = "";
      saved.value = "";
    }

    async function save(section: "directory" | "grants") {
      const current = config.value;
      if (!current || !props.editable || loading.value || readError.value || policyDraft.value) return;
      let override = current.override;
      const reads = new Set(current.read_roots);
      const writes = new Set(current.write_roots);
      if (section === "directory" && directoryDraft.value !== undefined) {
        override = directoryDraft.value;
        if (override) {
          const subpath = relativePath(override.subpath);
          if (subpath === null) {
            inputError.value = "请使用 Workspace 内的相对子目录。";
            return;
          }
          override = { ...override, subpath };
        }
      } else if (section === "grants") {
        for (const [path, mode] of grantDraft.value) {
          if (mode === "remove") reads.delete(path);
          else reads.add(path);
          if (mode === "write") writes.add(path);
          else writes.delete(path);
        }
        if (reads.size > 8 || writes.size > 8) {
          inputError.value = "每个 Agent 最多可配置 8 个读根和 8 个写根。";
          return;
        }
      }
      saved.value = "";
      inputError.value = "";
      await command.run("workspace-agent-configure", {
        project_id: props.projectId, agent_id: props.agentId, expected_revision: current.revision,
        override: override && { ...override }, read_roots: [...reads], write_roots: [...writes],
        ...(current.file_policy && { file_policy: current.file_policy }),
      }, () => {
        if (section === "directory") directoryDraft.value = undefined;
        else grantDraft.value = new Map();
        saved.value = section === "directory" ? "工作目录配置已保存" : "路径授权已保存";
      });
    }

    function directoryForm(current: AgentWorkspaceConfig, disabled: boolean) {
      const location = directoryDraft.value === undefined ? current.override : directoryDraft.value;
      const workspace_id = location?.workspace_id ?? "";
      const options = mounts.value;
      return h("form", {
        onSubmit: (event: Event) => submit(event, () => save("directory")),
      }, [
        h("label", ["工作目录 Workspace", h("select", {
          value: workspace_id, disabled,
          onChange: (event: Event) => {
            const workspace_id = (event.currentTarget as HTMLSelectElement).value;
            directoryDraft.value = workspace_id ? { workspace_id, subpath: "." } : null;
          },
        }, [
          h("option", { value: "" }, "继承项目默认 Workspace"),
          ...options.map((item) => h("option", { value: item.workspace_id, disabled: !item.available }, item.name)),
          workspace_id && !options.some((item) => item.workspace_id === workspace_id) &&
            h("option", { value: workspace_id, disabled: true }, "挂载已解除"),
        ])]),
        location && h("label", ["工作目录子路径", h("input", {
          value: location.subpath, disabled, maxlength: 4096,
          onInput: (event: Event) => {
            directoryDraft.value = { ...location, subpath: (event.currentTarget as HTMLInputElement).value };
          },
        })]),
        h("button", { type: "submit", disabled: disabled || directoryDraft.value === undefined }, "保存工作目录"),
      ]);
    }

    function grantForm(disabled: boolean) {
      const available = mounts.value.filter((item) => item.available);
      return h("form", { onSubmit: (event: Event) => submit(event, async (data, form) => {
        const mount = available.find((item) => item.workspace_id === fieldValue(data, "mount"));
        const subpath = relativePath(fieldValue(data, "path"));
        if (!mount || subpath === null) {
          inputError.value = "请选择 Workspace，并使用挂载内的相对子目录。";
          return;
        }
        const path = subpath === "." ? mount.path : `${mount.path.replace(/\/$/, "")}/${subpath}`;
        changeGrant(path, fieldValue(data, "grant") === "write" ? "write" : "read");
        form.reset();
      }) }, [
        h("label", ["授权 Workspace", h("select", { name: "mount", required: true, disabled }, [
          h("option", { value: "" }, "选择项目挂载"),
          ...available.map((item) => h("option", { value: item.workspace_id },
            item.read_only ? `${item.name}（只读）` : item.name)),
        ])]),
        h("label", ["授权子路径", h("input", { name: "path", placeholder: ".", maxlength: 4096, disabled })]),
        h("label", ["权限", h("select", { name: "grant", disabled }, [
          h("option", { value: "read" }, "只读"), h("option", { value: "write" }, "读写"),
        ])]),
        h("button", { type: "submit", disabled: disabled || available.length === 0 }, "加入授权草稿"),
      ]);
    }

    function grantList(current: AgentWorkspaceConfig, disabled: boolean) {
      const known = savedGrants(current);
      const draft = grantDraft.value;
      const paths = [...new Set([...known.keys(), ...draft.keys()])].sort();
      if (!paths.length) return h("p", "暂无显式路径授权。");
      return h("ul", { class: "project-records", "aria-label": "路径授权列表" }, paths.map((path) => {
        const readOnly = mounts.value.some((item) => item.read_only &&
          (path === item.path || path.startsWith(item.path.replace(/\/$/, "") + "/")));
        const prior = known.get(path);
        const change = draft.get(path);
        const current = change ?? prior;
        return h("li", { key: path }, [
          h("code", { class: "project-path" }, path),
          readOnly && h("span", "Workspace 只读，写入授权暂不生效"),
          prior && h("span", `已保存：${grantLabels[prior]}`),
          change && h("span", `待保存：${grantLabels[change]}`),
          props.editable && h("div", { class: "project-agent-actions" }, [
            current === "read" && h("button", { type: "button", disabled,
              onClick: () => changeGrant(path, "write") }, "改为读写"),
            current === "write" && h("button", { type: "button", disabled,
              onClick: () => changeGrant(path, "read") }, "改为只读"),
            prior && current !== "remove" && h("button", { type: "button", disabled,
              onClick: () => changeGrant(path, "remove") }, "撤销授权"),
            change && h("button", { type: "button", disabled, onClick: () => changeGrant(path) }, "取消修改"),
          ]),
        ]);
      }));
    }

    return () => {
      const current = config.value;
      const projectDefault = mounts.value.find((item) => item.is_default);
      const { runtime, editable } = props;
      const disabled = loading.value || command.busy.value || !!readError.value;
      const legacyDisabled = disabled || !!policyDraft.value;
      const editingLegacy = directoryDraft.value !== undefined || !!grantDraft.value.size;
      return h("section", {
        class: "project-agent-block project-agent-workspace", "aria-label": "路径授权", "aria-busy": loading.value,
      }, [
        h("h4", "路径授权"),
        notice(readError.value || command.error.value || inputError.value),
        saved.value && h("p", { role: "status" }, saved.value),
        (current || readError.value) && h("button", { type: "button", disabled: loading.value || command.busy.value,
          onClick: () => { void Promise.all([load(), props.refreshAgent()]); } }, "重新读取路径配置"),
        loading.value && h("p", { role: "status" }, "正在读取路径配置…"),
        current && [
          h("p", `当前绑定目录 ${runtime.current ?? "未绑定"}`),
          h("p", `首次工具调用可绑定的目录 ${runtime.next_start ?? "未配置"}`),
          runtime.problem && notice(runtime.problem.message),
          h("p", `项目默认 Workspace ${projectDefault?.name ?? "未配置"}`),
          h("p", `已保存的工作目录配置 ${locationText(mounts.value, current.override)}`),
          current.file_policy !== undefined && h("div", {
            ref: fileSettings, class: "file-settings-anchor", tabindex: -1,
          }, [
            h(AgentFileSettings, {
              config: current, grants: grants.value, mounts: mounts.value, editable, draft: policyDraft.value,
              disabled: disabled || editingLegacy, onChange: updateDraft, onSave: saveFiles,
            }),
            editable && editingLegacy && h("small", "请先保存或取消下方的目录和路径修改。"),
            editable && current.can_attach && h("details", { class: "workspace-panel file-attach" }, [
              h("summary", "关联新的项目目录"),
              h("p", "关联会立即修改项目挂载，取消文件权限草稿不会移除该挂载。"),
              attach.form({ project_id: props.projectId, expected_revision: current.revision }, disabled || editingLegacy),
            ]),
          ]),
          editable && !current.file_policy && directoryForm(current, legacyDisabled),
          h("h5", current.file_policy ? "Shell 显式路径授权" : "显式路径授权"),
          h("p", current.file_policy
            ? "下方路径只供 Shell 沙箱使用。新版命令可在授权范围内直接执行，包括修改和删除可写目录下的文件。"
            : "路径授权只决定可访问的范围。请在能力管理中授权相应的文件工具，写入还需遵守挂载和审批规则。"),
          grantList(current, legacyDisabled),
          editable && [
            !current.file_policy && h("p", "每次运行只使用当前 Workspace 的授权。切换工作目录需重新启动 Agent，修改授权对后续调用立即生效。"),
            mounts.value.some((item) => item.available)
              ? grantForm(legacyDisabled)
              : h("p", { role: "status" }, "暂无可用的 Workspace。请先在项目中挂载目录或恢复现有挂载。"),
            h("button", { type: "button", disabled: legacyDisabled || !grantDraft.value.size,
              onClick: () => save("grants") }, "保存路径授权"),
            editingLegacy && h("button", { type: "button", disabled: loading.value || command.busy.value,
              onClick: () => { directoryDraft.value = undefined; grantDraft.value = new Map(); inputError.value = ""; },
            }, "取消路径修改"),
          ],
        ],
      ]);
    };
  },
});
