#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

REQUIRED_PATHS = [
    ("docs-active-context", ROOT / "docs/ACTIVE_CONTEXT.md", "file"),
    ("docs-solution-options", ROOT / "docs/SOLUTION_OPTIONS.md", "file"),
    ("docs-runbook", ROOT / "docs/RUNBOOK.md", "file"),
    ("docs-failure-taxonomy", ROOT / "docs/FAILURE_TAXONOMY.md", "file"),
    ("docs-gates-evidence", ROOT / "docs/GATES_AND_EVIDENCE.md", "file"),
    ("automation-page", ROOT / "automation/page.go", "file"),
    ("automation-vision", ROOT / "automation/vision.go", "file"),
    ("automation-image-layout", ROOT / "automation/image_layout.go", "file"),
    ("automation-vision-layout", ROOT / "automation/vision_layout.go", "file"),
    ("example-wechat-probe", ROOT / "examples/mac/wechat_agent_region_probe.js", "file"),
    ("example-wechat-send", ROOT / "examples/mac/wechat_structured_send.js", "file"),
    ("script-paddle-ocr", ROOT / "scripts/paddle_ocr_server.py", "file"),
    ("dir-artifacts", ROOT / "artifacts", "dir"),
    ("dir-prompts", ROOT / "prompts", "dir"),
    ("dir-replays", ROOT / "replays", "dir"),
    ("dir-schemas", ROOT / "schemas", "dir"),
    ("dir-tests", ROOT / "tests", "dir"),
]


def run_command(cmd: list[str]) -> tuple[int, str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT)
        output = (proc.stdout or proc.stderr or "").strip()
        return proc.returncode, output
    except Exception as exc:
        return 1, str(exc)


def add_check(checks: list[dict], check_id: str, category: str, status: str, detail: str) -> None:
    checks.append({
        "id": check_id,
        "category": category,
        "status": status,
        "detail": detail,
    })


def main() -> int:
    parser = argparse.ArgumentParser(description="Preflight for WeChat visual recovery framework bootstrap")
    parser.add_argument("--output", default=str(ROOT / ".runtime/preflight/current/latest.json"))
    args = parser.parse_args()

    checks: list[dict] = []

    for check_id, path, kind in REQUIRED_PATHS:
        exists = path.is_dir() if kind == "dir" else path.is_file()
        add_check(
            checks,
            check_id,
            "filesystem",
            "pass" if exists else "fail",
            f"{kind} exists: {path}" if exists else f"missing required {kind}: {path}",
        )

    go_bin = shutil.which("go")
    if go_bin:
        rc, out = run_command([go_bin, "version"])
        add_check(checks, "tool-go", "tooling", "pass" if rc == 0 else "fail", out or go_bin)
    else:
        add_check(checks, "tool-go", "tooling", "fail", "go not found in PATH")

    py_bin = shutil.which("python3") or sys.executable
    if py_bin:
        rc, out = run_command([py_bin, "--version"])
        add_check(checks, "tool-python3", "tooling", "pass" if rc == 0 else "fail", out or py_bin)
    else:
        add_check(checks, "tool-python3", "tooling", "fail", "python3 not found in PATH")

    venv_python = ROOT / ".venv-paddle-ocr/bin/python"
    add_check(
        checks,
        "ocr-venv",
        "ocr",
        "pass" if venv_python.is_file() else "warn",
        f"paddle OCR venv ready: {venv_python}" if venv_python.is_file() else "paddle OCR venv missing; real OCR run may require setup",
    )

    paddle_endpoint = os.getenv("PADDLE_OCR_ENDPOINT", "").strip()
    add_check(
        checks,
        "env-paddle-endpoint",
        "ocr",
        "pass" if paddle_endpoint else "warn",
        f"PADDLE_OCR_ENDPOINT={paddle_endpoint}" if paddle_endpoint else "PADDLE_OCR_ENDPOINT not set; detect-only runs may still proceed with layout baseline",
    )

    summary = {"pass": 0, "warn": 0, "fail": 0}
    for item in checks:
        summary[item["status"]] += 1

    status = "fail" if summary["fail"] else ("warn" if summary["warn"] else "pass")
    now = datetime.now(timezone.utc).astimezone()
    report = {
        "schemaVersion": "0.1.0",
        "generatedAt": now.isoformat(),
        "repoRoot": str(ROOT),
        "status": status,
        "summary": summary,
        "checks": checks,
        "notes": [
            "Preflight only checks repository and local tooling baselines.",
            "macOS TCC permissions and real WeChat window availability still require runtime validation.",
        ],
    }

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    timestamped = output_path.parent / f"preflight-{now.strftime('%Y%m%d-%H%M%S')}.json"
    timestamped.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(json.dumps({"status": status, "output": str(output_path), "timestamped": str(timestamped)}, ensure_ascii=False))
    return 0 if status != "fail" else 1


if __name__ == "__main__":
    raise SystemExit(main())
