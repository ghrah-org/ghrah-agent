# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Linux 合成对照。每次调用独占 PID 命名空间，可显式追加用户级临时单元。"""

import asyncio
import ctypes
import json
import os
import signal
import subprocess
import sys
import time
import uuid
from contextlib import ExitStack, suppress
from dataclasses import dataclass
from pathlib import Path

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import chain
import compare
import systemd_unit
from chain import _require

UNSHARE = "/usr/bin/unshare"
CASES = (*chain.CASES, "launcher-crash")


def _launch(case: str) -> None:
    # alarm 跨 exec 保留，不传给 fork 出的 PID 1。只负责外层失联或内层停止调度。
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
    signal.alarm(3 if case == "stalled" else 12)
    # 两种启动方式只把同一组已知字段传给私有 PID 1。
    env = {
        name: os.environ[name]
        for name in ("PATH", "LANG", "CARGO_TARGET_DIR", "OUTER_UID", "OUTER_NS", "TRIAL_ID")
    }
    if "INVOCATION_ID" in os.environ:
        env["INVOCATION_ID"] = os.environ["INVOCATION_ID"]
    os.execve(
        UNSHARE,
        [
            UNSHARE,
            "--map-current-user",
            "--pid",
            "--fork",
            "--kill-child=KILL",
            "--mount-proc",
            "--",
            sys.executable,
            "-I",
            "-B",
            str(Path(__file__).resolve()),
            "--init",
            case,
        ],
        env,
    )


def _check_init() -> None:
    _require(os.getpid() == 1 and os.readlink("/proc/self") == "1", "缺少私有 PID 1 或 procfs")
    _require(os.getuid() == int(os.environ["OUTER_UID"]) != 0, "需要普通用户的同值映射")
    _require(os.readlink("/proc/self/ns/pid") != os.environ["OUTER_NS"], "未隔离 PID 命名空间")
    death = ctypes.c_int()
    pr_get_pdeathsig = 2
    result = ctypes.CDLL(None).prctl(pr_get_pdeathsig, ctypes.byref(death), 0, 0, 0)
    _require(result == 0 and death.value == signal.SIGKILL, "未设置启动器退出时的终止信号")
    status = Path("/proc/self/status").read_text().splitlines()
    capabilities = next(line.split()[1] for line in status if line.startswith("CapEff:"))
    _require(int(capabilities, 16) == 0, "隔离驱动仍持有有效能力")


def _init(case: str) -> None:
    _check_init()
    signal.signal(signal.SIGCHLD, lambda *_: None)
    token = os.environ["TRIAL_ID"]
    chain._publish(
        Path("init-ready"),
        {
            "invocation": token,
            "unit": os.environ.get("INVOCATION_ID"),
        },
    )
    asyncio.run(chain._worker(case, token))


def _children(pid: int) -> set[int]:
    children = set()
    for task in Path(f"/proc/{pid}/task").iterdir():
        try:
            children.update(map(int, (task / "children").read_text().split()))
        except FileNotFoundError:
            continue
    return children


def _tree(pid: int) -> set[int]:
    # 仅枚举本次启动器之下的测试进程。退出判定使用预先打开的 pidfd。
    found = set()
    pending = [pid]
    while pending:
        child = pending.pop()
        found.add(child)
        pending.extend(_children(child) - found)
    return found


def _ids(pid: int) -> list[int]:
    status = Path(f"/proc/{pid}/status").read_text().splitlines()
    ids = next((line.split()[1:] for line in status if line.startswith("NSpid:")), [])
    _require(len(ids) == 2 and int(ids[0]) == pid, "缺少可验证的内外 PID 映射")
    return list(map(int, ids))


def _await_file(process: subprocess.Popen, path: Path) -> dict:
    deadline = time.monotonic() + 2
    while not path.is_file():
        _require(process.poll() is None, f"启动器已退出，未取得 {path.name}")
        _require(time.monotonic() < deadline, f"等待 {path.name} 超时")
        time.sleep(0.01)
    return json.loads(path.read_text())


@dataclass
class _Invocation:
    process: subprocess.Popen
    token: str
    launcher: int
    driver: int
    launcher_fd: int
    driver_fd: int
    group: Path | None

    def members(self) -> set[int]:
        """增强模式同时要求命名空间进程归属本次独占控制组。"""
        tree = _tree(self.launcher)
        if self.group is not None:
            _require(systemd_unit._members(self.group) == tree, "控制组与本次进程树不一致")
        return tree

    def released(self) -> bool:
        """所有模式都核对启动器与 PID 1 回收，额外的控制组必须同时消失。"""
        return (
            self.process.poll() is not None
            and chain._reaped(self.launcher_fd)
            and chain._reaped(self.driver_fd)
            and (self.group is None or systemd_unit._removed(self.group))
        )


def _pin(stack: ExitStack, pid: int) -> int:
    fd = os.pidfd_open(pid)
    stack.callback(os.close, fd)
    return fd


def _start(stack: ExitStack, root: Path, case: str, *, enhanced: bool = False) -> _Invocation:
    _require(os.getuid() != 0, "需要普通用户")
    token = uuid.uuid4().hex
    env = {
        "PATH": "/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "CARGO_TARGET_DIR": str(compare.TARGET),
        "OUTER_UID": str(os.getuid()),
        "OUTER_NS": os.readlink("/proc/self/ns/pid"),
        "TRIAL_ID": token,
    }
    command = [sys.executable, "-I", "-B", str(Path(__file__).resolve()), "--launch", case]
    unit = None
    if enhanced:
        unit = systemd_unit.Unit(f"ghrah-mxc-{token}.service", 3 if case == "all-stalled" else 15)
        command = unit.command(root, env, command)
    # 启动后不切换方式，不重放。增强模式的 Popen 是等待单元结果的客户端。
    process = subprocess.Popen(
        command, cwd=root, env=None if unit else env, stdin=subprocess.DEVNULL
    )

    def close() -> None:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=2)

    stack.callback(close)
    ready = _await_file(process, root / "init-ready")
    _require(ready.get("invocation") == token, "命名空间调用身份不符")
    launcher, group = unit.verify(ready.get("unit")) if unit else (process.pid, None)
    launcher_fd = _pin(stack, launcher)
    direct = _children(launcher)
    _require(len(direct) == 1, "无法确定唯一的命名空间初始进程")
    driver = direct.pop()
    driver_fd = _pin(stack, driver)
    _require(driver > 1 and _ids(driver)[1:] == [1], "无法确认独立 PID 1")
    run = _Invocation(process, token, launcher, driver, launcher_fd, driver_fd, group)
    _require(run.members() == {launcher, driver}, "放行前存在额外进程")
    _require(process.poll() is None, "启动器在许可前退出")
    if unit:
        # 异常中断时只终止已核实的启动器。关闭等待客户端无法终止单元。
        def stop_launcher() -> None:
            if not chain._reaped(launcher_fd):
                with suppress(ProcessLookupError):
                    signal.pidfd_send_signal(launcher_fd, signal.SIGKILL)

        stack.callback(stop_launcher)
    (root / "permit.tmp").write_text(token, encoding="ascii")
    (root / "permit.tmp").replace(root / "permit")
    return run


def _observe(root: Path, case: str, enhanced: bool) -> bool:
    with ExitStack() as stack:
        run = _start(stack, root, case, enhanced=enhanced)
        _require(run.process.wait(timeout=16) == 0, f"{case} 驱动异常退出，效果未知")
        deadline = time.monotonic() + 1
        while not run.released():
            _require(time.monotonic() < deadline, f"{case} 未确认清理，效果未知")
            time.sleep(0.01)
        return chain._read_observation(root, case, run.token)


async def _managed(root: Path, case: str, *, enhanced: bool = False) -> bool:
    return await asyncio.to_thread(_observe, root, case, enhanced)


async def _matrix(enhanced: bool) -> None:
    label = "pidns+systemd" if enhanced else "pidns"
    for case in compare.LINUX_MXC:
        await compare._check("mxc", case, enhanced=enhanced)
        print(f"PASS {label}/{case}", flush=True)


def _trial(stack: ExitStack, case: str, enhanced: bool) -> tuple[chain._Trial, _Invocation]:
    root = stack.enter_context(compare._fixture("detached-cancel"))
    run = _start(stack, root, case, enhanced=enhanced)
    point = _await_file(run.process, root / "checkpoint")
    _require(point["invocation"] == run.token and point["driver"] == 1, "初始进程身份不符")
    _require(point["stage"] == ("bound" if case == "bound-crash" else "running"), "时点不符")
    # 子命名空间中的 PID 不能直接在宿主上使用。仅从私有 PID 1 的直接子进程中匹配。
    direct = {_ids(pid)[1]: pid for pid in _children(run.driver)}
    _require(point.get("helper") in direct, "无法确认辅助进程身份")
    helper = direct[point["helper"]]
    if case != "normal":
        _require(point.get("witness") in direct, "无法确认见证进程身份")
        witness = direct[point["witness"]]
        _require(os.getsid(witness) == witness, "缺少独立等待进程")
    handles = {run.launcher: run.launcher_fd, run.driver: run.driver_fd}
    for pid in run.members() - handles.keys():
        handles[pid] = _pin(stack, pid)
    trial = chain._Trial(
        root,
        run.token,
        run.driver,
        helper,
        handles,
        run.members,
        run.released,
    )
    trial._live()
    return trial, run


def _faults(enhanced: bool = False) -> None:
    cases = CASES[1:] + (("all-stalled",) if enhanced else ())
    for case in cases:
        with ExitStack() as stack:
            neighbor = _trial(stack, "normal", enhanced)[0] if case == "running-crash" else None
            trial, run = _trial(stack, case, enhanced)
            trial.crash(case, run.launcher)
            if case == "launcher-crash":
                signal.pidfd_send_signal(run.launcher_fd, signal.SIGKILL)
            trial.verify(case)
            if case == "stalled" and not enhanced:
                _require(run.process.returncode == -signal.SIGALRM, "未验证启动器时限")
            if neighbor:
                _require(neighbor.handles.keys().isdisjoint(trial.handles), "并行调用存在相同进程")
                neighbor.complete()


def _main() -> None:
    if sys.argv[1:] in ([], ["--systemd"]):
        _require(sys.platform == "linux" and compare.HELPER.is_file(), "需要已构建原型的 Linux")
        _require(os.getuid() != 0, "需要普通用户")
        enhanced = bool(sys.argv[1:])
        asyncio.run(_matrix(enhanced))
        _faults(enhanced)
        return
    if len(sys.argv) == 3 and sys.argv[2] in CASES + compare.LINUX_MXC + ("all-stalled",):
        if sys.argv[1] == "--launch":
            _launch(sys.argv[2])
            return
        if sys.argv[1] == "--init":
            _init(sys.argv[2])
            return
    raise SystemExit("仅支持内置 PID 命名空间对照场景")


if __name__ == "__main__":
    try:
        _main()
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        raise SystemExit(f"FAIL {error}") from None
