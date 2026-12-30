# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""通过 Core 的能力包安装与成员授权接口装配私聊，不向模型提供安装能力。"""

import base64
import hashlib
import io
import json
import logging
import zipfile
from importlib.resources import files

from ghrah_kernel.kernel_client import KernelClient

from .adapters.kernel.ability_catalog import KernelAbilities
from .adapters.kernel.catalog_rpc import catalog_session
from .entity.common import CallContext, SubjectError
from .entity.personal_chat import PersonalChatSkillSetInputDTO, SkillGroup, SkillPage
from .entity.template_catalog import AbilitySnapshot
from .service.personal_chat import Call, Store
from .service.templates.catalog import catalog_packages
from .workspace_ability import LEGACY_SHELL, SHELL

_LOG = logging.getLogger(__name__)

MEETING = ("jiuxia.office", "0.1.0", "meeting-notes")
DEFAULT_SHELL = SHELL
ASK = ("ghrah.human_input", "0.1.0", "ask")
READ_PAYLOAD = ("ghrah.core", "0.6.0", "read_payload")
DISCOVERY = [("ghrah.skill", "0.1.0", name) for name in ("search_skills", "load_skill")]
FILES = [
    ("ghrah.fs", "0.4.0", name)
    for name in ("list_directory", "read_file", "search_files", "write_file")
]
_IMPORT = ["import_begin", "import_append", "import_finish", "import_abort"]


def office_archive() -> bytes:
    """只封装随应用交付的定义和两个文本资源。"""
    source = files("ghrah_subject").joinpath("personal_abilities")
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for path in (
            "ability.yaml",
            "skills/meeting-notes/SKILL.md",
            "skills/meeting-notes/references/checklist.md",
        ):
            archive.writestr(zipfile.ZipInfo(path), source.joinpath(*path.split("/")).read_bytes())
    return stream.getvalue()


async def install_skill(ctx: CallContext, caller: KernelClient, target: str) -> None:
    """由 Core 核对原包摘要并刷新目录。同名冲突不得借用其他来源的正文。"""
    encoded = base64.b64encode(office_archive()).decode("ascii")
    async with catalog_session(caller, target, _IMPORT, ctx) as rpc:
        upload = await rpc.read("import_begin", {"filename": "jiuxia.office.zip"})
        key = {"upload_id": upload["upload_id"]}
        try:
            await rpc.read("import_append", {**key, "data": encoded})
            result = await rpc.read("import_finish", key)
        except Exception:
            try:
                await rpc.read("import_abort", key)
            except SubjectError:
                pass
            raise
        if (result["full_name"], result["version"]) != MEETING[:2]:
            raise SubjectError("CONFLICT", "安装的 Skill 身份与预期不符")


def _key(item: dict) -> tuple[str, str, str]:
    ref = item["ref"]
    package = ref["package"]
    return package, ref["version"], ref["member"].removeprefix(package + ".")


def _available(item: dict) -> bool:
    return item.get("allowed", item["bind"]) and item["available"] and not item.get("admin_denied")


def _preserve(item: dict) -> dict:
    row = {k: item[k] for k in ("ref", "visible", "bind")}
    if item["kind"] == "skill" and not item["bind"] and item.get("allowed"):
        row["allowed"] = True
    return row


async def add_members(
    ctx: CallContext,
    call: Call,
    agent: dict,
    targets: list[tuple[str, str, str]],
    *,
    on_demand: bool = False,
    page: dict | None = None,
) -> bool:
    """按原修订补缺，不改变已登记的开关、版本、按需授权或管理员决定。"""
    if page is None:
        page = await call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
    if page.get("next_cursor"):
        return False
    members = [_preserve(item) for item in page["items"]]
    wanted = {(package, name): version for package, version, name in targets}
    missing = wanted.copy()
    for item in page["items"]:
        package, version, name = _key(item)
        expected = wanted.get((package, name))
        if expected and (expected != version or not _available(item)):
            return False
        missing.pop((package, name), None)
    if missing:
        for (package, name), version in missing.items():
            members.append(
                {
                    "ref": {"package": package, "version": version, "member": name},
                    "visible": True,
                    "bind": not on_demand,
                    **({"allowed": True} if on_demand else {}),
                }
            )
        await call(
            ctx,
            "project_agent_ability_update_members",
            {**agent, "members": members, "expected_revision": page["revision"]},
        )
    return True


async def prepare_default_shell(
    ctx: CallContext, call: Call, agent: dict, *, registered: bool
) -> bool:
    """初装和升级使用同一精确版本。已登记的助手只迁移仍启用的默认绑定。"""
    target = DEFAULT_SHELL
    if not registered:
        return await add_members(
            ctx, call, agent, [(target.package, target.version, target.member)]
        )
    page = await call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
    if page.get("next_cursor"):
        raise SubjectError("ABILITY_UNAVAILABLE", "无法核对完整命令绑定")
    candidates = [
        item
        for item in page["items"]
        if item["ref"]["package"] == LEGACY_SHELL.package and _key(item)[2] == LEGACY_SHELL.member
    ]
    if len(candidates) != 1:
        return True
    old = candidates[0]
    if (
        old["ref"]["version"] != LEGACY_SHELL.version
        or not _available(old)
        or not old["bind"]
        or not old["visible"]
        or old["bindings"] != [LEGACY_SHELL.member]
    ):
        return True
    members = [_preserve(item) for item in page["items"]]
    members[page["items"].index(old)]["ref"] = {**old["ref"], "version": target.version}
    await call(
        ctx,
        "project_agent_ability_update_members",
        {
            **agent,
            "members": members,
            "expected_revision": page["revision"],
        },
    )
    return True


class PersonalAbilities:
    """仅在首次装配时补充默认成员，后续所有权限和可用性均回读 Core。"""

    def __init__(self, caller: KernelClient, catalog: str | None, call: Call, store: Store):
        self.caller = caller
        self.catalog = catalog
        self.call = call
        self.store = store

    async def prepare_ask(self, ctx: CallContext, agent: dict) -> None:
        """只给首次接入问答的助手补缺，尊重既有成员、别名和撤权。"""
        key = agent["agent_id"]
        if self.store.setup_done(key, "ask"):
            return
        try:
            page = await self.call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
            if page.get("next_cursor"):
                return
            existing = {(pkg, name) for pkg, _, name in map(_key, page["items"])}
            names = {name for row in page["items"] for name in row["bindings"]}

            def missing(ref: tuple[str, str, str]) -> bool:
                package, _, member = ref
                return (package, member) not in existing and member not in names

            if missing(ASK):
                # 长答复可能只有正文引用，读取范围由 Core 固定在原分支。
                targets = [ASK, READ_PAYLOAD] if missing(READ_PAYLOAD) else [ASK]
                if not await add_members(ctx, self.call, agent, targets, page=page):
                    return
            self.store.finish_setup(key, "ask")
        except SubjectError as error:
            _LOG.warning("个人助手问答暂不可用 (%s)", error.code)

    async def prepare_skills(self, ctx: CallContext, agent: dict) -> None:
        """按助手身份去重。没有导入权限时仍保留通用发现工具和普通对话。"""
        key = agent["agent_id"]
        if self.store.setup_done(key, "meeting"):
            return
        try:
            if not self.store.setup_done(key, "discovery"):
                if not await add_members(ctx, self.call, agent, DISCOVERY):
                    return
                self.store.finish_setup(key, "discovery")
            if not self.catalog:
                return
            page = await self.call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
            if page.get("next_cursor"):
                return
            current = {_key(item): item for item in page["items"]}
            if any(pkg == MEETING[0] and name == MEETING[2] for pkg, _, name in current):
                # 已有实例保留原先的常驻、按需、撤销或换版决定。
                self.store.finish_setup(key, "meeting")
                return
            if not all(ref in current and _available(current[ref]) for ref in DISCOVERY):
                return
            await install_skill(ctx, self.caller, self.catalog)
            if await add_members(ctx, self.call, agent, [MEETING], on_demand=True, page=page):
                self.store.finish_setup(key, "meeting")
        except SubjectError as error:
            _LOG.warning("个人助手技能暂不可用 (%s)", error.code)

    async def available(self, ctx: CallContext, agent: dict) -> bool:
        """仅依据当前完整授权快照报告会议技能，查询不触发安装或授权。"""
        try:
            page = await self.call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
        except SubjectError:
            return False
        active = {_key(item) for item in page["items"] if _available(item)}
        return not page.get("next_cursor") and active.issuperset((*DISCOVERY, MEETING))

    async def _settings(self, ctx: CallContext, agent: dict):
        if not self.catalog:
            raise SubjectError("NOT_SUPPORTED", "没有技能目录")
        snapshot = await KernelAbilities(self.caller, self.catalog).snapshot(ctx)
        page = await self.call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
        if page.get("next_cursor"):
            raise SubjectError("PROVIDER_UNAVAILABLE", "助手权限读取不完整")
        return page, _groups(snapshot, page["items"])

    async def page(self, ctx: CallContext, agent: dict) -> SkillPage:
        """从 Core 目录和当前助手的精确成员生成技能列表。"""
        page, groups = await self._settings(ctx, agent)
        return SkillPage(page["revision"], tuple(item for item, _ in groups))

    async def change(
        self, ctx: CallContext, agent: dict, request: PersonalChatSkillSetInputDTO
    ) -> bool:
        """重新解析目标，只向 Core 提交一份带修订的成员变更。"""
        page, groups = await self._settings(ctx, agent)
        if page["revision"] != request.expected_revision:
            raise SubjectError("REVISION_CONFLICT", "助手的技能设置已改变")
        for item, refs in groups:
            if item.key != request.key:
                continue
            if request.enabled and not item.can_enable:
                raise SubjectError("ABILITY_DENIED", "当前无法启用此技能")
            rows = _edit(page["items"], refs, request.enabled)
            result = await self.call(
                ctx,
                "project_agent_ability_update_members",
                {**agent, "expected_revision": page["revision"], "members": rows},
            )
            return result["changed"]
        raise SubjectError("REVISION_CONFLICT", "技能目录已更新，请重新选择")


type Ref = tuple[str, str, str]


def _groups(snapshot: AbilitySnapshot, items: list[dict]) -> list[tuple[SkillGroup, set[Ref]]]:
    """有现存选择时沿用它。多个版本并存时仍允许用户停用，但不代替用户换版。"""
    current = {_key(row): row for row in items}
    available = {
        (e.package, e.version, e.member) for e in snapshot.entries if e.kind == "operation"
    }
    ready = all(ref in current and _available(current[ref]) for ref in DISCOVERY)
    tools_ok = all(
        ref in available
        and not current.get(ref, {}).get("admin_denied")
        and not any(
            pkg == ref[0] and name == ref[2] and ver != ref[1] for pkg, ver, name in current
        )
        for ref in DISCOVERY
    )
    packages = {pkg.full_name: pkg for pkg in catalog_packages(snapshot)}
    installed: dict[str, dict[Ref, str]] = {}
    for ref, row in current.items():
        if row["kind"] == "skill":
            installed.setdefault(ref[0], {})[ref] = row["description"]
    result = []
    for name in dict.fromkeys([*packages, *installed]):
        pkg = packages.get(name)
        versions = {ver for package, ver, _ in current if package == name}
        selected = (
            next(
                (
                    v
                    for v in pkg.versions
                    if v.selectable and v.skills and (not versions or versions == {v.key})
                ),
                None,
            )
            if pkg
            else None
        )
        existing = installed.get(name, {})
        offered = (
            {(name, selected.key, s.key): s.description for s in selected.skills}
            if selected
            else {}
        )
        descriptions = {**existing, **offered}
        if not descriptions:
            continue
        refs = set(descriptions)
        granted = [current[r] for r in refs if r in current and current[r]["allowed"]]
        can_enable = (
            tools_ok
            and refs == set(offered)
            and not any(
                current[r]["admin_denied"] or current[r]["kind"] != "skill"
                for r in refs
                if r in current
            )
        )
        # 键只用于识别已经展示过的成员集合，授权和版本仍由 Core 裁决。
        key = hashlib.sha256(json.dumps(sorted(refs)).encode()).hexdigest()
        title = pkg.title if pkg and pkg.title else name
        result.append(
            (
                SkillGroup(
                    key,
                    title,
                    tuple(dict.fromkeys(d for d in descriptions.values() if d)),
                    len(refs),
                    len(granted),
                    can_enable,
                    ready and all(_available(r) for r in granted),
                ),
                refs,
            )
        )
    return result


def _edit(items: list[dict], refs: set[Ref], enabled: bool) -> list[dict]:
    """仅新启用的技能按需读取。停用保留共享工具，不改变同包操作或管理员决定。"""
    pending = refs.union(DISCOVERY) if enabled else set(refs)
    rows = []
    for item in items:
        ref = _key(item)
        row = _preserve(item)
        if ref in pending:
            pending.remove(ref)
            if not enabled:
                row.update(bind=False, allowed=False)
            elif not item["allowed"]:
                row.update(visible=True, allowed=True, bind=ref in DISCOVERY)
        rows.append(row)
    if enabled:
        for package, version, member in sorted(pending):
            rows.append(
                {
                    "ref": {"package": package, "version": version, "member": member},
                    "visible": True,
                    "allowed": True,
                    "bind": (package, version, member) in DISCOVERY,
                }
            )
    return rows
