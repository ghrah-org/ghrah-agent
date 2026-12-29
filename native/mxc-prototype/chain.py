# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Linux 整链退出对照。外部试验进程只注入故障、核对证据，不代替系统清理。"""

import asyncio
import json
import os
import select
import signal
import subprocess
import sys
import time
import uuid
from collections.abc import Callable
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path

# 单元内用 -I 启动，只从同一原型目录加载对照驱动。
if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import compare

CGROUPS = Path("/sys/fs/cgroup")
CONTROL = "/usr/bin/systemctl"
RUN = "/usr/bin/systemd-run"
CASES = ("normal", "bound-crash", "running-crash", "driver-crash", "stalled")
POLICY = {
    "Type": "exec",
    "ExitType": "main",
    "KillMode": "control-group",
    "KillSignal": "9",
    "SendSIGKILL": "yes",
    "Restart": "no",
    "RemainAfterExit": "no",
    "Delegate": "no",
    "TimeoutStopUSec": "2s",
    "CollectMode": "inactive-or-failed",
}


def _require(ok: bool, reason: str) -> None:
    if not ok:
        raise RuntimeError(reason)


def _publish(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="ascii")
    tmp.replace(path)


async def _worker(case: str, invocation: str) -> None:
    """每个隔离实例只有一个主驱动，控制文件均在合成 Workspace 外。"""
    root = Path.cwd()
    async with asyncio.timeout(3):
        while not (root / "permit").is_file():
            await asyncio.sleep(0.01)
    _require((root / "permit").read_text() == invocation, "调用身份不符")
    compare._supervise_helpers()
    os.environ["GHRAH_HOST_ONLY"] = "synthetic"

    if case in compare.LINUX_MXC:
        visible = await compare._mxc(root, case)
        _publish(root / "observation", {"invocation": invocation, "case": case, "visible": visible})
        return

    async def checkpoint(stage: str, helper: int) -> None:
        if stage != ("bound" if case == "bound-crash" else "running"):
            return
        witness = None
        if case != "normal":
            # 独立会话、无控制管道、无父死信号。它只能由外层整体回收或自行超时。
            sibling = await asyncio.create_subprocess_exec(
                "/bin/sleep",
                "20",
                start_new_session=True,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            witness = sibling.pid
        _publish(
            root / "checkpoint",
            {
                "invocation": invocation,
                "driver": os.getpid(),
                "helper": helper,
                "stage": stage,
                "witness": witness,
            },
        )
        while not (root / "resume").is_file():
            await asyncio.sleep(0.01)

    await compare._mxc(root, "detached-cancel", checkpoint)
    _publish(root / "result", {"invocation": invocation, "state": "cancelled", "cleanup": "reaped"})


def _call(*args: str) -> str:
    completed = subprocess.run(
        args,
        check=False,
        timeout=4,
        text=True,
        stdin=subprocess.DEVNULL,
        capture_output=True,
    )
    _require(
        completed.returncode == 0, f"{Path(args[0]).name} 未能创建或核验用户临时单元，拒绝启动负载"
    )
    return completed.stdout


def _validate(name: str, runtime: int, info: dict[str, str]) -> Path:
    expected = {**POLICY, "Id": name, "RuntimeMaxUSec": f"{runtime}s", "ActiveState": "active"}
    for key, value in expected.items():
        _require(info.get(key) == value, f"无法确认单元属性 {key}")
    group = Path(info.get("ControlGroup", ""))
    _require(group.is_absolute() and ".." not in group.parts and group.name == name, "控制组不符")
    _require(
        int(info.get("MainPID", "0")) > 1 and len(info.get("InvocationID", "")) == 32,
        "单元缺少调用身份",
    )
    return CGROUPS / group.relative_to("/")


def _members(group: Path) -> set[int]:
    return {int(pid) for pid in (group / "cgroup.procs").read_text().split()}


def _removed(group: Path) -> bool:
    # 不将权限错误、读取失败或 cgroup 文件系统丢失视为已清理。
    try:
        group.stat()
    except FileNotFoundError:
        (CGROUPS / "cgroup.controllers").stat()
        return True
    return False


def _reaped(fd: int) -> bool:
    poll = select.poll()
    poll.register(fd, select.POLLIN)
    # 仅 POLLIN 还可能是僵尸进程。必须同时看到内核回收后的 POLLHUP。
    done = select.POLLIN | select.POLLHUP
    return any((mask & done) == done for _, mask in poll.poll(0))


@dataclass
class _Trial:
    root: Path
    invocation: str
    driver: int
    helper: int
    handles: dict[int, int]
    members: Callable[[], set[int]]
    released: Callable[[], bool]

    def _live(self) -> None:
        _require(set(self.handles) <= self.members(), "试验进程已离开本次隔离范围")
        poll = select.poll()
        for fd in self.handles.values():
            poll.register(fd, select.POLLIN)
        _require(not poll.poll(0), "试验进程提前退出")

    def crash(self, case: str) -> None:
        """先冻结指定监督进程，排除一方先行清理的影响。绝不向负载或见证进程发信号。"""
        self._live()
        targets = [self.driver] if case == "driver-crash" else [self.driver, self.helper]
        for pid in targets:
            signal.pidfd_send_signal(self.handles[pid], signal.SIGSTOP)
        deadline = time.monotonic() + 0.5
        for pid in targets:
            while "State:\tT" not in Path(f"/proc/{pid}/status").read_text():
                _require(time.monotonic() < deadline, "监督进程未按时暂停")
                time.sleep(0.005)
        self._live()
        if case not in ("stalled", "launcher-crash"):
            for pid in reversed(targets):
                signal.pidfd_send_signal(self.handles[pid], signal.SIGKILL)

    def complete(self) -> None:
        """只让对照组继续，要求原调用按协议取消并回报清理。"""
        self._live()
        (self.root / "resume").touch(exist_ok=False)
        self.verify("normal")

    def verify(self, case: str) -> None:
        start = time.monotonic()
        deadline = start + (4.5 if case == "stalled" else 2)
        while not self.released() or not all(map(_reaped, self.handles.values())):
            _require(time.monotonic() < deadline, "隔离实例未释放或进程回收未确认，清理状态未知")
            time.sleep(0.01)
        out = self.root / "work/out"
        _require(not (out / "late").exists(), "退出后仍有子进程写入")
        _require((out / "ready").exists() == (case != "bound-crash"), "负载启动状态不符")
        result = self.root / "result"
        if case == "normal":
            _require(
                json.loads(result.read_text())
                == {
                    "invocation": self.invocation,
                    "state": "cancelled",
                    "cleanup": "reaped",
                },
                "正常对照没有收到原调用的唯一回执",
            )
        else:
            _require(not result.exists(), "崩溃后不可补报调用成功")
        elapsed_ms = (time.monotonic() - start) * 1000
        print(
            f"PASS {case} 回收 {len(self.handles)} 个进程，隔离实例已释放，观察耗时 {elapsed_ms:.0f} ms",
            flush=True,
        )


def _launch(root: Path, case: str) -> tuple[Path, str, int]:
    """按调用创建并复核生命周期边界，核验前只允许驱动等候许可。"""
    name = f"ghrah-mxc-{uuid.uuid4().hex}.service"
    runtime = 3 if case == "stalled" else 12
    _call(
        RUN,
        "--user",
        "--quiet",
        "--collect",
        "--service-type=exec",
        f"--unit={name}",
        f"--working-directory={root}",
        f"--setenv=CARGO_TARGET_DIR={compare.TARGET}",
        "--property=ExitType=main",
        "--property=KillMode=control-group",
        "--property=KillSignal=SIGKILL",
        "--property=SendSIGKILL=yes",
        "--property=TimeoutStopSec=2s",
        f"--property=RuntimeMaxSec={runtime}s",
        "--property=Restart=no",
        "--property=Delegate=no",
        "--property=RemainAfterExit=no",
        "--property=StandardOutput=null",
        "--property=StandardError=null",
        "--",
        sys.executable,
        "-I",
        "-B",
        str(Path(__file__).resolve()),
        "--worker",
        case,
    )
    keys = [
        *POLICY,
        "Id",
        "MainPID",
        "ControlGroup",
        "InvocationID",
        "RuntimeMaxUSec",
        "ActiveState",
    ]
    raw = _call(CONTROL, "--user", "show", name, "--property=" + ",".join(keys))
    info = dict(line.split("=", 1) for line in raw.splitlines())
    group = _validate(name, runtime, info)
    driver = int(info["MainPID"])
    _require(_members(group) == {driver}, "主进程未进入独占控制组")
    _require("populated 1" in (group / "cgroup.events").read_text(), "控制组未生效")
    invocation = info["InvocationID"]
    (root / "permit.tmp").write_text(invocation, encoding="ascii")
    (root / "permit.tmp").replace(root / "permit")
    return group, invocation, driver


def _observe(root: Path, case: str) -> bool:
    group, invocation, _ = _launch(root, case)
    deadline = time.monotonic() + 15
    while not _removed(group):
        _require(time.monotonic() < deadline, f"{case} 无法确认控制组清理")
        time.sleep(0.01)
    return _read_observation(root, case, invocation)


def _read_observation(root: Path, case: str, invocation: str) -> bool:
    path = root / "observation"
    _require(path.is_file(), f"{case} 缺少原始观测，执行效果未知")
    observation = json.loads(path.read_text())
    _require(
        observation.get("invocation") == invocation
        and observation.get("case") == case
        and type(observation.get("visible")) is bool,
        "调用观测不匹配",
    )
    return observation["visible"]


async def _managed(root: Path, case: str) -> bool:
    return await asyncio.to_thread(_observe, root, case)


async def _matrix() -> None:
    for case in compare.LINUX_MXC:
        await compare._check("mxc", case, _managed)
        print(f"PASS managed/{case}", flush=True)


def _start(stack: ExitStack, case: str) -> _Trial:
    root = stack.enter_context(compare._fixture("detached-cancel"))
    group, invocation, driver = _launch(root, case)
    deadline = time.monotonic() + 2
    while not (root / "checkpoint").exists():
        _require(group.is_dir() and time.monotonic() < deadline, "未达到指定的故障注入时点")
        time.sleep(0.01)
    point = json.loads((root / "checkpoint").read_text())
    _require(point["invocation"] == invocation and point["driver"] == driver, "调用身份改变")
    _require(point["stage"] == ("bound" if case == "bound-crash" else "running"), "时点错误")
    helper = point["helper"]
    members = _members(group)
    _require(helper != driver and {driver, helper} <= members, "监督进程不在同一控制组")
    if case != "normal":
        witness = point["witness"]
        _require(witness in members and os.getsid(witness) == witness, "独立见证进程未就绪")
    handles = {}
    for pid in members:
        handles[pid] = os.pidfd_open(pid)
        stack.callback(os.close, handles[pid])
    trial = _Trial(
        root, invocation, driver, helper, handles, lambda: _members(group), lambda: _removed(group)
    )
    trial._live()
    return trial


def _check() -> None:
    _require(
        sys.platform == "linux" and (CGROUPS / "cgroup.controllers").is_file(),
        "需要 Linux cgroup v2",
    )
    _require(compare.HELPER.is_file(), "请先在原型目录构建锁定的辅助程序")
    asyncio.run(_matrix())
    _faults()


def _faults() -> None:
    for case in CASES[1:]:
        with ExitStack() as stack:
            # 同时保留另一棵真实进程树，验证故障清理没有波及相邻调用。
            neighbor = _start(stack, "normal") if case == "running-crash" else None
            trial = _start(stack, case)
            trial.crash(case)
            trial.verify(case)
            if neighbor:
                _require(neighbor.handles.keys().isdisjoint(trial.handles), "两个调用存在相同进程")
                neighbor.complete()


if __name__ == "__main__":
    if (
        len(sys.argv) == 3
        and sys.argv[1] == "--worker"
        and sys.argv[2] in CASES + compare.LINUX_MXC
    ):
        asyncio.run(_worker(sys.argv[2], os.environ["INVOCATION_ID"]))
    elif len(sys.argv) == 1:
        try:
            _check()
        except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
            raise SystemExit(f"FAIL {error}") from None
    else:
        raise SystemExit("仅支持内置 Linux 整链退出测试")
