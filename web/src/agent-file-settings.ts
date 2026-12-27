import type { PropType } from "vue";
import { defineComponent, h, ref, useId, watch } from "vue";
import type { AgentWorkspaceConfig, FileAccess, FileMember, FileMode, FilePolicy, Workspace } from "./api.ts";
import {
  changeFileAccess, directoryProblem, fileChanges, fileDraft, fileModes, filePermissions,
  type FileDraft,
} from "./workspace-file-policy.ts";

const operationLabels: Record<string, string> = {
  list_directory: "列目录", read_file: "读取", search_files: "搜索", write_file: "写入",
};

function value(event: Event) {
  return (event.currentTarget as HTMLInputElement | HTMLSelectElement).value;
}

function modeLabel(mode: FileMode) {
  return fileModes[mode].title + (mode === "workspace_write" ? "（默认）" : "");
}

export const AgentFileSettings = defineComponent({
  props: {
    config: { type: Object as PropType<AgentWorkspaceConfig>, required: true },
    mounts: { type: Array as PropType<Workspace[]>, required: true },
    grants: { type: Array as PropType<FileMember[] | null>, default: null },
    editable: Boolean,
    disabled: Boolean,
    draft: { type: Object as PropType<FileDraft | null>, default: null },
  },
  emits: { change: (_draft: FileDraft | null) => true, save: () => true },
  setup(props, { emit }) {
    const filter = ref("");
    const confirming = ref(false);
    const modeGroup = useId();
    watch(() => [props.config, props.draft, props.grants, props.disabled], () => { confirming.value = false; });

    function controls(draft: FileDraft) {
      const policy = draft.file_policy;
      const { selected } = filePermissions(policy, props.mounts);
      const directory = draft.override;
      const disabled = props.disabled;
      return [
        h("fieldset", { class: "file-modes", disabled }, [
          h("legend", "权限模式"),
          ...(Object.keys(fileModes) as FileMode[]).map((mode) =>
            h("label", { class: ["file-mode", { chosen: policy.mode === mode }] }, [
              h("input", {
                type: "radio", name: modeGroup, value: mode, checked: policy.mode === mode,
                onChange: () => emit("change", { ...draft, file_policy: { ...policy, mode } }),
              }),
              h("span", [
                h("strong", modeLabel(mode)),
                h("small", `区内${fileModes[mode].inside} · 区外${fileModes[mode].outside}`),
              ]),
            ])),
        ]),
        selected.length > 0 && h("div", { class: "file-row" }, [
          h("label", ["默认工作目录", h("select", {
            disabled, value: directory?.workspace_id ?? "",
            onChange: (event: Event) => emit("change", {
              ...draft, override: { workspace_id: value(event), subpath: "." },
            }),
          }, [
            h("option", { value: "", disabled: true }, "选择工作区"),
            ...selected.map((mount) => h("option", { value: mount.workspace_id }, mount.name)),
          ])]),
          directory && h("label", ["相对子目录", h("input", {
            disabled, value: directory.subpath, maxlength: 4096, placeholder: ".",
            onInput: (event: Event) => emit("change", {
              ...draft, override: { ...directory, subpath: value(event) },
            }),
          })]),
        ]),
        h("small", "权限变化对后续调用生效。更改工作目录后，请重新启动 Agent 以切换绑定。"),
      ];
    }

    function rows(policy: FilePolicy, draft: FileDraft | null) {
      const { mounts, disabled } = props;
      const ids = new Map(mounts.map((mount) => [mount.workspace_id, mount]));
      const { rules, selected, outside, scope } = filePermissions(policy, mounts);
      const search = filter.value.trim().toLocaleLowerCase();
      const candidates = mounts.filter((mount) => !rules.has(mount.workspace_id)
        && [mount.name, mount.path].some((field) => field.toLocaleLowerCase().includes(search)));
      const change = (id: string, access: FileAccess | null) => {
        if (draft) emit("change", changeFileAccess(draft, mounts, id, access));
      };
      const current = props.config.current_workspace_id;
      return [
        h("div", { class: "file-heading" }, [
          h("h5", "工作区列表"),
          draft && rules.size > 0 && h("button", { type: "button", disabled,
            onClick: () => emit("change", { ...draft, file_policy: { ...policy, workspaces: [] }, override: null }),
          }, "清空并停用"),
        ]),
        !selected.length && h("p", draft
          ? "未选择可用工作区，保存后将停用文件访问。"
          : "没有可用的工作区，文件访问已停用。"),
        current && selected.length > 0 && !selected.some((mount) => mount.workspace_id === current)
          && h("p", { class: "file-warning" }, "当前绑定目录不在所选工作区内。请重启 Agent 后再使用文件工具。"),
        rules.size > 0 && h("ul", { class: "file-rows" }, policy.workspaces.map(({ workspace_id: id, access }) => {
          const mount = ids.get(id);
          return h("li", { key: id }, [
            h("div", { class: "file-place" }, [
              h("strong", mount?.name ?? "已解除的挂载"),
              h("code", mount?.path ?? id),
            ]),
            h("span", { class: "project-status-chip" }, !mount ? "失效" : [
              scope(mount),
              mount.read_only && " · 挂载只读",
              access === "read" && " · 单独限制",
            ]),
            draft && mount?.available && h("select", {
              disabled, value: access, "aria-label": mount.name + " 的单独限制",
              onChange: (event: Event) => change(id, value(event) as FileAccess),
            }, [
              h("option", { value: "inherit" }, "随权限模式"),
              h("option", { value: "read" }, "限为只读"),
              h("option", { value: "deny" }, "禁止访问"),
            ]),
            draft && h("button", {
              type: "button", disabled, onClick: () => change(id, null),
              "aria-label": "移出 " + (mount?.name ?? id),
            }, mount?.available ? "移出" : "清除失效项"),
          ]);
        })),
        h("div", { class: "file-heading" }, [
          h("strong", "工作区外"), h("span", "本机其他目录 · " + outside),
        ]),
        draft && outside !== "禁止" && h("p", { class: "file-warning" },
          `移出后仍可${outside === "读写" ? "读写" : "读取"}。要完全阻止访问，请选择「禁止访问」。只读挂载不能写入。`),
        draft && mounts.length > 0 && h("details", { class: "file-picker", open: true }, [
          h("summary", "添加工作区"),
          h("input", {
            type: "search", "aria-label": "搜索项目工作区", placeholder: "搜索名称或路径",
            value: filter.value, disabled, onInput: (event: Event) => { filter.value = value(event); },
          }),
          !candidates.length && h("p", "没有匹配的可添加工作区。"),
          h("ul", { class: "file-rows" }, candidates.map((mount) => h("li", { key: mount.workspace_id }, [
            h("div", { class: "file-place" }, [h("strong", mount.name), h("code", mount.path)]),
            h("small", !mount.available ? "不可用" : mount.read_only ? "挂载只读" : "项目挂载"),
            h("button", {
              type: "button", disabled: disabled || !mount.available,
              onClick: () => change(mount.workspace_id, "inherit"), "aria-label": "添加 " + mount.name,
            }, "添加"),
          ]))),
        ]),
      ];
    }

    function preview(draft: FileDraft) {
      const problem = !props.config.file_policy && !props.grants?.length
        ? "首次启用前需要核对已授权的文件工具。" : directoryProblem(draft, props.mounts);
      const changes = fileChanges(props.config, draft, props.mounts);
      const changed = props.config.revision !== draft.revision;
      const { outside } = filePermissions(draft.file_policy, props.mounts);
      return [
        h("div", { class: "file-preview" }, [
          h("strong", "保存后"),
          changed && h("p", { role: "alert" }, "项目配置已变化，草稿已保留。请与重新读取的权限比较后再确认。"),
          !props.config.file_policy && h("p", "切换后按整个工作区授权。旧版子目录限制不会自动沿用，请核对原路径与新范围。"),
          outside !== "禁止" && h("p", { class: "file-warning" },
            `工作区外可${outside === "读写" ? "读写" : "读取"}当前账号有权访问且未排除的文件，可能包含个人资料。`),
          changes.length > 0 && h("ul", changes.map((change) => h("li", change))),
          problem && h("p", { role: "alert" }, problem),
        ]),
        !problem && h("label", { class: "file-confirm" }, [h("input", {
          type: "checkbox", checked: confirming.value, disabled: props.disabled,
          onChange: (event: Event) => { confirming.value = (event.currentTarget as HTMLInputElement).checked; },
        }), "我已核对工作区与区外权限"]),
        h("div", { class: "project-agent-actions" }, [
          h("button", {
            type: "button", disabled: props.disabled || !!problem || !confirming.value, class: "file-primary",
            onClick: () => {
              if (confirming.value) {
                confirming.value = false;
                emit("save");
              }
            },
          }, "保存文件权限"),
          h("button", { type: "button", disabled: props.disabled,
            onClick: () => emit("change", null) }, "取消修改"),
        ]),
      ];
    }

    return () => {
      const { grants, config, editable, disabled } = props;
      const draft = editable ? props.draft : null;
      const policy = draft?.file_policy ?? config.file_policy;
      return h("div", { class: "agent-file-settings" }, [
        h("div", { class: "file-heading" }, [
          h("h4", "工作区与文件权限"),
          editable && !draft && (policy || !!grants?.length) && h("button", {
            type: "button", disabled, onClick: () => { filter.value = ""; emit("change", fileDraft(config, props.mounts)); },
          }, !policy ? "启用快捷设置" : "更改权限"),
        ]),
        grants?.length
          ? h("p", "已授权文件工具 · " + [...new Set(grants.map((ref) => operationLabels[ref.member] ?? ref.member))].join("、"))
          : h("p", grants ? "尚未授权文件工具。请在能力管理中单独授权。" : "暂无法核对已授权的文件工具。"),
        h("small", "下列权限为文件访问上限。固定排除路径始终禁止访问，文件系统和账号权限仍然有效。写入可能需要批准，Shell 范围独立。"),
        draft ? controls(draft) : h("strong", policy ? modeLabel(policy.mode)
          : config.read_roots.length || config.write_roots.length ? "自定义（旧配置）" : "尚未设置文件权限"),
        policy && rows(policy, draft),
        draft && preview(draft),
      ]);
    };
  },
});
