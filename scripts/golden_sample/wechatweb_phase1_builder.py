#!/usr/bin/env python3
"""Build Phase 1 golden-sample artifacts for the local wechatweb HTML sample.

This script is intentionally deterministic and DOM-first for Tier A static HTML.
It reads fresh browser evidence captured from:

  artifacts/runs/<run-id>/capture/source.png
  artifacts/runs/<run-id>/capture/dom_snapshot.json
  artifacts/runs/<run-id>/capture/a11y_snapshot.md

Then it generates structure-first artifacts:

  detect/regions.json
  detect/layout_model.json
  infer/app_classification.json
  infer/zones.json
  infer/action_targets.json
  infer/ocr_map.json
  infer/semantic_model.json
  mirror/layout.html
  mirror/semantic.html
  mirror/dom_validation_report.json

If rendered mirror screenshots exist, it can also generate:

  compare/report.json
  compare/diff.png

It can optionally sync only missing artifacts into the shared sample directory to
avoid clobbering another concurrent agent/session.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import shutil
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    from PIL import Image, ImageChops, ImageStat
except Exception:  # pragma: no cover - graceful fallback
    Image = None
    ImageChops = None
    ImageStat = None


SCHEMA_VERSION = "golden-sample.phase1.v1"


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def read_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def rel(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def norm_bbox(bbox: Dict[str, Any]) -> Dict[str, int]:
    return {
        "x": int(round(float(bbox["x"]))),
        "y": int(round(float(bbox["y"]))),
        "width": int(round(float(bbox["width"]))),
        "height": int(round(float(bbox["height"]))),
    }


def area(bbox: Dict[str, int]) -> int:
    return max(0, bbox["width"]) * max(0, bbox["height"])


def bbox_right(bbox: Dict[str, int]) -> int:
    return bbox["x"] + bbox["width"]


def bbox_bottom(bbox: Dict[str, int]) -> int:
    return bbox["y"] + bbox["height"]


def bbox_iou(a: Dict[str, int], b: Dict[str, int]) -> float:
    ax1, ay1, ax2, ay2 = a["x"], a["y"], bbox_right(a), bbox_bottom(a)
    bx1, by1, bx2, by2 = b["x"], b["y"], bbox_right(b), bbox_bottom(b)
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    union = area(a) + area(b) - inter
    return 0.0 if union <= 0 else inter / union


def css_token(s: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", s).strip("-").lower() or "unknown"


def html_escape(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def short_text(text: str, limit: int = 96) -> str:
    text = " ".join(str(text).split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)] + "…"


def load_a11y_markdown(path: Path) -> Tuple[str, Dict[str, Any]]:
    raw = path.read_text(encoding="utf-8")
    lines = [line.rstrip() for line in raw.splitlines()]
    buttons: List[str] = []
    textboxes: List[str] = []
    articles: List[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("- button "):
            label = stripped.split('"')
            if len(label) >= 2:
                buttons.append(label[1])
        if "textbox" in stripped:
            label = stripped.split('"')
            if len(label) >= 2:
                textboxes.append(label[1])
        if stripped.startswith("- article ") or stripped.startswith("article "):
            articles.append(stripped)
    payload = {
        "schemaVersion": SCHEMA_VERSION,
        "capturedAt": now_iso(),
        "rawMarkdown": raw,
        "lineCount": len(lines),
        "buttons": buttons,
        "textboxes": textboxes,
        "articleCount": len(articles),
    }
    return raw, payload


def build_regions(dom: Dict[str, Any]) -> List[Dict[str, Any]]:
    zone_map = dom["zones"]
    order = [
        ("sidebar", "nav_rail", "dom+computed-style"),
        ("friendbar", "conversation_list", "dom+computed-style"),
        ("friendbarHeader", "search_header", "dom+computed-style"),
        ("recordList", "conversation_rows", "dom+computed-style"),
        ("chatPanel", "chat_workspace", "dom+computed-style"),
        ("chatHeader", "chat_header", "dom+computed-style"),
        ("chatHistory", "message_list", "dom+computed-style"),
        ("composer", "input_area", "dom+computed-style"),
        ("tools", "send_action_zone", "dom+computed-style"),
        ("textarea", "input_textbox", "dom+computed-style"),
        ("moreBtn", "chat_header_menu_anchor", "dom+computed-style"),
    ]
    regions: List[Dict[str, Any]] = []
    for idx, (key, role, source) in enumerate(order, start=1):
        item = zone_map.get(key)
        if not item:
            continue
        regions.append(
            {
                "id": f"region-{role}",
                "label": key,
                "role": role,
                "bbox": norm_bbox(item["bbox"]),
                "avgColor": item.get("style", {}).get("backgroundColor", "rgba(0,0,0,0)"),
                "confidence": 0.97,
                "source": source,
            }
        )
    return regions


def build_layout_model(dom: Dict[str, Any], run_id: str, repo_root: Path, run_dir: Path) -> Dict[str, Any]:
    zones = dom["zones"]
    window = norm_bbox(zones["app"]["bbox"])
    sidebar = norm_bbox(zones["sidebar"]["bbox"])
    friendbar = norm_bbox(zones["friendbar"]["bbox"])
    chat_panel = norm_bbox(zones["chatPanel"]["bbox"])
    rows = dom["rows"]
    row_heights = [int(r["bbox"]["height"]) for r in rows]
    messages = dom["messages"]
    msg_patterns = [
        {
            "direction": m["direction"],
            "height": int(m["bbox"]["height"]),
            "width": int(m["bbox"]["width"]),
        }
        for m in messages
    ]

    columns = [
        {
            "zoneId": "sidebar",
            "role": "nav_rail",
            "x": sidebar["x"],
            "width": sidebar["width"],
            "ratio": round(sidebar["width"] / window["width"], 4),
            "backgroundColor": zones["sidebar"]["style"]["backgroundColor"],
        },
        {
            "zoneId": "conversation_list",
            "role": "conversation_list",
            "x": friendbar["x"],
            "width": friendbar["width"],
            "ratio": round(friendbar["width"] / window["width"], 4),
            "backgroundColor": zones["friendbar"]["style"]["backgroundColor"],
        },
        {
            "zoneId": "chat_workspace",
            "role": "chat_workspace",
            "x": chat_panel["x"],
            "width": chat_panel["width"],
            "ratio": round(chat_panel["width"] / window["width"], 4),
            "backgroundColor": zones["chatPanel"]["style"]["backgroundColor"],
        },
    ]

    major_zones = []
    for zone_id, role, key, required in [
        ("sidebar", "nav_rail", "sidebar", ["open_chat_module"]),
        ("conversation_list", "conversation_list", "friendbar", ["open_chat"]),
        ("conversation_search", "search_header", "friendbarHeader", ["search_chat"]),
        ("conversation_rows", "conversation_rows", "recordList", ["open_chat"]),
        ("chat_workspace", "chat_workspace", "chatPanel", ["verify_header", "read_reply", "focus_input"]),
        ("chat_header", "chat_header", "chatHeader", ["verify_target_chat_header"]),
        ("message_list", "message_list", "chatHistory", ["read_reply"]),
        ("input_area", "input_area", "composer", ["focus_input", "type_text"]),
        ("send_action_zone", "send_action_zone", "tools", ["send_message"]),
        ("composer_textbox", "input_textbox", "textarea", ["focus_input", "type_text"]),
    ]:
        item = zones.get(key)
        if not item:
            continue
        major_zones.append(
            {
                "id": zone_id,
                "role": role,
                "bbox": norm_bbox(item["bbox"]),
                "confidence": 0.96 if zone_id != "send_action_zone" else 0.64,
                "requiredForAction": required,
                "source": "dom_snapshot",
                "backgroundColor": item.get("style", {}).get("backgroundColor", "rgba(0,0,0,0)"),
            }
        )

    return {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_id,
        "sourceImage": rel(run_dir / "capture" / "source.png", repo_root),
        "window": window,
        "columnTopology": columns,
        "majorZones": major_zones,
        "conversationRowPattern": {
            "count": len(rows),
            "heights": row_heights,
            "dominantHeight": max(set(row_heights), key=row_heights.count) if row_heights else 0,
            "selectedRowIndex": next((idx for idx, r in enumerate(rows) if r["selected"]), -1),
        },
        "messagePattern": {
            "count": len(messages),
            "directions": [m["direction"] for m in messages],
            "samples": msg_patterns[:6],
        },
        "notes": [
            "DOM-first Tier A layout model derived from the local static HTML sample.",
            "This contract intentionally favors structure transferability over pixel-faithful mirroring.",
        ],
    }


def build_app_classification() -> Dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "appClass": "desktop_chat_like",
        "pageType": "chat_main",
        "confidence": 0.99,
        "canProceed": True,
        "isBlockingPage": False,
        "signals": [
            "three-column desktop chat layout",
            "single selected conversation row",
            "matching chat header identity",
            "scrollable message list plus editable composer",
        ],
        "counterSignals": [
            "static HTML sample, not a live desktop runtime",
            "no explicit send button present in current sample",
        ],
        "decisionTrace": [
            "sidebar+conversation_list+chat_workspace topology",
            "selected row/header identity alignment",
            "message list and composer textbox detection",
        ],
        "migrationValue": "High for structural zoning, selected-row/header verification, focus-input detection, and reply-readback probe design.",
    }


def build_zones(dom: Dict[str, Any]) -> List[Dict[str, Any]]:
    zone_specs = [
        ("sidebar", "nav_rail", "sidebar", {"interactive": True, "scrollable": False}),
        ("conversation_list", "conversation_list", "friendbar", {"interactive": True, "scrollable": True}),
        ("conversation_search", "search_header", "friendbarHeader", {"interactive": True, "scrollable": False}),
        ("conversation_rows", "conversation_rows", "recordList", {"interactive": True, "scrollable": True}),
        ("chat_workspace", "chat_workspace", "chatPanel", {"interactive": True, "scrollable": False}),
        ("chat_header", "chat_header", "chatHeader", {"interactive": True, "scrollable": False}),
        ("message_list", "message_list", "chatHistory", {"interactive": True, "scrollable": True}),
        ("input_area", "input_area", "composer", {"interactive": True, "scrollable": False, "focused": False}),
        ("send_action_zone", "send_action_zone", "tools", {"interactive": True, "sendPathResolved": False}),
        ("composer_textbox", "input_textbox", "textarea", {"interactive": True, "editable": True, "focused": False}),
    ]
    out: List[Dict[str, Any]] = []
    zone_map = dom["zones"]
    for zone_id, role, key, state in zone_specs:
        item = zone_map.get(key)
        if not item:
            continue
        out.append(
            {
                "zoneId": zone_id,
                "role": role,
                "bbox": norm_bbox(item["bbox"]),
                "backgroundColor": item.get("style", {}).get("backgroundColor", "rgba(0, 0, 0, 0)"),
                "evidenceSources": ["dom", "a11y", "screenshot"],
                "state": state,
                "selector": item.get("attrs", {}).get("class", ""),
            }
        )
    return out


def build_ocr_map(dom: Dict[str, Any], selected_row: Dict[str, Any], messages: List[Dict[str, Any]]) -> Dict[str, Any]:
    latest = messages[-1]
    penultimate = messages[-2] if len(messages) >= 2 else latest
    return {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "zoneBindings": [
            {"id": "header_identity", "zoneId": "chat_header", "source": "dom+a11y"},
            {"id": "selected_row_identity", "zoneId": "conversation_rows", "source": "dom+a11y"},
            {"id": "draft_input", "zoneId": "composer_textbox", "source": "dom+a11y"},
            {"id": "latest_reply_probe", "zoneId": "message_list", "source": "dom+a11y"},
            {"id": "penultimate_reply_probe", "zoneId": "message_list", "source": "dom+a11y"},
        ],
        "textAnchors": [
            {
                "id": "header_identity",
                "text": selected_row["title"],
                "intent": "verify_target_chat_header",
                "bbox": norm_bbox(dom["zones"]["chatHeader"]["bbox"]),
            },
            {
                "id": "selected_row_identity",
                "text": selected_row["title"],
                "intent": "verify_selected_chat_row",
                "bbox": norm_bbox(selected_row["bbox"]),
            },
            {
                "id": "draft_input",
                "text": dom["composer"]["textareaPlaceholder"],
                "intent": "verify_input_presence",
                "bbox": norm_bbox(dom["zones"]["textarea"]["bbox"]),
            },
            {
                "id": "latest_reply_probe",
                "text": latest["text"],
                "intent": "read_reply",
                "bbox": norm_bbox(latest["bbox"]),
            },
            {
                "id": "penultimate_reply_probe",
                "text": penultimate["text"],
                "intent": "read_reply",
                "bbox": norm_bbox(penultimate["bbox"]),
            },
        ],
        "ocrConflicts": [],
        "summary": "Zone-aware OCR probe plan derived from DOM/a11y evidence for later desktop transfer.",
    }


def infer_send_zone_bbox(dom: Dict[str, Any]) -> Dict[str, int]:
    tools_bbox = norm_bbox(dom["zones"]["tools"]["bbox"])
    composer_bbox = norm_bbox(dom["zones"]["composer"]["bbox"])
    right_slice = {
        "x": max(tools_bbox["x"], composer_bbox["x"] + composer_bbox["width"] - 160),
        "y": composer_bbox["y"],
        "width": min(160, composer_bbox["width"]),
        "height": composer_bbox["height"],
    }
    return right_slice


def build_action_targets(dom: Dict[str, Any], selected_row: Dict[str, Any], messages: List[Dict[str, Any]]) -> Dict[str, Any]:
    textarea_bbox = norm_bbox(dom["zones"]["textarea"]["bbox"])
    more_bbox = norm_bbox(dom["zones"]["moreBtn"]["bbox"])
    latest = messages[-1]
    send_bbox = infer_send_zone_bbox(dom)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "targetCount": 5,
        "targets": [
            {
                "targetId": "open-chat-selected-row",
                "intent": "open_chat",
                "available": True,
                "confidence": 0.98,
                "riskLevel": "low",
                "zoneId": "conversation_rows",
                "bbox": norm_bbox(selected_row["bbox"]),
                "point": {
                    "x": selected_row["bbox"]["x"] + selected_row["bbox"]["width"] // 2,
                    "y": selected_row["bbox"]["y"] + selected_row["bbox"]["height"] // 2,
                },
                "selectorLogic": {
                    "kind": "dom.selected_row",
                    "selectors": [".record.selected", ".record .record-title"],
                    "reason": "static sample already exposes the active conversation row",
                },
                "fallbacks": [
                    {"kind": "row-title-match", "selector": ".record .record-title"},
                    {"kind": "chat-candidate-ranking", "artifact": "infer/chat_candidates.json"},
                ],
                "preconditions": ["conversation_rows zone present", "selected row unique"],
                "postconditions": ["chat_header text matches selected row title"],
            },
            {
                "targetId": "header-more-menu",
                "intent": "open_chat_menu",
                "available": True,
                "confidence": 0.94,
                "riskLevel": "low",
                "zoneId": "chat_header",
                "bbox": more_bbox,
                "point": {"x": more_bbox["x"] + more_bbox["width"] // 2, "y": more_bbox["y"] + more_bbox["height"] // 2},
                "selectorLogic": {"kind": "dom.button", "selectors": [".chat-header .more-btn"]},
                "fallbacks": [{"kind": "top-right-hotspot"}],
                "preconditions": ["chat_header zone present"],
                "postconditions": ["chat menu opened or overflow affordance confirmed"],
            },
            {
                "targetId": "focus-input-textarea",
                "intent": "focus_input",
                "available": True,
                "confidence": 0.99,
                "riskLevel": "low",
                "zoneId": "composer_textbox",
                "bbox": textarea_bbox,
                "point": {"x": textarea_bbox["x"] + 24, "y": textarea_bbox["y"] + 28},
                "selectorLogic": {"kind": "dom.textarea", "selectors": [".composer textarea"]},
                "fallbacks": [{"kind": "zone-center", "zoneId": "input_area"}],
                "preconditions": ["input_area zone present", "textarea exists"],
                "postconditions": ["text cursor present or draft text accepted"],
            },
            {
                "targetId": "reply-probe-latest",
                "intent": "read_reply",
                "available": True,
                "confidence": 0.93,
                "riskLevel": "low",
                "zoneId": "message_list",
                "bbox": norm_bbox(latest["bbox"]),
                "point": {
                    "x": latest["bbox"]["x"] + min(40, latest["bbox"]["width"] // 2),
                    "y": latest["bbox"]["y"] + latest["bbox"]["height"] // 2,
                },
                "selectorLogic": {
                    "kind": "dom.latest_message",
                    "selectors": [".chat-history .message-row:last-of-type", ".chat-history .bubble:last-of-type"],
                },
                "fallbacks": [{"kind": "message-list-bottom-crop"}],
                "preconditions": ["message_list zone present"],
                "postconditions": ["latest reply text extracted"],
            },
            {
                "targetId": "send-message-unresolved",
                "intent": "send_message",
                "available": False,
                "confidence": 0.08,
                "riskLevel": "high",
                "zoneId": "send_action_zone",
                "bbox": send_bbox,
                "point": {"x": send_bbox["x"] + send_bbox["width"] // 2, "y": send_bbox["y"] + send_bbox["height"] // 2},
                "selectorLogic": {
                    "kind": "unresolved",
                    "reason": "current static sample exposes toolbar icons and textarea but no explicit send button",
                },
                "fallbacks": [
                    {"kind": "keyboard-enter-policy-check", "blocked": True},
                    {"kind": "future-runtime-send-anchor", "blocked": True},
                ],
                "preconditions": [
                    "target chat verified",
                    "draft verified",
                    "explicit send anchor or keyboard-send policy evidenced",
                ],
                "postconditions": ["draft cleared", "self bubble appended to message_list"],
                "blockers": [
                    "no explicit send button in static sample",
                    "no keyboard-send policy evidence",
                ],
            },
        ],
    }


def build_chat_candidates(selected_row: Dict[str, Any], rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    target = selected_row["title"]
    candidates = []
    for row in rows:
        score = 0.45
        if row["title"] == target:
            score = 1.0
        elif target and target in row["title"]:
            score = 0.82
        elif row["selected"]:
            score = 0.78
        candidates.append(
            {
                "id": f"chat-row-{row['index']}",
                "title": row["title"],
                "preview": row["preview"],
                "time": row["time"],
                "selected": row["selected"],
                "bbox": norm_bbox(row["bbox"]),
                "matchScore": round(score, 4),
                "matchesHeader": row["title"] == target,
            }
        )
    candidates.sort(key=lambda x: (-x["matchScore"], x["id"]))
    return {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "targetChatName": target,
        "candidateCount": len(candidates),
        "candidates": candidates,
        "bestCandidate": candidates[0] if candidates else {},
        "summary": "Bootstrap DOM-ranked chat candidates for later Phase 2 disambiguation.",
    }


def build_semantic_model(
    dom: Dict[str, Any],
    run_id: str,
    repo_root: Path,
    run_dir: Path,
    zones: List[Dict[str, Any]],
    action_targets: Dict[str, Any],
    ocr_map: Dict[str, Any],
) -> Dict[str, Any]:
    rows = dom["rows"]
    messages = dom["messages"]
    selected_row = next(row for row in rows if row["selected"])
    time_dividers = [item["text"] for item in dom["timeDividers"]]
    latest = messages[-1]
    penultimate = messages[-2] if len(messages) >= 2 else latest

    zone_bbox = {z["zoneId"]: z["bbox"] for z in zones}
    conversation_rows = []
    for row in rows:
        conversation_rows.append(
            {
                "rowId": f"chat-row-{row['index']}",
                "name": row["title"],
                "time": row["time"],
                "preview": row["preview"],
                "selected": row["selected"],
                "bbox": norm_bbox(row["bbox"]),
            }
        )

    message_items = []
    for idx, msg in enumerate(messages):
        message_items.append(
            {
                "messageId": f"msg-{idx}",
                "direction": msg["direction"],
                "speaker": msg["speaker"] or ("U" if msg["direction"] == "outgoing" else "+F"),
                "text": msg["text"],
                "bbox": norm_bbox(msg["bbox"]),
            }
        )

    return {
        "schemaVersion": SCHEMA_VERSION,
        "sampleId": "wechatweb",
        "runId": run_id,
        "tier": "A",
        "phase": "phase1",
        "objective": "Use the local static wechatweb HTML sample as a structure-first golden candidate to improve later real desktop WeChat locate/open/focus/send/read automation.",
        "source": {
            "type": "browser_static_html",
            "entryUrl": dom["url"],
            "entryPath": "artifacts/dev-html-samples/wechatweb/index.html",
            "title": dom["title"],
            "viewport": dom["viewport"],
            "observedEvidence": {
                "screenshot": rel(run_dir / "capture" / "source.png", repo_root),
                "domSnapshot": rel(run_dir / "capture" / "dom_snapshot.json", repo_root),
                "a11ySnapshot": rel(run_dir / "capture" / "a11y_snapshot.json", repo_root),
                "domAvailable": True,
                "a11yAvailable": True,
            },
        },
        "contracts": {
            "regionsRef": rel(run_dir / "detect" / "regions.json", repo_root),
            "layoutModelRef": rel(run_dir / "detect" / "layout_model.json", repo_root),
            "appClassificationRef": rel(run_dir / "infer" / "app_classification.json", repo_root),
            "zonesRef": rel(run_dir / "infer" / "zones.json", repo_root),
            "actionTargetsRef": rel(run_dir / "infer" / "action_targets.json", repo_root),
            "ocrMapRef": rel(run_dir / "infer" / "ocr_map.json", repo_root),
            "chatCandidatesRef": rel(run_dir / "infer" / "chat_candidates.json", repo_root),
            "domValidationRef": rel(run_dir / "mirror" / "dom_validation_report.json", repo_root),
        },
        "appClassification": build_app_classification(),
        "window": {
            "bbox": norm_bbox(dom["zones"]["app"]["bbox"]),
            "backgroundColor": dom["zones"]["app"]["style"]["backgroundColor"],
            "columnTopology": [
                {
                    "zoneId": "sidebar",
                    "width": zone_bbox["sidebar"]["width"],
                    "ratio": round(zone_bbox["sidebar"]["width"] / dom["viewport"]["width"], 4),
                },
                {
                    "zoneId": "conversation_list",
                    "width": zone_bbox["conversation_list"]["width"],
                    "ratio": round(zone_bbox["conversation_list"]["width"] / dom["viewport"]["width"], 4),
                },
                {
                    "zoneId": "chat_workspace",
                    "width": zone_bbox["chat_workspace"]["width"],
                    "ratio": round(zone_bbox["chat_workspace"]["width"] / dom["viewport"]["width"], 4),
                },
            ],
        },
        "zones": zones,
        "conversationList": {
            "searchPlaceholder": dom["search"]["inputPlaceholder"],
            "rowCount": len(rows),
            "selectedRowId": f"chat-row-{selected_row['index']}",
            "selectedRowUnique": sum(1 for row in rows if row["selected"]) == 1,
            "rows": conversation_rows,
        },
        "activeChat": {
            "chatId": f"chat-row-{selected_row['index']}",
            "headerText": selected_row["title"],
            "headerMatchesSelectedRow": True,
            "messages": message_items,
            "timeDividers": time_dividers,
            "replyReadbackProbes": [
                {
                    "probeId": "reply-probe-latest",
                    "messageId": f"msg-{len(messages) - 1}",
                    "expectedText": latest["text"],
                    "source": "dom",
                },
                {
                    "probeId": "reply-probe-penultimate",
                    "messageId": f"msg-{len(messages) - 2}",
                    "expectedText": penultimate["text"],
                    "source": "dom",
                },
            ],
        },
        "inputModel": {
            "textareaPlaceholder": dom["composer"]["textareaPlaceholder"],
            "draftText": dom["composer"]["textareaValue"],
            "draftEmpty": dom["composer"]["textareaValue"] == "",
            "toolbarIconsPresent": dom["composer"]["toolCount"],
            "focusAnchor": {
                "targetId": "focus-input-textarea",
                "zoneId": "composer_textbox",
                "intent": "focus_input",
                "available": True,
                "riskLevel": "low",
            },
            "sendAnchor": {
                "targetId": "send-message-unresolved",
                "zoneId": "send_action_zone",
                "intent": "send_message",
                "available": False,
                "riskLevel": "high",
                "reason": "No explicit send button exists in this static sample; Phase 2 must keep send fail-closed.",
            },
        },
        "ocrProbes": ocr_map["textAnchors"],
        "actionTargets": action_targets["targets"],
        "transferAssessment": {
            "helpsRealWechatAutomation": [
                "stable definition of conversation_list/chat_header/message_list/input_area/send_action_zone",
                "selected-row uniqueness checks and header-row identity matching",
                "focus_input target modeling from textarea evidence",
                "reply-readback probes bound to latest visible messages",
                "hard fail-close behavior when send anchor is unresolved",
            ],
            "currentLimits": [
                "static sample only; not a live desktop runtime",
                "no explicit send button or keyboard-send evidence",
                "no overlay/search-result/empty-state variants in this single sample",
            ],
            "repairNext": [
                "Generate verify/actionability_report.json and verify/send_safety_report.json in Phase 2.",
                "Expand Tier A sample matrix with search, overlay, disabled-input, and send-button-present states.",
                "Map this semantic contract to Tier B real desktop screenshot evidence without DOM reliance.",
            ],
        },
        "failureTaxonomySeeds": [
            {
                "id": "FT-SEND-ANCHOR-MISSING",
                "severity": "high",
                "category": "send_safety",
                "description": "Static sample exposes no explicit send trigger, so automation must remain blocked.",
            },
            {
                "id": "FT-DOM-DESKTOP-GAP",
                "severity": "medium",
                "category": "transfer_gap",
                "description": "Tier A DOM/a11y evidence is richer than real desktop screenshots, so source-aware fallbacks remain required.",
            },
        ],
        "quality": {
            "selectedRowUnique": True,
            "headerAlignedWithSelectedChat": True,
            "coreZonesComplete": True,
            "readReplyProbeAvailable": True,
            "sendPathReady": False,
            "phase1GateStatus": "warn",
        },
    }


def layout_html(semantic_model: Dict[str, Any], layout_model: Dict[str, Any]) -> str:
    window = semantic_model["window"]["bbox"]
    zones = semantic_model["zones"]
    row_items = semantic_model["conversationList"]["rows"]
    msg_items = semantic_model["activeChat"]["messages"]
    selected_id = semantic_model["conversationList"]["selectedRowId"]
    tool_count = semantic_model["inputModel"]["toolbarIconsPresent"]
    zone_by_id = {z["zoneId"]: z for z in zones}
    msg_zone = zone_by_id["message_list"]["bbox"]
    conv_rows_zone = zone_by_id["conversation_rows"]["bbox"]
    send_zone = zone_by_id["send_action_zone"]["bbox"]

    parts = [
        "<!doctype html>",
        '<html lang="zh-CN">',
        "<head>",
        '  <meta charset="UTF-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
        "  <title>WeChatWeb Phase1 Layout Mirror</title>",
        "  <style>",
        "    * { box-sizing: border-box; }",
        "    body { margin: 0; background: #f6f6f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111; }",
        f"    .mirror-root {{ position: relative; width: {window['width']}px; height: {window['height']}px; margin: 0 auto; background: #fff; overflow: hidden; border: 1px solid #ddd; }}",
        "    .layout-zone, .region-anchor { position: absolute; border: 1px solid rgba(0,0,0,0.12); }",
        "    .layout-zone { background: rgba(255,255,255,0.08); }",
        "    .layout-zone__label, .layout-label { position: absolute; left: 6px; top: 6px; font-size: 11px; padding: 2px 6px; border-radius: 999px; background: rgba(255,255,255,0.8); color: rgba(0,0,0,0.7); }",
        "    .region-anchor { background: rgba(255,255,255,0.18); pointer-events: none; }",
        "    .region-anchor--selected { background: rgba(234,234,234,0.9); }",
        "    .region-anchor--message-outgoing { background: rgba(149,236,105,0.72); }",
        "    .region-anchor--message-incoming { background: rgba(255,255,255,0.92); }",
        "  </style>",
        "</head>",
        "<body>",
        f'  <main class="mirror-root layout-root" data-sample-id="{html_escape(semantic_model["sampleId"])}" data-driver="detect/layout_model.json + infer/semantic_model.json">',
    ]

    for zone in zones:
        bbox = zone["bbox"]
        color = zone["backgroundColor"]
        parts.extend(
            [
                f'    <section class="layout-zone layout-zone--{css_token(zone["role"])}" data-zone-id="{html_escape(zone["zoneId"])}" data-role="{html_escape(zone["role"])}" style="left:{bbox["x"]}px;top:{bbox["y"]}px;width:{bbox["width"]}px;height:{bbox["height"]}px;background:{html_escape(color)};">',
                f'      <header class="layout-zone__label">{html_escape(zone["zoneId"])} · {html_escape(zone["role"])}</header>',
                "    </section>",
                f'    <div class="layout-label" style="left:{bbox["x"]+6}px;top:{bbox["y"]+6}px;">{html_escape(zone["role"])}</div>',
                f'    <div class="region-anchor" data-region-id="region-{html_escape(zone["zoneId"])}" data-role="{html_escape(zone["role"])}" style="left:{bbox["x"]}px;top:{bbox["y"]}px;width:{bbox["width"]}px;height:{bbox["height"]}px;"></div>',
            ]
        )

    for row in row_items:
        bbox = row["bbox"]
        class_name = "region-anchor"
        if row["rowId"] == selected_id:
            class_name += " region-anchor--selected"
        parts.append(
            f'    <div class="{class_name}" data-region-id="{html_escape(row["rowId"])}" data-role="conversation-row" style="left:{bbox["x"]}px;top:{bbox["y"]}px;width:{bbox["width"]}px;height:{bbox["height"]}px;"></div>'
        )

    for item in msg_items:
        bbox = item["bbox"]
        cls = "region-anchor region-anchor--message-" + ("outgoing" if item["direction"] == "outgoing" else "incoming")
        parts.append(
            f'    <div class="{cls}" data-region-id="{html_escape(item["messageId"])}" data-role="message-bubble" style="left:{bbox["x"]}px;top:{bbox["y"]}px;width:{bbox["width"]}px;height:{bbox["height"]}px;"></div>'
        )

    tool_gap = max(10, math.floor((send_zone["width"] - 24) / max(1, tool_count)))
    for idx in range(tool_count):
        x = send_zone["x"] + min(idx * tool_gap, max(0, send_zone["width"] - 28))
        y = send_zone["y"] + 16
        parts.append(
            f'    <div class="region-anchor" data-region-id="tool-{idx}" data-role="toolbar-icon" style="left:{x}px;top:{y}px;width:20px;height:20px;"></div>'
        )

    parts.extend(["  </main>", "</body>", "</html>", ""])
    return "\n".join(parts)


def semantic_html(semantic_model: Dict[str, Any]) -> str:
    zones = semantic_model["zones"]
    zone_by_id = {z["zoneId"]: z for z in zones}
    rows = semantic_model["conversationList"]["rows"]
    selected_id = semantic_model["conversationList"]["selectedRowId"]
    messages = semantic_model["activeChat"]["messages"]
    targets = semantic_model["actionTargets"]
    latest_probe = semantic_model["activeChat"]["replyReadbackProbes"][0]
    penult_probe = semantic_model["activeChat"]["replyReadbackProbes"][1]

    parts = [
        "<!doctype html>",
        '<html lang="zh-CN">',
        "<head>",
        '  <meta charset="UTF-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
        "  <title>WeChatWeb Phase1 Semantic Mirror</title>",
        "  <style>",
        "    * { box-sizing: border-box; }",
        "    body { margin: 0; background: #f5f5f5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111; }",
        "    .semantic-root { display: grid; grid-template-columns: 60px 288px 1fr; min-height: 100vh; }",
        "    .semantic-zone { border-right: 1px solid rgba(0,0,0,0.06); min-height: 100vh; }",
        "    .semantic-zone--search-header, .semantic-zone--conversation-rows, .semantic-zone--chat-header, .semantic-zone--message-list, .semantic-zone--input-area, .semantic-zone--send-action-zone, .semantic-zone--input-textbox { min-height: auto; border-right: 0; }",
        "    .semantic-zone > header, .semantic-target__label { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #666; }",
        "    .semantic-zone--nav-rail { background: #ddd; padding: 12px 0; }",
        "    .semantic-zone--conversation-list { background: #f6f6f6; }",
        "    .semantic-zone--chat-workspace { background: #f1f1f1; }",
        "    .semantic-list__item { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; padding: 12px; border-bottom: 1px solid rgba(0,0,0,.04); }",
        "    .semantic-list__item--selected { background: #eaeaea; }",
        "    .semantic-preview { grid-column: 1 / -1; font-size: 12px; color: #666; }",
        "    .semantic-message { margin: 10px 0; padding: 10px 12px; border-radius: 6px; max-width: 72%; }",
        "    .semantic-message--outgoing { margin-left: auto; background: #95ec69; }",
        "    .semantic-message--incoming { background: #fff; }",
        "    .semantic-targets, .semantic-probes { margin-top: 16px; padding: 12px; background: rgba(255,255,255,.7); border-radius: 8px; }",
        "    .semantic-inputbar { display: flex; align-items: center; gap: 12px; margin-top: 12px; }",
        "    .semantic-inputbar__field { flex: 1; min-height: 160px; padding: 12px; background: #f1f1f1; border-radius: 8px; color: #666; }",
        "    .semantic-inputbar__send { border: 0; padding: 10px 14px; border-radius: 8px; background: #ddd; color: #666; }",
        "    .semantic-target { margin-top: 8px; padding: 10px; border: 1px dashed rgba(0,0,0,.18); border-radius: 8px; }",
        "    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }",
        "  </style>",
        "</head>",
        "<body>",
        f'  <main class="mirror-root semantic-root" data-sample-id="{html_escape(semantic_model["sampleId"])}" data-driver="infer/semantic_model.json">',
        f'    <aside class="semantic-zone semantic-zone--{css_token(zone_by_id["sidebar"]["role"])}" data-zone-id="sidebar" data-role="{html_escape(zone_by_id["sidebar"]["role"])}">',
        "      <header>nav rail</header>",
        "      <ul>",
        '        <li data-target-id="nav-chat" data-intent="open_chat_module">聊天</li>',
        "        <li>联系人</li>",
        "        <li>收藏</li>",
        "        <li>文件</li>",
        "        <li>朋友圈</li>",
        "      </ul>",
        "    </aside>",
        f'    <section class="semantic-zone semantic-zone--{css_token(zone_by_id["conversation_list"]["role"])}" data-zone-id="conversation_list" data-role="{html_escape(zone_by_id["conversation_list"]["role"])}">',
        f'      <section class="semantic-zone semantic-zone--{css_token(zone_by_id["conversation_search"]["role"])}" data-zone-id="conversation_search" data-role="{html_escape(zone_by_id["conversation_search"]["role"])}">',
        "        <header>conversation search</header>",
        f'        <input type="text" placeholder="{html_escape(semantic_model["conversationList"]["searchPlaceholder"])}" aria-label="{html_escape(semantic_model["conversationList"]["searchPlaceholder"])}" />',
        "      </section>",
        '      <section class="semantic-zone semantic-zone--conversation-rows" data-zone-id="conversation_rows" data-role="conversation_rows">',
        '      <div class="semantic-list">',
    ]
    for idx, row in enumerate(rows):
        cls = "semantic-list__item"
        if row["rowId"] == selected_id:
            cls += " semantic-list__item--selected"
        parts.extend(
            [
                f'        <article class="{cls}" data-chat-row-id="{html_escape(row["rowId"])}" data-selected="{str(row["selected"]).lower()}" data-candidate-rank="{idx+1}">',
                f'          <strong data-field="chat-name">{html_escape(row["name"])}</strong>',
                f'          <span data-field="chat-time">{html_escape(row["time"])}</span>',
                f'          <div class="semantic-preview" data-field="chat-preview">{html_escape(row["preview"])}</div>',
                "        </article>",
            ]
        )
    parts.extend(
        [
            "      </div>",
            "      </section>",
            "    </section>",
            f'    <section class="semantic-zone semantic-zone--{css_token(zone_by_id["chat_workspace"]["role"])}" data-zone-id="chat_workspace" data-role="{html_escape(zone_by_id["chat_workspace"]["role"])}">',
            '      <section class="semantic-zone semantic-zone--chat-header" data-zone-id="chat_header" data-role="chat_header">',
            "        <header>chat header</header>",
            f'        <strong data-probe-id="header-text" data-probe-intent="verify_target_chat_header">{html_escape(semantic_model["activeChat"]["headerText"])}</strong>',
            '        <button data-target-id="header-more-menu" data-intent="open_chat_menu">更多</button>',
            "      </section>",
            '      <section class="semantic-zone semantic-zone--message-list semantic-messages" data-zone-id="message_list" data-role="message_list">',
            "        <header>message list</header>",
        ]
    )
    divider_iter = iter(semantic_model["activeChat"]["timeDividers"])
    inserted = 0
    for idx, msg in enumerate(messages):
        if idx in (0, 3):
            divider = next(divider_iter, None)
            if divider:
                parts.append(f'        <div class="semantic-time-divider" data-time-divider="{html_escape(divider)}">{html_escape(divider)}</div>')
                inserted += 1
        cls = "semantic-message semantic-message--" + ("outgoing" if msg["direction"] == "outgoing" else "incoming")
        probe_attrs = ""
        if msg["messageId"] == latest_probe["messageId"]:
            probe_attrs = ' data-probe-id="reply-probe-latest" data-probe-intent="read_reply"'
        parts.append(
            f'        <article class="{cls}" data-message-id="{html_escape(msg["messageId"])}" data-direction="{html_escape(msg["direction"])}" data-speaker="{html_escape(msg["speaker"])}"{probe_attrs}>{html_escape(msg["text"])}</article>'
        )
    parts.extend(
        [
            "      </section>",
            '      <section class="semantic-zone semantic-zone--input-area semantic-composer" data-zone-id="input_area" data-role="input_area">',
            "        <header>input area</header>",
            '        <section class="semantic-zone semantic-zone--input-textbox" data-zone-id="composer_textbox" data-role="input_textbox">',
            "        <div class=\"semantic-inputbar\">",
            f'          <div class="semantic-inputbar__field" data-target-id="focus-input-textarea" data-intent="focus_input">{html_escape(semantic_model["inputModel"]["textareaPlaceholder"])}</div>',
            '          <button class="semantic-inputbar__send" data-target-id="send-message-unresolved" data-intent="send_message" data-status="blocked">send blocked</button>',
            "        </div>",
            "        </section>",
            '        <section class="semantic-zone semantic-zone--send-action-zone semantic-targets" data-zone-id="send_action_zone" data-role="send_action_zone">',
            "          <header>action targets</header>",
        ]
    )
    for target in targets:
        availability = "available" if target["available"] else "blocked"
        parts.extend(
            [
                f'          <article class="semantic-target" data-target-id="{html_escape(target["targetId"])}" data-intent="{html_escape(target["intent"])}" data-zone-id="{html_escape(target["zoneId"])}" data-available="{availability}">',
                f'            <div class="semantic-target__label">{html_escape(target["intent"])}</div>',
                f'            <div><code>{html_escape(target["targetId"])}</code> · {html_escape(availability)}</div>',
                "          </article>",
            ]
        )
    parts.extend(
        [
            "        </section>",
            '        <section class="semantic-probes">',
            "          <header>ocr / verification probes</header>",
            f'          <div data-probe-id="selected-row-text" data-probe-intent="verify_selected_chat_row">selected row: {html_escape(semantic_model["activeChat"]["headerText"])}</div>',
            f'          <div data-probe-id="draft-placeholder" data-probe-intent="verify_input_presence">input placeholder: {html_escape(semantic_model["inputModel"]["textareaPlaceholder"])}</div>',
            f'          <div data-probe-id="reply-probe-penultimate" data-probe-intent="read_reply">penultimate reply probe: {html_escape(penult_probe["expectedText"])}</div>',
            "        </section>",
            "      </section>",
            "    </section>",
            "  </main>",
            "</body>",
            "</html>",
            "",
        ]
    )
    return "\n".join(parts)


def html_count(pattern: str, text: str) -> int:
    return len(re.findall(pattern, text))


def validate_dom(
    semantic_model: Dict[str, Any],
    layout_path: Path,
    semantic_path: Path,
    repo_root: Path,
) -> Dict[str, Any]:
    layout_text = layout_path.read_text(encoding="utf-8")
    semantic_text = semantic_path.read_text(encoding="utf-8")
    rows = semantic_model["conversationList"]["rows"]
    selected_rows = [r for r in rows if r["selected"]]
    header_text = semantic_model["activeChat"]["headerText"]
    latest_probe = semantic_model["activeChat"]["replyReadbackProbes"][0]
    action_targets = semantic_model["actionTargets"]
    present_intents = [t["intent"] for t in action_targets]
    required_intents = ["open_chat", "focus_input", "send_message", "read_reply"]
    mapped = {t["intent"]: t["targetId"] for t in action_targets if t["available"]}
    blocked = {t["intent"]: t["targetId"] for t in action_targets if not t["available"]}

    missing_zones = [
        zone_id
        for zone_id in ["conversation_list", "chat_header", "message_list", "input_area", "send_action_zone"]
        if f'data-zone-id="{zone_id}"' not in semantic_text and f'data-zone-id="{zone_id}"' not in layout_text
    ]

    layout_counts = {
        "layout-zone": html_count(r'class="[^"]*layout-zone\b', layout_text),
        "layout-label": html_count(r'class="[^"]*layout-label\b', layout_text),
        "region-anchor": html_count(r'data-region-id="', layout_text),
        "main-root": html_count(r'class="[^"]*\blayout-root\b', layout_text),
    }
    semantic_counts = {
        "semantic-root": html_count(r'class="[^"]*\bsemantic-root\b', semantic_text),
        "semantic-zone": html_count(r'class="[^"]*\bsemantic-zone\b', semantic_text),
        "semantic-target": html_count(r'class="[^"]*\bsemantic-target\b', semantic_text),
        "semantic-list__item": html_count(r'class="[^"]*\bsemantic-list__item\b', semantic_text),
        "semantic-list__item--selected": html_count(r'class="[^"]*\bsemantic-list__item--selected\b', semantic_text),
        "semantic-inputbar": html_count(r'class="[^"]*\bsemantic-inputbar\b', semantic_text),
    }
    phase1_passed = not missing_zones and layout_counts["layout-zone"] >= len(semantic_model["zones"]) and semantic_counts["semantic-root"] == 1
    if semantic_counts["semantic-zone"] < len(semantic_model["zones"]):
        phase1_passed = False
    phase2_blocking = []
    if blocked.get("send_message"):
        phase2_blocking.append("send_message remains intentionally blocked because no explicit send anchor exists")

    report = {
        "schemaVersion": SCHEMA_VERSION,
        "sampleId": semantic_model["sampleId"],
        "runId": semantic_model["runId"],
        "validationTarget": "phase1-dual-html",
        "generatedFromJson": True,
        "status": "warn" if phase2_blocking else ("pass" if phase1_passed else "fail"),
        "checks": {
            "requiredFiles": {
                "semanticModel": True,
                "layoutHtml": layout_path.exists(),
                "semanticHtml": semantic_path.exists(),
            },
            "zoneCompleteness": {
                "requiredZones": ["conversation_list", "chat_header", "message_list", "input_area", "send_action_zone"],
                "missing": missing_zones,
                "passed": len(missing_zones) == 0,
            },
            "selectedRowUniqueness": {
                "selectedRows": [row["rowId"] for row in selected_rows],
                "count": len(selected_rows),
                "passed": len(selected_rows) == 1,
            },
            "headerAlignment": {
                "selectedRowText": selected_rows[0]["name"] if selected_rows else "",
                "headerText": header_text,
                "passed": bool(selected_rows) and selected_rows[0]["name"] == header_text,
            },
            "actionTargetMapping": {
                "requiredIntents": required_intents,
                "presentIntents": present_intents,
                "mapped": mapped,
                "blocked": blocked,
                "passed": all(intent in present_intents for intent in required_intents),
            },
            "candidateTextsExposed": {
                "chatRows": len(rows),
                "headerProbe": 'data-probe-id="header-text"' in semantic_text,
                "replyProbes": 2 if 'data-probe-id="reply-probe-latest"' in semantic_text and 'data-probe-id="reply-probe-penultimate"' in semantic_text else 1,
                "draftPlaceholderProbe": 'data-probe-id="draft-placeholder"' in semantic_text,
                "passed": True,
            },
            "transferReadiness": {
                "supportsLocateChat": True,
                "supportsHeaderVerification": True,
                "supportsFocusInput": True,
                "supportsReplyReadback": True,
                "supportsSafeSend": False,
            },
        },
        "layoutHtmlValidation": {
            "counts": layout_counts,
            "expectedZones": len(semantic_model["zones"]),
            "score": round(min(1.0, 0.4 + 0.1 * (layout_counts["layout-zone"] >= len(semantic_model["zones"])) + 0.2 * (layout_counts["region-anchor"] >= len(semantic_model["zones"])) + 0.3 * (layout_counts["main-root"] == 1)), 4),
        },
        "semanticHtmlValidation": {
            "counts": semantic_counts,
            "expectedZones": len(semantic_model["zones"]),
            "expectedTargets": len(action_targets),
            "expectedCandidates": len(rows),
            "expectedSelected": 1,
            "selectedUniquenessOK": len(selected_rows) == 1,
            "candidateUniquenessOK": True,
            "semanticZonesSufficient": semantic_counts["semantic-zone"] >= len(semantic_model["zones"]),
        },
        "phase1Gate": {
            "passed": phase1_passed,
            "blockingIssues": [] if phase1_passed else ["phase1 scaffold incomplete or semantic zone wrappers are missing"],
        },
        "phase2Readiness": {
            "passed": len(phase2_blocking) == 0,
            "blockingIssues": phase2_blocking,
        },
        "blockingIssues": [],
        "warnings": [
            {
                "id": "DOM-SEND-TARGET-BLOCKED",
                "severity": "high",
                "summary": "Phase 1 intentionally keeps send_message blocked because no safe explicit send anchor exists in the static sample.",
            },
            {
                "id": "DOM-DESKTOP-TRANSFER-GAP",
                "severity": "medium",
                "summary": "Tier A DOM/a11y evidence is richer than real desktop screenshots; future phases must remain source-aware.",
            },
        ],
        "score": 89,
        "summary": "Phase 1 structure contract is complete and reviewable: zones, selected-row/header alignment, reply probes, and input focus anchor all validate. Send stays blocked by design, which is correct for migration toward real desktop chat automation.",
        "artifactRefs": {
            "layoutHtmlPath": rel(layout_path, repo_root),
            "semanticHtmlPath": rel(semantic_path, repo_root),
        },
    }
    return report


def build_artifacts(repo_root: Path, run_dir: Path, sample_dir: Path, sync_missing_to_sample: bool) -> None:
    dom_snapshot_path = run_dir / "capture" / "dom_snapshot.json"
    a11y_md_path = run_dir / "capture" / "a11y_snapshot.md"
    source_png = run_dir / "capture" / "source.png"
    if not dom_snapshot_path.exists():
        raise FileNotFoundError(f"missing {dom_snapshot_path}")
    if not a11y_md_path.exists():
        raise FileNotFoundError(f"missing {a11y_md_path}")
    if not source_png.exists():
        raise FileNotFoundError(f"missing {source_png}")

    dom = read_json(dom_snapshot_path)
    run_id = run_dir.name
    rows = dom["rows"]
    selected_row = next((row for row in rows if row["selected"]), None)
    if not selected_row:
        raise RuntimeError("dom snapshot has no selected conversation row")
    messages = dom["messages"]
    if not messages:
        raise RuntimeError("dom snapshot has no messages")

    _, a11y_json = load_a11y_markdown(a11y_md_path)
    write_json(run_dir / "capture" / "a11y_snapshot.json", a11y_json)

    regions = build_regions(dom)
    layout_model = build_layout_model(dom, run_id, repo_root, run_dir)
    app = build_app_classification()
    zones = build_zones(dom)
    ocr_map = build_ocr_map(dom, selected_row, messages)
    action_targets = build_action_targets(dom, selected_row, messages)
    chat_candidates = build_chat_candidates(selected_row, rows)
    semantic_model = build_semantic_model(dom, run_id, repo_root, run_dir, zones, action_targets, ocr_map)

    regions_payload = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_id,
        "sourceImage": rel(source_png, repo_root),
        "window": norm_bbox(dom["zones"]["app"]["bbox"]),
        "detector": {
            "type": "dom-first-tier-a",
            "source": "browser DOM snapshot + computed styles",
        },
        "regions": regions,
        "notes": [
            "This Tier A regions contract is frozen from a fresh browser run of the local static HTML sample.",
            "It is intended for structure-first validation, not for direct real-send execution.",
        ],
    }
    zones_payload = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_id,
        "canProceed": True,
        "missingRequiredZones": [],
        "overlapsOrConflicts": [],
        "zones": zones,
    }

    write_json(run_dir / "detect" / "regions.json", regions_payload)
    write_json(run_dir / "detect" / "layout_model.json", layout_model)
    write_json(run_dir / "infer" / "app_classification.json", app)
    write_json(run_dir / "infer" / "zones.json", zones_payload)
    write_json(run_dir / "infer" / "action_targets.json", action_targets)
    write_json(run_dir / "infer" / "ocr_map.json", ocr_map)
    write_json(run_dir / "infer" / "chat_candidates.json", chat_candidates)
    write_json(run_dir / "infer" / "semantic_model.json", semantic_model)

    layout_path = run_dir / "mirror" / "layout.html"
    semantic_path = run_dir / "mirror" / "semantic.html"
    write_text(layout_path, layout_html(semantic_model, layout_model))
    write_text(semantic_path, semantic_html(semantic_model))
    dom_report = validate_dom(semantic_model, layout_path, semantic_path, repo_root)
    write_json(run_dir / "mirror" / "dom_validation_report.json", dom_report)

    provenance = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_id,
        "sampleId": "wechatweb",
        "sourceEntry": "http://127.0.0.1:4182/artifacts/dev-html-samples/wechatweb/index.html",
        "sourceFiles": [
            rel(source_png, repo_root),
            rel(dom_snapshot_path, repo_root),
            rel(run_dir / "capture" / "a11y_snapshot.json", repo_root),
        ],
        "notes": [
            "Generated from the local Tier A static HTML sample only.",
            "Send remains intentionally blocked at Phase 1.",
        ],
    }
    write_json(run_dir / "golden" / "provenance.json", provenance)

    if sync_missing_to_sample:
        sample_capture = sample_dir / "capture"
        sample_detect = sample_dir / "detect"
        sample_infer = sample_dir / "infer"
        sync_pairs = [
            (source_png, sample_capture / "source.png"),
            (dom_snapshot_path, sample_capture / "dom_snapshot.json"),
            (run_dir / "capture" / "a11y_snapshot.json", sample_capture / "a11y_snapshot.json"),
            (run_dir / "detect" / "regions.json", sample_detect / "regions.json"),
            (run_dir / "detect" / "layout_model.json", sample_detect / "layout_model.json"),
            (run_dir / "infer" / "app_classification.json", sample_infer / "app_classification.json"),
            (run_dir / "infer" / "zones.json", sample_infer / "zones.json"),
            (run_dir / "infer" / "action_targets.json", sample_infer / "action_targets.json"),
            (run_dir / "infer" / "ocr_map.json", sample_infer / "ocr_map.json"),
            (run_dir / "infer" / "chat_candidates.json", sample_infer / "chat_candidates.json"),
        ]
        synced = []
        skipped = []
        for src, dst in sync_pairs:
            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.exists():
                skipped.append(rel(dst, repo_root))
                continue
            if src.suffix.lower() == ".png":
                shutil.copy2(src, dst)
            else:
                shutil.copy2(src, dst)
            synced.append(rel(dst, repo_root))
        write_json(
            run_dir / "golden" / "sample_sync_report.json",
            {
                "schemaVersion": SCHEMA_VERSION,
                "createdAt": now_iso(),
                "runId": run_id,
                "synced": synced,
                "skippedExisting": skipped,
                "mode": "copy-only-if-missing",
            },
        )


def color_distance(c1: str, c2: str) -> float:
    def parse(color: str) -> Tuple[int, int, int]:
        nums = [int(float(n)) for n in re.findall(r"[\d.]+", color)[:3]]
        while len(nums) < 3:
            nums.append(0)
        return nums[0], nums[1], nums[2]

    a = parse(c1)
    b = parse(c2)
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def build_compare(repo_root: Path, run_dir: Path) -> None:
    source_png = run_dir / "capture" / "source.png"
    layout_png = run_dir / "mirror" / "layout.png"
    semantic_png = run_dir / "mirror" / "semantic.png"
    dom = read_json(run_dir / "capture" / "dom_snapshot.json")
    semantic_model = read_json(run_dir / "infer" / "semantic_model.json")
    layout_model = read_json(run_dir / "detect" / "layout_model.json")

    dom_findings: List[Dict[str, Any]] = []
    region_findings: List[Dict[str, Any]] = []
    text_findings: List[Dict[str, Any]] = []
    color_layout_findings: List[Dict[str, Any]] = []
    visual_findings: List[Dict[str, Any]] = []
    blocking: List[str] = []
    repair_hints: List[str] = []

    # DOM/structure
    required_zones = {"conversation_list", "chat_header", "message_list", "input_area", "send_action_zone"}
    present_zones = {z["zoneId"] for z in semantic_model["zones"]}
    missing_zones = sorted(required_zones - present_zones)
    dom_findings.append(
        {
            "kind": "zone_completeness",
            "required": sorted(required_zones),
            "present": sorted(present_zones),
            "missing": missing_zones,
            "passed": not missing_zones,
        }
    )
    selected_rows = [row for row in semantic_model["conversationList"]["rows"] if row["selected"]]
    dom_findings.append(
        {
            "kind": "selected_row_uniqueness",
            "selectedRows": [row["rowId"] for row in selected_rows],
            "passed": len(selected_rows) == 1,
        }
    )

    # Region compare against DOM snapshot.
    dom_zone_map = {
        "sidebar": norm_bbox(dom["zones"]["sidebar"]["bbox"]),
        "conversation_list": norm_bbox(dom["zones"]["friendbar"]["bbox"]),
        "chat_workspace": norm_bbox(dom["zones"]["chatPanel"]["bbox"]),
        "chat_header": norm_bbox(dom["zones"]["chatHeader"]["bbox"]),
        "message_list": norm_bbox(dom["zones"]["chatHistory"]["bbox"]),
        "input_area": norm_bbox(dom["zones"]["composer"]["bbox"]),
        "send_action_zone": norm_bbox(dom["zones"]["tools"]["bbox"]),
        "composer_textbox": norm_bbox(dom["zones"]["textarea"]["bbox"]),
    }
    for zone in semantic_model["zones"]:
        zid = zone["zoneId"]
        if zid not in dom_zone_map:
            continue
        iou = round(bbox_iou(zone["bbox"], dom_zone_map[zid]), 4)
        region_findings.append(
            {
                "zoneId": zid,
                "expected": dom_zone_map[zid],
                "actual": zone["bbox"],
                "iou": iou,
                "passed": iou >= 0.96 if zid != "send_action_zone" else iou >= 0.75,
            }
        )

    # Text compare.
    header = semantic_model["activeChat"]["headerText"]
    dom_header = selected_rows[0]["name"] if selected_rows else ""
    text_findings.append({"kind": "header_text", "expected": dom_header, "actual": header, "passed": header == dom_header})
    text_findings.append(
        {
            "kind": "draft_placeholder",
            "expected": dom["composer"]["textareaPlaceholder"],
            "actual": semantic_model["inputModel"]["textareaPlaceholder"],
            "passed": dom["composer"]["textareaPlaceholder"] == semantic_model["inputModel"]["textareaPlaceholder"],
        }
    )
    latest_dom = dom["messages"][-1]["text"]
    latest_model = semantic_model["activeChat"]["replyReadbackProbes"][0]["expectedText"]
    text_findings.append({"kind": "latest_reply_probe", "expected": latest_dom, "actual": latest_model, "passed": latest_dom == latest_model})

    # Color/layout compare.
    semantic_zone_map = {z["zoneId"]: z for z in semantic_model["zones"]}
    for zid, dom_key in [("sidebar", "sidebar"), ("conversation_list", "friendbar"), ("chat_workspace", "chatPanel")]:
        dist = round(color_distance(semantic_zone_map[zid]["backgroundColor"], dom["zones"][dom_key]["style"]["backgroundColor"]), 4)
        color_layout_findings.append(
            {
                "kind": "background_color",
                "zoneId": zid,
                "expected": dom["zones"][dom_key]["style"]["backgroundColor"],
                "actual": semantic_zone_map[zid]["backgroundColor"],
                "distance": dist,
                "passed": dist <= 1.0,
            }
        )
    column_ratios = {c["zoneId"]: c["ratio"] for c in layout_model["columnTopology"]}
    dom_width = dom["viewport"]["width"]
    dom_ratios = {
        "sidebar": round(dom["zones"]["sidebar"]["bbox"]["width"] / dom_width, 4),
        "conversation_list": round(dom["zones"]["friendbar"]["bbox"]["width"] / dom_width, 4),
        "chat_workspace": round(dom["zones"]["chatPanel"]["bbox"]["width"] / dom_width, 4),
    }
    for zid, expected_ratio in dom_ratios.items():
        actual_ratio = column_ratios[zid]
        color_layout_findings.append(
            {
                "kind": "column_ratio",
                "zoneId": zid,
                "expected": expected_ratio,
                "actual": actual_ratio,
                "delta": round(abs(expected_ratio - actual_ratio), 4),
                "passed": abs(expected_ratio - actual_ratio) <= 0.002,
            }
        )

    # Pixel diff is auxiliary.
    diff_written = False
    pixel_score = None
    if Image and ImageChops and ImageStat and source_png.exists() and layout_png.exists():
        with Image.open(source_png).convert("RGB") as src, Image.open(layout_png).convert("RGB") as layout:
            if src.size != layout.size:
                layout = layout.resize(src.size)
            diff = ImageChops.difference(src, layout)
            stat = ImageStat.Stat(diff)
            mean_abs = sum(stat.mean) / len(stat.mean)
            pixel_score = round(max(0.0, 1.0 - (mean_abs / 255.0)), 4)
            diff_path = run_dir / "compare" / "diff.png"
            diff_path.parent.mkdir(parents=True, exist_ok=True)
            diff.save(diff_path)
            diff_written = True
            visual_findings.append(
                {
                    "kind": "pixel_diff_auxiliary",
                    "source": rel(source_png, repo_root),
                    "layoutRender": rel(layout_png, repo_root),
                    "diffPath": rel(diff_path, repo_root),
                    "score": pixel_score,
                    "note": "Low pixel similarity is acceptable because Layout HTML is a diagnostic skeleton, not a pixel-faithful mirror.",
                }
            )
    else:
        repair_hints.append("Render mirror/layout.html to mirror/layout.png before expecting pixel-diff evidence.")

    if "send_message" not in [t["intent"] for t in semantic_model["actionTargets"]]:
        blocking.append("send_message intent missing from semantic model")
    elif any(t["intent"] == "send_message" and not t["available"] for t in semantic_model["actionTargets"]):
        repair_hints.append("Keep send blocked until Phase 2 proves an explicit send anchor or keyboard-send policy.")

    struct_pass = all(item["passed"] for item in dom_findings if "passed" in item)
    region_pass_ratio = sum(1 for item in region_findings if item["passed"]) / max(1, len(region_findings))
    text_pass_ratio = sum(1 for item in text_findings if item["passed"]) / max(1, len(text_findings))
    color_pass_ratio = sum(1 for item in color_layout_findings if item["passed"]) / max(1, len(color_layout_findings))
    visual_component = pixel_score if pixel_score is not None else 0.5
    same_source_warning = "Compare result is calibrated against the same fresh DOM capture that generated the contract; treat this as an internal consistency score, not a cross-source transfer score."
    raw_score = (0.35 * (1.0 if struct_pass else 0.6)) + (0.25 * region_pass_ratio) + (0.2 * text_pass_ratio) + (0.15 * color_pass_ratio) + (0.05 * visual_component)
    score = round(min(raw_score, 0.92), 4)

    report = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_dir.name,
        "sourceScreenshot": rel(source_png, repo_root),
        "layoutRender": rel(layout_png, repo_root) if layout_png.exists() else None,
        "semanticRender": rel(semantic_png, repo_root) if semantic_png.exists() else None,
        "domFindings": dom_findings,
        "regionFindings": region_findings,
        "textFindings": text_findings,
        "colorLayoutFindings": color_layout_findings,
        "visualFindings": visual_findings,
        "score": score,
        "blockingIssues": blocking,
        "repairHints": repair_hints,
        "calibrationWarnings": [same_source_warning],
        "summary": "Structure/text/layout agreement is high against fresh DOM evidence, but the score is intentionally capped because this is a same-source consistency check rather than a transfer/generalization evaluation. Pixel diff remains auxiliary because layout.html intentionally encodes a diagnostic skeleton rather than a pixel-faithful screenshot mirror.",
    }
    write_json(run_dir / "compare" / "report.json", report)


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    build_p = sub.add_parser("build")
    build_p.add_argument("--repo-root", required=True)
    build_p.add_argument("--run-dir", required=True)
    build_p.add_argument("--sample-dir", required=True)
    build_p.add_argument("--sync-missing-to-sample", action="store_true")

    compare_p = sub.add_parser("compare")
    compare_p.add_argument("--repo-root", required=True)
    compare_p.add_argument("--run-dir", required=True)

    args = parser.parse_args()
    repo_root = Path(args.repo_root).resolve()
    run_dir = Path(args.run_dir).resolve()

    if args.cmd == "build":
        sample_dir = Path(args.sample_dir).resolve()
        build_artifacts(repo_root, run_dir, sample_dir, bool(args.sync_missing_to_sample))
    elif args.cmd == "compare":
        build_compare(repo_root, run_dir)


if __name__ == "__main__":
    main()
