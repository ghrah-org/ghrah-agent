"""Agent 运行目录和 Workspace 的显式文件授权。"""

import json
import sqlite3
from dataclasses import asdict, dataclass
from pathlib import Path, PureWindowsPath

from .shell_scope import CommandPaths, command_scope
from .storage import SubjectError, Write, transaction
from .validation import request_key, resource_id, revision
from .workspace_ability import FILE_REFS
from .workspace_policy import Scope, file_scope, normalize_policy, stored_policy
from .workspace_store import bump_revision, current_revision, enable_file_policies
from .workspaces import Workspaces


@dataclass(frozen=True, slots=True)
class Location:
    """项目内一个 Workspace 和可选的相对子目录。"""

    workspace_id: str
    subpath: str


@dataclass(frozen=True, slots=True)
class Running:
    """由受信宿主确认并固定的一次运行目录。"""

    owner: str
    instance_id: str
    location: Location
    cwd: str


def _covered(path: Path, roots: set[Path]) -> bool:
    return path in roots or not roots.isdisjoint(path.parents)


def _policy(row: sqlite3.Row | None) -> dict | None:
    value = dict(row).get("file_policy") if row is not None else None
    return stored_policy(value) if value is not None else None


class WorkspaceRuns:
    """管理每个 Agent 的配置意图及当前有效运行目录。"""

    def __init__(self, workspaces: Workspaces, *, can_attach: bool = False) -> None:
        self._workspaces = workspaces
        self._can_attach = can_attach
        self._runs: dict[tuple[str, str], Running] = {}

    def _resolve(self, mounts: dict[str, Path], location: Location) -> str:
        root = mounts.get(location.workspace_id)
        if root is None:
            raise SubjectError("WORKSPACE_UNAVAILABLE", "Agent 的工作挂载不可用")
        target = self._workspaces.location(str(root / location.subpath))
        if not target.is_relative_to(root):
            raise SubjectError("ACCESS_DENIED", "工作目录超出选定的 Workspace")
        return str(target)

    def _mounts(self, db: sqlite3.Connection) -> dict[str, Path]:
        return {
            row["workspace_id"]: Path(row["path"])
            for row in db.execute("SELECT * FROM mounts")
            if self._workspaces.mounted(row)
        }

    def _roots(
        self, paths: list[str], mounts: dict[str, Path], saved: list[str]
    ) -> tuple[Path, ...]:
        if not isinstance(paths, list):
            raise SubjectError("INVALID_ARGUMENT", "Workspace 授权目录列表无效")
        retained = set(saved)
        resolved = set()
        for path in paths:
            if isinstance(path, str) and path in retained:
                resolved.add(Path(path))
                continue
            location = self._workspaces.location(path)
            if not any(location.is_relative_to(root) for root in mounts.values()):
                raise SubjectError("ACCESS_DENIED", "授权目录超出项目挂载")
            resolved.add(location)
        return tuple(sorted(resolved))

    def get(self, *, project_id: str, agent_id: str) -> dict:
        """返回已保存的工作目录配置和当前工具绑定。"""
        agent_id = request_key(agent_id)
        with self._workspaces.open(project_id) as db:
            return {"revision": current_revision(db), **self._view(db, project_id, agent_id)}

    def _view(self, db: sqlite3.Connection, project_id: str, agent_id: str) -> dict:
        row = db.execute("SELECT * FROM agents WHERE agent_id = ?", (agent_id,)).fetchone()
        override = (
            Location(row["workspace_id"], row["subpath"]) if row and row["workspace_id"] else None
        )
        default = db.execute("SELECT workspace_id FROM mounts WHERE is_default = 1").fetchone()
        selected = override or (Location(default[0], ".") if default else None)
        next_start = problem = None
        if selected:
            try:
                next_start = self._resolve(self._mounts(db), selected)
            except SubjectError as exc:
                problem = {"code": exc.code, "message": str(exc)}
        running = self._runs.get((project_id, agent_id))
        return {
            "project_id": project_id,
            "agent_id": agent_id,
            "override": asdict(override) if override else None,
            "selected": asdict(selected) if selected else None,
            "next_start": next_start,
            "problem": problem,
            "current": running.cwd if running else None,
            "current_workspace_id": running.location.workspace_id if running else None,
            "instance_id": running.instance_id if running else None,
            "read_roots": json.loads(row["read_roots"]) if row else [],
            "write_roots": json.loads(row["write_roots"]) if row else [],
            "file_policy": _policy(row),
            "file_members": [asdict(ref) for ref in FILE_REFS],
            "can_attach": self._can_attach,
        }

    def configure(
        self,
        *,
        project_id: str,
        agent_id: str,
        expected_revision: int,
        override: dict | None,
        read_roots: list[str] | None = None,
        write_roots: list[str] | None = None,
        file_policy: dict | None = None,
    ) -> Write:
        """在一次修订检查内保存工作目录、文件策略及可选的显式根。"""
        request_key(agent_id)
        with self._workspaces.open(project_id, writable=True) as db, transaction(db):
            number = current_revision(db)
            revision(expected_revision, number)
            previous = self._view(db, project_id, agent_id)
            mounts = self._mounts(db)
            if override is not None:
                if not isinstance(override, dict) or not {"workspace_id"} <= override.keys() <= {
                    "workspace_id",
                    "subpath",
                }:
                    raise SubjectError("INVALID_ARGUMENT", "Agent 工作目录配置无效")
                subpath = override.get("subpath", ".")
                if (
                    not isinstance(subpath, str)
                    or not subpath
                    or "\0" in subpath
                    or Path(subpath).is_absolute()
                    or PureWindowsPath(subpath).drive
                    or ".." in Path(subpath).parts
                ):
                    raise SubjectError("INVALID_ARGUMENT", "工作目录须为 Workspace 内的相对子目录")
                override = {
                    "workspace_id": resource_id(override["workspace_id"]),
                    "subpath": str(Path(subpath)),
                }
                if override != previous["override"]:
                    self._resolve(mounts, Location(**override))
            prior_policy = previous["file_policy"]
            if file_policy is not None:
                default = db.execute(
                    "SELECT workspace_id FROM mounts WHERE is_default = 1"
                ).fetchone()
                file_policy, override = normalize_policy(
                    file_policy,
                    mounts,
                    prior_policy,
                    default[0] if default else None,
                    override,
                )
                if read_roots is None and write_roots is None:
                    read_roots = previous["read_roots"]
                    write_roots = previous["write_roots"]
            elif prior_policy is not None:
                raise SubjectError("REVISION_CONFLICT", "已有新版文件权限设置，请使用新版客户端")
            if read_roots is None or write_roots is None:
                raise SubjectError("INVALID_ARGUMENT", "请同时提供显式读根和写根")
            reads = self._roots(read_roots, mounts, previous["read_roots"])
            writes = self._roots(write_roots, mounts, previous["write_roots"])
            readable = set(reads)
            if any(not _covered(write, readable) for write in writes):
                raise SubjectError("ACCESS_DENIED", "写根必须位于同一 Agent 已获授的读根之内")
            read, write = list(map(str, reads)), list(map(str, writes))
            policy_changed = (override, file_policy) != (
                previous["override"],
                prior_policy,
            )
            if not policy_changed and (read, write) == (
                previous["read_roots"],
                previous["write_roots"],
            ):
                return Write({"revision": number, **previous}, False)
            db.execute(
                """INSERT INTO agents (agent_id, workspace_id, subpath, read_roots, write_roots)
                   VALUES (?, ?, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE
                SET workspace_id = excluded.workspace_id, subpath = excluded.subpath,
                    read_roots = excluded.read_roots, write_roots = excluded.write_roots""",
                (
                    agent_id,
                    override["workspace_id"] if override else None,
                    override["subpath"] if override else None,
                    json.dumps(read),
                    json.dumps(write),
                ),
            )
            number = bump_revision(db)
            if file_policy is not None and policy_changed:
                enable_file_policies(db)
                db.execute(
                    "UPDATE agents SET file_policy = ?, file_revision = ? WHERE agent_id = ?",
                    (json.dumps(file_policy), number, agent_id),
                )
            return Write({"revision": number, **self._view(db, project_id, agent_id)}, True)

    def prepare(self, owner: str, *, project_id: str, agent_id: str, instance_id: str) -> None:
        """首次工具调用时固定可用的工作目录，缺失时允许下次调用重试。"""
        request_key(agent_id)
        request_key(instance_id)
        key = project_id, agent_id
        if key in self._runs:
            self.require(owner, project_id, agent_id, instance_id)
            return
        if any(agent == agent_id for _, agent in self._runs):
            raise SubjectError("ACCESS_DENIED", "Agent 已绑定到其他 Project")
        with self._workspaces.open(project_id, writable=True) as db:
            view = self._view(db, project_id, agent_id)
            if problem := view["problem"]:
                raise SubjectError(problem["code"], problem["message"])
            if view["next_start"] is None:
                raise SubjectError("WORKSPACE_UNAVAILABLE", "Agent 尚未配置可用的 Workspace")
            self._runs[key] = Running(
                owner, instance_id, Location(**view["selected"]), view["next_start"]
            )

    def require(self, owner: str, project_id: str, agent_id: str, instance_id: str) -> Running:
        """只接受同一宿主与当前实例提交的调用。"""
        running = self._runs.get((project_id, agent_id))
        if running is None or running.owner != owner or running.instance_id != instance_id:
            raise SubjectError("STALE_AGENT_RUN", "Agent 的 Workspace 运行绑定已失效")
        return running

    def owner_for(self, project_id: str, agent_id: str, instance_id: str) -> str | None:
        """返回 Init 撤回的精确实例当前所持有的运行绑定。"""
        running = self._runs.get((project_id, agent_id))
        return running.owner if running and running.instance_id == instance_id else None

    def stop(self, owner: str, *, project_id: str, agent_id: str, instance_id: str) -> Write:
        """结束指定运行的路径绑定。"""
        self.require(owner, project_id, agent_id, instance_id)
        del self._runs[project_id, agent_id]
        return Write({"instance_id": instance_id, "stopped": True}, True)

    def scope(
        self,
        owner: str,
        project_id: str,
        agent_id: str,
        instance_id: str,
        working_dir: str | None = None,
        *,
        files: bool = False,
        command_paths: CommandPaths | None = None,
        write_target: str | None = None,
    ) -> Scope:
        """在固定 cwd 下重新核对挂载与当前授予范围。"""
        running = self.require(owner, project_id, agent_id, instance_id)
        with self._workspaces.open(project_id, writable=True) as db:
            mounts = self._mounts(db)
            if self._resolve(mounts, running.location) != running.cwd:
                raise SubjectError(
                    "WORKSPACE_UNAVAILABLE", "Agent 的工作目录不可用，请重启或修复挂载"
                )
            if working_dir is not None and (
                not isinstance(working_dir, str)
                or not working_dir
                or PureWindowsPath(working_dir).drive
            ):
                raise SubjectError("INVALID_ARGUMENT", "单次工作目录无效")
            cwd = self._workspaces.location(str(Path(running.cwd) / (working_dir or ".")))
            selected = running.location.workspace_id
            root = mounts[selected]
            agent = db.execute("SELECT * FROM agents WHERE agent_id = ?", (agent_id,)).fetchone()
            if files and (policy := _policy(agent)) is not None:
                return file_scope(
                    db,
                    policy=policy,
                    policy_revision=agent["file_revision"],
                    cwd=cwd,
                    current=selected,
                    mounts=mounts,
                    protected=self._workspaces.protected,
                    write_target=write_target,
                )
            # 旧库可能存在重叠挂载。绝对路径授权不能区分来源，禁止自动合并。
            for row in db.execute("SELECT path FROM mounts WHERE workspace_id != ?", (selected,)):
                other = Path(row["path"])
                if root.is_relative_to(other) or other.is_relative_to(root):
                    raise SubjectError("ACCESS_DENIED", "Workspace 目录重叠，请先解除冲突挂载")
            read_only, direct_create = db.execute(
                "SELECT read_only, direct_create FROM mounts WHERE workspace_id = ?", (selected,)
            ).fetchone()
            read = self._effective(root, agent["read_roots"] if agent else "[]")
            readable = set(read)
            write = tuple(
                root
                for root in self._effective(
                    root, agent["write_roots"] if agent and not read_only else "[]"
                )
                if _covered(root, readable)
            )
            excluded = self._workspaces.protected
            if command_paths is None and not _covered(cwd, readable):
                raise SubjectError("ACCESS_DENIED", "工作目录超出 Agent 有效读根")
            if any(
                root.is_relative_to(path) or path.is_relative_to(root)
                for root in read
                for path in excluded
            ):
                raise SubjectError("ACCESS_DENIED", "授权范围与受保护路径重叠")
            scope = Scope(
                cwd,
                read,
                write,
                excluded,
                selected,
                bool(read_only),
                bool(direct_create),
            )

            if command_paths is not None:
                return self.command_scope(project_id, scope, command_paths)
            return scope

    def command_scope(self, project_id: str, base: Scope, paths: CommandPaths) -> Scope:
        """在基础授权上复核命令目录，私聊和项目走相同的临时挂载规则。"""
        return command_scope(self._workspaces, project_id, base, paths)

    def _effective(self, root: Path, saved: str) -> tuple[Path, ...]:
        return tuple(
            Path(path)
            for path in json.loads(saved)
            if Path(path).is_relative_to(root) and self._workspaces.available(path)
        )
