import type { PropType } from "vue";
import { computed, defineComponent, h, nextTick, ref, watch } from "vue";
import type { Project } from "./api.ts";
import { projectFinderStyles } from "./project-finder-styles.ts";

export const ProjectFinder = defineComponent({
  props: {
    open: { type: Boolean, required: true },
    projects: { type: Array as PropType<readonly Project[]>, required: true },
    selected: String,
    loading: { type: Boolean, required: true },
    hasMore: { type: Boolean, required: true },
  },
  emits: {
    close: () => true,
    select: (id: string) => id.length > 0,
    more: () => true,
  },
  setup(props, { emit }) {
    const dialog = ref<HTMLDialogElement | null>(null);
    const searchInput = ref<HTMLInputElement | null>(null);
    const list = ref<HTMLElement | null>(null);
    const query = ref("");
    const activeIndex = ref(0);

    const filtered = computed(() => {
      const keyword = query.value.trim().toLocaleLowerCase();
      if (!keyword) return props.projects;
      return props.projects.filter((project) =>
        project.name.toLocaleLowerCase().includes(keyword)
        || project.description.toLocaleLowerCase().includes(keyword));
    });

    function scrollActiveIntoView() {
      void nextTick(() => {
        list.value?.querySelector<HTMLElement>(`[data-finder-index="${activeIndex.value}"]`)
          ?.scrollIntoView({ block: "nearest" });
      });
    }

    watch([() => props.open, dialog], ([open, element]) => {
      if (open && element && !element.open) {
        query.value = "";
        const current = props.projects.findIndex((item) => item.project_id === props.selected);
        activeIndex.value = current >= 0 ? current : 0;
        element.showModal();
        searchInput.value?.focus();
        void nextTick(() => searchInput.value?.focus());
      } else if (!open && element?.open) {
        element.close();
      }
    }, { flush: "post" });

    watch(filtered, (items) => {
      if (!items.length) activeIndex.value = 0;
      else if (activeIndex.value >= items.length) activeIndex.value = items.length - 1;
    });

    function choose(projectId: string) {
      emit("select", projectId);
      dialog.value?.close();
    }

    function onSearchKeydown(event: KeyboardEvent) {
      const items = filtered.value;
      if (event.key === "ArrowDown" && items.length) {
        event.preventDefault();
        activeIndex.value = (activeIndex.value + 1) % items.length;
        scrollActiveIntoView();
      } else if (event.key === "ArrowUp" && items.length) {
        event.preventDefault();
        activeIndex.value = (activeIndex.value - 1 + items.length) % items.length;
        scrollActiveIntoView();
      } else if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        const target = items[activeIndex.value];
        if (target) choose(target.project_id);
      }
    }

    return () => {
      const items = filtered.value;
      const hasKeyword = query.value.trim().length > 0;
      const emptyMessage = props.loading && !props.projects.length
        ? "正在读取项目…"
        : props.hasMore
          ? (hasKeyword ? "当前已加载项目中未找到匹配项，可继续加载后续项目。" : "当前页暂无项目，可继续加载后续项目。")
          : (props.projects.length ? "已检索全部项目，未找到匹配项。" : "暂无项目。");

      return h("dialog", {
        ref: dialog, class: "project-finder-dialog", "aria-label": "查找项目",
        onClose: () => { if (props.open) emit("close"); },
      }, [
        h("div", { class: "project-finder-shell" }, [
          h("header", { class: "project-finder-header" }, [
            h("h2", "查找项目"),
            h("button", {
              class: "project-close", type: "button", "aria-label": "关闭查找项目",
              onClick: () => dialog.value?.close(),
            }, "×"),
          ]),
          h("input", {
            ref: searchInput, class: "project-finder-search", type: "search",
            "aria-label": "搜索项目", placeholder: "按项目名称或描述搜索",
            value: query.value,
            onInput: (event: Event) => {
              if (event.target instanceof HTMLInputElement) {
                query.value = event.target.value;
                activeIndex.value = 0;
              }
            },
            onKeydown: onSearchKeydown,
          }),
          items.length
            ? h("ul", { ref: list, class: "project-finder-list", "aria-label": "匹配项目" },
                items.map((project, index) => {
                  const isCurrent = props.selected === project.project_id;
                  return h("li", { key: project.project_id }, [
                    h("button", {
                      type: "button", class: "project-finder-option",
                      "data-finder-index": index,
                      "data-active": index === activeIndex.value ? "true" : undefined,
                      "aria-current": isCurrent ? "true" : undefined,
                      onClick: () => choose(project.project_id),
                    }, [
                      h("span", { class: "project-finder-avatar", "aria-hidden": "true" },
                        Array.from(project.name).slice(0, 2).join("").toUpperCase()),
                      h("span", { class: "project-finder-body" }, [
                        h("span", { class: "project-finder-title" }, [
                          h("span", { class: "project-finder-name" }, project.name),
                          isCurrent && h("span", { class: "project-status-chip project-finder-current" }, "当前项目"),
                          project.archived && h("span", { class: "project-status-chip" }, "已归档"),
                        ]),
                        project.description.trim()
                          && h("span", { class: "project-finder-description" }, project.description),
                      ]),
                    ]),
                  ]);
                }))
            : h("p", { class: "project-finder-empty", role: "status" }, emptyMessage),
          props.hasMore && h("div", { class: "project-finder-more" }, [
            h("span", { class: "project-finder-more-hint" }, `仅过滤已加载的 ${props.projects.length} 个项目`),
            h("button", {
              type: "button", class: "project-finder-more-btn", disabled: props.loading,
              onClick: () => emit("more"),
            }, props.loading ? "正在加载…" : "加载更多项目"),
          ]),
        ]),
      ]);
    };
  },
});

export { projectFinderStyles };
