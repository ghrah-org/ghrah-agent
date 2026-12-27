export const agentFileStyles = `
.subject-project .file-settings-anchor {
  container-type: inline-size;
  justify-self: stretch;
  min-inline-size: 0;
  scroll-margin-block: 1rem;
  padding-block: 1rem;
  border-block: 1px solid var(--project-border);
}
.subject-project .agent-file-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  min-inline-size: 0;
}
.subject-project .agent-file-settings :is(p,h4,ul) { margin: 0; }
.subject-project .agent-file-settings :is(small,code) {
  display: block;
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
  overflow-wrap: anywhere;
}
.subject-project .agent-file-settings :is(.file-heading,.file-rows li,.file-row) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}
.subject-project .agent-file-settings .file-heading { justify-content: space-between; }
.subject-project .agent-file-settings .file-confirm { display: flex; align-items: center; cursor: pointer; }
.subject-project .file-confirm input { accent-color: var(--project-highlight); }
.subject-project .agent-file-settings .file-row label { flex: 1 1 13rem; }
.subject-project .agent-file-settings :is(input,select) { min-inline-size: 0; }
.subject-project .agent-file-settings .file-modes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: 0.5rem;
  padding: 0;
  border: 0;
  margin: 0;
  min-inline-size: 0;
}
.subject-project .agent-file-settings legend { margin-block-end: 0.375rem; }
.subject-project .agent-file-settings .file-mode {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem;
  border: 1px solid var(--project-border);
  border-radius: var(--project-radius-md);
  color: var(--project-text);
  cursor: pointer;
}
.subject-project .agent-file-settings .file-mode input {
  margin: 0;
  inline-size: 1rem;
  block-size: 1rem;
  flex: none;
  accent-color: var(--project-highlight);
}
.subject-project .agent-file-settings .file-mode.chosen {
  border-color: var(--project-highlight);
  background: color-mix(in srgb, var(--project-highlight) 7%, var(--project-surface));
}
.subject-project .agent-file-settings .file-rows { list-style: none; padding: 0; }
.subject-project .agent-file-settings .file-rows li { padding-block: 0.5rem; }
.subject-project .agent-file-settings .file-rows li + li { border-block-start: 1px solid var(--project-border); }
.subject-project .agent-file-settings .file-place { min-inline-size: 0; flex: 1 1 11rem; }
.subject-project .agent-file-settings .file-preview {
  display: grid;
  gap: 0.375rem;
  padding: 0.75rem;
  background: var(--project-field);
  border-radius: var(--project-radius-md);
}
.subject-project .agent-file-settings .file-preview ul {
  padding-inline-start: 1.2rem;
  max-block-size: 15rem;
  overflow: auto;
}
.subject-project .agent-file-settings :is(.file-warning,[role=alert]) { color: var(--project-danger); }
.subject-project .agent-file-settings .file-primary {
  background: var(--project-accent);
  border-color: var(--project-accent);
  color: var(--project-on-accent);
}
.subject-project .file-settings-anchor summary {
  cursor: pointer;
  font-weight: 600;
  padding-block: 0.375rem;
}
.subject-project .file-picker > input { inline-size: 100%; margin-block: 0.375rem; }
.subject-project .file-picker .file-rows { max-block-size: 17rem; overflow: auto; }
.subject-project .file-attach { margin-block-start: 0.5rem; }
.subject-project .file-attach > p { margin-block: 0.25rem 0.5rem; color: var(--project-muted); }
@container (max-width: 36rem) {
  .subject-project .agent-file-settings .file-place { flex-basis: 100%; }
  .subject-project .file-settings-anchor .ws-attach-grid { grid-template-columns: minmax(0, 1fr); }
}
`;
