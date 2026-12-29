import type { ObserverHost } from "@ghrah/observer-web/host";
import { managementApi, project, room } from "./api.ts";
import { templatesApi } from "./template-client.ts";
import { scopedStorageKey, userScopeId } from "./user-scope.ts";

const prefix = "ghrah.quick-chat.v1.";
export const preferredModel = prefix + "model";

export function preferredModelKey(userId?: string | null) {
  return scopedStorageKey(preferredModel, userId);
}

// 只缓存创建请求编号。重试、刷新后由 Subject 的幂等回执找回资源，避免按展示名误用已有项目。
function requestKey(key: string, userId?: string | null) {
  const storageKey = scopedStorageKey(prefix + key, userId);
  const saved = localStorage.getItem(storageKey);
  if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved;
  const value = crypto.randomUUID().replaceAll("-", "");
  localStorage.setItem(storageKey, value);
  return value;
}

function field(input: unknown, key: string) {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (typeof value !== "string" || !value) throw new TypeError("无法确认服务回执");
  return value;
}

export async function prepareChat(host: ObserverHost, endpoint: string, signal: AbortSignal,
  progress: (stage: string) => void) {
  const api = managementApi(host);
  const userId = userScopeId(host);
  const projectKey = requestKey("project", userId);
  const key = requestKey("assistant." + projectKey + "." + endpoint, userId);
  progress("正在准备快捷对话项目");
  const { project_id } = project(await api.call("project-create", {
    name: "快捷对话", request_id: "quick_project_" + projectKey,
  }, signal));
  const current = project(await api.call("project-get", { project_id }, signal));
  if (current.archived) throw new ChatIssue("快捷对话项目已归档，请先恢复项目。");
  if (!current.room_chat || !current.agent_management) throw new ChatIssue("当前实例未开启项目对话或 Agent 管理。");

  progress("正在准备九夏助手");
  const template = await templatesApi(host).create("quick_template_" + key, {
    namespace: "jiuxia", name: "assistant_" + key, title: "九夏助手 · " + endpoint.slice(0, 80),
    description: "", icon: "", tags: [], deprecated: false, endpoint_name: endpoint,
    model_overrides: null, window: null, overrides: null, max_iterations: -1, communication_timeout: 300,
    system_prompt: "你是九夏助手。根据用户的需求给出清晰、准确的回答。没有实际执行的操作请明确说明。",
    available_members: [{ namespace: "ghrah", name: "core", member: "ghrah.core.conversation",
      type: "operation", version: "0.1.0", ability_type: "external" }],
  }, signal);
  const agent = await api.call("project-agent-create", {
    project_id, request_id: "quick_agent_" + key, name: "九夏助手",
    template_id: template.template_id, template_revision: template.revision,
    abilities: template.available_members,
  }, signal);
  const agent_id = field(agent, "agent_id");
  progress("正在连接对话");
  const { room_id } = room(await api.call("room-create", {
    project_id, request_id: "quick_room_" + key, name: "日常对话 · " + endpoint.slice(0, 80),
  }, signal));
  const chat = await api.room(project_id, room_id, signal);
  if (chat.archived) throw new ChatIssue("日常对话已归档，请在项目中恢复后重试。");
  const members = await api.roomMembers(project_id, room_id, null, signal);
  if (!members.items.length && chat.revision === 0) {
    await api.call("room-member-add", { project_id, room_id, agent_id, expected_revision: chat.revision }, signal);
  } else if (!members.items.some((item) => item.agent_id === agent_id && !item.archived)) {
    throw new ChatIssue("九夏助手已不在此对话中，请在 Room 详情中检查成员。");
  }
  progress("正在启动九夏助手");
  const started = await api.call("project-agent-start", { project_id, agent_id }, signal);
  if (field(started, "phase") !== "ready") throw new ChatIssue("助手还未就绪，请稍后重试。");
  return { current, chat, agent_id };
}

export class ChatIssue extends Error {}
