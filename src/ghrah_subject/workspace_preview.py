"""Workspace 授权目录的只读浏览与有界文件预览。"""

import asyncio
import base64
import errno
import json
import os
import stat
from pathlib import Path, PureWindowsPath

from ghrah.legacy.errors import CoreError

from . import fs_paths
from .storage import SubjectError
from .workspaces import Workspaces

BROWSE = "workspace_browse"
PREVIEW = "workspace_file_preview"
ACTIONS = (BROWSE, PREVIEW)

DEFAULT_BROWSE_LIMIT = 100
MAX_BROWSE_LIMIT = 200
MAX_BROWSE_ENTRIES = 10_000
BROWSE_RESULT_BYTES = 32_000
CHUNK_BYTES = 24 * 1024
MAX_TEXT_BYTES = 128 * 1024
MAX_IMAGE_BYTES = 2 * 1024 * 1024

TEXT_MIMES: dict[str, str] = {
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".json": "application/json",
    ".toml": "application/toml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".xml": "application/xml",
    ".svg": "image/svg+xml",
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".py": "text/x-python",
    ".sh": "text/x-shellscript",
    ".csv": "text/csv",
}


def _relative_parts(raw: str, *, require_file: bool = False) -> tuple[str, ...]:
    if not isinstance(raw, str) or "\x00" in raw or "\\" in raw or len(raw) > 4096:
        raise SubjectError("INVALID_ARGUMENT", "文件路径无效")
    if raw.startswith("/") or PureWindowsPath(raw).drive:
        raise SubjectError("ACCESS_DENIED", "只允许访问 Workspace 内的相对路径")
    stripped = raw.strip("/")
    if not stripped or stripped == ".":
        if require_file:
            raise SubjectError("INVALID_ARGUMENT", "请指定要预览的文件路径")
        return ()
    parts: list[str] = []
    for segment in stripped.split("/"):
        if segment in ("", "."):
            continue
        if segment == "..":
            raise SubjectError("ACCESS_DENIED", "路径不能越出已关联的 Workspace 目录")
        parts.append(segment)
    if require_file and not parts:
        raise SubjectError("INVALID_ARGUMENT", "请指定要预览的文件路径")
    return tuple(parts)


def _is_excluded(candidate: Path, excluded: tuple[Path, ...]) -> bool:
    return any(candidate.is_relative_to(path) for path in excluded)


def _image_mime(head: bytes) -> str | None:
    if head.startswith(b"\x89PNG\r\n\x1a\n") and head[12:16] == b"IHDR":
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def _text_mime(name: str) -> str:
    return TEXT_MIMES.get(Path(name).suffix.lower(), "text/plain")


def _decode_utf8_chunk(raw: bytes, *, eof: bool) -> tuple[str, int] | None:
    try:
        return raw.decode("utf-8"), len(raw)
    except UnicodeDecodeError as exc:
        if not eof and exc.start > 0 and len(raw) - exc.start < 4:
            prefix = raw[: exc.start]
            try:
                return prefix.decode("utf-8"), len(prefix)
            except UnicodeDecodeError:
                return None
        return None


def _entry_bytes(entry: dict) -> int:
    return len(json.dumps(entry, ensure_ascii=False).encode("utf-8")) + 2


def _has_symlink_prefix(root: Path, rel_parts: tuple[str, ...]) -> bool:
    current = root
    for segment in rel_parts:
        current = current / segment
        try:
            if current.is_symlink():
                return True
        except OSError:
            return False
    return False


def _translate_os_error(exc: OSError, root: Path, rel_parts: tuple[str, ...]) -> SubjectError:
    if isinstance(exc, FileNotFoundError):
        return SubjectError("NOT_FOUND", "目录或文件不存在")
    if exc.errno in (errno.ELOOP, errno.EACCES, errno.EPERM) or _has_symlink_prefix(
        root, rel_parts
    ):
        return SubjectError("ACCESS_DENIED", "路径不可访问或包含符号链接")
    if isinstance(exc, NotADirectoryError):
        return SubjectError("INVALID_ARGUMENT", "目标路径不是目录")
    if isinstance(exc, IsADirectoryError):
        return SubjectError("INVALID_ARGUMENT", "目标路径是目录，无法按文件预览")
    return SubjectError("WORKSPACE_UNAVAILABLE", "无法读取 Workspace 目录或文件")


def _browse_sync(
    workspace_id: str,
    workspace_name: str,
    root: Path,
    excluded: tuple[Path, ...],
    rel_parts: tuple[str, ...],
    offset: int,
    limit: int,
) -> dict:
    current = root.joinpath(*rel_parts)
    if rel_parts and _is_excluded(current, excluded):
        raise SubjectError("ACCESS_DENIED", "路径位于受保护或其他项目独占范围内")
    try:
        with fs_paths.directory(root, rel_parts) as fd, os.scandir(fd) as listing:
            collected: list[dict] = []
            for item in listing:
                if len(collected) >= MAX_BROWSE_ENTRIES:
                    raise SubjectError("TOO_LARGE", "目录包含过多条目，无法完整列出")
                try:
                    info = item.stat(follow_symlinks=False)
                except OSError:
                    continue
                is_dir = stat.S_ISDIR(info.st_mode)
                is_file = stat.S_ISREG(info.st_mode)
                if not is_dir and not is_file:
                    continue
                child_parts = (*rel_parts, item.name)
                if _is_excluded(root.joinpath(*child_parts), excluded):
                    continue
                collected.append(
                    {
                        "name": item.name,
                        "path": "/".join(child_parts),
                        "kind": "directory" if is_dir else "file",
                        "size": info.st_size if is_file else None,
                    }
                )
    except CoreError as exc:
        raise SubjectError(exc.code, str(exc)) from exc
    except OSError as exc:
        raise _translate_os_error(exc, root, rel_parts) from exc

    collected.sort(
        key=lambda item: (
            0 if item["kind"] == "directory" else 1,
            item["name"].casefold(),
            item["name"],
        )
    )
    total = len(collected)
    selected: list[dict] = []
    remaining = BROWSE_RESULT_BYTES
    for entry in collected[offset : offset + limit]:
        cost = _entry_bytes(entry)
        if selected and remaining - cost < 0:
            break
        remaining -= cost
        selected.append(entry)
    next_offset = offset + len(selected)
    return {
        "workspace_id": workspace_id,
        "workspace_name": workspace_name,
        "path": "/".join(rel_parts),
        "parent": "/".join(rel_parts[:-1]) if rel_parts else None,
        "entries": selected,
        "total": total,
        "offset": offset,
        "next_offset": next_offset if next_offset < total else None,
    }


def _preview_sync(
    workspace_id: str,
    root: Path,
    excluded: tuple[Path, ...],
    rel_parts: tuple[str, ...],
    offset: int,
) -> dict:
    target = root.joinpath(*rel_parts)
    if _is_excluded(target, excluded):
        raise SubjectError("ACCESS_DENIED", "路径位于受保护或其他项目独占范围内")
    parent_parts, filename = rel_parts[:-1], rel_parts[-1]
    rel_path = "/".join(rel_parts)
    try:
        with (
            fs_paths.directory(root, parent_parts) as dir_fd,
            fs_paths.open_regular(dir_fd, filename) as source,
        ):
            size = os.fstat(source.fileno()).st_size
            head = source.read(16)
            image_mime = _image_mime(head)
            if image_mime is not None:
                if size > MAX_IMAGE_BYTES:
                    return {
                        "workspace_id": workspace_id,
                        "path": rel_path,
                        "name": filename,
                        "kind": "too_large",
                        "mime": image_mime,
                        "size": size,
                        "max_bytes": MAX_IMAGE_BYTES,
                        "offset": 0,
                        "next_offset": None,
                        "truncated": True,
                    }
                if offset >= size and size > 0:
                    raise SubjectError("INVALID_ARGUMENT", "文件预览偏移超出范围")
                source.seek(offset)
                chunk = source.read(CHUNK_BYTES)
                end = offset + len(chunk)
                return {
                    "workspace_id": workspace_id,
                    "path": rel_path,
                    "name": filename,
                    "kind": "image",
                    "mime": image_mime,
                    "size": size,
                    "offset": offset,
                    "next_offset": end if end < size else None,
                    "truncated": False,
                    "data": base64.b64encode(chunk).decode("ascii"),
                }

            if size == 0:
                return {
                    "workspace_id": workspace_id,
                    "path": rel_path,
                    "name": filename,
                    "kind": "text",
                    "mime": _text_mime(filename),
                    "size": 0,
                    "offset": 0,
                    "next_offset": None,
                    "truncated": False,
                    "max_bytes": MAX_TEXT_BYTES,
                    "content": "",
                }

            limit_end = min(size, MAX_TEXT_BYTES)
            if offset >= limit_end:
                raise SubjectError("INVALID_ARGUMENT", "文件预览偏移超出范围")
            source.seek(offset)
            raw = source.read(min(CHUNK_BYTES, limit_end - offset))
            if b"\x00" in raw:
                return {
                    "workspace_id": workspace_id,
                    "path": rel_path,
                    "name": filename,
                    "kind": "binary",
                    "mime": "application/octet-stream",
                    "size": size,
                    "offset": 0,
                    "next_offset": None,
                    "truncated": False,
                }
            decoded = _decode_utf8_chunk(raw, eof=(offset + len(raw) >= size))
            if decoded is None:
                return {
                    "workspace_id": workspace_id,
                    "path": rel_path,
                    "name": filename,
                    "kind": "binary",
                    "mime": "application/octet-stream",
                    "size": size,
                    "offset": 0,
                    "next_offset": None,
                    "truncated": False,
                }
            content, consumed = decoded
            end = offset + consumed
            return {
                "workspace_id": workspace_id,
                "path": rel_path,
                "name": filename,
                "kind": "text",
                "mime": _text_mime(filename),
                "size": size,
                "offset": offset,
                "next_offset": end if end < limit_end else None,
                "truncated": size > MAX_TEXT_BYTES,
                "max_bytes": MAX_TEXT_BYTES,
                "content": content,
            }
    except CoreError as exc:
        raise SubjectError(exc.code, str(exc)) from exc
    except OSError as exc:
        raise _translate_os_error(exc, root, rel_parts) from exc


class WorkspacePreview:
    """在已关联的 Workspace 边界内提供用户态只读目录浏览与文件预览。"""

    def __init__(self, workspaces: Workspaces) -> None:
        self._workspaces = workspaces

    async def browse(
        self,
        *,
        project_id: str,
        workspace_id: str,
        path: str = "",
        offset: int = 0,
        limit: int = DEFAULT_BROWSE_LIMIT,
    ) -> dict:
        """分页列出项目已关联 Workspace 内的普通子目录与普通文件。"""
        if type(offset) is not int or offset < 0:
            raise SubjectError("INVALID_ARGUMENT", "目录浏览偏移无效")
        if type(limit) is not int or not 1 <= limit <= MAX_BROWSE_LIMIT:
            raise SubjectError("INVALID_ARGUMENT", "目录浏览分页上限无效")
        rel_parts = _relative_parts(path)
        name, root, excluded = self._workspaces.resolve_mount(project_id, workspace_id)
        return await asyncio.to_thread(
            _browse_sync, workspace_id, name, root, excluded, rel_parts, offset, limit
        )

    async def preview(
        self,
        *,
        project_id: str,
        workspace_id: str,
        path: str,
        offset: int = 0,
    ) -> dict:
        """在已关联 Workspace 内按有界分块只读预览文本或常见栅格图像文件。"""
        if type(offset) is not int or offset < 0:
            raise SubjectError("INVALID_ARGUMENT", "文件预览偏移无效")
        rel_parts = _relative_parts(path, require_file=True)
        _, root, excluded = self._workspaces.resolve_mount(project_id, workspace_id)
        return await asyncio.to_thread(
            _preview_sync, workspace_id, root, excluded, rel_parts, offset
        )
