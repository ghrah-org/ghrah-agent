"""Agent 随包交付的 Workspace 能力和支持的精确执行引用。"""

import tomllib
from importlib.resources import files
from importlib.resources.abc import Traversable

from ghrah.legacy.ability.records import ToolRef

from .ability_hosts import CONTRACT

__all__ = [
    "BUNDLED_REFS",
    "CONTRACT",
    "EDIT",
    "FILE_REFS",
    "LEGACY_SHELL",
    "PAGED_READS",
    "READONLY",
    "READS",
    "REQUEST_WRITE",
    "REQUEST_WRITES",
    "SHELL",
    "SHELLS",
    "WRITE",
    "bundled_refs",
]

READONLY = ("list_directory", "read_file", "search_files")
_FS = "ghrah.fs"
_COMPLETE_VERSIONS = ("0.4.0", "0.5.0")
WRITE = ToolRef(_FS, "0.1.0", "write_file")
EDIT = ToolRef(_FS, "0.5.0", "edit_file")
REQUEST_WRITE = ToolRef(_FS, "0.3.0", "write_file")
REQUEST_WRITES = (
    REQUEST_WRITE,
    *(ToolRef(_FS, version, "write_file") for version in _COMPLETE_VERSIONS),
)
LEGACY_SHELL = ToolRef("ghrah.shell", "0.1.0", "execute_command")
SHELL = ToolRef("ghrah.shell", "0.2.0", "execute_command")
SHELLS = (LEGACY_SHELL, SHELL)
PAGED_READS = tuple(
    ToolRef(_FS, version, member)
    for version in ("0.2.0", *_COMPLETE_VERSIONS)
    for member in ("read_file", "search_files")
)
READS = (
    *(ToolRef(_FS, "0.1.0", member) for member in READONLY),
    *(ToolRef(_FS, version, "list_directory") for version in _COMPLETE_VERSIONS),
    *PAGED_READS,
)


def bundled_refs(root: Traversable) -> tuple[ToolRef, ...]:
    """只发布制品实际随附的版本，同名但未经接入的成员不能获得处理器。"""
    with (root / "host.toml").open("rb") as source:
        packages = tomllib.load(source)["packages"]
    refs = []
    for item in packages:
        package, version = item["package"], item["version"]
        if package not in (_FS, SHELL.package):
            continue
        expected = tuple(
            ref
            for ref in (*READS, WRITE, EDIT, *REQUEST_WRITES, *SHELLS)
            if ref.package == package and ref.version == version
        )
        if (
            not expected
            or sorted(item["readonly"]) != sorted(ref.member for ref in expected if ref in READS)
            or item.get("requests", {})
            != {
                ref.member: "workspace_shell" if ref == SHELL else "workspace_write"
                for ref in expected
                if ref in (*REQUEST_WRITES, SHELL)
            }
            or item.get("approvals", {})
            != {
                ref.member: kind
                for ref, kind in (
                    (WRITE, "workspace_write"),
                    (EDIT, "workspace_write"),
                    (LEGACY_SHELL, "workspace_shell"),
                )
                if ref in expected
            }
        ):
            raise ValueError(f"Workspace 宿主供给与随包声明不一致 {package}@{version}")
        refs.extend(expected)
    return tuple(refs)


BUNDLED_REFS = bundled_refs(files(__package__) / "ability_packages")
FILE_REFS: tuple[ToolRef, ...] = tuple(ref for ref in BUNDLED_REFS if ref.package == _FS)
