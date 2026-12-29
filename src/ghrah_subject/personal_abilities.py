# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""通过 Core 的能力包安装与成员授权接口装配私聊，不向模型提供安装能力。"""

import base64
import io
import logging
import zipfile
from importlib.resources import files

from ghrah_kernel.kernel_client import KernelClient

from .adapters.kernel.catalog_rpc import catalog_session
from .entity.common import CallContext, SubjectError
from .service.personal_chat import Call, Store

_LOG = logging.getLogger(__name__)

MEETING = ("jiuxia.office", "0.1.0", "meeting-notes")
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
            archive.writestr(
                zipfile.ZipInfo(path), source.joinpath(*path.split("/")).read_bytes()
            )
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
    return (
        item.get("allowed", item["bind"])
        and item["available"]
        and not item.get("admin_denied")
    )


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


class PersonalSkills:
    """仅在首次装配时补充默认成员，后续所有权限和可用性均回读 Core。"""

    def __init__(
        self, caller: KernelClient, catalog: str | None, call: Call, store: Store
    ):
        self.caller = caller
        self.catalog = catalog
        self.call = call
        self.store = store

    async def prepare(self, ctx: CallContext, agent: dict) -> None:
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
            page = await self.call(
                ctx, "project_agent_ability_list", {**agent, "cursor": None}
            )
            if page.get("next_cursor"):
                return
            current = {_key(item): item for item in page["items"]}
            if any(
                pkg == MEETING[0] and name == MEETING[2] for pkg, _, name in current
            ):
                # 已有实例保留原先的常驻、按需、撤销或换版决定。
                self.store.finish_setup(key, "meeting")
                return
            if not all(
                ref in current and _available(current[ref]) for ref in DISCOVERY
            ):
                return
            await install_skill(ctx, self.caller, self.catalog)
            if await add_members(
                ctx, self.call, agent, [MEETING], on_demand=True, page=page
            ):
                self.store.finish_setup(key, "meeting")
        except SubjectError as error:
            _LOG.warning("个人助手技能暂不可用 (%s)", error.code)

    async def available(self, ctx: CallContext, agent: dict) -> bool:
        """仅依据当前完整授权快照报告会议技能，查询不触发安装或授权。"""
        try:
            page = await self.call(
                ctx, "project_agent_ability_list", {**agent, "cursor": None}
            )
        except SubjectError:
            return False
        active = {_key(item) for item in page["items"] if _available(item)}
        return not page.get("next_cursor") and active.issuperset((*DISCOVERY, MEETING))
