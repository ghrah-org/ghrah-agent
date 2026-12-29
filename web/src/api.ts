import type { ObserverHost, ObserverJson } from "@ghrah/observer-web/host";
import type { AppearanceScope } from "./appearance.ts";
import type { RoomDirectory } from "./room-directory.ts";
import type { ProjectView } from "./project-navigation.ts";
import type { SettingsAccess } from "./settings-contract.ts";
import { templatesApi } from "./template-client.ts";

export type Arguments = Record<string, ObserverJson>;
export type RestartPolicy = "resume" | "pause" | "drop";

export interface Project {
  project_id: string;
  name: string;
  description: string;
  archived: boolean;
  revision: number;
  on_restart: RestartPolicy;
  agent_management?: boolean;
  agent_delete?: boolean;
  agent_usage?: boolean;
  agent_branch_read?: boolean;
  agent_action_chain?: boolean;
  agent_context_write?: boolean;
  agent_branch_fork?: boolean;
  agent_branch_configuration?: boolean;
  agent_branch_update?: boolean;
  agent_branch_compaction_read?: boolean;
  agent_branch_compaction_write?: boolean;
  agent_turn_control?: boolean;
  agent_execution_write?: boolean;
  agent_abilities?: "read" | "write";
  room_chat?: boolean;
  room_default_branch_write?: boolean;
  room_history_archive?: boolean;
  agent_workspace?: "read" | "write";
  workspace_preview?: boolean;
  project_members?: boolean;
  member_role?: "owner" | "member";
}

export interface ProjectMember {
  readonly user_id: string;
  readonly username: string;
  readonly display_name: string;
  readonly role: "owner" | "member";
  readonly created_at: string;
}

export interface AgentRuntimeSummary {
  phase: string;
  desired_state?: "running" | "stopped";
  recovery?: "pause" | "drop" | null;
}

export interface ProjectAgent {
  project_id: string;
  agent_id: string;
  template_revision: number;
  template_id?: string;
  name: string;
  description: string;
  archived: boolean;
  revision: number;
  runtime?: AgentRuntimeSummary;
  deletion_state?: "deleting" | "deleted";
}

export interface AgentFilters {
  query: string;
  archive_state: "active" | "archived" | "all";
  phase: string | null;
}

/** Project 根构件交给直属 Observer NodeTree 子构件的选中项。 */
export interface ProjectSlotScope {
  readonly project: Readonly<Project> | null;
}

export interface ProjectNavigationScope extends ProjectSlotScope {
  readonly view: ProjectView | null;
  readonly rooms: RoomDirectory;
  readonly activeRoomId: string | null;
  openRoom(room: Room): void;
  manageRoom(room: Room): void;
  archiveRoom(room: Room): void;
  createRoom(name: string, done: () => void): void;
  readonly creatingRoom: boolean;
  readonly creationError: string;
  readonly profileTarget: HTMLElement | null;
  readonly settingsTarget: HTMLElement | null;
  readonly appearance: AppearanceScope;
  readonly userId?: string | null;
  setSettingsAccess?(access: SettingsAccess | null): void;
  selectView(view: ProjectView): void;
}

export interface Room {
  room_id: string;
  project_id: string;
  name: string;
  archived: boolean;
  revision: number;
  member_summary?: RoomMemberSummary;
}

interface RoomMemberSummary {
  count: number;
  preview: { agent_id: string; name: string }[];
}

interface RoomMember {
  agent_id: string;
  name: string;
  archived: boolean;
}

export interface Workspace {
  workspace_id: string;
  project_id: string;
  name: string;
  path: string;
  is_default: boolean;
  read_only: boolean;
  direct_create: boolean;
  available: boolean;
}

export interface WorkspaceEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: "directory" | "file";
  readonly size: number | null;
}

export interface WorkspaceBrowsePage {
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly path: string;
  readonly parent: string | null;
  readonly entries: readonly WorkspaceEntry[];
  readonly total: number;
  readonly offset: number;
  readonly next_offset: number | null;
}

export interface WorkspaceFilePreviewChunk {
  readonly workspace_id: string;
  readonly path: string;
  readonly name: string;
  readonly kind: "text" | "image" | "binary" | "too_large";
  readonly mime: string;
  readonly size: number;
  readonly offset: number;
  readonly next_offset: number | null;
  readonly truncated: boolean;
  readonly max_bytes?: number;
  readonly content?: string;
  readonly data?: string;
}

export interface WorkspaceLocation {
  workspace_id: string;
  subpath: string;
}

export interface AgentWorkspaceStatus {
  current: string | null;
  next_start: string | null;
  problem: { message: string } | null;
}

export type FileMode = "workspace_read" | "read_only" | "workspace_write" | "full_access";
export type FileAccess = "inherit" | "read" | "deny";
export type FilePolicy = {
  mode: FileMode;
  workspaces: { workspace_id: string; access: FileAccess }[];
};
export type FileMember = { package: string; version: string; member: string };

export interface AgentWorkspaceConfig extends AgentWorkspaceStatus {
  revision: number;
  override: WorkspaceLocation | null;
  read_roots: string[];
  write_roots: string[];
  /** 旧服务不含此字段。新服务用 null 表示沿用旧授权。 */
  file_policy?: FilePolicy | null;
  current_workspace_id?: string | null;
  file_members: FileMember[];
  can_attach: boolean;
}

export interface Page<T, Revision = number> {
  items: T[];
  next: string | null;
  revision: Revision | null;
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("管理数据格式无效");
  }
  return value as Record<string, unknown>;
}

function string(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("管理数据的文本字段无效");
  return value;
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new TypeError("管理数据的状态字段无效");
  return value;
}

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError("管理数据的修订无效");
  }
  return value;
}

export function project(value: unknown): Project {
  const row = record(value);
  return {
    project_id: string(row.project_id), name: string(row.name), description: string(row.description),
    archived: boolean(row.archived), revision: revision(row.revision),
    on_restart: row.on_restart === "pause" || row.on_restart === "drop" ? row.on_restart : "resume",
    agent_management: row.agent_management === true,
    agent_usage: row.agent_usage === true,
    agent_branch_read: row.agent_branch_read === true,
    agent_delete: row.agent_delete === true,
    agent_action_chain: row.agent_action_chain === true,
    agent_context_write: row.agent_context_write === true,
    agent_branch_fork: row.agent_branch_fork === true,
    agent_branch_configuration: row.agent_branch_configuration === true,
    agent_branch_update: row.agent_branch_update === true,
    agent_branch_compaction_read: row.agent_branch_compaction_read === true,
    agent_branch_compaction_write: row.agent_branch_compaction_write === true,
    agent_turn_control: row.agent_turn_control === true,
    agent_execution_write: row.agent_execution_write === true,
    agent_abilities: row.agent_abilities === "read" || row.agent_abilities === "write" ? row.agent_abilities : undefined,
    room_chat: row.room_chat === true,
    room_default_branch_write: row.room_default_branch_write === true,
    room_history_archive: row.room_history_archive === true,
    agent_workspace: row.agent_workspace === "read" || row.agent_workspace === "write" ? row.agent_workspace : undefined,
    workspace_preview: row.workspace_preview === true,
    project_members: row.project_members === true,
    member_role: row.member_role === "owner" || row.member_role === "member" ? row.member_role : undefined,
  };
}

function projectMember(value: unknown): ProjectMember {
  const row = record(value);
  const role = row.role === "owner" || row.role === "member" ? row.role : null;
  if (!role) throw new TypeError("项目成员角色无效");
  return {
    user_id: string(row.user_id),
    username: string(row.username),
    display_name: string(row.display_name),
    role,
    created_at: string(row.created_at),
  };
}

function agent(value: unknown): ProjectAgent {
  const row = record(value);
  return {
    project_id: string(row.project_id), agent_id: string(row.agent_id),
    template_revision: revision(row.template_revision), ...(typeof row.template_id === "string" ? { template_id: row.template_id } : {}), name: string(row.name),
    description: string(row.description), revision: revision(row.revision),
    archived: boolean(row.archived),
    ...(row.runtime === undefined ? {} : { runtime: { phase: string(record(row.runtime).phase) } }),
  };
}

/** 只接受指向本次项目和精确模板修订的稳定关系。 */
export function createdAgent(value: unknown, input: Arguments): ProjectAgent {
  const item = agent(value);
  const id = /^[0-9a-f]{32}$/;
  if (!id.test(item.agent_id) || !id.test(item.project_id) || item.project_id !== input.project_id ||
      !item.template_id || !id.test(item.template_id) || item.template_id !== input.template_id ||
      item.template_revision < 1 || item.template_revision !== input.template_revision) {
    throw new TypeError("创建回执与请求不符");
  }
  const state = record(value).deletion_state;
  if (state === undefined) return item;
  if (state !== "deleting" && state !== "deleted") throw new TypeError("删除状态无效");
  return { ...item, deletion_state: state };
}

function memberSummary(value: unknown): RoomMemberSummary {
  const summary = record(value);
  if (!Array.isArray(summary.preview)) throw new TypeError("房间成员摘要无效");
  return {
    count: revision(summary.count),
    preview: summary.preview.map((value: unknown) => {
      const member = record(value);
      return { agent_id: string(member.agent_id), name: string(member.name) };
    }),
  };
}

export function room(value: unknown): Room {
  const row = record(value);
  return {
    room_id: string(row.room_id), project_id: string(row.project_id), name: string(row.name),
    archived: boolean(row.archived), revision: revision(row.revision),
    ...(row.member_summary === undefined ? {} : { member_summary: memberSummary(row.member_summary) }),
  };
}

function roomMember(value: unknown): RoomMember {
  const row = record(value);
  return { agent_id: string(row.agent_id), name: string(row.name), archived: boolean(row.archived) };
}

function workspace(value: unknown): Workspace {
  const row = record(value);
  return {
    workspace_id: string(row.workspace_id), project_id: string(row.project_id), name: string(row.name),
    read_only: row.read_only === undefined ? false : boolean(row.read_only),
    direct_create: row.direct_create === undefined ? false : boolean(row.direct_create),
    path: string(row.path), is_default: boolean(row.is_default), available: boolean(row.available),
  };
}

function workspaceEntry(value: unknown): WorkspaceEntry {
  const row = record(value);
  const kind = row.kind === "directory" || row.kind === "file" ? row.kind : null;
  if (!kind) throw new TypeError("Workspace 目录项类型无效");
  return {
    name: string(row.name),
    path: string(row.path),
    kind,
    size: row.size === null ? null : revision(row.size),
  };
}

function workspaceBrowsePage(value: unknown): WorkspaceBrowsePage {
  const data = record(value);
  if (!Array.isArray(data.entries)) throw new TypeError("Workspace 目录列表格式无效");
  return {
    workspace_id: string(data.workspace_id),
    workspace_name: string(data.workspace_name),
    path: string(data.path),
    parent: data.parent === null ? null : string(data.parent),
    entries: data.entries.map(workspaceEntry),
    total: revision(data.total),
    offset: revision(data.offset),
    next_offset: data.next_offset === null ? null : revision(data.next_offset),
  };
}

function workspaceFilePreviewChunk(value: unknown): WorkspaceFilePreviewChunk {
  const data = record(value);
  const kind = data.kind === "text" || data.kind === "image" || data.kind === "binary" || data.kind === "too_large"
    ? data.kind : null;
  if (!kind) throw new TypeError("Workspace 文件预览类型无效");
  return {
    workspace_id: string(data.workspace_id),
    path: string(data.path),
    name: string(data.name),
    kind,
    mime: string(data.mime),
    size: revision(data.size),
    offset: revision(data.offset),
    next_offset: data.next_offset === null ? null : revision(data.next_offset),
    truncated: boolean(data.truncated),
    ...(data.max_bytes === undefined ? {} : { max_bytes: revision(data.max_bytes) }),
    ...(data.content === undefined ? {} : { content: string(data.content) }),
    ...(data.data === undefined ? {} : { data: string(data.data) }),
  };
}

function filePolicy(value: unknown): FilePolicy | null {
  if (value === null) return null;
  const { mode, workspaces } = record(value);
  if ((mode !== "workspace_read" && mode !== "read_only" && mode !== "workspace_write" && mode !== "full_access")
    || !Array.isArray(workspaces)) throw new TypeError("文件权限模式无效");
  const seen = new Set<string>();
  return { mode, workspaces: workspaces.map((item) => {
    const { workspace_id, access } = record(item);
    if (typeof workspace_id !== "string" || !workspace_id || seen.has(workspace_id)
      || (access !== "inherit" && access !== "read" && access !== "deny")) {
      throw new TypeError("文件授权配置无效");
    }
    seen.add(workspace_id);
    return { workspace_id, access };
  }) };
}

function workspaceConfig(value: unknown, project: string, agent: string): AgentWorkspaceConfig {
  const data = record(value);
  if ((data.agent_id !== undefined && data.agent_id !== agent)
    || (data.project_id !== undefined && data.project_id !== project)) {
    throw new TypeError("工作区配置归属不符");
  }
  const members = data.file_members === undefined ? [] : data.file_members;
  if (!Array.isArray(members)) throw new TypeError("文件成员格式无效");
  const location = data.override === null ? null : record(data.override);
  if (!Array.isArray(data.read_roots) || !Array.isArray(data.write_roots)) {
    throw new TypeError("Agent 的路径授权格式无效");
  }
  return {
    revision: revision(data.revision),
    current: data.current === null ? null : string(data.current),
    next_start: data.next_start === null ? null : string(data.next_start),
    problem: data.problem === null ? null : { message: string(record(data.problem).message) },
    override: location && { workspace_id: string(location.workspace_id), subpath: string(location.subpath) },
    read_roots: data.read_roots.map(string),
    write_roots: data.write_roots.map(string),
    ...("file_policy" in data ? { file_policy: filePolicy(data.file_policy) } : {}),
    current_workspace_id: data.current_workspace_id == null ? null : string(data.current_workspace_id),
    file_members: members.map((item) => {
      const ref = record(item);
      return { package: string(ref.package), version: string(ref.version), member: string(ref.member) };
    }),
    can_attach: data.can_attach === true,
  };
}

function page<T>(value: unknown, decode: (value: unknown) => T, revisioned = false): Page<T> {
  const data = record(value);
  if (!Array.isArray(data.items)) throw new TypeError("管理列表格式无效");
  return {
    items: data.items.map(decode), next: data.next_cursor === null ? null : string(data.next_cursor),
    revision: revisioned ? revision(data.revision) : null,
  };
}

export function managementApi(host: ObserverHost) {
  const call = (action: string, body: Arguments, signal?: AbortSignal) =>
    host.request(`/api/subject/project/${action}`, "POST", { body, signal });
  return {
    call,
    templateMemberOptions: (signal: AbortSignal) => templatesApi(host).memberOptions(signal),
    projects: async (cursor: string | null, signal: AbortSignal) =>
      page(await call("project-list", { cursor, include_archived: true }, signal), project),
    rooms: async (project_id: string, cursor: string | null, signal: AbortSignal) => {
      const result = page(await call("room-list", {
        project_id, cursor, include_archived: true, include_member_summary: true,
      }, signal), room);
      signal.throwIfAborted();
      if (result.items.some((item) => item.project_id !== project_id)) throw new TypeError("Room 项目不匹配");
      return result;
    },
    room: async (project_id: string, room_id: string, signal: AbortSignal) => {
      const result = room(await call("room-get", { project_id, room_id, include_member_summary: true }, signal));
      signal.throwIfAborted();
      if (result.project_id !== project_id || result.room_id !== room_id) throw new TypeError("Room 归属不匹配");
      return result;
    },
    roomMembers: async (project_id: string, room_id: string, cursor: string | null, signal: AbortSignal) =>
      page(await call("room-member-list", { project_id, room_id, cursor }, signal), roomMember),
    workspaces: async (project_id: string, cursor: string | null, signal: AbortSignal) =>
      page(await call("workspace-list", { project_id, cursor }, signal), workspace, true),
    workspaceBrowse: async (
      project_id: string, workspace_id: string, path: string, offset: number, signal: AbortSignal,
    ) => workspaceBrowsePage(await call("workspace-browse", { project_id, workspace_id, path, offset }, signal)),
    workspaceFilePreview: async (
      project_id: string, workspace_id: string, path: string, offset: number, signal: AbortSignal,
    ) => workspaceFilePreviewChunk(await call(
      "workspace-file-preview", { project_id, workspace_id, path, offset }, signal,
    )),
    agentWorkspace: async (project_id: string, agent_id: string, signal: AbortSignal) =>
      workspaceConfig(await call("workspace-agent-get", { project_id, agent_id }, signal), project_id, agent_id),
    agents: async (project_id: string, cursor: string | null, signal: AbortSignal, filters?: AgentFilters) =>
      page(await call("project-agent-list", {
        project_id, cursor, include_archived: true, include_runtime: true, ...filters,
      }, signal), agent),
    projectMembers: async (project_id: string, signal: AbortSignal): Promise<ProjectMember[]> => {
      const data = record(await call("project-member-list", { project_id }, signal));
      if (!Array.isArray(data.items)) throw new TypeError("项目成员列表格式无效");
      return data.items.map(projectMember);
    },
    projectMemberAdd: async (
      project_id: string,
      member: { user_id: string; username: string; display_name: string; role: "owner" | "member" },
      signal?: AbortSignal,
    ): Promise<ProjectMember> => projectMember(
      await call("project-member-add", { project_id, ...member }, signal),
    ),
    projectMemberRemove: async (
      project_id: string, user_id: string, signal?: AbortSignal,
    ): Promise<void> => {
      await call("project-member-remove", { project_id, user_id }, signal);
    },
  };
}

export type ManagementApi = ReturnType<typeof managementApi>;
