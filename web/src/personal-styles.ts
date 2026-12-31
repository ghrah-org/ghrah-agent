// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

export const personalStyles = `
.subject-direct {
  --pc-bg: var(--ghrah-ui-color-surface, light-dark(#ffffff, #17171a));
  --pc-sidebar: light-dark(#f7f7f8, #1d1d21);
  --pc-faint: light-dark(#f3f3f5, #26262b);
  --pc-hover: light-dark(rgba(0,0,0,.045), rgba(255,255,255,.065));
  --pc-active: light-dark(rgba(0,0,0,.07), rgba(255,255,255,.10));
  --pc-line: light-dark(rgba(0,0,0,.08), rgba(255,255,255,.10));
  --pc-line-strong: light-dark(rgba(0,0,0,.13), rgba(255,255,255,.16));
  --pc-ink: light-dark(#18181b, #f4f4f5);
  --pc-muted: light-dark(#6b7280, #a1a1aa);
  --pc-subtle: light-dark(#9ca3af, #71717a);
  --pc-accent: light-dark(#18181b, #f4f4f5);
  --pc-on-accent: light-dark(#ffffff, #18181b);
  --pc-link: light-dark(#2563eb, #60a5fa);
  color-scheme: var(--ghrah-ui-color-scheme, light dark);
  color: var(--pc-ink);
  background: var(--pc-bg); height: 100%; min-width: 0;
  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", system-ui, sans-serif;
  display: grid; grid-template-columns: clamp(204px, 23%, 256px) minmax(0,1fr);
  grid-template-rows: minmax(0,1fr); container-type: size;
  -webkit-font-smoothing: antialiased;
}
.subject-direct * { box-sizing: border-box }
.subject-direct :is(button,textarea,select) {
  font: inherit; color: inherit; border: none; background: transparent; border-radius: 8px;
}
.subject-direct :is(button,select) { cursor: pointer; padding: 6px 10px }
.subject-direct :is(button,select):enabled:hover { background: var(--pc-hover) }
.subject-direct button:disabled { cursor: default }
.subject-direct small { color: var(--pc-muted); font-size: 12.5px }

/* 侧边栏（已固定 / 运行中 / 空闲 三段分组） */
.subject-direct aside {
  background: var(--pc-sidebar); border-inline-end: 1px solid var(--pc-line);
  display: flex; flex-direction: column; gap: 2px; min-height: 0; padding: 12px 8px 10px;
}
.subject-direct .pc-aside-actions { display: flex; flex-direction: column; gap: 2px; padding-bottom: 6px }
.subject-direct .pc-nav-item {
  width: 100%; height: 34px; padding: 0 10px; border-radius: 8px;
  display: flex; align-items: center; gap: 9px; text-align: start;
  font-size: 13.5px; font-weight: 500; color: var(--pc-ink);
}
.subject-direct .pc-nav-item svg { flex: none; color: var(--pc-muted) }
.subject-direct .pc-nav-item:enabled:hover { background: var(--pc-hover) }
.subject-direct .pc-nav-item:enabled:hover svg { color: var(--pc-ink) }
.subject-direct .pc-nav-item[aria-current=page] {
  background: var(--pc-active); font-weight: 550;
  box-shadow: inset 0 0 0 1px var(--pc-line-strong);
}
.subject-direct .pc-nav-item[aria-current=page] svg { color: var(--pc-ink) }
.subject-direct .pc-nav-item:disabled { opacity: .68 }
.subject-direct .pc-archive-toggle {
  padding: 2px 6px; font-size: 12px; color: var(--pc-muted); border-radius: 6px;
}
.subject-direct .pc-archive-toggle:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct nav { overflow: auto; flex: 1; display: flex; flex-direction: column; gap: 10px; padding-top: 4px }
.subject-direct .pc-sidebar-group { display: flex; flex-direction: column; gap: 1px }
.subject-direct .pc-group-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 2px 6px 3px 10px; min-height: 24px;
}
.subject-direct .pc-group-label { font-size: 12px; color: var(--pc-subtle); font-weight: 500 }
.subject-direct .pc-group-toggle {
  display: inline-flex; align-items: center; gap: 5px; padding: 2px 6px; margin-left: -6px;
  border-radius: 6px; font-size: 12px; font-weight: 500; color: var(--pc-subtle);
}
.subject-direct .pc-group-toggle:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-group-count {
  min-width: 17px; height: 17px; padding: 0 5px; border-radius: 99px;
  background: var(--pc-faint); color: var(--pc-muted); font-size: 11px; font-weight: 550;
  display: inline-flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums;
}
.subject-direct .pc-group-count.is-running {
  background: var(--pc-ink); color: var(--pc-on-accent);
}
.subject-direct .pc-chevron { transition: transform .14s ease; opacity: .75 }
.subject-direct .pc-chevron.is-open { transform: rotate(90deg) }
.subject-direct .pc-group-filter {
  width: 24px; height: 24px; padding: 0; border-radius: 6px; color: var(--pc-subtle);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-group-filter:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-group-empty { display: block; padding: 4px 10px 6px; font-size: 12px; color: var(--pc-subtle) }
.subject-direct .pc-chat-row {
  display: flex; align-items: center; gap: 2px; height: 34px; padding: 0 5px 0 10px;
  border-radius: 8px; transition: background-color .12s ease;
}
.subject-direct .pc-chat-row:hover,
.subject-direct .pc-chat-row.is-menu-open { background: var(--pc-hover) }
.subject-direct .pc-chat-row.is-current { background: var(--pc-active) }
.subject-direct .pc-chat-row.is-renaming { padding: 0 6px }
.subject-direct .pc-chat-rename-input {
  width: 100%; height: 26px; padding: 0 7px; border-radius: 6px; font: inherit; font-size: 13px;
  color: var(--pc-ink); background: var(--pc-bg); border: 1.5px solid var(--pc-link); outline: none;
}
.subject-direct .pc-chat-main {
  flex: 1; min-width: 0; height: 100%; padding: 0; border-radius: 0;
  display: flex; align-items: center; gap: 7px; text-align: start; font-size: 13.5px; color: var(--pc-ink);
}
.subject-direct .pc-chat-main:enabled:hover { background: transparent }
.subject-direct .pc-chat-row.is-current .pc-chat-title { font-weight: 500 }
.subject-direct .pc-chat-row.is-unread .pc-chat-title { font-weight: 600 }
.subject-direct .pc-chat-status { flex: none; display: inline-flex; align-items: center; justify-content: center }
.subject-direct .pc-chat-running { color: var(--pc-ink) }
.subject-direct .pc-chat-done { color: var(--pc-muted) }
.subject-direct .pc-chat-unread-dot {
  flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--pc-link);
}
.subject-direct .pc-chat-title {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-chat-age {
  flex: none; padding-inline-end: 5px; font-size: 12px; color: var(--pc-subtle);
  font-variant-numeric: tabular-nums;
}
.subject-direct .pc-row-actions {
  flex: none; display: none; align-items: center; gap: 2px;
}
.subject-direct .pc-chat-row:is(:hover, :focus-within, .is-menu-open) .pc-chat-age { display: none }
.subject-direct .pc-chat-row:is(:hover, :focus-within, .is-menu-open) .pc-row-actions { display: inline-flex }
.subject-direct .pc-row-action {
  width: 24px; height: 24px; padding: 0; border-radius: 6px; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
  transition: color .12s ease, background-color .12s ease;
}
.subject-direct .pc-row-action:enabled:hover { color: var(--pc-ink); background: var(--pc-active) }
.subject-direct .pc-row-action:disabled { opacity: .38 }
.subject-direct .pc-sidebar-toast {
  margin: 2px 4px 4px; padding: 5px 9px; border-radius: 7px; font-size: 12px;
  color: var(--pc-ink); background: var(--pc-faint); border: 1px solid var(--pc-line);
}
.subject-direct .pc-load-more {
  width: 100%; height: 30px; padding: 0 10px; text-align: start;
  font-size: 12.5px; color: var(--pc-muted); border-radius: 8px;
}
.subject-direct .pc-load-more:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-aside-foot {
  margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--pc-line);
}

/* 侧边栏对话右键 / 更多浮层菜单（对标图 2 分组菜单 + 子菜单） */
.subject-direct .pc-row-menu, .subject-direct .pc-row-submenu {
  width: 204px; padding: 5px; border-radius: 12px;
  background: var(--pc-bg); border: 1px solid var(--pc-line-strong);
  box-shadow: 0 12px 32px rgba(0,0,0,.15), 0 2px 8px rgba(0,0,0,.06);
  display: flex; flex-direction: column; gap: 1px;
}
.subject-direct .pc-row-menu { position: fixed; z-index: 60 }
.subject-direct .pc-row-menu-subwrap { position: relative }
.subject-direct .pc-row-submenu {
  position: absolute; top: -5px; left: calc(100% + 5px); width: 168px; z-index: 62;
}
.subject-direct .pc-row-menu-item {
  width: 100%; height: 30px; padding: 0 10px; border-radius: 7px;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  font-size: 13.5px; color: var(--pc-ink); text-align: start; white-space: nowrap;
}
.subject-direct .pc-row-menu-item:enabled:hover,
.subject-direct .pc-row-menu-item.is-open {
  background: #007aff; color: #ffffff;
}
.subject-direct .pc-row-menu-item:enabled:hover .pc-row-menu-kbd,
.subject-direct .pc-row-menu-item.is-open .pc-row-menu-kbd { color: rgba(255,255,255,.84) }
.subject-direct .pc-row-menu-item.is-danger { color: light-dark(#dc2626, #f87171) }
.subject-direct .pc-row-menu-item.is-danger:enabled:hover { background: #dc2626; color: #ffffff }
.subject-direct .pc-row-menu-item:disabled { opacity: .4 }
.subject-direct .pc-row-menu-kbd {
  font-size: 11.5px; color: var(--pc-subtle); letter-spacing: .03em; font-variant-numeric: tabular-nums;
}
.subject-direct .pc-row-menu-sep { height: 1px; margin: 4px 6px; background: var(--pc-line) }
.subject-direct dialog.pc-delete-dialog { width: min(380px, 92%); padding: 20px 22px }
.subject-direct dialog.pc-delete-dialog strong { display: block; font-size: 15.5px; margin-bottom: 8px }
.subject-direct dialog.pc-delete-dialog p { margin: 0 0 16px; font-size: 13.5px; color: var(--pc-muted); line-height: 1.55 }
.subject-direct dialog.pc-delete-dialog footer { display: flex; justify-content: flex-end; gap: 8px }
.subject-direct .pc-delete-confirm {
  height: 34px; padding: 0 16px; border-radius: 99px; font-size: 13px; font-weight: 550;
  background: #dc2626; color: #ffffff;
}
.subject-direct .pc-delete-confirm:enabled:hover { background: #b91c1c; color: #ffffff }

/* 主区与分屏容器 */
.subject-direct .pc-workspace-panes {
  min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
.subject-direct .pc-workspace-panes.is-split {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}
.subject-direct .pc-main {
  min-height: 0; min-width: 0; display: grid; grid-template-rows: auto minmax(0,1fr) auto;
  grid-template-columns: minmax(0,1fr); background: var(--pc-bg);
}
.subject-direct .pc-main.is-skills { grid-template-rows: minmax(0,1fr) }
.subject-direct .pc-split-pane {
  min-height: 0; min-width: 0; display: grid; grid-template-rows: auto minmax(0, 1fr);
  border-inline-start: 1px solid var(--pc-line); background: var(--pc-bg);
}
.subject-direct .pc-split-head {
  display: flex; align-items: center; gap: 8px; height: 48px; padding: 0 14px;
  border-bottom: 1px solid var(--pc-line); background: var(--pc-sidebar);
}
.subject-direct .pc-split-tag {
  flex: none; padding: 1px 7px; border-radius: 99px; font-size: 11px; font-weight: 550;
  background: var(--pc-faint); border: 1px solid var(--pc-line); color: var(--pc-muted);
}
.subject-direct .pc-split-action {
  flex: none; height: 28px; padding: 0 9px; border-radius: 7px; font-size: 12.5px; color: var(--pc-muted);
  display: inline-flex; align-items: center; gap: 5px;
}
.subject-direct .pc-split-action:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-split-close {
  flex: none; width: 28px; height: 28px; padding: 0; border-radius: 7px; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-split-close:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-split-width { width: min(640px, 92%) }
.subject-direct header {
  display: flex; align-items: center; gap: 9px; height: 48px; padding: 0 20px;
  border-bottom: 1px solid var(--pc-line);
}
.subject-direct .pc-header-title {
  flex: 1; min-width: 0; font-size: 14px; font-weight: 550; color: var(--pc-ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct strong { flex: none; font-size: 14.5px; font-weight: 600 }
.subject-direct .pc-avatar {
  display: block; width: 28px; height: 28px; flex: none; object-fit: contain;
  filter: drop-shadow(0 1px 1px rgba(87, 34, 51, .14));
}
.subject-direct header .pc-avatar { width: 25px; height: 25px }
.subject-direct .pc-options { margin-inline-start: auto; flex: none }
.subject-direct .pc-options > button {
  height: 30px; min-width: 30px; padding: 0 8px; border-radius: 8px; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-options > button:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct dialog {
  width: min(400px,92%); padding: 22px; border: 1px solid var(--pc-line-strong); border-radius: 14px;
  color: inherit; background: var(--pc-bg); box-shadow: 0 18px 50px rgba(0,0,0,.14);
}
.subject-direct .pc-place {
  flex: none; max-width: 40%; background: var(--pc-faint); border-radius: 6px;
  padding: 3px 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}

/* 文件卡、审批卡与桌面操作计划卡 */
.subject-direct .pc-file, .subject-direct .room-human-input {
  margin: 10px 0 14px 36px; padding: 12px 14px; border: 1px solid var(--pc-line-strong);
  border-radius: 12px; background: var(--pc-bg); overflow-wrap: anywhere;
  box-shadow: 0 1px 3px rgba(0,0,0,.03);
}
.subject-direct .pc-file {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; text-align: start;
  width: min(340px,calc(100% - 36px));
}
.subject-direct .pc-file small { display: block }
.subject-direct .pc-file > span:last-child { flex: none; color: var(--pc-link); font-size: 13px }
.subject-direct .room-human-input p { margin: 6px 0 }
.subject-direct .room-human-input button {
  background: var(--pc-bg); border: 1px solid var(--pc-line-strong); margin-inline-end: 8px;
}
.subject-direct .room-human-input fieldset { min-width: 0; padding: 0; margin: 0 0 12px; border: 0 }
.subject-direct .room-human-input legend { font-weight: 600; margin-bottom: 6px; max-width: 100%; font-size: 13.5px }
.subject-direct .room-human-input label { display: flex; align-items: baseline; gap: 8px; padding: 4px 0; cursor: pointer }
.subject-direct .room-human-input small { display: block }
.subject-direct .room-human-input input { accent-color: var(--pc-accent) }
.subject-direct .room-human-input :is(textarea,input[type=text]) {
  min-width: 0; width: 100%; font: inherit; color: inherit; background: var(--pc-bg); padding: 8px 10px;
  border: 1px solid var(--pc-line-strong); border-radius: 8px; outline: none; resize: vertical;
}
.subject-direct .room-human-input :is(textarea,input[type=text]):focus { border-color: var(--pc-ink) }
.subject-direct .room-human-input input[type=text] { flex: 1 }
.subject-direct .room-human-input button[type=submit] { background: var(--pc-accent); border-color: var(--pc-accent); color: var(--pc-on-accent) }
.subject-direct .room-human-input button[type=submit]:enabled:hover { background: var(--pc-accent); color: var(--pc-on-accent); opacity: .88 }
.subject-direct .room-human-input button[type=submit]:disabled { opacity: .45 }
.subject-direct .pc-context-tag { display: block; margin-top: 4px; font-size: 11.5px; color: var(--pc-muted) }
.subject-direct .pc-desktop-plan {
  margin: 8px 0 14px 36px; padding: 12px 14px; border: 1px solid var(--pc-line-strong);
  border-radius: 12px; background: var(--pc-bg); overflow-wrap: anywhere;
  box-shadow: 0 1px 4px rgba(0,0,0,.03);
}
.subject-direct .pc-desktop-plan.is-executed { background: var(--pc-sidebar) }
.subject-direct .pc-desktop-plan.is-failed { border-color: color-mix(in srgb, var(--color-danger, #dc2626), var(--pc-line) 50%) }
.subject-direct .pc-desktop-plan-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap }
.subject-direct .pc-desktop-plan-head strong { flex: 1; min-width: 0; font-size: 13.5px; font-weight: 600 }
.subject-direct .pc-desktop-plan-status {
  flex: none; padding: 2px 8px; border-radius: 99px; background: var(--pc-faint);
  color: var(--pc-muted); font-size: 12px;
}
.subject-direct .pc-desktop-plan-toggle { padding: 2px 8px; font-size: 12.5px; color: var(--pc-muted) }
.subject-direct .pc-desktop-plan-toggle:enabled:hover { color: var(--pc-ink) }
.subject-direct .pc-desktop-plan-steps {
  list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 6px;
}
.subject-direct .pc-desktop-step {
  display: flex; align-items: flex-start; gap: 10px; padding: 8px 10px;
  border-radius: 8px; background: var(--pc-sidebar); border: 1px solid var(--pc-line);
}
.subject-direct .pc-desktop-step-main { flex: 1; min-width: 0; display: grid; gap: 2px }
.subject-direct .pc-desktop-step-title { font-weight: 500; font-size: 13px }
.subject-direct .pc-desktop-step-args {
  font: 12px/1.5 ui-monospace, SFMono-Regular, monospace; color: var(--pc-muted); overflow-wrap: anywhere;
}
.subject-direct .pc-desktop-step-text summary { cursor: pointer; color: var(--pc-muted); font-size: 12.5px }
.subject-direct .pc-desktop-step-text pre {
  margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--pc-bg);
  border: 1px solid var(--pc-line); white-space: pre-wrap; max-height: 180px; overflow: auto;
  font: 12.5px/1.55 ui-monospace, SFMono-Regular, monospace;
}
.subject-direct .pc-desktop-risk { color: var(--color-danger, #dc2626); font-weight: 500 }
.subject-direct .pc-desktop-step-btn {
  flex: none; padding: 4px 10px; font-size: 12.5px; background: var(--pc-bg);
  border: 1px solid var(--pc-line-strong);
}
.subject-direct .pc-desktop-plan-actions {
  margin-top: 10px; display: flex; gap: 8px; justify-content: flex-start; flex-wrap: wrap;
}
.subject-direct .pc-desktop-plan-actions button { height: 30px; padding: 0 12px; font-size: 13px; border-radius: 8px }
.subject-direct .pc-desktop-plan-actions button:not(.pc-send) {
  background: var(--pc-bg); border: 1px solid var(--pc-line-strong); color: var(--pc-ink);
}

/* 技能全页目录（右侧主区双列卡片，对标 Codex 目录） */
.subject-direct .pc-skills-page {
  height: 100%; overflow-y: auto; background: var(--pc-bg);
}
.subject-direct .pc-skills-inner {
  width: min(920px, 92%); margin: 0 auto; padding: 22px 0 36px;
}
.subject-direct .pc-skills-topbar {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  flex-wrap: wrap; margin-bottom: 16px;
}
.subject-direct .pc-skills-topbar h1 {
  margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -.02em; color: var(--pc-ink);
}
.subject-direct .pc-skills-controls { display: flex; align-items: center; gap: 8px }
.subject-direct .pc-skills-search {
  display: inline-flex; align-items: center; gap: 8px; height: 36px;
  width: min(250px, 44vw); padding: 0 13px; border-radius: 99px;
  border: 1px solid var(--pc-line-strong); background: var(--pc-bg); color: var(--pc-muted);
  transition: border-color .14s ease;
}
.subject-direct .pc-skills-search:focus-within { border-color: var(--pc-ink); color: var(--pc-ink) }
.subject-direct .pc-skills-search input {
  width: 100%; min-width: 0; border: none; outline: none; background: transparent;
  font: inherit; font-size: 13.5px; color: var(--pc-ink);
}
.subject-direct .pc-skills-search input::placeholder { color: var(--pc-subtle) }
.subject-direct .pc-skills-refresh {
  width: 34px; height: 34px; padding: 0; border-radius: 50%; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-skills-refresh:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-skills-tabs-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px 14px;
  flex-wrap: wrap; margin-bottom: 18px;
}
.subject-direct .pc-skills-tabs { display: inline-flex; align-items: center; gap: 4px }
.subject-direct .pc-skills-tab {
  height: 32px; padding: 0 14px; border-radius: 99px; font-size: 13.5px;
  color: var(--pc-muted); font-weight: 500;
}
.subject-direct .pc-skills-tab:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-skills-tab.is-active {
  background: var(--pc-faint); color: var(--pc-ink); font-weight: 600;
}
.subject-direct .pc-skills-tab.is-active:enabled:hover { background: var(--pc-faint) }
.subject-direct .pc-skills-summary { font-size: 12px; color: var(--pc-subtle) }
.subject-direct .pc-skill-status {
  margin-bottom: 14px; padding: 8px 12px; border-radius: 9px;
  background: var(--pc-sidebar); border: 1px solid var(--pc-line);
  font-size: 13px; color: var(--pc-muted);
}
.subject-direct .pc-skill-error {
  margin-bottom: 16px; padding: 10px 14px; border-radius: 10px;
  background: light-dark(#fef2f2, rgba(220,38,38,.12));
  border: 1px solid light-dark(#fecaca, rgba(220,38,38,.3));
  color: light-dark(#b91c1c, #fca5a5); font-size: 13px;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.subject-direct .pc-skill-error button { padding: 3px 10px; border-radius: 6px; text-decoration: underline }
.subject-direct .pc-skills-empty {
  padding: 40px 16px; text-align: center; color: var(--pc-subtle); font-size: 13.5px;
}
.subject-direct .pc-skills-group { margin-bottom: 26px }
.subject-direct .pc-skills-group h2 {
  margin: 0 0 12px; font-size: 14px; font-weight: 600; color: var(--pc-ink);
  display: inline-flex; align-items: center; gap: 5px;
}
.subject-direct .pc-skills-group h2 span { color: var(--pc-subtle); font-weight: 400 }
.subject-direct .pc-skills-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 22px;
}
.subject-direct .pc-skill-card {
  display: flex; align-items: center; gap: 13px; padding: 11px 12px;
  border-radius: 14px; transition: background-color .14s ease; min-width: 0;
}
.subject-direct .pc-skill-card:hover { background: var(--pc-faint) }
.subject-direct .pc-skill-tile {
  width: 42px; height: 42px; border-radius: 11px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--pc-line);
}
.subject-direct .pc-skill-tile.is-tone-0 { background: light-dark(#eff6ff, rgba(59,130,246,.16)); color: light-dark(#2563eb, #93c5fd) }
.subject-direct .pc-skill-tile.is-tone-1 { background: light-dark(#ecfdf5, rgba(16,185,129,.16)); color: light-dark(#059669, #6ee7b7) }
.subject-direct .pc-skill-tile.is-tone-2 { background: light-dark(#fffbeb, rgba(245,158,11,.16)); color: light-dark(#d97706, #fcd34d) }
.subject-direct .pc-skill-tile.is-tone-3 { background: light-dark(#f5f3ff, rgba(139,92,246,.16)); color: light-dark(#7c3aed, #c4b5fd) }
.subject-direct .pc-skill-tile.is-tone-4 { background: light-dark(#fff1f2, rgba(244,63,94,.16)); color: light-dark(#e11d48, #fda4af) }
.subject-direct .pc-skill-tile.is-tone-5 { background: light-dark(#ecfeff, rgba(6,182,212,.16)); color: light-dark(#0891b2, #67e8f9) }
.subject-direct .pc-skill-card-body { flex: 1; min-width: 0; display: grid; gap: 2px }
.subject-direct .pc-skill-card-head { display: flex; align-items: center; gap: 6px; min-width: 0 }
.subject-direct .pc-skill-card-head strong {
  font-size: 14px; font-weight: 550; color: var(--pc-ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-skill-count, .subject-direct .pc-skill-badge {
  flex: none; padding: 1px 6px; border-radius: 99px; font-size: 11px;
  background: var(--pc-faint); color: var(--pc-muted);
}
.subject-direct .pc-skill-card-body p {
  margin: 0; font-size: 12.5px; color: var(--pc-muted); line-height: 1.45;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-skill-card-body small { font-size: 11.5px; color: var(--pc-subtle) }
.subject-direct .pc-skill-menu-wrap { position: relative; flex: none }
.subject-direct .pc-skill-icon-action {
  width: 32px; height: 32px; padding: 0; border-radius: 8px; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-skill-icon-action:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-skill-popover {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 25;
  min-width: 132px; padding: 5px; background: var(--pc-bg);
  border: 1px solid var(--pc-line-strong); border-radius: 11px;
  box-shadow: 0 10px 28px rgba(0,0,0,.13); display: flex; flex-direction: column; gap: 2px;
}
.subject-direct .pc-skill-popover button {
  width: 100%; height: 32px; padding: 0 10px; border-radius: 7px; text-align: start;
  font-size: 13px; color: var(--pc-ink); white-space: nowrap;
}
.subject-direct .pc-skill-popover button.is-danger { color: light-dark(#b91c1c, #fca5a5) }

/* 弹窗通用 */
.subject-direct dialog.pc-preview { width: min(720px,92%); overflow-wrap: anywhere }
.subject-direct .pc-preview pre, .subject-direct .room-human-input pre {
  white-space: pre-wrap; max-height: 54vh; overflow: auto; background: var(--pc-sidebar);
  border: 1px solid var(--pc-line); padding: 14px; border-radius: 10px;
  font: 13px/1.7 ui-monospace, SFMono-Regular, monospace;
}
.subject-direct .pc-preview a { color: var(--pc-link) }
.subject-direct .pc-preview button { margin-inline-start: auto }
.subject-direct dialog::backdrop { background: rgba(0,0,0,.32) }
.subject-direct dialog form { display: grid; gap: 14px; grid-template-columns: minmax(0,1fr) }
.subject-direct dialog input {
  width: 100%; font: inherit; color: inherit; background: var(--pc-bg); padding: 8px 11px;
  border: 1px solid var(--pc-line-strong); border-radius: 8px; outline: none;
}
.subject-direct dialog input:focus { border-color: var(--pc-ink) }
.subject-direct dialog footer button:nth-last-child(2) { margin-inline-start: auto }
.subject-direct dialog button:disabled { opacity: .45 }

/* 空态欢迎页（居中克制） */
.subject-direct .pc-greeting {
  display: flex; flex-direction: column; align-items: center; text-align: center;
  padding: 16px 0 8px;
}
.subject-direct .pc-greeting-art .illustration {
  display: block; width: min(148px, 42vw); height: auto; margin: 0 auto 12px;
}
.subject-direct .pc-greeting-title {
  margin: 0; font-size: 19px; font-weight: 600; letter-spacing: -.01em; color: var(--pc-ink);
}
.subject-direct .pc-greeting-sub {
  margin: 6px 0 16px; font-size: 13.5px; color: var(--pc-muted);
}
.subject-direct .pc-prompts { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px }
.subject-direct .pc-prompts button {
  padding: 6px 13px; border: 1px solid var(--pc-line-strong); border-radius: 99px;
  font-size: 13px; color: var(--pc-ink); background: var(--pc-bg);
}
.subject-direct .pc-prompts button:enabled:hover { background: var(--pc-faint) }

/* 对话流（开放白画布 + 浅灰用户气泡，对标 Codex） */
.subject-direct .pc-earlier { display: block; margin: 0 auto 8px; font-size: 12.5px; color: var(--pc-muted) }
.subject-direct .pc-actions {
  margin: -4px 0 12px 36px; color: var(--pc-subtle); font-size: 12px;
  opacity: .7; transition: opacity .15s ease;
}
.subject-direct .pc-actions:is(:hover, :focus-within) { opacity: 1 }
.subject-direct .pc-actions button { padding: 3px 7px; border-radius: 6px }
.subject-direct .pc-actions button:enabled:hover { color: var(--pc-ink) }
.subject-direct .pc-msg-actions {
  display: flex; align-items: center; gap: 2px; margin: -2px 0 12px 34px;
}
.subject-direct .pc-msg-icon-btn {
  width: 28px; height: 28px; padding: 0; border-radius: 7px; color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
  transition: color .14s ease, background-color .14s ease;
}
.subject-direct .pc-msg-icon-btn:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-msg-icon-btn:disabled { opacity: .4 }
.subject-direct .pc-fork-divider {
  display: flex; align-items: center; gap: 12px; margin: 16px 0 18px;
  color: var(--pc-subtle); font-size: 12px;
}
.subject-direct .pc-fork-divider::before, .subject-direct .pc-fork-divider::after {
  content: ""; flex: 1; height: 1px; background: var(--pc-line);
}
.subject-direct .pc-inherited-turn { opacity: .94 }
.subject-direct .pc-pending { display: block; text-align: right; margin: -6px 4px 12px; font-size: 12px; color: var(--pc-subtle) }
.subject-direct button.pc-jump {
  position: sticky; bottom: 0; align-self: center; z-index: 1; flex: none;
  background: var(--pc-bg); border: 1px solid var(--pc-line-strong); border-radius: 99px;
  box-shadow: 0 2px 10px rgba(0,0,0,.08); font-size: 12.5px; padding: 5px 12px;
}
.subject-direct .pc-history { overflow: auto; overflow-anchor: none; display: flex; flex-direction: column; padding: 20px 0 12px }
.subject-direct .pc-width { width: min(760px, 92%); margin-inline: auto }
.subject-direct .pc-width:has(.pc-greeting) { margin-block: auto }
.subject-direct .pc-greeting .illustration {
  display: block; width: min(176px, 46vw); aspect-ratio: 340 / 208; height: auto; margin: 0 auto 12px;
}
.subject-direct .pc-message { display: flex; margin: 14px 0; gap: 10px; align-items: flex-start }
.subject-direct .pc-bubble {
  padding: 2px 0; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 88%;
  line-height: 1.7; font-size: 14.5px; color: var(--pc-ink);
}
.subject-direct .pc-mine { justify-content: flex-end; margin: 16px 0 10px }
.subject-direct .pc-mine .pc-bubble {
  background: var(--pc-faint); border-radius: 18px; padding: 9px 15px;
  max-width: 78%; font-size: 14.5px; line-height: 1.6;
}
.subject-direct .turn-card.tc-direct {
  min-width: 0; flex: 1; max-width: calc(100% - 36px); line-height: 1.72;
  background: transparent; border-radius: 0; padding: 1px 0 4px;
  font-size: 14.5px; overflow-wrap: anywhere;
}
.tc-direct .tc-reply { margin: 0 }
.tc-direct .markdown-body > :first-child { margin-block-start: 0 }
.tc-direct .markdown-body > :last-child { margin-block-end: 0 }
.tc-direct .tc-progress {
  display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: center;
  font-size: 12.5px; color: var(--pc-muted); font-variant-numeric: tabular-nums;
  margin-bottom: 4px;
}
.tc-direct .tc-current { display: inline-flex; gap: 6px; align-items: center; color: var(--pc-muted) }
.tc-trail, .tc-trail > span { display: inline-flex; align-items: center }
.tc-trail > span + span::before { content: ""; width: 6px; border-top: 1px solid var(--pc-line-strong); margin: 0 2px }
.tc-direct .tc-trail svg { width: 14px; height: 14px }
.tc-trail [data-status="queued"], .tc-trail [data-status="skipped"] { opacity: .45 }
.tc-direct .tc-trail :is([data-status="failed"],[data-status="unknown"]) svg { color: var(--color-danger) }
@container (width < 670px) { .tc-trail { display: none } }
.tc-direct .tc-problem { color: var(--color-danger) }
.tc-direct button.tc-process {
  display: inline-flex; align-items: center; gap: 4px; color: var(--pc-muted);
  padding: 2px 6px; border-radius: 6px; font-size: 12.5px;
}
.tc-direct button.tc-process:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.tc-direct .tc-process span { font-size: 1.15em; line-height: 1; margin-top: -.3em }
.tc-direct .tc-process[aria-expanded="true"] span { transform: rotate(180deg); margin-top: .3em }
.tc-direct .tc-body:not([hidden]) {
  padding: 8px 0 8px 12px; margin: 4px 0 8px; border-inline-start: 2px solid var(--pc-line);
}
.tc-direct .node { grid-template-columns: 18px minmax(0,1fr); gap: 6px; line-height: 1.55 }
.tc-direct .node-rail { position: relative }
.tc-direct .node:not(:last-child) .node-rail::after { content: ""; position: absolute;
  inset: 18px auto -5px 50%; border-left: 1px solid var(--pc-line) }
.tc-direct .node-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px }
.tc-direct .node-main .node-title { color: var(--pc-muted); font: 12.5px ui-monospace, SFMono-Regular, monospace; overflow-wrap: anywhere }
.tc-direct .node-meta { margin-left: auto }
.tc-direct .node-error { width: 100% }
.tc-direct .node-output { width: 100%; margin-top: 4px }
.tc-direct .node-output summary { cursor: pointer; color: var(--pc-muted); font-size: 12px }
.tc-direct .node-output-pre {
  margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--pc-sidebar);
  border: 1px solid var(--pc-line); font: 12px/1.55 ui-monospace, SFMono-Regular, monospace;
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow: auto;
}
.tc-direct .tc-draft.markdown-body > :first-child { margin-block-start: 0 }
.tc-direct .tc-draft.markdown-body > :last-child { margin-block-end: 0 }
.tc-direct .tc-draft.markdown-body > :last-child:not(pre):not(ul):not(ol):not(table)::after,
.tc-direct .tc-draft.markdown-body > :is(ul, ol):last-child > li:last-child:not(:has(> p))::after,
.tc-direct .tc-draft.markdown-body > :is(ul, ol):last-child > li:last-child > p:last-child::after,
.tc-direct .tc-draft.markdown-body > pre:last-child code::after {
  content: ""; display: inline-block; vertical-align: -2px; margin-left: 3px;
  width: 2px; height: 1em; border-radius: 1px; background: var(--pc-ink);
}
.tc-direct .tc-progress ~ :is(.tc-draft,.tc-reply) { padding-top: 2px }

/* 底部输入卡片（对标 Codex 顶部贴合目录条 + 扁平工具栏 + 三档审批权限） */
.subject-direct .pc-bottom { padding: 4px 0 clamp(10px, 1.8vh, 18px) }
.subject-direct .pc-composer-shell { position: relative }
.subject-direct .pc-workspace-strip {
  display: flex; align-items: center; gap: 6px; padding: 7px 12px 17px; margin-bottom: -11px;
  background: var(--pc-sidebar); border: 1px solid var(--pc-line); border-bottom: none;
  border-radius: 16px 16px 0 0; overflow: hidden;
}
.subject-direct .pc-strip-item {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px;
  border-radius: 7px; font-size: 13px; color: var(--pc-muted); min-width: 0; max-width: 60%;
}
.subject-direct .pc-strip-item.is-active { color: var(--pc-ink); font-weight: 500 }
.subject-direct .pc-strip-item:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-strip-item svg, .subject-direct .pc-access { flex: none }
.subject-direct .pc-path {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left;
}
.subject-direct .pc-access {
  padding: 1px 6px; border-radius: 6px; background: var(--pc-bg); border: 1px solid var(--pc-line);
  font-size: 11px; color: var(--pc-muted);
}
.subject-direct .pc-compose {
  position: relative; z-index: 1; padding: 12px 14px 10px; background: var(--pc-bg);
  border: 1px solid var(--pc-line-strong); border-radius: 16px;
  box-shadow: 0 2px 12px rgba(0,0,0,.04);
  transition: border-color .15s ease, box-shadow .15s ease;
}
.subject-direct .pc-compose:focus-within {
  border-color: light-dark(rgba(0,0,0,.24), rgba(255,255,255,.28));
  box-shadow: 0 4px 18px rgba(0,0,0,.06);
}
.subject-direct textarea {
  display: block; width: 100%; outline: none; resize: none;
  font-size: 14.5px; line-height: 1.55; min-height: 26px; max-height: 180px;
  overflow-y: auto; padding: 1px 2px 0; color: var(--pc-ink);
}
.subject-direct textarea::placeholder { color: var(--pc-subtle) }
.subject-direct footer { display: flex; justify-content: space-between; align-items: center; gap: 8px }
.subject-direct .pc-compose footer {
  position: relative; margin-top: 10px; justify-content: space-between; align-items: center; gap: 8px;
}
.subject-direct .pc-compose-left { display: flex; align-items: center; gap: 4px; min-width: 0; flex: 1 }
.subject-direct .pc-compose-right { display: flex; align-items: center; gap: 6px; flex: none }
.subject-direct .pc-add {
  width: 30px; height: 30px; flex: none; padding: 0; border-radius: 8px; border: none;
  color: var(--pc-muted); display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-add:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }

/* 三档审批权限菜单（对标 Codex 权限选择弹层） */
.subject-direct .pc-approval { position: relative; display: flex; align-items: center; flex: none }
.subject-direct .pc-approval-trigger {
  display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 10px;
  border-radius: 99px; font-size: 13px; color: var(--pc-muted); white-space: nowrap;
}
.subject-direct .pc-approval-trigger:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-approval-trigger.is-danger {
  background: light-dark(#f5f0eb, rgba(194,65,12,.18));
  color: light-dark(#9a3412, #fdba74);
  font-weight: 500;
}
.subject-direct .pc-approval-trigger.is-danger:enabled:hover {
  background: light-dark(#efe6dc, rgba(194,65,12,.26));
  color: light-dark(#7c2d12, #fed7aa);
}
.subject-direct .pc-approval-menu {
  position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 24;
  width: min(320px, 84vw); max-height: min(320px, calc(100cqh - 86px)); overflow-y: auto;
  padding: 6px; background: var(--pc-bg); border: 1px solid var(--pc-line-strong);
  border-radius: 14px; box-shadow: 0 12px 34px rgba(0,0,0,.13);
  display: flex; flex-direction: column; gap: 2px;
}
.subject-direct .pc-approval-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 9px 4px; font-size: 12px; color: var(--pc-muted);
}
.subject-direct .pc-approval-opt {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 7px 9px; border-radius: 9px; text-align: start;
}
.subject-direct .pc-approval-opt:enabled:hover { background: var(--pc-hover) }
.subject-direct .pc-approval-opt-text { display: grid; gap: 1px; min-width: 0 }
.subject-direct .pc-approval-opt-text strong { font-size: 13px; font-weight: 550; color: var(--pc-ink) }
.subject-direct .pc-approval-opt-text small { font-size: 11.5px; color: var(--pc-muted); line-height: 1.4 }
.subject-direct .pc-approval-opt.is-danger .pc-approval-opt-text strong,
.subject-direct .pc-approval-opt.is-danger .pc-approval-opt-text small,
.subject-direct .pc-approval-opt.is-danger .pc-approval-check {
  color: light-dark(#9a3412, #fdba74);
}
.subject-direct .pc-approval-check { flex: none; color: var(--pc-ink) }
.subject-direct .pc-approval-foot {
  margin-top: 2px; padding: 6px 9px 2px; border-top: 1px solid var(--pc-line);
  font-size: 11px; color: var(--pc-subtle); line-height: 1.4;
}
.subject-direct .pc-shell-note {
  display: block; margin-top: 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--pc-sidebar); border: 1px solid var(--pc-line);
  color: var(--pc-muted); font-size: 12.5px; line-height: 1.5;
}

/* 选择项目弹窗（对标 Codex 项目名称 + 源文件夹可视浏览） */
.subject-direct dialog.pc-directories {
  width: min(500px, 94%); max-height: min(86dvh, 640px); overflow-y: auto;
  padding: 22px 24px 20px; border-radius: 18px; overflow-wrap: anywhere;
}
.subject-direct .pc-directory-title {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 16px;
}
.subject-direct .pc-directory-title strong { font-size: 17px; font-weight: 600 }
.subject-direct .pc-directory-title button {
  width: 28px; height: 28px; padding: 0; border-radius: 8px; font-size: 19px; line-height: 1;
  color: var(--pc-muted); display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-project-field { display: grid; gap: 7px; margin-top: 14px }
.subject-direct .pc-field-label { font-size: 13px; font-weight: 550; color: var(--pc-ink) }
.subject-direct .pc-project-name-box {
  display: flex; align-items: center; height: 42px; border-radius: 11px;
  border: 1.5px solid var(--pc-line-strong); background: var(--pc-bg); overflow: hidden;
}
.subject-direct .pc-project-name-box:not(.is-placeholder) {
  border-color: var(--pc-link);
}
.subject-direct .pc-project-name-icon {
  width: 42px; height: 100%; flex: none; display: inline-flex; align-items: center; justify-content: center;
  border-inline-end: 1px solid var(--pc-line); color: var(--pc-ink);
}
.subject-direct .pc-project-name-val {
  flex: 1; min-width: 0; padding: 0 12px; font-size: 14px; color: var(--pc-ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-project-name-box.is-placeholder .pc-project-name-val { color: var(--pc-subtle) }
.subject-direct .pc-source-box {
  border: 1px solid var(--pc-line-strong); border-radius: 14px; padding: 14px;
  background: var(--pc-bg);
}
.subject-direct .pc-source-box.is-empty {
  padding: 26px 18px; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; text-align: center;
}
.subject-direct .pc-source-hint { margin: 0; font-size: 14px; color: var(--pc-muted); font-weight: 500 }
.subject-direct .pc-source-add-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 16px;
  border-radius: 99px; background: var(--pc-faint); color: var(--pc-ink);
  font-size: 13.5px; font-weight: 550;
}
.subject-direct .pc-source-add-btn:enabled:hover { background: var(--pc-active) }
.subject-direct .pc-source-current { color: var(--pc-subtle); font-size: 12px; max-width: 100%; overflow-wrap: anywhere }
.subject-direct .pc-source-box.is-picked { display: grid; gap: 10px }
.subject-direct .pc-source-picked-row {
  display: flex; align-items: center; gap: 8px; padding: 9px 11px;
  border-radius: 10px; background: var(--pc-sidebar); border: 1px solid var(--pc-line);
}
.subject-direct .pc-source-picked-row svg { flex: none; color: var(--pc-muted) }
.subject-direct .pc-source-path {
  flex: 1; min-width: 0; font-size: 13px; overflow-wrap: anywhere;
}
.subject-direct .pc-source-change {
  flex: none; padding: 3px 9px; border-radius: 7px; font-size: 12.5px; color: var(--pc-muted);
}
.subject-direct .pc-source-change:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-grant { display: flex; align-items: center; gap: 9px; padding-block: 2px; font-size: 13.5px }
.subject-direct .pc-grant input { width: 16px; height: 16px; margin: 0; accent-color: var(--pc-ink) }
.subject-direct .pc-source-box.is-browsing { padding: 10px; display: grid; gap: 8px }
.subject-direct .pc-browser-bar {
  display: flex; align-items: center; gap: 6px; padding-bottom: 8px; border-bottom: 1px solid var(--pc-line);
}
.subject-direct .pc-browser-up {
  flex: none; height: 28px; padding: 0 9px; border-radius: 7px; font-size: 12.5px;
  color: var(--pc-muted); background: var(--pc-faint);
}
.subject-direct .pc-browser-up:enabled:hover { color: var(--pc-ink); background: var(--pc-active) }
.subject-direct .pc-browser-cwd {
  flex: 1; min-width: 0; font-size: 12px; color: var(--pc-muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left;
}
.subject-direct .pc-browser-select {
  flex: none; height: 28px; padding: 0 11px; border-radius: 99px; font-size: 12.5px; font-weight: 550;
  background: var(--pc-accent); color: var(--pc-on-accent);
}
.subject-direct .pc-browser-select:enabled:hover { background: var(--pc-accent); color: var(--pc-on-accent); opacity: .86 }
.subject-direct .pc-browser-list {
  display: grid; gap: 2px; max-height: 210px; overflow-y: auto; padding-right: 2px;
}
.subject-direct .pc-browser-entry {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 9px;
  border-radius: 8px; text-align: start; font-size: 13.5px; color: var(--pc-ink);
}
.subject-direct .pc-browser-entry svg { flex: none; color: var(--pc-muted) }
.subject-direct .pc-browser-entry span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct .pc-browser-empty { display: block; padding: 14px 8px; text-align: center; color: var(--pc-subtle) }
.subject-direct .pc-recent-dirs { display: grid; gap: 3px; margin-top: 14px; overflow-y: auto; max-height: 150px }
.subject-direct .pc-recent-dirs > small { padding: 0 4px 2px; font-size: 12px; color: var(--pc-subtle) }
.subject-direct .pc-recent-dirs button {
  display: flex; align-items: center; gap: 9px; text-align: start; padding: 7px 9px; border-radius: 9px;
}
.subject-direct .pc-recent-dirs button svg { flex: none; color: var(--pc-muted) }
.subject-direct .pc-recent-dir-text { min-width: 0; display: grid; gap: 1px }
.subject-direct .pc-recent-dir-text strong { font-size: 13px; font-weight: 550; color: var(--pc-ink) }
.subject-direct .pc-recent-dir-text bdi {
  font-size: 11.5px; color: var(--pc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-manual-path { margin-top: 12px; border-top: 1px solid var(--pc-line); padding-top: 10px }
.subject-direct .pc-manual-path summary {
  cursor: pointer; font-size: 12.5px; color: var(--pc-muted); list-style: none; display: inline-flex; align-items: center; gap: 4px;
}
.subject-direct .pc-manual-path summary:hover { color: var(--pc-ink) }
.subject-direct .pc-manual-path form {
  margin-top: 10px; grid-template-columns: minmax(0,1fr) auto; gap: 8px; align-items: end;
}
.subject-direct .pc-manual-path input[type=text] { margin-top: 6px }
.subject-direct .pc-dir-error { margin: 10px 0 0; font-size: 12.5px; color: var(--color-danger, #dc2626) }
.subject-direct .pc-project-footer {
  margin-top: 18px; display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap;
}
.subject-direct .pc-project-footer .pc-revoke { margin-inline-end: auto; margin-top: 0; font-size: 13px; color: var(--pc-muted) }
.subject-direct .pc-project-confirm {
  height: 36px; padding: 0 20px; border-radius: 99px; font-size: 13.5px; font-weight: 550;
  background: var(--pc-accent); color: var(--pc-on-accent);
}
.subject-direct .pc-project-confirm:enabled:hover { background: var(--pc-accent); color: var(--pc-on-accent); opacity: .86 }

/* 附件预览条 */
.subject-direct .pc-uploads { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 10px }
.subject-direct .pc-upload {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 10px; border-radius: 10px;
  background: var(--pc-sidebar); border: 1px solid var(--pc-line); flex: none; max-width: min(100%,280px); font-size: 13px;
}
.subject-direct .pc-upload-info { min-width: 0; display: grid }
.subject-direct .pc-upload bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct .pc-upload progress { max-width: 100%; height: 6px }
.subject-direct .pc-upload button { padding: 3px 6px; flex: none; color: var(--pc-muted) }
.subject-direct .pc-upload .room-attachment-view { flex: none }
.subject-direct .pc-mine .room-attachment-view { white-space: normal; margin-block: 3px }
.subject-direct .pc-mine .room-attachment-view button { text-align: start; padding: 3px 0; color: var(--pc-link) }

/* 模型选择菜单（独立宽弹层，彻底防止折行挤压） */
.subject-direct .pc-model { position: relative; display: flex; align-items: center; flex: none }
.subject-direct .pc-model-trigger {
  position: relative; height: 30px; padding: 0 22px 0 8px; max-width: 200px;
  font-size: 13px; border-radius: 8px; color: var(--pc-muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-model-trigger:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-model-trigger::after {
  content: ""; position: absolute; right: 8px; top: calc(50% - 4px); width: 5px; height: 5px;
  transform: rotate(45deg); border: solid currentColor; border-width: 0 1.4px 1.4px 0; pointer-events: none;
}
.subject-direct .pc-model-trigger[aria-expanded=true] { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-model-trigger[aria-expanded=true]::after { transform: rotate(225deg); top: calc(50% - 1px) }
.subject-direct .pc-model-menu {
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 20;
  width: max-content; min-width: 224px; max-width: min(320px, 80vw);
  display: flex; flex-direction: column; max-height: min(340px, 100cqh - 135px);
  padding: 5px; background: var(--pc-bg); border: 1px solid var(--pc-line-strong);
  border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.12); font-size: 13.5px;
}
.subject-direct .pc-model-list {
  overflow: auto; overscroll-behavior: contain; padding-bottom: 4px;
  margin-bottom: 4px; border-bottom: 1px solid var(--pc-line);
}
.subject-direct .pc-model-menu button, .subject-direct .pc-connect {
  display: flex; align-items: center; gap: 8px; text-align: start;
  height: 34px; padding: 0 10px; border-radius: 8px; white-space: nowrap;
}
.subject-direct .pc-model-menu button { width: 100%; flex: none; outline-offset: -2px; color: var(--pc-ink) }
.subject-direct .pc-model-menu button:disabled { color: var(--pc-subtle) }
.subject-direct .pc-model-menu button[aria-checked=true] { background: var(--pc-faint); font-weight: 550 }
.subject-direct .pc-model-menu bdi { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct .pc-menu-icon, .subject-direct .pc-menu-check { flex: none; color: var(--pc-muted) }
.subject-direct .pc-model-menu button[aria-checked=true] .pc-menu-check { color: var(--pc-ink) }
.subject-direct .pc-model-settings { color: var(--pc-muted) }
.subject-direct .pc-model-settings:enabled:hover { color: var(--pc-ink) }
.subject-direct .pc-connect { background: var(--pc-faint); font-size: 13px; color: var(--pc-ink); height: 30px }
.subject-direct .pc-config { display: flex; align-items: center; flex-wrap: wrap }

/* 语音识别输入控件 */
@keyframes pc-voice-bar-pulse {
  0%, 100% { transform: scaleY(.35) }
  50% { transform: scaleY(1) }
}
.subject-direct .pc-voice-btn {
  width: 30px; height: 30px; padding: 0; border-radius: 50%; flex: none;
  color: var(--pc-muted); display: inline-flex; align-items: center; justify-content: center;
  transition: background-color .14s ease, color .14s ease;
}
.subject-direct .pc-voice-btn:enabled:hover { color: var(--pc-ink); background: var(--pc-hover) }
.subject-direct .pc-voice-btn.is-listening {
  background: #dc2626; color: #ffffff;
  box-shadow: 0 0 0 3px light-dark(rgba(220,38,38,.18), rgba(248,113,113,.25));
}
.subject-direct .pc-voice-btn.is-listening:enabled:hover { background: #b91c1c; color: #ffffff }
.subject-direct .pc-voice-btn:disabled { opacity: .38 }
.subject-direct .pc-voice-bar {
  display: flex; align-items: center; gap: 9px; margin-bottom: 8px; padding: 7px 10px;
  border-radius: 10px; background: light-dark(#fef2f2, rgba(220,38,38,.14));
  border: 1px solid light-dark(#fecaca, rgba(220,38,38,.3)); font-size: 12.5px;
}
.subject-direct .pc-voice-waves {
  display: inline-flex; align-items: center; gap: 2px; height: 14px; flex: none;
}
.subject-direct .pc-voice-waves i {
  display: block; width: 2.5px; height: 12px; border-radius: 99px; background: #dc2626;
  animation: pc-voice-bar-pulse .9s ease-in-out infinite;
}
.subject-direct .pc-voice-waves i:nth-child(2) { animation-delay: .18s; height: 14px }
.subject-direct .pc-voice-waves i:nth-child(3) { animation-delay: .36s; height: 10px }
.subject-direct .pc-voice-label {
  flex: none; font-weight: 550; color: light-dark(#991b1b, #fca5a5); font-variant-numeric: tabular-nums;
}
.subject-direct .pc-voice-interim {
  flex: 1; min-width: 0; color: var(--pc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-voice-bar-actions { display: inline-flex; align-items: center; gap: 4px; margin-inline-start: auto; flex: none }
.subject-direct .pc-voice-lang, .subject-direct .pc-voice-cancel {
  height: 24px; padding: 0 8px; border-radius: 6px; font-size: 12px; color: var(--pc-muted);
}
.subject-direct .pc-voice-lang:enabled:hover, .subject-direct .pc-voice-cancel:enabled:hover {
  color: var(--pc-ink); background: var(--pc-hover);
}
.subject-direct .pc-voice-done {
  height: 24px; padding: 0 10px; border-radius: 99px; font-size: 12px; font-weight: 550;
  background: var(--pc-accent); color: var(--pc-on-accent);
}
.subject-direct .pc-voice-done:enabled:hover { background: var(--pc-accent); color: var(--pc-on-accent); opacity: .86 }
.subject-direct .pc-voice-error {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-bottom: 8px; padding: 6px 10px; border-radius: 9px; font-size: 12.5px;
  background: light-dark(#fef2f2, rgba(220,38,38,.12));
  border: 1px solid light-dark(#fecaca, rgba(220,38,38,.28));
  color: light-dark(#991b1b, #fca5a5);
}
.subject-direct .pc-voice-error button { padding: 0 5px; font-size: 15px; line-height: 1; color: inherit }

/* 主操作图标按钮（Codex 墨黑圆形体系） */
@keyframes pc-spin { to { transform: rotate(360deg) } }
.subject-direct .pc-spin { animation: pc-spin .9s linear infinite }
.subject-direct .pc-icon-btn {
  width: 30px; height: 30px; padding: 0; border-radius: 50%; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background-color .15s ease, color .15s ease, opacity .15s ease, transform .1s ease;
}
.subject-direct .pc-icon-btn:enabled:active { transform: scale(.93) }
.subject-direct .pc-send {
  background: var(--pc-accent); color: var(--pc-on-accent); flex: none; font-weight: 550;
}
.subject-direct .pc-send:enabled:hover {
  background: var(--pc-accent); color: var(--pc-on-accent); opacity: .86;
}
.subject-direct .pc-send:disabled {
  background: light-dark(#e4e4e7, #323238);
  color: light-dark(#ffffff, #71717a);
  opacity: 1;
}
.subject-direct .pc-stop {
  background: var(--pc-accent); color: var(--pc-on-accent);
}
.subject-direct .pc-stop:enabled:hover {
  background: var(--pc-accent); color: var(--pc-on-accent); opacity: .82;
}
.subject-direct .pc-stop:disabled {
  background: light-dark(#e4e4e7, #323238);
  color: light-dark(#ffffff, #71717a);
}
.subject-direct .pc-queue-add {
  background: var(--pc-bg); border: 1px solid var(--pc-line-strong); color: var(--pc-ink);
}
.subject-direct .pc-queue-add:enabled:hover {
  background: var(--pc-accent); border-color: var(--pc-accent); color: var(--pc-on-accent);
}
.subject-direct .pc-queue-add:disabled { opacity: .4 }

/* 待发队列条 */
.subject-direct .pc-queue {
  margin: 0 0 8px; padding: 9px 12px; border: 1px solid var(--pc-line-strong);
  border-radius: 12px; background: var(--pc-sidebar);
}
.subject-direct .pc-queue-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.subject-direct .pc-queue-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap }
.subject-direct .pc-queue-title strong { font-size: 13px }
.subject-direct .pc-queue-head-actions { display: flex; gap: 4px; align-items: center }
.subject-direct .pc-queue-link { padding: 2px 7px; font-size: 12.5px; color: var(--pc-muted) }
.subject-direct .pc-queue-link:enabled:hover { color: var(--pc-ink) }
.subject-direct .pc-queue-error { margin-top: 6px; font-size: 12.5px; color: var(--color-danger, #dc2626) }
.subject-direct .pc-queue-error button { margin-inline-start: 6px; padding: 2px 6px; text-decoration: underline }
.subject-direct .pc-queue-list {
  list-style: none; margin: 7px 0 0; padding: 0; display: grid; gap: 5px;
  max-height: 170px; overflow: auto;
}
.subject-direct .pc-queue-item {
  display: flex; align-items: flex-start; gap: 8px; padding: 6px 9px;
  border-radius: 8px; background: var(--pc-bg); border: 1px solid var(--pc-line);
}
.subject-direct .pc-queue-item.is-editing { flex-direction: column; align-items: stretch }
.subject-direct .pc-queue-index {
  flex: none; min-width: 18px; height: 18px; border-radius: 99px; background: var(--pc-faint);
  color: var(--pc-muted); font-size: 11.5px; display: inline-flex; align-items: center; justify-content: center;
  margin-top: 2px;
}
.subject-direct .pc-queue-body { flex: 1; min-width: 0; font-size: 13.5px }
.subject-direct .pc-queue-text {
  white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box;
  -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.subject-direct .pc-queue-att { display: block; margin-top: 2px }
.subject-direct .pc-queue-actions { display: flex; gap: 2px; flex: none; align-items: center; margin-inline-start: auto }
.subject-direct .pc-queue-actions button { padding: 3px 7px; font-size: 12.5px; color: var(--pc-muted) }
.subject-direct .pc-queue-actions button:enabled:hover { color: var(--pc-ink) }
.subject-direct .pc-queue-actions .pc-queue-save { background: var(--pc-accent); color: var(--pc-on-accent) }
.subject-direct .pc-queue-actions .pc-queue-save:enabled:hover { background: var(--pc-accent); color: var(--pc-on-accent); opacity: .88 }
.subject-direct .pc-queue-edit {
  width: 100%; padding: 6px 8px; border: 1px solid var(--pc-line-strong); border-radius: 8px;
  background: var(--pc-bg); font-size: 13.5px;
}
.subject-direct .pc-queue-edit:focus { border-color: var(--pc-ink) }
.subject-direct .pc-queue-edit-files { display: flex; flex-wrap: wrap; gap: 6px }
.subject-direct .pc-queue-file-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 6px;
  background: var(--pc-faint); font-size: 12px;
}
.subject-direct .pc-queue-file-chip button { padding: 0 4px }
.subject-direct .pc-bottom > [role] { margin: 0 0 8px; font-size: 13px; color: var(--pc-muted) }
.subject-direct .pc-bottom > [role] button { text-decoration: underline }

/* 响应式适配 */
@container (max-width: 820px) {
  .subject-direct .pc-workspace-panes.is-split { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(0, 1fr) }
  .subject-direct .pc-split-pane { border-inline-start: none; border-top: 1px solid var(--pc-line) }
}
@container (max-width: 600px) {
  .subject-direct .pc-skills-grid { grid-template-columns: minmax(0, 1fr) }
}
@container (max-width: 650px) {
  .subject-direct aside, .subject-direct .pc-workspace-panes { grid-column: 1/-1 }
  .subject-direct aside { grid-row: 1; flex-direction: row; padding: 6px 8px; gap: 4px; align-items: center; align-self: start; height: 48px }
  .subject-direct .pc-workspace-panes { grid-row: 1; margin-top: 48px }
  .subject-direct .pc-aside-actions, .subject-direct .pc-aside-foot { flex-direction: row; margin: 0; padding: 0; border: none }
  .subject-direct .pc-group-head, .subject-direct .pc-group-empty, .subject-direct .pc-chat-age, .subject-direct .pc-row-actions { display: none }
  .subject-direct .pc-nav-item { width: auto; padding: 0 8px }
  .subject-direct nav { display: flex; flex-direction: row; min-width: 0; padding: 0; gap: 4px }
  .subject-direct .pc-sidebar-group { flex-direction: row; gap: 2px }
  .subject-direct .pc-chat-row { max-width: 148px; flex: none; padding: 0 8px }
  .subject-direct header { padding: 0 14px }
  .subject-direct .pc-directories { padding: 16px }
}
@container (max-width: 450px) {
  .subject-direct header { gap: 6px }
  .subject-direct header > .pc-place { max-width: 24% }
  .subject-direct .pc-compose { padding: 10px }
  .subject-direct .pc-compose footer { gap: 6px }
  .subject-direct .pc-directory { padding-inline: 6px }
}
`;
