"""从默认版本建模板与真实实例，验证文件任务不会依靠临时追加授权。"""

import json
from contextlib import closing
from dataclasses import asdict, replace
from pathlib import Path
from time import time
from uuid import uuid4

import pytest
from creation_fixture import CreationFixture
from ghrah.ability_management.ability_api import AbilityApi
from ghrah.builtin_abilities import core_tools
from ghrah.executor_registry import ExecutorRegistry
from ghrah.legacy.ability.host import HostCall
from ghrah.legacy.ability.package.library import AbilityLibrary
from ghrah.legacy.agents.entity.managed_effects import ManagedCallAddress
from ghrah.legacy.agents.entity.tool_approval import ApprovedPlan
from ghrah.legacy.agents.service.management import AgentManagement
from ghrah.legacy.core import open_core
from ghrah.legacy.errors import CoreError
from ghrah.project_runtime.contracts import SUBJECT_PRINCIPAL
from ghrah.project_runtime.workspace_publication import workspace_definitions
from ghrah_kernel.context import ProviderContext
from ghrah_kernel.integration.identity import Subject
from template_fixture import TemplateFixture
from test_workspace_host import Kernel

from ghrah_subject import __file__ as subject_file
from ghrah_subject.adapters.kernel.ability_catalog import _CANDIDATE, _group
from ghrah_subject.agent_access import ProjectAgentAccess
from ghrah_subject.entity.template_catalog import AbilitySnapshot
from ghrah_subject.projects import Projects
from ghrah_subject.service.templates.catalog import catalog_packages
from ghrah_subject.storage import open_database
from ghrah_subject.workspace_ability import CONTRACT
from ghrah_subject.workspace_effects import WorkspaceEffects
from ghrah_subject.workspace_host import WorkspaceHost
from ghrah_subject.workspace_runs import WorkspaceRuns
from ghrah_subject.workspaces import Workspaces


async def _catalog(core, library, host, packages):
    kernel = Kernel()
    registry = ExecutorRegistry(
        kernel, core.abilities.registry, workspace_definitions("subject", packages)
    )
    context = ProviderContext(
        Subject("ghrah", "subject", "service").ref,
        "session",
        kernel.domain,
        None,
        "scheme",
        "service",
    )
    registry.lifecycle(
        "admit_executor",
        {"service": "subject", "domain_id": kernel.domain, "generation": 1},
    )
    await registry.register(
        context,
        {
            "contract": CONTRACT,
            "refs": [asdict(ref) for ref in host.describe().refs],
            "expected_revision": 0,
        },
    )
    api = AbilityApi(core, library)
    groups = tuple(_group(row) for row in api.catalog_groups().value["groups"])
    entries = []
    cursor = None
    while True:
        page = api.catalog_list(cursor=cursor).value
        for item in page["items"]:
            entries.append(
                _CANDIDATE.validate_json(json.dumps({"member_source": None, **item}), strict=True)
            )
        cursor = page["next_cursor"]
        if cursor is None:
            break
    catalog = catalog_packages(AbilitySnapshot(groups, tuple(entries)))
    return next(pkg for pkg in catalog if pkg.full_name == "ghrah.fs")


def _create(db, core, library, project, package):
    version = next(item for item in package.versions if item.selectable)
    assert version.is_latest
    template = (
        TemplateFixture(db)
        .create(
            "creator",
            request_id="template",
            config={
                "metadata": {"namespace": "demo", "name": "files"},
                "available_members": [
                    {
                        "namespace": package.namespace,
                        "name": package.name,
                        "member": op.member,
                        "type": op.type,
                        "version": version.key,
                        "ability_type": package.ability_type,
                    }
                    for op in version.operations
                ],
            },
        )
        .value
    )
    store = CreationFixture(db)
    payload, _ = store.prepare(
        "creator", "agent", project, template["template_id"], 1, "文件助手", "", None
    )
    receipt, created = AgentManagement(core, library).create(SUBJECT_PRINCIPAL, **payload)
    assert created
    agent = receipt["agent_id"]
    store.finish(payload["request_id"], agent)
    grants = {ref.member: ref for ref in core.abilities.granted_members(agent)}
    assert set(grants) == {
        "list_directory",
        "read_file",
        "search_files",
        "write_file",
        "edit_file",
    }, version.key
    assert all(ref.version == version.key for ref in grants.values())
    assert all(core.abilities.registry.online(ref) for ref in grants.values())
    return agent, grants


@pytest.mark.parametrize("multi", [False, True], ids=["legacy", "workspace_write"])
async def test_default_template_file_task(tmp_path, multi):
    """从候选建模板，逐页搜读，按原计划写入并回读。"""
    root = tmp_path / "files"
    root.mkdir()
    (root / "source").write_text("item 1\nitem 2\n")
    with (
        open_database(tmp_path / "db/subject.db") as db,
        open_core(tmp_path / "core.db") as core,
        closing(AbilityLibrary(core, None, core_tools)) as library,
    ):
        project = Projects(db).create("creator", request_id="p", name="项目").value["project_id"]
        mounts = Workspaces(db)
        runs = WorkspaceRuns(mounts)
        access = ProjectAgentAccess(CreationFixture(db))
        host = WorkspaceHost(WorkspaceEffects(runs), access)
        packages = Path(subject_file).parent / "ability_packages"
        package = await _catalog(core, library, host, packages)
        agent, grants = _create(db, core, library, project, package)
        source = mounts.attach(
            "creator",
            project_id=project,
            request_id="ws",
            path=str(root),
            name="源码",
            expected_revision=0,
        ).value
        target = root
        if multi:
            target = tmp_path / "reports"
            target.mkdir()
            report = mounts.attach(
                "creator",
                project_id=project,
                request_id="report",
                path=str(target),
                name="报告",
                expected_revision=1,
            ).value
            config = {
                "file_policy": {
                    "mode": "workspace_write",
                    "workspaces": [
                        {"workspace_id": row["workspace_id"], "access": "inherit"}
                        for row in (source, report)
                    ],
                }
            }
        else:
            config = {"read_roots": [str(root)], "write_roots": [str(root)]}
        runs.configure(
            project_id=project,
            agent_id=agent,
            expected_revision=2 if multi else 1,
            override=None,
            **config,
        )
        instance = uuid4().hex
        access.admit(
            {
                "service": f"project-agent:{agent}",
                "domain_id": "runner",
                "agent_id": agent,
                "instance_id": instance,
                "project_id": project,
            }
        )

        def call(name, **params):
            ref = grants[name]

            def authorize():
                if ref not in core.abilities.granted_members(agent):
                    raise CoreError("ACCESS_DENIED", "当前成员已撤权")

            return HostCall(
                ref,
                ManagedCallAddress(
                    agent, instance, None, "branch", "delivery", "turn", 1, 0, 0, name
                ),
                params,
                authorize,
                caller_domain_id="core",
            )

        listed = await host.invoke(call("list_directory", dir_path="."))
        assert [item["name"] for item in listed["entries"]] == ["source"]
        for name, query in (
            ("read_file", {"file_path": "source", "limit": 1}),
            ("search_files", {"path": ".", "pattern": "item", "max_results": 1}),
        ):
            first = await host.invoke(call(name, **query))
            assert first["next_cursor"]
            second = await host.invoke(call(name, **query, cursor=first["next_cursor"]))
            if name == "read_file":
                assert second["content"] == "2: item 2"
            else:
                assert second["matches"][0]["line"] == 2
        if multi:
            outside = tmp_path / "reference"
            outside.write_text("参考")
            assert (await host.invoke(call("read_file", file_path=str(outside))))[
                "content"
            ] == "参考"
            assert not host.plan(call("write_file", file_path=str(outside), content="禁止"))[
                "requestable"
            ]
            assert outside.read_text() == "参考"
        path = str(target / "result") if multi else "result"
        write = call("write_file", file_path=path, content="完成")
        ruling = host.plan(write)
        assert ruling["requestable"] and not (target / "result").exists()
        approved = ApprovedPlan(ruling["plan"]["plan_id"], int(time()) + 60)
        await host.invoke(replace(write, approval=approved))
        assert (await host.invoke(call("read_file", file_path=path)))["content"] == "完成"
        core.abilities.revoke(agent, grants["write_file"])
        assert host.plan(write)["requestable"] is False
        assert (target / "result").read_text() == "完成"
