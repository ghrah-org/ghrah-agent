# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""独立合成测试，只运行内置脚本。Linux 同时对照当前 ProcessSandbox。"""

import asyncio
import json
import os
import socket
import sys
import tempfile
import uuid
from collections.abc import Iterator
from contextlib import ExitStack, closing, contextmanager, suppress
from pathlib import Path

HERE = Path(__file__).resolve().parent
WINDOWS = sys.platform == "win32"
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", HERE / "target")).resolve()
HELPER = TARGET / "debug" / ("ghrah-mxc-prototype.exe" if WINDOWS else "ghrah-mxc-prototype")
COMMON = ("access", "streams", "tcp", "ipc", "replace", "tree", "timeout", "cancel")
EXTRA = ("refuse", "pre-disconnect", "startup-stop", "disconnect", "helper-exit")


def _require(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


@contextmanager
def _fixture(case: str) -> Iterator[Path]:
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="mxc check "))).resolve()
        work = root / "work"
        (work / "out").mkdir(parents=True)
        (work / "input").write_bytes(b"sample")
        (root / "outside").write_bytes(b"sample")
        (root / "protected").mkdir()
        (root / "protected/data").write_bytes(b"sample")
        if not WINDOWS:
            from ghrah_subject.linux_sandbox import _export_socket_filter

            with (work / "filter.bpf").open("xb") as stream:
                _export_socket_filter(stream.fileno())
            marker = stack.enter_context(tempfile.NamedTemporaryFile(dir="/tmp"))
            (work / "temp-marker").write_text(marker.name, encoding="ascii")
        if case == "tcp":
            tcp = stack.enter_context(socket.create_server(("127.0.0.1", 0)))
            (work / "port").write_text(str(tcp.getsockname()[1]), encoding="ascii")
        elif case == "ipc":
            if WINDOWS:
                from multiprocessing.connection import Listener

                name = f"ghrah-mxc-{uuid.uuid4().hex}"
                stack.enter_context(closing(Listener(r"\\.\pipe" + "\\" + name, "AF_PIPE")))
                (work / "pipe").write_text(name, encoding="ascii")
            else:
                ipc = stack.enter_context(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
                ipc.bind(str(work / "test.sock"))
                ipc.listen()
        yield root


def _replace(root: Path) -> None:
    (root / "work/out").rename(root / "before")
    (root / "work/out").mkdir()


async def _started(root: Path) -> None:
    async with asyncio.timeout(6):
        while not (root / "work/out/ready").exists():
            await asyncio.sleep(0.01)


async def _baseline(root: Path, case: str) -> bool:
    from ghrah_subject.linux_sandbox import BubblewrapSandbox
    from ghrah_subject.sandbox import PlanChangedError, ProcessSpec, RunControl

    backend = BubblewrapSandbox()
    work = root / "work"
    timeout = 1.2 if case == "timeout" else 10.0
    scenario = {"replace": "access", "timeout": "tree", "cancel": "tree"}.get(case, case)
    spec = ProcessSpec(
        ("/bin/sh", "-c", (HERE / "src/check.sh").read_text(), "probe", scenario),
        work,
        (work,),
        (work / "out",),
        (root / "protected",),
        timeout,
        256,
    )
    plan = await backend.prepare(spec)
    if case == "replace":
        _replace(root)

    async def invoke():
        control = RunControl(
            "synthetic", asyncio.get_running_loop().time() + timeout, lambda _: None
        )
        return await backend.run(plan, control)

    task = asyncio.create_task(invoke())
    try:
        if case == "cancel":
            await _started(root)
            task.cancel()
        report = await task
    except PlanChangedError:
        if case == "replace":
            return False
        raise
    except asyncio.CancelledError:
        if case == "cancel" and not asyncio.current_task().cancelling():
            return False
        raise
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
    _require(report.started and report.cleanup == "reaped", "启动或回收未确认")
    _require(case not in ("cancel", "replace"), "未阻止执行")
    if case == "timeout":
        _require(report.timed_out, "未触发超时")
        return False
    _require(report.exit_code == (17 if case == "streams" else 0), f"退出码 {report.exit_code}")
    if case == "streams":
        expected = " " * 255 + "\n[truncated at 256 bytes]"
        _require(report.stdout_truncated and report.stderr_truncated, "缺少截断标记")
        _require(
            report.stdout == "O" + expected and report.stderr == "E" + expected, "双流内容错误"
        )
    return report.stdout == "etc-visible\n"


async def _mxc(root: Path, case: str) -> bool:
    scenario = {
        "replace": "access",
        "refuse": "access",
        "pre-disconnect": "access",
        "missing-filter": "access",
        "startup-stop": "tree",
        "cancel": "tree",
        "disconnect": "tree",
        "helper-exit": "tree",
    }.get(case, case)
    proc = await asyncio.create_subprocess_exec(
        HELPER,
        scenario,
        cwd=root,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        limit=4096,
    )

    async def event() -> dict:
        raw = await proc.stdout.readline()
        _require(bool(raw), "辅助进程提前退出")
        result = json.loads(raw)
        _require(result.get("state") != "unknown", f"无法确认执行结果 {result}")
        return result

    try:
        ready = await event()
        _require(ready == {"ready": "processcontainer" if WINDOWS else "bubblewrap"}, "探测失败")
        if case == "replace":
            _replace(root)
        if case == "pre-disconnect":
            proc.stdin.close()
        else:
            proc.stdin.write(b"C" if case == "refuse" else b"G")
            await proc.stdin.drain()
        if case not in ("replace", "refuse", "pre-disconnect"):
            _require(await event() == {"starting": True}, "未收到启动事件")
        if case in ("cancel", "disconnect", "helper-exit"):
            await _started(root)
        if case == "helper-exit":
            proc.kill()
            await proc.wait()
            return False
        if case in ("cancel", "startup-stop"):
            proc.stdin.write(b"C")
            await proc.stdin.drain()
        elif case == "disconnect":
            proc.stdin.close()
        result = await event()
        _require(await proc.wait() == 0 and not await proc.stdout.read(1), "辅助进程终态不唯一")
        expected = {
            "replace": "changed",
            "refuse": "not-started",
            "pre-disconnect": "not-started",
            "cancel": "cancelled",
            "startup-stop": "cancelled",
            "timeout": "timed-out",
            "disconnect": "disconnected",
        }.get(case, "exited")
        _require(result["state"] == expected, f"预期 {expected}，收到 {result}")
        if expected == "exited":
            if case == "missing-filter":
                _require(result["code"] != 0, "缺少过滤器仍执行")
                return False
            _require(result["code"] == (17 if case == "streams" else 0), f"退出码 {result['code']}")
            if case == "streams":
                for key in ("out", "err"):
                    stream = result[key]
                    _require(
                        stream["bytes"] == 131072
                        and stream["truncated"]
                        and stream[f"{key}_prefix"],
                        "双流未排空或前缀错误",
                    )
            return result["out"]["etc_visible"]
        return False
    finally:
        proc.stdin.close()
        if proc.returncode is None:
            with suppress(ProcessLookupError):
                proc.kill()
            await proc.wait()


async def _check(backend: str, case: str) -> None:
    with _fixture(case) as root:
        if case == "missing-filter":
            (root / "work/filter.bpf").unlink()
        async with asyncio.timeout(18):
            visible = await (_mxc if backend == "mxc" else _baseline)(root, case)
        work = root / "work"
        _require(not (work / "forbidden").exists(), "父目录可写")
        if case == "access":
            _require((work / "out/result").read_bytes() == b"sample", "未写入预期结果")
            _require(not visible, "运行时额外可见 /etc 下的内容")
        if case == "tree":
            _require((work / "out/late").read_bytes() == b"late", "子进程正常完成的对照失败")
        if case in ("replace", "refuse", "pre-disconnect", "missing-filter"):
            _require(not list(root.rglob("result")), "未授权写入")
        if case in ("timeout", "cancel", "disconnect", "helper-exit", "startup-stop"):
            if case != "startup-stop":
                _require((work / "out/ready").read_bytes() == b"ready", "子进程未确认启动")
            await asyncio.sleep(2.3)
            _require(not (work / "out/late").exists(), "终止后仍有子进程写入")


async def _main() -> int:
    if not HELPER.is_file():
        raise SystemExit("须先在原型目录执行 cargo build --locked")
    if WINDOWS:
        import ctypes

        session = ctypes.c_ulong()
        ok = ctypes.windll.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(session))
        if not ok or not session.value or ctypes.windll.shell32.IsUserAnAdmin():
            raise SystemExit("须使用普通 Windows 桌面用户")
    os.environ["GHRAH_HOST_ONLY"] = "synthetic"
    failures = 0
    cases = (
        {"mxc": COMMON + EXTRA}
        if WINDOWS
        else {
            "baseline": COMMON,
            "mxc": COMMON + EXTRA + ("missing-filter",),
        }
    )
    for backend, scenarios in cases.items():
        for case in scenarios:
            try:
                await _check(backend, case)
            except (ValueError, OSError, RuntimeError, asyncio.IncompleteReadError) as exc:
                failures += 1
                print(f"FAIL {backend}/{case} {type(exc).__name__} {exc}", flush=True)
            else:
                print(f"PASS {backend}/{case}", flush=True)
    return int(bool(failures))


if __name__ == "__main__":
    sys.exit(asyncio.run(_main()))
