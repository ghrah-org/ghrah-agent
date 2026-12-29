/** Agent 管理工作台：左侧统一目录，右侧固定五个页签；沿用生产暗色 token。 */
export const agentPanelStyles = `
.subject-project .project-agent-panel .project-agent-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--project-space-4);
}
.subject-project .project-agent-panel .project-agent-detail {
  display: grid;
  grid-row: auto;
  grid-column: auto;
  gap: var(--project-space-4);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.subject-project .project-agent-panel .project-agent-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--project-space-3) var(--project-space-4);
}
.subject-project .project-agent-panel .project-agent-back {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: var(--ghrah-ui-space-text-3, 0.375em) var(--ghrah-ui-space-text-5, 0.625em);
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-md);
  background: var(--project-surface);
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
}
.subject-project .project-agent-panel .project-agent-back:hover { color: var(--project-text); background: var(--project-hover); }
.subject-project .project-agent-panel .project-agent-hero-main {
  display: flex;
  align-items: center;
  gap: var(--project-space-3);
  min-inline-size: 0;
}
.subject-project .project-agent-panel .project-agent-hero-tile {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 3.25rem;
  block-size: 3.25rem;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-lg);
  background: var(--project-field);
  color: var(--project-text);
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.subject-project .project-agent-panel .project-agent-hero-copy { display: grid; gap: 0.3rem; min-inline-size: 0; }
.subject-project .project-agent-panel .project-agent-hero-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--project-space-2);
}
.subject-project .project-agent-panel .project-agent-hero-title h4 {
  margin: 0;
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.3;
}
.subject-project .project-agent-panel .project-agent-hero-description {
  margin: 0;
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
  line-height: 1.45;
}
.subject-project .project-agent-panel .project-agent-hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: var(--project-space-2);
}
.subject-project .project-agent-panel .project-agent-hero-actions button { font-size: var(--project-font-size-secondary); }
.subject-project .project-agent-panel .project-agent-tabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.125rem 1.25rem;
  padding-inline: 0.125rem;
  border-block-end: var(--project-border-width) solid var(--project-border);
}
.subject-project .project-agent-panel .project-agent-tabs button {
  position: relative;
  margin-block-end: -1px;
  padding: 0.55rem 0.125rem 0.65rem;
  border: 0;
  border-block-end: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--project-muted);
  font: inherit;
  font-size: var(--project-font-size-secondary);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
}
.subject-project .project-agent-panel .project-agent-tabs button:hover:not(:disabled) {
  background: transparent;
  color: var(--project-text);
  border-block-end-color: var(--project-border-strong);
}
.subject-project .project-agent-panel .project-agent-tabs button[aria-selected=true] {
  color: var(--project-highlight);
  border-block-end-color: var(--project-highlight);
}
.subject-project .project-agent-panel .project-agent-tabs button:focus-visible {
  outline: 0.125rem solid var(--project-focus);
  outline-offset: -0.125rem;
  border-radius: var(--project-radius-sm);
}
.subject-project .project-agent-panel .project-agent-tab-panels,
.subject-project .project-agent-panel .project-agent-tab-panel,
.subject-project .project-agent-panel .project-agent-tab-stack {
  display: grid;
  gap: var(--project-space-4);
  min-inline-size: 0;
  justify-items: stretch;
}
.subject-project .project-agent-panel .project-agent-tab-panel[hidden] { display: none !important; }
.subject-project .project-agent-panel .project-agent-tab-panel > *,
.subject-project .project-agent-panel .project-agent-tab-panel > :where(.project-agent-block, .agent-ability-workbench) {
  justify-self: stretch;
  min-inline-size: 0;
}
.subject-project .project-agent-panel .project-agent-branch-settings > .project-agent-stack { justify-self: stretch; min-inline-size: 0; }
.subject-project .project-agent-panel .project-agent-branch-config > summary,
.subject-project .project-agent-panel .ac-config-section > summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.5rem;
  min-inline-size: 0;
  list-style: none;
  cursor: pointer;
  color: var(--project-text);
  font-size: var(--project-font-size-secondary);
  font-weight: 650;
  line-height: 1.35;
}
.subject-project .project-agent-panel .project-agent-branch-config > summary::-webkit-details-marker,
.subject-project .project-agent-panel .ac-config-section > summary::-webkit-details-marker { display: none; }
.subject-project .project-agent-panel .project-agent-branch-config > summary::before,
.subject-project .project-agent-panel .ac-config-section > summary::before {
  content: "";
  flex: none;
  inline-size: 0.375rem;
  block-size: 0.375rem;
  margin-inline-start: 0.1rem;
  border-inline-end: 1.5px solid var(--project-muted);
  border-block-end: 1.5px solid var(--project-muted);
  transform: rotate(-45deg);
  transition: transform 120ms ease;
}
.subject-project .project-agent-panel .project-agent-branch-config[open] > summary::before,
.subject-project .project-agent-panel .ac-config-section[open] > summary::before { transform: rotate(45deg); }
.subject-project .project-agent-panel .project-agent-branch-config > summary:focus-visible,
.subject-project .project-agent-panel .ac-config-section > summary:focus-visible {
  outline: 0.125rem solid var(--project-focus);
  outline-offset: -0.125rem;
  border-radius: inherit;
}
.subject-project .project-agent-panel .project-agent-branch-config-hint {
  margin-inline-start: auto;
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  font-weight: 400;
  text-align: end;
}
.subject-project .project-agent-panel .project-agent-branch-config-body {
  margin-block-start: var(--project-space-3);
  padding-block-start: var(--project-space-3);
  border-block-start: var(--project-border-width) solid var(--project-border);
  min-inline-size: 0;
}
.subject-project .project-agent-panel .ac-branch-config { gap: var(--project-space-3); min-inline-size: 0; }
.subject-project .project-agent-panel .ac-branch-config-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--project-space-2);
}
.subject-project .project-agent-panel .ac-branch-config-head p { margin: 0; }
.subject-project .project-agent-panel .ac-branch-config-form { gap: var(--project-space-4); }
.subject-project .project-agent-panel .ac-config-primary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
  gap: var(--project-space-3);
  align-items: start;
  max-inline-size: 48rem;
  min-inline-size: 0;
}
.subject-project .project-agent-panel .ac-config-primary label { min-inline-size: 0; }
.subject-project .project-agent-panel .ac-config-primary input { inline-size: 100%; max-inline-size: 28rem; }
.subject-project .project-agent-panel .ac-config-section {
  min-inline-size: 0;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-md);
  background: var(--project-canvas);
}
.subject-project .project-agent-panel .ac-config-section > summary { padding: 0.65rem 0.75rem; }
.subject-project .project-agent-panel .ac-config-section[open] > summary {
  border-block-end: var(--project-border-width) solid var(--project-border);
}
.subject-project .project-agent-panel .ac-config-section > summary > .ac-disclosure-note {
  margin-inline-start: auto;
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  font-weight: 400;
  text-align: end;
  overflow-wrap: anywhere;
}
.subject-project .project-agent-panel .ac-config-section-body {
  display: grid;
  gap: var(--project-space-3);
  padding: 0.75rem;
  min-inline-size: 0;
}
.subject-project .project-agent-panel .ac-config-section-body > p { margin: 0; }
.subject-project .project-agent-panel .ac-config-section-body .project-agent-config-form {
  inline-size: 100%;
  max-inline-size: none;
  justify-self: stretch;
  gap: var(--project-space-3);
  min-inline-size: 0;
}
.subject-project .project-agent-panel .ac-config-section-body fieldset.project-agent-config-form {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}
.subject-project .project-agent-panel .ac-config-section-body fieldset.project-agent-config-form > legend {
  padding: 0;
  margin-block-end: 0.35rem;
  color: var(--project-text);
  font-size: var(--project-font-size-secondary);
  font-weight: 650;
}
.subject-project .project-agent-panel .ac-config-section-body .project-agent-config-form p {
  margin: 0;
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  line-height: 1.55;
}
.subject-project .project-agent-panel .ac-config-section-body details > summary {
  cursor: pointer;
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
  font-weight: 600;
}
.subject-project .project-agent-panel .ac-config-section-body .project-agent-branch-tools { gap: 0.55rem; }
.subject-project .project-agent-panel .ac-config-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--project-space-3);
}
.subject-project .project-agent-panel .ac-config-actions .ac-muted {
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
}
.subject-project .project-agent-panel .project-agent-placeholder {
  display: grid;
  place-items: center;
  align-content: center;
  gap: var(--project-space-2);
  min-block-size: 16rem;
  padding: var(--project-space-4);
  border: var(--project-border-width) dashed var(--project-border-strong);
  border-radius: var(--project-radius-lg);
  background: color-mix(in srgb, var(--project-surface) 62%, transparent);
  text-align: center;
}
.subject-project .project-agent-panel .project-agent-placeholder h4 { margin: 0; font-size: 1rem; font-weight: 650; }
.subject-project .project-agent-panel .project-agent-placeholder p { margin: 0; max-inline-size: 28rem; line-height: 1.6; }
.subject-project .project-agent-panel .project-agent-loading { margin: 0; padding: var(--project-space-5, 1.25rem); color: var(--project-muted); }
.subject-project .project-agent-panel .project-agent-unavailable h4 { margin: 0; }
.subject-project .project-agent-panel .project-agent-unavailable p { margin: 0; line-height: 1.6; }
.subject-project .project-agent-panel .project-agent-overview .project-agent-identity {
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  overflow-wrap: anywhere;
}
.subject-project .project-agent-panel .project-agent-display-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 0.625rem;
  inline-size: 100%;
}
.subject-project .project-agent-panel .project-agent-display-form label { flex: 1 1 14rem; min-inline-size: 0; }
.subject-project .project-agent-panel .project-agent-display-form input { inline-size: 100%; }
.subject-project .project-agent-panel .project-agent-block > .project-agent-stack { justify-self: stretch; min-inline-size: 0; }
.subject-project .project-agent-panel .project-agent-overview h4 { margin: 0; }
.subject-project .project-agent-panel .project-agent-overview .project-agent-block-head { justify-items: start; }
.subject-project .project-agent-panel .project-agent-cards {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--project-space-2);
  align-content: start;
}
.subject-project .project-agent-panel .project-agent-filters { padding: var(--project-space-3); }
.subject-project .project-agent-panel .project-agent-card button {
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem 0.75rem;
  border-radius: var(--project-radius-md);
  background: var(--project-surface);
}
.subject-project .project-agent-panel .project-agent-card button:hover { background: var(--project-hover); }
.subject-project .project-agent-panel .project-agent-card button[aria-expanded=true] {
  background: color-mix(in srgb, var(--project-highlight) 9%, var(--project-surface));
  border-color: color-mix(in srgb, var(--project-highlight) 48%, var(--project-border));
  box-shadow: inset 3px 0 0 var(--project-highlight);
}
.subject-project .project-agent-panel .project-agent-tile {
  border: var(--project-border-width) solid var(--project-border);
  background: var(--project-field);
  color: var(--project-text);
  font-size: 0.8125rem;
}
.subject-project .project-agent-panel .project-agent-card button[aria-expanded=true] .project-agent-tile {
  border-color: transparent;
  background: var(--project-highlight);
  color: var(--project-on-highlight);
}
.subject-project .project-agent-panel .project-agent-chevron { rotate: 0deg; font-size: 0.9375rem; }
.subject-project .project-agent-panel .project-agent-card-content { gap: 0.25rem; }
.subject-project .project-agent-panel .project-agent-card-content strong { font-size: var(--project-font-size-body); }
.subject-project .project-agent-panel .project-agent-card-description { line-height: 1.4; }
.subject-project .project-agent-panel .project-danger-zone h3 { margin: 0; }
.subject-project .project-agent-panel .project-danger-copy { min-inline-size: 0; }
.subject-project .project-agent-panel .project-danger-copy strong { font-size: var(--project-font-size-body); }
.subject-project .project-agent-panel .project-danger-copy p { margin: 0.25rem 0 0; font-size: var(--project-font-size-secondary); line-height: 1.5; }

.subject-project .project-agent-panel .project-agent-block > .project-agent-usage-options,
.subject-project .project-agent-panel .project-agent-block > .project-agent-usage-counts {
  justify-self: stretch;
  min-inline-size: 0;
}

@container (min-width: 52rem) {
  .subject-project .project-agent-panel .project-agent-layout {
    grid-template-columns: minmax(17.5rem, 21rem) minmax(0, 1fr);
  }
  .subject-project .project-agent-panel .project-agent-detail {
    grid-column: 2;
    grid-row: 1;
  }
  .subject-project .project-agent-panel .project-agent-hero {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
  }
  .subject-project .project-agent-panel .project-agent-back { display: none; }
  .subject-project .project-agent-panel .project-agent-hero-actions { justify-content: flex-end; }
}
@container (max-width: 51.999rem) {
  .subject-project .project-agent-panel .project-agent-detail.project-agent-placeholder { display: none; }
}
`;
