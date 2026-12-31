"""项目成员角色、历史项目认领与服务端权限校验。"""

import sqlite3

from .projects import require_project
from .storage import SubjectError, Write, transaction
from .validation import resource_id, text

LIST = "project_member_list"
ADD = "project_member_add"
REMOVE = "project_member_remove"
ACTIONS = (LIST, ADD, REMOVE)
ROLES = ("owner", "member")
OWNER_ACTIONS = frozenset(
    {
        ADD,
        REMOVE,
        "project_update",
        "project_archive",
        "project_restore",
    }
)


def extract_actor(arguments: object, *, allow: bool) -> tuple[dict | None, object]:
    """从受信任的浏览器入口参数中提取并校验用户身份，禁止非受信任入口传入。"""
    if not isinstance(arguments, dict) or "_actor" not in arguments:
        return None, arguments
    if not allow:
        raise SubjectError("INVALID_ARGUMENT", "当前入口不接受用户身份字段")
    raw = arguments["_actor"]
    clean = {key: value for key, value in arguments.items() if key != "_actor"}
    if not isinstance(raw, dict) or raw.keys() != {
        "user_id",
        "username",
        "display_name",
        "is_admin",
    }:
        raise SubjectError("INVALID_ARGUMENT", "用户身份字段格式无效")
    if type(raw["is_admin"]) is not bool:
        raise SubjectError("INVALID_ARGUMENT", "用户身份权限标记无效")
    actor = {
        "user_id": resource_id(raw["user_id"]),
        "username": text(raw["username"], 64),
        "display_name": text(raw["display_name"], 80),
        "is_admin": raw["is_admin"],
    }
    return actor, clean


def _member_row(row: sqlite3.Row) -> dict:
    return {
        "user_id": row["user_id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "created_at": row["created_at"],
    }


class ProjectMembers:
    """项目成员关系持久化与服务端访问控制。"""

    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db

    def handlers(self) -> dict:
        """返回项目成员管理的动作映射。"""
        return {LIST: self.list, ADD: self.add, REMOVE: self.remove}

    def claim_legacy_projects(self, actor: dict) -> None:
        """为管理员自动认领尚未绑定任何成员的历史项目。"""
        if not actor["is_admin"]:
            return
        with transaction(self._db):
            rows = self._db.execute(
                """
                SELECT p.project_id
                FROM projects p
                WHERE NOT EXISTS (
                    SELECT 1 FROM project_members pm WHERE pm.project_id = p.project_id
                )
                """
            ).fetchall()
            for row in rows:
                self._db.execute(
                    """
                    INSERT OR IGNORE INTO project_members
                        (project_id, user_id, username, display_name, role)
                    VALUES (?, ?, ?, ?, 'owner')
                    """,
                    (
                        row["project_id"],
                        actor["user_id"],
                        actor["username"],
                        actor["display_name"],
                    ),
                )

    def role(self, project_id: str, user_id: str) -> str | None:
        """查询指定用户在项目中的角色，无权时返回 None。"""
        row = self._db.execute(
            "SELECT role FROM project_members WHERE project_id = ? AND user_id = ?",
            (resource_id(project_id), resource_id(user_id)),
        ).fetchone()
        return row["role"] if row is not None else None

    def require_access(self, project_id: str, actor: dict, *, owner_only: bool = False) -> str:
        """在执行项目操作前校验当前用户是否具备访问或所有者权限。"""
        pid = resource_id(project_id)
        if actor["is_admin"]:
            has_any = self._db.execute(
                "SELECT 1 FROM project_members WHERE project_id = ? LIMIT 1", (pid,)
            ).fetchone()
            if has_any is None:
                self.claim_legacy_projects(actor)
        member_role = self.role(pid, actor["user_id"])
        if member_role is None:
            raise SubjectError("ACCESS_DENIED", "无权访问此项目")
        if owner_only and member_role != "owner":
            raise SubjectError("ACCESS_DENIED", "仅项目所有者可执行此操作")
        return member_role

    def list(self, *, project_id: str) -> dict:
        """列出指定项目的所有成员及角色。"""
        pid = resource_id(project_id)
        require_project(self._db, pid)
        rows = self._db.execute(
            """
            SELECT user_id, username, display_name, role, created_at
            FROM project_members
            WHERE project_id = ?
            ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, created_at, user_id
            """,
            (pid,),
        ).fetchall()
        return {"items": [_member_row(row) for row in rows]}

    def add(
        self,
        *,
        project_id: str,
        user_id: str,
        username: str,
        display_name: str = "",
        role: str = "member",
    ) -> Write:
        """为未归档项目添加成员或调整角色。"""
        pid = resource_id(project_id)
        uid = resource_id(user_id)
        uname = text(username, 64)
        shown = text(display_name, 80, empty=True) or uname
        if role not in ROLES:
            raise SubjectError("INVALID_ARGUMENT", "项目成员角色无效")
        with transaction(self._db):
            require_project(self._db, pid, writable=True)
            existing = self._db.execute(
                """
                SELECT user_id, username, display_name, role, created_at
                FROM project_members
                WHERE project_id = ? AND user_id = ?
                """,
                (pid, uid),
            ).fetchone()
            if existing is not None:
                if (
                    existing["username"],
                    existing["display_name"],
                    existing["role"],
                ) == (uname, shown, role):
                    return Write(_member_row(existing), False)
                if existing["role"] == "owner" and role != "owner":
                    owners = self._db.execute(
                        "SELECT COUNT(*) FROM project_members "
                        "WHERE project_id = ? AND role = 'owner'",
                        (pid,),
                    ).fetchone()[0]
                    if owners <= 1:
                        raise SubjectError("CONFLICT", "项目至少需要保留一位所有者")
                self._db.execute(
                    """
                    UPDATE project_members
                    SET username = ?, display_name = ?, role = ?
                    WHERE project_id = ? AND user_id = ?
                    """,
                    (uname, shown, role, pid, uid),
                )
            else:
                self._db.execute(
                    """
                    INSERT INTO project_members (project_id, user_id, username, display_name, role)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (pid, uid, uname, shown, role),
                )
            saved = self._db.execute(
                """
                SELECT user_id, username, display_name, role, created_at
                FROM project_members
                WHERE project_id = ? AND user_id = ?
                """,
                (pid, uid),
            ).fetchone()
            return Write(_member_row(saved), True)

    def remove(self, *, project_id: str, user_id: str) -> Write:
        """从项目移除指定成员，禁止移除最后一位所有者。"""
        pid = resource_id(project_id)
        uid = resource_id(user_id)
        with transaction(self._db):
            require_project(self._db, pid, writable=True)
            existing = self._db.execute(
                "SELECT role FROM project_members WHERE project_id = ? AND user_id = ?",
                (pid, uid),
            ).fetchone()
            if existing is None:
                return Write({"removed": False, "user_id": uid}, False)
            if existing["role"] == "owner":
                owners = self._db.execute(
                    "SELECT COUNT(*) FROM project_members WHERE project_id = ? AND role = 'owner'",
                    (pid,),
                ).fetchone()[0]
                if owners <= 1:
                    raise SubjectError("CONFLICT", "不能移除项目的最后一位所有者")
            self._db.execute(
                "DELETE FROM project_members WHERE project_id = ? AND user_id = ?",
                (pid, uid),
            )
            return Write({"removed": True, "user_id": uid}, True)
