// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

export const personalStyles = `
.subject-direct {
  --pc-bg: var(--ghrah-ui-color-surface, light-dark(#fff,#191b24));
  --pc-faint: color-mix(in srgb, var(--pc-bg), #7883c7 9%);
  --pc-line: color-mix(in srgb, var(--pc-bg), #8892b2 24%);
  --pc-muted: var(--ghrah-ui-color-text-muted, light-dark(#656d84,#afb3c6));
  --pc-accent: var(--ghrah-ui-color-highlight, #555ccb);
  color-scheme: var(--ghrah-ui-color-scheme, light dark);
  color: var(--ghrah-ui-color-text, light-dark(#242840,#ececf6));
  background: var(--pc-bg); height: 100%; min-width: 0;
  font: var(--ghrah-ui-font-size-body, 14px)/1.6 var(--ghrah-ui-font-family,system-ui,sans-serif);
  display: grid; grid-template-columns: clamp(190px,22%,276px) minmax(0,1fr);
  grid-template-rows: minmax(0,1fr); container-type: size;
}
.subject-direct * { box-sizing: border-box }
.subject-direct :is(button,textarea,select) {
  font: inherit; color: inherit; border: none; background: transparent; border-radius: 10px;
}
.subject-direct :is(button,select) { cursor: pointer; padding: 7px 12px }
.subject-direct :is(button,select):enabled:hover { background: var(--pc-line) }
.subject-direct button:disabled { cursor: default }
.subject-direct small { color: var(--pc-muted); font-size: .92em }
.subject-direct aside {
  background: var(--pc-faint); border-inline-end: 1px solid var(--pc-line);
  display: flex; flex-direction: column; gap: 12px; min-height: 0; padding: 18px 12px;
}
.subject-direct aside small { display: block; padding: 0 10px }
.subject-direct aside > small { margin-top: 12px }
.subject-direct aside > button { text-align: start }
.subject-direct .pc-new { background: var(--pc-bg); border: 1px solid var(--pc-line); font-weight: 600 }
.subject-direct nav { overflow: auto; flex: 1 }
.subject-direct nav button { width: 100%; display: block; text-align: start; margin-bottom: 4px }
.subject-direct :is(nav button,header small,footer small) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct [aria-current=true] { background: var(--pc-bg); font-weight: 600 }
.subject-direct .pc-main { min-height: 0; display: grid; grid-template-rows: auto minmax(0,1fr) auto; grid-template-columns: minmax(0,1fr) }
.subject-direct header { display: flex; align-items: center; gap: 12px; padding: 14px 24px; border-bottom: 1px solid var(--pc-line) }
.subject-direct strong { flex: none; font-size: 1.1em }
.subject-direct .pc-avatar { display: block; border-radius: 50%; overflow: hidden; width: 32px; height: 32px; flex: none }
.subject-direct header .pc-avatar { width: 34px; height: 34px }
.subject-direct .pc-options { margin-inline-start: auto; flex: none }
.subject-direct dialog {
  width: min(390px,92%); padding: 24px; border: 1px solid var(--pc-line); border-radius: 18px;
  color: inherit; background: var(--pc-bg); box-shadow: 0 16px 60px #191b2420;
}
.subject-direct .pc-place {
  flex: none; max-width: 44%; margin-inline-start: auto; background: var(--pc-faint);
  border-radius: 8px; padding: 4px 10px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.subject-direct .pc-place + .pc-options { margin-inline-start: 0 }
.subject-direct .pc-file, .subject-direct .room-human-input {
  margin: 10px 0 14px 44px; padding: 14px 18px; border: 1px solid var(--pc-line);
  border-radius: 14px; background: var(--pc-faint); overflow-wrap: anywhere;
}
.subject-direct .pc-file {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; text-align: start;
  width: min(340px,calc(100% - 44px));
}
.subject-direct .pc-file small { display: block }
.subject-direct .pc-file > span:last-child { flex: none; color: var(--pc-accent) }
.subject-direct .room-human-input p { margin: 6px 0 }
.subject-direct .room-human-input button { background: var(--pc-bg); margin-inline-end: 8px }
.subject-direct .pc-context-tag { display: block; margin-top: 4px; font-size: .82em; opacity: .78 }
.subject-direct .pc-desktop-plan {
  margin: 10px 0 14px 44px; padding: 14px 16px; border: 1px solid var(--pc-line);
  border-radius: 14px; background: var(--pc-faint); overflow-wrap: anywhere;
}
.subject-direct .pc-desktop-plan.is-executed { background: color-mix(in srgb, var(--pc-faint), var(--pc-bg) 40%) }
.subject-direct .pc-desktop-plan.is-failed { border-color: color-mix(in srgb, var(--color-danger, #c43d3d), var(--pc-line) 55%) }
.subject-direct .pc-desktop-plan-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap }
.subject-direct .pc-desktop-plan-head strong { flex: 1; min-width: 0; font-size: 1em }
.subject-direct .pc-desktop-plan-status {
  flex: none; padding: 2px 8px; border-radius: 99px; background: var(--pc-bg);
  border: 1px solid var(--pc-line); color: var(--pc-muted); font-size: .84em;
}
.subject-direct .pc-desktop-plan-toggle { padding: 2px 8px; font-size: .86em; color: var(--pc-accent) }
.subject-direct .pc-desktop-plan-steps {
  list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px;
}
.subject-direct .pc-desktop-step {
  display: flex; align-items: flex-start; gap: 10px; padding: 8px 10px;
  border-radius: 10px; background: var(--pc-bg); border: 1px solid var(--pc-line);
}
.subject-direct .pc-desktop-step-main { flex: 1; min-width: 0; display: grid; gap: 3px }
.subject-direct .pc-desktop-step-title { font-weight: 550 }
.subject-direct .pc-desktop-step-args {
  font: .85em/1.5 ui-monospace,monospace; color: var(--pc-muted); overflow-wrap: anywhere;
}
.subject-direct .pc-desktop-step-text summary { cursor: pointer; color: var(--pc-accent); font-size: .88em }
.subject-direct .pc-desktop-step-text pre {
  margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--pc-faint);
  white-space: pre-wrap; max-height: 180px; overflow: auto; font: .86em/1.6 ui-monospace,monospace;
}
.subject-direct .pc-desktop-risk { color: var(--color-danger, #c43d3d); font-weight: 550 }
.subject-direct .pc-desktop-step-btn { flex: none; padding: 4px 10px; font-size: .86em; background: var(--pc-faint) }
.subject-direct .pc-desktop-plan-actions {
  margin-top: 12px; display: flex; gap: 8px; justify-content: flex-start; flex-wrap: wrap;
}
.subject-direct .pc-desktop-plan-actions button:not(.pc-send) { background: var(--pc-bg); border: 1px solid var(--pc-line) }
.subject-direct .pc-skills { flex: none; margin-inline-start: auto }
.subject-direct .pc-skills > button { background: var(--pc-faint); font-weight: 550 }
.subject-direct .pc-skills + .pc-options, .subject-direct .pc-place + .pc-skills { margin-inline-start: 0 }
.subject-direct .pc-skills dialog { width: min(492px,94%); max-height: 86dvh; overflow: auto; overflow-wrap: anywhere }
.subject-direct .pc-skills .pc-skill-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px }
.subject-direct .pc-skills .pc-skill-heading button { padding: 0 8px; font-size: 21px }
.subject-direct .pc-skills p { color: var(--pc-muted); margin: 6px 0 14px; white-space: normal }
.subject-direct .pc-skills ul { padding: 0; list-style: none; margin: 0 }
.subject-direct .pc-skills li { margin-top: 12px; padding: 14px; border-radius: 14px; border: 1px solid var(--pc-line) }
.subject-direct .pc-skills .pc-skill-actions { display: flex; gap: 8px; justify-content: end; align-items: center; flex-wrap: wrap }
.subject-direct .pc-skills small { flex: none; max-width: 100%; white-space: normal }
.subject-direct .pc-skills .pc-skill-enable { background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight,white) }
.subject-direct .pc-skills .pc-skill-enable:enabled:hover { background: var(--pc-accent); filter: brightness(1.1) }
.subject-direct .pc-skills .pc-skill-disable { background: var(--pc-faint) }
.subject-direct .pc-skills .pc-skill-on { color: var(--pc-accent); font-weight: 600 }
.subject-direct .pc-skill-status:not(:empty), .subject-direct .pc-skills [role=alert] { margin-top: 12px }
.subject-direct dialog.pc-preview { width: min(720px,92%); overflow-wrap: anywhere }
.subject-direct .pc-preview pre, .subject-direct .room-human-input pre {
  white-space: pre-wrap; max-height: 54vh; overflow: auto; background: var(--pc-faint);
  padding: 16px; border-radius: 10px; font: 14px/1.8 ui-monospace,monospace;
}
.subject-direct .pc-preview a { color: var(--pc-accent) }
.subject-direct .pc-preview button { margin-inline-start: auto }
.subject-direct dialog::backdrop { background: #191b244d }
.subject-direct dialog form { display: grid; gap: 16px; grid-template-columns: minmax(0,1fr) }
.subject-direct dialog input {
  width: 100%; font: inherit; color: inherit; background: var(--pc-faint); padding: 10px 12px;
  border: 1px solid var(--pc-line); border-radius: 10px; outline-color: var(--pc-accent);
}
.subject-direct dialog footer button:nth-last-child(2) { margin-inline-start: auto }
.subject-direct dialog button:disabled { opacity: .5 }
.subject-direct .pc-earlier { display: block; margin: 0 auto; font-size: .93em; color: var(--pc-muted) }
.subject-direct aside select {
  min-width: 0; font-size: .92em; align-self: start; background: transparent; color: var(--pc-muted);
  appearance: none; -webkit-appearance: none; padding: 5px 24px 5px 10px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23656d84' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E");
  background-position: right 8px center; background-size: 12px 12px; background-repeat: no-repeat;
}
.subject-direct .pc-actions { margin: -8px 0 10px 44px; color: var(--pc-muted); font-size: .88em; opacity: .72; transition: opacity .15s ease }
.subject-direct .pc-actions:is(:hover, :focus-within) { opacity: 1 }
.subject-direct .pc-actions button { padding: 3px 8px }
.subject-direct .pc-pending { display: block; text-align: right; margin: -8px 0 14px }
.subject-direct button.pc-jump {
  position: sticky; bottom: 0; align-self: center; z-index: 1; flex: none;
  background: var(--pc-bg); border: 1px solid var(--pc-line); border-radius: 20px;
  box-shadow: 0 3px 12px #0001; font-size: .9em;
}
.subject-direct .pc-history { overflow: auto; overflow-anchor: none; display: flex; flex-direction: column; padding: 22px 0 }
.subject-direct .pc-width { width: min(820px,92%); margin-inline: auto }
.subject-direct .pc-width:has(.pc-greeting) { margin-block: auto }
.subject-direct .illustration { display: block; width: min(260px,58%); margin: 0 0 18px 5% }
.subject-direct .pc-message { display: flex; margin: 15px 0; gap: 12px; align-items: start }
.subject-direct .pc-bubble { background: var(--pc-faint); border-radius: 4px 16px 16px; padding: 11px 16px;
  white-space: pre-wrap; overflow-wrap: anywhere; max-width: 86%; line-height: 1.8; font-size: 1.06em }
.subject-direct .pc-mine { justify-content: flex-end }
.subject-direct .pc-mine .pc-bubble { background: color-mix(in srgb,var(--pc-bg),var(--pc-accent) 17%); border-radius: 16px 4px 16px 16px }
.subject-direct .turn-card.tc-direct {
  min-width: 0; max-width: min(94%, calc(100% - 48px)); line-height: 1.8;
  background: var(--pc-faint); border-radius: 4px 16px 16px; padding: 11px 16px;
  font-size: 1.06em; overflow-wrap: anywhere;
}
.tc-direct .tc-reply { margin: 0 }
.tc-direct .markdown-body > :first-child { margin-block-start: 0 }
.tc-direct .markdown-body > :last-child { margin-block-end: 0 }
.tc-direct .tc-progress {
  display: flex; flex-wrap: wrap; gap: 2px 12px; align-items: center;
  font-size: .9em; color: var(--pc-muted); font-variant-numeric: tabular-nums;
}
.tc-direct .tc-current { display: inline-flex; gap: 7px; align-items: center; color: var(--color-text) }
.tc-trail, .tc-trail > span { display: inline-flex; align-items: center }
.tc-trail > span + span::before { content: ""; width: 7px; border-top: 1px solid var(--pc-line); margin: 0 2px }
.tc-direct .tc-trail svg { width: 15px; height: 15px }
.tc-trail [data-status="queued"], .tc-trail [data-status="skipped"] { opacity: .5 }
.tc-direct .tc-trail :is([data-status="failed"],[data-status="unknown"]) svg { color: var(--color-danger) }
@container (width < 670px) { .tc-trail { display: none } }
.tc-direct .tc-problem { color: var(--color-danger) }
.tc-direct button.tc-process { display: inline-flex; align-items: center; gap: 5px; color: var(--pc-accent); padding: 0 4px }
.tc-direct .tc-process span { font-size: 1.2em; line-height: 1; margin-top: -.35em }
.tc-direct .tc-process[aria-expanded="true"] span { transform: rotate(180deg); margin-top: .35em }
.tc-direct .tc-body:not([hidden]) { padding: 12px 0 0 }
.tc-direct .node { grid-template-columns: 20px minmax(0,1fr); gap: 6px; line-height: 1.55 }
.tc-direct .node-rail { position: relative }
.tc-direct .node:not(:last-child) .node-rail::after { content: ""; position: absolute;
  inset: 19px auto -5px 50%; border-left: 1px solid var(--pc-line) }
.tc-direct .node-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px }
.tc-direct .node-main .node-title { color: var(--pc-muted); font: .91em ui-monospace,monospace; overflow-wrap: anywhere }
.tc-direct .node-meta { margin-left: auto }
.tc-direct .node-error { width: 100% }
.tc-direct .node-output { width: 100%; margin-top: 4px }
.tc-direct .node-output summary { cursor: pointer; color: var(--pc-muted); font-size: .88em }
.tc-direct .node-output-pre {
  margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--pc-bg);
  border: 1px solid var(--pc-line); font: .86em/1.55 ui-monospace,monospace;
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow: auto;
}
.tc-direct .tc-draft.markdown-body > :first-child { margin-block-start: 0 }
.tc-direct .tc-draft.markdown-body > :last-child { margin-block-end: 0 }
.tc-direct .tc-draft.markdown-body > :last-child:not(pre):not(ul):not(ol):not(table)::after,
.tc-direct .tc-draft.markdown-body > :is(ul, ol):last-child > li:last-child:not(:has(> p))::after,
.tc-direct .tc-draft.markdown-body > :is(ul, ol):last-child > li:last-child > p:last-child::after,
.tc-direct .tc-draft.markdown-body > pre:last-child code::after {
  content: ""; display: inline-block; vertical-align: -2px; margin-left: 3px;
  width: 2px; height: 1em; border-radius: 1px; background: var(--pc-accent);
}
.tc-direct .tc-progress ~ :is(.tc-draft,.tc-reply) {
  border-top: 1px solid var(--pc-line); padding-top: 9px; margin-top: 9px;
}
.subject-direct .pc-prompts { margin-left: 44px; display: flex; flex-wrap: wrap; gap: 8px }
.subject-direct .pc-prompts button { border: 1px solid var(--pc-line); border-radius: 99px; font-size: .93em }
.subject-direct .pc-bottom { padding: 6px 0 clamp(8px,1.6vh,16px) }
.subject-direct .pc-compose {
  padding: 12px 14px 10px; border: 1px solid var(--pc-line); border-radius: 18px;
  box-shadow: 0 4px 20px #35438410; transition: border-color .15s ease, box-shadow .15s ease;
}
.subject-direct .pc-compose:focus-within {
  border-color: color-mix(in srgb,var(--pc-accent),var(--pc-bg) 42%);
  box-shadow: 0 4px 22px #35438418;
}
.subject-direct textarea {
  display: block; width: 100%; outline: none; resize: none; font-size: 1.03em; line-height: 1.55;
  min-height: 28px; max-height: 168px; overflow-y: auto; padding: 2px 2px 0;
}
.subject-direct footer { display: flex; justify-content: space-between; align-items: center; gap: 8px }
.subject-direct .pc-compose footer { position: relative; margin-top: 10px; justify-content: space-between; align-items: center; gap: 8px }
.subject-direct .pc-compose-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 }
.subject-direct .pc-compose-right { display: flex; align-items: center; gap: 6px; flex: none }
.subject-direct .pc-directory {
  display: inline-flex; align-items: center; gap: 5px; height: 32px; max-width: min(240px, 100%);
  padding: 0 10px; border-radius: 99px; color: var(--pc-muted); font-size: .88em; min-width: 0;
}
.subject-direct .pc-directory:enabled:hover { color: inherit; background: var(--pc-faint) }
.subject-direct .pc-directory svg, .subject-direct .pc-access { flex: none }
.subject-direct .pc-path {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left;
}
.subject-direct .pc-access {
  padding: 1px 6px; border-radius: 99px; background: var(--pc-faint); font-size: .84em;
}
.subject-direct .pc-shell-note {
  display: block; margin-top: 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--pc-faint); color: var(--pc-muted); font-size: .88em; line-height: 1.5;
}
.subject-direct dialog.pc-directories { width: min(468px,94%); overflow-wrap: anywhere }
.subject-direct .pc-directory-title, .subject-direct .pc-current-path, .subject-direct .pc-grant {
  display: flex; align-items: center; gap: 10px;
}
.subject-direct .pc-directory-title { justify-content: space-between }
.subject-direct .pc-directory-title button { font-size: 1.3em; line-height: 1 }
.subject-direct .pc-current-path { margin-block: 14px; padding: 12px; border-radius: 10px; background: var(--pc-faint) }
.subject-direct .pc-current-path bdi, .subject-direct .pc-recent-dirs bdi { white-space: pre-wrap }
.subject-direct .pc-current-path svg { flex: none }
.subject-direct .pc-pick-directory { display: flex; gap: 8px; align-items: center; justify-content: center; width: 100%; margin-bottom: 14px }
.subject-direct .pc-directories form { grid-template-columns: minmax(0,1fr) auto; gap: 10px; align-items: end }
.subject-direct .pc-directories input[type=text] { margin-top: 6px }
.subject-direct .pc-grant input { width: 16px; height: 16px; margin: 0; accent-color: var(--pc-accent) }
.subject-direct .pc-grant { padding-block: 6px }
.subject-direct .pc-recent-dirs { display: grid; gap: 6px; margin-top: 14px; overflow-y: auto; max-height: 32vh }
.subject-direct .pc-recent-dirs button { text-align: start; overflow-wrap: anywhere; padding-inline: 8px }
.subject-direct .pc-recent-dirs small { display: block; margin-block-start: 4px }
.subject-direct .pc-revoke { margin-top: 10px; color: var(--pc-muted) }
.subject-direct .pc-add {
  width: 34px; height: 34px; flex: none; padding: 0; border-radius: 50%;
  border: 1px solid var(--pc-line); color: var(--pc-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.subject-direct .pc-add:enabled:hover { color: inherit; background: var(--pc-faint) }
.subject-direct .pc-uploads { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 10px }
.subject-direct .pc-upload {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 12px; border-radius: 12px;
  background: var(--pc-faint); flex: none; max-width: min(100%,300px); font-size: .94em;
}
.subject-direct .pc-upload-info { min-width: 0; display: grid }
.subject-direct .pc-upload bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct .pc-upload progress { max-width: 100%; height: 8px }
.subject-direct .pc-upload button { padding: 4px 7px; flex: none }
.subject-direct .pc-upload .room-attachment-view { flex: none }
.subject-direct .pc-mine .room-attachment-view { white-space: normal; margin-block: 3px }
.subject-direct .pc-mine .room-attachment-view button { text-align: start; padding: 3px 0; color: var(--pc-accent) }
.subject-direct .pc-model { position: relative; display: flex; justify-content: flex-end; flex: none; min-width: 0 }
.subject-direct .pc-model-trigger {
  position: relative; height: 32px; padding: 0 26px 0 10px; max-width: min(16rem, 100%);
  font-size: .9em; border-radius: 99px; color: var(--pc-muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.subject-direct .pc-model-trigger:enabled:hover { color: inherit; background: var(--pc-faint) }
.subject-direct .pc-model-trigger::after {
  content: ""; position: absolute; right: 11px; top: calc(50% - 4.5px); width: 5.5px; height: 5.5px;
  transform: rotate(45deg); border: solid currentColor; border-width: 0 1.5px 1.5px 0; pointer-events: none;
}
.subject-direct .pc-model-trigger[aria-expanded=true] { background: var(--pc-faint) }
.subject-direct .pc-model-trigger[aria-expanded=true]::after { transform: rotate(225deg); top: calc(50% - 1px) }
.subject-direct .pc-model-menu {
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 2; width: min(100%,300px);
  display: flex; flex-direction: column; max-height: min(350px, 100cqh - 135px);
  padding: 6px; background: var(--pc-bg); border: 1px solid var(--pc-line); border-radius: 14px;
  box-shadow: 0 8px 30px #1b234527; font-size: .95em;
}
.subject-direct .pc-model-list { overflow: auto; overscroll-behavior: contain; padding-bottom: 6px;
  margin-bottom: 5px; border-bottom: 1px solid var(--pc-line) }
.subject-direct .pc-model-menu button, .subject-direct .pc-connect {
  display: flex; align-items: center; gap: 9px; text-align: start; padding: 9px 12px;
}
.subject-direct .pc-model-menu button { width: 100%; flex: none; outline-offset: -2px }
.subject-direct .pc-model-menu button:disabled { color: var(--pc-muted) }
.subject-direct .pc-model-menu button[aria-checked=true] { color: var(--pc-accent); background: var(--pc-faint) }
.subject-direct .pc-model-menu bdi { flex: 1; overflow-wrap: anywhere }
.subject-direct .pc-connect { background: var(--pc-faint); font-size: .94em }
.subject-direct .pc-config { display: flex; align-items: center; flex-wrap: wrap }
@keyframes pc-spin { to { transform: rotate(360deg) } }
.subject-direct .pc-spin { animation: pc-spin .9s linear infinite }
.subject-direct .pc-icon-btn {
  width: 34px; height: 34px; padding: 0; border-radius: 50%; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background-color .15s ease, color .15s ease, opacity .15s ease, transform .1s ease;
}
.subject-direct .pc-icon-btn:enabled:active { transform: scale(.94) }
.subject-direct .pc-send { background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight,white); flex: none; font-weight: 600 }
.subject-direct .pc-send:enabled:hover { background: var(--pc-accent); filter: brightness(1.1) }
.subject-direct .pc-send:disabled { opacity: .38 }
.subject-direct .pc-stop {
  background: light-dark(#242840, #ececf6);
  color: light-dark(#fff, #191b24);
}
.subject-direct .pc-stop:enabled:hover {
  background: light-dark(#151828, #ffffff);
  color: light-dark(#fff, #12141c);
}
.subject-direct .pc-stop:disabled { opacity: .4 }
.subject-direct .pc-queue-add {
  background: var(--pc-faint); border: 1px solid var(--pc-line); color: var(--pc-accent);
}
.subject-direct .pc-queue-add:enabled:hover {
  background: var(--pc-accent); border-color: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight, white);
}
.subject-direct .pc-queue-add:disabled { opacity: .4 }
.subject-direct .pc-queue {
  margin: 0 0 8px; padding: 10px 12px; border: 1px solid var(--pc-line);
  border-radius: 14px; background: var(--pc-faint);
}
.subject-direct .pc-queue-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.subject-direct .pc-queue-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap }
.subject-direct .pc-queue-title strong { font-size: .95em }
.subject-direct .pc-queue-head-actions { display: flex; gap: 4px; align-items: center }
.subject-direct .pc-queue-link { padding: 3px 8px; font-size: .88em; color: var(--pc-accent) }
.subject-direct .pc-queue-error { margin-top: 6px; font-size: .9em; color: var(--color-danger, #c43d3d) }
.subject-direct .pc-queue-error button { margin-inline-start: 6px; padding: 2px 6px; text-decoration: underline }
.subject-direct .pc-queue-list {
  list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px;
  max-height: 180px; overflow: auto;
}
.subject-direct .pc-queue-item {
  display: flex; align-items: flex-start; gap: 8px; padding: 7px 10px;
  border-radius: 10px; background: var(--pc-bg); border: 1px solid var(--pc-line);
}
.subject-direct .pc-queue-item.is-editing { flex-direction: column; align-items: stretch }
.subject-direct .pc-queue-index {
  flex: none; min-width: 20px; height: 20px; border-radius: 99px; background: var(--pc-faint);
  color: var(--pc-muted); font-size: .82em; display: inline-flex; align-items: center; justify-content: center;
  margin-top: 2px;
}
.subject-direct .pc-queue-body { flex: 1; min-width: 0 }
.subject-direct .pc-queue-text {
  white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box;
  -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.subject-direct .pc-queue-att { display: block; margin-top: 2px }
.subject-direct .pc-queue-actions { display: flex; gap: 4px; flex: none; align-items: center; margin-inline-start: auto }
.subject-direct .pc-queue-actions button { padding: 3px 8px; font-size: .88em; color: var(--pc-muted) }
.subject-direct .pc-queue-actions button:enabled:hover { color: inherit }
.subject-direct .pc-queue-actions .pc-queue-save { background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight, white) }
.subject-direct .pc-queue-actions .pc-queue-save:enabled:hover { color: var(--ghrah-ui-color-on-highlight, white); filter: brightness(1.1) }
.subject-direct .pc-queue-edit {
  width: 100%; padding: 6px 8px; border: 1px solid var(--pc-line); border-radius: 8px;
  background: var(--pc-faint); font-size: .96em;
}
.subject-direct .pc-queue-edit:focus { border-color: var(--pc-accent) }
.subject-direct .pc-queue-edit-files { display: flex; flex-wrap: wrap; gap: 6px }
.subject-direct .pc-queue-file-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 8px;
  background: var(--pc-faint); font-size: .86em;
}
.subject-direct .pc-queue-file-chip button { padding: 0 4px }
.subject-direct .pc-bottom > [role] { margin: 0 0 8px; color: var(--pc-muted) }
.subject-direct .pc-bottom > [role] button { text-decoration: underline }
@container (min-width: 520px) {
  .subject-direct .pc-skills li { display: grid; grid-template-columns: minmax(0,1fr) auto; column-gap: 18px; align-items: center }
  .subject-direct .pc-skills li .pc-skill-heading { justify-content: start; flex-wrap: wrap; gap: 6px 12px }
  .subject-direct .pc-skills li p { margin-bottom: 0 }
  .subject-direct .pc-skills .pc-skill-actions { flex-direction: column; max-width: 94px }
}
@container (max-width: 650px) {
  .subject-direct aside, .subject-direct .pc-main { grid-column: 1/-1 }
  .subject-direct aside { grid-row: 1; flex-direction: row; padding: 6px; gap: 4px; align-items: center; align-self: start; height: 54px }
  .subject-direct .pc-main { grid-row: 1; margin-top: 54px }
  .subject-direct aside select { max-width: 92px; padding: 6px; align-self: center; flex: none }
  .subject-direct aside small { display: none }
  .subject-direct nav { display: flex; min-width: 0 }
  .subject-direct nav button { max-width: 150px; flex: none; margin: 0 }
  .subject-direct aside > button { flex: none; padding: 6px }
  .subject-direct header { padding: 8px 14px }
  .subject-direct .pc-directories { padding: 15px }
}
@container (max-width: 450px) {
  .subject-direct header { gap: 5px }
  .subject-direct header > .pc-place { max-width: 22% }
  .subject-direct .pc-skills dialog { padding: 16px }
  .subject-direct .pc-compose { padding: 10px }
  .subject-direct .pc-compose footer { gap: 6px }
  .subject-direct .pc-model { position: static }
  .subject-direct .pc-directory { padding-inline: 6px }
}
`;
