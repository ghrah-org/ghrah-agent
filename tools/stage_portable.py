# SPDX-License-Identifier: Apache-2.0
"""用目标平台的 mei 从同一批已验收的通用文件封装服务与 Web。"""

import argparse
import hashlib
import io
import json
import tempfile
from pathlib import Path
from zipfile import ZipFile

from deliver import ROOT, SUBJECT, TARGET, WEB, WEB_DIGEST, _source
from mei.application.packaging import stage_static
from mei.archive_writer import write_batch
from mei.binary_archive import decode_archive
from mei.recipe import load_recipe


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _load(path: Path, name: str, target: str) -> tuple[dict, dict]:
    control, files = decode_archive(path.read_bytes())
    meta = json.loads(control["package.json"])
    if (meta["id"], meta["target"], meta["revision"]) != (name, target, 41) or meta["hooks"]:
        raise ValueError(f"{name} 目标、修订或钩子不符合要求")
    for member, (data, mode) in files.items():
        if mode != 0o644 or Path(member).is_absolute() or ".." in Path(member).parts:
            raise ValueError(f"不支持的文件 {member}")
        if member.endswith(".whl"):
            with ZipFile(io.BytesIO(data)) as wheel:
                if not member.endswith("-py3-none-any.whl") or any(
                    p.lower().endswith((".so", ".pyd", ".exe", ".dll", ".dylib"))
                    for p in wheel.namelist()
                ):
                    raise ValueError("仅接受纯 Python 通用 wheel")
        elif not member.endswith((".toml", ".yaml", ".js")) and member not in {
            "web/project/icons/Fluent-MIT.txt",
            "web/project/icons/manifest.json",
            "web/project/icons/project.svg",
            "web/project/icons/room.svg",
        }:
            raise ValueError(f"未确认可移植性 {member}")
    return meta, files


def _stage(source: Path, target: str, work: Path, dest: Path) -> None:
    receipt = json.loads((source / "receipt.json").read_bytes())
    if receipt["source"] != _source() or receipt["target"] != TARGET:
        raise ValueError("须使用本次干净检出的 Linux 交付目录")
    lines = ['kind = "packaging"', "schema = 3", f'targets = ["{target}"]']
    specs = []
    original = {}
    for name, root in ((SUBJECT, ROOT), (WEB, ROOT / "web")):
        entry = receipt["packages"][name]
        (path,) = source.glob(f"{name}-*.ghpkg")
        digest = _sha(path.read_bytes())
        if digest != entry["sha256"] or (name == WEB and digest != WEB_DIGEST):
            raise ValueError(f"{name} 与交付摘要不一致")
        meta, files = original[name] = _load(path, name, TARGET)
        for member, (data, _) in files.items():
            file = work / "ghrah" / name / member
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
            lines.extend(
                [
                    "[[stage]]",
                    f"from = {json.dumps(f'recipe/{name}/{member}')}",
                    f"to = {json.dumps(member)}",
                ]
            )
        recipe = (root / "ghrah/recipe.toml").read_text()
        specs.append(recipe[recipe.index(f"[packages.{name}]") :])
    (work / "ghrah/recipe.toml").write_text("\n".join(lines + specs))
    stage_static(load_recipe(work), work / "stage")
    archives = work / "archives"
    write_batch(work / "stage/packages", archives)
    sums = []
    for name, (meta, files) in original.items():
        (archive,) = archives.glob(f"{name}-*.ghpkg")
        if _load(archive, name, target) != (meta | {"target": target}, files):
            raise ValueError(f"{name} 跨平台回读不一致")
        sums.append(f"{_sha(archive.read_bytes())}  {archive.name}\n")
    (archives / "SHA256SUMS").write_text("".join(sums))
    archives.rename(dest)


def main() -> None:
    """分别使用支持指定目标的 mei 生成配套双包，不调用平台命令执行器。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--target", required=True, choices=["windows-x86_64", "darwin-arm64"])
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.is_symlink():
        parser.error("请指定新目录")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        _stage(args.source, args.target, Path(temp), args.out)


if __name__ == "__main__":
    main()
