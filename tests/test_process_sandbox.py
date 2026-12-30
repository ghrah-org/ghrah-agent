# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""进程契约、原有审批摘要以及异步准备和启动之间的撤回。"""

import asyncio
import hashlib
import json
import os
import sys
from dataclasses import replace
from time import time
from types import SimpleNamespace
from uuid import uuid4

import pytest
from ghrah.legacy.ability.records import encode_tool_json
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from ghrah_subject import linux_sandbox
from ghrah_subject.projects import Projects
from ghrah_subject.sandbox import (
    Availability,
    PlanChangedError,
    PreparedProcess,
    ProcessReport,
    ProcessSpec,
    RunControl,
)
from ghrah_subject.shell_execution import ShellRequest
from ghrah_subject.storage import open_database
from ghrah_subject.workspace_ability import LEGACY_SHELL
from ghrah_subject.workspace_effects import WorkspaceEffects
from ghrah_subject.workspace_runs import WorkspaceRuns
from ghrah_subject.workspace_tools import ShellHost
from ghrah_subject.workspaces import Workspaces


class RecordingSandbox:
    """可在任一阶段挂起，不启动真实进程。"""

    backend = "recording"
    shell_program = ("/bin/sh", "-c")

    def __init__(self):
        self.starts = []
        self.pause = None
        self.waiting = asyncio.Event()
        self.resume = asyncio.Event()
        self.cleaned = asyncio.Event()
        self.policy = "v1"
        self.engine = {
            "engine_version": "1.3.0",
            "artifact_sha256": "a" * 64,
            "environment": (("LANG", "C"),),
            "ipc_policy": "private",
        }

    async def probe(self):
        return Availability(self.backend, True)

    async def _wait(self, stage):
        if self.pause == stage:
            self.waiting.set()
            await self.resume.wait()

    async def prepare(self, spec):
        await self._wait("prepare")
        return PreparedProcess(
            spec=spec,
            backend=self.backend,
            read=spec.read,
            write=spec.write,
            directory_ids=((spec.cwd, (1, 2)),),
            runtime_read_paths=("/runtime",),
            private_tmp="/scratch",
            policy_evidence=((self.policy,),),
            **self.engine,
        )

    async def run(self, plan, control):
        await self._wait("ready")
        control.confirm_start(plan)
        self.starts.append(plan.spec)
        try:
            await self._wait("running")
            return ProcessReport(self.backend, True, 0, "done", "", cleanup="reaped")
        finally:
            self.cleaned.set()


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "工作目录"
    root.mkdir()
    with open_database(tmp_path / "db/subject.db") as db:
        project = Projects(db).create("user", request_id="project", name="项目").value["project_id"]
        mounts = Workspaces(db)
        runs = WorkspaceRuns(mounts)
        mount = mounts.attach(
            "user",
            project_id=project,
            request_id="root",
            name="目录",
            path=str(root),
            expected_revision=0,
        ).value
        request = ShellRequest("core", project, uuid4().hex, uuid4().hex, "printf '原文'  ")
        runs.configure(
            project_id=project,
            agent_id=request.agent_id,
            expected_revision=1,
            override=None,
            read_roots=[str(root)],
            write_roots=[str(root)],
        )
        runs.prepare(
            "core",
            project_id=project,
            agent_id=request.agent_id,
            instance_id=request.instance_id,
        )
        yield runs, request, root, mount["workspace_id"]


def execute(shell, request, view, **kwargs):
    return shell.execute(
        request,
        call_id="test",
        plan_id=view["plan_id"],
        expires_at=int(time()) + 60,
        **kwargs,
    )


@pytest.mark.skipif(os.name != "posix", reason="Linux 路径格式")
async def test_original_linux_plan_survives_adapter(workspace, monkeypatch):
    runs, request, root, workspace_id = workspace
    monkeypatch.setattr(linux_sandbox, "backend_available", lambda: True)
    effects = WorkspaceEffects(runs)
    before = effects.preview(
        request.owner,
        project_id=request.project_id,
        agent_id=request.agent_id,
        instance_id=request.instance_id,
        command=request.command,
    )
    mounts = linux_sandbox.prepare_mounts(str(root), (str(root),), (str(root),), ())
    info = root.stat()
    preview = {
        "project_id": request.project_id,
        "agent_id": request.agent_id,
        "backend": "bubblewrap",
        "network": "disabled",
        "decision": "allow",
        "cwd": str(root),
        "read_roots": [str(root)],
        "write_roots": [str(root)],
        "runtime_read_paths": mounts.runtime_read_paths,
        "private_tmp": "/tmp",
        "requires_approval": True,
        "timeout_ms": 300000,
    }
    v3 = {
        **preview,
        "command_sha256": hashlib.sha256(request.command.encode()).hexdigest(),
        "directory_ids": {str(root): (info.st_dev, info.st_ino)},
        "runtime_mounts": mounts.runtime,
        "version": 3,
        "workspace_id": workspace_id,
    }
    plan_id = hashlib.sha256(
        json.dumps(v3, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    assert before == {**preview, "instance_id": request.instance_id, "plan_id": plan_id}
    assert await effects.shell.plan(request) == before


async def test_prepare_is_repeatable_and_preserves_shell_receipt(workspace):
    runs, request, root, _ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    view = await shell.plan(request)
    assert await shell.plan(request) == view
    assert view["backend"] == backend.backend and not backend.starts
    result = await execute(shell, request, view)
    assert len(backend.starts) == 1
    spec = backend.starts[0]
    assert spec.argv == ("/bin/sh", "-c", request.command)
    assert spec.cwd == root and spec.write == spec.read == (root,)
    assert spec.network == "disabled" and spec.max_output_bytes == 1536
    assert result.reported_effect == "EFFECT_OCCURRED"
    assert result.value == {
        "project_id": request.project_id,
        "agent_id": request.agent_id,
        "instance_id": request.instance_id,
        "call_id": "test",
        "backend": backend.backend,
        "plan_id": view["plan_id"],
        "started": True,
        "outcome": "completed",
        "exit_code": 0,
        "stdout": "done",
        "stderr": "",
        "timed_out": False,
        "actual": {
            "cwd": str(root),
            "read_roots": [str(root)],
            "write_roots": [str(root)],
            "runtime_read_paths": ["/runtime"],
            "private_tmp": "/scratch",
            "network": "disabled",
        },
    }


@pytest.mark.parametrize("change", ["backend", "policy"])
async def test_backend_or_policy_change_invalidates_approval(workspace, change):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    view = await shell.plan(request)
    setattr(backend, change, "changed")
    with pytest.raises(ProviderFault) as error:
        await execute(shell, request, view)
    assert (error.value.code, error.value.effect) == (
        "WORKSPACE_PLAN_CHANGED",
        "NO_EFFECT",
    )
    assert not backend.starts


async def test_unavailable_does_not_launch_or_fall_back(workspace, monkeypatch):
    runs, request, *_ = workspace
    sandbox = linux_sandbox.BubblewrapSandbox()
    monkeypatch.setattr(linux_sandbox, "backend_available", lambda: False)
    assert not (await sandbox.probe()).available
    shell = WorkspaceEffects(runs, sandbox=sandbox).shell
    view = await shell.plan(request)
    assert view["decision"] == "deny" and view["reason"]["code"] == "SANDBOX_UNAVAILABLE"
    with pytest.raises(ProviderFault) as error:
        await execute(shell, request, {"plan_id": "stale"})
    assert (error.value.code, error.value.effect) == (
        "SANDBOX_UNAVAILABLE",
        "NO_EFFECT",
    )


@pytest.mark.parametrize("stage", ["prepare", "ready"])
async def test_scope_is_rechecked_after_async_wait(workspace, stage):
    runs, request, root, _ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    view = await shell.plan(request)
    backend.pause = stage
    async with asyncio.timeout(3):
        task = asyncio.create_task(execute(shell, request, view))
        await backend.waiting.wait()
        runs.configure(
            project_id=request.project_id,
            agent_id=request.agent_id,
            expected_revision=2,
            override=None,
            read_roots=[str(root)],
            write_roots=[],
        )
        backend.resume.set()
        with pytest.raises(ProviderFault) as error:
            await task
    assert (error.value.code, error.value.effect) == (
        "WORKSPACE_PLAN_CHANGED",
        "NO_EFFECT",
    )
    assert not backend.starts


@pytest.mark.parametrize("stage", ["prepare", "ready", "running"])
async def test_withdraw_stops_only_current_instance_and_waits_for_cleanup(workspace, stage):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    effects = WorkspaceEffects(runs, sandbox=backend)
    view = await effects.shell.plan(request)
    backend.pause = stage
    async with asyncio.timeout(3):
        task = asyncio.create_task(execute(effects.shell, request, view))
        await backend.waiting.wait()
        identity = {"project_id": request.project_id, "agent_id": request.agent_id}
        await effects.withdraw(dict(identity, instance_id="other"))
        assert not task.done()
        await effects.withdraw(dict(identity, instance_id=request.instance_id))
        assert task.cancelled()
    assert backend.cleaned.is_set() == (stage == "running")
    assert len(backend.starts) == int(stage == "running")
    assert runs.get(**identity)["current"] is None


@pytest.mark.parametrize("failure", ["start", "cleanup", "lost"])
async def test_missing_execution_evidence_is_not_success(workspace, failure):
    runs, request, *_ = workspace

    class FaultySandbox(RecordingSandbox):
        async def run(self, plan, control):
            if failure != "start":
                control.confirm_start(plan)
            if failure == "lost":
                raise OSError("回执丢失")
            return ProcessReport(
                self.backend,
                True,
                0,
                "done",
                "",
                cleanup="unknown" if failure == "cleanup" else "reaped",
            )

    shell = WorkspaceEffects(runs, sandbox=FaultySandbox()).shell
    with pytest.raises(ProviderFault) as error:
        await execute(shell, request, await shell.plan(request))
    assert (error.value.code, error.value.effect) == ("TOOL_EFFECT_UNKNOWN", "UNKNOWN")


@pytest.mark.skipif(os.name != "posix", reason="Linux 路径格式")
async def test_replaced_directory_before_launch_is_rejected(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    root.mkdir()
    backend = linux_sandbox.BubblewrapSandbox()
    monkeypatch.setattr(linux_sandbox, "backend_available", lambda: True)
    spec = ProcessSpec(("/bin/true",), root, (root,), (), (), 3, 128)
    plan = await backend.prepare(spec)
    root.rename(tmp_path / "old")
    root.mkdir()
    control = RunControl("test", asyncio.get_running_loop().time() + 3, lambda _: None)
    with pytest.raises(PlanChangedError):
        await backend.run(plan, control)
    assert not control.confirmed


@pytest.mark.skipif(not linux_sandbox.backend_available(), reason="需要 Linux Bubblewrap")
async def test_real_process_argv_and_truncated_streams(tmp_path):
    backend = linux_sandbox.BubblewrapSandbox()
    # 不经过 Shell，参数中的空格和元字符保持普通文本。
    spec = ProcessSpec(
        ("/usr/bin/printf", "%s", "x * $HOME"), tmp_path, (tmp_path,), (), (), 4, 256
    )
    for argv, expected, truncated in (
        (spec.argv, "x * $HOME", False),
        (
            ("/bin/sh", "-c", "printf '%2000s' x; printf '%2000s' y >&2"),
            " " * 256 + "\n[truncated at 256 bytes]",
            True,
        ),
    ):
        plan = await backend.prepare(replace(spec, argv=argv))
        control = RunControl("test", asyncio.get_running_loop().time() + 4, lambda _: None)
        report = await backend.run(plan, control)
        if (
            not report.started
            and not os.environ.get("GHRAH_REQUIRE_BUBBLEWRAP")
            and any(reason in report.stderr for reason in ("NETLINK_ROUTE", "new namespace"))
        ):
            pytest.skip(report.stderr)
        assert report.started and report.exit_code == 0
        assert report.stdout == expected and report.stderr == (expected if truncated else "")
        assert report.stdout_truncated == report.stderr_truncated == truncated
        with pytest.raises(RuntimeError, match="重复"):
            control.confirm_start(plan)


async def test_expiry_at_final_confirmation_prevents_start(workspace, monkeypatch):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    view = await shell.plan(request)
    backend.pause = "ready"
    async with asyncio.timeout(3):
        task = asyncio.create_task(execute(shell, request, view))
        await backend.waiting.wait()
        monkeypatch.setattr("ghrah_subject.shell_execution.time", lambda: time() + 120)
        backend.resume.set()
        with pytest.raises(ProviderFault) as error:
            await task
    assert (error.value.code, error.value.effect) == ("APPROVAL_EXPIRED", "NO_EFFECT")
    assert not backend.starts


@pytest.mark.skipif(not linux_sandbox.backend_available(), reason="需要 Linux Bubblewrap")
async def test_real_withdraw_reaps_background_child(workspace):
    runs, request, root, _ = workspace
    effects = WorkspaceEffects(runs, timeout=5)
    request = replace(request, command="touch ready; (sleep 1; touch later) & wait")
    view = await effects.shell.plan(request)
    task = asyncio.create_task(execute(effects.shell, request, view))
    try:
        async with asyncio.timeout(4):
            while not (root / "ready").exists():
                if task.done():
                    try:
                        await task
                    except ProviderFault as exc:
                        if (
                            not os.environ.get("GHRAH_REQUIRE_BUBBLEWRAP")
                            and exc.code == "SANDBOX_START_FAILED"
                            and any(
                                reason in str(exc) for reason in ("NETLINK_ROUTE", "new namespace")
                            )
                        ):
                            pytest.skip(str(exc))
                        raise
                    pytest.fail("未观察到工作进程就绪")
                await asyncio.sleep(0.01)
            await effects.withdraw(
                {
                    "project_id": request.project_id,
                    "agent_id": request.agent_id,
                    "instance_id": request.instance_id,
                }
            )
            assert task.cancelled()
        await asyncio.sleep(1.2)
        assert not (root / "later").exists()
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


@pytest.mark.parametrize(
    "field,value",
    [
        ("engine_version", "1.3.1"),
        ("artifact_sha256", "b" * 64),
        ("environment", (("LANG", "C.UTF-8"),)),
        ("ipc_policy", "different"),
    ],
)
async def test_new_engine_requires_reapproval(workspace, field, value):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    view = await shell.plan(request)
    backend.engine[field] = value
    with pytest.raises(ProviderFault) as error:
        await execute(shell, request, view)
    assert (error.value.code, error.value.effect) == (
        "WORKSPACE_PLAN_CHANGED",
        "NO_EFFECT",
    )
    assert not backend.starts


async def test_incomplete_engine_evidence_never_reaches_approval(workspace):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    backend.engine["artifact_sha256"] = ""
    view = await WorkspaceEffects(runs, sandbox=backend).shell.plan(request)
    assert view["reason"]["code"] == "SANDBOX_UNAVAILABLE" and not backend.starts


async def test_windows_strict_mode_does_not_select_a_fallback(workspace, monkeypatch):
    runs, request, *_ = workspace
    monkeypatch.setattr(sys, "platform", "win32")
    shell = WorkspaceEffects(runs).shell
    view = await shell.plan(request)
    assert view["reason"]["code"] == "SANDBOX_UNAVAILABLE"
    assert "Windows MXC" in view["reason"]["message"]
    with pytest.raises(ProviderFault) as error:
        await execute(shell, request, {"plan_id": "old"})
    assert (error.value.code, error.value.effect) == (
        "SANDBOX_UNAVAILABLE",
        "NO_EFFECT",
    )


async def test_shell_approval_exact_encoded_budget(workspace):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    identity = dict(zip(("project_id", "agent_id", "instance_id"), request.key, strict=True))
    host = ShellHost(
        SimpleNamespace(
            prepare=lambda _: (request.owner, identity),
            effects=WorkspaceEffects(runs, sandbox=backend),
        ),
        LEGACY_SHELL,
    )
    call = SimpleNamespace(ref=LEGACY_SHELL, approval=None, arguments={"command": '中文"\\'})
    prompt = await host.plan(call)
    call.arguments["command"] += "x" * (4096 - len(encode_tool_json(prompt).encode()))
    exact = await host.plan(call)
    assert len(encode_tool_json(exact).encode()) == 4096
    assert exact["command"] == call.arguments["command"]
    call.arguments["command"] += "x"
    with pytest.raises(CoreError, match="4096"):
        await host.plan(call)
    assert not backend.starts


@pytest.mark.parametrize("stage", ["prepare", "ready", "running"])
async def test_personal_shell_revoke_only_its_own_branch(workspace, stage):
    runs, request, *_ = workspace
    backend = RecordingSandbox()
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    scope = runs.scope(request.owner, *request.key, None)

    def personal(branch):
        return replace(
            request,
            branch_id=branch,
            personal_scope=lambda: replace(scope, personal_grant=(branch, "delivery")),
        )

    left, right = personal("left"), personal("right")
    first, other = await shell.plan(left), await shell.plan(right)
    assert first["plan_id"] != other["plan_id"]
    with pytest.raises(ProviderFault) as mismatch:
        await execute(shell, right, first)
    assert mismatch.value.code == "WORKSPACE_PLAN_CHANGED"
    assert not backend.starts
    backend.pause = stage
    async with asyncio.timeout(3):
        one = asyncio.create_task(execute(shell, left, first))
        await backend.waiting.wait()
        backend.waiting.clear()
        two = asyncio.create_task(execute(shell, right, other))
        await backend.waiting.wait()
        await shell.stop_branch(request.project_id, request.agent_id, "left")
        assert one.cancelled() and not two.done()
        backend.resume.set()
        assert (await two).reported_effect == "EFFECT_OCCURRED"
    assert len(backend.starts) == 1 + int(stage == "running")


@pytest.mark.skipif(not linux_sandbox.backend_available(), reason="需要 Linux Bubblewrap")
async def test_workspace_shell_direct_and_one_shot_mounts(workspace, tmp_path):
    """新旧计划不能互用，区外目录的授权不能靠直接派发取得。"""
    runs, original, root, _ = workspace
    shell = WorkspaceEffects(runs).shell
    extra = tmp_path / "extra"
    extra.mkdir()
    request = replace(original, workspace_mode=True, command="pwd")
    direct = await shell.plan(request)
    assert not direct["requires_approval"]
    assert (
        direct["plan_id"] != (await shell.plan(replace(request, workspace_mode=False)))["plan_id"]
    )
    assert direct == await shell.plan(replace(request, extra_read_dir=str(root)))
    assert direct == await shell.plan(replace(request, extra_write_dir=str(root)))
    with pytest.raises(ProviderFault, match="凭据"):
        await execute(shell, request, direct)

    expanded = replace(request, working_dir=str(extra))
    plan = await shell.plan(expanded)
    assert plan["requires_approval"] and str(extra) in plan["read_roots"]
    assert plan["write_roots"] == [str(root)]
    with pytest.raises(ProviderFault, match="凭据"):
        await shell.execute(
            expanded, call_id="test", plan_id=plan["plan_id"], direct=True, expires_at=None
        )
    with pytest.raises(ProviderFault, match="执行范围"):
        await execute(shell, replace(expanded, extra_write_dir=str(extra)), plan)
    extra.rename(tmp_path / "moved")
    extra.mkdir()
    with pytest.raises(ProviderFault, match="执行范围"):
        await execute(shell, expanded, plan)
    for invalid in (str(tmp_path), str(tmp_path / "db"), str(root / ".."), "/proc", "/"):
        view = await shell.plan(replace(request, extra_read_dir=invalid))
        assert view["decision"] == "deny"
    runs.configure(
        project_id=request.project_id,
        agent_id=request.agent_id,
        expected_revision=2,
        override=None,
        read_roots=[str(root)],
        write_roots=[],
    )
    with pytest.raises(ProviderFault, match="执行范围"):
        await shell.execute(
            request, call_id="test", plan_id=direct["plan_id"], direct=True, expires_at=None
        )
    assert (await shell.plan(replace(request, extra_write_dir=str(root))))["decision"] == "deny"
    subdir = root / "selected"
    subdir.mkdir()
    runs.configure(
        project_id=request.project_id,
        agent_id=request.agent_id,
        expected_revision=3,
        override=None,
        read_roots=[str(subdir)],
        write_roots=[],
    )
    assert (await shell.plan(request))["decision"] == "deny"
    only = await shell.plan(replace(request, working_dir="selected"))
    assert only["read_roots"] == [str(subdir)] and not only["requires_approval"]


async def test_workspace_shell_fails_closed_without_backend(workspace, monkeypatch):
    runs, original, *_ = workspace
    shell = WorkspaceEffects(runs).shell
    request = replace(original, workspace_mode=True)
    monkeypatch.setattr(linux_sandbox, "backend_available", lambda: False)
    assert (await shell.plan(request))["reason"]["code"] == "SANDBOX_UNAVAILABLE"
    with pytest.raises(ProviderFault) as error:
        await shell.execute(request, call_id="test", plan_id="stale", direct=True, expires_at=None)
    assert (error.value.code, error.value.effect) == ("SANDBOX_UNAVAILABLE", "NO_EFFECT")
