# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""离线配置指定 Subject 实例的可选 PowerShell 兼容后端。"""

import argparse
import hashlib
import json
import os
import tempfile
from pathlib import Path

PWSH = Path(r"C:\Program Files\PowerShell\7\pwsh.exe")


def _digest(file: Path) -> str:
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def configure(data: Path, helper: Path | None, expected: str | None) -> None:
    """仅在显式选择的实例数据目录写入已核对的程序和配置。"""
    if not (data / "project.sqlite3").is_file():
        raise ValueError("请指定已初始化的 Subject 数据目录，须包含 project.sqlite3")
    folder = data.resolve(strict=True) / "windows-shell"
    if folder.is_symlink() or folder.is_junction():
        raise ValueError("兼容模式目录不能是链接")
    config = folder / "compat.json"
    if helper is None:
        config.unlink(missing_ok=True)
        return
    if not expected or _digest(helper) != expected.lower():
        raise ValueError("执行器与指定的 SHA-256 不符")
    if PWSH.is_symlink() or not PWSH.is_file():
        raise ValueError(f"找不到受支持的 PowerShell 7 安装 {PWSH}")
    pins = {
        "mode": "mxc-windows-pwsh-compat",
        "helper_sha256": expected.lower(),
        "pwsh_sha256": _digest(PWSH),
    }
    folder.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        staged = Path(temp) / "workspace.exe"
        staged.write_bytes(helper.read_bytes())
        if _digest(staged) != pins["helper_sha256"]:
            raise ValueError("执行器在复制期间改变")
        marker = Path(temp) / "compat.json"
        marker.write_text(json.dumps(pins), encoding="utf-8")
        staged.replace(folder / staged.name)
        marker.replace(config)


def main() -> None:
    """停机期间显式选择兼容模式，禁用时保留原程序。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--disable", action="store_true", help="停用兼容模式")
    actions.add_argument("--enable", type=Path, metavar="WORKSPACE.EXE", help="选用受信执行器")
    parser.add_argument("--sha256", help="执行器发布摘要")
    parser.add_argument("--accept-compat-risk", action="store_true", help="接受桌面与文件隔离限制")
    args = parser.parse_args()
    if os.name != "nt":
        parser.error("仅支持 Windows")
    if args.enable:
        print(
            "此实例已授权的工作区内可直接执行命令。桌面隐私和既有文件权限隔离有限，输出可发给模型。"
        )
        if not args.accept_compat_risk or not args.sha256:
            parser.error("启用需要 --sha256 和 --accept-compat-risk")
    configure(args.data_dir, args.enable, args.sha256)
    print("已停用，重启服务后生效" if args.disable else "已配置，重启服务后核验")


if __name__ == "__main__":
    main()
