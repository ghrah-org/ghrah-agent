# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""Linux 整链退出对照。外部试验进程只注入故障、核对证据，不代替系统清理。"""

import asyncio
import json
import os
import select
import signal
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

# 单元内用 -I 启动，只从同一原型目录加载对照驱动。
if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import compare

CASES = ("normal", "bound-crash", "running-crash", "driver-crash", "stalled")


def _require(ok: bool, reason: str) -> None:
    if not ok:
        raise RuntimeError(reason)


def _publish(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="ascii")
    tmp.replace(path)


async def _worker(case: str, invocation: str) -> None:
    """每个隔离实例只有一个主驱动，控制文件均在合成 Workspace 外。"""
    _require(os.getpid() == 1, "Linux 驱动必须运行在私有 PID 命名空间内")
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

    def crash(self, case: str, launcher: int) -> None:
        """先冻结指定监督进程，排除一方先行清理的影响。绝不向负载或见证进程发信号。"""
        self._live()
        targets = [self.driver] if case == "driver-crash" else [self.driver, self.helper]
        if case == "all-stalled":
            targets.append(launcher)
        for pid in targets:
            signal.pidfd_send_signal(self.handles[pid], signal.SIGSTOP)
        deadline = time.monotonic() + 0.5
        for pid in targets:
            while "State:\tT" not in Path(f"/proc/{pid}/status").read_text():
                _require(time.monotonic() < deadline, "监督进程未按时暂停")
                time.sleep(0.005)
        self._live()
        if case not in ("stalled", "all-stalled", "launcher-crash"):
            for pid in reversed(targets):
                signal.pidfd_send_signal(self.handles[pid], signal.SIGKILL)

    def complete(self) -> None:
        """只让对照组继续，要求原调用按协议取消并回报清理。"""
        self._live()
        (self.root / "resume").touch(exist_ok=False)
        self.verify("normal")

    def verify(self, case: str) -> None:
        start = time.monotonic()
        deadline = start + (4.5 if case in ("stalled", "all-stalled") else 2)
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


if __name__ == "__main__":
    # 保留原命令作为显式启用临时单元的兼容入口。
    if len(sys.argv) != 1:
        raise SystemExit("仅支持内置 Linux 整链退出测试")
    os.execv(
        sys.executable,
        [
            sys.executable,
            "-I",
            "-B",
            str(Path(__file__).resolve().with_name("pidns.py")),
            "--systemd",
        ],
    )
