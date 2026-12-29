import type { AgentAbility } from "./agent-manager-client.ts";
import type { OptionMember, OptionVersion, TemplatePackageOptions } from "./template-client.ts";

/** 取某个能力包当前已安装的版本集合。 */
export function installedPackageVersions(items: AgentAbility[], packageName: string): Set<string> {
  return new Set(items.filter((item) => item.ref.package === packageName).map((item) => item.ref.version));
}

/** 取一个版本中尚未进入成员池的目录成员。 */
export function unaddedVersionMembers(items: AgentAbility[], version: OptionVersion): OptionMember[] {
  const installed = new Set(items.map((item) => item.ref.member));
  return [...version.operations, ...version.skills].filter((member) => !installed.has(member.member));
}

/**
 * 添加成员时允许挑选的版本：新包可选全部可用版本；
 * 已安装的包只允许当前已安装版本，避免同一实例出现同包的第二个版本。
 */
export function addablePackageVersions(
  items: AgentAbility[], pkg: TemplatePackageOptions,
): OptionVersion[] {
  const installed = installedPackageVersions(items, pkg.full_name);
  return pkg.versions.filter((version) =>
    version.selectable && unaddedVersionMembers(items, version).length > 0
    && (installed.size === 0 || installed.has(version.key)));
}

/** 混合版本允许显式统一到其中一版。 */
export function switchablePackageVersions(
  items: AgentAbility[], pkg: TemplatePackageOptions,
): OptionVersion[] {
  const installed = installedPackageVersions(items, pkg.full_name);
  return pkg.versions.filter((version) => version.selectable && (installed.size > 1 || !installed.has(version.key)));
}

/** 把一个目录成员加入成员池；新成员可见，但不自动绑定或授权。 */
export function newPoolMember(
  pkg: TemplatePackageOptions, version: OptionVersion, member: OptionMember,
): AgentAbility {
  return {
    ref: { package: pkg.full_name, version: version.key, member: member.member },
    description: member.description, kind: member.type, visible: true, bind: false,
    available: true, problem: null, versions: pkg.versions.map((row) => row.key), bindings: [],
  };
}

/** 整包添加（或补全已安装版本）：只追加尚未存在的成员，不改动已有成员的授权状态。 */
export function withPackageMembers(
  items: AgentAbility[], pkg: TemplatePackageOptions, version: OptionVersion,
): AgentAbility[] {
  const missing = unaddedVersionMembers(items, version)
    .map((member) => newPoolMember(pkg, version, member));
  return [...items, ...missing];
}

/** 整包移除一个能力包的全部成员；授权与工具绑定随成员一并撤销。 */
export function withoutPackage(items: AgentAbility[], packageName: string): AgentAbility[] {
  return items.filter((item) => item.ref.package !== packageName);
}

/**
 * 整包切换到目标版本：成员集合以目标版本的目录成员为准。
 * 同名同类且来源唯一的成员沿用授权意图，新增成员默认不绑定，实际工具名由 Core 预览。
 * 目标不再提供的成员从成员池移除，其绑定与授权由实例保存接口一并撤销。
 */
export function withSwitchedPackage(
  items: AgentAbility[], pkg: TemplatePackageOptions, version: OptionVersion,
): AgentAbility[] {
  const group = items.filter((row) => row.ref.package === pkg.full_name);
  const replaced = [...version.operations, ...version.skills].map((member) => {
    const matches = group.filter((row) => row.ref.member === member.member);
    const exact = matches.find((row) => row.ref.version === version.key);
    if (exact) return exact;
    // 同名多来源或成员种类变化时，不推断新版授权。
    const current = matches.length === 1 ? matches[0] : undefined;
    const added = newPoolMember(pkg, version, member);
    return current && current.kind === added.kind
      ? { ...added, visible: current.visible, bind: current.bind,
          ...(current.allowed !== undefined ? { allowed: current.allowed } : {}) }
      : added;
  });
  const first = items.findIndex((item) => item.ref.package === pkg.full_name);
  if (first < 0) return [...items, ...replaced];
  return [
    ...items.slice(0, first),
    ...replaced,
    ...items.slice(first).filter((item) => item.ref.package !== pkg.full_name),
  ];
}
