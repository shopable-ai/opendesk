#!/usr/bin/env python3
"""Autonomous supervisor for the local wechatweb golden-sample pipeline.

This is the user-facing long-running entrypoint:

    python3 scripts/golden_sample/run_autonomous_supervisor.py start

It wraps `run_wechat_pipeline.py` and adds:
  - retry / resume loop
  - rule-based diagnose / repair playbooks
  - reflection / history artifacts
  - explicit stop conditions

Important:
  - This is an *autonomous workflow supervisor* for the current pre-send pipeline.
  - It does not yet do open-ended LLM code synthesis. Instead, it auto-repairs
    known runtime/workflow failures and keeps the structure-first pipeline moving.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import traceback
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


SCHEMA_VERSION = "golden-sample.supervisor.v1"


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def repo_root_from_script() -> Path:
    return Path(__file__).resolve().parents[2]


def write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def file_exists(path: Path) -> bool:
    return path.exists() and path.is_file()


def run_cmd(cmd: List[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=str(cwd), text=True, capture_output=True)


def resolve_run_dir(repo_root: Path, run_id: str) -> Path:
    return repo_root / "artifacts" / "runs" / run_id


def resolve_pwcli() -> Path:
    pwcli = Path.home() / ".codex" / "skills" / "playwright" / "scripts" / "playwright_cli.sh"
    if not pwcli.exists():
        raise FileNotFoundError(f"Playwright CLI wrapper missing: {pwcli}")
    return pwcli


def close_all_pwcli(repo_root: Path) -> Dict[str, Any]:
    pwcli = resolve_pwcli()
    result = run_cmd([str(pwcli), "close-all"], repo_root)
    return {
        "action": "close_all_pwcli",
        "returncode": result.returncode,
        "stdout": result.stdout,
        "stderr": result.stderr,
        "success": result.returncode == 0,
    }


def remove_if_exists(path: Path) -> Dict[str, Any]:
    existed = path.exists()
    if existed:
        if path.is_dir():
            shutil.rmtree(path)
        else:
            path.unlink()
    return {"action": "remove_path", "path": str(path), "existed": existed, "success": True}


@dataclass
class Diagnosis:
    category: str
    summary: str
    continue_loop: bool
    repair_actions: List[Dict[str, Any]]
    stop_reason: Optional[str] = None


def load_failure(run_dir: Path) -> Dict[str, Any]:
    failure = run_dir / "logs" / "pipeline_failure.json"
    if file_exists(failure):
        return read_json(failure)
    return {}


def load_decision(run_dir: Path) -> Dict[str, Any]:
    decision = run_dir / "decision.json"
    if file_exists(decision):
        return read_json(decision)
    return {}


def diagnose(run_dir: Path, failure: Dict[str, Any], decision: Dict[str, Any]) -> Diagnosis:
    failed_stage = failure.get("failedStage", "")
    error = (failure.get("error") or "") + "\n" + (failure.get("stderr") or "")
    capture_dir = run_dir / "capture"
    mirror_dir = run_dir / "mirror"
    compare_dir = run_dir / "compare"

    if failed_stage == "AcquireBrowserState":
        if "existing playwright-cli default browser session" in error.lower():
            return Diagnosis(
                category="browser_session_conflict",
                summary="Detected shared/default playwright browser conflict; close all browser sessions and retry.",
                continue_loop=True,
                repair_actions=[{"kind": "close_all_pwcli"}],
            )
        if "dom snapshot" in error.lower():
            return Diagnosis(
                category="capture_output_missing",
                summary="Capture stage reported DOM snapshot issue; clear partial capture outputs and retry capture.",
                continue_loop=True,
                repair_actions=[
                    {"kind": "remove_path", "path": str(capture_dir / "dom_snapshot.json")},
                    {"kind": "remove_path", "path": str(capture_dir / "a11y_snapshot.md")},
                ],
            )

    if failed_stage == "GeneratePhase1Artifacts":
        if "missing" in error.lower() and "dom_snapshot.json" in error.lower():
            return Diagnosis(
                category="capture_artifact_missing",
                summary="Phase1 builder is missing DOM snapshot; drop partial capture state and reacquire browser evidence.",
                continue_loop=True,
                repair_actions=[
                    {"kind": "remove_path", "path": str(capture_dir / "dom_snapshot.json")},
                    {"kind": "remove_path", "path": str(capture_dir / "source.png")},
                ],
            )
        return Diagnosis(
            category="phase1_builder_failure",
            summary="Phase1 builder failed; retry from current run after preserving fresh capture evidence.",
            continue_loop=True,
            repair_actions=[],
        )

    if failed_stage in {"RenderLayoutHTML", "RenderSemanticHTML"}:
        if "existing playwright-cli default browser session" in error.lower():
            return Diagnosis(
                category="render_browser_conflict",
                summary="Render stage hit browser-session conflict; close browser sessions and rerender.",
                continue_loop=True,
                repair_actions=[{"kind": "close_all_pwcli"}],
            )
        html_name = "layout.png" if failed_stage == "RenderLayoutHTML" else "semantic.png"
        return Diagnosis(
            category="render_failure",
            summary=f"{failed_stage} failed; remove partial rendered PNG and retry.",
            continue_loop=True,
            repair_actions=[{"kind": "remove_path", "path": str(mirror_dir / html_name)}],
        )

    if failed_stage == "RunCompareValidation":
        return Diagnosis(
            category="compare_failure",
            summary="Compare failed; remove stale compare outputs and rerun compare.",
            continue_loop=True,
            repair_actions=[
                {"kind": "remove_path", "path": str(compare_dir / "report.json")},
                {"kind": "remove_path", "path": str(compare_dir / "diff.png")},
            ],
        )

    if decision:
        can_proceed = decision.get("canProceed")
        can_send = decision.get("canSend")
        if can_proceed is True and can_send is False:
            return Diagnosis(
                category="success_send_blocked",
                summary="Pipeline is healthy up to the current pre-send stage. Stop here because send is intentionally blocked.",
                continue_loop=False,
                stop_reason="pre-send workflow completed; send remains correctly blocked",
                repair_actions=[],
            )

    return Diagnosis(
        category="unknown_failure",
        summary="Unknown failure; stop instead of looping blindly.",
        continue_loop=False,
        stop_reason="unknown failure category",
        repair_actions=[],
    )


def apply_repairs(repo_root: Path, actions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    for action in actions:
        kind = action["kind"]
        if kind == "close_all_pwcli":
            results.append(close_all_pwcli(repo_root))
        elif kind == "remove_path":
            results.append(remove_if_exists(Path(action["path"])))
        else:
            results.append({"action": kind, "success": False, "error": "unknown repair kind"})
    return results


def build_pipeline_cmd(repo_root: Path, run_id: str, through: str, sync_missing_to_sample: bool, allow_shared_browser: bool, is_first_round: bool) -> List[str]:
    base = [
        sys.executable,
        str(repo_root / "scripts" / "golden_sample" / "run_wechat_pipeline.py"),
        "run" if is_first_round else "resume",
        "--run-id",
        run_id,
        "--through",
        through,
    ]
    if sync_missing_to_sample:
        base.append("--sync-missing-to-sample")
    if allow_shared_browser:
        base.append("--allow-shared-browser")
    return base


def supervisor_state_path(run_dir: Path) -> Path:
    return run_dir / "supervisor" / "state.json"


def supervisor_history_path(run_dir: Path) -> Path:
    return run_dir / "supervisor" / "history.json"


def load_history(path: Path) -> List[Dict[str, Any]]:
    if file_exists(path):
        return read_json(path).get("rounds", [])
    return []


def save_history(path: Path, rounds: List[Dict[str, Any]]) -> None:
    write_json(path, {"schemaVersion": SCHEMA_VERSION, "updatedAt": now_iso(), "rounds": rounds})


def save_state(path: Path, payload: Dict[str, Any]) -> None:
    write_json(path, payload)


def success_condition(run_dir: Path) -> bool:
    return all(
        file_exists(run_dir / rel)
        for rel in [
            "capture/source.png",
            "infer/semantic_model.json",
            "mirror/layout.html",
            "mirror/semantic.html",
            "mirror/dom_validation_report.json",
            "compare/report.json",
            "verify/actionability_report.json",
            "verify/send_safety_report.json",
            "checkpoints/current_state.json",
        ]
    )


def start_supervisor(args: argparse.Namespace) -> int:
    repo_root = Path(args.repo_root).resolve()
    run_dir = resolve_run_dir(repo_root, args.run_id)
    run_dir.mkdir(parents=True, exist_ok=True)
    state_path = supervisor_state_path(run_dir)
    history_path = supervisor_history_path(run_dir)
    rounds = load_history(history_path)

    final_status = "failed"
    final_reason = "not started"

    for round_index in range(1, args.max_rounds + 1):
        is_first_round = round_index == 1 and not file_exists(run_dir / "decision.json")
        cmd = build_pipeline_cmd(
            repo_root=repo_root,
            run_id=args.run_id,
            through=args.through,
            sync_missing_to_sample=args.sync_missing_to_sample,
            allow_shared_browser=args.allow_shared_browser,
            is_first_round=is_first_round,
        )
        result = run_cmd(cmd, repo_root)
        failure = load_failure(run_dir)
        decision = load_decision(run_dir)
        diagnosis = diagnose(run_dir, failure, decision)
        repair_results: List[Dict[str, Any]] = []

        round_record = {
            "round": round_index,
            "ts": now_iso(),
            "command": cmd,
            "returncode": result.returncode,
            "stdout": result.stdout,
            "stderr": result.stderr,
            "failure": failure,
            "decision": decision,
            "diagnosis": {
                "category": diagnosis.category,
                "summary": diagnosis.summary,
                "continueLoop": diagnosis.continue_loop,
                "stopReason": diagnosis.stop_reason,
                "repairActions": diagnosis.repair_actions,
            },
        }

        if result.returncode == 0 and success_condition(run_dir):
            final_status = "success"
            final_reason = "pipeline completed to requested through-stage"
            round_record["result"] = "success"
            rounds.append(round_record)
            break

        if not diagnosis.continue_loop:
            final_status = "stopped"
            final_reason = diagnosis.stop_reason or diagnosis.summary
            round_record["result"] = "stopped"
            rounds.append(round_record)
            break

        repair_results = apply_repairs(repo_root, diagnosis.repair_actions)
        round_record["repairResults"] = repair_results
        round_record["result"] = "retry"
        rounds.append(round_record)
        save_history(history_path, rounds)
        save_state(
            state_path,
            {
                "schemaVersion": SCHEMA_VERSION,
                "updatedAt": now_iso(),
                "runId": args.run_id,
                "status": "retrying",
                "currentRound": round_index,
                "lastDiagnosis": round_record["diagnosis"],
                "lastRepairResults": repair_results,
            },
        )
    else:
        final_status = "quarantine"
        final_reason = f"max_rounds={args.max_rounds} reached"

    save_history(history_path, rounds)
    save_state(
        state_path,
        {
            "schemaVersion": SCHEMA_VERSION,
            "updatedAt": now_iso(),
            "runId": args.run_id,
            "status": final_status,
            "finalReason": final_reason,
            "roundCount": len(rounds),
            "through": args.through,
        },
    )

    print(json.dumps({
        "runId": args.run_id,
        "status": final_status,
        "reason": final_reason,
        "roundCount": len(rounds),
        "statePath": str(state_path.relative_to(repo_root)),
        "historyPath": str(history_path.relative_to(repo_root)),
    }, ensure_ascii=False, indent=2))

    return 0 if final_status == "success" else 1


def resume_supervisor(args: argparse.Namespace) -> int:
    # Resume just re-enters the same bounded loop with the same run-id.
    return start_supervisor(args)


def build_parser() -> argparse.ArgumentParser:
    repo_root = repo_root_from_script()
    parser = argparse.ArgumentParser(description="Autonomous supervisor for the local wechatweb pipeline")
    parser.add_argument("--repo-root", default=str(repo_root))
    sub = parser.add_subparsers(dest="command", required=True)

    def common(sp: argparse.ArgumentParser) -> None:
        sp.add_argument("--run-id", required=True)
        sp.add_argument("--through", choices=["phase1", "phase2"], default="phase2")
        sp.add_argument("--max-rounds", type=int, default=4)
        sp.add_argument("--sync-missing-to-sample", action="store_true")
        sp.add_argument("--allow-shared-browser", action="store_true")

    start = sub.add_parser("start", help="start autonomous supervision")
    common(start)

    resume = sub.add_parser("resume", help="resume autonomous supervision")
    common(resume)
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    try:
        if args.command == "start":
            raise SystemExit(start_supervisor(args))
        if args.command == "resume":
            raise SystemExit(resume_supervisor(args))
        parser.error(f"unknown command: {args.command}")
    except Exception as exc:
        print(json.dumps({
            "status": "crash",
            "errorType": type(exc).__name__,
            "error": str(exc),
            "traceback": traceback.format_exc(),
        }, ensure_ascii=False, indent=2))
        raise


if __name__ == "__main__":
    main()
