import type { ObserverHost } from "@ghrah/observer-web/host";
import type { PropType } from "vue";
import { defineComponent, h, onMounted, onUnmounted, ref, shallowRef, useId, watch } from "vue";
import type { ManagementApi, Project, ProjectMember } from "./api.ts";
import { errorText, notice } from "./controls.ts";

export const ProjectMembersSection = defineComponent({
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    api: { type: Object as PropType<ManagementApi>, required: true },
    project: { type: Object as PropType<Project>, required: true },
  },
  setup(props) {
    const headingId = useId();
    const members = shallowRef<ProjectMember[]>([]);
    const loading = ref(false);
    const submitting = ref(false);
    const error = ref("");
    const username = ref("");
    const role = ref<"member" | "owner">("member");
    let request: AbortController | undefined;

    async function load() {
      request?.abort();
      const next = new AbortController();
      request = next;
      loading.value = true;
      error.value = "";
      try {
        const items = await props.api.projectMembers(props.project.project_id, next.signal);
        if (!next.signal.aborted) members.value = items;
      } catch (reason) {
        if (!next.signal.aborted) error.value = errorText(reason, "无法读取项目成员列表。");
      } finally {
        if (request === next) loading.value = false;
      }
    }

    watch(() => props.project.project_id, () => { void load(); });
    onMounted(() => { void load(); });
    onUnmounted(() => { request?.abort(); });

    async function addMember(event: Event) {
      event.preventDefault();
      const target = username.value.trim();
      if (!target || submitting.value || !props.host.session?.enabled) return;
      submitting.value = true;
      error.value = "";
      try {
        const found = await props.host.session.lookupUser(target);
        if (!found) {
          error.value = `未找到用户「${target}」，请确认对方已注册账号。`;
          return;
        }
        await props.api.projectMemberAdd(props.project.project_id, {
          user_id: found.user_id,
          username: found.username,
          display_name: found.display_name,
          role: role.value,
        });
        username.value = "";
        role.value = "member";
        await load();
      } catch (reason) {
        error.value = errorText(reason, "添加项目成员失败。");
      } finally {
        submitting.value = false;
      }
    }

    async function removeMember(member: ProjectMember) {
      if (submitting.value) return;
      submitting.value = true;
      error.value = "";
      try {
        await props.api.projectMemberRemove(props.project.project_id, member.user_id);
        await load();
      } catch (reason) {
        error.value = errorText(reason, "移除项目成员失败。");
      } finally {
        submitting.value = false;
      }
    }

    return () => {
      const canManage = Boolean(
        !props.project.archived
        && props.host.session?.enabled
        && (!props.project.member_role || props.project.member_role === "owner"),
      );
      const ownerCount = members.value.filter((item) => item.role === "owner").length;
      return h("section", { class: "project-settings-section project-members-section", "aria-labelledby": headingId }, [
        h("div", { class: "project-members-header" }, [
          h("h3", { id: headingId }, "项目成员与权限"),
          h("span", { class: "project-members-count" }, `${members.value.length} 位成员`),
        ]),
        canManage && h("form", { class: "project-members-form", onSubmit: addMember }, [
          h("label", [
            "用户名",
            h("input", {
              name: "member_username",
              placeholder: "输入已注册用户名",
              value: username.value,
              disabled: submitting.value,
              onInput: (event: Event) => {
                username.value = (event.target as HTMLInputElement).value;
              },
            }),
          ]),
          h("label", [
            "角色",
            h("select", {
              name: "member_role",
              value: role.value,
              disabled: submitting.value,
              onChange: (event: Event) => {
                const value = (event.target as HTMLSelectElement).value;
                role.value = value === "owner" ? "owner" : "member";
              },
            }, [
              h("option", { value: "member" }, "成员"),
              h("option", { value: "owner" }, "所有者"),
            ]),
          ]),
          h("button", { type: "submit", disabled: submitting.value || !username.value.trim() },
            submitting.value ? "处理中…" : "添加成员"),
        ]),
        notice(error.value),
        loading.value && !members.value.length
          ? h("p", { role: "status" }, "正在读取项目成员…")
          : members.value.length
            ? h("ul", { class: "project-members-list", "aria-label": "项目成员列表" }, members.value.map((member) => {
                const isOnlyOwner = member.role === "owner" && ownerCount <= 1;
                return h("li", { class: "project-members-row", key: member.user_id }, [
                  h("div", { class: "project-members-identity" }, [
                    h("strong", member.display_name),
                    h("span", { class: "project-members-username" }, `@${member.username}`),
                  ]),
                  h("div", { class: "project-members-actions" }, [
                    h("span", { class: "project-status-chip" }, member.role === "owner" ? "所有者" : "成员"),
                    canManage && !isOnlyOwner && h("button", {
                      type: "button",
                      disabled: submitting.value,
                      onClick: () => { void removeMember(member); },
                    }, "移除"),
                  ]),
                ]);
              }))
            : h("p", { class: "project-members-empty" }, "当前项目尚未绑定成员记录。"),
      ]);
    };
  },
});
