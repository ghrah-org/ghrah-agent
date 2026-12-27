# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Windows 原生目录、ACL、重解析点及原子写入。"""

import os
import subprocess
from dataclasses import replace
from time import time

import pytest
from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from ghrah_subject import fs_paths
from ghrah_subject.fs_tools import WorkspaceFileScope, read
from ghrah_subject.workspace_file_write import file_write

pytestmark = pytest.mark.skipif(os.name != "nt", reason="需要原生 Windows 文件系统")


@pytest.fixture
def scope(tmp_path):
    root = tmp_path / "工作区"
    root.mkdir()
    return WorkspaceFileScope(root, (root,), (root,), direct_create=True)


@pytest.mark.parametrize(
    "name",
    [
        "NUL.txt",
        "con",
        "a.",
        "a ",
        "a:stream",
        "a::$DATA",
        "sub/aux.txt",
        "C:local",
        r"\relative",
        r"\\?\C:\work",
        r"\\.\NUL",
        r"\\server\share\data",
    ],
)
def test_reject_nonlocal_and_ambiguous_paths(scope, name):
    with pytest.raises(CoreError) as denied:
        read(scope, "read_file", {"file_path": name})
    assert denied.value.code == "ACCESS_DENIED"
    with pytest.raises(ProviderFault) as denied:
        file_write(scope, {"file_path": name, "content": "拒绝"})
    assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    assert not list(scope.cwd.iterdir())


def test_junction_and_case_aliases_are_not_visible(scope, tmp_path):
    outside = tmp_path / "外部"
    outside.mkdir()
    (outside / "secret").write_text("private")
    link = scope.cwd / "入口"
    subprocess.run(["cmd", "/d", "/c", "mklink", "/J", link, outside], check=True)
    hidden = scope.cwd / "Private"
    hidden.mkdir()
    (hidden / "data").write_text("private")
    scope = replace(scope, excluded=(scope.cwd / "PRIVATE",))
    assert read(scope, "list_directory", {"dir_path": ".", "recursive": True})["entries"] == []
    assert (
        read(scope, "search_files", {"path": ".", "pattern": "private"}, paged=True)["total"] == 0
    )
    for name in ("入口/secret", "private/data"):
        with pytest.raises(CoreError) as denied:
            read(scope, "read_file", {"file_path": name}, paged=True)
        assert denied.value.code == "ACCESS_DENIED"
        with pytest.raises(ProviderFault) as denied:
            file_write(scope, {"file_path": name, "content": "拒绝"})
        assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    assert (outside / "secret").read_text() == "private"


def test_ancestor_stays_pinned_until_read_finishes(scope):
    nested = scope.cwd / "a/b"
    nested.mkdir(parents=True)
    (nested / "note").write_text("ok")
    moved = scope.cwd / "moved"
    with fs_paths.directory(scope.cwd, ("a", "b")) as fd:
        with pytest.raises(PermissionError):
            nested.parent.rename(moved)
        assert fs_paths.read(fd, "note") == b"ok"
    nested.parent.rename(moved)


def test_denied_windows_acl_filters_listing_and_blocks_overwrite(scope):
    target = scope.cwd / "file"
    target.write_text("private")
    # 仅对本次测试创建的单个文件拒绝读取、写入数据，保留清理权限。
    subprocess.run(["icacls", target, "/deny", "*S-1-1-0:(RD,WD)"], check=True)
    try:
        assert read(scope, "list_directory", {"dir_path": "."})["entries"] == []
        with pytest.raises(CoreError) as denied:
            read(scope, "read_file", {"file_path": "file"})
        assert denied.value.code == "ACCESS_DENIED"
        with pytest.raises(ProviderFault) as denied:
            file_write(scope, {"file_path": "file", "content": "denied"})
        assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    finally:
        subprocess.run(["icacls", target, "/remove:d", "*S-1-1-0"], check=True)
    assert target.read_text() == "private"


def test_direct_create_cannot_replace_late_arrival(scope, monkeypatch):
    from ghrah_subject import fs_windows

    args = {"file_path": "report", "content": "mine"}
    plan = file_write(scope, args, ruling=True).value
    publish = fs_windows._publish
    target = scope.cwd / "report"

    def arrive(*params):
        target.write_text("other")
        publish(*params)

    monkeypatch.setattr(fs_windows, "_publish", arrive)
    with pytest.raises(ProviderFault) as changed:
        file_write(scope, args, approval=DirectPlan(plan["plan_id"]))
    assert (changed.value.code, changed.value.effect) == ("WORKSPACE_PLAN_CHANGED", "NO_EFFECT")
    assert target.read_text() == "other"
    assert list(scope.cwd.iterdir()) == [target]


def test_failed_publish_rolls_back_new_directories(scope, monkeypatch):
    from ghrah_subject import fs_windows

    args = {"file_path": "一/二/报告.txt", "content": "未完成"}
    plan = file_write(scope, args, ruling=True).value
    assert plan["decision"] == "DENY" and plan["requestable"]
    assert not list(scope.cwd.iterdir())

    def fail(*params):
        raise CoreError("APPROVAL_EXPIRED", "模拟最后复核时过期")

    monkeypatch.setattr(fs_windows, "_publish", fail)
    with pytest.raises(ProviderFault) as failed:
        file_write(scope, args, approval=(plan["plan"]["plan_id"], int(time()) + 60))
    assert (failed.value.code, failed.value.effect) == ("APPROVAL_EXPIRED", "NO_EFFECT")
    assert not list(scope.cwd.iterdir())


def test_windows_directory_acl_denies_creation_during_preview(scope):
    root = scope.cwd
    subprocess.run(["icacls", root, "/deny", "*S-1-1-0:(WD,AD)"], check=True)
    try:
        for name in ("new", "parent/new"):
            with pytest.raises(ProviderFault) as denied:
                file_write(scope, {"file_path": name, "content": "blocked"}, ruling=True)
            assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
        assert not list(root.iterdir())
    finally:
        subprocess.run(["icacls", root, "/remove:d", "*S-1-1-0"], check=True)


def test_multiple_native_directory_buffers_are_all_read(scope):
    names = [f"{i:04}-" + "x" * 92 for i in range(285)]
    for name in names:
        (scope.cwd / name).touch()
    page = read(scope, "list_directory", {"dir_path": ".", "offset": 270})
    assert page["total_entries"] == len(names)
    assert [entry["name"] for entry in page["entries"]] == names[270:]


def test_windows_short_alias_cannot_reach_excluded_file(scope):
    import ctypes as ct

    protected = scope.cwd / "private long filename.txt"
    protected.write_text("hidden")
    scope = replace(scope, excluded=(protected,))
    buf = ct.create_unicode_buffer(32768)
    size = ct.windll.kernel32.GetShortPathNameW(str(protected), buf, len(buf))
    assert 0 < size < len(buf)
    short = os.path.basename(buf.value)
    if short == protected.name:
        pytest.skip("测试卷未分配 8.3 短文件名")
    with pytest.raises(CoreError) as denied:
        read(scope, "read_file", {"file_path": short})
    assert denied.value.code == "ACCESS_DENIED"
    with pytest.raises(ProviderFault) as denied:
        file_write(scope, {"file_path": short, "content": "blocked"})
    assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
