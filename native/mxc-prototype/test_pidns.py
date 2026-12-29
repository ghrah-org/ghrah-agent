# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""在创建真实命名空间前可离线运行的准入测试。"""

import asyncio
import os
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import pidns


class NamespaceTests(unittest.TestCase):
    """失败的启动与身份核对都不得授权负载。"""

    def test_launcher_failure_denies_permission(self) -> None:
        """无法建立私有空间时不调用其他管理器。"""
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
            root = Path(tmp)
            stack.enter_context(patch.object(os, "getuid", return_value=1000))
            unit = stack.enter_context(patch.object(pidns.systemd_unit, "Unit"))
            process = stack.enter_context(patch.object(pidns.subprocess, "Popen"))
            process.return_value.poll.return_value = 1
            with self.assertRaises(RuntimeError):
                pidns._start(stack, root, "access")
            process.assert_called_once()
            unit.assert_not_called()
            self.assertEqual(process.call_args.args[0][-3:], [pidns.__file__, "--launch", "access"])
            self.assertFalse((root / "permit").exists())

    def test_no_direct_dispatch(self) -> None:
        """旧的 Linux 直调入口不能在普通进程中派发。"""
        with (
            patch.object(os, "getpid", return_value=123),
            self.assertRaisesRegex(ValueError, "PID 1"),
        ):
            asyncio.run(pidns.compare._mxc(Path.cwd(), "access"))

    def test_refuse_host_identity(self) -> None:
        """拒绝复用外层命名空间，即使当前进程号看起来是 1。"""
        with (
            patch.object(os, "getpid", return_value=1),
            patch.object(os, "getuid", return_value=1000),
            patch.dict(os.environ, OUTER_UID="1000", OUTER_NS="pid:[42]"),
            patch.object(os, "readlink", side_effect=["1", "pid:[42]"]),
            self.assertRaisesRegex(RuntimeError, "未隔离"),
        ):
            pidns._check_init()

    def test_refuse_missing_death_signal(self) -> None:
        """启动器死亡时没有独立收尾保障则拒绝运行。"""
        with (
            patch.object(os, "getpid", return_value=1),
            patch.object(os, "getuid", return_value=1000),
            patch.dict(os.environ, OUTER_UID="1000", OUTER_NS="pid:[42]"),
            patch.object(os, "readlink", side_effect=["1", "pid:[43]"]),
            patch.object(pidns.ctypes, "CDLL") as libc,
        ):
            libc.return_value.prctl.return_value = 0
            with self.assertRaisesRegex(RuntimeError, "终止信号"):
                pidns._check_init()

    def test_pid_translation(self) -> None:
        """仅接受可核对的直接嵌套 PID 映射。"""
        for value in ("", "NSpid: 12", "NSpid: 15 1", "NSpid: 12 1 2"):
            with (
                self.subTest(value=value),
                patch.object(Path, "read_text", return_value=value),
                self.assertRaises(RuntimeError),
            ):
                pidns._ids(12)
        with patch.object(Path, "read_text", return_value="NSpid: 12 1"):
            self.assertEqual(pidns._ids(12), [12, 1])


if __name__ == "__main__":
    unittest.main()
