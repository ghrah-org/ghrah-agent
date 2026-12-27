"""文件能力的目录句柄、受限路径和原子写入。"""

import os
import stat
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from itertools import islice
from pathlib import Path
from time import monotonic
from typing import BinaryIO
from uuid import uuid4

from ghrah.legacy.errors import CoreError

if os.name == "nt":
    from . import fs_windows

MAX_FILE_BYTES = 1_048_576
DIRECTORY = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)


def parts(root: Path, path: str, *, file: bool = False) -> tuple[str, ...]:
    """将声明路径裁定为根内的相对路径。"""
    if not path or "\x00" in path:
        raise CoreError("INVALID_ARGUMENT", "文件路径无效")
    target = Path(path)
    if target.anchor == "//":
        raise CoreError("ACCESS_DENIED", "文件路径根目录无效")
    if target.is_absolute():
        if not target.is_relative_to(root):
            raise CoreError("ACCESS_DENIED", "路径超出文件授权范围")
        target = target.relative_to(root)
    if ".." in target.parts or (file and not target.parts):
        raise CoreError("ACCESS_DENIED", "路径超出文件授权范围")
    if os.name == "nt":
        for name in target.parts:
            fs_windows.validate_name(name)
    return target.parts


def child(parent: int, name: str) -> int:
    """相对父目录打开子目录，调用者负责关闭。"""
    if os.name == "nt":
        return fs_windows.child(parent, name)
    return os.open(name, DIRECTORY, dir_fd=parent)


class CleanupError(OSError):
    """本次新建的目录未能回收。"""


@contextmanager
def create_child(parent: int, name: str) -> Iterator[int]:
    """独占创建目录，后续写入未完成时按创建的逆序回收。"""
    if os.name == "nt":
        fd = fs_windows.child(parent, name, create=True)
    else:
        os.mkdir(name, dir_fd=parent)
        fd = None
    try:
        if fd is None:
            fd = child(parent, name)
        yield fd
    except BaseException:
        try:
            if os.name == "nt":
                fs_windows.remove(fd)
            else:
                os.rmdir(name, dir_fd=parent)
        except OSError as exc:
            raise CleanupError from exc
        raise
    finally:
        if fd is not None:
            os.close(fd)


def verify_parent(fd: int, root: Path, parents: tuple[str, ...]) -> None:
    """确认计划中的父目录仍对应当前持有的句柄。"""
    if os.name == "nt":
        fs_windows.verify_parent(fd, root.joinpath(*parents))
        return
    try:
        with directory(root, parents) as current:
            if not os.path.samestat(os.fstat(fd), os.fstat(current)):
                raise CoreError("WORKSPACE_PLAN_CHANGED", "目标目录已改变")
    except (FileNotFoundError, NotADirectoryError) as exc:
        raise CoreError("WORKSPACE_PLAN_CHANGED", "目标目录已改变") from exc


def info(fd: int, name: str) -> os.stat_result:
    """查询子项自身属性，不跟随链接。"""
    if os.name == "nt":
        return fs_windows.info(fd, name)
    return os.stat(name, dir_fd=fd, follow_symlinks=False)


@contextmanager
def directory(root: Path, path: tuple[str, ...], *, create: bool = False) -> Iterator[int]:
    """逐段持有目录句柄，拒绝符号链接。"""
    if os.name == "nt":
        with ExitStack() as stack:
            fd = stack.enter_context(fs_windows.drive(root))
            for i, segment in enumerate((*root.parts[1:], *path), 1):
                try:
                    fd = child(fd, segment)
                except FileNotFoundError:
                    if not create or i < len(root.parts):
                        raise
                    fd = fs_windows.child(fd, segment, create=True)
                stack.callback(os.close, fd)
            yield fd
        return
    fd = os.open(root.anchor, DIRECTORY)
    try:
        for segment in root.parts[1:]:
            new_fd = os.open(segment, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = new_fd
        for segment in path:
            if create:
                try:
                    os.mkdir(segment, dir_fd=fd)
                except FileExistsError:
                    pass
            new_fd = os.open(segment, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = new_fd
        yield fd
    finally:
        os.close(fd)


def visible_entries(
    fd: int, parent: Path, excluded: tuple[Path, ...], limit: int
) -> list[tuple[str, os.stat_result]]:
    """在排序和分页计数前去除排除项、链接、特殊文件和账号无权访问的条目。"""
    if os.name == "nt":
        return fs_windows.visible_entries(fd, parent, excluded, limit)
    hidden = {path.name for path in excluded if path.parent == parent}
    # 被过滤的条目不占可见名额，但目录本身可能包含大量不可访问的文件。
    deadline = monotonic() + 2

    def visible(item: os.DirEntry[str]) -> bool:
        if monotonic() >= deadline:
            raise TimeoutError
        if item.name in hidden:
            return False
        try:
            item.name.encode("utf-8")
            info = item.stat(follow_symlinks=False)
        except FileNotFoundError, PermissionError, UnicodeEncodeError:
            return False
        if stat.S_ISDIR(info.st_mode):
            mode = os.R_OK | os.X_OK
        elif stat.S_ISREG(info.st_mode) and (not excluded or info.st_nlink == 1):
            mode = os.R_OK
        else:
            return False
        return os.access(item.name, mode, dir_fd=fd, effective_ids=True, follow_symlinks=False)

    with os.scandir(fd) as items:
        return sorted(
            (item.name, item.stat(follow_symlinks=False))
            for item in islice(filter(visible, items), limit)
        )


def check_regular(info: os.stat_result, *, reject_aliases: bool) -> None:
    """排除规则按路径定义，多个硬链接的文件无法证明所有别名都在授权内。"""
    if not stat.S_ISREG(info.st_mode) or (reject_aliases and info.st_nlink != 1):
        raise CoreError("ACCESS_DENIED", "文件操作只接受可确认授权范围的普通文件")


def regular(
    fd: int, name: str, *, missing_ok: bool = False, reject_aliases: bool = False
) -> os.stat_result | None:
    """检查目录项是普通文件，存在的链接和设备均拒绝。"""
    try:
        current = info(fd, name)
    except FileNotFoundError:
        if missing_ok:
            return None
        raise
    check_regular(current, reject_aliases=reject_aliases)
    return current


@contextmanager
def open_regular(fd: int, name: str, *, reject_aliases: bool = False) -> Iterator[BinaryIO]:
    """相对固定目录打开普通文件并校验实际打开的句柄。"""
    regular(fd, name, reject_aliases=reject_aliases)
    if os.name == "nt":
        handle = fs_windows.open_read(fd, name)
    else:
        handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(handle, "rb") as source:
        check_regular(os.fstat(source.fileno()), reject_aliases=reject_aliases)
        yield source


def read(fd: int, name: str, *, reject_aliases: bool = False) -> bytes:
    """为整文件操作读取有界内容。"""
    with open_regular(fd, name, reject_aliases=reject_aliases) as source:
        value = source.read(MAX_FILE_BYTES + 1)
    if len(value) > MAX_FILE_BYTES:
        raise CoreError("TOOL_PAYLOAD_TOO_LARGE", "文件超过读取上限")
    return value


def require_writable(
    fd: int, name: str, previous: os.stat_result | None, *, subdirectory: bool = False
) -> None:
    """创建、覆盖都要验证父目录。原子替换不能绕过目标文件自身的只读权限。"""
    if os.name == "nt":
        fs_windows.require_writable(fd, name, previous, subdirectory=subdirectory)
        return
    if os.fstatvfs(fd).f_flag & os.ST_RDONLY:
        raise CoreError("ACCESS_DENIED", "目标文件系统只读")
    if not (os.fstat(fd).st_mode & 0o222) or not os.access(
        ".", os.W_OK | os.X_OK, dir_fd=fd, effective_ids=True, follow_symlinks=False
    ):
        raise CoreError("ACCESS_DENIED", "执行账号无权写入目标目录")
    if previous is not None and (
        not (previous.st_mode & 0o222)
        or not os.access(name, os.W_OK, dir_fd=fd, effective_ids=True, follow_symlinks=False)
    ):
        raise CoreError("ACCESS_DENIED", "目标文件只读或执行账号无权修改")


def write(
    fd: int,
    name: str,
    value: bytes,
    *,
    guard: Callable[[os.stat_result | None], None] | None = None,
    reject_aliases: bool = False,
) -> None:
    """完整写入同目录临时文件，再替换目标。"""
    previous = regular(fd, name, missing_ok=True, reject_aliases=reject_aliases)
    require_writable(fd, name, previous)
    if guard is not None:
        guard(previous)

    def recheck() -> None:
        current = regular(fd, name, missing_ok=True, reject_aliases=reject_aliases)
        require_writable(fd, name, current)
        if guard is not None:
            guard(current)

    if os.name == "nt":
        fs_windows.publish(fd, name, value, replace=previous is not None, recheck=recheck)
        return
    temp = f".ghrah-{uuid4().hex}"
    mode = stat.S_IMODE(previous.st_mode) & 0o777 if previous else 0o600
    handle = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode, dir_fd=fd)
    try:
        with os.fdopen(handle, "wb") as output:
            output.write(value)
        recheck()
        if guard is not None and previous is None:
            try:
                os.link(temp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
            except FileExistsError as exc:
                raise CoreError("WORKSPACE_PLAN_CHANGED", "目标文件已出现") from exc
        else:
            os.replace(temp, name, src_dir_fd=fd, dst_dir_fd=fd)
    finally:
        try:
            os.unlink(temp, dir_fd=fd)
        except FileNotFoundError:
            pass
