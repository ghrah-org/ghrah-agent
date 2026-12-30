"""Project 管理的版本化 SQLite 存储与写入回执。"""

import json
import os
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import ExitStack, closing, contextmanager
from pathlib import Path
from tempfile import mkstemp

from ghrah.legacy.persistence.file_lock import file_lock

from .results import SubjectError, Write

APPLICATION_ID = 0x4748504A
SCHEMA_VERSION = 16
PERSONAL_SCHEMA = """
CREATE TABLE personal_assistant (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    seed TEXT NOT NULL,
    project_id TEXT REFERENCES projects(project_id),
    template_id TEXT,
    agent_id TEXT REFERENCES project_agents(agent_id),
    started INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE personal_chats (
    chat_id TEXT PRIMARY KEY,
    first_request TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    room_id TEXT UNIQUE REFERENCES rooms(room_id),
    branch_id TEXT UNIQUE,
    bound INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE personal_sends (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT UNIQUE NOT NULL,
    chat_id TEXT NOT NULL REFERENCES personal_chats(chat_id),
    fingerprint TEXT NOT NULL
);
CREATE INDEX personal_sends_by_chat ON personal_sends(chat_id,seq);
"""


SCHEMA = """
CREATE TABLE projects (
    project_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    revision INTEGER NOT NULL DEFAULT 0,
    workspace_revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE rooms (
    room_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(project_id),
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX rooms_by_project ON rooms (project_id, room_id);
CREATE TABLE workspaces (
    workspace_id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE
);
CREATE TABLE project_workspaces (
    project_id TEXT NOT NULL REFERENCES projects(project_id),
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id),
    name TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    PRIMARY KEY (project_id, workspace_id)
);
CREATE UNIQUE INDEX default_workspace ON project_workspaces (project_id) WHERE is_default = 1;
CREATE TABLE requests (
    principal TEXT NOT NULL,
    action TEXT NOT NULL,
    request_id TEXT NOT NULL,
    arguments TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (principal, action, request_id)
);
"""

TEMPLATE_SCHEMA = """
CREATE TABLE agent_templates (
    template_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    is_latest INTEGER NOT NULL DEFAULT 1 CHECK (is_latest IN (0, 1)),
    format TEXT NOT NULL,
    metadata TEXT NOT NULL CHECK (json_valid(metadata)),
    model TEXT NOT NULL CHECK (json_valid(model)),
    prompt TEXT NOT NULL CHECK (json_valid(prompt)),
    context_policy TEXT NOT NULL CHECK (json_valid(context_policy)),
    available_members TEXT NOT NULL CHECK (json_valid(available_members)),
    permission_request TEXT NOT NULL CHECK (json_valid(permission_request)),
    path_request TEXT NOT NULL CHECK (json_valid(path_request)),
    reference_count INTEGER NOT NULL DEFAULT 0 CHECK (reference_count >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT,
    PRIMARY KEY (template_id, revision)
);
CREATE UNIQUE INDEX uq_agent_templates_latest
    ON agent_templates (template_id) WHERE is_latest = 1;
CREATE INDEX idx_agent_templates_identity
    ON agent_templates (
        json_extract(metadata, '$.namespace'),
        json_extract(metadata, '$.name')
    );
"""

AGENT_SCHEMA = """
CREATE TABLE project_agents (
    agent_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(project_id),
    template_id TEXT NOT NULL,
    template_revision INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    FOREIGN KEY (template_id, template_revision)
        REFERENCES agent_templates(template_id, revision)
);
CREATE INDEX agents_by_project ON project_agents(project_id, agent_id);
CREATE TABLE agent_creations (
    principal TEXT NOT NULL,
    request_id TEXT NOT NULL,
    input TEXT NOT NULL,
    core_request_id TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL,
    agent_id TEXT REFERENCES project_agents(agent_id),
    PRIMARY KEY (principal, request_id)
);
"""


ROOM_MEMBERS_SCHEMA = """
CREATE TABLE room_turns (
    client_request_id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(room_id),
    agent_id TEXT NOT NULL REFERENCES project_agents(agent_id),
    branch_id TEXT NOT NULL,
    explicit INTEGER NOT NULL CHECK (explicit IN (0, 1)),
    message_id TEXT UNIQUE,
    turn_id TEXT,
    delivery_id TEXT UNIQUE,
    CHECK ((delivery_id IS NULL) = (message_id IS NULL)
           AND (turn_id IS NULL OR delivery_id IS NOT NULL))
);
CREATE TABLE room_members (
    room_id TEXT NOT NULL REFERENCES rooms(room_id),
    agent_id TEXT NOT NULL REFERENCES project_agents(agent_id),
    default_branch_id TEXT NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    PRIMARY KEY (room_id, agent_id)
);
"""


ROOM_ATTACHMENTS_SCHEMA = """
CREATE TABLE room_attachments (
    attachment_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(project_id),
    room_id TEXT NOT NULL REFERENCES rooms(room_id),
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size > 0 AND size = length(content)),
    content BLOB NOT NULL
);
"""

PROJECT_RECOVERY_UPGRADE = """
ALTER TABLE projects ADD COLUMN on_restart TEXT NOT NULL DEFAULT 'resume'
    CHECK (on_restart IN ('resume', 'pause', 'drop'));
"""


AGENT_DELETION_UPGRADE = """
CREATE TABLE agent_deletions (
    agent_id TEXT PRIMARY KEY REFERENCES project_agents(agent_id),
    finished INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1))
);
"""

APPEARANCE_UPGRADE = """
CREATE TABLE instance_appearance (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision INTEGER NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'system' CHECK (mode IN ('system', 'light', 'dark')),
    text_scale INTEGER NOT NULL DEFAULT 100 CHECK (text_scale IN (90, 100, 110, 125)),
    transparency INTEGER NOT NULL DEFAULT 65 CHECK (transparency BETWEEN 0 AND 100),
    image_id TEXT,
    filename TEXT,
    mime TEXT,
    width INTEGER,
    height INTEGER,
    content BLOB
);
INSERT INTO instance_appearance (singleton) VALUES (1);
"""

PROJECT_MEMBERS_SCHEMA = """
CREATE TABLE project_members (
    project_id TEXT NOT NULL REFERENCES projects(project_id),
    user_id TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_by_user ON project_members (user_id, project_id);
"""


V15_SCHEMA = (
    SCHEMA
    + TEMPLATE_SCHEMA
    + AGENT_SCHEMA
    + ROOM_MEMBERS_SCHEMA
    + ROOM_ATTACHMENTS_SCHEMA
    + PROJECT_RECOVERY_UPGRADE
    + AGENT_DELETION_UPGRADE
    + APPEARANCE_UPGRADE
)


def _upgrade_v15(db: sqlite3.Connection, path: Path, version: int) -> None:
    """比对原版表结构，生成一致快照后在单个事务中升级。"""
    with closing(sqlite3.connect(":memory:")) as expected:
        expected.executescript(V15_SCHEMA)
        members = db.execute("SELECT 1 FROM sqlite_schema WHERE name='project_members'").fetchone()
        if members:
            expected.executescript(PROJECT_MEMBERS_SCHEMA)
        shape = "SELECT name, sql FROM sqlite_schema WHERE type='table' ORDER BY name"
        if (
            expected.execute(shape).fetchall() != [tuple(row) for row in db.execute(shape)]
            or db.execute("PRAGMA foreign_key_check").fetchone()
        ):
            raise ValueError("Project 数据库版本不兼容，请为当前版本使用新的数据目录")
    fd, backup = mkstemp(dir=path.parent, prefix=path.name + f".v{version}-", suffix=".bak")
    os.close(fd)
    with closing(sqlite3.connect(backup)) as copy:
        db.backup(copy)
    member_sql = "" if members else PROJECT_MEMBERS_SCHEMA
    db.executescript(
        f"BEGIN IMMEDIATE; {PERSONAL_SCHEMA} {member_sql} PRAGMA user_version = {SCHEMA_VERSION}; COMMIT;"
    )


@contextmanager
def open_database(path: Path) -> Iterator[sqlite3.Connection]:
    """独占打开当前 Subject 数据库，空目录直接初始化。"""
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    with ExitStack() as resources:
        try:
            resources.enter_context(file_lock(path.with_suffix(".lock")))
        except BlockingIOError as exc:
            raise ValueError("Project 数据根已有运行实例") from exc
        with closing(sqlite3.connect(path, isolation_level=None, timeout=0.25)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys = ON")
            owner = db.execute("PRAGMA application_id").fetchone()[0]
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if (owner, version) == (0, 0) and db.execute(
                "SELECT 1 FROM sqlite_schema LIMIT 1"
            ).fetchone() is None:
                db.executescript(
                    f"BEGIN IMMEDIATE; {V15_SCHEMA} {PERSONAL_SCHEMA} {PROJECT_MEMBERS_SCHEMA} "
                    f"PRAGMA application_id = {APPLICATION_ID}; "
                    f"PRAGMA user_version = {SCHEMA_VERSION}; COMMIT;"
                )
            elif owner == APPLICATION_ID and version in (14, 15):
                _upgrade_v15(db, path, version)
            elif (owner, version) != (APPLICATION_ID, SCHEMA_VERSION):
                raise ValueError("Project 数据库版本不兼容，请为当前版本使用新的数据目录")
            if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='project_members'").fetchone():
                db.executescript(f"BEGIN IMMEDIATE; {PROJECT_MEMBERS_SCHEMA} COMMIT;")
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("PRAGMA synchronous = FULL")
            yield db


@contextmanager
def transaction(db: sqlite3.Connection) -> Iterator[None]:
    """提交一个完整的管理操作，失败时回滚。"""
    db.execute("BEGIN IMMEDIATE")
    try:
        yield
        db.commit()
    except BaseException:
        db.rollback()
        raise


def once(
    db: sqlite3.Connection,
    principal: str,
    action: str,
    request_id: str,
    arguments: dict,
    create: Callable[[], dict],
) -> Write:
    """在同一事务内保存一次创建结果及其幂等回执。"""
    key = principal, action, request_id
    payload = json.dumps(arguments, ensure_ascii=False, sort_keys=True)
    with transaction(db):
        previous = db.execute(
            "SELECT arguments, result FROM requests WHERE "
            "(principal, action, request_id) = (?, ?, ?)",
            key,
        ).fetchone()
        if previous is not None:
            if previous["arguments"] != payload:
                raise SubjectError("IDEMPOTENCY_CONFLICT", "请求编号已用于不同输入")
            return Write(json.loads(previous["result"]), False)
        value = create()
        db.execute(
            "INSERT INTO requests VALUES (?, ?, ?, ?, ?)",
            (*key, payload, json.dumps(value, ensure_ascii=False)),
        )
        return Write(value, True)
