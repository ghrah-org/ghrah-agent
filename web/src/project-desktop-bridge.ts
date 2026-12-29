import type { ObserverDesktopActionResult, ObserverHost, ObserverJson } from "@ghrah/observer-web/host";
import { onMounted, onUnmounted, type Ref } from "vue";
import type { ManagementApi, Project, Room } from "./api.ts";
import { project as decodeProject, room as decodeRoom } from "./api.ts";
import type { ProjectView } from "./project-navigation.ts";
import type { RoomDirectory } from "./room-directory.ts";
import type { WorkspaceTab } from "./workspace-tabs.ts";

const VIEWS: readonly ProjectView[] = ["settings", "rooms", "workspaces", "agents"];

export interface SubjectDesktopDeps {
  readonly host: ObserverHost;
  readonly api: ManagementApi;
  readonly projects: () => readonly Project[];
  readonly reloadProjects: () => Promise<void>;
  readonly details: Map<string, Project>;
  readonly rooms: RoomDirectory;
  readonly selected: Ref<string | null>;
  readonly activeTab: () => WorkspaceTab | null | undefined;
  readonly openTabs: () => readonly WorkspaceTab[];
  readonly selectProject: (projectId: string) => void;
  readonly openRoom: (record: Room) => void;
  readonly selectView: (view: ProjectView) => void;
  readonly insertDraft: (text: string) => boolean;
}

/** 将 Subject 自身的状态读取与单窗动作注册到 Observer 桌面通用接管总线。 */
export function useSubjectDesktopBridge(deps: SubjectDesktopDeps) {
  let unregister: (() => void) | undefined;

  function findProject(args: Readonly<Record<string, ObserverJson>>): Project | undefined {
    const id = typeof args.project_id === "string" ? args.project_id.trim() : "";
    const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
    const all = new Map<string, Project>();
    for (const item of deps.projects()) all.set(item.project_id, item);
    for (const [key, item] of deps.details.entries()) all.set(key, item);
    if (id) return all.get(id);
    if (name) {
      return Array.from(all.values()).find((item) => item.name.toLowerCase() === name)
        ?? Array.from(all.values()).find((item) => item.name.toLowerCase().includes(name));
    }
    return deps.selected.value ? all.get(deps.selected.value) : undefined;
  }

  onMounted(() => {
    const bridge = deps.host.desktop;
    if (!bridge) return;
    unregister = bridge.registerApp({
      appId: "subject",
      title: "Subject",
      getState() {
        const pid = deps.selected.value;
        const current = pid ? deps.details.get(pid) ?? deps.projects().find((p) => p.project_id === pid) : null;
        const tab = deps.activeTab();
        const roomList = pid ? deps.rooms.page(pid).items : [];
        return {
          selected_project: current ? {
            project_id: current.project_id,
            name: current.name,
            archived: current.archived,
          } : null,
          active_tab: tab ? {
            kind: tab.kind,
            project_id: tab.projectId,
            ...(tab.kind === "room" ? { room_id: tab.roomId } : {}),
          } : null,
          projects: deps.projects().slice(0, 30).map((item) => ({
            project_id: item.project_id,
            name: item.name,
            archived: item.archived,
          })),
          rooms: roomList.slice(0, 30).map((item) => ({
            room_id: item.room_id,
            name: item.name,
            archived: item.archived,
          })),
          open_tabs: deps.openTabs().map((item) => ({
            kind: item.kind,
            project_id: item.projectId,
            ...(item.kind === "room" ? { room_id: item.roomId } : {}),
          })),
        };
      },
      actions: [
        {
          name: "open_project",
          title: "切换项目",
          description: "在 Subject 中打开指定项目（可传 project_id 或 name）",
          risk: "write",
          parameters: { project_id: "可选项目 ID", name: "可选项目名称" },
        },
        {
          name: "create_project",
          title: "创建新项目",
          description: "在 Subject 中创建新项目并自动切换至该项目",
          risk: "write",
          parameters: { name: "新项目名称", description: "可选项目描述" },
        },
        {
          name: "open_room",
          title: "打开对话 Room",
          description: "在当前或指定项目中打开某个 Room（可传 room_id 或 name）",
          risk: "write",
          parameters: { project_id: "可选项目 ID", room_id: "可选 Room ID", name: "可选 Room 名称" },
        },
        {
          name: "create_room",
          title: "新建对话 Room",
          description: "在当前或指定项目下新建 Room 并打开对话页",
          risk: "write",
          parameters: { name: "新 Room 名称", project_id: "可选项目 ID" },
        },
        {
          name: "switch_view",
          title: "切换项目管理视图",
          description: "在当前项目中切换管理视图（settings / rooms / workspaces / agents）",
          risk: "write",
          parameters: { view: "settings | rooms | workspaces | agents" },
        },
        {
          name: "insert_draft",
          title: "填入当前 Room 草稿",
          description: "向当前打开的 Subject Room 输入框填入或追加文本（不自动发送）",
          risk: "write",
          parameters: { text: "待填入输入框的文本内容" },
        },
      ],
      async invoke(action, args): Promise<ObserverDesktopActionResult> {
        if (action === "open_project") {
          const prev = deps.selected.value;
          const target = findProject(args);
          if (!target) return { ok: false, summary: "未找到匹配的项目。" };
          deps.selectProject(target.project_id);
          return {
            ok: true,
            summary: `已切换到项目「${target.name}」`,
            data: { project_id: target.project_id, name: target.name },
            undo: prev ? () => deps.selectProject(prev) : undefined,
          };
        }
        if (action === "create_project") {
          const name = typeof args.name === "string" ? args.name.trim() : "";
          const description = typeof args.description === "string" ? args.description.trim() : "";
          if (!name) return { ok: false, summary: "创建项目需要提供 name。" };
          const created = decodeProject(await deps.api.call("project-create", {
            request_id: crypto.randomUUID(),
            name,
            description,
          }));
          await deps.reloadProjects();
          deps.details.set(created.project_id, created);
          deps.selectProject(created.project_id);
          deps.selectView("settings");
          return {
            ok: true,
            summary: `已创建并打开项目「${created.name}」`,
            data: { project_id: created.project_id, name: created.name },
          };
        }
        if (action === "open_room") {
          const targetProject = findProject(args);
          const pid = targetProject?.project_id ?? deps.selected.value;
          if (!pid) return { ok: false, summary: "请先选择一个项目。" };
          await deps.rooms.read(pid);
          const items = deps.rooms.page(pid).items;
          const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
          const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
          const target = roomId
            ? items.find((item) => item.room_id === roomId)
            : name
              ? items.find((item) => item.name.toLowerCase() === name)
                ?? items.find((item) => item.name.toLowerCase().includes(name))
              : items[0];
          if (!target) return { ok: false, summary: "未找到匹配的 Room。" };
          deps.openRoom(target);
          return {
            ok: true,
            summary: `已打开 Room「${target.name}」`,
            data: { project_id: target.project_id, room_id: target.room_id, name: target.name },
          };
        }
        if (action === "create_room") {
          const targetProject = findProject(args);
          const pid = targetProject?.project_id ?? deps.selected.value;
          const name = typeof args.name === "string" ? args.name.trim() : "";
          if (!pid) return { ok: false, summary: "创建 Room 前请先选择或创建项目。" };
          if (!name) return { ok: false, summary: "创建 Room 需要提供 name。" };
          const created = decodeRoom(await deps.api.call("room-create", {
            request_id: crypto.randomUUID(),
            project_id: pid,
            name,
          }));
          deps.rooms.accept(created, true);
          deps.openRoom(created);
          return {
            ok: true,
            summary: `已新建并打开 Room「${created.name}」`,
            data: { project_id: created.project_id, room_id: created.room_id, name: created.name },
          };
        }
        if (action === "switch_view") {
          const view = typeof args.view === "string" ? args.view.trim() as ProjectView : null;
          if (!view || !VIEWS.includes(view)) {
            return { ok: false, summary: `无效视图，可选：${VIEWS.join(" / ")}` };
          }
          if (!deps.selected.value) return { ok: false, summary: "请先选择一个项目。" };
          deps.selectView(view);
          return { ok: true, summary: `已切换到项目管理视图「${view}」` };
        }
        if (action === "insert_draft") {
          const text = typeof args.text === "string" ? args.text : "";
          if (!text.trim()) return { ok: false, summary: "缺少待填入的文本 text。" };
          const ok = deps.insertDraft(text);
          return {
            ok,
            summary: ok ? `已向当前 Room 输入框填入 ${text.length} 字草稿` : "当前未打开可写入的 Room 输入框。",
          };
        }
        return { ok: false, summary: `Subject 不支持动作：${action}` };
      },
    });
  });

  onUnmounted(() => { unregister?.(); });
}
