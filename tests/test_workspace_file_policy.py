"""按目标校验本机文件读写，目录过滤与单文件访问使用同一策略。"""

import os
from dataclasses import replace
from pathlib import Path
from time import time
from types import SimpleNamespace

import pytest
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from ghrah_subject import fs_search_page, fs_tools
from ghrah_subject.fs_tools import WorkspaceFileScope, read
from ghrah_subject.workspace_file_write import file_write


@pytest.fixture
def scope(tmp_path):
    current = tmp_path / "work"
    current.mkdir()
    hidden = tmp_path / "other" / "private"
    hidden.mkdir(parents=True)
    (hidden / "secret").write_text("match private")
    (hidden.parent / "public").write_text("match public")
    (current / "a").write_text("match a")
    (current / "config").write_text("match hidden")
    return WorkspaceFileScope(
        current,
        (Path(current.anchor),),
        (Path(current.anchor),),
        excluded=(hidden, current / "config"),
        blocked_writes=(hidden.parent,),
    )


def test_filtered_traversal_and_resume(scope, tmp_path):
    listing = {"dir_path": str(tmp_path), "recursive": True, "limit": 2}
    first = read(scope, "list_directory", listing)
    second = read(scope, "list_directory", dict(listing, offset=first["next_offset"]))
    assert first["total_entries"] == second["total_entries"] == 4
    assert second["next_offset"] is None
    assert [entry["path"] for entry in first["entries"] + second["entries"]] == [
        "other",
        "other/public",
        "work",
        "work/a",
    ]
    args = {"path": str(tmp_path), "pattern": "match"}
    legacy = read(scope, "search_files", args)
    assert legacy["total"] == 2
    assert [hit["text"] for hit in legacy["matches"]] == ["match public", "match a"]
    args["max_results"] = 1
    hits = []
    for _ in range(4):
        page = read(scope, "search_files", args, paged=True)
        hits.extend(page["matches"])
        if not page["next_cursor"]:
            break
        args["cursor"] = page["next_cursor"]
    assert page["total"] == 2
    assert hits == legacy["matches"]


def test_excluded_entries_do_not_consume_enumeration_limit(scope, monkeypatch):
    monkeypatch.setattr(fs_tools, "MAX_ENTRIES", 1)
    monkeypatch.setattr(fs_search_page, "MAX_ENTRIES", 2)
    more = scope.cwd / "private"
    more.mkdir()
    scope = replace(scope, excluded=(*scope.excluded, more))
    assert read(scope, "list_directory", {"dir_path": "."})["total_entries"] == 1
    args = {"path": ".", "pattern": "match"}
    assert read(scope, "search_files", args)["total"] == 1
    assert read(scope, "search_files", args, paged=True)["total"] == 1


@pytest.mark.parametrize("paged", [False, True])
def test_excluded_direct_targets_and_aliases(scope, tmp_path, paged):
    protected = tmp_path / "other" / "private"
    (scope.cwd / "alias").symlink_to(protected, target_is_directory=True)
    (scope.cwd / "alternate").hardlink_to(protected / "secret")
    listing = read(scope, "list_directory", {"dir_path": "."})
    assert [item["path"] for item in listing["entries"]] == ["a"]
    search = read(scope, "search_files", {"path": ".", "pattern": "match"}, paged=paged)
    assert search["total"] == 1
    for target in (
        "config",
        "alias/secret",
        "alternate",
        str(protected / "secret"),
        "/" + str(protected / "secret"),
        "../other/private/secret",
    ):
        for op, args in (
            ("read_file", {"file_path": target}),
            ("search_files", {"path": target, "pattern": "match"}),
        ):
            with pytest.raises(CoreError) as exc:
                read(scope, op, args, paged=paged)
            assert exc.value.code == "ACCESS_DENIED"
        with pytest.raises(ProviderFault) as exc:
            file_write(scope, {"file_path": target, "content": "unsafe"})
        assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    with pytest.raises(CoreError) as exc:
        read(scope, "list_directory", {"dir_path": str(protected)})
    assert exc.value.code == "ACCESS_DENIED"


def test_tightening_scope_invalidates_search_cursor(scope, tmp_path):
    query = {"path": str(tmp_path), "pattern": "match", "max_results": 1}
    first = read(scope, "search_files", query, paged=True)
    assert first["next_cursor"]
    reduced = replace(scope, excluded=(*scope.excluded, scope.cwd / "a"))
    with pytest.raises(CoreError) as exc:
        read(
            reduced,
            "search_files",
            dict(query, cursor=first["next_cursor"]),
            paged=True,
        )
    assert exc.value.code == "WORKSPACE_CURSOR_STALE"


@pytest.mark.skipif(os.name == "nt", reason="仅适用于 POSIX 权限接口")
def test_os_permission_loss_does_not_reuse_a_changed_listing(scope, tmp_path, monkeypatch):
    query = {"path": str(tmp_path), "pattern": "match", "max_results": 1}
    for _ in range(2):
        page = read(scope, "search_files", query, paged=True)
        query["cursor"] = page["next_cursor"]
    access = os.access
    monkeypatch.setattr(
        os,
        "access",
        lambda path, *args, **kwargs: path != "other" and access(path, *args, **kwargs),
    )
    listing = read(scope, "list_directory", {"dir_path": str(tmp_path)})
    assert [item["name"] for item in listing["entries"]] == ["work"]
    with pytest.raises(CoreError) as exc:
        read(scope, "search_files", query, paged=True)
    assert exc.value.code == "WORKSPACE_CURSOR_STALE"


@pytest.mark.skipif(os.name == "nt", reason="仅适用于 POSIX 权限接口")
def test_denied_effective_account_cannot_overwrite(scope, monkeypatch):
    access = os.access
    monkeypatch.setattr(
        os, "access", lambda path, *args, **kwargs: path != "a" and access(path, *args, **kwargs)
    )
    with pytest.raises(ProviderFault) as exc:
        file_write(scope, {"file_path": "a", "content": "changed"}, ruling=True)
    assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")


@pytest.mark.parametrize("path", [None, 1, True, [1], "", "\0", "\udcff"])
def test_invalid_paths_are_not_internal_errors(scope, path):
    with pytest.raises(CoreError) as exc:
        read(scope, "read_file", {"file_path": path})
    assert exc.value.code == "INVALID_ARGUMENT"


def test_write_blocks_target_even_with_writable_ancestor(scope, tmp_path):
    other = tmp_path / "other" / "public"
    assert read(scope, "read_file", {"file_path": str(other)})["content"] == "match public"
    for path in ("config", str(other), str(other.parent / "new" / "child")):
        with pytest.raises(ProviderFault) as exc:
            file_write(scope, {"file_path": path, "content": "unsafe"}, ruling=True)
        assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    assert not (other.parent / "new").exists()
    with pytest.raises(CoreError) as exc:
        scope.select({"src": "a", "dst": str(other)}, ("src", "dst"), write=True)
    assert exc.value.code == "ACCESS_DENIED"


def test_readonly_file_cannot_be_replaced_by_approved_write(scope):
    path = scope.cwd / "a"
    args = {"file_path": "a", "content": "replacement"}
    plan = file_write(scope, args).value
    path.chmod(0o444)
    for options in (
        {"ruling": True},
        {"approval": (plan["plan_id"], int(time()) + 60)},
    ):
        with pytest.raises(ProviderFault) as exc:
            file_write(scope, args, **options)
        assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    assert path.read_text() == "match a"


@pytest.mark.skipif(os.name == "nt", reason="仅适用于 POSIX 权限接口")
def test_parent_and_filesystem_limit_check_before_approval(scope, monkeypatch):
    args = {"file_path": "sub/target", "content": "blocked"}
    scope.cwd.chmod(0o555)
    try:
        with pytest.raises(ProviderFault) as exc:
            file_write(scope, args)
        assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    finally:
        scope.cwd.chmod(0o755)
    monkeypatch.setattr(os, "fstatvfs", lambda fd: SimpleNamespace(f_flag=os.ST_RDONLY))
    with pytest.raises(ProviderFault) as exc:
        file_write(scope, args)
    assert (exc.value.code, exc.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
    assert not (scope.cwd / "sub").exists()
