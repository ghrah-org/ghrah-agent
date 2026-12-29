# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""通过 Core 的能力包安装与成员授权接口装配私聊，不向模型提供安装能力。"""

import base64
import io
import zipfile
from importlib.resources import files

from ghrah_kernel.kernel_client import KernelClient

from .adapters.kernel.catalog_rpc import catalog_session
from .entity.common import CallContext, SubjectError
from .service.personal_chat import Call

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


async def add_members(
    ctx: CallContext, call: Call, agent: dict, targets: list[tuple[str, str, str]]
) -> bool:
    """按原修订增补成员。保留用户已经配置的开关，拒绝替换同名成员和管理员决定。"""
    page = await call(ctx, "project_agent_ability_list", {**agent, "cursor": None})
    if page.get("next_cursor"):
        return False
    members = []
    wanted = {(package, name): version for package, version, name in targets}
    for item in page["items"]:
        ref = item["ref"]
        members.append({"ref": ref, "visible": item["visible"], "bind": item["bind"]})
        version = wanted.pop((ref["package"], ref["member"]), None)
        if version and (version != ref["version"] or not item["bind"] or item.get("admin_denied")):
            return False
    if wanted:
        for (package, name), version in wanted.items():
            members.append(
                {
                    "ref": dict(package=package, version=version, member=name),
                    "visible": True,
                    "bind": True,
                }
            )
        await call(
            ctx,
            "project_agent_ability_update_members",
            {**agent, "members": members, "expected_revision": page["revision"]},
        )
    return True
