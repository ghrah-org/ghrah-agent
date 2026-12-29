import type { AgentRuntimeSummary, AgentWorkspaceStatus, ProjectAgent } from "./api.ts";

/** Agent 并发槽位配置；与 project-agent-get 的 execution_policy 对应。 */
export interface AgentExecutionPolicy {
  configured_slots: number | null;
  effective_slots: number;
  default_slots: number;
  max_slots: number;
  revision: number;
}

/** Agent 详情；runtime 来自管理快照，workspace 只在有权限时补齐。 */
export interface AgentDetail extends ProjectAgent {
  core: {
    config_revision: number;
    model_endpoint: string | null;
    model_options?: Record<string, unknown>;
    endpoint_profile?: Record<string, unknown> | null;
    system_prompt: string;
    execution_policy?: AgentExecutionPolicy;
  } | null;
  runtime: AgentRuntimeSummary & {
    instance_id?: string | null;
    error?: string | null;
    busy: boolean | null;
    executing_branch_id?: string | null;
    occupied_slots?: number | null;
    turn_slots?: number | null;
    wait_reason?: string | null;
    active_turns?: unknown[];
    suspended_turns?: unknown[];
    details?: { config_revision?: number };
  };
  workspace: AgentWorkspaceStatus;
}
