// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, renderSlot, shallowRef, watch, type PropType } from "vue";
import { managementApi } from "./api.ts";
import { readDraft, writeDraft } from "./composer/draft.ts";
import { avatar, greeting } from "./personal-art.ts";
import { accepted, chatList, draftEndpoint, newId, restoreDraft, type Chat, type Send } from "./personal-data.ts";
import { personalStyles } from "./personal-styles.ts";
import { object } from "./room/attachment-data.ts";
import { deliveryLabel, isTurnControlTarget } from "./room/turn-data.ts";
import { personalApproval, usePersonalHistory } from "./personal-history.ts";
import { usePersonalDirectories } from "./personal-directories.ts";
import { usePersonalFiles } from "./personal-files.ts";
import { WorkspaceApproval } from "./room/workspace-approval.ts";
import type { ApprovalAnswer } from "./room/human-input-data.ts";
import { PersonalModelMenu } from "./personal-model-menu.ts";
import { RoomCard, roomCardStyles } from "./room/room-card.ts";
import { attachmentErrors, turnCard } from "./room/turn-card.ts";
import { usePersonalAttachments } from "./personal-attachments.ts";
import { PersonalSkills } from "./personal-skills.ts";
import { PersonalOptions } from "./personal-options.ts";
import type { ChatConnectionsScope } from "./settings-contract.ts";
import { templatesApi } from "./template-client.ts";

function code(error: unknown) {
  return object(error) && typeof error.code === "string" ? error.code : "";
}

const errors: Record<string, string> = {
  ATTACHMENT_NOT_FOUND: "此对话的附件不可用，请移除后重新添加。",
  WORKSPACE_UNAVAILABLE: "工作目录无法使用，请重新选择。消息已保留。",
  WORKSPACE_CHANGED: "工作区已经改变，请核对当前目录后再发送。",
  START_REQUIRED: "助手已停用。要重新启动并发送这条消息吗？",
  MODEL_CHANGED: "对话的模型已变更，请核对模型后再发送。",
  REVISION_CONFLICT: "对话已在其他窗口修改，请核对后重试。",
  CHAT_PENDING: "暂未收到投递回执。请直接重试以核对原消息。",
  CHAT_BUSY: "请先等待或停止当前回复。",
  ROOM_READ_ONLY: "当前对话已无法继续，可以另开对话。",
  INVALID_ARGUMENT: "请检查输入内容和消息长度。",
  AGENT_UNAVAILABLE: "助手暂未就绪，请稍后重试。",
  ACCESS_DENIED: "当前没有发送权限。",
  IDEMPOTENCY_CONFLICT: "请求与原消息不符，请先查看历史记录。",
};

export const PersonalChat = defineComponent({
  props: { host: { type: Object as PropType<ObserverHost>, required: true } },
  emits: ["workbench"],
  setup({ host }, { emit, slots }) {
    const api = managementApi(host);
    const life = new AbortController();
    const { signal } = life;
    const name = ref("小九");
    const list = shallowRef<Chat[]>([]);
    const before = ref<number | null>(null);
    const listing = ref(false);
    const archived = ref(false);
    let directory: AbortController | undefined;
    let selection: AbortController | undefined;
    const listError = ref(false);
    const current = shallowRef<Chat | null>(null);
    const models = shallowRef<readonly string[]>([]);
    const endpoint = ref("");
    const checking = ref(false);
    const modelError = ref(false);
    const configuring = ref(false);
    const skillsEnabled = ref(false);
    const settingsReady = ref(false);
    let catalog: AbortController | undefined;
    const input = ref<HTMLTextAreaElement>();
    const history = usePersonalHistory(host, current);
    const { log, turns, reading, waiting, active } = history;
    const files = usePersonalFiles(host, current, turns, log);
    const nav = ref<HTMLElement>();
    const text = ref("");
    const busy = ref(false);
    const problem = ref("");
    let attempt: Send | null = null;
    const outgoing = shallowRef<Send | null>(null);
    const away = ref(false);
    const copied = ref("");
    const copyFailed = ref("");
    let copyTimer: number | undefined;

    function trackScroll() {
      const el = log.value;
      away.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 100;
    }
    function toBottom() {
      if (log.value) log.value.scrollTop = log.value.scrollHeight;
      away.value = false;
    }
    watch(turns, rows => {
      const request = outgoing.value;
      if (request && rows.some(row => row.client_request_id === request.client_request_id)) {
        outgoing.value = null;
      }
    });
    async function copyReply(id: string, value: string) {
      const chat = current.value?.chat_id;
      let ok = false;
      try { await navigator.clipboard.writeText(value); ok = true; } catch { /* 保留手动复制。 */ }
      if (signal.aborted || current.value?.chat_id !== chat) return;
      copied.value = ok ? id : "";
      copyFailed.value = ok ? "" : id;
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => { copied.value = copyFailed.value = ""; }, 2000);
    }
    onUnmounted(() => window.clearTimeout(copyTimer));
    const attachments = usePersonalAttachments(host, current, busy, () => edit(text.value));
    const folders = usePersonalDirectories(host, current, waiting, () => {
      edit(text.value);
      if (current.value) files.changed();
      focus();
    });

    function key() { return "ghrah.personal.v1." + (current.value?.chat_id ?? "new"); }
    function save() {
      const draft = { text: text.value, attempt, attachments: attachments.draft.value, directory: folders.draft.value, endpoint: endpoint.value, base: current.value?.endpoint };
      try { writeDraft(host, key(), JSON.stringify(draft)); }
      catch { /* 禁用存储时仍可在当前页面重试。 */ }
    }
    function edit(value: string) {
      text.value = value;
      attempt = null;
      problem.value = "";
      save();
    }
    function focus() { void nextTick(() => input.value?.focus()); }

    async function loadList() {
      if (listing.value) return;
      directory = new AbortController();
      const pending = directory.signal;
      listing.value = true;
      listError.value = false;
      try {
        const page = chatList(await api.call("personal-chat-list", { before: before.value, archived: archived.value }, pending));
        if (pending.aborted) return;
        name.value = page.name;
        skillsEnabled.value = page.skills;
        attachments.enabled.value = page.attachments;
        const ids = new Set(list.value.map(c => c.chat_id));
        list.value = list.value.concat(page.items.filter(c => !ids.has(c.chat_id)));
        before.value = page.next;
      } catch {
        if (!pending.aborted) listError.value = true;
      } finally { if (!pending.aborted) listing.value = false; }
    }

    function showList(archive: boolean) {
      directory?.abort();
      listing.value = false;
      archived.value = archive;
      before.value = null;
      list.value = [];
      void loadList();
    }

    function update(chat: Chat) {
      if (chat.chat_id !== current.value?.chat_id) return;
      current.value = chat;
      if (archived.value !== chat.archived) showList(chat.archived);
      else list.value = list.value.map(c => c.chat_id === chat.chat_id ? chat : c);
    }

    async function refreshChat(conflict = "REVISION_CONFLICT") {
      const chat = current.value;
      if (!chat) return;
      selection?.abort();
      selection = new AbortController();
      const pending = selection.signal;
      try {
        const [latest] = chatList(await api.call("personal-chat-list", { chat_id: chat.chat_id }, pending)).items;
        if (pending.aborted) return;
        if (!latest || latest.chat_id !== chat.chat_id || latest.room_id !== chat.room_id
            || latest.project_id !== chat.project_id) throw new TypeError();
        update(latest);
        if (chat.endpoint !== latest.endpoint && !attempt) conflict = "MODEL_CHANGED";
        if (conflict) {
          if (conflict === "MODEL_CHANGED") {
            endpoint.value = latest.endpoint;
            attempt = null;
            save();
          }
          problem.value = conflict;
          void history.read();
        }
      } catch { if (!pending.aborted && conflict) problem.value = conflict; }
    }

    async function refreshModels() {
      catalog?.abort();
      catalog = new AbortController();
      const request = catalog.signal;
      checking.value = true;
      modelError.value = false;
      try {
        const options = await templatesApi(host).endpoints(request);
        if (request.aborted) return;
        models.value = options;
        endpoint.value = draftEndpoint(options, endpoint.value, attempt);
        if (!current.value && text.value) save();
      } catch {
        if (!request.aborted) modelError.value = true;
      } finally {
        if (!request.aborted) checking.value = false;
      }
    }

    const connections: ChatConnectionsScope = {
      connectionsOnly: true, open: true, route: "connections",
      setAvailable() { settingsReady.value = true; },
      close() {
        if (!configuring.value || signal.aborted) return;
        configuring.value = false;
        void refreshModels();
        focus();
      },
    };

    function select(chat: Chat | null, sending = false) {
      if (!sending) outgoing.value = null;
      away.value = false;
      copied.value = copyFailed.value = "";
      selection?.abort();
      history.reset();
      if (!chat && archived.value) showList(false);
      current.value = chat;
      problem.value = "";
      let raw = null;
      try { raw = readDraft(host, key()); } catch { /* 存储不可用。 */ }
      const draft = restoreDraft(raw, chat);
      folders.reset(draft.directory);
      attachments.reset(draft.attachments);
      text.value = draft.text;
      attempt = draft.attempt;
      endpoint.value = chat ? draft.endpoint || chat.endpoint : draftEndpoint(models.value, draft.endpoint, attempt);
      if (attempt) problem.value = "UNKNOWN";
      if (chat) {
        void history.read();
        void refreshChat("");
        void nextTick(() => nav.value?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
      }
      focus();
    }

    function canSend(model: string) {
      return !folders.applying.value && !folders.loading.value && !folders.failed.value
        && (!folders.current.value.path || folders.current.value.available || !!attempt)
        && !busy.value && !waiting.value && !history.stopping.value && !current.value?.archived
        && !history.readOnly.value && !history.failed.value && !(reading.value && !history.older.value)
        && !configuring.value && !modelError.value && !checking.value
        && !attachments.blocked.value && (!!text.value.trim() || !!attachments.ids.value.length)
        && (!attempt || JSON.stringify(attempt.attachment_ids ?? []) === JSON.stringify(attachments.ids.value))
        && models.value.includes(model);
    }

    async function send(confirm = false) {
      const model = endpoint.value;
      if (!canSend(model) || (problem.value === "START_REQUIRED" && !confirm)) return;
      const request = attempt ?? {
        chat_id: current.value?.chat_id ?? attachments.draft.value?.chat_id ?? newId(), client_request_id: newId(),
        ...(attachments.ids.value.length ? { attachment_ids: attachments.ids.value } : {}),
        ...(current.value ? (folders.current.value.revision ? { workspace_revision: folders.current.value.revision } : {})
          : folders.draft.value ? { directory: folders.draft.value } : {}),
        mode: current.value ? "existing" : "new", endpoint: model, text: text.value,
        ...(current.value && model !== current.value.endpoint ? { expected_endpoint: current.value.endpoint } : {}),
      };
      selection?.abort();
      attempt = request;
      save();
      busy.value = true;
      outgoing.value = request;
      void nextTick(toBottom);
      problem.value = "";
      try {
        const ack = await api.call("personal-chat-send", { ...request, confirm_start: confirm }, signal);
        if (signal.aborted) return;
        const chat = accepted(ack, request, current.value);
        const draft = attachments.draft.value;
        if (draft) {
          if (draft.project_id !== chat.project_id || draft.room_id !== chat.room_id) throw new TypeError();
          chat.title = draft.title;
        }
        attachments.remove(request.attachment_ids ?? []);
        if (archived.value) showList(false);
        list.value = [chat, ...list.value.filter(c => c.chat_id !== chat.chat_id)];
        const continuing = !!current.value;
        if (continuing) current.value = chat;
        else {
          endpoint.value = "";
          folders.draft.value = undefined;
        }
        edit("");
        if (continuing) void history.read(false, true);
        else select(chat, true);
      } catch (error) {
        outgoing.value = null;
        problem.value = code(error) || "UNKNOWN";
        if (["BRANCH_CONFIGURATION_CONFLICT", "BRANCH_HEAD_CONFLICT"].includes(problem.value)) {
          problem.value = "MODEL_CHANGED";
        }
        if (problem.value === "MODEL_CHANGED" || problem.value === "ROOM_READ_ONLY") {
          await refreshChat(problem.value);
        } else if (problem.value === "REVISION_CONFLICT" || problem.value === "WORKSPACE_UNAVAILABLE") {
          if (problem.value === "REVISION_CONFLICT") problem.value = "WORKSPACE_CHANGED";
          attempt = null;
          save();
          await folders.load();
          if (current.value) files.changed();
        } else if (problem.value === "CHAT_BUSY") {
          await history.read();
        } else if (problem.value === "MODEL_UNAVAILABLE") {
          problem.value = "";
          void refreshModels();
        }
      }
      finally { busy.value = false; focus(); }
    }

    onMounted(() => { select(null); void loadList(); void refreshModels(); });
    onUnmounted(() => { life.abort(); catalog?.abort(); directory?.abort(); selection?.abort(); });

    function face() { return h("span", { class: "pc-avatar", innerHTML: avatar }); }
    function message(value: string | ReturnType<typeof attachments.message>, mine = false) {
      return h("div", { class: ["pc-message", mine && "pc-mine"] }, [
        !mine && face(), h("div", { class: "pc-bubble" }, value),
      ]);
    }
    function opening() {
      return h("div", { class: "pc-greeting" }, [
        h("div", { innerHTML: greeting }),
        message("嗨，我是" + name.value + "！\n想聊点什么？也可以直接把任务发给我。"),
        !text.value && h("div", { class: "pc-prompts" }, ["整理会议记录", "一起写点东西", "制定学习计划"].map(label =>
          h("button", { disabled: busy.value, onClick: () => { edit(label === "整理会议记录" ? "请把下面的会议记录整理成行动清单，保存为 Markdown 文件。\n\n" : label + "，"); focus(); } }, label))),
      ]);
    }
    return () => {
      const chat = current.value;
      const model = endpoint.value;
      const target = active.value;
      const pending = outgoing.value;
      const readOnly = chat?.archived || history.readOnly.value;
      const unavailable = !!model && !models.value.includes(model);
      const missing = !checking.value && !modelError.value && (unavailable || !models.value.length);
      const confirm = problem.value === "START_REQUIRED";
      return h("section", { class: "subject-direct", "aria-label": "私聊" }, [
        h("style", roomCardStyles + personalStyles),
        files.dialog(),
        folders.panel(),
        h("aside", [
          h("button", { class: "pc-new", disabled: busy.value || !chat, onClick: () => select(null) }, "＋  新对话"),
          h("select", { "aria-label": "对话列表", value: archived.value ? "archive" : "recent", disabled: busy.value,
            onChange(e: Event) { showList((e.target as HTMLSelectElement).value === "archive"); } }, [
            h("option", { value: "recent" }, "最近对话"), h("option", { value: "archive" }, "已归档"),
          ]),
          h("nav", { ref: nav, "aria-label": archived.value ? "已归档" : "最近对话" }, [
            ...list.value.map(c => h("button", { key: c.chat_id, title: c.title, disabled: busy.value,
              "aria-current": chat?.chat_id === c.chat_id, onClick: () => select(c) }, c.title)),
            !list.value.length && !listing.value && !listError.value && h("small", archived.value ? "暂无归档对话" : "发出消息后，对话会保存在这里"),
            (before.value || listError.value) && h("button", { disabled: listing.value, onClick: loadList },
              listError.value ? "重试读取对话" : "加载更多"),
          ]),
          h("button", { disabled: busy.value, onClick: () => emit("workbench") }, "项目工作台  ↗"),
        ]),
        h("div", { class: "pc-main" }, [
          h("header", [face(), h("strong", name.value), chat && h("small", chat.title),
            chat && files.status(!folders.enabled.value || !!readOnly),
            skillsEnabled.value && h(PersonalSkills, { host, disabled: busy.value || configuring.value }),
            chat && h(PersonalOptions, { key: chat.chat_id, host, chat, disabled: busy.value || configuring.value,
              waiting: waiting.value || !!attempt || reading.value || history.failed.value,
              onUpdated(c: Chat) {
                selection?.abort();
                update(c);
                problem.value = "";
                if (c.archived !== chat.archived) void history.read();
                if (!c.archived) focus();
              },
              onRefresh: () => void refreshChat(),
            }),
          ]),
          h("div", { class: "pc-history room-card-surface", ref: log, onScroll: trackScroll }, [
            h("div", { class: "pc-width", role: "log" }, [
              !chat && !pending && opening(),
              history.before.value && h("button", { class: "pc-earlier", disabled: reading.value,
                onClick: () => history.read(true) },
              history.older.value ? "正在读取…" : history.earlierFailed.value ? "重试读取更早的消息" : "加载更早的消息"),
              ...turns.value.map(t => {
                const card = turnCard(t, name.value, history.preview(t));
                const approval = personalApproval(t);
                return h("div", { key: t.delivery_id }, [
                  message(attachments.message(t), true),
                  chat && card ? h("div", { class: "pc-message" }, [
                    face(), h(RoomCard, {
                      ...card, roomId: chat.room_id, projectId: chat.project_id, direct: true,
                      now: history.now.value, activity: history.failed.value && card.activity
                        ? { ...card.activity, phase: "stale" } : card.activity,
                    }),
                  ]) : message(t.error && attachmentErrors[t.error] || deliveryLabel(t)),
                  approval && h(WorkspaceApproval, {
                    key: approval.request_id, request: approval,
                    canRespond: !readOnly && folders.current.value.access !== "off" && history.canRespond.value && !history.stopping.value,
                    respond: (answer: ApprovalAnswer) => history.respond(t, answer),
                  }),
                  files.cards(t.delivery_id),
                  t.reply?.text && h("div", { class: "pc-actions" }, [
                    h("button", { type: "button", onClick: () => copyReply(t.delivery_id, t.reply!.text) },
                      copied.value === t.delivery_id ? "已复制" : copyFailed.value === t.delivery_id ? "复制失败，请手动复制" : "复制回复"),
                  ]),
                  !readOnly && (t.state === "failed" || t.state === "interrupted") && t.text.trim()
                    && h("div", { class: "pc-actions" }, [
                      h("button", { type: "button", disabled: busy.value || !!attempt || !!text.value || !!attachments.ids.value.length,
                        onClick: () => { edit(t.text); focus(); } }, "重新填入文本"),
                      t.blocks?.some(b => b.type !== "text") && h("small", "附件需重新添加"),
                    ]),
                ]);
              }),
              pending && h("div", { key: pending.client_request_id }, [
                message([pending.text, pending.attachment_ids?.length ? "附件 × " + pending.attachment_ids.length : ""].filter(Boolean).join("\n"), true),
                h("small", { class: "pc-pending", role: "status" },
                  busy.value ? "正在发送…" : history.failed.value ? "已发送，等待同步" : "已发送，等待回复…"),
              ]),
              !pending && reading.value && !turns.value.length && h("small", "正在读取对话…"),
              history.failed.value && h("button", { onClick: () => history.read() }, "暂时无法读取回复，点击重试"),
            ]),
            away.value && h("button", { type: "button", class: "pc-jump", onClick: toBottom }, "↓ 回到底部"),
          ]),
          readOnly ? h("div", { class: "pc-width pc-bottom" }, [
            h("small", chat?.archived ? "这段对话已归档。恢复后可继续发送消息。" : "当前对话只读。"),
          ]) : h("div", { class: "pc-width pc-bottom" }, [
            history.stopFailed.value && target && h("div", { role: "alert" }, "未能确认停止，请查看回复状态后重试。"),
            chat && model !== chat.endpoint && !missing && h("div", { role: "status" },
              "从下一条消息起，此对话将使用 " + model + "。"),
            configuring.value && h("div", { class: "pc-config", role: "status" }, [
              renderSlot(slots, "navigation", { ...connections }, () => [
                h("span", "当前实例未提供 AgentConf Client 配置入口。"),
              ]),
              !settingsReady.value && h("button", { type: "button", onClick: connections.close }, "取消打开"),
            ]),
            !configuring.value && (missing || modelError.value) && h("div", { role: "status" }, [
              modelError.value ? "暂时无法读取模型列表。" : unavailable
                ? "原模型不可用，请重新选择或配置模型。"
                : "先写下想说的话，连接模型后再发送。",
              h("button", { disabled: checking.value, onClick: refreshModels }, "刷新模型"),
            ]),
            problem.value && h("div", { role: "alert" }, [
              errors[problem.value] ?? "还未确认发送结果。可用原消息重试。",
              confirm && h("button", { disabled: !canSend(model), onClick: () => send(true) }, "启动并发送"),
            ]),
            h("div", {
              class: "pc-compose",
              onDragover(e: DragEvent) { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); },
              onDrop(e: DragEvent) {
                if (!e.dataTransfer?.files.length) return;
                e.preventDefault();
                void attachments.add(Array.from(e.dataTransfer.files));
              },
            }, [
              ...attachments.tray(),
              h("textarea", {
                ref: input, rows: 3, value: busy.value ? "" : text.value, readOnly: busy.value, "aria-label": "消息",
                placeholder: "给" + name.value + "发消息…",
                onInput: (e: Event) => edit((e.target as HTMLTextAreaElement).value),
                onPaste(e: ClipboardEvent) {
                  if (!attachments.enabled.value || e.clipboardData?.getData("text/plain")) return;
                  const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith("image/"));
                  if (images.length) { e.preventDefault(); void attachments.add(images); }
                },
                onKeydown(e: KeyboardEvent) {
                  if (e.key === "Enter" && !e.isComposing && !e.shiftKey && e.keyCode !== 229) {
                    e.preventDefault();
                    void send();
                  }
                },
              }),
              h("footer", [
                attachments.button(busy.value || configuring.value),
                h(PersonalModelMenu, {
                  key: chat?.chat_id ?? "new", model, models: models.value,
                  disabled: busy.value || configuring.value, locked: waiting.value || history.stopping.value,
                  checking: checking.value, failed: modelError.value,
                  onConfigure() { settingsReady.value = false; configuring.value = true; },
                  onChoose(name: string) { endpoint.value = name; edit(text.value); focus(); },
                }),
                waiting.value ? h("button", { class: "pc-send", key: "stop",
                  disabled: !isTurnControlTarget(target) || history.stopping.value,
                  onClick: () => target && history.stop(target) },
                history.stopping.value ? "正在停止…" : target ? "停止回复" : "等待回复…") :
                h("button", { class: "pc-send", key: "send", disabled: !canSend(model) || confirm, onClick: () => send() },
                  busy.value ? "正在发送…" : attempt ? "重试" : "发送 ↑"),
              ]),
            ]),
            folders.statusBar(busy.value || configuring.value),
          ]),
        ]),
      ]);
    };
  },
});
