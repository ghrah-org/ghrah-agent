"""在同一个受信 Workspace 绑定内试算并执行经批准的文件写入。"""

import errno
import hashlib
import json
import os
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from time import time

from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault, ProviderResult

from . import fs_paths
from .fs_tools import WorkspaceFileScope

# 指纹格式改变后，旧计划的批准失效。
_PLAN_VERSION = 4
_EDIT_PLAN_VERSION = 1


def _file_identity(info: os.stat_result | None) -> tuple | None:
    if info is None:
        return None
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


@contextmanager
def _directory(
    stack: ExitStack, parent: int, segments: tuple[str, ...]
) -> Iterator[tuple[int, tuple[str, ...], list[tuple[int, int]]]]:
    identities = []
    info = os.fstat(parent)
    identities.append((info.st_dev, info.st_ino))
    for position, name in enumerate(segments):
        try:
            child = fs_paths.child(parent, name)
        except FileNotFoundError:
            yield parent, segments[position:], identities
            return
        stack.callback(os.close, child)
        parent = child
        info = os.fstat(parent)
        identities.append((info.st_dev, info.st_ino))
    yield parent, (), identities


def file_write(
    scope: WorkspaceFileScope,
    arguments: dict,
    *,
    approval: tuple[str, int] | DirectPlan | None = None,
    ruling: bool = False,
) -> ProviderResult:
    """复核当前路径、内容和授权，在批准仍有效时原子发布文件。"""
    try:
        with ExitStack() as stack:
            return _write(stack, scope, arguments, approval, ruling)
    except fs_paths.CleanupError as exc:
        raise ProviderFault("TOOL_EFFECT_UNKNOWN", "无法确认写入目录是否已回收") from exc
    except (CoreError, LookupError, ValueError, OSError) as exc:
        if isinstance(exc, CoreError):
            raise ProviderFault(exc.code, str(exc), effect="NO_EFFECT") from exc
        if isinstance(exc, OSError):
            if exc.errno in (errno.ELOOP, errno.ENOTDIR):
                raise ProviderFault(
                    "ACCESS_DENIED", "路径包含链接或非目录", effect="NO_EFFECT"
                ) from exc
            # 系统调用失败后，跨文件系统或远程挂载的结果可能不可判定。
            if approval is not None:
                raise ProviderFault("TOOL_EFFECT_UNKNOWN", "无法确认文件写入结果") from exc
            raise ProviderFault("TOOL_FAILED", "无法核验文件路径", effect="NO_EFFECT") from exc
        raise ProviderFault("INVALID_ARGUMENT", "文件编码无效", effect="NO_EFFECT") from exc


def _write(
    stack: ExitStack,
    scope: WorkspaceFileScope,
    arguments: dict,
    approval: tuple[str, int] | DirectPlan | None,
    ruling: bool,
) -> ProviderResult:
    if not isinstance(arguments, dict):
        raise CoreError("INVALID_ARGUMENT", "写入参数无效")
    path, content = arguments.get("file_path"), arguments.get("content")
    encoding, create = arguments.get("encoding", "utf-8"), arguments.get("create_dirs", True)
    if (
        arguments.keys() - {"file_path", "content", "encoding", "create_dirs"}
        or not all(isinstance(value, str) for value in (path, content, encoding))
        or type(create) is not bool
    ):
        raise CoreError("INVALID_ARGUMENT", "写入参数无效")
    value = content.encode(encoding)
    if len(value) > fs_paths.MAX_FILE_BYTES:
        raise CoreError("TOOL_PAYLOAD_TOO_LARGE", "文件超过写入上限")
    root, (target,) = scope.select(arguments, ("file_path",), write=True)
    *parents, name = fs_paths.parts(root, target, file=True)
    reject_aliases = bool(scope.excluded or scope.blocked_writes)
    try:
        root_fd = stack.enter_context(fs_paths.directory(root, ()))
        parent, missing, identities = stack.enter_context(
            _directory(stack, root_fd, tuple(parents))
        )
        if missing and not create:
            code = "WORKSPACE_PLAN_CHANGED" if approval else "TOOL_FAILED"
            raise CoreError(code, "目标目录不存在")
        info = (
            None
            if missing
            else fs_paths.regular(parent, name, missing_ok=True, reject_aliases=reject_aliases)
        )
        fs_paths.require_writable(parent, name, info, subdirectory=bool(missing))
    except PermissionError as exc:
        raise CoreError("ACCESS_DENIED", "执行账号无权访问目标路径") from exc
    previous = _file_identity(info)
    plan = {
        "file_path": target,
        "bytes": len(value),
        "overwrite": previous is not None,
    }
    fingerprint = (
        _PLAN_VERSION,
        scope.workspace,
        plan,
        str(scope.cwd),
        str(root),
        tuple(map(str, scope.write)),
        hashlib.sha256(value).hexdigest(),
        create,
        identities,
        missing,
        previous,
    )
    plan_id = hashlib.sha256(json.dumps(fingerprint, sort_keys=True).encode()).hexdigest()
    can_create = scope.direct_create and previous is None and not missing
    if approval is None:
        preview = {
            **plan,
            "plan_id": plan_id,
            "preview": content[:240],
            "truncated": len(content) > 240,
        }
        if not ruling:
            return ProviderResult(preview, "NO_EFFECT")
        if can_create:
            return ProviderResult({"decision": "ALLOW", "plan_id": plan_id}, "NO_EFFECT")
        reason = "该挂载新建文件需要确认"
        if previous is not None:
            reason = "覆盖已有文件需要确认"
        elif missing:
            reason = "创建缺失的父目录需要确认"
        return ProviderResult(
            {
                "decision": "DENY",
                "requestable": True,
                "reason": reason,
                "plan": preview,
            },
            "NO_EFFECT",
        )
    if isinstance(approval, DirectPlan):
        if not can_create:
            raise CoreError("WORKSPACE_PLAN_CHANGED", "当前操作不再允许直接新建")
        expected, expires_at = approval.plan_id, None
    else:
        expected, expires_at = approval
    if plan_id != expected:
        raise CoreError("WORKSPACE_PLAN_CHANGED", "Workspace 写入计划已改变")

    if expires_at is not None and expires_at <= time():
        raise CoreError("APPROVAL_EXPIRED", "写入审批已经到期")
    for segment in missing:
        try:
            parent = stack.enter_context(fs_paths.create_child(parent, segment))
        except FileExistsError as exc:
            raise CoreError("WORKSPACE_PLAN_CHANGED", "目标目录已改变") from exc

    def guard(current: os.stat_result | None) -> None:
        fs_paths.verify_parent(parent, root, tuple(parents))
        if _file_identity(current) != previous:
            raise CoreError("WORKSPACE_PLAN_CHANGED", "目标文件已改变")
        if expires_at is not None and expires_at <= time():
            raise CoreError("APPROVAL_EXPIRED", "写入审批已经到期")

    fs_paths.write(parent, name, value, guard=guard, reject_aliases=reject_aliases)
    return ProviderResult({"file_path": target, "bytes_written": len(value)}, "EFFECT_OCCURRED")


def _edit_preview(old_str: str, new_str: str) -> tuple[str, bool]:
    old_lines = old_str.splitlines() or [old_str]
    new_lines = new_str.splitlines()
    parts = [*(f"- {line}" for line in old_lines[:6]), *(f"+ {line}" for line in new_lines[:6])]
    diff = "\n".join(parts)
    truncated = len(diff) > 240 or len(old_lines) > 6 or len(new_lines) > 6
    return diff[:240], truncated


def file_edit(
    scope: WorkspaceFileScope,
    arguments: dict,
    *,
    approval: tuple[str, int] | None = None,
) -> ProviderResult:
    """复核当前路径、原文本唯一匹配和授权，在批准仍有效时原子替换文件片段。"""
    with ExitStack() as stack:
        try:
            return _edit(stack, scope, arguments, approval)
        except (CoreError, LookupError, ValueError, OSError) as exc:
            if isinstance(exc, CoreError):
                raise ProviderFault(exc.code, str(exc), effect="NO_EFFECT") from exc
            if isinstance(exc, OSError):
                if exc.errno in (errno.ELOOP, errno.ENOTDIR):
                    raise ProviderFault(
                        "ACCESS_DENIED", "路径包含链接或非目录", effect="NO_EFFECT"
                    ) from exc
                if exc.errno == errno.ENOENT:
                    code = "WORKSPACE_PLAN_CHANGED" if approval is not None else "TOOL_FAILED"
                    raise ProviderFault(code, "目标文件不存在", effect="NO_EFFECT") from exc
                if approval is not None:
                    raise ProviderFault("TOOL_EFFECT_UNKNOWN", "无法确认文件修改结果") from exc
                raise ProviderFault("TOOL_FAILED", "无法核验文件路径", effect="NO_EFFECT") from exc
            raise ProviderFault("INVALID_ARGUMENT", "文件编码无效", effect="NO_EFFECT") from exc


def _edit(
    stack: ExitStack,
    scope: WorkspaceFileScope,
    arguments: dict,
    approval: tuple[str, int] | None,
) -> ProviderResult:
    if not isinstance(arguments, dict):
        raise CoreError("INVALID_ARGUMENT", "修改参数无效")
    path = arguments.get("file_path")
    old_str = arguments.get("old_str")
    new_str = arguments.get("new_str")
    encoding = arguments.get("encoding", "utf-8")
    if (
        arguments.keys() - {"file_path", "old_str", "new_str", "encoding"}
        or not all(isinstance(value, str) for value in (path, old_str, new_str, encoding))
        or not old_str
    ):
        raise CoreError("INVALID_ARGUMENT", "修改参数无效")
    root, (target,) = scope.select(arguments, ("file_path",), write=True)
    *parents, name = fs_paths.parts(root, target, file=True)
    reject_aliases = bool(scope.excluded or scope.blocked_writes)
    try:
        root_fd = stack.enter_context(fs_paths.directory(root, ()))
        parent, missing, identities = stack.enter_context(
            _directory(stack, root_fd, tuple(parents))
        )
        if missing:
            raise CoreError(
                "WORKSPACE_PLAN_CHANGED" if approval else "TOOL_FAILED", "目标文件不存在"
            )
        info = fs_paths.regular(parent, name, reject_aliases=reject_aliases)
        fs_paths.require_writable(parent, name, info, subdirectory=False)
    except PermissionError as exc:
        raise CoreError("ACCESS_DENIED", "执行账号无权访问目标路径") from exc
    previous = _file_identity(info)
    content = fs_paths.read(parent, name).decode(encoding)
    if content.count(old_str) != 1:
        raise CoreError(
            "WORKSPACE_PLAN_CHANGED" if approval else "INVALID_ARGUMENT",
            "待替换文本必须恰好出现一次",
        )
    value = content.replace(old_str, new_str, 1).encode(encoding)
    if len(value) > fs_paths.MAX_FILE_BYTES:
        raise CoreError("TOOL_PAYLOAD_TOO_LARGE", "文件超过写入上限")
    plan = {"file_path": target, "bytes": len(value), "overwrite": True}
    fingerprint = (
        _EDIT_PLAN_VERSION,
        scope.workspace,
        plan,
        str(scope.cwd),
        str(root),
        tuple(map(str, scope.write)),
        hashlib.sha256(value).hexdigest(),
        identities,
        previous,
    )
    plan_id = hashlib.sha256(json.dumps(fingerprint, sort_keys=True).encode()).hexdigest()
    if approval is None:
        preview_text, truncated = _edit_preview(old_str, new_str)
        return ProviderResult(
            {**plan, "plan_id": plan_id, "preview": preview_text, "truncated": truncated},
            "NO_EFFECT",
        )
    expected, expires_at = approval
    if plan_id != expected:
        raise CoreError("WORKSPACE_PLAN_CHANGED", "Workspace 修改计划已改变")
    if expires_at <= time():
        raise CoreError("APPROVAL_EXPIRED", "写入审批已经到期")

    def guard(current: os.stat_result | None) -> None:
        fs_paths.verify_parent(parent, root, tuple(parents))
        if _file_identity(current) != previous:
            raise CoreError("WORKSPACE_PLAN_CHANGED", "目标文件已改变")
        if expires_at <= time():
            raise CoreError("APPROVAL_EXPIRED", "写入审批已经到期")

    fs_paths.write(parent, name, value, guard=guard, reject_aliases=reject_aliases)
    return ProviderResult({"file_path": target, "replacements": 1}, "EFFECT_OCCURRED")
