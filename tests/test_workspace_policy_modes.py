"""工作区多选、权限降级、旧库兼容及文件与 Shell 的范围隔离。"""

from dataclasses import asdict
from time import time
from uuid import uuid4

import pytest
from ghrah.legacy.agents.entity.tool_approval import DirectPlan
from ghrah.legacy.errors import CoreError
from ghrah_kernel.provider import ProviderFault

from ghrah_subject.projects import Projects
from ghrah_subject.storage import SubjectError, open_database
from ghrah_subject.workspace_effects import WorkspaceEffects
from ghrah_subject.workspace_host import WorkspaceHost
from ghrah_subject.workspace_runs import WorkspaceRuns
from ghrah_subject.workspaces import Workspaces


class Setup:
    def __init__(self, db, base):
        self.project = Projects(db).create("user", request_id="p", name="项目").value["project_id"]
        self.agent = {"project_id": self.project, "agent_id": uuid4().hex}
        self.identity = dict(self.agent, instance_id=uuid4().hex)
        self.base = base
        self.mounts = Workspaces(db, protected=[str(base / "private")])
        self.runs = WorkspaceRuns(self.mounts, can_attach=True)
        self.effects = WorkspaceEffects(self.runs)
        self.ids = {}
        for folder in ("a", "b", "c", "locked", "private"):
            path = base / folder
            path.mkdir(parents=True)
            (path / "note").write_text(f"{folder} row 1\n{folder} row 2")
            if folder != "private":
                self.attach(folder)

    def attach(self, folder):
        self.ids[folder] = self.mounts.attach(
            "user",
            project_id=self.project,
            request_id=uuid4().hex,
            name=folder,
            path=str(self.base / folder),
            read_only=folder == "locked",
            expected_revision=self.revision,
        ).value["workspace_id"]

    @property
    def revision(self):
        return self.runs.get(**self.agent)["revision"]

    def configure(self, mode="workspace_write", *, items=None, cwd=None, **kw):
        if items is None:
            items = {"a": "inherit", "b": "inherit"}
        policy = {
            "mode": mode,
            "workspaces": [
                {"workspace_id": self.ids[name], "access": role} for name, role in items.items()
            ],
        }
        return self.runs.configure(
            **self.agent,
            override={"workspace_id": self.ids[cwd]} if cwd else None,
            expected_revision=self.revision,
            file_policy=policy,
            **kw,
        )

    def start(self):
        self.effects.prepare("core", **self.identity)

    def read(self, folder):
        return self.effects.read_file_tool(
            "core",
            **self.identity,
            member="read_file",
            arguments={"file_path": str(self.base / folder / "note")},
        )

    def args(self, folder, name="output"):
        return dict(
            self.identity,
            arguments={"file_path": str(self.base / folder / name), "content": "saved"},
        )

    def plan(self, folder):
        return self.effects.file_write_ruling("core", **self.args(folder))

    def write(self, folder, plan):
        return self.effects.file_write_execute(
            "core", **self.args(folder), plan_id=plan["plan_id"], expires_at=int(time()) + 60
        )

    def schema(self):
        with self.mounts.open(self.project) as db:
            return db.execute("PRAGMA user_version").fetchone()[0]


@pytest.fixture
def setup(tmp_path):
    with open_database(tmp_path / "db/agent.db") as db:
        yield Setup(db, tmp_path / "data")


def test_unrecognized_saved_mode_does_not_enable_outside_reads(setup):
    setup.configure("workspace_read")
    setup.start()
    with setup.mounts.open(setup.project, writable=True) as db:
        db.execute("UPDATE agents SET file_policy = replace(file_policy, 'workspace_read', '???')")
    with pytest.raises(SubjectError, match="已保存的文件权限无效"):
        setup.runs.scope("core", **setup.identity, files=True)


def test_private_database_sidecars_are_out_of_scope(setup):
    database = setup.base / "config.db"
    setup.mounts.protected += (database,)
    setup.configure("full_access")
    setup.start()
    scope = setup.runs.scope("core", **setup.identity, files=True)
    for suffix in ("-wal", "-shm", "-journal"):
        assert database.with_name(database.name + suffix) in scope.excluded


@pytest.mark.parametrize(
    ("mode", "readable", "writable"),
    [
        ("workspace_read", {"a", "b"}, set()),
        ("read_only", {"a", "b", "c", "locked"}, set()),
        ("workspace_write", {"a", "b", "c", "locked"}, {"a", "b"}),
        ("full_access", {"a", "b", "c", "locked"}, {"a", "b", "c"}),
    ],
)
def test_effective_permissions_apply_to_actual_files(setup, mode, readable, writable):
    s = setup
    value = s.configure(mode).value
    assert value["override"] == {"workspace_id": s.ids["a"], "subpath": "."}
    assert value["can_attach"] and value["file_members"] == [
        asdict(ref) for ref in WorkspaceHost(s.effects, None).describe().refs
    ]
    assert not s.configure(mode).changed
    s.start()
    for folder in [*s.ids, "private"]:
        if folder in readable:
            assert s.read(folder)["content"].startswith(folder)
        else:
            with pytest.raises(CoreError) as denied:
                s.read(folder)
            assert denied.value.code == "ACCESS_DENIED"
        path = s.base / folder / "output"
        if folder in writable:
            result = s.plan(folder)
            assert result["requestable"] and not path.exists()
            assert s.write(folder, result["plan"]).reported_effect == "EFFECT_OCCURRED"
            assert path.read_text() == "saved"
        else:
            with pytest.raises(ProviderFault) as denied:
                s.plan(folder)
            assert (denied.value.code, denied.value.effect) == ("ACCESS_DENIED", "NO_EFFECT")
            assert not path.exists()
    with pytest.raises(SubjectError, match="读根"):
        s.runs.scope("core", **s.identity)


def test_target_mount_controls_direct_create_and_removal_is_not_denial(setup):
    s = setup
    s.mounts.update(
        project_id=s.project,
        workspace_id=s.ids["b"],
        expected_revision=s.revision,
        name="报告",
        direct_create=True,
    )
    s.configure()
    s.start()
    assert s.plan("a")["requestable"]
    direct = s.plan("b")
    assert direct["decision"] == "ALLOW"
    s.effects.file_create_direct("core", **s.args("b"), plan=DirectPlan(direct["plan_id"]))
    assert (s.base / "b/output").read_text() == "saved"
    s.configure(items={"a": "inherit"})
    assert s.read("b")["content"].startswith("b")
    with pytest.raises(ProviderFault):
        s.plan("b")
    s.configure("full_access", items={"a": "inherit", "b": "deny", "c": "read"})
    with pytest.raises(CoreError):
        s.read("b")
    assert s.read("c")["content"].startswith("c")
    with pytest.raises(ProviderFault):
        s.plan("c")
    listed = s.effects.read_file_tool(
        "core", **s.identity, member="list_directory", arguments={"dir_path": str(s.base)}
    )
    assert {e["name"] for e in listed["entries"]} == {"a", "c", "locked"}
    assert listed["total_entries"] == 3


async def test_recheck_after_downgrade_and_restore(setup):
    s = setup
    s.configure()
    s.start()
    plan = s.plan("b")["plan"]

    async def page(**options):
        return await s.effects.read_file_page(
            "core",
            **s.identity,
            member="read_file",
            paged=True,
            arguments={"file_path": str(s.base / "c/note"), "limit": 1, **options},
        )

    cursor = (await page())["next_cursor"]
    s.configure("workspace_read")
    with pytest.raises(ProviderFault) as denied:
        s.write("b", plan)
    assert denied.value.code == "ACCESS_DENIED"
    with pytest.raises(CoreError) as denied:
        await page(cursor=cursor)
    assert denied.value.code == "ACCESS_DENIED"
    s.configure()
    with pytest.raises(ProviderFault) as changed:
        s.write("b", plan)
    assert changed.value.code == "WORKSPACE_PLAN_CHANGED"
    with pytest.raises(CoreError) as changed:
        await page(cursor=cursor)
    assert changed.value.code == "WORKSPACE_CURSOR_STALE"
    assert not (s.base / "b/output").exists()


def test_legacy_preserves_shell_and_rejects_stale_edits(setup):
    s = setup
    path = str(s.base / "a")
    old = dict(s.agent, override=None, read_roots=[path], write_roots=[])
    before = s.runs.configure(**old, expected_revision=s.revision).value
    s.start()
    assert s.schema() == 3 and before["file_policy"] is None
    shell = s.runs.scope("core", **s.identity)
    with pytest.raises(CoreError):
        s.read("c")
    with pytest.raises(SubjectError):
        s.configure("unknown")
    assert s.schema() == 3 and before["revision"] == s.revision
    saved = s.configure("full_access").value
    assert s.schema() == 4 and saved["read_roots"] == [path] and saved["write_roots"] == []
    assert s.runs.scope("core", **s.identity) == shell
    assert WorkspaceRuns(s.mounts).get(**s.agent)["file_policy"] == saved["file_policy"]
    for revision in (before["revision"], s.revision):
        with pytest.raises(SubjectError) as conflict:
            s.runs.configure(**old, expected_revision=revision)
        assert conflict.value.code == "REVISION_CONFLICT"
    assert s.revision == saved["revision"]
    s.configure(items={})
    with pytest.raises(SubjectError):
        s.read("a")


def test_detach_rebind_and_invalid_mount_never_fall_back_to_outside(setup):
    s = setup
    s.configure("full_access")
    s.start()
    s.mounts.detach(
        project_id=s.project,
        workspace_id=s.ids["b"],
        expected_revision=s.revision,
        replacement_id=None,
    )
    with pytest.raises(CoreError):
        s.read("b")
    s.attach("b")
    with pytest.raises(CoreError):
        s.read("b")
    s.configure("full_access")
    assert s.read("b")["content"].startswith("b")
    (s.base / "b").rename(s.base / "moved")
    (s.base / "b").mkdir()
    (s.base / "b/note").write_text("new")
    with pytest.raises(CoreError):
        s.read("b")
    with pytest.raises(ProviderFault):
        s.plan("b")


def test_new_cwd_requires_rebind_and_invalid_configuration_is_atomic(setup):
    s = setup
    saved = s.configure().value
    s.start()
    for policy in (
        {"mode": "read_only", "workspaces": [{"workspace_id": uuid4().hex, "access": "inherit"}]},
        {"mode": "read_only", "workspaces": saved["file_policy"]["workspaces"] * 2},
        {"mode": "workspace_write", "workspaces": [], "unknown": True},
    ):
        with pytest.raises(SubjectError):
            s.runs.configure(
                **s.agent, override=None, expected_revision=s.revision, file_policy=policy
            )
        assert s.revision == saved["revision"]
    changed = s.configure(cwd="b", items={"b": "inherit"}).value
    assert changed["current"] == str(s.base / "a") and changed["next_start"] == str(s.base / "b")
    with pytest.raises(SubjectError):
        s.read("a")
    s.runs.stop("core", **s.identity)
    s.start()
    assert s.runs.get(**s.agent)["current"] == str(s.base / "b")
