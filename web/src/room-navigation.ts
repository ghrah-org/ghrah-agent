import type { PropType } from "vue";
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, useId, watch } from "vue";
import type { ProjectNavigationScope, Room } from "./api.ts";
import { more, notice } from "./controls.ts";
import { projectNavigation } from "./project-navigation.ts";
import { hydrateRecentRooms, recentRoomId, rememberRecentRoom } from "./recent-room.ts";
import { scopedStorageKey } from "./user-scope.ts";

const COLLAPSED = "ghrah.workspace.room-sidebar.collapsed";
const recentRoomStyles = `
.subject-project .room-sidebar-scroll .room-sidebar-resume {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--project-space-2);
  inline-size: 100%;
  min-block-size: 2rem;
  margin-block-end: var(--project-space-2);
  padding: var(--ghrah-ui-space-text-3, 0.375em) var(--ghrah-ui-space-text-5, 0.625em);
  border: var(--project-border-width) solid var(--project-border);
  border-radius: 0.625rem;
  background: var(--project-surface);
  color: var(--project-text);
  text-align: start;
}
.subject-project .room-sidebar-scroll .room-sidebar-resume:hover {
  border-color: var(--project-highlight);
  background: var(--project-hover);
}
.subject-project .room-sidebar-resume-target {
  overflow: hidden;
  color: var(--project-muted);
  font-size: var(--project-font-size-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;

function readCollapsed(userId?: string | null) {
  try { return localStorage.getItem(scopedStorageKey(COLLAPSED, userId)) === "1"; }
  catch { return false; }
}

export const RoomNavigation = defineComponent({
  props: {
    scope: { type: Object as PropType<ProjectNavigationScope>, required: true },
  },
  setup(props) {
    const collapsed = ref(readCollapsed(props.scope.userId));
    const scroll = ref<HTMLElement | null>(null);
    const input = ref<HTMLInputElement | null>(null);
    const createButton = ref<HTMLButtonElement | null>(null);
    const editing = ref(false);
    const name = ref("");
    const menu = ref<string | null>(null);
    const panelId = useId();
    let savedTop = 0;

    hydrateRecentRooms(props.scope.userId);
    watch(
      () => {
        const project = props.scope.project;
        const roomId = props.scope.activeRoomId;
        if (!project || project.archived || !roomId) return null;
        const loaded = props.scope.rooms.get(project.project_id, roomId);
        if (loaded && (loaded.project_id !== project.project_id || loaded.archived)) return null;
        return { projectId: project.project_id, roomId };
      },
      (active) => {
        if (active) rememberRecentRoom(active.projectId, active.roomId, props.scope.userId);
      },
      { immediate: true },
    );

    function toggle() {
      if (!collapsed.value) savedTop = scroll.value?.scrollTop ?? 0;
      collapsed.value = !collapsed.value;
      menu.value = null;
      try {
        localStorage.setItem(scopedStorageKey(COLLAPSED, props.scope.userId), collapsed.value ? "1" : "0");
      } catch { /* 保留内存状态 */ }
      void nextTick(() => {
        if (!collapsed.value && scroll.value) scroll.value.scrollTop = savedTop;
      });
    }

    function startCreate() {
      editing.value = true;
      name.value = "";
      void nextTick(() => input.value?.focus());
    }

    function finishCreate() {
      editing.value = false;
      name.value = "";
    }

    function cancelCreate() {
      finishCreate();
      void nextTick(() => createButton.value?.focus());
    }

    function closeMenu(event: Event) {
      if (!(event.target instanceof Element) || !event.target.closest(".room-row-actions")) menu.value = null;
    }

    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && menu.value) {
        document.getElementById(`${panelId}-menu-${menu.value}`)?.focus();
        menu.value = null;
      }
    }

    onMounted(() => {
      document.addEventListener("pointerdown", closeMenu);
      document.addEventListener("keydown", escape);
    });
    onUnmounted(() => {
      document.removeEventListener("pointerdown", closeMenu);
      document.removeEventListener("keydown", escape);
    });

    function row(room: Room) {
      const current = props.scope.activeRoomId === room.room_id;
      const summary = room.member_summary;
      return h("li", { class: "room-list-item", key: room.room_id }, [
        h("button", {
          type: "button", class: "room-list-row", "aria-current": current ? "page" : undefined,
          onClick: () => props.scope.openRoom(room),
        }, [
          h("span", { class: "room-list-icon", "aria-hidden": "true" }, "#"),
          h("span", { class: "room-list-title", title: room.name }, room.name),
          summary && h("span", { class: "room-member-count", "aria-label": `${summary.count} 位成员` }, summary.count),
          summary?.preview.length ? h("span", { class: "room-member-stack", "aria-hidden": "true" },
            summary.preview.map((member) => h("span", {
              key: member.agent_id, title: member.name,
            }, Array.from(member.name)[0]?.toLocaleUpperCase()))) : null,
        ]),
        h("div", { class: "room-row-actions" }, [
          h("button", {
            id: `${panelId}-menu-${room.room_id}`, type: "button",
            "aria-label": `${room.name} 的操作`, "aria-expanded": menu.value === room.room_id,
            onClick: () => { menu.value = menu.value === room.room_id ? null : room.room_id; },
          }, "⋯"),
          menu.value === room.room_id && h("div", { class: "room-row-menu" }, [
            h("button", { type: "button", onClick: () => {
              document.getElementById(`${panelId}-menu-${room.room_id}`)?.focus();
              menu.value = null;
              props.scope.manageRoom(room);
            } }, "管理 Room"),
            !props.scope.project?.archived && h("button", { type: "button", onClick: () => {
              menu.value = null;
              props.scope.archiveRoom(room);
            } }, "归档 Room"),
          ]),
        ]),
      ]);
    }

    return () => {
      const scope = props.scope;
      const project = scope.project;
      const state = project ? scope.rooms.page(project.project_id) : null;
      const activeRooms = state?.items.filter((room) => !room.archived) ?? [];
      const lastId = project && !project.archived ? recentRoomId(project.project_id, scope.userId) : null;
      const resumeRoom = lastId && scope.activeRoomId !== lastId
        ? activeRooms.find((room) => room.room_id === lastId) ?? null
        : null;
      return h("div", { class: ["room-navigation", collapsed.value && "room-navigation--collapsed"] }, [
        h("style", recentRoomStyles),
        h("div", { class: "room-sidebar-head" }, [
          h("button", {
            class: "room-sidebar-toggle", type: "button", "aria-controls": panelId,
            "aria-expanded": !collapsed.value, "aria-label": collapsed.value ? "展开 Room 侧栏" : "收起 Room 侧栏",
            onClick: toggle,
          }, collapsed.value ? "»" : "«"),
        ]),
        h("div", { class: "room-sidebar-panel", id: panelId, hidden: collapsed.value }, [
          h("section", { class: "room-sidebar-scroll", ref: scroll, "aria-label": "Room 导航" }, [
            h("header", { class: "room-sidebar-heading" }, [
              h("h2", "Room"),
              !editing.value && h("button", {
                class: "room-sidebar-create", type: "button", ref: createButton,
                disabled: !project || project.archived, onClick: startCreate,
              }, "+ 创建"),
            ]),
            project && editing.value && h("form", {
              class: "room-sidebar-create-form",
              onSubmit: (event: Event) => {
                event.preventDefault();
                const submitted = name.value;
                if (submitted.trim()) scope.createRoom(submitted.trim(), () => {
                  if (submitted === name.value) finishCreate();
                });
              },
              onKeydown: (event: KeyboardEvent) => {
                if (event.key === "Escape" && !scope.creatingRoom) cancelCreate();
              },
            }, [
              h("input", {
                ref: input, "aria-label": "新 Room 名称", placeholder: "Room 名称", required: true,
                value: name.value, disabled: scope.creatingRoom,
                onInput: (event: Event) => {
                  if (event.target instanceof HTMLInputElement) name.value = event.target.value;
                },
              }),
              h("button", { type: "submit", disabled: scope.creatingRoom || !name.value.trim() }, "创建"),
              h("button", { type: "button", "aria-label": "取消创建 Room", disabled: scope.creatingRoom, onClick: cancelCreate }, "×"),
            ]),
            notice(scope.creationError),
            notice(state?.error ?? ""),
            resumeRoom && h("button", {
              type: "button", class: "room-sidebar-resume",
              title: resumeRoom.name,
              onClick: () => scope.openRoom(resumeRoom),
            }, [
              h("span", "继续上次对话"),
              h("small", { class: "room-sidebar-resume-target", "aria-hidden": "true" }, resumeRoom.name),
            ]),
            activeRooms.length ? h("ul", { class: "room-sidebar-list", "aria-label": "活动 Room" }, activeRooms.map(row))
              : !state?.loading && !state?.error && h("p", { class: "room-sidebar-empty" }, project ? "暂无活动 Room" : "请先选择项目"),
            project && more(state?.next != null, state?.loading ?? false, () => scope.rooms.read(project.project_id, true)),
            project && state?.error && h("button", { type: "button", onClick: () => scope.rooms.read(project.project_id) }, "重新读取"),
          ]),
          project && projectNavigation(project.name, scope.view, scope.selectView, project.agent_management),
        ]),
      ]);
    };
  },
});
