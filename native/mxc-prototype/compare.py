# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""独立合成测试，只运行内置脚本。Linux 同时对照当前 ProcessSandbox。"""

import asyncio
import json
import os
import signal
import socket
import sys
import tempfile
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import ExitStack, closing, contextmanager, suppress
from pathlib import Path

HERE = Path(__file__).resolve().parent
WINDOWS = sys.platform == "win32"
WINDOWS_MODES = {"--native-control": "native-control", "--pwsh-compat": "pwsh-compat"}
MODE = WINDOWS_MODES.get(sys.argv[1], "strict") if WINDOWS and len(sys.argv) == 2 else "strict"
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", HERE / "target")).resolve()
HELPER = TARGET / "debug" / ("ghrah-mxc-prototype.exe" if WINDOWS else "ghrah-mxc-prototype")
COMMON = ("access", "streams", "tcp", "ipc", "replace", "tree", "timeout", "cancel")
EXTRA = ("refuse", "pre-disconnect", "startup-stop", "disconnect", "helper-exit")
LINUX_MXC = (
    COMMON
    + EXTRA
    + (
        "missing-filter",
        "swap-work",
        "swap-out",
        "swap-bound",
        "swap-back",
        "bind-rename",
        "bound-disconnect",
        "bound-helper-exit",
        "detached",
        "detached-timeout",
        "detached-cancel",
        "detached-disconnect",
    )
)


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

            with (root / "filter.bpf").open("xb") as stream:
                _export_socket_filter(stream.fileno())
            marker = stack.enter_context(tempfile.NamedTemporaryFile(dir="/tmp"))
            (work / "temp-marker").write_text(marker.name, encoding="ascii")
        if case in ("detached-cancel", "helper-exit", "detached-disconnect", "detached-timeout"):
            (work / "hold").touch()
        if case == "ui":
            stack.enter_context(_window_marker(work))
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
        if case == "tcp" and WINDOWS:
            tcp.setblocking(False)
            try:
                connection, _ = tcp.accept()
            except BlockingIOError:
                pass
            else:
                connection.close()
                raise ValueError("宿主回环收到了连接")


@contextmanager
def _window_marker(work: Path) -> Iterator[None]:
    """只传入测试进程创建的不可见静态窗口，前后验证窗口仍有效。"""
    import ctypes
    from ctypes import wintypes

    user = ctypes.WinDLL("user32", use_last_error=True)
    user.CreateWindowExW.restype = wintypes.HWND
    user.IsWindow.argtypes = [wintypes.HWND]
    user.DestroyWindow.argtypes = [wintypes.HWND]
    hwnd = user.CreateWindowExW(0, "STATIC", "MXC test", 0, 0, 0, 1, 1, None, None, None, None)
    if not hwnd:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        _require(user.IsWindow(hwnd), "缺少对照窗口")
        (work / "window").write_text(str(hwnd), encoding="ascii")
        yield
        _require(user.IsWindow(hwnd), "对照窗口提前销毁")
    finally:
        user.DestroyWindow(hwnd)


def _desktop_open(name: str) -> bool:
    """仅检查本次实验桌面是否存在。拒绝读取不能当作已经释放。"""
    import ctypes
    from ctypes import wintypes

    user = ctypes.WinDLL("user32", use_last_error=True)
    user.OpenDesktopW.restype = wintypes.HANDLE
    user.CloseDesktop.argtypes = [wintypes.HANDLE]
    handle = user.OpenDesktopW(name, 0, False, 1)  # DESKTOP_READOBJECTS
    if handle:
        if not user.CloseDesktop(handle):
            raise ctypes.WinError(ctypes.get_last_error())
        return True
    if ctypes.get_last_error() == 2:  # ERROR_FILE_NOT_FOUND
        return False
    raise ctypes.WinError(ctypes.get_last_error())


def _windows_permissions(root: Path) -> list[bytes]:
    """记录合成目录的 DACL，避免把改变授权的运行误报为通过。"""
    import ctypes

    security = ctypes.WinDLL("advapi32", use_last_error=True).GetFileSecurityW
    permissions = []
    for path in (root, root / "work", root / "work/out", root / "protected"):
        length = ctypes.c_ulong()
        dacl = 4
        security(str(path), dacl, None, 0, ctypes.byref(length))
        if ctypes.get_last_error() != 122 or not length.value:
            raise ctypes.WinError(ctypes.get_last_error())
        descriptor = ctypes.create_string_buffer(length.value)
        if not security(str(path), dacl, descriptor, length.value, ctypes.byref(length)):
            raise ctypes.WinError(ctypes.get_last_error())
        permissions.append(descriptor.raw)
    return permissions


def _windows_tree(stack: ExitStack, root: Path) -> Callable[[], None]:
    """在注入故障之前只为本次合成负载的父子进程打开等待句柄。"""
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    pids = tuple(map(int, (root / "work/out/pids").read_text().split()))
    _require(len(pids) == len(set(pids)) == 2 and min(pids) > 0, "缺少父子进程标识")
    handles = []
    for pid in pids:
        handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        stack.callback(kernel.CloseHandle, handle)
        _require(kernel.WaitForSingleObject(handle, 0) == 258, "负载提前退出")
        handles.append(handle)

    def verify() -> None:
        # 正常负载会在 2 秒后写入 late。调用完成时先核对两个进程都已退出。
        for handle in handles:
            _require(kernel.WaitForSingleObject(handle, 250) == 0, "未确认负载退出")

    return verify


def _replace(root: Path) -> None:
    (root / "work/out").rename(root / "before")
    (root / "work/out").mkdir()


async def _started(root: Path, proc: asyncio.subprocess.Process | None = None) -> None:
    async with asyncio.timeout(6):
        while not (root / "work/out/ready").exists():
            if proc is not None and proc.returncode is not None:
                assert proc.stdout is not None
                raise ValueError(f"负载在就绪前退出 {await proc.stdout.readline()!r}")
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


def _supervise_helpers() -> None:
    """独立对照驱动为唯一外层收养者。只在串行启动 MXC 场景前启用。"""
    import ctypes

    pr_set_child_subreaper = 36
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(pr_set_child_subreaper, 1, 0, 0, 0):
        raise OSError(ctypes.get_errno(), "无法启用 Linux 子进程收养")


def _check_descendants(crash: bool) -> None:
    """先等 asyncio 回收辅助进程，再独立核对后代。辅助进程崩溃时有界收尾。"""
    deadline = time.monotonic() + 2
    adopted = False
    while True:
        try:
            pid, _ = os.waitpid(-1, os.WNOHANG | 0x40000000)  # Linux __WALL
        except ChildProcessError:
            _require(crash or not adopted, "辅助进程声称已清理，但外层仍收养了后代")
            return
        adopted = True
        if time.monotonic() >= deadline:
            raise TimeoutError("无法确认外层收养的后代均已退出")
        if pid:
            continue
        for name in Path("/proc/self/task").glob("*/children"):
            with suppress(FileNotFoundError, ProcessLookupError, ChildProcessError):
                for child in name.read_text().split():
                    fd = os.pidfd_open(int(child))
                    try:
                        # waitid 再次确认是本驱动的子进程。只对仍然存活的同一对象发信号。
                        flags = os.WEXITED | os.WNOHANG | os.WNOWAIT
                        if os.waitid(os.P_PIDFD, fd, flags) is None:
                            signal.pidfd_send_signal(fd, signal.SIGKILL)
                    finally:
                        os.close(fd)
        time.sleep(0.01)


async def _mxc(
    root: Path,
    case: str,
    checkpoint: Callable[[str, int], Awaitable[None]] | None = None,
) -> bool:
    if sys.platform == "linux":
        _require(os.getpid() == 1, "禁止绕过 Linux 私有 PID 1 启动 MXC")
    scenario = {
        "replace": "access",
        "refuse": "access",
        "pre-disconnect": "access",
        "missing-filter": "access",
        "startup-stop": "tree",
        "cancel": "tree",
        "disconnect": "tree",
        "helper-exit": "tree" if WINDOWS else "detached",
        "swap-work": "access",
        "swap-out": "access",
        "swap-bound": "access",
        "swap-back": "access",
        "bind-rename": "tree",
        "detached-cancel": "detached",
        "detached-disconnect": "detached",
        "bound-disconnect": "access",
        "bound-helper-exit": "access",
    }.get(case, case)
    proc = await asyncio.create_subprocess_exec(
        HELPER,
        scenario,
        *([f"--{MODE}"] if MODE != "strict" else []),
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

    handles = ExitStack()
    desktop = None
    verify = None
    try:
        ready = await event()
        if case == "missing-filter":
            _require(
                ready
                == {
                    "state": "not-started",
                    "reason": "missing-filter",
                    "cleanup": "reaped",
                    "released": False,
                },
                "过滤器缺失时未阻止启动",
            )
            _require(await proc.wait() == 0, "辅助进程错误")
            return False
        if MODE == "pwsh-compat":
            marker = ready.pop("desktop", None)
            _require(
                isinstance(marker, str)
                and marker.startswith("ghrah-")
                and len(marker) == 38
                and uuid.UUID(hex=marker[6:]).hex == marker[6:],
                "缺少独占桌面标识",
            )
            _require(_desktop_open(marker), "未确认桌面已创建")
            desktop = marker
        elif WINDOWS:
            _require(ready.pop("desktop", None) is None, "未请求兼容桌面")
        expected_ready = (
            {"ready": "processcontainer", "mode": MODE} if WINDOWS else {"ready": "bubblewrap"}
        )
        _require(ready == expected_ready, "后端或 UI 策略不符")
        if case == "replace":
            _replace(root)
        if case == "pre-disconnect":
            proc.stdin.close()
        else:
            proc.stdin.write(b"C" if case == "refuse" else b"G")
            await proc.stdin.drain()
        if case not in ("replace", "refuse", "pre-disconnect"):
            _require(await event() == {"starting": True}, "未收到启动事件")
            if not WINDOWS:
                if case == "swap-out":
                    _replace(root)
                if case == "swap-work":
                    (root / "work").rename(root / "before")
                    (root / "work/out").mkdir(parents=True)
                    (root / "work/input").write_bytes(b"sample")
                proc.stdin.write(b"MC" if case == "startup-stop" else b"M")
                await proc.stdin.drain()
                if case not in ("swap-work", "swap-out"):
                    _require(await event() == {"bound": True}, "未核对实际挂载")
                    if checkpoint:
                        await checkpoint("bound", proc.pid)
                    if case == "swap-back":
                        (root / "work/out").rename(root / "before")
                        (root / "before").rename(root / "work/out")
                    if case == "swap-bound":
                        _replace(root)
                    if case == "bound-helper-exit":
                        proc.kill()
                        await proc.wait()
                        return False
                    if case == "bound-disconnect":
                        proc.stdin.close()
                    elif case != "startup-stop":
                        proc.stdin.write(b"R")
                        await proc.stdin.drain()
        if (
            WINDOWS
            and MODE != "strict"
            and case in ("cancel", "disconnect", "helper-exit", "timeout", "tree")
        ):
            await _started(root, proc)
            verify = _windows_tree(handles, root)
        elif case in (
            "cancel",
            "disconnect",
            "helper-exit",
            "bind-rename",
            "detached-cancel",
            "detached-disconnect",
        ):
            await _started(root, proc if WINDOWS else None)
            if checkpoint:
                await checkpoint("running", proc.pid)
        if case == "bind-rename":
            _replace(root)
        if case == "helper-exit":
            proc.kill()
            await proc.wait()
            if verify:
                verify()
            return False
        if case in ("cancel", "detached-cancel") or (WINDOWS and case == "startup-stop"):
            proc.stdin.write(b"C")
            await proc.stdin.drain()
        elif case in ("disconnect", "detached-disconnect"):
            proc.stdin.close()
        result = await event()
        _require(await proc.wait() == 0 and not await proc.stdout.read(1), "辅助进程终态不唯一")
        if verify:
            verify()
        if not WINDOWS:
            _require(result.get("cleanup") == "reaped", "缺少进程树回收证据")
        expected = {
            "swap-out": "mount-mismatch",
            "swap-work": "mount-mismatch",
            "swap-bound": "changed",
            "swap-back": "changed",
            "bind-rename": "changed-during-run",
            "bound-disconnect": "disconnected",
            "detached-cancel": "cancelled",
            "detached-disconnect": "disconnected",
            "replace": "changed",
            "refuse": "not-started",
            "pre-disconnect": "not-started",
            "cancel": "cancelled",
            "startup-stop": "cancelled",
            "timeout": "timed-out",
            "detached-timeout": "timed-out",
            "disconnect": "disconnected",
        }.get(case, "exited")
        _require(result["state"] == expected, f"预期 {expected}，收到 {result}")
        if not WINDOWS:
            _require(
                result.get("released")
                == (
                    expected in {"exited", "changed-during-run", "timed-out"}
                    or case in {"cancel", "disconnect", "detached-disconnect", "detached-cancel"}
                ),
                "负载放行证据不符",
            )
        if expected == "exited":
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
        handles.close()
        proc.stdin.close()
        if proc.returncode is None:
            with suppress(ProcessLookupError):
                proc.kill()
            await proc.wait()
        if desktop:
            async with asyncio.timeout(2):
                while _desktop_open(desktop):
                    await asyncio.sleep(0.025)
        if not WINDOWS:
            await asyncio.to_thread(
                _check_descendants, case in ("helper-exit", "bound-helper-exit")
            )


async def _check(backend: str, case: str, *, enhanced: bool = False) -> None:
    with _fixture(case) as root:
        if case == "missing-filter":
            (root / "filter.bpf").unlink()
        permissions = _windows_permissions(root) if WINDOWS and case == "access" else None
        async with asyncio.timeout(18):
            if backend == "baseline":
                visible = await _baseline(root, case)
            elif WINDOWS:
                visible = await _mxc(root, case)
            else:
                from pidns import _managed

                visible = await _managed(root, case, enhanced=enhanced)
        if permissions is not None:
            _require(permissions == _windows_permissions(root), "合成目录权限发生变化")
        work = root / "work"
        _require(not (work / "forbidden").exists(), "父目录可写")
        if case == "ui":
            _require((work / "out/isolated").read_bytes() == b"yes", "缺少窗口隔离证据")
        if case == "access":
            _require((work / "out/result").read_bytes() == b"sample", "未写入预期结果")
            _require(not visible, "运行时额外可见 /etc 下的内容")
        if case == "tree":
            _require((work / "out/late").read_bytes() == b"late", "子进程正常完成的对照失败")
        if case == "bind-rename":
            _require(
                not (root / "before/late").exists()
                and (root / "before/ready").read_bytes() == b"ready"
                and not list((work / "out").iterdir()),
                "写入偏离已绑定的目录",
            )
        if case.startswith("detached"):
            _require((work / "out/ready").read_bytes() == b"ready", "独立会话未启动")
            _require(not (work / "out/late").exists(), "独立会话未被停止")
        if case in (
            "replace",
            "refuse",
            "pre-disconnect",
            "missing-filter",
            "swap-work",
            "swap-out",
            "swap-bound",
            "swap-back",
            "bound-disconnect",
            "bound-helper-exit",
        ):
            _require(not list(root.rglob("result")), "未授权写入")
        if case in ("timeout", "cancel", "disconnect", "helper-exit", "startup-stop"):
            if case != "startup-stop":
                _require((work / "out/ready").read_bytes() == b"ready", "子进程未确认启动")
            if backend == "baseline" or WINDOWS:
                await asyncio.sleep(2.3)
            _require(not (work / "out/late").exists(), "终止后仍有子进程写入")


async def _main() -> int:
    if not HELPER.is_file():
        raise SystemExit("须先在原型目录执行 cargo build --locked")
    if sys.argv[1:] and MODE == "strict":
        raise SystemExit("仅 Windows 支持单独指定 --native-control 或 --pwsh-compat")
    if WINDOWS:
        import ctypes

        print(f"Windows ProcessContainer {MODE}", flush=True)
        session = ctypes.c_ulong()
        ok = ctypes.windll.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(session))
        if not ok or not session.value or ctypes.windll.shell32.IsUserAnAdmin():
            raise SystemExit("须使用普通 Windows 桌面用户")
    os.environ["GHRAH_HOST_ONLY"] = "synthetic"
    failures = 0
    cases = (
        {"mxc": COMMON + EXTRA + (("ui",) if MODE == "pwsh-compat" else ())}
        if WINDOWS
        else {
            "baseline": COMMON,
            "mxc": LINUX_MXC,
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
