# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""无需服务管理器的 Linux 对照。每个合成调用独占一个 PID 命名空间。"""

import asyncio
import ctypes
import json
import os
import signal
import subprocess
import sys
import time
import uuid
from contextlib import ExitStack
from pathlib import Path

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import chain
import compare
from chain import _require

UNSHARE = "/usr/bin/unshare"
CASES = (*chain.CASES, "launcher-crash")


def _launch(case: str) -> None:
    # alarm 跨 exec 保留，不传给 fork 出的 PID 1。只负责外层失联或内层停止调度。
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
    signal.alarm(3 if case == "stalled" else 12)
    os.execv(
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
    chain._publish(Path("init-ready"), {"invocation": token})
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


def _start(stack: ExitStack, root: Path, case: str) -> tuple[subprocess.Popen, str, int]:
    token = uuid.uuid4().hex
    process = subprocess.Popen(
        [sys.executable, "-I", "-B", str(Path(__file__).resolve()), "--launch", case],
        cwd=root,
        env={
            "PATH": "/usr/bin:/bin",
            "LANG": "C.UTF-8",
            "CARGO_TARGET_DIR": str(compare.TARGET),
            "OUTER_UID": str(os.getuid()),
            "OUTER_NS": os.readlink("/proc/self/ns/pid"),
            "TRIAL_ID": token,
        },
        stdin=subprocess.DEVNULL,
    )

    # 仅在试验失败或超时时清掉自己的启动器。正常验证必须先独立取得回收证据。
    def close() -> None:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=2)

    stack.callback(close)
    ready = _await_file(process, root / "init-ready")
    _require(ready == {"invocation": token}, "命名空间调用身份不符")
    direct = _children(process.pid)
    _require(len(direct) == 1, "无法确定唯一的命名空间初始进程")
    driver = direct.pop()
    _require(driver > 1 and _ids(driver)[1:] == [1], "无法确认独立 PID 1")
    _require(process.poll() is None, "启动器在许可前退出")
    (root / "permit.tmp").write_text(token, encoding="ascii")
    (root / "permit.tmp").replace(root / "permit")
    return process, token, driver


def _observe(root: Path, case: str) -> bool:
    with ExitStack() as stack:
        process, token, _ = _start(stack, root, case)
        _require(process.wait(timeout=14) == 0, f"{case} 驱动异常退出，效果未知")
        return chain._read_observation(root, case, token)


async def _managed(root: Path, case: str) -> bool:
    return await asyncio.to_thread(_observe, root, case)


async def _matrix() -> None:
    for case in compare.LINUX_MXC:
        await compare._check("mxc", case, _managed)
        print(f"PASS pidns/{case}", flush=True)


def _trial(stack: ExitStack, case: str) -> tuple[chain._Trial, subprocess.Popen]:
    root = stack.enter_context(compare._fixture("detached-cancel"))
    process, token, driver = _start(stack, root, case)
    point = _await_file(process, root / "checkpoint")
    _require(point["invocation"] == token and point["driver"] == 1, "初始进程身份不符")
    _require(point["stage"] == ("bound" if case == "bound-crash" else "running"), "时点不符")
    # 子命名空间中的 PID 不能直接在宿主上使用。仅从私有 PID 1 的直接子进程中匹配。
    direct = {_ids(pid)[1]: pid for pid in _children(driver)}
    _require(point.get("helper") in direct, "无法确认辅助进程身份")
    helper = direct[point["helper"]]
    if case != "normal":
        _require(point.get("witness") in direct, "无法确认见证进程身份")
        witness = direct[point["witness"]]
        _require(os.getsid(witness) == witness, "缺少独立等待进程")
    handles = {}
    for pid in _tree(driver):
        handles[pid] = os.pidfd_open(pid)
        stack.callback(os.close, handles[pid])
    trial = chain._Trial(
        root,
        token,
        driver,
        helper,
        handles,
        lambda: _tree(driver),
        lambda: process.poll() is not None,
    )
    trial._live()
    return trial, process


def _faults() -> None:
    for case in CASES[1:]:
        with ExitStack() as stack:
            neighbor = _trial(stack, "normal")[0] if case == "running-crash" else None
            trial, process = _trial(stack, case)
            trial.crash(case)
            if case == "launcher-crash":
                process.kill()
            trial.verify(case)
            if case == "stalled":
                _require(process.returncode == -signal.SIGALRM, "未验证启动器时限")
            if neighbor:
                _require(neighbor.handles.keys().isdisjoint(trial.handles), "并行调用存在相同进程")
                neighbor.complete()


def _main() -> None:
    if len(sys.argv) == 1:
        _require(sys.platform == "linux" and compare.HELPER.is_file(), "需要已构建原型的 Linux")
        _require(os.getuid() != 0, "需要普通用户")
        asyncio.run(_matrix())
        _faults()
        return
    if len(sys.argv) == 3 and sys.argv[2] in CASES + compare.LINUX_MXC:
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
