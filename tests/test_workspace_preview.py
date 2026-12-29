"""Workspace 只读目录浏览与有界文件预览的边界与安全测试。"""

import base64
import struct
import zlib
from pathlib import Path

import pytest

from ghrah_subject.projects import Projects
from ghrah_subject.storage import SubjectError, open_database
from ghrah_subject.workspace_preview import (
    CHUNK_BYTES,
    MAX_IMAGE_BYTES,
    MAX_TEXT_BYTES,
    WorkspacePreview,
)
from ghrah_subject.workspaces import Workspaces


def _minimal_png() -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return (
            struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    idat = zlib.compress(b"\x00\xff\x00\x00")
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


async def test_browse_and_preview_text_image_binary_and_chunks(tmp_path: Path):
    root = tmp_path / "workspace"
    (root / "sub").mkdir(parents=True)
    (root / "notes.md").write_text("# 九夏说明\n内容正常", encoding="utf-8")
    (root / "sub" / "icon.svg").write_text("<svg><script>alert(1)</script></svg>", encoding="utf-8")
    (root / "blob.bin").write_bytes(b"\x00\x01\x02\xff\xfe")
    png_bytes = _minimal_png()
    (root / "sub" / "sample.png").write_bytes(png_bytes)

    # 构造跨越 24 KiB 分块边界的多字节中文文本，确保切块不撕裂 UTF-8 字符。
    chinese_text = "甲乙丙丁" * (CHUNK_BYTES // 3)
    (root / "long-cn.txt").write_text(chinese_text, encoding="utf-8")
    (root / "huge.txt").write_text("a" * (MAX_TEXT_BYTES + 2048), encoding="utf-8")

    with open_database(tmp_path / "subject.db") as db:
        projects = Projects(db)
        workspaces = Workspaces(db, project_data_root=tmp_path / "projects")
        preview = WorkspacePreview(workspaces)

        project = projects.create("tester", request_id="p1", name="研发项目").value
        mounted = workspaces.attach(
            "tester",
            request_id="w1",
            project_id=project["project_id"],
            expected_revision=0,
            name="代码目录",
            path=str(root),
        ).value
        pid, wid = project["project_id"], mounted["workspace_id"]

        page1 = await preview.browse(project_id=pid, workspace_id=wid, limit=2)
        assert page1["workspace_name"] == "代码目录"
        assert page1["path"] == ""
        assert page1["parent"] is None
        assert page1["entries"][0]["kind"] == "directory"
        assert page1["entries"][0]["name"] == "sub"
        assert page1["next_offset"] == 2

        page2 = await preview.browse(
            project_id=pid, workspace_id=wid, offset=page1["next_offset"], limit=10
        )
        assert page2["next_offset"] is None
        names = [item["name"] for item in (*page1["entries"], *page2["entries"])]
        assert names == ["sub", "blob.bin", "huge.txt", "long-cn.txt", "notes.md"]

        sub_listing = await preview.browse(project_id=pid, workspace_id=wid, path="sub")
        assert sub_listing["parent"] == ""
        assert [item["name"] for item in sub_listing["entries"]] == ["icon.svg", "sample.png"]

        note = await preview.preview(project_id=pid, workspace_id=wid, path="notes.md")
        assert note["kind"] == "text"
        assert note["mime"] == "text/markdown"
        assert note["content"] == "# 九夏说明\n内容正常"
        assert note["truncated"] is False
        assert note["next_offset"] is None

        svg = await preview.preview(project_id=pid, workspace_id=wid, path="sub/icon.svg")
        assert svg["kind"] == "text"
        assert "<script>" in svg["content"]

        binary = await preview.preview(project_id=pid, workspace_id=wid, path="blob.bin")
        assert binary["kind"] == "binary"
        assert "content" not in binary

        image_parts: list[bytes] = []
        offset: int | None = 0
        while offset is not None:
            chunk = await preview.preview(
                project_id=pid, workspace_id=wid, path="sub/sample.png", offset=offset
            )
            assert chunk["kind"] == "image"
            assert chunk["mime"] == "image/png"
            image_parts.append(base64.b64decode(chunk["data"]))
            offset = chunk["next_offset"]
        assert b"".join(image_parts) == png_bytes

        text_parts: list[str] = []
        offset = 0
        while offset is not None:
            chunk = await preview.preview(
                project_id=pid, workspace_id=wid, path="long-cn.txt", offset=offset
            )
            assert chunk["kind"] == "text"
            text_parts.append(chunk["content"])
            offset = chunk["next_offset"]
        assert "".join(text_parts) == chinese_text

        huge_chunk = await preview.preview(project_id=pid, workspace_id=wid, path="huge.txt")
        assert huge_chunk["kind"] == "text"
        assert huge_chunk["truncated"] is True

        # 已归档项目保持只读，但允许浏览与预览已关联目录。
        projects.archive(project_id=pid, expected_revision=project["revision"])
        archived_note = await preview.preview(project_id=pid, workspace_id=wid, path="notes.md")
        assert archived_note["content"] == "# 九夏说明\n内容正常"


async def test_preview_enforces_symlinks_traversal_private_mounts_and_size_limit(tmp_path: Path):
    outside = tmp_path / "outside.txt"
    outside.write_text("机密外部文件", encoding="utf-8")
    outside_dir = tmp_path / "outside-dir"
    outside_dir.mkdir()
    (outside_dir / "leak.txt").write_text("外部目录内容", encoding="utf-8")

    shared = tmp_path / "shared"
    private_b = shared / "private-b"
    private_b.mkdir(parents=True)
    (shared / "ok.txt").write_text("正常内容", encoding="utf-8")
    (private_b / "secret.txt").write_text("他项目独占", encoding="utf-8")
    (shared / "link-file.txt").symlink_to(outside)
    (shared / "link-dir").symlink_to(outside_dir)
    oversized_png = _minimal_png() + (b"\x00" * (MAX_IMAGE_BYTES + 16))
    (shared / "big.png").write_bytes(oversized_png)

    with open_database(tmp_path / "subject.db") as db:
        projects = Projects(db)
        workspaces = Workspaces(db, project_data_root=tmp_path / "projects")
        preview = WorkspacePreview(workspaces)

        proj_a = projects.create("tester", request_id="pa", name="项目甲").value
        proj_b = projects.create("tester", request_id="pb", name="项目乙").value
        ws_a = workspaces.attach(
            "tester",
            request_id="wa",
            project_id=proj_a["project_id"],
            expected_revision=0,
            name="共享根",
            path=str(shared),
        ).value
        ws_b = workspaces.attach(
            "tester",
            request_id="wb",
            project_id=proj_b["project_id"],
            expected_revision=0,
            name="乙独占",
            path=str(private_b),
        ).value

        listing = await preview.browse(
            project_id=proj_a["project_id"], workspace_id=ws_a["workspace_id"]
        )
        listed_names = [item["name"] for item in listing["entries"]]
        assert "ok.txt" in listed_names
        assert "private-b" not in listed_names
        assert "link-file.txt" not in listed_names
        assert "link-dir" not in listed_names

        for bad_path in ("../outside.txt", "/etc/passwd", "link-file.txt", "link-dir/leak.txt"):
            with pytest.raises(SubjectError) as exc_info:
                await preview.preview(
                    project_id=proj_a["project_id"],
                    workspace_id=ws_a["workspace_id"],
                    path=bad_path,
                )
            assert exc_info.value.code == "ACCESS_DENIED"

        with pytest.raises(SubjectError) as exc_info:
            await preview.browse(
                project_id=proj_a["project_id"],
                workspace_id=ws_a["workspace_id"],
                path="private-b",
            )
        assert exc_info.value.code == "ACCESS_DENIED"

        with pytest.raises(SubjectError) as exc_info:
            await preview.preview(
                project_id=proj_a["project_id"],
                workspace_id=ws_b["workspace_id"],
                path="secret.txt",
            )
        assert exc_info.value.code == "NOT_FOUND"

        big = await preview.preview(
            project_id=proj_a["project_id"],
            workspace_id=ws_a["workspace_id"],
            path="big.png",
        )
        assert big["kind"] == "too_large"
        assert big["max_bytes"] == MAX_IMAGE_BYTES
