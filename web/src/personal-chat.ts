// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, renderSlot, shallowRef, type PropType } from "vue";
import { managementApi } from "./api.ts";
import { readDraft, writeDraft } from "./composer/draft.ts";
import avatar from "./icons/project.svg";
import greeting from "./personal-greeting.svg";
import { accepted, chatList, draftEndpoint, newId, openingSelection, restoreDraft, type Chat, type DirectoryGrant, type Send } from "./personal-data.ts";
import { personalStyles } from "./personal-styles.ts";
import { object } from "./room/attachment-data.ts";
import { deliveryLabel, isTurnControlTarget } from "./room/turn-data.ts";
import { personalInput, usePersonalHistory } from "./personal-history.ts";
import { useWorkspaceSidebar } from "./personal-sidebar.ts";
import { PersonalToolbar, toolbarIcon, type ChatOrder, type ChatFilter } from "./personal-toolbar.ts";
import { usePersonalDirectories } from "./personal-directories.ts";
import { usePersonalFiles } from "./personal-files.ts";
import { WorkspaceApproval } from "./room/workspace-approval.ts";
import { HumanInputForm } from "./room/human-input-form.ts";
import type { ApprovalAnswer, AskAnswer } from "./room/human-input-data.ts";
import { usePersonalReasoning } from "./personal-reasoning.ts";
import { PersonalModelMenu } from "./personal-model-menu.ts";
import { RoomCard, roomCardStyles } from "./room/room-card.ts";
import { modelErrors, turnCard } from "./room/turn-card.ts";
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
  PRESET_CHANGED: "新会话权限已更新。请点击左侧工作区的 ＋，核对权限后再发送。草稿已保留。",
  START_REQUIRED: "助手已停用。要重新启动并发送这条消息吗？",
  MODEL_CHANGED: "对话的模型或推理强度已变更，请核对后再发送。",
  REASONING_UNAVAILABLE: "当前模型无法使用所选推理强度，请恢复默认或切换模型。",
  REVISION_CONFLICT: "对话已在其他窗口修改，请核对后重试。",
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
    const archived = ref<boolean | null>(false);
    const order = ref<ChatOrder>("recent");
    const query = ref("");
    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    let directory: AbortController | undefined;
    let selection: AbortController | undefined;
    const listError = ref(false);
    const current = shallowRef<Chat | null>(null);
    const restoring = ref(true);
    const selectionKey = "ghrah.personal.v1.selected";
    let lastChat: string | null = null;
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
    const sidebar = useWorkspaceSidebar(host, current, archived, select, query);
    const { nav, drawer } = sidebar;
    let draftId = "new";
    const text = ref("");
    const busy = ref(false);
    const problem = ref("");
    let attempt: Send | null = null;
    const reasoning = usePersonalReasoning(api, current, endpoint, models, () => edit(text.value));
    const attachments = usePersonalAttachments(host, current, busy, () => edit(text.value));
    const folders = usePersonalDirectories(host, current, waiting, () => {
      edit(text.value);
      if (current.value) files.changed();
      focus();
    }, {
      locate: sidebar.locate, remember: sidebar.remember, preset: sidebar.preset,
      refresh: () => showList(archived.value),
      registered(dir, revision, start) {
        sidebar.remember(dir, revision);
        if (start || (!current.value && folders.draft.value?.path === dir.path)) {
          select(null, { ...dir, preset_revision: revision });
        }
      },
    });

    function key() { return "ghrah.personal.v1." + (current.value?.chat_id ?? draftId); }
    function save() {
      const draft = { ...reasoning.selected.value, text: text.value, attempt, attachments: attachments.draft.value, directory: folders.draft.value, endpoint: endpoint.value, base: current.value?.endpoint };
      try { writeDraft(host, key(), JSON.stringify(draft)); }
      catch { /* 禁用存储时仍可在当前页面重试。 */ }
    }
    function edit(value: string) {
      restoring.value = false;
      if (!current.value) {
        try { writeDraft(host, selectionKey, draftId); } catch { /* 禁用存储时仅保留当前输入。 */ }
      }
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
        const page = chatList(await api.call("personal-chat-list", {
          before: before.value, archived: archived.value,
          ...(order.value !== "recent" && { order: order.value }),
          ...(query.value.trim() && { query: query.value.trim() }),
        }, pending));
        if (pending.aborted) return;
        name.value = page.name;
        skillsEnabled.value = page.skills;
        attachments.enabled.value = page.attachments;
        const items = [...page.items];
        let saved = items.find(c => c.chat_id === lastChat && !c.archived);
        if (restoring.value && !saved && page.next && lastChat) {
          const older = chatList(await api.call("personal-chat-list", { chat_id: lastChat }, pending));
          if (pending.aborted) return;
          saved = older.items.find(c => c.chat_id === lastChat && !c.archived);
          if (saved) items.push(saved);
        }
        const refreshPresets = before.value === null && (!query.value.trim() || !sidebar.supported.value || sidebar.failed.value);
        if (items.length || refreshPresets) await sidebar.load(items, pending, refreshPresets);
        if (pending.aborted) return;
        const ids = new Set(list.value.map(c => c.chat_id));
        list.value = list.value.concat(items.filter(c => !ids.has(c.chat_id)));
        before.value = page.next;
        if (restoring.value) {
          restoring.value = false;
          const resume = saved ?? items.find(c => !c.archived);
          if (resume) select(resume);
        }
      } catch {
        if (!pending.aborted) listError.value = true;
      } finally { if (!pending.aborted) listing.value = false; }
    }

    function showList(archive: boolean | null, delay = false) {
      restoring.value = false;
      clearTimeout(searchTimer);
      directory?.abort();
      listing.value = delay;
      listError.value = false;
      archived.value = archive;
      before.value = null;
      list.value = [];
      if (delay) searchTimer = setTimeout(() => { listing.value = false; void loadList(); }, 180);
      else void loadList();
    }

    function search(value: string) {
      if (query.value === value) return;
      query.value = value;
      showList(archived.value, !!value.trim());
    }

    function update(chat: Chat) {
      if (chat.chat_id !== current.value?.chat_id) return;
      const previous = current.value;
      current.value = chat;
      if (previous.archived !== chat.archived && archived.value !== null) showList(chat.archived);
      else if (previous.title !== chat.title && (query.value.trim() || order.value === "title")) showList(archived.value);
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
            reasoning.reset();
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

    function select(chat: Chat | null, directory?: DirectoryGrant, initial = false) {
      drawer.value = false;
      if (!initial) draftId = directory ? "new-" + directory.token : "new";
      selection?.abort();
      history.reset();
      if (!chat && (archived.value || query.value)) {
        query.value = "";
        showList(archived.value === true ? false : archived.value);
      }
      current.value = chat;
      problem.value = "";
      let raw = null;
      try { raw = readDraft(host, key()); } catch { /* 存储不可用。 */ }
      const draft = restoreDraft(initial && restoring.value ? null : raw, chat);
      if (!initial) {
        restoring.value = false;
        try { writeDraft(host, selectionKey, chat?.chat_id ?? draftId); } catch { /* 存储不可用。 */ }
      }
      const folder = draft.attempt ? draft.directory : directory ?? draft.directory;
      folders.reset(folder);
      if (!chat) sidebar.folded.value.delete(folder?.path ?? "default");
      attachments.reset(draft.attachments);
      text.value = draft.text;
      attempt = draft.attempt;
      reasoning.reset(draft.reasoning);
      endpoint.value = chat ? draft.endpoint || chat.endpoint : draftEndpoint(models.value, draft.endpoint, attempt);
      if (attempt) problem.value = "UNKNOWN";
      if (directory) save();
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
        && !busy.value && !waiting.value && !history.controlling.value && !current.value?.archived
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
        ...reasoning.fields(),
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
        if (archived.value || query.value.trim() || order.value !== "recent") {
          showList(archived.value === true ? false : archived.value);
        } else list.value = [chat, ...list.value.filter(c => c.chat_id !== chat.chat_id)];
        const continuing = !!current.value;
        if (continuing) current.value = chat;
        else {
          endpoint.value = "";
          folders.draft.value = undefined;
        }
        reasoning.reset();
        edit("");
        if (continuing) void history.read(false, true);
        else select(chat);
      } catch (error) {
        problem.value = code(error) || "UNKNOWN";
        if (["BRANCH_CONFIGURATION_CONFLICT", "BRANCH_HEAD_CONFLICT"].includes(problem.value)) {
          problem.value = "MODEL_CHANGED";
        }
        if (problem.value === "MODEL_CHANGED" || problem.value === "ROOM_READ_ONLY") {
          await refreshChat(problem.value);
        } else if (problem.value === "REVISION_CONFLICT" || problem.value === "WORKSPACE_UNAVAILABLE") {
          if (problem.value === "REVISION_CONFLICT") {
            problem.value = !current.value && request.directory?.preset_revision ? "PRESET_CHANGED" : "WORKSPACE_CHANGED";
          }
          attempt = null;
          save();
          await folders.load();
          if (current.value) files.changed();
          else if (problem.value === "PRESET_CHANGED") showList(false);
        } else if (problem.value === "CHAT_BUSY") {
          await history.read();
        } else if (problem.value === "REASONING_UNAVAILABLE") {
          attempt = null;
          save();
          void refreshModels();
        } else if (problem.value === "MODEL_UNAVAILABLE") {
          problem.value = "";
          void refreshModels();
        }
      }
      finally { busy.value = false; focus(); }
    }

    onMounted(() => {
      let saved = null, raw = null;
      try { saved = readDraft(host, selectionKey); raw = readDraft(host, key()); } catch { /* 无暂存时打开最近对话。 */ }
      const initial = openingSelection(saved, restoreDraft(raw, null));
      lastChat = initial.chatId ?? null;
      draftId = initial.draftId;
      restoring.value = initial.resume;
      select(null, undefined, true);
      void loadList();
      void refreshModels();
    });
    onUnmounted(() => { clearTimeout(searchTimer); life.abort(); catalog?.abort(); directory?.abort(); selection?.abort(); });

    function face() { return h("img", { class: "pc-avatar", src: avatar, alt: "", draggable: false }); }
    function message(value: string | ReturnType<typeof attachments.message>, mine = false) {
      return h("div", { class: ["pc-message", mine && "pc-mine"] }, [
        !mine && face(), h("div", { class: "pc-bubble" }, value),
      ]);
    }
    function opening() {
      return h("div", { class: "pc-greeting" }, [
        h("img", { class: "illustration", src: greeting, alt: "", draggable: false }),
        message("嗨，我是" + name.value + "！\n想聊点什么？也可以直接把任务发给我。"),
        !text.value && h("div", { class: "pc-prompts" }, ["整理会议记录", "一起写点东西", "制定学习计划"].map(label =>
          h("button", { disabled: busy.value, onClick: () => { edit(label === "整理会议记录" ? "请把下面的会议记录整理成行动清单，保存为 Markdown 文件。\n\n" : label + "，"); focus(); } }, label))),
      ]);
    }
    return () => {
      const chat = current.value;
      const model = endpoint.value;
      const target = active.value;
      const readOnly = chat?.archived || history.readOnly.value;
      const unavailable = !!model && !models.value.includes(model);
      const missing = !checking.value && !modelError.value && (unavailable || !models.value.length);
      const confirm = problem.value === "START_REQUIRED";
      const navigating = busy.value || folders.applying.value || configuring.value;
      function add(folder?: string) {
        restoring.value = false;
        folders.open(true, folder);
      }
      return h("section", { class: "subject-direct", "aria-label": "私聊" }, [
        h("style", roomCardStyles + personalStyles),
        files.dialog(),
        folders.panel(),
        drawer.value && h("button", { class: "pc-curtain", "aria-label": "关闭侧栏", onClick: () => { drawer.value = false; } }),
        h("aside", { class: drawer.value && "pc-open", onKeydown(e: KeyboardEvent) {
          if (e.key === "Escape") drawer.value = false;
        } }, [
          h("button", { class: "pc-new", disabled: navigating, onClick: () => select(null) }, [toolbarIcon("plus"), "新会话"]),
          h(PersonalToolbar, {
            filter: archived.value === null ? "all" : archived.value ? "archive" : "active",
            order: order.value, query: query.value, supported: sidebar.supported.value,
            disabled: navigating || folders.loading.value, onCreate: () => add(), onSearch: search,
            onOrder(value: ChatOrder) { order.value = value; showList(archived.value); },
            onFilter(value: ChatFilter) { showList(value === "all" ? null : value === "archive"); },
          }),
          h("nav", { ref: nav, "aria-label": "会话列表", "aria-busy": listing.value }, [
            sidebar.failed.value && h("button", { onClick: () => showList(archived.value) }, "重试读取工作区分组"),
            ...sidebar.render(list.value, folders.draft.value?.path, navigating, add, () => folders.open()),
            !list.value.length && !listError.value && h("small", { role: "status" }, listing.value ? "正在读取会话…"
              : query.value.trim() ? "未找到匹配的会话" : archived.value ? "暂无归档会话" : "发出消息后，会话会保存在这里"),
            (before.value || listError.value) && h("button", { disabled: listing.value, onClick: loadList },
              listError.value ? "重试读取对话" : "加载更多"),
          ]),
          h("button", { disabled: busy.value, onClick: () => emit("workbench") }, "项目工作台  ↗"),
        ]),
        h("div", { class: "pc-main" }, [
          h("header", [
            h("button", { class: "pc-sidebar-toggle", "aria-label": "工作区和会话", "aria-expanded": drawer.value,
              onClick: () => { drawer.value = !drawer.value; } }, "☰"),
            face(), h("strong", name.value), chat && h("small", chat.title),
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
          h("div", { class: "pc-history room-card-surface", ref: log }, [
            h("div", { class: "pc-width", role: "log" }, [
              !chat && (restoring.value && listing.value ? h("small", "正在读取最近对话…") : opening()),
              history.before.value && h("button", { class: "pc-earlier", disabled: reading.value,
                onClick: () => history.read(true) },
              history.older.value ? "正在读取…" : history.earlierFailed.value ? "重试读取更早的消息" : "加载更早的消息"),
              ...turns.value.map(t => {
                const card = turnCard(t, name.value, history.preview(t));
                const request = personalInput(t);
                const canRespond = !readOnly && t === target && history.canRespond.value
                  && !history.controlling.value && !!request && request.expires_at * 1000 > history.now.value;
                const inputKey = request && JSON.stringify([request.request_id, t.generation, t.instance_id]);
                return h("div", { key: t.delivery_id }, [
                  message(attachments.message(t), true),
                  chat && card ? h("div", { class: "pc-message" }, [
                    face(), h(RoomCard, {
                      ...card, roomId: chat.room_id, projectId: chat.project_id, direct: true,
                      now: history.now.value, activity: history.failed.value && card.activity
                        ? { ...card.activity, phase: "stale" } : card.activity,
                    }),
                  ]) : message(t.error && modelErrors[t.error] || deliveryLabel(t)),
                  request && ("questions" in request
                    ? h(HumanInputForm, {
                        key: inputKey, request, canRespond,
                        respond: (answers: AskAnswer[] | null) => history.respond(t, answers),
                      })
                    : h(WorkspaceApproval, {
                        key: inputKey, request, canRespond: canRespond && folders.current.value.access !== "off",
                        respond: (answer: ApprovalAnswer) => history.respond(t, answer),
                      })),
                  files.cards(t.delivery_id),
                ]);
              }),
              reading.value && !turns.value.length && h("small", "正在读取对话…"),
              history.failed.value && h("button", { onClick: () => history.read() }, "暂时无法读取回复，点击重试"),
            ]),
          ]),
          readOnly ? h("div", { class: "pc-width pc-bottom" }, [
            h("small", chat?.archived ? "这段对话已归档。恢复后可继续发送消息。" : "当前对话只读。"),
          ]) : h("div", { class: "pc-width pc-bottom",
            onPointerdown: () => { restoring.value = false; },
            onKeydown: () => { restoring.value = false; },
          }, [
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
                ref: input, rows: 3, value: text.value, readOnly: busy.value, "aria-label": "消息",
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
                  disabled: navigating, locked: waiting.value || history.controlling.value,
                  effort: reasoning.effort.value, supported: reasoning.supported.value,
                  onEffort: reasoning.choose,
                  checking: checking.value, failed: modelError.value,
                  onConfigure() { settingsReady.value = false; configuring.value = true; },
                  onChoose(name: string) { endpoint.value = name; reasoning.reset(); edit(text.value); },
                }),
                waiting.value ? h("button", { class: "pc-send", key: "stop",
                  disabled: !isTurnControlTarget(target) || history.controlling.value,
                  onClick: () => target && history.stop(target) },
                history.action.value === "respond" ? "正在提交答复…" : history.controlling.value ? "正在停止…" : target ? "停止回复" : "等待回复…") :
                h("button", { class: "pc-send", key: "send", disabled: !canSend(model) || confirm, onClick: () => send() },
                  busy.value ? "正在发送…" : attempt ? "重试" : "发送 ↑"),
              ]),
            ]),
            folders.failed.value && h("button", { onClick: folders.load }, "重试读取工作区"),
            folders.statusBar(),
          ]),
        ]),
      ]);
    };
  },
});
