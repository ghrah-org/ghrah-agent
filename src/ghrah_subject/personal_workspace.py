# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""私聊共享助手文件，通过受信投递固定每个分支本次可用的目录。"""

import asyncio
import base64
import hashlib
import json
import logging
import sqlite3
from dataclasses import replace
from pathlib import Path
from tempfile import mkdtemp
from uuid import uuid4

from ghrah.legacy.ability.host import HostCall
from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from . import fs_paths, personal_attachments
from .entity.common import CallContext, SubjectError
from .entity.identifiers import resource_id
from .entity.personal_chat import (
    Artifact,
    ArtifactPage,
    ChatWorkspace,
    PersonalChatFilesInputDTO,
    PersonalChatSendInputDTO,
    PersonalChatSwitchInputDTO,
    PersonalChatWorkspacesInputDTO,
    PersonalChatWorkspacesOutputDTO,
)
from .entity.room_attachments import Attachment
from .fs_tools import WorkspaceFileScope, read
from .personal_abilities import DEFAULT_SHELL, FILES, add_members, prepare_default_shell
from .personal_directories import (
    browse_directory,
    choose,
    group_page,
    readonly,
    register_folder,
    resolve_mount,
    selection,
    upgrade,
)
from .sandbox import Availability
from .service.personal_chat import Call, require_idle
from .shell_execution import ShellCoordinator
from .storage import transaction
from .workspace_ability import (
    BUNDLED_REFS,
    PAGED_READS,
    READS,
    REQUEST_WRITES,
    SHELL,
    SHELLS,
)
from .workspace_file_write import file_write
from .workspace_policy import Scope, fixed_exclusions
from .workspace_store import bump_revision, directory_id, enable_file_policies
from .workspaces import Workspaces

_LOG = logging.getLogger(__name__)


def _shell_registered(db: sqlite3.Connection, *, current: bool = False) -> bool:
    return (
        db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",
            ("workspace_shell_requests" if current else "shell_requests",),
        ).fetchone()
        is not None
    )


class PersonalWorkspace:
    """目录和写入证据留在个人项目的 Workspace 库，不接受客户端指定文件路径。"""

    def __init__(
        self,
        db: sqlite3.Connection,
        spaces: Workspaces,
        root: Path,
        call: Call,
        *,
        enabled: bool,
        shell: ShellCoordinator | None = None,
        shell_status: Availability | None = None,
    ) -> None:
        self.enabled = enabled
        self.shell = shell
        self.shell_backend = (
            shell_status.backend if shell_status and shell_status.available else None
        )
        self.shell_unavailable = "当前组合未启用命令隔离"
        if shell is not None and shell_status and DEFAULT_SHELL in BUNDLED_REFS:
            self.shell_unavailable = None if shell_status.available else shell_status.reason
        self.db = db
        self.spaces = spaces
        self.root = root
        self.call = call

    def owns(self, agent_id: str) -> bool:
        """识别个人助手，任何私聊状态异常均不得回退到通用目录。"""
        return (
            self.db.execute(
                "SELECT 1 FROM personal_assistant WHERE agent_id=?", (agent_id,)
            ).fetchone()
            is not None
        )

    def _create(self, db: sqlite3.Connection, agent_id: str) -> None:
        if db.execute("PRAGMA user_version").fetchone()[0] >= 5:
            return
        if db.execute("SELECT 1 FROM agents WHERE agent_id=?", (agent_id,)).fetchone():
            raise SubjectError("ACCESS_DENIED", "请先核对原有工作区授权")
        with transaction(db):
            enable_file_policies(db)
            excluded = fixed_exclusions(self.spaces.protected)
            parent = self.root.resolve()
            if any(parent.is_relative_to(path) for path in excluded):
                raise SubjectError("ACCESS_DENIED", "托管目录与受保护位置冲突")
            parent.mkdir(parents=True, mode=0o700, exist_ok=True)
            if any(
                parent.is_relative_to(Path(r[0])) for r in db.execute("SELECT path FROM mounts")
            ):
                raise SubjectError("ACCESS_DENIED", "助手目录不能在已有挂载内")
            folder = self.spaces.location(mkdtemp(prefix="assistant-", dir=parent))
            identity = directory_id(folder)
            if identity is None:
                raise SubjectError("WORKSPACE_UNAVAILABLE", "无法核对目录身份")
            key = uuid4().hex
            db.execute(
                """INSERT INTO mounts(workspace_id,path,name,is_default,directory_id,direct_create)
                      VALUES(?,?,'助手文件',NOT EXISTS(SELECT 1 FROM mounts),?,1)""",
                (key, str(folder), identity),
            )
            db.execute("""CREATE TABLE assistant_files(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1, files INTEGER NOT NULL DEFAULT 0)""")
            db.execute(
                "INSERT INTO assistant_files(singleton,workspace_id,agent_id) VALUES(1,?,?)",
                (key, agent_id),
            )
            db.execute("""CREATE TRIGGER assistant_mount_change
                AFTER UPDATE OF directory_id,path,read_only,direct_create ON mounts
                WHEN NEW.directory_id IS NOT OLD.directory_id OR NEW.path != OLD.path
                    OR NEW.read_only != OLD.read_only OR NEW.direct_create != OLD.direct_create
                BEGIN UPDATE assistant_files SET revision=revision+1 WHERE workspace_id=OLD.workspace_id; END""")
            # 不为 Agent 写入全局 Shell 根。私聊命令只使用当前投递登记的范围。
            policy = {
                "mode": "workspace_write",
                "workspaces": [{"workspace_id": key, "access": "inherit"}],
            }
            db.execute(
                """INSERT INTO agents(agent_id,workspace_id,subpath,file_policy,file_revision)
                VALUES(?,? ,'.',?,1)""",
                (agent_id, key, json.dumps(policy)),
            )
            db.execute("""CREATE TABLE file_requests(request_id TEXT PRIMARY KEY,branch_id TEXT NOT NULL,
                        workspace_id TEXT NOT NULL, revision INTEGER NOT NULL, policy_revision INTEGER NOT NULL)""")
            db.execute("""CREATE TABLE artifacts(seq INTEGER PRIMARY KEY, file_id TEXT UNIQUE NOT NULL,
                branch_id TEXT NOT NULL,delivery_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
                name TEXT NOT NULL,size INTEGER NOT NULL,digest TEXT NOT NULL)""")
            db.execute("CREATE INDEX branch_files ON artifacts(branch_id,seq)")
            bump_revision(db)
            db.execute("PRAGMA user_version = 5")

    async def _prepare_shell(self, ctx: CallContext, db: sqlite3.Connection, agent: dict) -> bool:
        """首次可用时增补精确成员。成功后不重复绑定，以免覆盖用户的撤销。"""
        if self.shell_unavailable is not None:
            return False
        if _shell_registered(db, current=True):
            return True
        if not db.execute("SELECT files FROM assistant_files").fetchone()[0]:
            return False
        registered = _shell_registered(db)
        try:
            if registered:
                # 等原有分支的在途命令和待批调用结束，避免替换其精确绑定。
                rooms = self.db.execute(
                    """SELECT DISTINCT r.room_id FROM rooms r JOIN personal_chats c USING(room_id)
                       JOIN room_turns t USING(room_id) WHERE r.project_id=? AND r.archived=0""",
                    (agent["project_id"],),
                ).fetchall()
                for room in rooms:
                    require_idle(
                        await self.call(
                            ctx,
                            "room_chat_read",
                            {
                                "project_id": agent["project_id"],
                                "room_id": room[0],
                                "summary": True,
                            },
                        )
                    )
            if not await prepare_default_shell(ctx, self.call, agent, registered=registered):
                return False
        except SubjectError as error:
            _LOG.warning("个人助手命令换版暂缓 (%s)", error.code)
            return registered
        # 保留旧表和旧投递的审批资格。新版只接受换版后新登记的投递。
        with transaction(db):
            db.execute(
                "CREATE TABLE IF NOT EXISTS shell_requests(request_id TEXT PRIMARY KEY REFERENCES file_requests(request_id))"
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS workspace_shell_requests(request_id TEXT PRIMARY KEY REFERENCES shell_requests(request_id))"
            )
        return True

    async def prepare(
        self, ctx: CallContext, address: dict, request: PersonalChatSendInputDTO
    ) -> None:
        """先核对能力与挂载，再为本次发送登记有效范围。工具不可用时允许纯文本。"""
        project = address["project_id"]
        agent = {"project_id": project, "agent_id": address["agent_id"]}
        try:
            with self.spaces.open(project, writable=True) as db:
                self._create(db, address["agent_id"])
                upgrade(db)
                ready = db.execute("SELECT files FROM assistant_files").fetchone()[0]
                try:
                    if not ready and await add_members(ctx, self.call, agent, FILES):
                        db.execute("UPDATE assistant_files SET files=1")
                except SubjectError as error:
                    _LOG.warning("个人助手文件能力暂不可用 (%s)", error.code)
                shell_ready = await self._prepare_shell(ctx, db, agent)
        except (OSError, sqlite3.Error, SubjectError) as error:
            if request.directory or request.workspace_revision:
                raise SubjectError("WORKSPACE_UNAVAILABLE", "无法准备工作区") from error
            _LOG.warning("助手文件暂不可用 (%s)", getattr(error, "code", type(error).__name__))
            return
        branch = address["branch_id"]
        with self.spaces.open(project, writable=True) as db, transaction(db):
            current = selection(db, branch)
            previous = db.execute(
                "SELECT * FROM file_requests WHERE request_id=?", (request.client_request_id,)
            ).fetchone()
            if request.directory and not previous:
                choose(self.spaces, db, branch, 0, request.directory)
            elif current["revision"] != (
                previous["chat_revision"] if previous else request.workspace_revision
            ):
                raise SubjectError("REVISION_CONFLICT", "工作区已切换，请核对后发送")
            if current["access"] == "off":
                return
            try:
                row, _ = resolve_mount(self.spaces, db, branch)
            except SubjectError:
                if current["path"] or request.directory:
                    raise SubjectError("WORKSPACE_UNAVAILABLE", "本对话选择的目录不可用")
                return
            values = (
                request.client_request_id,
                branch,
                row["workspace_id"],
                row["mount_revision"],
                row["file_revision"],
                row["chat_revision"],
            )
            if previous and tuple(previous) != values:
                raise SubjectError("REVISION_CONFLICT", "原请求的文件权限已变更")
            db.execute("INSERT OR IGNORE INTO file_requests VALUES(?,?,?,?,?,?)", values)
            if shell_ready and not previous:
                db.execute("INSERT INTO shell_requests VALUES(?)", (request.client_request_id,))
                if _shell_registered(db, current=True):
                    db.execute(
                        "INSERT INTO workspace_shell_requests VALUES(?)",
                        (request.client_request_id,),
                    )

    def stage_attachments(self, address: dict, request: PersonalChatSendInputDTO) -> None:
        """在模型与收件人就绪后按本次投递授权复制选中的成品。"""
        project = address["project_id"]
        with self.spaces.open(project, writable=True) as db, transaction(db):
            scope = personal_attachments.attachment_scope(
                self.spaces, db, address["branch_id"], request.client_request_id
            )
            if scope:
                personal_attachments.stage(
                    self.db, scope, project, address["room_id"], request.attachment_ids
                )

    def attachment_path(
        self, project: str, room: str, delivery: str, item: Attachment
    ) -> str | None:
        """仅为本私聊已登记的模型投递提供相对路径。"""
        origin = self.db.execute(
            """SELECT t.branch_id,t.client_request_id FROM room_turns t
              JOIN personal_chats c ON c.room_id=t.room_id AND c.branch_id=t.branch_id
              JOIN rooms r ON r.room_id=t.room_id JOIN personal_assistant a ON a.project_id=r.project_id
              JOIN personal_sends s ON s.chat_id=c.chat_id AND s.request_id=t.client_request_id
              WHERE r.project_id=? AND r.archived=0 AND c.bound=1 AND a.agent_id=t.agent_id
                AND t.room_id=? AND t.delivery_id=?""",
            (project, room, delivery),
        ).fetchone()
        if origin:
            try:
                with self.spaces.open(project) as db:
                    scope = personal_attachments.attachment_scope(self.spaces, db, *origin)
                    if scope:
                        return personal_attachments.existing_path(scope, item)
            except SubjectError, CoreError, OSError, sqlite3.Error:
                return None
        return None

    def workspaces(
        self, project: str | None, branch: str | None, request: PersonalChatWorkspacesInputDTO
    ) -> PersonalChatWorkspacesOutputDTO:
        """批量读取侧栏归属，并按需列举本机可见子目录。查询和草稿检查均不登记目录。"""
        page = group_page(self.db, self.spaces, project, branch, request)
        if request.browse is None:
            return page
        browse_dir, browse_parent, browse_entries = browse_directory(self.spaces, request.browse)
        return replace(
            page,
            browse_dir=browse_dir,
            browse_parent=browse_parent,
            browse_entries=browse_entries,
        )

    def register(self, project: str, request: PersonalChatSwitchInputDTO) -> ChatWorkspace:
        """只登记新对话的默认选择，不改已有分支或助手的权限。"""
        with self.spaces.open(project, writable=True) as db, transaction(db):
            return register_folder(self.spaces, db, self.root, request)

    async def switch(self, address: dict, request: PersonalChatSwitchInputDTO) -> ChatWorkspace:
        """核对同一分支的原修订，再更新对话范围。"""
        with self.spaces.open(address["project_id"], writable=True) as db:
            upgrade(db)
            with transaction(db):
                result = choose(
                    self.spaces,
                    db,
                    address["branch_id"],
                    request.expected_revision,
                    request.directory,
                    request.revoke,
                )

        if request.revoke and self.shell is not None:
            await self.shell.stop_branch(
                address["project_id"], address["agent_id"], address["branch_id"]
            )
        return result

    def inherit_branch(self, project: str, source_branch: str, target_branch: str) -> None:
        """分叉出的新分支继承来源分支已选的工作目录配置（修订号从 0 起步）。"""
        if not self.enabled:
            return
        try:
            with self.spaces.open(project, writable=True) as db:
                upgrade(db)
                if db.execute("PRAGMA user_version").fetchone()[0] != 6:
                    return
                row = db.execute(
                    "SELECT workspace_id,path,access FROM chat_workspaces WHERE branch_id=?",
                    (source_branch,),
                ).fetchone()
                if row is not None:
                    with transaction(db):
                        db.execute(
                            """INSERT OR IGNORE INTO chat_workspaces(branch_id,workspace_id,path,access,revision)
                               VALUES(?,?,?,?,0)""",
                            (target_branch, row["workspace_id"], row["path"], row["access"]),
                        )
        except (OSError, sqlite3.Error, SubjectError):
            pass

    def shell_scope(self, call: HostCall, project: str) -> Scope:
        """只向这次命令提供当前投递的单个目录，不继承项目显式根。"""
        if call.ref not in SHELLS or self.shell_unavailable is not None:
            raise SubjectError("SANDBOX_UNAVAILABLE", self.shell_unavailable or "私聊未开放此操作")
        files = self._scope(call, project)
        working = None if call.ref == SHELL else call.arguments.get("working_dir")
        if working is not None and (not isinstance(working, str) or not working):
            raise SubjectError("INVALID_ARGUMENT", "单次工作目录无效")
        requested = files.cwd / (working or ".")
        if not requested.is_relative_to(files.cwd) or ".." in requested.parts:
            raise SubjectError("ACCESS_DENIED", "命令工作目录超出本次授权")
        cwd = self.spaces.location(str(requested))
        if not cwd.is_relative_to(files.cwd):
            raise SubjectError("ACCESS_DENIED", "命令工作目录超出本次授权")
        return Scope(
            cwd,
            files.read,
            files.write,
            files.excluded,
            files.workspace[1],
            files.read_only,
            False,
            personal_grant=(*files.workspace, call.address.delivery_id, call.address.turn_id),
        )

    def _scope(self, call: HostCall, project: str) -> WorkspaceFileScope:
        address = call.address
        if not self.enabled or (
            call.ref not in SHELLS
            and (call.ref.package, call.ref.version, call.ref.member) not in FILES
        ):
            raise SubjectError("ACCESS_DENIED", "私聊未开放此操作")
        origin = self.db.execute(
            """SELECT t.client_request_id FROM room_turns t
              JOIN personal_chats c ON c.room_id=t.room_id AND c.branch_id=t.branch_id
              JOIN rooms r ON r.room_id=t.room_id JOIN personal_assistant a ON a.project_id=r.project_id
              JOIN personal_sends s ON s.chat_id=c.chat_id AND s.request_id=t.client_request_id
              JOIN room_members m ON m.room_id=r.room_id AND m.agent_id=t.agent_id
                AND m.active=1 AND m.default_branch_id=t.branch_id
              WHERE r.project_id=? AND r.archived=0 AND c.bound=1 AND a.agent_id=t.agent_id
              AND t.agent_id=? AND t.branch_id=? AND t.room_id=? AND t.delivery_id=?
              AND (t.turn_id IS NULL OR t.turn_id=?)""",
            (
                project,
                address.agent_id,
                address.branch_id,
                address.room_id,
                address.delivery_id,
                address.turn_id,
            ),
        ).fetchone()
        if not origin:
            raise SubjectError("ACCESS_DENIED", "无法确认私聊投递")
        with self.spaces.open(project, writable=True) as db:
            mount, limits = resolve_mount(self.spaces, db, address.branch_id)
            key = mount["workspace_id"]
            revision = mount["mount_revision"]
            if not db.execute(
                """SELECT 1 FROM file_requests WHERE request_id=? AND branch_id=?
                       AND workspace_id=? AND revision=? AND policy_revision=? AND chat_revision=?""",
                (
                    origin[0],
                    address.branch_id,
                    key,
                    revision,
                    mount["file_revision"],
                    mount["chat_revision"],
                ),
            ).fetchone():
                raise SubjectError("ACCESS_DENIED", "本次投递的工作区授权已失效")
            if call.ref in SHELLS and not (
                _shell_registered(db)
                and db.execute(
                    "SELECT 1 FROM shell_requests WHERE request_id=?", (origin[0],)
                ).fetchone()
            ):
                raise SubjectError("ACCESS_DENIED", "本次投递未登记命令权限")
            if call.ref == SHELL and not (
                _shell_registered(db, current=True)
                and db.execute(
                    "SELECT 1 FROM workspace_shell_requests WHERE request_id=?", (origin[0],)
                ).fetchone()
            ):
                raise SubjectError("ACCESS_DENIED", "原投递没有工作区命令权限")
            path = Path(mount["path"])
            read_only = readonly(mount, limits)
            return WorkspaceFileScope(
                path,
                (path,),
                () if read_only else (path,),
                (call.caller_domain_id, project, address.agent_id, address.instance_id),
                (
                    project,
                    key,
                    address.agent_id,
                    address.branch_id,
                    call.ref.version,
                    str(revision),
                    str(limits.policy_revision),
                    str(mount["chat_revision"]),
                ),
                read_only,
                bool(mount["direct_create"]),
                excluded=limits.excluded,
            )

    def plan(self, call: HostCall, project: str) -> dict:
        """只允许对原调用试算，已有文件与创建目录继续走人工确认。"""
        return file_write(self._scope(call, project), call.arguments, ruling=True).value

    async def invoke(self, call: HostCall, project: str) -> dict:
        """按本次权限读写，并为已成功的文件写入记录可重新验证的证据。"""
        scope = self._scope(call, project)
        if call.ref in READS and call.approval is None:
            value = await asyncio.to_thread(
                read, scope, call.ref.member, call.arguments, paged=call.ref in PAGED_READS
            )
            call.authorize()
            if self._scope(call, project) != scope:
                raise SubjectError("ACCESS_DENIED", "读取期间文件权限已改变")
            return value
        approval = call.approval
        if call.ref not in REQUEST_WRITES or approval is None:
            raise SubjectError("ACCESS_DENIED", "本次写入未获授权")
        plan = (
            approval
            if isinstance(approval, DirectPlan)
            else (approval.plan_id, approval.expires_at)
        )
        receipt = file_write(scope, call.arguments, approval=plan)
        if receipt.reported_effect != "EFFECT_OCCURRED":
            raise ProviderFault("TOOL_EFFECT_UNKNOWN", "无法核定文件写入效果")
        try:
            address = call.address
            source = (
                f"{address.delivery_id}:{address.turn_id}:{address.model_step}:{address.position}"
            )
            file_id = hashlib.sha256(source.encode()).hexdigest()[:32]
            name = str(Path(receipt.value["file_path"]).relative_to(scope.cwd))
            data = call.arguments["content"].encode(call.arguments.get("encoding", "utf-8"))
            with self.spaces.open(project, writable=True) as db:
                db.execute(
                    """INSERT INTO artifacts(file_id,branch_id,delivery_id,workspace_id,name,size,digest)
                           VALUES(?,?,?,?,?,?,?) ON CONFLICT(file_id) DO NOTHING""",
                    (
                        file_id,
                        call.address.branch_id,
                        call.address.delivery_id,
                        scope.workspace[1],
                        name,
                        len(data),
                        hashlib.sha256(data).hexdigest(),
                    ),
                )
        except (OSError, sqlite3.Error, ValueError) as error:
            raise ProviderFault(
                "STORAGE_UNAVAILABLE", "文件已写入，无法保存成果索引", effect="EFFECT_OCCURRED"
            ) from error
        return receipt.value

    def files(self, request: PersonalChatFilesInputDTO) -> ArtifactPage:
        """限原对话回执查询。读取每一块都复核路径、授权与完整内容摘要。"""
        row = self.db.execute(
            """SELECT r.project_id,c.branch_id FROM personal_chats c
            JOIN rooms r USING(room_id) JOIN personal_assistant a ON r.project_id=a.project_id
            WHERE c.chat_id=? AND c.bound=1""",
            (resource_id(request.chat_id),),
        ).fetchone()
        if not row:
            raise SubjectError("NOT_FOUND", "没有此对话")
        if (
            request.before is not None
            and (request.file_id is not None or not 0 < request.before < 2**63)
            or request.file_id is None
            and request.offset != 0
        ):
            raise SubjectError("INVALID_ARGUMENT", "无效游标")
        with self.spaces.open(row[0]) as db:
            try:
                mount, limits = resolve_mount(self.spaces, db, row[1])
            except SubjectError:
                if request.file_id is not None:
                    raise
                return ArtifactPage(None, (), shell_unavailable=self.shell_unavailable)
            rows = db.execute(
                """SELECT f.*,m.name AS workspace FROM artifacts f LEFT JOIN mounts m USING(workspace_id) WHERE branch_id=?
                AND (? IS NULL OR file_id=?) AND (? IS NULL OR seq<?) ORDER BY seq DESC LIMIT 21""",
                (
                    row[1],
                    request.file_id,
                    request.file_id,
                    request.before,
                    request.before,
                ),
            ).fetchall()
            items = tuple(
                Artifact(
                    r["file_id"],
                    r["delivery_id"],
                    r["name"],
                    r["size"],
                    r["workspace"] or "已解除的目录",
                    r["workspace_id"] == mount["workspace_id"],
                )
                for r in rows[:20]
            )
            if request.file_id is None:
                return ArtifactPage(
                    mount["name"],
                    items,
                    rows[19]["seq"] if len(rows) > 20 else None,
                    shell_unavailable=self.shell_unavailable,
                    shell_backend=self.shell_backend,
                )
            if not rows:
                raise SubjectError("NOT_FOUND", "没有此文件回执")
            record = rows[0]
            if not items[0].current:
                raise SubjectError("ACCESS_DENIED", "请先切回原工作区")
            root = Path(mount["path"])
            target = root / record["name"]
            if any(target.is_relative_to(p) for p in limits.excluded):
                raise SubjectError("ACCESS_DENIED", "该文件位于受保护目录")
            try:
                *parents, name = fs_paths.parts(root, str(target), file=True)
                with fs_paths.directory(root, tuple(parents)) as fd:
                    content = fs_paths.read(fd, name, reject_aliases=True)
            except (CoreError, OSError) as error:
                raise SubjectError("WORKSPACE_PLAN_CHANGED", "文件不可用或已变更") from error
            if hashlib.sha256(content).hexdigest() != record["digest"]:
                raise SubjectError("WORKSPACE_PLAN_CHANGED", "文件内容已变化，请打开最新成果")
            if not 0 <= request.offset <= len(content):
                raise SubjectError("INVALID_ARGUMENT", "无效的文件位置")
            block = content[request.offset : request.offset + 16384]
            end = request.offset + len(block)
            return ArtifactPage(
                mount["name"],
                items,
                data=base64.b64encode(block).decode("ascii"),
                next_offset=end if end < len(content) else None,
                shell_unavailable=self.shell_unavailable,
                shell_backend=self.shell_backend,
            )
