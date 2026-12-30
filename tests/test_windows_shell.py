# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""不用交互桌面，核对真实宿主授权与 Windows 辅助进程协议。"""

import asyncio
import importlib.util
import json
import os
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
import test_process_sandbox as sandbox_tests
from ghrah_kernel.provider import ProviderFault

from ghrah_subject.sandbox import UnavailableSandbox, default_sandbox
from ghrah_subject.sandbox import mxc_windows as mxc
from ghrah_subject.workspace_effects import WorkspaceEffects

workspace = sandbox_tests.workspace


def test_explicit_instance_selection(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    assert isinstance(default_sandbox(tmp_path), UnavailableSandbox)
    folder = tmp_path / "windows-shell"
    folder.mkdir()
    config = folder / "compat.json"
    pins = {"mode": mxc.BACKEND, "helper_sha256": "a" * 64, "pwsh_sha256": "b" * 64}
    for bad in [
        None,
        {},
        pins | {"mode": "auto"},
        pins | {"program": "custom"},
        pins | {"pwsh_sha256": "bad"},
    ]:
        config.write_text(json.dumps(bad))
        assert isinstance(default_sandbox(tmp_path), UnavailableSandbox)
    config.write_text(json.dumps(pins))
    backend = default_sandbox(tmp_path)
    assert backend.shell_program == mxc.PROGRAM
    assert backend.helper == folder / "workspace.exe"
    assert isinstance(default_sandbox(tmp_path / "other"), UnavailableSandbox)


async def test_instance_pin_lifecycle(tmp_path, monkeypatch):
    """用临时文件模拟安装、修改、停用，任何阶段都不启动执行器。"""
    tool = Path(__file__).parents[1] / "tools/windows_shell.py"
    module = importlib.util.spec_from_file_location("windows_shell", tool)
    installer = importlib.util.module_from_spec(module)
    module.loader.exec_module(installer)
    installer.PWSH = tmp_path / "pwsh.exe"
    installer.PWSH.write_bytes(b"pwsh")
    helper = tmp_path / "candidate.exe"
    helper.write_bytes(b"helper")
    (tmp_path / "project.sqlite3").touch()
    monkeypatch.setattr(mxc, "os", SimpleNamespace(name="nt"))
    monkeypatch.setattr(mxc, "PROGRAM", (str(installer.PWSH),))
    with pytest.raises(ValueError, match="SHA-256"):
        installer.configure(tmp_path, helper, "0" * 64)
    assert isinstance(mxc.configured_backend(tmp_path), UnavailableSandbox)
    installer.configure(tmp_path, helper, mxc.digest(helper))
    selected = mxc.configured_backend(tmp_path)
    assert (await selected.probe()).available
    selected.helper.write_bytes(b"replaced")
    assert not (await selected.probe()).available
    installer.configure(tmp_path, helper, mxc.digest(helper))
    installer.PWSH.write_bytes(b"updated")
    assert not (await selected.probe()).available
    installer.configure(tmp_path, helper, mxc.digest(helper))
    assert not (await selected.probe()).available
    current = mxc.configured_backend(tmp_path)
    assert (await current.probe()).available
    installer.configure(tmp_path, None, None)
    assert not (await current.probe()).available
    assert isinstance(mxc.configured_backend(tmp_path), UnavailableSandbox)


def test_windows_scope_rejects_unsafe_grants(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    backend = mxc.WindowsMxcSandbox(tmp_path / "private", "a" * 64, "b" * 64)
    monkeypatch.setattr(backend, "_verify", lambda: None)
    spec = mxc.ProcessSpec((*mxc.PROGRAM, "pwd"), root, (root,), (), (), 10, 100)
    for invalid in (
        replace(spec, argv=("cmd.exe", "pwd")),
        replace(spec, network="enabled"),
        replace(spec, cwd=tmp_path),
        replace(spec, write=(tmp_path,)),
        replace(spec, excluded=(root / "private",)),
        replace(spec, excluded=(tmp_path,)),
        replace(spec, read=(tmp_path,)),
    ):
        with pytest.raises(mxc.SandboxUnavailable):
            backend.prepare_now(invalid)


class Helper:
    def __init__(self, fault):
        self.stdin = self.stdout = self
        self.closed = self.started = False
        self.fault = fault
        self.args = None

    def write(self, data):
        if self.args is None:
            self.args = json.loads(data)
        else:
            assert data == b"G" and not self.started
            self.started = True

    async def readline(self):
        args = self.args
        if not self.started:
            ready = dict(args, version=5, ready="pwsh-compat")
            if self.fault == "changed":
                ready["write"] = []
            return json.dumps(ready).encode()
        return json.dumps(
            {
                "id": args["id"] if self.fault != "wrong-id" else "wrong",
                "cleanup": "reaped",
                "exit_code": 0,
                "timed_out": False,
                "stdout": "报告",
                "stderr": "",
                "stdout_truncated": True,
                "stderr_truncated": False,
            }
        ).encode()

    async def drain(self):
        pass

    async def read(self, n):
        return b""

    async def wait(self):
        return 0

    def close(self):
        self.closed = True


@pytest.mark.parametrize("fault", [None, "changed", "wrong-id"])
async def test_powershell_workspace_handshake(workspace, tmp_path, monkeypatch, fault):
    runs, original, root, _ = workspace
    sub = root / "子目录"
    sub.mkdir()
    extra = tmp_path / "外部"
    extra.mkdir()
    backend = mxc.WindowsMxcSandbox(tmp_path / "private", "a" * 64, "b" * 64)
    monkeypatch.setattr(backend, "_verify", lambda: None)
    monkeypatch.setattr(mxc, "_identity", lambda p: (p.stat().st_dev, p.stat().st_ino))
    monkeypatch.setattr(mxc, "_denied", lambda paths: (str(paths[-1]),))
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", 0, raising=False)
    processes = []

    async def spawn(program, **kwargs):
        assert program == backend.helper and kwargs["cwd"] == backend.helper.parent
        processes.append(Helper(fault))
        return processes[-1]

    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    shell = WorkspaceEffects(runs, sandbox=backend).shell
    request = replace(
        original, workspace_mode=True, command='Write-Output "报告"', working_dir=str(sub)
    )
    direct = await shell.plan(request)
    assert not direct["requires_approval"]
    expanded = replace(request, extra_read_dir=str(extra))
    plan = await shell.plan(expanded)
    assert plan["requires_approval"] and plan["plan_id"] != direct["plan_id"]
    with pytest.raises(ProviderFault, match="凭据"):
        await shell.execute(
            expanded, call_id="test", plan_id=plan["plan_id"], direct=True, expires_at=None
        )
    assert not processes
    if fault:
        with pytest.raises(ProviderFault) as exc:
            await sandbox_tests.execute(shell, expanded, plan)
        assert exc.value.code == (
            "SANDBOX_UNAVAILABLE" if fault == "changed" else "TOOL_EFFECT_UNKNOWN"
        )
        assert processes[-1].started == (fault == "wrong-id")
    else:
        result = await sandbox_tests.execute(shell, expanded, plan)
        assert result.value["stdout"].startswith("报告\n[truncated")
        assert processes[-1].args["read"] == [str(extra)]
        await shell.execute(
            request, call_id="direct", plan_id=direct["plan_id"], direct=True, expires_at=None
        )
        assert not processes[-1].args["read"] and processes[-1].started
        assert processes[-1].args["id"] == direct["plan_id"]
        backend.helper_sha256 = "c" * 64
        with pytest.raises(ProviderFault, match="执行范围"):
            await sandbox_tests.execute(shell, expanded, plan)
        assert len(processes) == 2
    for proc in processes:
        assert proc.closed
        assert proc.args["cwd"] == str(sub)
        assert proc.args["write"] == [str(root)] and proc.args["deny"] == [
            str(backend.helper.parent)
        ]
        assert proc.args["command_line"] == subprocess.list2cmdline((*mxc.PROGRAM, request.command))


@pytest.mark.skipif(
    os.name != "nt" or not os.getenv("GHRAH_TEST_MXC_DIR"), reason="需要 Windows 兼容模式验收目录"
)
async def test_native_powershell(workspace, tmp_path):
    runs, original, root, _ = workspace
    shell = WorkspaceEffects(
        runs, sandbox=default_sandbox(Path(os.environ["GHRAH_TEST_MXC_DIR"]))
    ).shell
    assert (await shell.probe()).available
    request = replace(
        original, workspace_mode=True, command="Set-Content report.txt '报告' -NoNewline"
    )
    plan = await shell.plan(request)
    assert plan["backend"] == mxc.BACKEND and not plan["requires_approval"]
    result = await shell.execute(
        request, call_id="direct", plan_id=plan["plan_id"], direct=True, expires_at=None
    )
    assert (
        result.value["exit_code"] == 0
        and (root / "report.txt").read_text(encoding="utf-8") == "报告"
    )
    extra = tmp_path / "临时目录"
    extra.mkdir()
    read = replace(
        request, working_dir=str(extra), command="Set-Content denied.txt x -ErrorAction Stop"
    )
    approval = await shell.plan(read)
    assert approval["requires_approval"]
    result = await sandbox_tests.execute(shell, read, approval)
    assert result.value["exit_code"] and not (extra / "denied.txt").exists()
