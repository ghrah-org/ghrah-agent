# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""将用户发出的附件复制到本次文件授权下，保留原 Room 成品。"""

import ntpath
import sqlite3
from pathlib import Path

from ghrah.legacy.errors import CoreError

from . import fs_paths
from .adapters.persistence.attachments import SQLiteAttachmentReader
from .entity.common import SubjectError
from .entity.identifiers import resource_id
from .entity.room_attachments import Attachment
from .personal_directories import readonly, resolve_mount
from .workspace_policy import Scope
from .workspaces import Workspaces


def attachment_scope(
    spaces: Workspaces, db: sqlite3.Connection, branch: str, request: str
) -> Scope | None:
    """只允许已登记且仍可直接新建文件的目录，绝不切回其他挂载。"""
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='file_requests'").fetchone():
        return None
    previous = db.execute("SELECT * FROM file_requests WHERE request_id=?", (request,)).fetchone()
    if previous is None:
        return None
    row, limits = resolve_mount(spaces, db, branch)
    if tuple(previous) != (
        request,
        branch,
        row["workspace_id"],
        row["mount_revision"],
        row["file_revision"],
        row["chat_revision"],
    ):
        raise SubjectError("REVISION_CONFLICT", "附件工作区授权已改变")
    if readonly(row, limits) or not row["direct_create"]:
        return None
    return limits


def _parts(scope: Scope, item: Attachment) -> tuple[str, ...]:
    name = item.filename
    if not name or name in (".", "..") or "/" in name or "\\" in name or ntpath.isreserved(name):
        name = "attachment"
    path = f"attachments/{resource_id(item.attachment_id)}/{name}"
    target = scope.cwd / path
    if any(target.is_relative_to(p) for p in (*scope.excluded, *scope.blocked_writes)):
        raise SubjectError("ACCESS_DENIED", "附件位置受保护")
    return fs_paths.parts(scope.cwd, path, file=True)


def _copy(scope: Scope, item: Attachment, data: bytes) -> None:
    parts = _parts(scope, item)
    parents, name = parts[:-1], parts[-1]
    with fs_paths.directory(scope.cwd, parents, create=True) as fd:

        def guard(previous):
            fs_paths.verify_parent(fd, scope.cwd, parents)
            if previous is not None:
                raise SubjectError("CONFLICT", "附件副本已改变，请重新上传")

        if fs_paths.regular(fd, name, missing_ok=True, reject_aliases=True):
            with fs_paths.open_regular(fd, name, reject_aliases=True) as source:
                if source.read(item.size + 1) == data:
                    return
            raise SubjectError("CONFLICT", "附件副本已改变，请重新上传")
        fs_paths.write(fd, name, data, guard=guard, reject_aliases=True)


def stage(
    db: sqlite3.Connection, scope: Scope, project: str, room: str, ids: tuple[str, ...]
) -> None:
    """按 Room 归属逐件复制，重试只接受相同内容，永不覆盖用户的文件。"""
    reader = SQLiteAttachmentReader(db)
    for key in ids:
        item = reader.describe(project, room, key)
        if not item:
            raise SubjectError("ATTACHMENT_NOT_FOUND", "找不到本对话的附件")
        data = reader.block(project, room, key, 0, item.size)
        if len(data) != item.size:
            raise SubjectError("STORAGE_UNAVAILABLE", "附件内容不完整")
        try:
            _copy(scope, item, data)
        except (CoreError, OSError) as exc:
            raise SubjectError("WORKSPACE_UNAVAILABLE", "无法安全地保存附件副本") from exc


def existing_path(scope: Scope, item: Attachment) -> str | None:
    """只返回本目录内仍存在的普通文件的相对路径。"""
    parts = _parts(scope, item)
    with fs_paths.directory(scope.cwd, parts[:-1]) as fd:
        info = fs_paths.regular(fd, parts[-1], reject_aliases=True)
        if info and info.st_size == item.size:
            return Path(*parts).as_posix()
    return None
