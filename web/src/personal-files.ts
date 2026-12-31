// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { computed, h, nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import { managementApi } from "./api.ts";
import { filePage, readArtifact, type Artifact, type Chat } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";
import type { TurnData } from "./room/turn-data.ts";

export function usePersonalFiles(host: ObserverHost, current: Ref<Chat | null>, turns: Ref<readonly TurnData[]>, log: Ref<HTMLElement | undefined>) {
  const api = managementApi(host);
  const page = shallowRef<ReturnType<typeof filePage>>();
  const failed = ref(false);
  const loading = ref(false);
  const modal = ref<HTMLDialogElement>();
  const selected = shallowRef<Artifact>();
  const preview = ref("");
  const download = ref("");
  let unsupported = false;
  let reader: AbortController | undefined;
  let viewer: AbortController | undefined;

  function close() {
    viewer?.abort();
    modal.value?.close();
    if (download.value) URL.revokeObjectURL(download.value);
    download.value = preview.value = "";
    selected.value = undefined;
  }
  function reset() {
    reader?.abort();
    page.value = undefined;
    failed.value = loading.value = false;
    close();
  }
  onUnmounted(reset);
  watch(() => current.value?.chat_id, reset, { flush: "sync" });
  watch(() => {
    const last = turns.value.at(-1);
    // 生成过程中不反复拉取文件列表。审批、结束和切换工作区时再同步。
    if (!last || ["pending", "processing", "pausing", "resume_queued"].includes(last.state)) return;
    return [current.value?.chat_id, last.delivery_id, last.state].join("/");
  }, key => { if (key) void refresh(); });

  async function refresh(before: number | null = null) {
    const chat = current.value;
    if (!chat || unsupported) return;
    reader?.abort();
    reader = new AbortController();
    const { signal } = reader;
    failed.value = false;
    loading.value = true;
    try {
      const result = filePage(await api.call("personal-chat-files", { chat_id: chat.chat_id, before }, signal), before);
      if (signal.aborted) return;
      const old = page.value;
      if (old && before && result.workspace && old.workspace === result.workspace) result.items.unshift(...old.items);
      const el = log.value;
      const follow = !before && el && el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      page.value = result;
      await nextTick();
      if (!signal.aborted && follow) el.scrollTop = el.scrollHeight;
    } catch (error) {
      if (signal.aborted) return;
      if (object(error) && (error.code === "NOT_SUPPORTED" || error.code === "ROUTE_UNAVAILABLE")) {
        unsupported = true;
      } else failed.value = true;
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }

  async function open(file: Artifact) {
    const chat = current.value;
    if (!chat || !page.value?.items.includes(file)) return;
    close();
    viewer = new AbortController();
    const { signal } = viewer;
    selected.value = file;
    preview.value = "正在打开…";
    await nextTick();
    if (signal.aborted) return;
    modal.value?.showModal();
    try {
      const bytes = await readArtifact(file, offset => api.call("personal-chat-files", {
        chat_id: chat.chat_id, file_id: file.file_id, offset,
      }, signal));
      if (signal.aborted) return;
      preview.value = new TextDecoder().decode(bytes) || "（空文件）";
      if (/\.(md|markdown|txt)$/i.test(file.name)) {
        download.value = URL.createObjectURL(new Blob([bytes], { type: "text/plain;charset=utf-8" }));
      }
    } catch {
      if (!signal.aborted) preview.value = "无法打开这次保存的版本。文件可能已修改或移走，请查看最新回复或稍后重试。";
    }
  }

  function cards(delivery: string) {
    return page.value?.items.filter(f => f.delivery_id === delivery).map(file =>
      h("button", { key: file.file_id, disabled: file.current === false, class: "pc-file", onClick: () => open(file),
        "aria-label": "查看 " + file.name }, [
        h("span", [h("strong", file.name), h("small", (file.workspace ?? page.value?.workspace) + " · " + file.size + " 字节")]),
        h("span", file.current === false ? "请切回原目录" : "查看"),
      ]));
  }

  const shellUnavailable = computed(() => {
    const p = page.value;
    if (!p) return null;
    if (p.shellUnavailable) return p.shellUnavailable;
    if (p.powershellCompat) return "PowerShell 兼容模式 · 桌面隐私隔离有限，请仅运行可信项目";
    return null;
  });

  function status(showName: boolean) {
    if (failed.value) return h("button", { class: "pc-place", onClick: () => refresh() }, "文件暂不可用 · 重试");
    if (!page.value) return null;
    const { workspace, next } = page.value;
    if (!showName && !next) return null;
    return h("small", { class: "pc-place" }, [
      showName ? workspace ?? "文件暂不可用" : "",
      next && h("button", { disabled: loading.value, onClick: () => refresh(next) }, "加载更早的文件"),
    ]);
  }

  function dialog() {
    const file = selected.value;
    return file && h("dialog", { ref: modal, class: "pc-preview", "aria-label": file.name, onClose: close }, [
      h("strong", file.name),
      h("pre", preview.value),
      h("footer", [
        download.value && h("a", { href: download.value, download: file.name.split(/[\\/]/).pop() }, "下载文件"),
        h("button", { onClick: close }, "关闭"),
      ]),
    ]);
  }
  function changed() {
    reset();
    void refresh();
  }
  return { cards, status, dialog, changed, shellUnavailable };
}
