# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Windows 本地文件句柄。只从盘根开始，每次相对已持有的目录打开一个分量。"""

import ctypes as ct
import msvcrt
import os
import stat
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from ctypes.wintypes import DWORD, HANDLE, ULONG, USHORT
from pathlib import Path
from time import monotonic
from uuid import uuid4

from ghrah.legacy.errors import CoreError

_nt = ct.WinDLL("ntdll")
_kernel = ct.WinDLL("kernel32", use_last_error=True)
_READ_DATA = _LIST_DIRECTORY = 1
_WRITE_DATA = _ADD_FILE = 2
_ADD_SUBDIRECTORY = 4
_TRAVERSE = 0x20
_READ_ATTRIBUTES = 0x80
_DELETE = 0x10000
_SYNCHRONIZE = 0x100000
_DIRECTORY = 1
_NON_DIRECTORY = 0x40
_OPEN_REPARSE_POINT = 0x200000
_SYNCHRONOUS_IO_NONALERT = 0x20
_FILE_OPEN = 1
_FILE_CREATE = 2
_SHARE_READ_WRITE = 3
_SHARE_ALL = 7
_CASE_INSENSITIVE = 0x40


class _UnicodeString(ct.Structure):
    _fields_ = [("length", USHORT), ("capacity", USHORT), ("text", ct.c_wchar_p)]


class _Attributes(ct.Structure):
    _fields_ = [
        ("size", ULONG),
        ("root", HANDLE),
        ("name", ct.POINTER(_UnicodeString)),
        ("flags", ULONG),
        ("security", ct.c_void_p),
        ("quality", ct.c_void_p),
    ]


class _Rename(ct.Structure):
    _fields_ = [
        ("replace", ct.c_ubyte),
        ("root", HANDLE),
        ("length", ULONG),
        ("name", ct.c_wchar),
    ]


class _DirectoryEntry(ct.Structure):
    # FILE_FULL_DIR_INFO
    _fields_ = [
        ("next", DWORD),
        ("index", DWORD),
        ("times_and_sizes", ct.c_int64 * 6),
        ("attributes", DWORD),
        ("length", DWORD),
        ("ea_size", DWORD),
        ("name", ct.c_wchar),
    ]


_IOStatus = ct.c_size_t * 2
_create = _nt.NtCreateFile
_create.argtypes = [
    ct.POINTER(HANDLE),
    ULONG,
    ct.POINTER(_Attributes),
    ct.POINTER(_IOStatus),
    ct.c_void_p,
    ULONG,
    ULONG,
    ULONG,
    ULONG,
    ct.c_void_p,
    ULONG,
]
_set_info = _nt.NtSetInformationFile
_set_info.argtypes = [HANDLE, ct.POINTER(_IOStatus), ct.c_void_p, ULONG, ULONG]
_nt.RtlNtStatusToDosError.argtypes = [ct.c_long]
_nt.RtlNtStatusToDosError.restype = ULONG
_get_info = _kernel.GetFileInformationByHandleEx
_get_info.argtypes = [HANDLE, DWORD, ct.c_void_p, DWORD]
_final = _kernel.GetFinalPathNameByHandleW
_final.argtypes = [HANDLE, ct.c_wchar_p, DWORD, DWORD]
_kernel.CloseHandle.argtypes = [HANDLE]
_kernel.GetDriveTypeW.argtypes = [ct.c_wchar_p]


def _check(status: int) -> None:
    if status < 0:
        raise ct.WinError(_nt.RtlNtStatusToDosError(status))


def _path(fd: int) -> Path:
    size = 512
    while True:
        buf = ct.create_unicode_buffer(size)
        length = _final(msvcrt.get_osfhandle(fd), buf, size, 0)
        if not length:
            raise ct.WinError(ct.get_last_error())
        if length < size:
            return Path(buf.value.removeprefix("\\\\?\\"))
        size = length + 1


def _local(anchor: Path) -> bool:
    return (
        len(anchor.drive) == 2
        and anchor.drive[1] == ":"
        and anchor.is_absolute()
        and _kernel.GetDriveTypeW(str(anchor)) in (2, 3)
    )


def local_drives() -> tuple[Path, ...]:
    """仅接纳本机固定盘、可移动盘，避免将区外权限扩大到网络共享。"""
    return tuple(filter(_local, map(Path, os.listdrives())))


def validate_name(name: str) -> None:
    """仅接受普通路径分量，创建父目录前也须检查最终文件名。"""
    if (
        not name
        or name in (".", "..")
        or os.path.isreserved(name)
        or any(c in name for c in "\\/:")
    ):
        raise CoreError("ACCESS_DENIED", "不允许设备名、数据流或非规范文件名")


def _open(
    parent: int | None,
    name: str,
    access: int,
    kind: int = 0,
    *,
    create: bool = False,
    share: int = _SHARE_READ_WRITE,
) -> int:
    if parent is not None and name:
        validate_name(name)
    raw = name.encode("utf-16-le")
    if len(raw) > 510:
        raise CoreError("INVALID_ARGUMENT", "文件名过长")
    text = _UnicodeString(len(raw), len(raw) + 2, name)
    attrs = _Attributes(
        ct.sizeof(_Attributes),
        msvcrt.get_osfhandle(parent) if parent is not None else None,
        ct.pointer(text),
        _CASE_INSENSITIVE,
        None,
        None,
    )
    handle = HANDLE()
    _check(
        _create(
            ct.byref(handle),
            access | _SYNCHRONIZE | _READ_ATTRIBUTES,
            ct.byref(attrs),
            ct.byref(_IOStatus()),
            None,
            0,
            share,
            _FILE_CREATE if create else _FILE_OPEN,
            kind | _OPEN_REPARSE_POINT | _SYNCHRONOUS_IO_NONALERT,
            None,
            0,
        )
    )
    try:
        fd = msvcrt.open_osfhandle(handle.value, os.O_BINARY | os.O_NOINHERIT)
    except BaseException:
        _kernel.CloseHandle(handle)
        raise
    try:
        # FileAttributeTagInfo。无论标签类型如何，都不穿越重解析点。
        tag = (DWORD * 2)()
        if not _get_info(handle, 9, ct.byref(tag), ct.sizeof(tag)):
            raise ct.WinError(ct.get_last_error())
        if tag[0] & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise CoreError("ACCESS_DENIED", "Workspace 不允许重解析点")
        if not tag[0] & stat.FILE_ATTRIBUTE_DIRECTORY and os.fstat(fd).st_nlink != 1:
            raise CoreError("ACCESS_DENIED", "Windows 文件存在无法确认授权的硬链接")
        if parent is not None and name and Path(_path(fd).name) != Path(name):
            raise CoreError("ACCESS_DENIED", "Workspace 不允许短文件名等路径别名")
    except BaseException:
        try:
            if create:
                remove(fd)
        finally:
            os.close(fd)
        raise
    return fd


@contextmanager
def _opened(*args, **kwargs) -> Iterator[int]:
    fd = _open(*args, **kwargs)
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def drive(root: Path) -> Iterator[int]:
    """从本地盘根取句柄，拒绝共享、设备路径和映射到子目录的盘符。"""
    anchor = Path(root.anchor)
    if not _local(anchor):
        raise CoreError("ACCESS_DENIED", "Workspace 仅支持本机磁盘路径")
    with _opened(None, "\\??\\" + str(anchor), _TRAVERSE, _DIRECTORY) as fd:
        if _path(fd) != anchor:
            raise CoreError("ACCESS_DENIED", "磁盘根目录身份不符")
        yield fd


def child(parent: int, name: str, *, create: bool = False) -> int:
    """打开或独占创建子目录，持有期间不共享删除权限。"""
    return _open(parent, name, _TRAVERSE | (_DELETE if create else 0), _DIRECTORY, create=create)


def verify_parent(fd: int, target: Path) -> None:
    """所有祖先仍由不可改名的句柄固定，核对最终父目录。"""
    if _path(fd) != target:
        raise CoreError("WORKSPACE_PLAN_CHANGED", "目标目录已改变")


def info(fd: int, name: str) -> os.stat_result:
    """取得实际打开项的身份和属性。"""
    with _opened(fd, name, 0) as item:
        return os.fstat(item)


def open_read(fd: int, name: str) -> int:
    """只打开可读文件，读完前禁止替换。"""
    return _open(fd, name, _READ_DATA, _NON_DIRECTORY, share=1)


def _names(fd: int) -> Iterator[str]:
    buf = ct.create_string_buffer(65536)
    # FileFullDirectoryRestartInfo，后续使用 FileFullDirectoryInfo。
    kind = 15
    while _get_info(msvcrt.get_osfhandle(fd), kind, buf, len(buf)):
        kind = 14
        offset = 0
        while True:
            entry = _DirectoryEntry.from_buffer(buf, offset)
            start = offset + _DirectoryEntry.name.offset
            if not entry.attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                yield buf[start : start + entry.length].decode("utf-16-le", "surrogatepass")
            if not entry.next:
                break
            offset += entry.next
    if (error := ct.get_last_error()) != 18:  # ERROR_NO_MORE_FILES
        raise ct.WinError(error)


def visible_entries(
    fd: int, parent: Path, excluded: tuple[Path, ...], limit: int
) -> list[tuple[str, os.stat_result]]:
    """按目录句柄枚举，逐项复核可读性和排除规则后再排序。"""
    deadline = monotonic() + 2
    result = []
    hidden = {path for path in excluded if path.parent == parent}
    with _reopen_directory(fd, _LIST_DIRECTORY) as listing:
        for name in _names(listing):
            if monotonic() >= deadline:
                raise TimeoutError
            if name in (".", "..") or parent / name in hidden:
                continue
            try:
                with _opened(fd, name, _READ_DATA) as item:
                    current = os.fstat(item)
            except OSError, UnicodeError, CoreError:
                continue
            if stat.S_ISDIR(current.st_mode) or (
                stat.S_ISREG(current.st_mode) and current.st_nlink == 1
            ):
                result.append((name, current))
                if len(result) == limit:
                    break
    return sorted(result)


@contextmanager
def _reopen_directory(fd: int, access: int) -> Iterator[int]:
    # 空对象名相对目录句柄重开自身，单独请求枚举或创建权限。
    with _opened(fd, "", access, _DIRECTORY, share=_SHARE_ALL) as other:
        yield other


def require_writable(
    fd: int, name: str, previous: os.stat_result | None, *, subdirectory: bool = False
) -> None:
    """试算父目录创建权限及原文件修改权限，不产生文件效果。"""
    with _reopen_directory(fd, _ADD_SUBDIRECTORY if subdirectory else _ADD_FILE):
        pass
    if previous is not None:
        if previous.st_file_attributes & stat.FILE_ATTRIBUTE_READONLY:
            raise CoreError("ACCESS_DENIED", "目标文件只读")
        with _opened(fd, name, _WRITE_DATA | _DELETE, _NON_DIRECTORY):
            pass


def remove(fd: int) -> None:
    """通过已取得删除权限的句柄回收本次创建的对象。"""
    delete = ct.c_ubyte(1)
    _check(_set_info(msvcrt.get_osfhandle(fd), ct.byref(_IOStatus()), ct.byref(delete), 1, 13))


def _publish(fd: int, parent: int, name: str, replace: bool) -> None:
    validate_name(name)
    encoded = name.encode("utf-16-le")
    data = ct.create_string_buffer(ct.sizeof(_Rename) + len(encoded))
    rename = _Rename.from_buffer(data)
    rename.replace = replace
    rename.root = msvcrt.get_osfhandle(parent)
    rename.length = len(encoded)
    ct.memmove(ct.addressof(data) + _Rename.name.offset, encoded, len(encoded))
    # FileRenameInformation，目标相对固定的父目录，仅覆盖审批时已存在的文件。
    _check(_set_info(msvcrt.get_osfhandle(fd), ct.byref(_IOStatus()), data, len(data), 10))


def publish(
    fd: int, name: str, value: bytes, *, replace: bool, recheck: Callable[[], None]
) -> None:
    """独占同目录临时文件，批准仍有效时按句柄原子改名。"""
    with _opened(
        fd,
        f".ghrah-{uuid4().hex}",
        _WRITE_DATA | _DELETE,
        _NON_DIRECTORY,
        create=True,
        share=0,
    ) as temp:
        try:
            with os.fdopen(temp, "wb", closefd=False) as output:
                output.write(value)
            recheck()
            try:
                _publish(temp, fd, name, replace)
            except FileExistsError as exc:
                raise CoreError("WORKSPACE_PLAN_CHANGED", "目标文件已出现") from exc
        except BaseException:
            remove(temp)
            raise
