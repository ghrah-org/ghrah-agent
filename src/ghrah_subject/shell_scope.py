# SPDX-License-Identifier: Apache-2.0

"""按目录申请单次 Shell 挂载，不根据命令文本推断权限。"""

import sqlite3
from dataclasses import dataclass, replace
from pathlib import Path

from .storage import SubjectError
from .workspace_policy import Scope, fixed_exclusions
from .workspaces import Workspaces


@dataclass(frozen=True, slots=True)
class CommandPaths:
    """模型声明的工作目录和单次附加目录，均需按当前授权核对。"""

    working_dir: str | None = None
    extra_read_dir: str | None = None
    extra_write_dir: str | None = None


def _directory(value: str) -> Path:
    if not isinstance(value, str) or not value or len(value) > 4096 or "\0" in value:
        raise SubjectError("INVALID_ARGUMENT", "命令目录无效")
    path = Path(value)
    if ".." in path.parts or path.anchor == "//":
        raise SubjectError("ACCESS_DENIED", "请使用不含上级跳转的目录路径")
    return path


def _inside(path: Path, roots: tuple[Path, ...]) -> bool:
    return any(path.is_relative_to(root) for root in roots)


def _overlaps(path: Path, root: Path) -> bool:
    return path.is_relative_to(root) or root.is_relative_to(path)


def _check_extension(db: sqlite3.Connection, directory: Path, excluded: tuple[Path, ...]) -> None:
    # 已挂载的其他分支、只读目录、显式根以外的挂载部分均不能借临时申请改权。
    if any(_overlaps(directory, path) for path in excluded):
        raise SubjectError("ACCESS_DENIED", "不能申请受保护的目录或其上级目录")
    for row in db.execute("SELECT path FROM mounts"):
        if _overlaps(directory, Path(row[0])):
            raise SubjectError("ACCESS_DENIED", "不能临时扩大已有工作区的授权，请调整工作区设置")
    if db.execute("PRAGMA user_version").fetchone()[0] >= 4:
        for row in db.execute("SELECT path FROM detached_roots"):
            if _overlaps(directory, Path(row[0])):
                raise SubjectError("ACCESS_DENIED", "不能临时访问已解除挂载的目录")


def command_scope(
    spaces: Workspaces,
    project_id: str,
    base: Scope,
    paths: CommandPaths,
) -> Scope:
    """仅为当前调用增加一个明确目录，执行和启动确认时均从原授权重算。"""
    working_dir, extra_read_dir, extra_write_dir = (
        paths.working_dir,
        paths.extra_read_dir,
        paths.extra_write_dir,
    )
    if not base.read:
        raise SubjectError("ACCESS_DENIED", "未授权命令读取工作区")
    if extra_read_dir is not None and extra_write_dir is not None:
        raise SubjectError("INVALID_ARGUMENT", "每次命令只能申请一个额外目录")
    cwd = base.cwd if working_dir is None else base.cwd / _directory(working_dir)
    write = extra_write_dir is not None
    raw = extra_write_dir if write else extra_read_dir
    directory = _directory(raw) if raw is not None else None
    if directory is not None and not directory.is_absolute():
        raise SubjectError("INVALID_ARGUMENT", "额外目录须为绝对路径")
    if not _inside(cwd, base.read):
        if directory is None and working_dir and Path(working_dir).is_absolute():
            directory = cwd
        if directory is None or not cwd.is_relative_to(directory):
            raise SubjectError("ACCESS_DENIED", "命令工作目录超出本次范围")

    excluded = base.excluded if base.personal_grant else fixed_exclusions(base.excluded)
    scope = replace(base, cwd=cwd, excluded=excluded)
    if directory is not None and not _inside(directory, base.write if write else base.read):
        if any(_overlaps(directory, root) for root in base.read):
            raise SubjectError("ACCESS_DENIED", "不能扩大或覆盖当前工作区的读写授权")
        with spaces.open(project_id) as db:
            _check_extension(db, directory, excluded)
        if spaces.location(str(directory)) != directory:
            raise SubjectError("ACCESS_DENIED", "额外目录不能经过链接")
        scope = replace(
            scope,
            read=(*base.read, directory),
            write=(*base.write, directory) if write else base.write,
            shell_extension=("读写" if write else "只读", directory),
        )
    if spaces.location(str(cwd)) != cwd:
        raise SubjectError("ACCESS_DENIED", "命令工作目录不能经过链接")
    return scope
