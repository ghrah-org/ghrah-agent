"""从组件和服务声明提取随 wheel 发布的 Subject 合同。"""

import argparse
import json
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "src/ghrah_subject/bootstrap/subject_contract.json"


def room_profiles(service: dict) -> dict:
    """从独立组件提取 Room 路径、嵌套上传声明和 RPC 请求动作。"""
    profiles = {}
    for name in ("project", "abilities"):
        feature = service["observer"][name]
        requests = [
            route["action"]
            for route in feature["routes"].values()
            if route["action"] == "room_human_input_respond"
        ]
        profile = {
            "scheme": feature["scheme"],
            "resource": feature["resource"],
            "rpc_request_actions": requests,
            "routes": [
                route
                for key, route in feature["routes"].items()
                if key.startswith("room-")
                or route["action"].startswith("room_")
                or route["path"].startswith(("/api/project-room/", "/api/subject/project/room-"))
                or any(str(v).startswith("room_") for v in route.get("upload", {}).values())
            ],
        }
        profiles[name] = profile
    return profiles


def contract(root: Path = ROOT) -> dict:
    """构建时核对两种发布模式，仅生命周期发布动作不同。"""
    with (root / "component.toml").open("rb") as file:
        provider = tomllib.load(file)["providers"]["subject"]
    with (root / "services/subject.toml").open("rb") as file:
        service = tomllib.load(file)
    schemes = provider["schemes"]
    other = service["schemes"]
    lifecycle = other["lifecycle"]["actions"]
    lifecycle[lifecycle.index("publish_ui")] = "publish"
    for name in schemes.keys() | other.keys():
        if schemes.get(name) != other.get(name):
            raise ValueError(f"Scheme 声明不一致 {name}: {schemes.get(name)} / {other.get(name)}")
    feature = service["observer"]["abilities"]
    for action in (
        "personal_chat_list",
        "personal_chat_model",
        "personal_chat_send",
        "personal_chat_files",
        "personal_chat_workspaces",
        "personal_chat_switch",
        "personal_chat_draft",
        "personal_chat_skills",
        "personal_chat_skill_set",
    ):
        slug = action.replace("_", "-")
        route = feature["routes"][slug]
        if (route["method"], route["path"], route["action"]) != (
            "POST",
            "/api/subject/project/" + slug,
            action,
        ) or action not in schemes["project"]["actions"]:
            raise ValueError(f"个人助手登记不一致 {action}")
    return {
        "schemes": schemes,
        "rooms": room_profiles(service),
        "bindings": {key: provider["bindings"][key] for key in ("project", "agent-templates")},
        "scheme": feature["scheme"],
        "resource": feature["resource"],
        "routes": {
            k: v
            for k, v in feature["routes"].items()
            if k.startswith("template-")
            or v["action"].startswith("template_")
            or k == "project-agent-create"
            or v["action"] == "project_agent_create"
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    text = json.dumps(contract(), ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if OUT.read_text(encoding="utf-8") != text:
            raise SystemExit("Subject 随包声明与组件或服务不一致")
    else:
        OUT.write_text(text, encoding="utf-8")
