// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, shallowRef, watch, type Ref } from "vue";
import type { ManagementApi } from "./api.ts";
import { isEffort, type Chat, type EffortChoice, type Reasoning } from "./personal-data.ts";
import { object } from "./room/attachment-data.ts";

export function usePersonalReasoning(
  api: Pick<ManagementApi, "call">, chat: Ref<Chat | null>, model: Ref<string>,
  models: Ref<readonly string[]>, edit: () => void,
) {
  const selected = shallowRef<Reasoning>({});
  const saved = ref<Reasoning["expected_reasoning_effort"]>();
  const supported = ref(false);
  const refresh = ref(0);

  function reset(draft: Reasoning = {}) {
    selected.value = draft;
    refresh.value++;
  }

  watch([() => chat.value?.chat_id, model, models, refresh], async ([id, endpoint], _, cleanup) => {
    supported.value = false;
    saved.value = undefined;
    if (!endpoint || !models.value.includes(endpoint)) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    try {
      const info = await api.call("personal-chat-model", {
        endpoint, ...(id && { chat_id: id }),
      }, controller.signal);
      if (controller.signal.aborted || !object(info)
        || !(info.reasoning_effort === null || isEffort(info.reasoning_effort))) return;
      supported.value = info.supported === true;
      saved.value = info.reasoning_effort ?? undefined;
    } catch { /* 旧服务或能力查询不可用时仍能按分支原配置发送。 */ }
  }, { immediate: true });

  function fields(): Reasoning {
    if (selected.value.reasoning_effort) return selected.value;
    if (!saved.value && (!supported.value || !chat.value || model.value !== chat.value.endpoint)) return {};
    return { reasoning_effort: saved.value ?? "default",
      ...(saved.value && { expected_reasoning_effort: saved.value }) };
  }

  const effort = computed(() => selected.value.reasoning_effort ?? saved.value ?? "default");
  function choose(next: EffortChoice) {
    if (next !== "default" && (!supported.value || !isEffort(next))) return;
    selected.value = { reasoning_effort: next, ...(saved.value && { expected_reasoning_effort: saved.value }) };
    edit();
  }
  return { selected, reset, effort, supported, choose, fields };
}
