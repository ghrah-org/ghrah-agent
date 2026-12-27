"""文件能力的目录句柄、受限路径和原子写入。"""

import os
import stat
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from itertools import islice
from pathlib import Path
from time import monotonic
from typing import BinaryIO
from uuid import uuid4

from ghrah.legacy.errors import CoreError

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
    return target.parts


@contextmanager
def directory(root: Path, path: tuple[str, ...], *, create: bool = False) -> Iterator[int]:
    """逐段持有目录句柄，拒绝符号链接。"""
    if os.name == "nt":
        raise CoreError("SANDBOX_UNAVAILABLE", "当前平台未接通受限文件操作")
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
) -> list[os.DirEntry[str]]:
    """在排序和分页计数前去除排除项、链接、特殊文件和账号无权访问的条目。"""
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
        return sorted(islice(filter(visible, items), limit), key=lambda item: item.name)


def check_regular(info: os.stat_result, *, reject_aliases: bool) -> None:
    """排除规则按路径定义，多个硬链接的文件无法证明所有别名都在授权内。"""
    if not stat.S_ISREG(info.st_mode) or (reject_aliases and info.st_nlink != 1):
        raise CoreError("ACCESS_DENIED", "文件操作只接受可确认授权范围的普通文件")


def regular(
    fd: int, name: str, *, missing_ok: bool = False, reject_aliases: bool = False
) -> os.stat_result | None:
    """检查目录项是普通文件，存在的链接和设备均拒绝。"""
    try:
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        if missing_ok:
            return None
        raise
    check_regular(info, reject_aliases=reject_aliases)
    return info


@contextmanager
def open_regular(fd: int, name: str, *, reject_aliases: bool = False) -> Iterator[BinaryIO]:
    """相对固定目录打开普通文件并校验实际打开的句柄。"""
    regular(fd, name, reject_aliases=reject_aliases)
    with os.fdopen(
        os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb"
    ) as source:
        check_regular(os.fstat(source.fileno()), reject_aliases=reject_aliases)
        yield source


def read(fd: int, name: str, *, reject_aliases: bool = False) -> bytes:
    """为整文件操作读取有界内容。"""
    with open_regular(fd, name, reject_aliases=reject_aliases) as source:
        value = source.read(MAX_FILE_BYTES + 1)
    if len(value) > MAX_FILE_BYTES:
        raise CoreError("TOOL_PAYLOAD_TOO_LARGE", "文件超过读取上限")
    return value


def require_writable(fd: int, name: str, previous: os.stat_result | None) -> None:
    """创建、覆盖都要验证父目录。原子替换不能绕过目标文件自身的只读权限。"""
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
    temp = f".ghrah-{uuid4().hex}"
    mode = stat.S_IMODE(previous.st_mode) & 0o777 if previous else 0o600
    handle = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode, dir_fd=fd)
    try:
        with os.fdopen(handle, "wb") as output:
            output.write(value)
        current = regular(fd, name, missing_ok=True, reject_aliases=reject_aliases)
        require_writable(fd, name, current)
        if guard is not None:
            guard(current)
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
