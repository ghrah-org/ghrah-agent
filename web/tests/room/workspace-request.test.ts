import assert from "node:assert/strict";
import test from "node:test";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { isHumanInput } from "../../src/room/human-input-data.ts";
import { WorkspaceApproval } from "../../src/room/workspace-approval.ts";

const legacy = {
  kind: "workspace_write", request_id: "r1", expires_at: 12345, file_path: "report.txt",
  bytes: 4, preview: "test", truncated: false, overwrite: true,
};

test("写入申请分开显示宿主限制和不受信的模型理由，兼容原审批", async () => {
  const request = { ...legacy, reason: "覆盖需要确认", request_reason: "<b>更新报告</b>" };
  assert.ok(isHumanInput(legacy));
  assert.ok(isHumanInput(request));
  assert.equal(isHumanInput({ ...request, reason: undefined }), false);
  assert.equal(isHumanInput({ ...request, request_reason: "  " }), false);
  const render = (value: object) => renderToString(createSSRApp(WorkspaceApproval, {
    request: value, canRespond: true, respond: async () => {},
  }));
  const html = await render(request);
  assert.match(html, /Workspace 限制.*覆盖需要确认/);
  assert.match(html, /Agent 申请理由.*&lt;b&gt;更新报告&lt;\/b&gt;/);
  assert.match(html, /允许本次写入/);
  assert.match(await render(legacy), /批准写入/);
});

test("外部操作申请校验来源、影响和理由，以纯文本展示", async () => {
  const request = {
    kind: "operation_request", request_id: "r2", expires_at: 12345,
    principal: "metrics", operation: "lab.metrics@1.1.0/save", effects: ["notes:write"],
    target: "周报", impact: "<b>覆盖</b>", reason: "已发布", request_reason: "更新数据",
  };
  assert.ok(isHumanInput(request));
  for (const invalid of [{ principal: "" }, { target: " " }, { impact: 5 }, { reason: null },
    { request_reason: undefined }, { operation: "" }, { effects: [false] }]) {
    assert.equal(isHumanInput({ ...request, ...invalid }), false);
  }
  const html = await renderToString(createSSRApp(WorkspaceApproval, {
    request, canRespond: true, respond: async () => {},
  }));
  assert.match(html, /lab.metrics@1.1.0\/save.*notes:write.*周报.*&lt;b&gt;覆盖&lt;\/b&gt;/);
  assert.match(html, /宿主限制.*已发布.*Agent 申请理由.*更新数据/);
  assert.match(html, /允许本次执行.*拒绝执行/);
});

test("单次 Shell 审批展示原始命令、工作目录、读写范围和禁网限制", async () => {
  const request = { kind: "workspace_shell", request_id: "cmd", expires_at: 12345,
    command: "printf '<hello>'", cwd: "/work/sub", read_roots: ["/work"], write_roots: [], timeout_ms: 300000 };
  assert.ok(isHumanInput(request));
  const render = (write_roots: string[], canRespond: boolean) => renderToString(createSSRApp(WorkspaceApproval,
    { request: { ...request, write_roots }, canRespond, respond: async () => {} }));
  const readonly = await render([], true);
  assert.match(readonly, /&lt;hello&gt;.*工作目录.*\/work\/sub.*读取范围.*\/work.*可写范围.*无.*禁用网络.*300 秒.*仅本次有效/);
  assert.match(readonly, /批准执行.*拒绝执行/);
  assert.doesNotMatch(readonly, /删除文件/);
  const archived = await render(["/work"], false);
  assert.match(archived, /修改或删除文件/);
  assert.doesNotMatch(archived, /批准执行|拒绝执行/);
});

test("临时目录授权显示额外权限与申请理由，拒绝缺少宿主范围的申请", async () => {
  const request = { kind: "workspace_shell", request_id: "cmd", expires_at: 12345,
    command: "cat /data/test", cwd: "/work", read_roots: ["/work", "/data"], write_roots: ["/work"],
    timeout_ms: 300000, reason: "本次额外只读访问 /data", request_reason: "统计 <日志>" };
  assert.ok(isHumanInput(request));
  assert.equal(isHumanInput({ ...request, reason: undefined }), false);
  assert.equal(isHumanInput({ ...request, request_reason: " " }), false);
  const html = await renderToString(createSSRApp(WorkspaceApproval, {
    request, canRespond: true, respond: async () => {},
  }));
  assert.match(html, /临时访问额外目录.*额外只读访问.*Agent 申请理由.*统计 &lt;日志&gt;.*允许本次执行/);
});
