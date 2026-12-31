# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""用分支保存用户选择。个人助手的共同身份、模型与启动目录保持不变。"""

import hashlib
import sqlite3
from pathlib import Path
from uuid import uuid4

from .entity.common import SubjectError
from .entity.identifiers import resource_id
from .entity.personal_chat import (
    ChatWorkspace,
    DirectoryGrant,
    PersonalChatSwitchInputDTO,
    PersonalChatWorkspacesInputDTO,
    PersonalChatWorkspacesOutputDTO,
    WorkspaceGroup,
    WorkspacePreset,
)
from .storage import transaction
from .workspace_policy import Scope, file_scope, fixed_exclusions, stored_policy
from .workspace_store import bump_revision, directory_id
from .workspaces import Workspaces


def upgrade(db: sqlite3.Connection) -> None:
    """原有投递继续使用版本零的默认选择。挂载变化只影响选用它的投递。"""
    if db.execute("PRAGMA user_version").fetchone()[0] != 5:
        return
    with transaction(db):
        db.execute("ALTER TABLE file_requests ADD COLUMN chat_revision INTEGER NOT NULL DEFAULT 0")
        db.execute("""CREATE TABLE chat_workspaces(branch_id TEXT PRIMARY KEY,workspace_id TEXT,
            path TEXT,access TEXT NOT NULL CHECK(access IN ('default','read','write','off')),
            revision INTEGER NOT NULL)""")
        db.execute("ALTER TABLE mounts ADD COLUMN mount_revision INTEGER NOT NULL DEFAULT 1")
        db.execute("ALTER TABLE mounts ADD COLUMN last_selected INTEGER NOT NULL DEFAULT 0")
        db.execute("""UPDATE mounts SET mount_revision=(SELECT revision FROM assistant_files)
            WHERE workspace_id=(SELECT workspace_id FROM assistant_files)""")
        db.execute("DROP TRIGGER assistant_mount_change")
        db.execute("""CREATE TRIGGER chat_mount_change
            AFTER UPDATE OF directory_id,path,read_only,direct_create ON mounts
            WHEN NEW.directory_id IS NOT OLD.directory_id OR NEW.path != OLD.path
                OR NEW.read_only != OLD.read_only OR NEW.direct_create != OLD.direct_create
            BEGIN UPDATE mounts SET mount_revision=mount_revision+1 WHERE workspace_id=OLD.workspace_id; END""")

        db.execute("PRAGMA user_version = 6")


def browse_directory(
    spaces: Workspaces, path: str | None
) -> tuple[str, str | None, tuple[str, ...]]:
    """安全列举本机可见子目录供前端可视化选择，允许途经受保护数据的上级目录，禁止进入受保护路径与隐藏目录。"""
    excluded = fixed_exclusions(spaces.protected)
    raw = path.strip() if isinstance(path, str) and path.strip() else str(Path.home())
    if "\0" in raw or len(raw.encode("utf-8", errors="ignore")) > 4096:
        raise SubjectError("INVALID_ARGUMENT", "目录路径无效")
    source = Path(raw)
    if not source.is_absolute():
        raise SubjectError("INVALID_ARGUMENT", "请输入本地目录的绝对路径")
    try:
        target = source.resolve(strict=True)
        if not target.is_dir():
            raise SubjectError("WORKSPACE_UNAVAILABLE", "目标路径不是目录")
    except SubjectError:
        raise
    except (OSError, RuntimeError) as exc:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "目录不可用") from exc
    if any(target.is_relative_to(p) for p in excluded):
        raise SubjectError("ACCESS_DENIED", "该目录受保护，无法浏览")
    entries: list[str] = []
    try:
        for child in target.iterdir():
            name = child.name
            if not name or name.startswith("."):
                continue
            try:
                if child.is_symlink() or not child.is_dir():
                    continue
                resolved = child.resolve()
                if any(resolved.is_relative_to(p) for p in excluded):
                    continue
                entries.append(name)
            except OSError:
                continue
    except PermissionError as exc:
        raise SubjectError("ACCESS_DENIED", "无权读取该目录") from exc
    except OSError as exc:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "目录不可用") from exc
    entries.sort(key=str.casefold)
    parent = target.parent
    parent_str = (
        str(parent)
        if parent != target and not any(parent.is_relative_to(p) for p in excluded)
        else None
    )
    return str(target), parent_str, tuple(entries[:120])


def inspect_directory(
    spaces: Workspaces, path: str, db: sqlite3.Connection | None = None
) -> DirectoryGrant:
    """返回九夏所在机器的规范路径及目录身份，确认和发送时重新核对。"""
    root = spaces.location(path)
    if len(str(root).encode()) > 4096:
        raise SubjectError("INVALID_ARGUMENT", "目录路径过长")
    if (
        Path(path) != root
        or not root.name
        or any(root.is_relative_to(p) for p in fixed_exclusions(spaces.protected))
    ):
        raise SubjectError("ACCESS_DENIED", "请选择未受保护的真实目录")
    identity = directory_id(root)
    if not identity:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "目录不可用")
    write = True
    if db is not None:
        for row in db.execute("SELECT * FROM mounts"):
            other = Path(row["path"])
            if root == other:
                if identity != row["directory_id"]:
                    raise SubjectError("WORKSPACE_UNAVAILABLE", "目录身份已改变")
                if (
                    db.execute("PRAGMA user_version").fetchone()[0] >= 5
                    and db.execute(
                        "SELECT 1 FROM assistant_files WHERE workspace_id=?", (row["workspace_id"],)
                    ).fetchone()
                ):
                    raise SubjectError("CONFLICT", "请直接选择助手文件")
                write = not row["read_only"]
            elif root.is_relative_to(other) or other.is_relative_to(root):
                raise SubjectError("CONFLICT", "目录与已有工作区重叠")
    token = hashlib.sha256(f"{root}\0{identity}".encode()).hexdigest()
    return DirectoryGrant(str(root), token, write)


def selection(db: sqlite3.Connection, branch: str) -> sqlite3.Row:
    """尚未切换的分支隐式使用助手文件，撤销后不再回退。"""
    upgrade(db)
    if db.execute("PRAGMA user_version").fetchone()[0] != 6:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "助手文件尚未准备")
    row = db.execute(
        """SELECT COALESCE(c.revision,0) AS revision,COALESCE(c.access,'default') AS access,
        c.path,COALESCE(c.workspace_id,a.workspace_id) AS workspace_id
        FROM assistant_files a LEFT JOIN chat_workspaces c ON c.branch_id=?""",
        (branch,),
    ).fetchone()
    if not row:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "助手文件不可用")
    return row


def resolve_mount(
    spaces: Workspaces, db: sqlite3.Connection, branch: str
) -> tuple[sqlite3.Row, Scope]:
    """显式授权只对一个分支生效，叠加管理员的路径限制与挂载上限。"""
    selected = selection(db, branch)
    if selected["access"] == "off":
        raise SubjectError("WORKSPACE_UNAVAILABLE", "已撤销本对话的文件访问")
    key = selected["workspace_id"]
    row = db.execute(
        """SELECT m.*,g.file_revision,g.file_policy,? AS chat_revision,
               ? AS access FROM assistant_files a
               JOIN agents g ON g.agent_id=a.agent_id
               JOIN mounts m ON m.workspace_id=?
               WHERE a.files=1 AND g.file_policy IS NOT NULL
               AND (m.workspace_id!=a.workspace_id OR g.workspace_id=a.workspace_id)""",
        (selected["revision"], selected["access"], key),
    ).fetchone()
    if not row or not spaces.mounted(row) or (selected["path"] and selected["path"] != row["path"]):
        raise SubjectError("WORKSPACE_UNAVAILABLE", "工作区已解除或目录已改变")
    policy = stored_policy(row["file_policy"])
    if not policy["workspaces"]:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "文件授权已撤销")
    if selected["path"] and all(item["workspace_id"] != key for item in policy["workspaces"]):
        # 只对本次计算增加这一项，绝不把外部目录写入 Agent 的全局授权。
        policy["workspaces"].append({"workspace_id": key, "access": "inherit"})
    root = Path(row["path"])
    limits = file_scope(
        db,
        policy=policy,
        policy_revision=row["file_revision"],
        cwd=root,
        current=key,
        mounts={key: root},
        protected=spaces.protected,
        write_target=None,
    )
    return row, limits


def readonly(row: sqlite3.Row, limits: Scope) -> bool:
    """只读选择、挂载或策略中任一禁止写入，均不得通过审批提权。"""
    return (
        row["access"] == "read"
        or limits.cwd not in limits.write
        or limits.cwd in limits.blocked_writes
    )


def describe(spaces: Workspaces, db: sqlite3.Connection, branch: str) -> ChatWorkspace:
    """保留不可用的原目录，用户可重新选择或撤销。"""
    selected = selection(db, branch)
    path = selected["path"]
    access = selected["access"]
    name = "已撤销访问" if access == "off" else Path(path).name if path else "助手文件"
    try:
        row, limits = resolve_mount(spaces, db, branch)
        if readonly(row, limits):
            access = "read"
        available = True
    except SubjectError:
        available = False
    return ChatWorkspace(selected["revision"], name, path, access, available)


def choose(
    spaces: Workspaces,
    db: sqlite3.Connection,
    branch: str,
    expected: int,
    folder: DirectoryGrant | None,
    revoke: bool = False,
) -> ChatWorkspace:
    """调用方持有准入锁。挂载与本次授权在同一事务落盘，不改变项目默认值。"""
    previous = selection(db, branch)
    if previous["revision"] != expected:
        raise SubjectError("REVISION_CONFLICT", "对话工作区已改变")
    if revoke and folder:
        raise SubjectError("INVALID_ARGUMENT", "撤销不能指定目录")
    key = path = None
    access = "off" if revoke else "default"
    if folder:
        candidate = inspect_directory(spaces, folder.path, db)
        if candidate.token != folder.token or candidate.path != folder.path:
            raise SubjectError("WORKSPACE_UNAVAILABLE", "请选择原目录并重新确认")
        if folder.write and not candidate.write:
            raise SubjectError("ACCESS_DENIED", "此工作区只读")
        path = folder.path
        access = "write" if folder.write else "read"
        found = db.execute("SELECT workspace_id FROM mounts WHERE path=?", (path,)).fetchone()
        if found:
            key = found[0]
        else:
            key = uuid4().hex
            root = Path(path)
            identity = directory_id(root)
            if (
                not identity
                or candidate.token != hashlib.sha256(f"{root}\0{identity}".encode()).hexdigest()
            ):
                raise SubjectError("WORKSPACE_UNAVAILABLE", "目录已改变")
            db.execute(
                """INSERT INTO mounts(workspace_id,path,name,is_default,directory_id,direct_create)
                          VALUES(?,?,?,0,?,1)""",
                (key, path, root.name, identity),
            )
            bump_revision(db)
        db.execute(
            """UPDATE mounts SET last_selected=(SELECT MAX(last_selected)+1 FROM mounts)
            WHERE workspace_id=?""",
            (key,),
        )
    db.execute(
        """INSERT INTO chat_workspaces(branch_id,workspace_id,path,access,revision)
       VALUES(?,?,?,?,?) ON CONFLICT(branch_id) DO UPDATE SET workspace_id=excluded.workspace_id,
       path=excluded.path,access=excluded.access,revision=excluded.revision""",
        (branch, key, path, access, expected + 1),
    )
    current = describe(spaces, db, branch)
    if not revoke and not current.available:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "目录不可用或未授权")
    if folder and folder.write and current.access != "write":
        raise SubjectError("ACCESS_DENIED", "当前文件权限禁止写入")
    return current


def register_folder(
    spaces: Workspaces, db: sqlite3.Connection, managed: Path, request: PersonalChatSwitchInputDTO
) -> ChatWorkspace:
    """登记空工作区及新对话的选择。登记本身不创建挂载，也不参与执行范围计算。"""
    folder = request.directory
    if folder is None:
        raise SubjectError("INVALID_ARGUMENT", "请选择目录")
    candidate = inspect_directory(spaces, folder.path, db)
    if candidate.token != folder.token or candidate.path != folder.path:
        raise SubjectError("WORKSPACE_UNAVAILABLE", "目录已改变")
    if folder.write and not candidate.write:
        raise SubjectError("ACCESS_DENIED", "此工作区只读")
    root = Path(folder.path)
    if managed.resolve().is_relative_to(root):
        raise SubjectError("CONFLICT", "目录与助手文件重叠")
    # 与可选的命令登记表一样，首次启用时才建表，兼容尚未装配助手的项目。
    db.execute("""CREATE TABLE IF NOT EXISTS personal_folders(
        id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, token TEXT NOT NULL,
        writable INTEGER NOT NULL, revision INTEGER NOT NULL)""")
    revision = 0
    for row in db.execute("SELECT path,revision FROM personal_folders"):
        other = Path(row["path"])
        if folder.path == row["path"]:
            revision = row["revision"]
        elif root.is_relative_to(other) or other.is_relative_to(root):
            raise SubjectError("CONFLICT", "目录与已有工作区重叠")
    if revision != request.expected_revision:
        raise SubjectError("REVISION_CONFLICT", "工作区设置已改变")
    db.execute(
        """INSERT INTO personal_folders(path,token,writable,revision) VALUES(?,?,?,?)
        ON CONFLICT(path) DO UPDATE SET token=excluded.token,writable=excluded.writable,
        revision=excluded.revision""",
        (folder.path, folder.token, folder.write, revision + 1),
    )
    return ChatWorkspace(
        revision + 1, root.name, folder.path, "write" if folder.write else "read", True
    )


def _groups(
    main: sqlite3.Connection, db: sqlite3.Connection, project: str, ids: tuple[str, ...]
) -> tuple[WorkspaceGroup, ...]:
    """只读已投递的私聊，批量连接两个库，不逐条探测物理目录。"""
    if not ids:
        return ()
    marks = ",".join("?" for _ in ids)
    branches = dict(
        main.execute(
            f"""SELECT c.branch_id,c.chat_id FROM personal_chats c
        JOIN rooms r USING(room_id) JOIN personal_assistant a USING(project_id)
        WHERE r.project_id=? AND c.chat_id IN ({marks}) AND c.bound=1 AND EXISTS(
            SELECT 1 FROM personal_sends s JOIN room_turns t ON t.client_request_id=s.request_id
            WHERE s.chat_id=c.chat_id AND t.room_id=c.room_id AND t.branch_id=c.branch_id
              AND t.agent_id=a.agent_id AND t.delivery_id IS NOT NULL)""",
            (project, *ids),
        )
    )
    if not branches:
        return ()
    keys = ",".join("?" for _ in branches)
    return tuple(
        WorkspaceGroup(branches[row["branch_id"]], row["path"], row["access"] == "off")
        for row in db.execute(
            f"SELECT branch_id,path,access FROM chat_workspaces WHERE branch_id IN ({keys})",
            tuple(branches),
        )
    )


def group_page(
    main: sqlite3.Connection,
    spaces: Workspaces,
    project: str | None,
    branch: str | None,
    request: PersonalChatWorkspacesInputDTO,
) -> PersonalChatWorkspacesOutputDTO:
    """按需分页列出登记项，与最近目录、当前分支有效权限分开返回。"""
    if len(request.chat_ids) > 30 or (request.after is not None and not 0 <= request.after < 2**63):
        raise SubjectError("INVALID_ARGUMENT", "工作区分页参数无效")
    for chat_id in request.chat_ids:
        resource_id(chat_id)
    current = ChatWorkspace(0, "助手文件", None, "default", True)
    path = request.path
    if not project:
        candidate = inspect_directory(spaces, path) if path is not None else None
        return PersonalChatWorkspacesOutputDTO(current, (), candidate)
    with spaces.open(project) as db:
        upgrade(db)
        recent: list[str] = []
        groups = ()
        if db.execute("PRAGMA user_version").fetchone()[0] == 6:
            if branch:
                current = describe(spaces, db, branch)
            groups = _groups(main, db, project, request.chat_ids)
            for row in db.execute("""SELECT path FROM mounts WHERE workspace_id !=
                    (SELECT workspace_id FROM assistant_files) ORDER BY last_selected DESC,rowid DESC LIMIT 8"""):
                if sum(len(p.encode()) for p in recent) + len(row[0].encode()) <= 8000:
                    recent.append(row[0])
        candidate = inspect_directory(spaces, path, db) if path is not None else None
        presets: list[WorkspacePreset] = []
        next_after = None
        if (request.after is not None or path is not None) and db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='personal_folders'"
        ).fetchone():
            if request.after is not None:
                rows = db.execute(
                    "SELECT * FROM personal_folders WHERE id>? ORDER BY id LIMIT 9",
                    (request.after,),
                ).fetchall()
            else:
                rows = db.execute("SELECT * FROM personal_folders WHERE path=?", (path,)).fetchall()
            for row in rows[:8]:
                grant = DirectoryGrant(row["path"], row["token"], bool(row["writable"]))
                presets.append(WorkspacePreset(grant, row["revision"]))
            if len(rows) > 8:
                next_after = rows[7]["id"]
        return PersonalChatWorkspacesOutputDTO(
            current, tuple(recent), candidate, groups, tuple(presets), next_after
        )
