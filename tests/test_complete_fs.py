"""新版文件包可单独发布，旧版分页与批准不能跨精确引用使用。"""

import shutil
import tomllib
from dataclasses import asdict
from time import time
from types import SimpleNamespace

import pytest
from ghrah.executor_registry import EXECUTE, PLAN
from ghrah.legacy.ability.records import ToolRef
from ghrah.legacy.core import open_core
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault
from test_subject_hosts import _ADDRESS, _ROOT, _SOURCE, _Caller

from ghrah_subject.agent_access import ActiveAgent
from ghrah_subject.projects import Projects
from ghrah_subject.storage import open_database
from ghrah_subject.workspace_ability import FILE_REFS, SHELL, bundled_refs
from ghrah_subject.workspace_effects import WorkspaceEffects
from ghrah_subject.workspace_runs import WorkspaceRuns
from ghrah_subject.workspace_tools import workspace_hosts
from ghrah_subject.workspaces import Workspaces

VERSION = "0.4.0"
MEMBERS = {"list_directory", "read_file", "search_files", "write_file"}


def _only_complete(root):
    """只复制随包清单中的新版段落和该版定义，旧定义及 Shell 不参与登记。"""
    declaration = next(
        block
        for block in (_ROOT / "host.toml").read_text().split("[[packages]]")[1:]
        if tomllib.loads(block)["version"] == VERSION
    )
    path = tomllib.loads(declaration)["definition"]
    (root / path).parent.mkdir(parents=True)
    shutil.copyfile(_ROOT / path, root / path)
    (root / "host.toml").write_text("[[packages]]" + declaration)
    return root


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "source").write_text("item 1\nitem 2\n")
    with open_database(tmp_path / "db/subject.db") as db, open_core(tmp_path / "core.db") as core:
        project_id = (
            Projects(db).create("owner", request_id="p", name="文件任务").value["project_id"]
        )
        mounts = Workspaces(db)
        mount = mounts.attach(
            "owner",
            project_id=project_id,
            request_id="a",
            name="源码",
            path=str(root),
            expected_revision=0,
        ).value
        runs = WorkspaceRuns(mounts)
        runs.configure(
            project_id=project_id,
            agent_id=_ADDRESS.agent_id,
            override=None,
            read_roots=[str(root)],
            write_roots=[str(root)],
            expected_revision=1,
        )
        access = SimpleNamespace(for_instance=lambda a, i: ActiveAgent(project_id, a, i))
        yield core, root, mounts, mount, WorkspaceEffects(runs), access


async def _publish(project, packages, monkeypatch):
    core, _, _, _, effects, access = project
    monkeypatch.setitem(_SOURCE, "artifact_root", str(packages))
    caller = _Caller(core)
    hosts = workspace_hosts(caller, effects, access, "core", package_root=packages)
    await hosts.publish()

    async def dispatch(member, arguments, *, version=VERSION, action=EXECUTE, **plan):
        ref = ToolRef("ghrah.fs", version, member)
        request = dict(ref=asdict(ref), address=_ADDRESS.wire(), arguments=arguments, **plan)
        return await hosts.invoke(caller.context, action, request)

    return dispatch


async def test_only_complete_version_advertises_and_executes_all_four(
    project, tmp_path, monkeypatch
):
    """真实 Core 登记精确引用，调用经组合宿主验证读写与批准方式。"""
    packages = _only_complete(tmp_path / "standalone")
    expected = {ToolRef("ghrah.fs", VERSION, name) for name in MEMBERS}
    assert set(bundled_refs(packages)) == expected
    dispatch = await _publish(project, packages, monkeypatch)
    core, root, mounts, mount, _, _ = project
    registry = core.abilities.registry
    assert {ref for ref in (*FILE_REFS, SHELL) if registry.online(ref)} == expected

    listed = await dispatch("list_directory", {"dir_path": "."})
    assert [entry["name"] for entry in listed.value["entries"]] == ["source"]
    for member, query in (
        ("read_file", {"file_path": "source", "limit": 1}),
        ("search_files", {"path": ".", "pattern": "item", "max_results": 1}),
    ):
        first = await dispatch(member, query)
        cursor = first.value["next_cursor"]
        assert cursor
        second = await dispatch(member, {**query, "cursor": cursor})
        if member == "read_file":
            assert second.value["content"] == "2: item 2"
        else:
            assert second.value["matches"][0]["line"] == 2

    args = {"file_path": "report", "content": "ok"}
    decision = (await dispatch("write_file", args, action=PLAN)).value
    assert decision["requestable"] and not (root / "report").exists()
    approval = {"plan_id": decision["plan"]["plan_id"], "expires_at": int(time()) + 60}
    written = await dispatch("write_file", args, approval=approval)
    assert written.reported_effect == "EFFECT_OCCURRED"
    assert (root / "report").read_text() == "ok"
    mounts.update(
        project_id=mount["project_id"],
        workspace_id=mount["workspace_id"],
        expected_revision=2,
        name="源码",
        direct_create=True,
    )
    args["file_path"] = "another"
    direct = (await dispatch("write_file", args, action=PLAN)).value
    assert direct["decision"] == "ALLOW"
    await dispatch("write_file", args, direct_plan=direct["plan_id"])
    assert (root / "another").read_text() == "ok"


async def test_old_versions_keep_their_own_cursor_and_approval(project, monkeypatch):
    """同一个项目、实例、路径和内容也不允许把旧版凭据转给新版。"""
    dispatch = await _publish(project, _ROOT, monkeypatch)
    query = {"file_path": "source", "limit": 1}
    old = await dispatch("read_file", query, version="0.2.0")
    resume = {**query, "cursor": old.value["next_cursor"]}
    with pytest.raises(CoreError) as stale:
        await dispatch("read_file", resume)
    assert stale.value.code == "WORKSPACE_CURSOR_STALE"
    assert (await dispatch("read_file", resume, version="0.2.0")).value["content"] == "2: item 2"

    args = {"file_path": "report", "content": "ok"}
    new = (await dispatch("write_file", args, action=PLAN)).value["plan"]
    for version in ("0.1.0", "0.3.0"):
        decision = (await dispatch("write_file", args, action=PLAN, version=version)).value
        previous = decision if version == "0.1.0" else decision["plan"]
        assert previous["plan_id"] != new["plan_id"]
        approval = {"plan_id": previous["plan_id"], "expires_at": int(time()) + 60}
        with pytest.raises(ProviderFault) as rejected:
            await dispatch("write_file", args, approval=approval)
        assert (rejected.value.code, rejected.value.effect) == (
            "WORKSPACE_PLAN_CHANGED",
            "NO_EFFECT",
        )
        assert not (project[1] / "report").exists()


def test_misdeclared_write_is_rejected_before_publication(tmp_path):
    root = _only_complete(tmp_path)
    path = root / "host.toml"
    path.write_text(path.read_text().replace("requests =", "approvals ="))
    with pytest.raises(ValueError, match="供给与随包声明不一致"):
        bundled_refs(root)
