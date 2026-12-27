import type { AgentAbility } from "./agent-manager-client.ts";
import type { AgentWorkspaceConfig, FileAccess, FileMember, FileMode, FilePolicy, Workspace, WorkspaceLocation } from "./api.ts";

export type FileDraft = {
  revision: number;
  file_policy: FilePolicy;
  override: WorkspaceLocation | null;
};

export const fileModes: Record<FileMode, { title: string; outside: string; inside: string }> = {
  workspace_read: { title: "仅工作区内只读", inside: "只读", outside: "禁止" },
  read_only: { title: "只读", inside: "只读", outside: "只读" },
  workspace_write: { title: "工作区读写", inside: "读写", outside: "只读" },
  full_access: { title: "完全文件系统访问", inside: "读写", outside: "读写" },
};

/** 只接受当前宿主声明、当前实例确已授予的操作，不从别名猜测提供方。 */
export function fileGrants(members: FileMember[], abilities: AgentAbility[]) {
  return members.filter((ref) => abilities.some((item) =>
    item.kind === "operation" && item.bind && item.ref.package === ref.package
    && item.ref.version === ref.version &&
    (item.ref.member === ref.member || item.ref.member === `${ref.package}.${ref.member}`)));
}

export function relativePath(value: string): string | null {
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value) || value.includes("\\") || value.includes("\0") ||
      value.split("/").includes("..")) return null;
  return value.split("/").filter((part) => part && part !== ".").join("/") || ".";
}

/** 仅生成草稿，保存前不改变旧配置。 */
export function fileDraft(config: AgentWorkspaceConfig, mounts: Workspace[]): FileDraft {
  if (config.file_policy) return {
    revision: config.revision,
    file_policy: config.file_policy,
    override: config.override,
  };
  const initial = mounts.find((item) => item.available &&
    (config.override ? item.workspace_id === config.override.workspace_id : item.is_default));
  return {
    revision: config.revision,
    file_policy: {
      mode: "workspace_write",
      workspaces: initial ? [{ workspace_id: initial.workspace_id, access: "inherit" }] : [],
    },
    override: initial ? config.override ?? { workspace_id: initial.workspace_id, subpath: "." } : null,
  };
}

/** 仅展示文件策略上限，具体工具、固定排除及系统校验仍由服务端裁定。 */
export function filePermissions(policy: FilePolicy, mounts: Workspace[]) {
  const rules = new Map(policy.workspaces.map((row) => [row.workspace_id, row.access]));
  const selected = mounts.filter((mount) => mount.available && (rules.get(mount.workspace_id) ?? "deny") !== "deny");
  const outside = selected.length ? fileModes[policy.mode].outside : "禁止";
  function scope(mount: Workspace) {
    if (!mount.available) return "不可用";
    const rule = rules.get(mount.workspace_id);
    if (rule === "deny") return "禁止";
    const access = rule ? fileModes[policy.mode].inside : outside;
    return access === "读写" && (mount.read_only || rule === "read") ? "只读" : access;
  }
  return { rules, selected, outside, scope };
}

export function changeFileAccess(
  draft: FileDraft, mounts: Workspace[], id: string, access: FileAccess | null,
): FileDraft {
  const workspaces = [...draft.file_policy.workspaces];
  const index = workspaces.findIndex((entry) => entry.workspace_id === id);
  if (access) workspaces[index < 0 ? workspaces.length : index] = { workspace_id: id, access };
  else if (index >= 0) workspaces.splice(index, 1);
  const file_policy = { ...draft.file_policy, workspaces };
  const { selected } = filePermissions(file_policy, mounts);
  let override = draft.override;
  if (!selected.some((item) => item.workspace_id === override?.workspace_id)) {
    const fallback = selected.find((item) => item.is_default) ?? selected[0];
    override = fallback ? { workspace_id: fallback.workspace_id, subpath: "." } : null;
  }
  return { ...draft, override, file_policy };
}

export function directoryProblem(draft: FileDraft, mounts: Workspace[]): string {
  const { selected } = filePermissions(draft.file_policy, mounts);
  if (!selected.length && !draft.override) return "";
  if (!draft.override || !selected.some((item) => item.workspace_id === draft.override?.workspace_id)) {
    return "请选择可用的工作目录，或清空列表以停用文件访问。";
  }
  return relativePath(draft.override.subpath) === null ? "请使用工作区内的相对子目录。" : "";
}

/** 比较全部挂载，包含已移出但仍受区外规则覆盖的目录。 */
export function fileChanges(config: AgentWorkspaceConfig, draft: FileDraft, mounts: Workspace[]) {
  const before = config.file_policy && filePermissions(config.file_policy, mounts);
  const after = filePermissions(draft.file_policy, mounts);
  const changes: string[] = [];
  const prev = before?.outside ?? "原显式目录";
  const next = after.outside;
  if (prev !== next) changes.push(`工作区外　${prev} → ${next}`);
  for (const mount of mounts) {
    const prior = before?.scope(mount) ?? "原显式目录";
    const scope = after.scope(mount);
    if (prior !== scope) changes.push(`${mount.name}（${mount.path}）　${prior} → ${scope}`);
  }
  return changes;
}
