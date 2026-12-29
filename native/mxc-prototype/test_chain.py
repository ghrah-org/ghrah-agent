# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

"""不需要用户总线的 Linux 临时单元准入和回收证据测试。"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import chain
import pidns
import systemd_unit


class ChainTests(unittest.TestCase):
    """检查缺少证据时的拒绝路径，不创建真实系统单元。"""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.group = self.root / "test.service"
        self.invocation = "1" * 32
        self.enterContext(patch.object(systemd_unit, "CGROUPS", self.root))
        self.enterContext(patch.object(os, "getuid", return_value=1000))
        (self.root / "cgroup.controllers").touch()

    def test_unit_unavailable_never_permits_work(self) -> None:
        """无法创建临时单元时只尝试一次，不退回直接运行。"""
        with ExitStack() as stack, patch.object(pidns.subprocess, "Popen") as call:
            call.return_value.poll.return_value = 1
            with self.assertRaisesRegex(RuntimeError, "启动器已退出"):
                pidns._start(stack, self.root, "access", enhanced=True)
        call.assert_called_once()
        command = call.call_args.args[0]
        self.assertEqual(command[0], systemd_unit.RUN)
        self.assertEqual(command[-3:], [pidns.__file__, "--launch", "access"])
        self.assertFalse((self.root / "permit").exists())

    def test_missing_cgroup_rejects_before_launch(self) -> None:
        """请求增强时，缺少 v2 挂载应在启动前失败。"""
        (self.root / "cgroup.controllers").unlink()
        with (
            ExitStack() as stack,
            patch.object(pidns.subprocess, "Popen") as call,
            self.assertRaisesRegex(RuntimeError, "cgroup v2"),
        ):
            pidns._start(stack, self.root, "access", enhanced=True)
        call.assert_not_called()

    def test_unit_never_replaces_private_init(self) -> None:
        """单元有效时仍核验内层 PID 1 和独占成员。"""
        for inner_pid, members, reason in (
            (2, {123, 456}, "独立 PID 1"),
            (1, {123, 456, 789}, "控制组与本次进程树不一致"),
        ):
            with self.subTest(reason=reason), ExitStack() as stack:
                mock = stack.enter_context
                mock(patch.object(pidns.uuid, "uuid4")).return_value.hex = self.invocation
                mock(patch.object(pidns.subprocess, "Popen")).return_value.poll.return_value = None
                mock(
                    patch.object(
                        pidns,
                        "_await_file",
                        return_value={"invocation": self.invocation, "unit": "2" * 32},
                    )
                )
                mock(patch.object(systemd_unit.Unit, "verify", return_value=(123, self.group)))
                mock(patch.object(pidns, "_pin", side_effect=[10, 11]))
                mock(patch.object(pidns.signal, "pidfd_send_signal"))
                mock(patch.object(pidns, "_children", return_value={456}))
                mock(patch.object(pidns, "_ids", return_value=[456, inner_pid]))
                mock(patch.object(pidns, "_tree", return_value={123, 456}))
                mock(patch.object(systemd_unit, "_members", return_value=members))
                with self.assertRaisesRegex(RuntimeError, reason):
                    pidns._start(stack, self.root, "access", enhanced=True)
                self.assertFalse((self.root / "permit").exists())

    def test_release_requires_both_pidfds_and_group(self) -> None:
        """单元、启动器与私有 PID 1 必须全部回收。"""
        with patch.object(pidns.subprocess, "Popen") as call:
            process = call.return_value
            process.poll.return_value = 0
            run = pidns._Invocation(process, self.invocation, 123, 456, 10, 11, self.group)
            for remaining in (10, 11, "group", None):
                with (
                    self.subTest(remaining=remaining),
                    patch.object(
                        chain, "_reaped", side_effect=lambda fd, item=remaining: fd != item
                    ),
                    patch.object(systemd_unit, "_removed", return_value=remaining != "group"),
                ):
                    self.assertEqual(run.released(), remaining is None)

    def test_rejects_incomplete_or_weaker_policy(self) -> None:
        """逐项确认主进程、回收策略、调用标识、路径与时间上限。"""
        properties = {
            **systemd_unit.POLICY,
            "Id": self.group.name,
            "RuntimeMaxUSec": "12s",
            "ActiveState": "active",
            "ControlGroup": "/tests/test.service",
            "MainPID": "123",
            "InvocationID": self.invocation,
        }
        self.assertEqual(
            systemd_unit._validate(self.group.name, 12, properties),
            systemd_unit.CGROUPS / "tests/test.service",
        )
        raw = "\n".join(f"{key}={value}" for key, value in properties.items())
        with (
            patch.object(systemd_unit, "_call", return_value=raw),
            self.assertRaisesRegex(RuntimeError, "调用身份不符"),
        ):
            systemd_unit.Unit(self.group.name, 12).verify("2" * 32)
        for key in properties:
            missing = properties.copy()
            missing.pop(key)
            with self.subTest(missing=key), self.assertRaises(RuntimeError):
                systemd_unit._validate(self.group.name, 12, missing)
        for key, value in (
            ("KillMode", "process"),
            ("Restart", "always"),
            ("ExitType", "cgroup"),
            ("Delegate", "yes"),
            ("ControlGroup", "/../test.service"),
            ("RuntimeMaxUSec", "infinity"),
        ):
            with self.subTest(changed=key), self.assertRaises(RuntimeError):
                systemd_unit._validate(self.group.name, 12, {**properties, key: value})

    def test_missing_or_mismatched_observation_is_unknown(self) -> None:
        """控制组消失不能替代原调用的观测。"""
        for observation in (
            None,
            {"invocation": "2" * 32, "case": "access", "visible": False},
            {"invocation": self.invocation, "case": "streams", "visible": False},
            {"invocation": self.invocation, "case": "access", "visible": 0},
        ):
            if observation:
                (self.root / "observation").write_text(json.dumps(observation))
            with self.subTest(observation=observation), self.assertRaises(RuntimeError):
                chain._read_observation(self.root, "access", self.invocation)

    def test_group_read_failure_is_not_cleanup(self) -> None:
        """无读取权限时无法确认进程树消失。"""
        with (
            patch.object(Path, "stat", side_effect=PermissionError),
            self.assertRaises(PermissionError),
        ):
            systemd_unit._removed(self.group)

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
