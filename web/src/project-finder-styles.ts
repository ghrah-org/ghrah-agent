export const projectFinderStyles = `
.subject-project .project-find-trigger {
  appearance: none;
  flex: none;
  display: grid;
  inline-size: 2.625rem;
  block-size: 2.625rem;
  padding: 0;
  place-items: center;
  border: var(--project-border-width) solid var(--project-border-strong);
  border-radius: 50%;
  background: var(--project-surface);
  color: var(--project-text);
  cursor: pointer;
  font: inherit;
}
.subject-project .project-find-trigger:hover {
  border-color: var(--project-text);
  background: var(--project-hover);
}
.subject-project .project-finder-dialog {
  box-sizing: border-box;
  inline-size: min(30rem, calc(100vw - 1.5rem));
  max-inline-size: calc(100vw - 1.5rem);
  max-block-size: min(32rem, calc(100dvh - 2rem));
  padding: var(--project-space-4);
  border: var(--project-border-width) solid var(--project-dialog-border, var(--project-border));
  border-radius: var(--project-radius-lg);
  background: var(--project-canvas);
  color: var(--project-text);
}
.subject-project .project-finder-dialog::backdrop {
  background: var(--project-dialog-overlay);
}
.subject-project .project-finder-shell {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  gap: var(--project-space-3);
  max-block-size: calc(min(32rem, 100dvh - 2rem) - 2 * var(--project-space-4));
  min-inline-size: 0;
}
.subject-project .project-finder-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--project-space-2);
}
.subject-project .project-finder-header h2 {
  margin: 0;
  font-size: var(--ghrah-ui-font-size-section-title, 1rem);
}
.subject-project .project-finder-search {
  box-sizing: border-box;
  inline-size: 100%;
  padding: var(--ghrah-ui-space-text-3, var(--project-control-padding-block))
    var(--ghrah-ui-space-text-6, var(--project-control-padding-inline));
  border: var(--project-border-width) solid var(--project-border-strong);
  border-radius: var(--project-radius-md);
  background: var(--project-field);
  color: var(--project-text);
  font: inherit;
}
.subject-project .project-finder-search::placeholder {
  color: var(--project-muted);
}
.subject-project .project-finder-search:focus-visible,
.subject-project .project-finder-dialog button:focus-visible {
  outline: 0.125rem solid var(--project-focus);
  outline-offset: -0.125rem;
}
.subject-project .project-finder-list {
  display: grid;
  gap: var(--project-space-1);
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden auto;
  min-block-size: 0;
}
.subject-project .project-finder-option {
  appearance: none;
  display: grid;
  grid-template-columns: 2.25rem minmax(0, 1fr);
  align-items: center;
  gap: var(--project-space-3);
  inline-size: 100%;
  padding: var(--project-space-2) var(--project-space-3);
  border: var(--project-border-width) solid var(--project-border);
  border-radius: var(--project-radius-md);
  background: var(--project-surface);
  color: var(--project-text);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.subject-project .project-finder-option:hover,
.subject-project .project-finder-option[data-active=true] {
  border-color: var(--project-highlight);
  background: var(--project-hover);
}
.subject-project .project-finder-avatar {
  display: grid;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  place-items: center;
  border-radius: 50%;
  background: var(--project-field);
  color: var(--project-text);
  font-size: var(--project-font-size-caption);
  font-weight: 700;
}
.subject-project .project-finder-option[aria-current=true] .project-finder-avatar {
  background: var(--project-highlight);
  color: var(--project-on-highlight);
}
.subject-project .project-finder-body {
  display: grid;
  gap: 0.1875rem;
  min-inline-size: 0;
}
.subject-project .project-finder-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--project-space-2);
  min-inline-size: 0;
}
.subject-project .project-finder-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.subject-project .project-finder-title .project-status-chip {
  font-size: var(--project-font-size-caption);
}
.subject-project .project-finder-current {
  background: color-mix(in srgb, var(--project-highlight) 16%, var(--project-surface));
  color: var(--project-highlight);
}
.subject-project .project-finder-description {
  display: -webkit-box;
  overflow: hidden;
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.subject-project .project-finder-empty {
  margin: 0;
  padding: var(--project-space-4) var(--project-space-3);
  border: var(--project-border-width) dashed var(--project-border-strong);
  border-radius: var(--project-radius-md);
  color: var(--project-muted);
  font-size: var(--project-font-size-secondary);
  text-align: center;
}
.subject-project .project-finder-more {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--project-space-2);
  padding-block-start: var(--project-space-2);
  border-block-start: var(--project-border-width) solid var(--project-border);
}
.subject-project .project-finder-more-hint {
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
}
.subject-project .project-finder-more-btn {
  appearance: none;
  padding: var(--ghrah-ui-space-text-2, 0.25em) var(--ghrah-ui-space-text-5, 0.625em);
  border: var(--project-border-width) solid var(--project-border-strong);
  border-radius: var(--project-radius-md);
  background: var(--project-surface);
  color: var(--project-text);
  font: inherit;
  font-size: var(--project-font-size-secondary);
  cursor: pointer;
}
.subject-project .project-finder-more-btn:hover:not(:disabled) {
  background: var(--project-hover);
}
.subject-project .project-finder-more-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
`;
