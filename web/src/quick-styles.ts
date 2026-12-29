export const quickStyles = `
.subject-project .quick-chat {
  max-inline-size: 38rem;
  margin: clamp(1rem, 16vh, 10rem) auto 1rem;
  color: var(--project-text);
}
.subject-project .quick-chat .quick-label {
  display: flex; align-items: center; gap: .5rem;
  font-weight: 600; font-size: var(--project-font-size-body);
}
.subject-project .quick-label span {
  display: grid; place-items: center; inline-size: 2rem; block-size: 2rem;
  border-radius: 50%; background: var(--project-accent); color: var(--project-on-accent);
}
.subject-project .quick-chat h2 { margin: 1rem 0 .5rem; font-size: clamp(1.4rem, 3vw, 2rem); }
.subject-project .quick-chat p {
  margin: .5rem 0 1rem; line-height: 1.6; color: var(--project-muted); font-size: var(--project-font-size-secondary);
}
.subject-project .quick-chat [role=alert] { color: var(--project-danger); }
.subject-project .quick-chat form {
  display: grid; gap: .75rem; grid-template-columns: minmax(0, 1fr);
  padding: .875rem; background: var(--project-surface);
  border: 1px solid var(--project-border-strong); border-radius: 1rem;
}
.subject-project .quick-chat form:focus-within { border-color: var(--project-focus); }
.subject-project .quick-chat textarea {
  box-sizing: border-box; inline-size: 100%; resize: vertical; padding: .25rem;
  min-block-size: 5rem; background: transparent; border: none; color: inherit; font: inherit;
}
.subject-project .quick-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.subject-project .quick-empty-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.subject-project .quick-chat .quick-configure {
  background: var(--project-accent); color: var(--project-on-accent);
}
.subject-project .quick-actions select {
  max-inline-size: min(100%, 20rem); min-inline-size: 0;
  font: inherit; color: inherit; background: var(--project-field); border: none;
  padding: .5rem; border-radius: .5rem; text-overflow: ellipsis;
}
.subject-project .quick-launch, .subject-project .quick-chat button, .subject-project .quick-dialog > button {
  flex: none; cursor: pointer; background: var(--project-field); color: var(--project-text);
  padding: .5rem .875rem; border: none; border-radius: .5rem; font: inherit;
}
.subject-project .quick-launch { margin-inline: .5rem; font-size: var(--project-font-size-secondary); }
.subject-project .quick-chat button[type=submit] {
  margin-inline-start: auto; background: var(--project-accent); color: var(--project-on-accent);
}
.subject-project .quick-chat button:disabled { opacity: .5; cursor: default; }
.subject-project .quick-dialog {
  inline-size: min(38rem, 85vw); padding: 1.25rem; background: var(--project-canvas);
  color: var(--project-text); border: 1px solid var(--project-border); border-radius: 1rem;
}
.subject-project .quick-dialog::backdrop { background: var(--project-dialog-overlay); }
.subject-project .quick-dialog > button { float: right; }
.subject-project .quick-dialog .quick-chat { margin: 0; }
`;
