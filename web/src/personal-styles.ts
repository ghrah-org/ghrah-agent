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
  display: grid; grid-template-columns: clamp(214px,24%,290px) minmax(0,1fr);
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
  display: flex; flex-direction: column; gap: 6px; min-width: 0; min-height: 0; padding: 16px 10px;
}
.subject-direct aside small { display: block; padding: 0 10px }
.subject-direct aside > small { margin-top: 12px }
.subject-direct aside > button { text-align: start }
.subject-direct .pc-new {
  display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 42px;
  background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight, white); font-weight: 650;
}
.subject-direct .pc-new:enabled:hover { background: var(--pc-accent); filter: brightness(1.1) }
.subject-direct .pc-new:disabled, .subject-direct .pc-tool:disabled { opacity: .55 }
.subject-direct .pc-tools {
  display: flex; align-items: center; gap: 2px; position: relative; margin: 5px 0 0;
  padding-bottom: 10px; border-bottom: 1px solid var(--pc-line);
}
.subject-direct .pc-search {
  display: flex; flex: 1; align-items: center; gap: 5px; min-width: 0; height: 33px; margin-inline-end: 3px;
  padding: 0 7px; border: 1px solid var(--pc-line); border-radius: 9px; color: var(--pc-muted); background: var(--pc-bg);
}
.subject-direct .pc-search:focus-within { outline: 2px solid var(--pc-accent); outline-offset: -1px }
.subject-direct .pc-search svg { flex: none; width: 16px }
.subject-direct .pc-search input {
  appearance: none; border: 0; outline: 0; background: transparent; font: inherit; font-size: .92em;
  color: var(--ghrah-ui-color-text, light-dark(#242840,#ececf6)); min-width: 0; width: 100%; padding: 0;
}
.subject-direct .pc-search input::placeholder { color: var(--pc-muted); opacity: 1 }
.subject-direct .pc-search input:placeholder-shown::-webkit-search-cancel-button { display: none }
@container (min-width: 651px) and (max-width: 950px) {
  .subject-direct .pc-search { padding: 0 5px; gap: 3px; margin-inline-end: 0 }
  .subject-direct .pc-search svg { width: 14px }
}
.subject-direct .pc-tool {
  display: grid; place-items: center; width: clamp(29px,3cqw,34px); height: 33px; padding: 0;
  color: var(--pc-muted); border-radius: 8px;
}
.subject-direct .pc-tool:is(.pc-set,[aria-expanded=true]) {
  background: color-mix(in srgb, var(--pc-accent) 12%, transparent); color: var(--pc-accent);
}
.subject-direct .pc-create { color: inherit }
.subject-direct .pc-choices {
  position: absolute; z-index: 2; top: calc(100% - 5px); inset-inline-end: 0; min-width: 158px;
  padding: 6px; background: var(--pc-bg); border: 1px solid var(--pc-line); border-radius: 12px;
  box-shadow: 0 8px 24px #10132522; max-height: 50cqh; overflow: auto;
}
.subject-direct .pc-choices small { padding: 4px 9px; font-size: .86em }
.subject-direct .pc-choices label {
  display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 6px 9px; border-radius: 7px;
}
.subject-direct .pc-choices input { accent-color: var(--pc-accent); margin: 0 }
.subject-direct .pc-choices label:has(:checked) { background: var(--pc-faint); font-weight: 600 }
.subject-direct .pc-choices label:hover { background: var(--pc-line) }
.subject-direct nav { overflow: auto; flex: 1 }
.subject-direct nav button { width: 100%; display: block; text-align: start; margin-bottom: 4px }
.subject-direct :is(nav button,header small,footer small) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.subject-direct [aria-current=true] { background: var(--pc-bg); font-weight: 600 }
.subject-direct .pc-sidebar-toggle, .subject-direct .pc-curtain { display: none }
.subject-direct .pc-group { margin: 2px 0 6px }
.subject-direct .pc-group-row, .subject-direct .pc-chat-row { display: flex; align-items: center; gap: 2px }
.subject-direct .pc-group-row button, .subject-direct .pc-chat-row button { width: auto; margin: 0; padding: 6px 8px }
.subject-direct .pc-group .pc-fold { display: flex; flex: 1; min-width: 0; align-items: center; gap: 6px; color: var(--pc-muted) }
.subject-direct .pc-fold span { width: 10px; line-height: 1; flex: none }
.subject-direct .pc-fold svg { flex: none }
.subject-direct .pc-fold bdi { overflow: hidden; text-overflow: ellipsis; font-weight: 550 }
.subject-direct .pc-here .pc-fold { color: inherit }
.subject-direct .pc-here .pc-fold svg { color: var(--pc-accent) }
.subject-direct .pc-group .pc-icon { flex: none; width: 28px; height: 30px; padding: 0; text-align: center; color: var(--pc-muted) }
.subject-direct .pc-group .pc-plus { font-size: 1.2em }
.subject-direct .pc-children { margin-inline-start: 15px; padding-inline-start: 7px; border-inline-start: 1px solid var(--pc-line) }
.subject-direct .pc-children:empty { display: none }
.subject-direct .pc-blank { padding: 6px 8px; border-radius: 9px }
.subject-direct .pc-chat-row { margin-top: 2px; border-radius: 9px }
.subject-direct .pc-chat-row:has([aria-current=true]) { background: var(--pc-bg) }
.subject-direct .pc-chat-row .pc-title { flex: 1; min-width: 0; font-size: .96em }
.subject-direct .pc-main { min-height: 0; display: grid; grid-template-rows: auto minmax(0,1fr) auto; grid-template-columns: minmax(0,1fr) }
.subject-direct header { display: flex; align-items: center; gap: 12px; padding: 14px 24px; border-bottom: 1px solid var(--pc-line) }
.subject-direct strong { flex: none; font-size: 1.1em }
.subject-direct .pc-avatar { display: block; width: 36px; height: 36px; flex: none; filter: drop-shadow(0 1px 1px #57223324) }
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
.subject-direct .room-human-input fieldset { min-width: 0; padding: 0; margin: 0 0 14px; border: 0 }
.subject-direct .room-human-input legend { font-weight: 600; margin-bottom: 6px; max-width: 100% }
.subject-direct .room-human-input label { display: flex; align-items: baseline; gap: 8px; padding: 4px 0; cursor: pointer }
.subject-direct .room-human-input small { display: block }
.subject-direct .room-human-input input { accent-color: var(--pc-accent) }
.subject-direct .room-human-input :is(textarea,input[type=text]) {
  min-width: 0; width: 100%; font: inherit; color: inherit; background: var(--pc-bg); padding: 8px 10px;
  border: 1px solid var(--pc-line); border-radius: 8px; outline: revert; outline-color: var(--pc-accent); resize: vertical;
}
.subject-direct .room-human-input input[type=text] { flex: 1 }
.subject-direct .room-human-input button[type=submit] { background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight,white) }
.subject-direct .room-human-input button[type=submit]:disabled { opacity: .55 }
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
.subject-direct aside select { min-width: 0; font-size: .93em; align-self: start; background: transparent; color: var(--pc-muted) }
.subject-direct .pc-history { overflow: auto; overflow-anchor: none; display: flex; flex-direction: column; padding: 22px 0 }
.subject-direct .pc-width { width: min(820px,92%); margin-inline: auto }
.subject-direct .pc-width:has(.pc-greeting) { margin-block: auto }
.subject-direct .illustration { display: block; width: min(260px,58%); aspect-ratio: 340 / 208; margin: 0 0 18px 5% }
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
.tc-direct .tc-draft { white-space: pre-wrap }
.tc-direct .tc-draft::after { content: ""; display: inline-block; vertical-align: middle; margin-left: 3px;
  width: 2px; height: 1em; background: var(--pc-accent) }
.tc-direct .tc-progress ~ :is(.tc-draft,.tc-reply) {
  border-top: 1px solid var(--pc-line); padding-top: 9px; margin-top: 9px;
}
.subject-direct .pc-prompts { margin-left: 48px; display: flex; flex-wrap: wrap; gap: 8px }
.subject-direct .pc-prompts button { border: 1px solid var(--pc-line); border-radius: 99px; font-size: .93em }
.subject-direct .pc-bottom { padding: 8px 0 clamp(8px,1.6vh,16px) }
.subject-direct .pc-compose { padding: 14px; border: 1px solid var(--pc-line); border-radius: 20px; box-shadow: 0 5px 24px #35438410 }
.subject-direct .pc-compose:focus-within { border-color: color-mix(in srgb,var(--pc-accent),var(--pc-bg) 40%) }
.subject-direct textarea { display: block; width: 100%; outline: none; resize: none; font-size: 1.06em }
.subject-direct footer { display: flex; justify-content: space-between; align-items: center; gap: 8px }
.subject-direct .pc-compose footer { position: relative; margin-top: 8px; justify-content: flex-end; gap: 8px }
.subject-direct .pc-directory {
  display: flex; align-items: center; gap: 7px; width: 100%; margin-top: 5px; padding: 5px 12px;
  color: var(--pc-muted); font-size: .92em;
}

.subject-direct .pc-directory svg, .subject-direct .pc-access { flex: none }
.subject-direct .pc-path {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left;
}
.subject-direct .pc-access { margin-inline-start: auto }
.subject-direct .pc-directory { user-select: text; overflow: hidden }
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
  width: 34px; height: 34px; flex: none; padding: 0; margin-inline-end: auto; font: 23px/1 system-ui;
  border-radius: 50%; border: 1px solid var(--pc-line); color: var(--pc-muted);
}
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
.subject-direct .pc-model { position: relative; display: flex; justify-content: flex-end; flex: 1; min-width: 0 }
.subject-direct .pc-model-trigger {
  position: relative; padding-inline: 10px 29px; max-width: min(20rem,100%); font-size: .93em;
  display: flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap;
}
.subject-direct .pc-model-trigger bdi { overflow: hidden; text-overflow: ellipsis }
.subject-direct .pc-effort-label { flex: none; color: var(--pc-muted) }
.subject-direct .pc-model-trigger::after {
  content: ""; position: absolute; right: 12px; top: calc(50% - 5px); width: 6px; height: 6px;
  transform: rotate(45deg); border: solid currentColor; border-width: 0 1.5px 1.5px 0; pointer-events: none;
}
.subject-direct .pc-model-trigger[aria-expanded=true] { background: var(--pc-faint) }
.subject-direct .pc-model-trigger[aria-expanded=true]::after { transform: rotate(225deg); top: calc(50% - 1px) }
.subject-direct .pc-model-menu {
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 2; width: min(100%,300px);
  display: flex; flex-direction: column; max-height: min(350px, 100cqh - 135px);
  overflow: auto; padding: 6px; background: var(--pc-bg); border: 1px solid var(--pc-line); border-radius: 14px;
  box-shadow: 0 8px 30px #1b234527; font-size: .95em;
}
.subject-direct .pc-model-list { min-height: 44px; overflow: auto; overscroll-behavior: contain; padding-bottom: 6px;
  margin-bottom: 5px; border-bottom: 1px solid var(--pc-line) }
.subject-direct .pc-model-menu button, .subject-direct .pc-connect {
  display: flex; align-items: center; gap: 9px; text-align: start; padding: 9px 12px;
}
.subject-direct .pc-model-menu button { width: 100%; flex: none; outline-offset: -2px }
.subject-direct .pc-model-menu button:disabled { color: var(--pc-muted) }
.subject-direct .pc-model-menu button[aria-checked=true] { color: var(--pc-accent); background: var(--pc-faint) }
.subject-direct .pc-model-menu bdi { flex: 1; overflow-wrap: anywhere }
.subject-direct .pc-effort-group { padding: 4px 6px 12px; margin-bottom: 4px; border-bottom: 1px solid var(--pc-line) }
.subject-direct .pc-effort-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px; margin: 0 4px 8px }
.subject-direct .pc-effort-heading strong { font-weight: 600 }
.subject-direct .pc-efforts { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; padding: 3px; border-radius: 10px; background: var(--pc-faint) }
.subject-direct .pc-efforts button { justify-content: center; padding: 5px 0; border-radius: 7px; white-space: nowrap }
.subject-direct .pc-efforts button[aria-checked=true] {
  background: var(--pc-bg); box-shadow: 0 1px 4px #1b234520; font-weight: 600; color: var(--pc-accent);
}
.subject-direct .pc-connect { background: var(--pc-faint); font-size: .94em }
.subject-direct .pc-config { display: flex; align-items: center; flex-wrap: wrap }
.subject-direct .pc-send { background: var(--pc-accent); color: var(--ghrah-ui-color-on-highlight,white); flex: none; font-weight: 600 }
.subject-direct .pc-send:enabled:hover { background: var(--pc-accent); filter: brightness(1.12) }
.subject-direct .pc-send:disabled { opacity: .55 }
.subject-direct .pc-bottom > [role] { margin: 0 0 8px; color: var(--pc-muted) }
.subject-direct .pc-bottom > [role] button { text-decoration: underline }
@container (min-width: 520px) {
  .subject-direct .pc-skills li { display: grid; grid-template-columns: minmax(0,1fr) auto; column-gap: 18px; align-items: center }
  .subject-direct .pc-skills li .pc-skill-heading { justify-content: start; flex-wrap: wrap; gap: 6px 12px }
  .subject-direct .pc-skills li p { margin-bottom: 0 }
  .subject-direct .pc-skills .pc-skill-actions { flex-direction: column; max-width: 94px }
}
@container (max-width: 650px) {
  .subject-direct .pc-main { grid-column: 1/-1; grid-row: 1 }
  .subject-direct .pc-sidebar-toggle { display: block; padding: 6px 8px }
  .subject-direct aside { display: none }
  .subject-direct aside.pc-open {
    display: flex; grid-row: 1; grid-column: 1/-1; width: min(300px,86%); z-index: 5;
    background: var(--pc-bg); box-shadow: 0 0 24px #10132533;
  }
  .subject-direct .pc-curtain {
    display: block; grid-column: 1/-1; grid-row: 1; z-index: 4; border-radius: 0; background: #0c122b66;
  }
  .subject-direct .pc-curtain:enabled:hover { background: #0c122b66 }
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
