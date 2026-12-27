import assert from "node:assert/strict";
import test from "node:test";
import type { ObserverHost } from "@ghrah/observer-web/host";
import type { AgentAbility } from "../../src/agent-manager-client.ts";
import { managementApi, type AgentWorkspaceConfig, type FileMode, type Workspace } from "../../src/api.ts";
import {
  changeFileAccess, directoryProblem, fileChanges, fileDraft, fileGrants, filePermissions, relativePath,
} from "../../src/workspace-file-policy.ts";

function mount(id: string, patch: Partial<Workspace> = {}): Workspace {
  return {
    project_id: "project", workspace_id: id, path: "/work/" + id, name: id, available: true,
    read_only: false, direct_create: false, is_default: id === "A", ...patch,
  };
}

const mounts = [mount("A"), mount("B"), mount("C", {read_only: true}), mount("D", {available: false})];
const member = { package: "ghrah.fs", version: "0.4.0", member: "read_file" };
const legacy: AgentWorkspaceConfig = {
  revision: 7, override: null, read_roots: ["/work/A/src"], write_roots: [],
  current: null, next_start: "/work/A", problem: null,
  can_attach: false, file_members: [member], file_policy: null,
};

test("未启用时保留旧读根与空授权，预选默认项不产生写入", () => {
  const draft = fileDraft(legacy, mounts);
  assert.equal(draft.file_policy.mode, "workspace_write");
  assert.deepEqual(draft.override, { workspace_id: "A", subpath: "." });
  assert.equal(legacy.file_policy, null);
  assert.deepEqual(legacy.read_roots, ["/work/A/src"]);
  assert.deepEqual(legacy.write_roots, []);
  assert.equal(fileDraft(legacy, []).override, null);
  assert.equal(filePermissions(fileDraft(legacy, []).file_policy, []).outside, "禁止");
  assert.match(fileChanges(legacy, draft, mounts).join(" "), /工作区外.*只读/);
});

test("四档预览遵守只读挂载、禁止行和区外规则", () => {
  const matrix: [FileMode, string, string][] = [
    ["workspace_read", "只读", "禁止"], ["read_only", "只读", "只读"],
    ["workspace_write", "读写", "只读"], ["full_access", "读写", "读写"],
  ];
  for (const [mode, within, outside] of matrix) {
    const initial = fileDraft(legacy, mounts);
    initial.file_policy.mode = mode;
    const draft = changeFileAccess(initial, mounts, "C", "inherit");
    const { scope } = filePermissions(draft.file_policy, mounts);
    assert.deepEqual(mounts.map(scope), [within, outside, "只读", "不可用"]);
    const denied = changeFileAccess(draft, mounts, "B", "deny");
    const limited = changeFileAccess(draft, mounts, "A", "read");
    assert.equal(filePermissions(denied.file_policy, mounts).scope(mounts[1]!), "禁止");
    assert.equal(filePermissions(limited.file_policy, mounts).scope(mounts[0]!), "只读");
  }
});

test("移出恢复区外权限，清空停用；同 ID 的档位更新不会改写旧快照", () => {
  const initial = fileDraft(legacy, mounts);
  initial.file_policy.mode = "full_access";
  const denied = changeFileAccess(initial, mounts, "A", "deny");
  assert.equal(denied.override, null);
  assert.equal(filePermissions(denied.file_policy, mounts).outside, "禁止");
  assert.equal(directoryProblem(denied, mounts), "");
  assert.equal(initial.file_policy.workspaces[0]?.access, "inherit");
  const b = changeFileAccess(denied, mounts, "B", "inherit");
  assert.equal(b.override?.workspace_id, "B");
  const removed = changeFileAccess(b, mounts, "A", null);
  const changes = fileChanges({ ...legacy, file_policy: b.file_policy }, removed, mounts);
  assert.match(changes.join(" "), /A.*禁止 → 读写/);
  assert.equal(changeFileAccess(removed, mounts, "B", null).override, null);
});

test("挂载身份变更保留旧行且不沿绝对路径选择新目录，非法子路径须拒绝", () => {
  const first = fileDraft(legacy, mounts);
  const saved = { ...legacy, ...first };
  const next = [mount("new", { is_default: true, path: "/work/A" })];
  const draft = fileDraft(saved, next);
  assert.equal(draft.override?.workspace_id, "A");
  assert.ok(directoryProblem(draft, next));
  const inactive = filePermissions(draft.file_policy, next);
  assert.equal(inactive.outside, "禁止");
  assert.equal(inactive.scope(next[0]!), "禁止");
  assert.equal(relativePath("one/./two"), "one/two");
  for (const bad of ["a/../b", "/tmp", "C:/data", "x\\file", "a\0b"]) {
    assert.equal(relativePath(bad), null);
  }
});

test("提供方入口只匹配已授权的精确引用，本地键与全名等价", () => {
  const item: AgentAbility = {
    ref: member, kind: "operation", description: "", bind: true, visible: true, available: true,
    problem: null, versions: [], bindings: ["read_file"],
  };
  assert.deepEqual(fileGrants([member], [item]), [member]);
  assert.deepEqual(fileGrants([member], [{ ...item, ref: { ...member, member: "ghrah.fs.read_file" } }]), [member]);
  assert.deepEqual(fileGrants([member], [
    { ...item, bind: false },
    { ...item, kind: "skill" },
    { ...item, ref: { ...member, member: "other.read_file" } },
    { ...item, ref: { ...member, version: "0.2.0" } },
    { ...item, ref: { ...member, package: "fake.fs" } },
  ]), []);
});

test("工作区回执区分旧服务、旧配置和新模式，拒绝异项目、重复和未知限制", async () => {
  const load = async (data: unknown) => {
    const api = managementApi({ request: async () => data } as unknown as ObserverHost);
    return api.agentWorkspace("project", "agent", new AbortController().signal);
  };
  const { file_policy, ...old } = legacy;
  assert.equal((await load(old)).file_policy, undefined);
  assert.equal((await load(legacy)).file_policy, null);
  const policy = fileDraft(legacy, mounts).file_policy;
  const saved = await load({ ...legacy, file_policy: policy, current_workspace_id: "A" });
  assert.deepEqual(saved.file_policy, policy);
  assert.equal(saved.current_workspace_id, "A");
  for (const patch of [
    { agent_id: "other" }, { project_id: "foreign" },
    { file_policy: { ...policy, mode: "unknown" } },
    { file_policy: { ...policy, workspaces: [...policy.workspaces, ...policy.workspaces] } },
    { file_policy: { ...policy, workspaces: [{workspace_id: "A", access: "full"}] } },
  ]) await assert.rejects(load({ ...legacy, ...patch }), TypeError);
});
