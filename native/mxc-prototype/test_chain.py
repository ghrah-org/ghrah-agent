# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""不需要用户总线的 Linux 临时单元准入和回收证据测试。"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import chain


class ChainTests(unittest.TestCase):
    """检查缺少证据时的拒绝路径，不创建真实系统单元。"""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.group = self.root / "test.service"
        self.invocation = "1" * 32

    def test_unit_unavailable_never_permits_work(self) -> None:
        """无法创建临时单元时只尝试一次，不退回直接运行。"""
        failed = subprocess.CompletedProcess([], 1)
        with (
            patch.object(chain.subprocess, "run", return_value=failed) as call,
            self.assertRaises(RuntimeError),
        ):
            chain._launch(self.root, "access")
        call.assert_called_once()
        self.assertFalse((self.root / "permit").exists())

    def test_rejects_incomplete_or_weaker_policy(self) -> None:
        """逐项确认主进程、回收策略、调用标识、路径与时间上限。"""
        properties = {
            **chain.POLICY,
            "Id": self.group.name,
            "RuntimeMaxUSec": "12s",
            "ActiveState": "active",
            "ControlGroup": "/tests/test.service",
            "MainPID": "123",
            "InvocationID": self.invocation,
        }
        self.assertEqual(
            chain._validate(self.group.name, 12, properties), chain.CGROUPS / "tests/test.service"
        )
        for key in properties:
            missing = properties.copy()
            missing.pop(key)
            with self.subTest(missing=key), self.assertRaises(RuntimeError):
                chain._validate(self.group.name, 12, missing)
        for key, value in (
            ("KillMode", "process"),
            ("Restart", "always"),
            ("ExitType", "cgroup"),
            ("Delegate", "yes"),
            ("ControlGroup", "/../test.service"),
            ("RuntimeMaxUSec", "infinity"),
        ):
            with self.subTest(changed=key), self.assertRaises(RuntimeError):
                chain._validate(self.group.name, 12, {**properties, key: value})

    def test_missing_or_mismatched_observation_is_unknown(self) -> None:
        """控制组消失不能替代原调用的观测。"""
        with (
            patch.object(chain, "_launch", return_value=(self.group, self.invocation, 123)),
            patch.object(chain, "_removed", return_value=True),
        ):
            for observation in (
                None,
                {"invocation": "2" * 32, "case": "access", "visible": False},
                {"invocation": self.invocation, "case": "streams", "visible": False},
            ):
                if observation:
                    (self.root / "observation").write_text(json.dumps(observation))
                with self.subTest(observation=observation), self.assertRaises(RuntimeError):
                    chain._observe(self.root, "access")

    def test_group_read_failure_is_not_cleanup(self) -> None:
        """无读取权限时无法确认进程树消失。"""
        with (
            patch.object(Path, "stat", side_effect=PermissionError),
            self.assertRaises(PermissionError),
        ):
            chain._removed(self.group)

    def test_zombie_does_not_count_as_reaped(self) -> None:
        """构造已退出但还没有被等待的独立测试进程。"""
        with subprocess.Popen([sys.executable, "-I", "-B", "-c", "pass"]) as child:
            fd = os.pidfd_open(child.pid)
            self.addCleanup(os.close, fd)
            os.waitid(os.P_PIDFD, fd, os.WEXITED | os.WNOWAIT)
            self.assertFalse(chain._reaped(fd))
            self.assertEqual(child.wait(timeout=2), 0)
            self.assertTrue(chain._reaped(fd))


if __name__ == "__main__":
    unittest.main()
