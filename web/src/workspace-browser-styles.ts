export const workspaceBrowserStyles = `
.subject-project .workspace-panel .ws-browser {
  display: grid;
  gap: 0.75rem;
  padding: 1rem;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-lg);
  background: var(--project-surface);
}
.subject-project .workspace-panel .ws-browser-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.subject-project .workspace-panel .ws-browser-head h3 {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 650;
}
.subject-project .workspace-panel .ws-browser-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
}
.subject-project .workspace-panel .ws-breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  padding: 0.375rem 0.625rem;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-md);
  background: var(--project-field);
  font-size: var(--project-font-size-caption);
}
.subject-project .workspace-panel .ws-crumb {
  appearance: none;
  border: 0;
  padding: 0.125rem 0.375rem;
  border-radius: var(--project-radius-sm);
  background: transparent;
  color: var(--project-text);
  font: inherit;
  cursor: pointer;
}
.subject-project .workspace-panel .ws-crumb:hover { background: var(--project-hover); }
.subject-project .workspace-panel .ws-crumb-sep { color: var(--project-muted); }
.subject-project .workspace-panel .ws-browser-grid {
  display: grid;
  grid-template-columns: minmax(14rem, 18rem) minmax(0, 1fr);
  gap: 0.75rem;
  min-inline-size: 0;
}
.subject-project .workspace-panel .ws-browser-list-pane,
.subject-project .workspace-panel .ws-browser-preview-pane {
  display: grid;
  align-content: start;
  gap: 0.5rem;
  min-inline-size: 0;
  min-block-size: 14rem;
  max-block-size: 30rem;
  overflow: auto;
  padding: 0.75rem;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-md);
  background: var(--project-canvas);
}
.subject-project .workspace-panel .ws-entry-list {
  display: grid;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.subject-project .workspace-panel .ws-entry-btn {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.375rem 0.5rem;
  border: var(--project-border-width) solid transparent;
  border-radius: var(--project-radius-sm);
  background: transparent;
  color: var(--project-text);
  font: inherit;
  font-size: var(--project-font-size-secondary);
  text-align: start;
  cursor: pointer;
}
.subject-project .workspace-panel .ws-entry-btn:hover { background: var(--project-hover); }
.subject-project .workspace-panel .ws-entry-btn[aria-current=true] {
  border-color: var(--project-highlight);
  background: color-mix(in srgb, var(--project-highlight) 12%, var(--project-surface));
  font-weight: 600;
}
.subject-project .workspace-panel .ws-entry-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subject-project .workspace-panel .ws-entry-size {
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.subject-project .workspace-panel .ws-preview-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-block-end: 0.5rem;
  border-block-end: var(--project-border-width) solid var(--project-border);
}
.subject-project .workspace-panel .ws-preview-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  min-inline-size: 0;
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
}
.subject-project .workspace-panel .ws-preview-meta strong {
  color: var(--project-text);
  font-size: var(--project-font-size-secondary);
  overflow-wrap: anywhere;
}
.subject-project .workspace-panel .ws-preview-code {
  margin: 0;
  padding: 0.75rem;
  overflow: auto;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-sm);
  background: var(--project-surface);
  color: var(--project-text);
  font-family: ui-monospace, "SFMono-Regular", Consolas, monospace;
  font-size: var(--project-font-size-caption);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.subject-project .workspace-panel .ws-preview-image {
  display: block;
  max-inline-size: 100%;
  max-block-size: 22rem;
  object-fit: contain;
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-sm);
  background: var(--project-surface);
}
.subject-project .workspace-panel .ws-preview-note {
  margin: 0;
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
}
.subject-project .workspace-panel .ws-card-browse {
  justify-self: start;
  margin-block-start: 0.25rem;
}
@container workspace-view (width < 42rem) {
  .subject-project .workspace-panel .ws-browser-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
`;
