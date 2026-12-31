import type { PropType } from "vue";
import { defineComponent, h, onUnmounted, ref, shallowRef, watch } from "vue";
import type { ManagementApi, Workspace, WorkspaceEntry } from "./api.ts";
import { errorText, notice } from "./controls.ts";
import { workspaceBrowserStyles } from "./workspace-browser-styles.ts";

type PreviewState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly path: string }
  | { readonly status: "error"; readonly path: string; readonly message: string }
  | {
      readonly status: "text";
      readonly path: string;
      readonly name: string;
      readonly mime: string;
      readonly size: number;
      readonly truncated: boolean;
      readonly maxBytes?: number;
      readonly content: string;
    }
  | {
      readonly status: "image";
      readonly path: string;
      readonly name: string;
      readonly mime: string;
      readonly size: number;
      readonly url: string;
    }
  | {
      readonly status: "binary";
      readonly path: string;
      readonly name: string;
      readonly size: number;
    }
  | {
      readonly status: "too_large";
      readonly path: string;
      readonly name: string;
      readonly size: number;
      readonly maxBytes: number;
    };

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

function decodeBase64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export const WorkspaceBrowser = defineComponent({
  props: {
    api: { type: Object as PropType<ManagementApi>, required: true },
    projectId: { type: String, required: true },
    workspace: { type: Object as PropType<Workspace>, required: true },
  },
  emits: {
    close: () => true,
  },
  setup(props, { emit }) {
    const currentPath = ref("");
    const parentPath = ref<string | null>(null);
    const entries = shallowRef<readonly WorkspaceEntry[]>([]);
    const total = ref(0);
    const nextOffset = ref<number | null>(null);
    const loadingList = ref(false);
    const listError = ref("");
    const preview = shallowRef<PreviewState>({ status: "idle" });
    const copyState = ref<"idle" | "copied" | "failed">("idle");
    let listRequest: AbortController | undefined;
    let previewRequest: AbortController | undefined;
    let copyTimer: number | undefined;
    let imageUrl: string | null = null;

    function revokeImage() {
      if (imageUrl) {
        URL.revokeObjectURL(imageUrl);
        imageUrl = null;
      }
    }

    function clearPreview() {
      previewRequest?.abort();
      revokeImage();
      copyState.value = "idle";
      preview.value = { status: "idle" };
    }

    async function loadDirectory(path: string, append = false) {
      const offset = append ? (nextOffset.value ?? 0) : 0;
      if (append && nextOffset.value === null) return;
      listRequest?.abort();
      const request = new AbortController();
      listRequest = request;
      loadingList.value = true;
      listError.value = "";
      try {
        const page = await props.api.workspaceBrowse(
          props.projectId, props.workspace.workspace_id, path, offset, request.signal,
        );
        if (request.signal.aborted) return;
        currentPath.value = page.path;
        parentPath.value = page.parent;
        total.value = page.total;
        nextOffset.value = page.next_offset;
        entries.value = append ? [...entries.value, ...page.entries] : page.entries;
      } catch (failure) {
        if (!request.signal.aborted) {
          listError.value = errorText(failure, "无法读取 Workspace 目录内容。");
          if (!append) {
            entries.value = [];
            nextOffset.value = null;
          }
        }
      } finally {
        if (listRequest === request) loadingList.value = false;
      }
    }

    async function openFile(path: string) {
      previewRequest?.abort();
      const request = new AbortController();
      previewRequest = request;
      revokeImage();
      copyState.value = "idle";
      preview.value = { status: "loading", path };
      try {
        const first = await props.api.workspaceFilePreview(
          props.projectId, props.workspace.workspace_id, path, 0, request.signal,
        );
        if (request.signal.aborted) return;
        if (first.kind === "binary") {
          preview.value = { status: "binary", path: first.path, name: first.name, size: first.size };
          return;
        }
        if (first.kind === "too_large") {
          preview.value = {
            status: "too_large", path: first.path, name: first.name,
            size: first.size, maxBytes: first.max_bytes ?? 0,
          };
          return;
        }
        if (first.kind === "image") {
          const chunks: Uint8Array<ArrayBuffer>[] = first.data ? [decodeBase64Bytes(first.data)] : [];
          let cursor = first.next_offset;
          while (cursor !== null) {
            const next = await props.api.workspaceFilePreview(
              props.projectId, props.workspace.workspace_id, path, cursor, request.signal,
            );
            if (request.signal.aborted) return;
            if (next.kind !== "image" || !next.data) break;
            chunks.push(decodeBase64Bytes(next.data));
            cursor = next.next_offset;
          }
          const url = URL.createObjectURL(new Blob(chunks, { type: first.mime }));
          imageUrl = url;
          preview.value = {
            status: "image", path: first.path, name: first.name,
            mime: first.mime, size: first.size, url,
          };
          return;
        }
        const parts: string[] = [first.content ?? ""];
        let cursor = first.next_offset;
        while (cursor !== null) {
          const next = await props.api.workspaceFilePreview(
            props.projectId, props.workspace.workspace_id, path, cursor, request.signal,
          );
          if (request.signal.aborted) return;
          if (next.kind !== "text") break;
          parts.push(next.content ?? "");
          cursor = next.next_offset;
        }
        preview.value = {
          status: "text", path: first.path, name: first.name, mime: first.mime,
          size: first.size, truncated: first.truncated, maxBytes: first.max_bytes,
          content: parts.join(""),
        };
      } catch (failure) {
        if (!request.signal.aborted) {
          preview.value = {
            status: "error", path, message: errorText(failure, "无法预览该文件内容。"),
          };
        }
      }
    }

    async function copyText(content: string) {
      clearTimeout(copyTimer);
      try {
        if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
        await navigator.clipboard.writeText(content);
        copyState.value = "copied";
      } catch {
        copyState.value = "failed";
      }
      copyTimer = window.setTimeout(() => { copyState.value = "idle"; }, 2000);
    }

    watch(() => `${props.projectId}:${props.workspace.workspace_id}`, () => {
      clearPreview();
      currentPath.value = "";
      parentPath.value = null;
      void loadDirectory("");
    }, { immediate: true });

    onUnmounted(() => {
      listRequest?.abort();
      previewRequest?.abort();
      clearTimeout(copyTimer);
      revokeImage();
    });

    function renderPreview() {
      const state = preview.value;
      if (state.status === "idle") {
        return h("p", { class: "ws-preview-note" }, "从左侧目录选择文件进行只读预览。");
      }
      if (state.status === "loading") {
        return h("p", { class: "ws-preview-note", role: "status" }, `正在读取 ${state.path}…`);
      }
      if (state.status === "error") {
        return [notice(state.message)];
      }
      if (state.status === "binary") {
        return [
          h("div", { class: "ws-preview-head" }, [
            h("div", { class: "ws-preview-meta" }, [h("strong", state.path), h("span", formatBytes(state.size))]),
          ]),
          h("p", { class: "ws-preview-note" }, "该文件为二进制格式，暂不支持直接预览。"),
        ];
      }
      if (state.status === "too_large") {
        return [
          h("div", { class: "ws-preview-head" }, [
            h("div", { class: "ws-preview-meta" }, [h("strong", state.path), h("span", formatBytes(state.size))]),
          ]),
          h("p", { class: "ws-preview-note" },
            `该图像超过预览大小上限（${formatBytes(state.maxBytes)}），暂不支持直接预览。`),
        ];
      }
      if (state.status === "image") {
        return [
          h("div", { class: "ws-preview-head" }, [
            h("div", { class: "ws-preview-meta" }, [
              h("strong", state.path),
              h("span", state.mime),
              h("span", formatBytes(state.size)),
            ]),
          ]),
          h("img", { class: "ws-preview-image", src: state.url, alt: state.name }),
        ];
      }
      return [
        h("div", { class: "ws-preview-head" }, [
          h("div", { class: "ws-preview-meta" }, [
            h("strong", state.path),
            h("span", state.mime),
            h("span", formatBytes(state.size)),
          ]),
          h("button", {
            type: "button", class: "ws-btn ws-btn-sm",
            onClick: () => { void copyText(state.content); },
          }, copyState.value === "copied" ? "已复制" : copyState.value === "failed" ? "复制失败" : "复制内容"),
        ]),
        state.truncated && h("p", { class: "ws-preview-note", role: "status" },
          `文件较大，仅展示前 ${formatBytes(state.maxBytes ?? 131072)} 只读预览。`),
        h("pre", { class: "ws-preview-code" }, h("code", state.content)),
      ];
    }

    return () => {
      const segments = currentPath.value ? currentPath.value.split("/") : [];
      const activePreviewPath = preview.value.status === "idle" ? null : preview.value.path;
      return h("section", { class: "ws-browser", "aria-label": "Workspace 文件预览" }, [
        h("style", workspaceBrowserStyles),
        h("header", { class: "ws-browser-head" }, [
          h("h3", `文件浏览 · ${props.workspace.name}`),
          h("div", { class: "ws-browser-toolbar" }, [
            parentPath.value !== null && h("button", {
              type: "button", class: "ws-btn ws-btn-sm", disabled: loadingList.value,
              onClick: () => { void loadDirectory(parentPath.value ?? ""); },
            }, "上级目录"),
            h("button", {
              type: "button", class: "ws-btn ws-btn-sm", disabled: loadingList.value,
              onClick: () => { void loadDirectory(currentPath.value); },
            }, "刷新目录"),
            h("button", {
              type: "button", class: "ws-btn ws-btn-sm ws-btn-ghost",
              onClick: () => emit("close"),
            }, "关闭浏览"),
          ]),
        ]),
        h("nav", { class: "ws-breadcrumbs", "aria-label": "目录路径" }, [
          h("button", {
            type: "button", class: "ws-crumb",
            onClick: () => { void loadDirectory(""); },
          }, props.workspace.name),
          ...segments.flatMap((segment, index) => {
            const target = segments.slice(0, index + 1).join("/");
            return [
              h("span", { class: "ws-crumb-sep", "aria-hidden": "true" }, "/"),
              h("button", {
                type: "button", class: "ws-crumb",
                onClick: () => { void loadDirectory(target); },
              }, segment),
            ];
          }),
        ]),
        notice(listError.value),
        h("div", { class: "ws-browser-grid" }, [
          h("div", { class: "ws-browser-list-pane", role: "region", "aria-label": "目录内容" }, [
            loadingList.value && !entries.value.length && h("p", { class: "ws-preview-note", role: "status" }, "正在读取目录…"),
            !loadingList.value && !listError.value && !entries.value.length
              && h("p", { class: "ws-preview-note" }, "当前目录为空。"),
            entries.value.length > 0 && h("ul", { class: "ws-entry-list" }, entries.value.map((entry) =>
              h("li", { key: entry.path }, [
                h("button", {
                  type: "button", class: "ws-entry-btn",
                  "aria-current": entry.kind === "file" && activePreviewPath === entry.path ? "true" : undefined,
                  onClick: () => {
                    if (entry.kind === "directory") {
                      void loadDirectory(entry.path);
                    } else {
                      void openFile(entry.path);
                    }
                  },
                }, [
                  h("span", { "aria-hidden": "true" }, entry.kind === "directory" ? "▸" : "·"),
                  h("span", { class: "ws-entry-name", title: entry.name }, entry.name),
                  entry.size !== null && h("span", { class: "ws-entry-size" }, formatBytes(entry.size)),
                ]),
              ]))),
            nextOffset.value !== null && h("button", {
              type: "button", class: "ws-btn ws-btn-sm", disabled: loadingList.value,
              onClick: () => { void loadDirectory(currentPath.value, true); },
            }, loadingList.value ? "正在加载…" : `加载更多（${entries.value.length}/${total.value}）`),
          ]),
          h("div", { class: "ws-browser-preview-pane", role: "region", "aria-label": "文件内容预览" },
            renderPreview()),
        ]),
      ]);
    };
  },
});
