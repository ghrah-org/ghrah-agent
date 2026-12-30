"""按 Agent 选定的挂载和实际目标裁定文件操作，不改变 Shell 的显式挂载。"""

import json
import os
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from .storage import SubjectError
from .validation import resource_id


@dataclass(frozen=True, slots=True)
class Scope:
    """一次调用的有效范围。文件写入使用目标挂载的规则。"""

    cwd: Path
    read: tuple[Path, ...]
    write: tuple[Path, ...]
    excluded: tuple[Path, ...]
    workspace_id: str
    read_only: bool
    direct_create: bool
    blocked_writes: tuple[Path, ...] = ()
    policy_revision: int | None = None
    personal_grant: tuple[str, ...] = ()
    shell_extension: tuple[str, Path] | None = None


_MODES = ("workspace_read", "read_only", "workspace_write", "full_access")


def _entries(value: dict) -> dict[str, str]:
    if (
        not isinstance(value, dict)
        or value.keys() != {"mode", "workspaces"}
        or value["mode"] not in _MODES
        or not isinstance(value["workspaces"], list)
    ):
        raise SubjectError("INVALID_ARGUMENT", "文件权限档位或工作区列表无效")
    entries = {}
    for item in value["workspaces"]:
        if (
            not isinstance(item, dict)
            or item.keys() != {"workspace_id", "access"}
            or item["access"] not in ("inherit", "read", "deny")
        ):
            raise SubjectError("INVALID_ARGUMENT", "工作区访问方式无效")
        key = resource_id(item["workspace_id"])
        if key in entries:
            raise SubjectError("INVALID_ARGUMENT", "工作区不能重复选择")
        entries[key] = item["access"]
    return entries


def stored_policy(value: str) -> dict:
    """回读时同样校验权限，防止损坏或未知的策略被解释为区外可读。"""
    try:
        policy = json.loads(value)
        _entries(policy)
        return policy
    except (ValueError, TypeError, SubjectError) as exc:
        raise SubjectError("STORAGE_UNAVAILABLE", "已保存的文件权限无效") from exc


def normalize_policy(
    value: dict,
    available: dict[str, Path],
    previous: dict | None,
    default: str | None,
    override: dict | None,
) -> tuple[dict, dict | None]:
    """只接受项目挂载身份。首次选用项目默认目录时固定其身份。"""
    entries = _entries(value)
    retained = (previous or {}).get("workspaces", [])
    for item in value["workspaces"]:
        if item["workspace_id"] not in available and item not in retained:
            raise SubjectError("WORKSPACE_UNAVAILABLE", "请选择本项目内的有效工作区")
    selected = {key for key, access in entries.items() if access != "deny" and key in available}
    if selected:
        if override is None and default in selected:
            override = {"workspace_id": default, "subpath": "."}
        if override is None or override["workspace_id"] not in selected:
            raise SubjectError("INVALID_ARGUMENT", "默认工作目录必须位于已选的可读工作区")
    elif override is not None:
        raise SubjectError("INVALID_ARGUMENT", "请移除无效的默认工作目录")
    return {
        "mode": value["mode"],
        "workspaces": [
            {"workspace_id": key, "access": access} for key, access in sorted(entries.items())
        ],
    }, override


def fixed_exclusions(protected: tuple[Path, ...]) -> tuple[Path, ...]:
    """排除应用私有数据、系统伪文件和本机账号凭据。"""
    home = Path.home()
    return tuple(
        dict.fromkeys(
            (
                *protected,
                *(
                    Path(f"{path}{suffix}")
                    for path in protected
                    if path.suffix in {".db", ".sqlite", ".sqlite3"} or path.is_file()
                    for suffix in ("-wal", "-shm", "-journal")
                ),
                Path("/proc"),
                Path("/sys"),
                Path("/dev"),
                Path("/run"),
                Path("/etc/shadow"),
                Path("/etc/gshadow"),
                *(
                    home / path
                    for path in (
                        ".ssh",
                        ".gnupg",
                        ".aws",
                        ".kube",
                        ".azure",
                        ".netrc",
                        ".git-credentials",
                        ".config/gh",
                        ".config/gcloud",
                        ".config/agentconf",
                        ".agentconf",
                        ".codex",
                    )
                ),
            )
        )
    )


def file_scope(
    db: sqlite3.Connection,
    *,
    policy: dict,
    policy_revision: int,
    cwd: Path,
    current: str,
    mounts: dict[str, Path],
    protected: tuple[Path, ...],
    write_target: str | None,
) -> Scope:
    """核对所有挂载的限制，避免区外权限覆盖不可用、禁止或只读目录。"""
    mode = policy["mode"]
    access = {item["workspace_id"]: item["access"] for item in policy["workspaces"]}
    if current not in mounts or access.get(current, "deny") == "deny":
        raise SubjectError("ACCESS_DENIED", "当前工作区未获文件授权，请选择工作区并重新绑定")
    rows = db.execute("SELECT * FROM mounts ORDER BY workspace_id").fetchall()
    paths = {Path(row["path"]) for row in rows}
    if len(paths) != len(rows) or any(not paths.isdisjoint(path.parents) for path in paths):
        raise SubjectError("ACCESS_DENIED", "Workspace 目录重叠，请先解除冲突挂载")

    selected = {mounts[key] for key, rule in access.items() if key in mounts and rule != "deny"}
    excluded = set(fixed_exclusions(protected))
    excluded.update(
        Path(row[0])
        for row in db.execute("SELECT path FROM detached_roots")
        if Path(row[0]) not in selected
    )
    blocked = set()
    outside = {Path("/")}
    if os.name == "nt" and mode != "workspace_read":
        from .fs_windows import local_drives

        outside = set(local_drives())
    reads = outside.copy() if mode != "workspace_read" else set()
    writes = outside if mode == "full_access" else set()
    target = cwd / write_target if isinstance(write_target, str) and write_target else None
    destination = current if target is None else "outside"
    direct = False
    for row in rows:
        key = row["workspace_id"]
        root = Path(row["path"])
        rule = access.get(key)
        if key not in mounts or rule == "deny":
            excluded.add(root)
            continue
        if row["read_only"] or rule == "read":
            blocked.add(root)
        if rule is not None:
            reads.add(root)
            if mode in ("workspace_write", "full_access") and root not in blocked:
                writes.add(root)
        if target is not None and target.is_relative_to(root):
            destination = key
            direct = root in writes and bool(row["direct_create"])
    if any(cwd.is_relative_to(path) for path in excluded):
        raise SubjectError("ACCESS_DENIED", "工作目录位于禁止访问的范围内")
    return Scope(
        cwd,
        tuple(sorted(reads)),
        tuple(sorted(writes)),
        tuple(sorted(excluded)),
        destination,
        not writes,
        direct,
        tuple(sorted(blocked)),
        policy_revision,
    )
