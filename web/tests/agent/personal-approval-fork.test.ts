// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ObserverHost } from "@ghrah/observer-web/host";
import { createSSRApp, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { shouldAutoApproveTool, shouldAutoRunDesktopPlan } from "../../src/personal-approval.ts";
import { formatRelativeAge } from "../../src/personal-chat.ts";
import { chatList, forkedChat, newId } from "../../src/personal-data.ts";
import { usePersonalDirectories } from "../../src/personal-directories.ts";
import type { ApprovalInput } from "../../src/room/human-input-data.ts";

const safeSteps = [{ risk: "write" as const }, { risk: "read" as const }];
const destructiveSteps = [{ risk: "destructive" as const }];

const newWrite: ApprovalInput = {
  kind: "workspace_write",
  request_id: "r1",
  expires_at: 9999999999,
  file_path: "/work/a.md",
  bytes: 10,
  overwrite: false,
  preview: "hello",
  truncated: false,
};

const overwriteWrite: ApprovalInput = { ...newWrite, request_id: "r2", overwrite: true };

const shellReq: ApprovalInput = {
  kind: "workspace_shell",
  request_id: "r3",
  expires_at: 9999999999,
  command: "ls -la",
  cwd: "/work",
  read_roots: ["/work"],
  write_roots: ["/work"],
  timeout_ms: 10000,
};

test("三档审批模式对桌面操作与工作区工具按风险分级生效", () => {
  assert.equal(shouldAutoRunDesktopPlan("ask", safeSteps), false);
  assert.equal(shouldAutoRunDesktopPlan("smart", safeSteps), true);
  assert.equal(shouldAutoRunDesktopPlan("smart", destructiveSteps), false);
  assert.equal(shouldAutoRunDesktopPlan("full", destructiveSteps), true);

  assert.equal(shouldAutoApproveTool("ask", newWrite), false);
  assert.equal(shouldAutoApproveTool("smart", newWrite), true);
  assert.equal(shouldAutoApproveTool("smart", overwriteWrite), false);
  assert.equal(shouldAutoApproveTool("smart", shellReq), false);
  assert.equal(shouldAutoApproveTool("full", overwriteWrite), true);
  assert.equal(shouldAutoApproveTool("full", shellReq), true);
});

test("分叉会话和列表解码保留 agent_id、branch_id 与 forked 标记", () => {
  const row = {
    chat_id: newId(),
    project_id: newId(),
    room_id: newId(),
    agent_id: newId(),
    branch_id: newId(),
    title: "测试对话（分叉）",
    endpoint: "glm-5.3",
    revision: 0,
    archived: false,
    forked: true,
  };
  const decoded = forkedChat(row);
  assert.equal(decoded.forked, true);
  assert.equal(decoded.branch_id, row.branch_id);

  const page = chatList({ name: "小九", items: [row], next_before: null, fork_enabled: true });
  assert.equal(page.fork, true);
  assert.equal(page.items[0]?.forked, true);
});

test("会话列表解码 running 与 updated_at，并正确格式化相对时间", () => {
  const row = {
    chat_id: newId(),
    project_id: newId(),
    room_id: newId(),
    title: "实时状态会话",
    endpoint: "glm-5.3",
    revision: 1,
    archived: false,
    running: true,
    updated_at: "2026-12-30T08:00:00Z",
  };
  const page = chatList({ name: "小九", items: [row], next_before: null });
  assert.equal(page.items[0]?.running, true);
  assert.equal(page.items[0]?.updated_at, "2026-12-30T08:00:00Z");

  const base = Date.parse("2026-12-30T10:00:00Z");
  assert.equal(formatRelativeAge("2026-12-30T09:59:35Z", base), "刚刚");
  assert.equal(formatRelativeAge("2026-12-30T09:45:00Z", base), "15m");
  assert.equal(formatRelativeAge("2026-12-30T07:00:00Z", base), "3h");
  assert.equal(formatRelativeAge("2026-12-15T10:00:00Z", base), "15d");
  assert.equal(formatRelativeAge(null, base), "");
});

test("顶部项目条仅保留选择项目入口，不再显示此计算机", async () => {
  const html = await renderToString(createSSRApp({
    setup() {
      const folders = usePersonalDirectories({} as ObserverHost, ref(null), ref(false), () => {});
      return () => folders.statusBar(false);
    },
  }));
  assert.match(html, /选择项目/);
  assert.doesNotMatch(html, /此计算机/);
});
