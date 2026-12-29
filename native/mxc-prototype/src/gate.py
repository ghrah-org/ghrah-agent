# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""仅在 MXC 内运行。验证实际挂载，收到单次放行后才执行固定负载。"""

import fcntl
import os
import sys


def _mount(fd: int) -> int:
    with open(f"/proc/self/fdinfo/{fd}", encoding="ascii") as info:
        return next(int(line.split()[1]) for line in info if line.startswith("mnt_id:"))


def _bound(evidence: str) -> bool:
    flags = os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW
    work = os.open(".", flags)
    out = os.open("out", flags, dir_fd=work)
    parent = os.open("..", flags, dir_fd=work)
    actual = []
    for fd in (work, out):
        meta = os.fstat(fd)
        actual.extend((meta.st_dev, meta.st_ino))
    return (
        actual == list(map(int, evidence.split(",")))
        and len({_mount(parent), _mount(work), _mount(out)}) == 3
        and bool(os.fstatvfs(work).f_flag & os.ST_RDONLY)
        and not (os.fstatvfs(out).f_flag & os.ST_RDONLY)
    )


def _run() -> None:
    try:
        evidence = os.environ.pop("GHRAH_MOUNTS")
        bound = _bound(evidence)
    except OSError, StopIteration, ValueError, KeyError:
        bound = False
    os.write(1, b"B" if bound else b"X")
    if not bound:
        sys.exit(21)

    # 先收到完整过滤器和放行字节才执行。辅助进程中断时半帧不得放行。
    frame = sys.stdin.buffer.read(4100)
    size = len(frame) - 3
    if not (
        8 <= size <= 4096
        and size % 8 == 0
        and frame[-1:] == b"R"
        and int.from_bytes(frame[:2]) == size
    ):
        sys.exit(22)
    data = frame[2:-1]
    fd = os.memfd_create("filter", os.MFD_ALLOW_SEALING | os.MFD_CLOEXEC)
    if os.write(fd, data) != len(data):
        sys.exit(23)
    fcntl.fcntl(
        fd,
        fcntl.F_ADD_SEALS,
        fcntl.F_SEAL_WRITE | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SEAL,
    )
    # 等待放行期间也可能发生换名。只让最终仍匹配的挂载承载负载。
    if not _bound(evidence):
        sys.exit(21)
    os.dup2(fd, 3, inheritable=True)
    os.set_inheritable(3, True)
    # Alpine 把 setpriv 单独打包在 /bin。只从固定运行时选择，启动失败不重试。
    setpriv = "/usr/bin/setpriv" if os.path.exists("/usr/bin/setpriv") else "/bin/setpriv"
    os.execv(
        setpriv,
        [
            "setpriv",
            "--no-new-privs",
            "--seccomp-filter",
            "/proc/self/fd/3",
            "/bin/sh",
            "-c",
            "exec 3<&-\n" + sys.argv[1],
            "probe",
            sys.argv[2],
        ],
    )


if __name__ == "__main__":
    _run()
