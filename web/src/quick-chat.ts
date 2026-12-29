import type { ObserverHost } from "@ghrah/observer-web/host";
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, type PropType } from "vue";
import type { Project, Room } from "./api.ts";
import { sendMessage } from "./composer/send.ts";
import { errorText } from "./controls.ts";
import { ChatIssue, preferredModelKey, prepareChat } from "./quick-start.ts";
import { templatesApi } from "./template-client.ts";
import { scopedStorageKey, userScopeId } from "./user-scope.ts";

const pendingKey = "ghrah.quick-chat.pending.v1";
type Attempt = { endpoint: string; text: string; id: string };

function pending(storageKey: string): Attempt | undefined {
  try {
    const item = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (item && typeof item.endpoint === "string" && typeof item.text === "string"
        && typeof item.id === "string" && item.id) return item;
  } catch { /* 缺少可恢复的草稿时从空白开始。 */ }
}

export const QuickChat = defineComponent({
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    open: { type: Function as PropType<(project: Project, chat: Room) => void>, required: true },
    openModelSettings: Function as PropType<(onClose?: () => void) => boolean>,
    modal: Boolean,
  },
  setup(props) {
    const userId = userScopeId(props.host);
    const pendingStorageKey = scopedStorageKey(pendingKey, userId);
    const modelStorageKey = preferredModelKey(userId);
    const life = new AbortController();
    const dialog = ref<HTMLDialogElement>();
    const input = ref<HTMLTextAreaElement>();
    const models = ref<string[]>([]);
    let attempt = pending(pendingStorageKey);
    const endpoint = ref(attempt?.endpoint ?? "");
    const draft = ref(attempt?.text ?? "");
    const status = ref("");
    const issue = ref("");
    const loading = ref(false);


    async function load() {
      if (loading.value || status.value) return;
      loading.value = true;
      issue.value = "";
      try {
        const names = await templatesApi(props.host).endpoints(life.signal);
        models.value = names;
        const previous = endpoint.value || localStorage.getItem(modelStorageKey);
        endpoint.value = previous && names.includes(previous) ? previous : !attempt && names.length === 1 ? names[0]! : "";
        if (attempt) issue.value = endpoint.value ? "上一条消息投递结果待确认，重试会沿用原请求。"
          : "上一条消息的模型不可用，请确认后选择其他模型。";
      } catch {
        issue.value = "无法读取对话模型，请检查连接和浏览器存储权限。";
      } finally {
        loading.value = false;
      }
    }

    onMounted(() => { if (!props.modal) void load(); });
    onUnmounted(() => life.abort());

    async function submit() {
      const model = endpoint.value;
      const text = draft.value.trim();
      if (status.value || loading.value || !text || !model) return;
      issue.value = "";
      status.value = "正在准备对话";
      try {
        const { current, chat, agent_id } = await prepareChat(props.host, model, life.signal,
          (stage) => { status.value = stage; });
        localStorage.setItem(modelStorageKey, model);
        if (attempt?.text !== text || attempt.endpoint !== model) {
          attempt = { text, endpoint: model, id: crypto.randomUUID() };
        }
        status.value = "正在投递消息";
        sessionStorage.setItem(pendingStorageKey, JSON.stringify(attempt));
        await sendMessage(props.host, {
          project_id: current.project_id, room_id: chat.room_id, agent_id,
          client_request_id: attempt.id, text,
        }, life.signal);
        if (life.signal.aborted) return;
        sessionStorage.removeItem(pendingStorageKey);
        attempt = undefined;
        draft.value = "";
        dialog.value?.close();
        props.open(current, chat);
      } catch (error) {
        issue.value = error instanceof ChatIssue ? error.message
          : status.value + "时遇到问题。" + errorText(error, "请检查连接后重试。");
      } finally {
        status.value = "";
      }
    }

    function configureModels() {
      if (!props.openModelSettings || status.value) return;
      const reopen = Boolean(props.modal && dialog.value?.open);
      if (reopen) dialog.value?.close();
      const opened = props.openModelSettings(() => {
        if (life.signal.aborted) return;
        if (reopen && dialog.value && !dialog.value.open) dialog.value.showModal();
        input.value?.focus();
        void nextTick(() => input.value?.focus());
        void load();
      });
      if (!opened) {
        if (reopen && dialog.value && !dialog.value.open) dialog.value.showModal();
        issue.value = "模型与 MCP 设置暂不可用，请确认配置构件已就绪后重新读取模型。";
        input.value?.focus();
        void nextTick(() => input.value?.focus());
      }
    }

    function panel() {
      const busy = !!status.value;
      return h("section", { class: "quick-chat", "aria-label": "快捷对话" }, [
        h("div", { class: "quick-label" }, [h("span", { "aria-hidden": "true" }, "✦"), "九夏助手"]),
        h("h2", "今天想聊点什么？"),
        h("p", "首次发送会自动创建快捷对话项目和助手。每个模型保留独立的对话。"),
        h("form", { onSubmit: (event: Event) => { event.preventDefault(); void submit(); } }, [
          h("textarea", {
            ref: input,
            "aria-label": "快捷消息", value: draft.value, disabled: busy, rows: 4,
            placeholder: "输入你的问题，按 Enter 发送，Shift + Enter 换行",
            onInput: (event: Event) => { draft.value = (event.target as HTMLTextAreaElement).value; },
            onKeydown: (event: KeyboardEvent) => {
              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                void submit();
              }
            },
          }),
          h("div", { class: "quick-actions" }, [
            h("select", {
              "aria-label": "对话模型", value: endpoint.value, disabled: busy || loading.value || !models.value.length,
              onChange: (event: Event) => { endpoint.value = (event.target as HTMLSelectElement).value; },
            }, [
              h("option", { value: "", disabled: true }, loading.value ? "正在读取模型…" : "选择对话模型"),
              ...models.value.map((name) => h("option", { value: name }, name)),
            ]),
            h("button", { type: "submit", disabled: busy || loading.value || !endpoint.value || !draft.value.trim() },
              busy ? "准备中…" : issue.value && attempt?.text === draft.value.trim() && attempt.endpoint === endpoint.value ? "重试发送" : "发送并开始"),
          ]),
        ]),
        status.value && h("p", { role: "status" }, status.value),
        issue.value && h("p", { role: "alert" }, issue.value),
        !loading.value && !models.value.length && h("div", { class: "quick-empty" }, [
          !issue.value && h("p", props.openModelSettings
            ? "尚未配置对话模型，请进入「模型与 MCP」添加提供商和模型端点。"
            : "模型与 MCP 设置暂不可用，请在配置就绪后重新读取，或联系管理员添加提供商和模型端点。"),
          h("div", { class: "quick-empty-actions" }, [
            props.openModelSettings && h("button", {
              type: "button", class: "quick-configure", onClick: configureModels,
            }, "配置模型与 MCP"),
            h("button", { type: "button", onClick: load }, "重新读取模型"),
          ]),
        ]),
      ]);
    }
    return () => props.modal ? [
      h("button", { type: "button", class: "quick-launch", "aria-label": "打开快捷对话", onClick: () => {
        dialog.value?.showModal();
        void load();
      } }, "快捷对话"),
      h("dialog", { ref: dialog, class: "quick-dialog", "aria-label": "快捷对话",
        onCancel: (event: Event) => { if (status.value) event.preventDefault(); } }, [
        h("button", { type: "button", disabled: !!status.value, "aria-label": "关闭快捷对话",
          onClick: () => dialog.value?.close() }, "×"),
        panel(),
      ]),
    ] : panel();
  },
});
