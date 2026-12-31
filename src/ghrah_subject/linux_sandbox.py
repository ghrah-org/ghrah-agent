# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
#
# SPDX-License-Identifier: Apache-2.0

"""Linux Bubblewrap 的文件边界与无网络进程执行。"""

from __future__ import annotations

import asyncio
import ctypes
import errno
import json
import os
import shutil
import socket
import sys
from contextlib import ExitStack, suppress
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryFile

from .sandbox import (
    Availability,
    PlanChangedError,
    PreparedProcess,
    ProcessReport,
    ProcessSpec,
    RunControl,
    SandboxUnavailable,
)

_RUNTIME = ("/usr", "/bin", "/lib", "/lib64", "/sbin")
_RESERVED = (*_RUNTIME, "/proc", "/dev", "/sys", "/run")
_ENV = {
    "PATH": "/usr/bin:/bin",
    "HOME": "/tmp",
    "TMPDIR": "/tmp",
    "LANG": "C.UTF-8",
    "XDG_CACHE_HOME": "/tmp/.cache",
    "PYTHONPYCACHEPREFIX": "/tmp/pycache",
}


@dataclass(frozen=True, slots=True)
class Mounts:
    """已核验的 Bubblewrap 目录和实际挂载计划。"""

    directory: Path
    read: tuple[Path, ...]
    write: tuple[Path, ...]
    runtime: tuple[tuple[str, str, str], ...]

    @property
    def runtime_read_paths(self) -> list[str]:
        """列出沙箱提供的只读运行环境路径。"""
        return ["/proc", "/dev", *(target for _, _, target in self.runtime)]

    def directory_identities(self) -> dict[Path, tuple[int, int]]:
        """读取审批计划固定的工作目录和授权挂载目录身份。"""
        return {
            path: _identity(path.stat())
            for path in dict.fromkeys((self.directory, *self.read, *self.write))
        }


class MountChangedError(PlanChangedError):
    """沙箱启动前的目录身份已与计划不符。"""


def _identity(info: os.stat_result) -> tuple[int, int]:
    return info.st_dev, info.st_ino


def _overlap(left: Path, right: Path) -> bool:
    return left.is_relative_to(right) or right.is_relative_to(left)


def _mount_roots(
    cwd: str,
    roots: tuple[str, ...],
    excluded: tuple[str, ...],
) -> tuple[Path, list[Path]]:
    directory = Path(cwd)
    if not directory.is_absolute():
        raise ValueError("Linux sandbox requires an absolute working directory")
    directory = directory.resolve(strict=True)
    excluded_paths = [Path(path).expanduser().resolve() for path in excluded]
    if any(
        _overlap(Path(runtime).resolve(), protected)
        for runtime in _RUNTIME
        for protected in excluded_paths
    ):
        raise ValueError("Linux sandbox runtime mount overlaps an excluded path")
    mounts: list[Path] = []
    for root in sorted(set(roots), key=lambda path: (len(Path(path).parts), path)):
        path = Path(root)
        if not path.is_absolute() or path.resolve(strict=True) != path or not path.is_dir():
            raise ValueError("Linux sandbox requires canonical, existing directory roots")
        if Path("/tmp").is_relative_to(path) or any(
            _overlap(path, Path(reserved)) for reserved in _RESERVED
        ):
            raise ValueError("Linux sandbox read root overlaps a reserved mount")
        if any(_overlap(path, protected) for protected in excluded_paths):
            raise ValueError("Linux sandbox read root overlaps an excluded path")
        if not any(path.is_relative_to(parent) for parent in mounts):
            mounts.append(path)
    if not directory.is_dir() or not any(directory.is_relative_to(root) for root in roots):
        raise ValueError("Linux sandbox working directory is outside its read roots")
    return directory, mounts


def prepare_mounts(
    cwd: str, read_roots: tuple[str, ...], write_roots: tuple[str, ...], excluded: tuple[str, ...]
) -> Mounts:
    """计算试算和执行共同使用的最小实际挂载范围。"""
    directory, mounts = _mount_roots(cwd, read_roots, excluded)
    writable: list[Path] = []
    for root in sorted(set(write_roots)):
        path = Path(root)
        if (
            path.resolve(strict=True) != path
            or not path.is_dir()
            or not any(path.is_relative_to(read_root) for read_root in read_roots)
        ):
            raise ValueError("Linux sandbox write root is outside the project read scope")
        if not any(path.is_relative_to(parent) for parent in writable):
            writable.append(path)
    return Mounts(directory, tuple(mounts), tuple(writable), tuple(_runtime_mounts()))


def backend_available() -> bool:
    """检查是否有 Linux Bubblewrap 可执行文件。"""
    return sys.platform == "linux" and shutil.which("bwrap", path=os.defpath) is not None


def _runtime_mounts() -> list[tuple[str, str, str]]:
    mounts: list[str] = []
    for value in _RUNTIME:
        path = Path(value)
        if path.is_symlink():
            mounts.append(("--symlink", os.readlink(path), value))
        elif path.is_dir():
            mounts.append(("--ro-bind", value, value))
    return mounts


class _SeccompArgument(ctypes.Structure):
    """libseccomp 的 struct scmp_arg_cmp。"""

    _fields_ = (
        ("arg", ctypes.c_uint),
        ("op", ctypes.c_int),
        ("datum_a", ctypes.c_uint64),
        ("datum_b", ctypes.c_uint64),
    )


def _export_socket_filter(fd: int) -> None:
    """拒绝新建网络或文件系统 Socket。私有 socketpair 可供事件循环使用。"""
    try:
        seccomp = ctypes.CDLL("libseccomp.so.2")
    except OSError as exc:
        raise RuntimeError("Linux sandbox requires libseccomp.so.2") from exc

    seccomp.seccomp_init.argtypes = (ctypes.c_uint32,)
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_release.argtypes = (ctypes.c_void_p,)
    seccomp.seccomp_release.restype = None
    seccomp.seccomp_syscall_resolve_name.argtypes = (ctypes.c_char_p,)
    seccomp.seccomp_rule_add_array.argtypes = (
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.c_int,
        ctypes.c_uint,
        ctypes.POINTER(_SeccompArgument),
    )
    seccomp.seccomp_export_bpf.argtypes = (ctypes.c_void_p, ctypes.c_int)
    context = seccomp.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not context:
        raise RuntimeError("Linux sandbox could not allocate its seccomp filter")
    try:
        deny = 0x00050000 | errno.EPERM  # SCMP_ACT_ERRNO(EPERM)
        for syscall, comparison in (
            (b"socket", None),
            (b"io_uring_setup", None),
            (b"socketpair", _SeccompArgument(0, 1, socket.AF_UNIX, 0)),  # SCMP_CMP_NE
            # DGRAM 连接对可用 sendto 指向宿主上已有的路径套接字。
            (b"socketpair", _SeccompArgument(1, 7, 0xF, socket.SOCK_DGRAM)),  # SCMP_CMP_MASKED_EQ
        ):
            number = seccomp.seccomp_syscall_resolve_name(syscall)
            count = int(comparison is not None)
            if (
                number < 0
                or seccomp.seccomp_rule_add_array(context, deny, number, count, comparison) != 0
            ):
                raise RuntimeError(f"Linux sandbox could not restrict {syscall.decode()}")
        if seccomp.seccomp_export_bpf(context, fd) != 0:
            raise RuntimeError("Linux sandbox could not export its seccomp filter")
    finally:
        seccomp.seccomp_release(context)


async def _read_output(stream: asyncio.StreamReader, limit: int) -> tuple[str, bool]:
    output = bytearray()
    truncated = False
    while chunk := await stream.read(65536):
        remaining = limit - len(output)
        output.extend(chunk[:remaining])
        truncated |= len(chunk) > remaining
    text = output.decode("utf-8", errors="replace")
    if truncated:
        text += f"\n[truncated at {limit} bytes]"
    return text, truncated


class BubblewrapSandbox:
    """用固定的运行时、环境白名单和私有临时目录执行一次非交互进程。"""

    backend = "bubblewrap"
    shell_program = ("/bin/sh", "-c")

    async def probe(self) -> Availability:
        """检查 Bubblewrap 是否存在，实际启动仍可能失败。"""
        available = backend_available()
        return Availability(self.backend, available, "" if available else "Linux Bubblewrap 不可用")

    def prepare_now(self, spec: ProcessSpec) -> PreparedProcess:
        """保留本地同步预览，挂载与目录身份检查先于平台可用性检查。"""
        mounts = prepare_mounts(
            str(spec.cwd),
            tuple(map(str, spec.read)),
            tuple(map(str, spec.write)),
            tuple(map(str, spec.excluded)),
        )
        if mounts.directory != spec.cwd:
            raise ValueError("工作目录已改变")
        identities = tuple(mounts.directory_identities().items())
        if not backend_available():
            raise SandboxUnavailable("Linux Bubblewrap 不可用")
        if not spec.argv or not Path(spec.argv[0]).is_absolute() or spec.network != "disabled":
            raise ValueError("无效的进程执行配置")
        return PreparedProcess(
            spec=spec,
            backend=self.backend,
            read=mounts.read,
            write=mounts.write,
            directory_ids=identities,
            runtime_read_paths=tuple(mounts.runtime_read_paths),
            private_tmp="/tmp",
            policy_evidence=mounts.runtime,
        )

    async def prepare(self, spec: ProcessSpec) -> PreparedProcess:
        """生成可跨审批等待复算的只读计划。"""
        return self.prepare_now(spec)

    async def run(self, plan: PreparedProcess, control: RunControl) -> ProcessReport:
        """使用当前运行时和已核准的目录对象启动一次。"""
        if self.prepare_now(plan.spec) != plan:
            raise MountChangedError("Linux sandbox plan changed before launch")
        return await _execute(plan, control)


async def _execute(plan: PreparedProcess, control: RunControl) -> ProcessReport:
    spec = plan.spec
    expected_dirs = dict(plan.directory_ids)
    max_output_bytes = spec.max_output_bytes
    bwrap = shutil.which("bwrap", path=os.defpath) if sys.platform == "linux" else None
    if bwrap is None:
        raise RuntimeError("Linux sandbox requires Bubblewrap on the system PATH")

    with ExitStack() as stack:
        status = stack.enter_context(TemporaryFile())
        seccomp = stack.enter_context(TemporaryFile())
        _export_socket_filter(seccomp.fileno())
        seccomp.seek(0)
        argv = [
            bwrap,
            "--unshare-user",
            "--disable-userns",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-net",
            "--unshare-uts",
            "--new-session",
            "--die-with-parent",
            "--cap-drop",
            "ALL",
            "--json-status-fd",
            str(status.fileno()),
            "--seccomp",
            str(seccomp.fileno()),
            "--clearenv",
            "--proc",
            "/proc",
            "--remount-ro",
            "/proc",
            "--dev",
            "/dev",
            "--remount-ro",
            "/dev",
            "--perms",
            "01777",
            "--size",
            str(256 * 1024 * 1024),
            "--tmpfs",
            "/tmp",
            *(argument for entry in plan.policy_evidence for argument in entry),
        ]
        fds = [status.fileno(), seccomp.fileno()]
        # 先挂只读父目录，再给已获授的子树单独挂载可写绑定。
        for mount_option, root in (
            *(("--ro-bind-fd", path) for path in plan.read),
            *(("--bind-fd", path) for path in plan.write),
        ):
            fd = os.open(root, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW)
            stack.callback(os.close, fd)
            if os.readlink(f"/proc/self/fd/{fd}") != str(root) or (
                _identity(os.fstat(fd)) != expected_dirs[root]
            ):
                raise MountChangedError(
                    "Linux sandbox mount root changed before it could be mounted"
                )
            fds.append(fd)
            argv.extend((mount_option, str(fd), str(root)))
        for key, value in _ENV.items():
            argv.extend(("--setenv", key, value))
        argv.extend(("--remount-ro", "/", "--chdir", str(spec.cwd), "--", *spec.argv))
        if any(_identity(path.stat()) != identity for path, identity in plan.directory_ids):
            raise MountChangedError("Linux sandbox directory changed before launch")
        control.confirm_start(plan)
        launch = asyncio.create_task(
            asyncio.create_subprocess_exec(
                *argv,
                env={"PATH": _ENV["PATH"]},
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                pass_fds=tuple(fds),
            )
        )
        try:
            process = await asyncio.shield(launch)
        except asyncio.CancelledError:
            process = await launch
            with suppress(ProcessLookupError):
                process.kill()
            await process.communicate()
            raise
        assert process.stdout is not None and process.stderr is not None
        stdout_task = asyncio.create_task(_read_output(process.stdout, max_output_bytes))
        stderr_task = asyncio.create_task(_read_output(process.stderr, max_output_bytes))
        try:
            async with asyncio.timeout_at(control.deadline):
                exit_code = await process.wait()
                stdout, stderr = await asyncio.gather(stdout_task, stderr_task)
        except (TimeoutError, asyncio.CancelledError) as exc:
            with suppress(ProcessLookupError):
                process.kill()
            await process.wait()
            await asyncio.gather(stdout_task, stderr_task, return_exceptions=True)
            if isinstance(exc, asyncio.CancelledError):
                raise
            status.seek(0)
            started = any("child-pid" in json.loads(line) for line in status)
            return ProcessReport(
                plan.backend,
                started,
                -1,
                "",
                f"Command timed out after {spec.timeout}s",
                cleanup="reaped",
                timed_out=True,
            )

        status.seek(0)
        started = any("exit-code" in json.loads(line) for line in status)
        return ProcessReport(
            plan.backend,
            started,
            exit_code,
            stdout[0],
            stderr[0],
            cleanup="reaped",
            stdout_truncated=stdout[1],
            stderr_truncated=stderr[1],
        )
