import { granted, memberInput } from "./agent-ability-view.ts";
import { h, onScopeDispose, ref, shallowRef } from "vue";
import type { AgentAbility, AgentScope } from "./agent-manager-client.ts";
import type { Arguments, ManagementApi, Page } from "./api.ts";
import { errorText, type useCommands } from "./controls.ts";

interface Draft {
  revision: string;
  title: string;
  before: AgentAbility[];
  after: AgentAbility[];
  confirmedNames: boolean;
}

const key = (item: AgentAbility) => JSON.stringify([item.ref.package, item.ref.version, item.ref.member]);
const operation = "project-agent-ability-update-members";

function body(scope: AgentScope, draft: Draft): Arguments {
  return {
    ...scope, expected_revision: draft.revision,
    members: draft.after.map(memberInput),
  };
}

function describe(row: AgentAbility | undefined, pending = false): string {
  if (!row) return "未加入";
  if (row.adminDenied) return "管理员拒绝";
  if (!granted(row)) return row.visible ? "未授权" : "未授权、隐藏";
  if (row.kind === "skill") return row.bind ? "已授权 · 常驻" : "已授权 · 按需加载";
  return "已授权 · " + (row.bindings.join("、") || (pending ? "工具名待核对" : "无别名"));
}

function comparison(draft: Draft, latest?: AgentAbility[]) {
  const lists = [draft.before, draft.after, ...(latest ? [latest] : [])];
  const maps = lists.map((rows) => new Map(rows.map((row) => [key(row), row])));
  const rows = new Map(lists.flat().map((row) => [key(row), row.ref]));
  return h("div", { style: { overflow: "auto", maxHeight: "45vh" } }, [
    h("table", { style: { width: "100%", textAlign: "left", borderSpacing: "10px", overflowWrap: "anywhere" } }, [
      h("thead", h("tr", ["成员及版本", "原状态", "草稿", ...(latest ? ["最新状态"] : [])].map((s) => h("th", s)))),
      h("tbody", [...rows].map(([id, target]) => {
        const cells = maps.map((map) => describe(map.get(id)));
        if (new Set(cells).size < 2) return null;
        if (!draft.confirmedNames && !maps[0]?.get(id)) cells[1] = describe(maps[1]?.get(id), true);
        return h("tr", { key: id }, [h("th", { scope: "row" }, target.member + " @" + target.version),
          ...cells.map((s) => h("td", s))]);
      })),
    ]),
  ]);
}

/** 对比使用原快照和独立草稿。冲突刷新只更新最新状态，不得替换提交依据。 */
export function useMemberReview(
  api: ManagementApi, scope: AgentScope, data: () => Page<AgentAbility, string>,
  reload: () => Promise<void>, command: ReturnType<typeof useCommands>,
) {
  const pending = shallowRef<Draft | null>(null);
  const checking = ref(false);
  const lifetime = new AbortController();
  onScopeDispose(() => lifetime.abort());

  async function submit(draft: Draft, single?: AgentAbility) {
    const args = single ? { ...scope, expected_revision: draft.revision, ref: { ...single.ref } } : body(scope, draft);
    const action = single ? (granted(single) ? "project-agent-ability-revoke" : "project-agent-ability-grant") : operation;
    let saved = false;
    await command.run(action, args, () => { saved = true; pending.value = null; });
    if (!saved && !lifetime.signal.aborted && (command.error.value || data().revision !== draft.revision)) {
      pending.value = { ...draft, confirmedNames: false };
    }
  }

  async function change(after: AgentAbility[], title?: string, single?: AgentAbility) {
    const { revision, items } = data();
    if (!revision || checking.value || pending.value || command.busy.value) return;
    const draft: Draft = { revision, before: items, after, title: title ?? "核对本次授权修改", confirmedNames: false };
    if (!title) return submit(draft, single);
    command.error.value = "";
    checking.value = true;
    try {
      const result = await api.call(operation, { ...body(scope, draft), preview: true }, lifetime.signal);
      if (lifetime.signal.aborted) return;
      const projected = (result as { preview?: unknown }).preview;
      if (!Array.isArray(projected) || projected.length !== after.length) throw new Error();
      const names = new Map<string, string[]>();
      for (const row of projected) {
        if (!Array.isArray(row.bindings) || row.bindings.some((name: unknown) => typeof name !== "string")) throw new Error();
        names.set(key(row), row.bindings);
      }
      draft.after = after.map((row) => {
        const bindings = names.get(key(row));
        if (!bindings) throw new Error();
        return { ...row, bindings };
      });
      draft.confirmedNames = true;
    } catch (error) {
      if (lifetime.signal.aborted) return;
      command.error.value = errorText(error, "无法确认切换结果，请刷新后核对。");
      await reload();
    } finally {
      checking.value = false;
    }
    if (!lifetime.signal.aborted) pending.value = draft;
  }

  function render(ready: boolean) {
    const draft = pending.value;
    if (!draft) return null;
    const current = ready && data().revision === draft.revision && draft.confirmedNames;
    return h("section", { class: "project-agent-block", "aria-label": "成员变更核对", role: "region" }, [
      h("h5", draft.title),
      h("p", { role: "status" }, current
        ? "仅列出有变化的成员。新成员默认不授权。换版会重新分配工具名和绑定标识，旧分支引用不会自动改投新版。"
        : "草稿已保留。请对照最新授权，关闭后重新选择，系统不会自动重试。"),
      current && draft.after.some((row) => row.ref.package === "ghrah.fs" && row.ref.member.endsWith(".write_file") &&
        row.bind && !draft.before.some((old) => key(old) === key(row) && old.bind))
        ? h("p", "切换后写入按新版文件权限和审批规则执行。旧审批和分页游标不能继续使用。") : null,
      comparison(draft, current || !ready ? undefined : data().items),
      h("button", { type: "button", disabled: command.busy.value, onClick: () => { pending.value = null; } },
        current ? "取消，保留原版本" : "关闭草稿"),
      current && h("button", { type: "button", disabled: command.busy.value, onClick: () => {
        if (data().revision === draft.revision && !command.busy.value) void submit(draft);
      } }, "确认切换"),
    ]);
  }
  return { pending, checking, change, render };
}
