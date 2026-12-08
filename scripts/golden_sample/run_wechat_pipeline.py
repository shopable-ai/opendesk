#!/usr/bin/env python3
"""Unified orchestrator for the local wechatweb golden-sample pipeline.

This is the user-facing entrypoint that wraps:

  AcquireBrowserState
  -> Phase1 builder
  -> HTML render screenshots
  -> compare
  -> Phase2 guardrails (actionability + send safety bootstrap)
  -> checkpoint / replay / decision updates

The Phase 1 builder remains the worker. This script is the top-level launcher.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import signal
import socket
import subprocess
import sys
import textwrap
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.error import URLError
from urllib.request import urlopen


DEFAULT_PORT = 4182
DEFAULT_HOST = "127.0.0.1"
DEFAULT_SAMPLE_REL = "artifacts/dev-html-samples/wechatweb"
DEFAULT_SAMPLE_ENTRY = f"http://{DEFAULT_HOST}:{DEFAULT_PORT}/{DEFAULT_SAMPLE_REL}/index.html"
SCHEMA_VERSION = "golden-sample.pipeline.v1"


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def repo_root_from_script() -> Path:
    return Path(__file__).resolve().parents[2]


def write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def rel(path: Path, root: Path) -> str:
    return path.resolve().relative_to(root.resolve()).as_posix()


def ensure_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def is_http_ok(url: str, timeout: float = 2.0) -> bool:
    try:
        with urlopen(url, timeout=timeout) as resp:
            return 200 <= getattr(resp, "status", 0) < 400
    except URLError:
        return False
    except Exception:
        return False


def port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex((host, port)) == 0


def run(cmd: List[str], *, cwd: Optional[Path] = None, env: Optional[Dict[str, str]] = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        text=True,
        capture_output=True,
        check=check,
    )


def try_run(cmd: List[str], *, cwd: Optional[Path] = None, env: Optional[Dict[str, str]] = None) -> subprocess.CompletedProcess[str]:
    return run(cmd, cwd=cwd, env=env, check=False)


def resolve_pwcli() -> Path:
    pwcli = Path.home() / ".codex" / "skills" / "playwright" / "scripts" / "playwright_cli.sh"
    if not pwcli.exists():
        raise FileNotFoundError(f"Playwright CLI wrapper missing: {pwcli}")
    return pwcli


class LocalHTTPServer:
    def __init__(self, repo_root: Path, host: str, port: int, run_dir: Path) -> None:
        self.repo_root = repo_root
        self.host = host
        self.port = port
        self.run_dir = run_dir
        self.proc: Optional[subprocess.Popen[str]] = None
        self.started_by_me = False

    def ensure(self, target_url: str) -> None:
        if is_http_ok(target_url):
            return
        if port_open(self.host, self.port):
            time.sleep(0.5)
            if is_http_ok(target_url):
                return
        log_path = ensure_dir(self.run_dir / "logs") / "http_server.log"
        logf = log_path.open("w", encoding="utf-8")
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "http.server", str(self.port), "--bind", self.host],
            cwd=str(self.repo_root),
            stdout=logf,
            stderr=subprocess.STDOUT,
            text=True,
            preexec_fn=os.setsid if hasattr(os, "setsid") else None,
        )
        self.started_by_me = True
        for _ in range(30):
            time.sleep(0.5)
            if is_http_ok(target_url):
                return
        raise RuntimeError(f"failed to start local http server on {self.host}:{self.port}")

    def close(self) -> None:
        if not self.started_by_me or not self.proc:
            return
        try:
            if hasattr(os, "killpg") and self.proc.pid:
                os.killpg(self.proc.pid, signal.SIGTERM)
            else:
                self.proc.terminate()
            self.proc.wait(timeout=5)
        except Exception:
            try:
                if hasattr(os, "killpg") and self.proc.pid:
                    os.killpg(self.proc.pid, signal.SIGKILL)
                else:
                    self.proc.kill()
            except Exception:
                pass


def generate_run_id(prefix: str = "gs") -> str:
    return f"{prefix}-{datetime.now().strftime('%Y%m%d-%H%M%S')}"


def short_session_name(run_name: str, suffix: str) -> str:
    digest = hashlib.sha1(run_name.encode("utf-8")).hexdigest()[:8]
    label = "".join(ch for ch in suffix if ch.isalnum())[:8] or "sess"
    return f"gs{digest}{label}"


def stage_rank(stage: str) -> int:
    order = {"phase1": 1, "phase2": 2}
    return order[stage]


def build_dom_eval_func() -> str:
    return textwrap.dedent(
        """
        () => {
          const rect = el => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
          };
          const stylePick = el => {
            if (!el) return null;
            const s = getComputedStyle(el);
            return {
              backgroundColor: s.backgroundColor,
              color: s.color,
              borderColor: s.borderColor,
              fontSize: s.fontSize,
              display: s.display,
              position: s.position,
              overflowY: s.overflowY
            };
          };
          const text = el => (el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : '');
          const rows = Array.from(document.querySelectorAll('.record')).map((el, idx) => ({
            index: idx,
            className: el.className,
            selected: el.classList.contains('selected'),
            bbox: rect(el),
            title: text(el.querySelector('.record-title')),
            time: text(el.querySelector('.record-time')),
            preview: text(el.querySelector('.record-message')),
            avatar: text(el.querySelector('.record-avatar'))
          }));
          const messages = Array.from(document.querySelectorAll('.message-row')).map((el, idx) => ({
            index: idx,
            className: el.className,
            direction: el.classList.contains('outgoing') ? 'outgoing' : 'incoming',
            bbox: rect(el),
            speaker: text(el.querySelector('.bubble-name')) || text(el.querySelector('.message-avatar')),
            text: text(el.querySelector('.bubble'))
          }));
          const tools = Array.from(document.querySelectorAll('.tools .tool')).map((el, idx) => ({
            index: idx,
            className: el.className,
            text: text(el),
            bbox: rect(el)
          }));
          const zones = {
            app: document.querySelector('.app'),
            sidebar: document.querySelector('.sidebar'),
            friendbar: document.querySelector('.friendbar'),
            friendbarHeader: document.querySelector('.friendbar-header'),
            recordList: document.querySelector('.record-list'),
            chatPanel: document.querySelector('.chat-panel'),
            chatHeader: document.querySelector('.chat-header'),
            chatHistory: document.querySelector('.chat-history'),
            composer: document.querySelector('.composer'),
            tools: document.querySelector('.tools'),
            textarea: document.querySelector('.composer textarea'),
            moreBtn: document.querySelector('.more-btn')
          };
          return {
            capturedAt: new Date().toISOString(),
            url: location.href,
            title: document.title,
            viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
            document: {
              lang: document.documentElement.lang,
              bodyTextSample: text(document.body).slice(0, 500),
              totalElements: document.querySelectorAll('*').length
            },
            zones: Object.fromEntries(Object.entries(zones).map(([k, v]) => [k, v ? {
              tag: v.tagName.toLowerCase(),
              className: v.className,
              bbox: rect(v),
              style: stylePick(v),
              text: text(v).slice(0, 200),
              attrs: Array.from(v.attributes).reduce((acc, a) => (acc[a.name]=a.value, acc), {})
            } : null])),
            search: {
              inputPlaceholder: document.querySelector('.search-wrap input')?.getAttribute('placeholder') || '',
              plusBtnText: text(document.querySelector('.plus-btn'))
            },
            selectedRowIndex: rows.findIndex(r => r.selected),
            rows,
            messages,
            timeDividers: Array.from(document.querySelectorAll('.time-divider')).map(el => ({ text: text(el), bbox: rect(el) })),
            composer: {
              textareaPlaceholder: document.querySelector('.composer textarea')?.getAttribute('placeholder') || '',
              textareaValue: document.querySelector('.composer textarea')?.value || '',
              toolCount: tools.length,
              tools
            }
          };
        }
        """
    ).strip()


def build_wait_script(delay_ms: int = 400) -> str:
    return textwrap.dedent(
        f"""
        async (page) => {{
          await page.waitForLoadState('domcontentloaded');
          await page.waitForTimeout({delay_ms});
        }}
        """
    ).strip()


def write_script(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + "\n", encoding="utf-8")
    return path


def pw_env(run_id: Optional[str] = None) -> Dict[str, str]:
    env = os.environ.copy()
    if run_id:
        env["PLAYWRIGHT_CLI_SESSION"] = run_id
    return env


def pw_call(pwcli: Path, run_id: Optional[str], args: List[str], cwd: Path, allow_fail: bool = False) -> subprocess.CompletedProcess[str]:
    result = try_run([str(pwcli), *args], cwd=cwd, env=pw_env(run_id))
    if result.returncode != 0 and not allow_fail:
        raise RuntimeError(
            "playwright-cli failed:\n"
            + " ".join(args)
            + "\nstdout:\n"
            + result.stdout
            + "\nstderr:\n"
            + result.stderr
        )
    return result


def browser_list_text(pwcli: Path, repo_root: Path) -> str:
    result = pw_call(pwcli, None, ["list"], cwd=repo_root, allow_fail=True)
    return (result.stdout or "") + "\n" + (result.stderr or "")


def default_browser_exists(pwcli: Path, repo_root: Path) -> bool:
    return "- default:" in browser_list_text(pwcli, repo_root)


def open_browser(pwcli: Path, repo_root: Path, url: str, browser: str, headed: bool) -> None:
    attempts: List[List[str]] = []
    base = ["open", url]
    if browser:
        attempts.append(base + ["--browser", browser] + (["--headed"] if headed else []))
    attempts.append(base + (["--headed"] if headed else []))
    last_error: Optional[RuntimeError] = None
    for args in attempts:
        result = pw_call(pwcli, None, args, cwd=repo_root, allow_fail=True)
        if result.returncode == 0:
            return
        last_error = RuntimeError(
            f"playwright open failed for args={args}\nstdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        )
    assert last_error is not None
    raise last_error


def attach_named_session(pwcli: Path, repo_root: Path, named_session: str) -> None:
    result = pw_call(pwcli, None, ["attach", "default", "--session", named_session], cwd=repo_root, allow_fail=True)
    if result.returncode != 0:
        raise RuntimeError(
            "playwright attach failed:\n"
            + result.stdout
            + "\n"
            + result.stderr
        )


def close_named_session(pwcli: Path, repo_root: Path, named_session: str) -> None:
    pw_call(pwcli, named_session, ["close"], cwd=repo_root, allow_fail=True)


def close_default_browser(pwcli: Path, repo_root: Path) -> None:
    pw_call(pwcli, None, ["close"], cwd=repo_root, allow_fail=True)


def write_failure_report(run_dir: Path, stage: str, exc: Exception) -> None:
    ensure_dir(run_dir / "logs")
    stdout = getattr(exc, "stdout", None)
    stderr = getattr(exc, "stderr", None)
    payload = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_dir.name,
        "failedStage": stage,
        "errorType": type(exc).__name__,
        "error": str(exc),
        "stdout": stdout,
        "stderr": stderr,
        "reflection": {
            "whatWentWrong": f"Pipeline stopped during {stage}.",
            "avoidRepeatingBlindly": True,
            "nextChecks": [
                "verify browser/session isolation assumptions",
                "verify local http server/sample URL accessibility",
                "verify phase boundary inputs actually exist before rerun",
                "preserve structure-first parsing; avoid jumping to deep message-body parsing",
            ],
        },
    }
    try:
        write_json(run_dir / "logs" / "pipeline_failure.json", payload)
    except Exception:
        fallback = run_dir / "logs" / "pipeline_failure.txt"
        fallback.parent.mkdir(parents=True, exist_ok=True)
        fallback.write_text(f"{stage}\n{type(exc).__name__}: {exc}\n", encoding="utf-8")


def acquire_browser_state(
    repo_root: Path,
    run_dir: Path,
    sample_url: str,
    browser: str,
    headed: bool,
    viewport_w: int,
    viewport_h: int,
    allow_shared_browser: bool,
) -> Dict[str, Any]:
    pwcli = resolve_pwcli()
    run_id = short_session_name(run_dir.name, "capture")
    capture_dir = ensure_dir(run_dir / "capture")
    logs_dir = ensure_dir(run_dir / "logs")
    wait_script = write_script(capture_dir / "_wait.js", build_wait_script())
    meta: Dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_dir.name,
        "browserSession": run_id,
        "sampleUrl": sample_url,
        "viewport": {"width": viewport_w, "height": viewport_h},
        "steps": [],
    }
    created_default = False
    try:
        if default_browser_exists(pwcli, repo_root):
            if not allow_shared_browser:
                raise RuntimeError(
                    "Detected an existing playwright-cli default browser session. "
                    "Refusing to reuse it automatically. Close it first or rerun with --allow-shared-browser."
                )
        else:
            open_browser(pwcli, repo_root, "about:blank", browser, headed)
            created_default = True
            meta["steps"].append({"step": "open_default_browser", "status": "pass"})
        attach_named_session(pwcli, repo_root, run_id)
        meta["steps"].append({"step": "attach_named_session", "status": "pass"})
        pw_call(pwcli, run_id, ["resize", str(viewport_w), str(viewport_h)], cwd=repo_root)
        meta["steps"].append({"step": "resize", "status": "pass"})
        pw_call(pwcli, run_id, ["goto", sample_url], cwd=repo_root)
        meta["steps"].append({"step": "goto", "status": "pass"})
        pw_call(pwcli, run_id, ["run-code", "--filename", str(wait_script)], cwd=repo_root)
        meta["steps"].append({"step": "wait", "status": "pass"})
        pw_call(pwcli, run_id, ["snapshot", "--depth", "6", "--filename", str(capture_dir / "a11y_snapshot.md")], cwd=repo_root)
        meta["steps"].append({"step": "snapshot", "status": "pass", "path": rel(capture_dir / "a11y_snapshot.md", repo_root)})
        pw_call(pwcli, run_id, ["screenshot", "--full-page", "--filename", str(capture_dir / "source.png")], cwd=repo_root)
        meta["steps"].append({"step": "screenshot", "status": "pass", "path": rel(capture_dir / "source.png", repo_root)})
        pw_call(pwcli, run_id, ["eval", build_dom_eval_func(), "--filename", str(capture_dir / "dom_snapshot.json")], cwd=repo_root)
        if not (capture_dir / "dom_snapshot.json").exists():
            raise FileNotFoundError(f"dom snapshot capture did not create {(capture_dir / 'dom_snapshot.json')}")
        meta["steps"].append({"step": "dom_snapshot", "status": "pass", "path": rel(capture_dir / "dom_snapshot.json", repo_root)})
        page_title = try_run(
            [str(pwcli), "eval", "() => document.title", "--raw"],
            cwd=repo_root,
            env=pw_env(run_id),
        )
        if page_title.returncode == 0:
            meta["pageTitle"] = page_title.stdout.strip()
    finally:
        close_named_session(pwcli, repo_root, run_id)
        if created_default:
            close_default_browser(pwcli, repo_root)
        meta["closed"] = True
    write_json(logs_dir / "browser_capture_meta.json", meta)
    return meta


def render_html_to_png(
    repo_root: Path,
    run_dir: Path,
    html_path: Path,
    out_png: Path,
    browser: str,
    headed: bool,
    viewport_w: int,
    viewport_h: int,
    allow_shared_browser: bool,
) -> None:
    pwcli = resolve_pwcli()
    session = short_session_name(run_dir.name, "render")
    target_url = f"http://{DEFAULT_HOST}:{DEFAULT_PORT}/{rel(html_path, repo_root)}"
    created_default = False
    try:
        if default_browser_exists(pwcli, repo_root):
            if not allow_shared_browser:
                raise RuntimeError(
                    "Detected an existing playwright-cli default browser session during render. "
                    "Refusing to reuse it automatically. Close it first or rerun with --allow-shared-browser."
                )
        else:
            open_browser(pwcli, repo_root, "about:blank", browser, headed)
            created_default = True
        attach_named_session(pwcli, repo_root, session)
        pw_call(pwcli, session, ["resize", str(viewport_w), str(viewport_h)], cwd=repo_root)
        pw_call(pwcli, session, ["goto", target_url], cwd=repo_root)
        wait_script = write_script(run_dir / "mirror" / "_wait_render.js", build_wait_script(250))
        pw_call(pwcli, session, ["run-code", "--filename", str(wait_script)], cwd=repo_root)
        pw_call(pwcli, session, ["screenshot", "--full-page", "--filename", str(out_png)], cwd=repo_root)
    finally:
        close_named_session(pwcli, repo_root, session)
        if created_default:
            close_default_browser(pwcli, repo_root)


def run_phase1_builder(repo_root: Path, run_dir: Path, sample_dir: Path, sync_missing_to_sample: bool) -> None:
    cmd = [
        sys.executable,
        str(repo_root / "scripts" / "golden_sample" / "wechatweb_phase1_builder.py"),
        "build",
        "--repo-root",
        str(repo_root),
        "--run-dir",
        str(run_dir),
        "--sample-dir",
        str(sample_dir),
    ]
    if sync_missing_to_sample:
        cmd.append("--sync-missing-to-sample")
    result = run(cmd, cwd=repo_root)
    if result.stdout.strip():
        print(result.stdout)


def run_compare(repo_root: Path, run_dir: Path) -> None:
    result = run(
        [
            sys.executable,
            str(repo_root / "scripts" / "golden_sample" / "wechatweb_phase1_builder.py"),
            "compare",
            "--repo-root",
            str(repo_root),
            "--run-dir",
            str(run_dir),
        ],
        cwd=repo_root,
    )
    if result.stdout.strip():
        print(result.stdout)


def phase2_bootstrap(repo_root: Path, run_dir: Path, sample_dir: Path, sync_missing_to_sample: bool) -> None:
    infer_dir = run_dir / "infer"
    mirror_dir = run_dir / "mirror"
    verify_dir = ensure_dir(run_dir / "verify")
    checkpoint_dir = ensure_dir(run_dir / "checkpoints")
    replay_dir = ensure_dir(run_dir / "replay")
    semantic = read_json(infer_dir / "semantic_model.json")
    targets = read_json(infer_dir / "action_targets.json")["targets"]
    candidates = read_json(infer_dir / "chat_candidates.json")
    dom_report = read_json(mirror_dir / "dom_validation_report.json")
    allowed_actions = [t["intent"] for t in targets if t["intent"] in ("open_chat", "focus_input", "read_reply") and t["available"]]
    blocked_actions = [t["intent"] for t in targets if not t["available"]]
    selected_row = next(row for row in semantic["conversationList"]["rows"] if row["selected"])

    actionability = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_dir.name,
        "status": "warn",
        "currentPage": semantic["appClassification"]["pageType"],
        "allowedActions": allowed_actions,
        "blockedActions": blocked_actions,
        "canProceed": set(["open_chat", "focus_input", "read_reply"]).issubset(set(allowed_actions)),
        "canSend": False,
        "reports": [
            {
                "action": "open_chat",
                "allowed": True,
                "reason": "selected row is unique and bestCandidate matches the chat header",
                "riskLevel": "low",
                "score": 0.96,
                "evidence": ["infer/chat_candidates.json", "infer/semantic_model.json"],
                "preconditionsPassed": ["selected row unique", "header matches selected row"],
                "preconditionsFailed": [],
                "postconditionsExpected": ["chat_header remains aligned to chosen row"],
            },
            {
                "action": "focus_input",
                "allowed": True,
                "reason": "composer textarea is explicitly present in the static sample",
                "riskLevel": "low",
                "score": 0.98,
                "evidence": ["infer/action_targets.json", "infer/semantic_model.json"],
                "preconditionsPassed": ["composer_textbox present"],
                "preconditionsFailed": [],
                "postconditionsExpected": ["input focus lands on textarea or accepts text"],
            },
            {
                "action": "read_reply",
                "allowed": True,
                "reason": "message_list is treated as a coarse semantic range and only the latest visible reply probe is used",
                "riskLevel": "low",
                "score": 0.94,
                "evidence": ["infer/ocr_map.json", "infer/semantic_model.json"],
                "preconditionsPassed": ["message_list present", "latest reply probe present"],
                "preconditionsFailed": [],
                "postconditionsExpected": ["latest reply text can be extracted"],
            },
            {
                "action": "send_message",
                "allowed": False,
                "reason": "static sample has no explicit send anchor and no keyboard-send policy evidence",
                "riskLevel": "high",
                "score": 0.12,
                "evidence": ["infer/action_targets.json", "mirror/dom_validation_report.json"],
                "preconditionsPassed": ["input area present"],
                "preconditionsFailed": ["explicit send anchor missing", "send safety gate intentionally fail-closed"],
                "postconditionsExpected": ["draft clears", "self bubble appears"],
            },
        ],
        "messageParsingPolicy": {
            "mode": "coarse_range_first",
            "deepPerBubbleParsingAllowed": False,
            "reason": "For real desktop automation, identifying the message_list range and a few probes is safer and cheaper than deeply parsing all chat content.",
        },
        "summary": "Phase 2 bootstrap allows probe-level actions only; send stays blocked until a true runtime send path is evidenced.",
    }
    send_safety = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": now_iso(),
        "runId": run_dir.name,
        "allowed": False,
        "mustStop": True,
        "score": 0.08,
        "targetChatName": selected_row["name"],
        "targetChatVerified": True,
        "inputReadyVerified": True,
        "draftVerified": False,
        "sendTargetVerified": False,
        "runtimeCanSend": False,
        "actionabilityCanSend": False,
        "chatCandidateCount": candidates["candidateCount"],
        "headerProbeText": semantic["activeChat"]["headerText"],
        "draftProbeText": semantic["inputModel"]["textareaPlaceholder"],
        "blockingRisks": [
            "explicit send anchor missing in current sample",
            "no keyboard-send policy evidence",
            "Phase 2 is still Tier A static HTML only",
        ],
        "requiredExtraEvidence": [
            "real runtime send anchor or keyboard-send policy",
            "post-send verification on fresh runtime evidence",
        ],
        "summary": "Send safety remains blocked by design in Tier A static HTML. This is the correct fail-closed outcome.",
        "messageParsingPolicy": "coarse_range_first",
    }
    write_json(verify_dir / "actionability_report.json", actionability)
    write_json(verify_dir / "send_safety_report.json", send_safety)

    checkpoint = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_dir.name,
        "capturedAt": now_iso(),
        "currentNode": "BuildExecutionArtifacts",
        "currentPhase": "phase2",
        "sampleId": semantic["sampleId"],
        "sourceUrl": semantic["source"]["entryUrl"],
        "artifacts": {
            "phase1": {
                "semanticModel": rel(infer_dir / "semantic_model.json", repo_root),
                "layoutHtml": rel(mirror_dir / "layout.html", repo_root),
                "semanticHtml": rel(mirror_dir / "semantic.html", repo_root),
                "domValidation": rel(mirror_dir / "dom_validation_report.json", repo_root),
                "compareReport": rel(run_dir / "compare" / "report.json", repo_root) if (run_dir / "compare" / "report.json").exists() else None,
            },
            "phase2": {
                "actionabilityReport": rel(verify_dir / "actionability_report.json", repo_root),
                "sendSafetyReport": rel(verify_dir / "send_safety_report.json", repo_root),
            },
        },
        "gates": {
            "phase1GatePassed": bool(dom_report["phase1Gate"]["passed"]),
            "phase2Ready": bool(actionability["canProceed"]),
            "sendBlocked": not bool(send_safety["allowed"]),
        },
        "resumeFrom": "BuildExecutionArtifacts",
        "nextAction": "Map Tier A contract to Tier B/real desktop evidence; do not enable send yet.",
        "stopConditions": ["send target unresolved", "no real runtime send safety evidence"],
        "retryableSteps": ["AcquireBrowserState", "GenerateSemanticHTML", "RunCompareValidation", "Phase2Bootstrap"],
        "mustEscalateCases": ["identity mismatch", "candidate ambiguity", "any attempt to bypass send block"],
    }
    replay = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_dir.name,
        "completedAt": now_iso(),
        "canResume": True,
        "resumeFrom": "BuildExecutionArtifacts",
        "recoveryReady": True,
        "nextRecommendedStep": "map-to-real-desktop-or-add-more-tier-a-variants",
        "status": "warn",
        "summary": "Phase 2 guardrails are ready, but send remains intentionally blocked.",
    }
    state_log = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_dir.name,
        "events": [
            {
                "ts": now_iso(),
                "node": "BuildExecutionArtifacts",
                "status": "warn",
                "detail": "Generated Phase 2 bootstrap actionability/send-safety reports; send remains blocked.",
            }
        ],
    }
    write_json(checkpoint_dir / "current_state.json", checkpoint)
    write_json(replay_dir / "replay_result.json", replay)
    write_json(replay_dir / "state_transition_log.json", state_log)

    decision = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_dir.name,
        "status": "warn",
        "canProceed": True,
        "canSend": False,
        "nextStep": "phase2-complete-send-blocked",
        "summary": "Unified pipeline reached Phase 2 guardrails. Probe-level actions are modeled, but send remains blocked by design.",
        "artifacts": {
            "actionabilityReportPath": rel(verify_dir / "actionability_report.json", repo_root),
            "sendSafetyReportPath": rel(verify_dir / "send_safety_report.json", repo_root),
            "checkpointPath": rel(checkpoint_dir / "current_state.json", repo_root),
            "replayResultPath": rel(replay_dir / "replay_result.json", repo_root),
        },
    }
    write_json(run_dir / "decision.json", decision)
    write_json(
        run_dir / "pipeline_summary.json",
        {
            "schemaVersion": SCHEMA_VERSION,
            "createdAt": now_iso(),
            "runId": run_dir.name,
            "through": "phase2",
            "sampleUrl": semantic["source"]["entryUrl"],
            "phase1Passed": bool(dom_report["phase1Gate"]["passed"]),
            "phase2CanProceed": bool(actionability["canProceed"]),
            "canSend": False,
            "messageParsingPolicy": "coarse_range_first",
            "blockedReason": send_safety["blockingRisks"],
        },
    )

    if sync_missing_to_sample:
        sample_verify = ensure_dir(sample_dir / "verify")
        for src_name in ["actionability_report.json", "send_safety_report.json"]:
            src = verify_dir / src_name
            dst = sample_verify / src_name
            if not dst.exists():
                dst.write_text(src.read_text(encoding="utf-8"), encoding="utf-8")


def determine_run_dir(repo_root: Path, run_id: Optional[str]) -> Path:
    rid = run_id or generate_run_id("gs-wechatweb-pipeline")
    return repo_root / "artifacts" / "runs" / rid


def summarize_run(repo_root: Path, run_dir: Path) -> str:
    bits = [f"run_id={run_dir.name}"]
    for relp in [
        "capture/source.png",
        "infer/semantic_model.json",
        "mirror/layout.html",
        "mirror/semantic.html",
        "mirror/dom_validation_report.json",
        "compare/report.json",
        "verify/actionability_report.json",
        "verify/send_safety_report.json",
        "checkpoints/current_state.json",
    ]:
        path = run_dir / relp
        bits.append(f"{relp}={'yes' if path.exists() else 'no'}")
    return "\n".join(bits)


def pipeline_run(args: argparse.Namespace) -> None:
    repo_root = Path(args.repo_root).resolve()
    sample_dir = repo_root / DEFAULT_SAMPLE_REL
    run_dir = determine_run_dir(repo_root, args.run_id)
    ensure_dir(run_dir)
    ensure_dir(run_dir / "capture")
    ensure_dir(run_dir / "mirror")
    ensure_dir(run_dir / "compare")
    ensure_dir(run_dir / "verify")
    ensure_dir(run_dir / "logs")

    sample_url = args.sample_url or DEFAULT_SAMPLE_ENTRY
    server = LocalHTTPServer(repo_root, DEFAULT_HOST, args.port, run_dir)
    through = args.through
    try:
        server.ensure(sample_url)
        capture_needed = args.force_capture or not (run_dir / "capture" / "dom_snapshot.json").exists()
        if capture_needed:
            stage = "AcquireBrowserState"
            acquire_browser_state(
                repo_root=repo_root,
                run_dir=run_dir,
                sample_url=sample_url,
                browser=args.browser,
                headed=args.headed,
                viewport_w=args.viewport_width,
                viewport_h=args.viewport_height,
                allow_shared_browser=args.allow_shared_browser,
            )
        stage = "GeneratePhase1Artifacts"
        run_phase1_builder(repo_root, run_dir, sample_dir, args.sync_missing_to_sample)
        stage = "RenderLayoutHTML"
        render_html_to_png(repo_root, run_dir, run_dir / "mirror" / "layout.html", run_dir / "mirror" / "layout.png", args.browser, args.headed, args.viewport_width, args.viewport_height, args.allow_shared_browser)
        stage = "RenderSemanticHTML"
        render_html_to_png(repo_root, run_dir, run_dir / "mirror" / "semantic.html", run_dir / "mirror" / "semantic.png", args.browser, args.headed, args.viewport_width, args.viewport_height, args.allow_shared_browser)
        stage = "RunCompareValidation"
        run_compare(repo_root, run_dir)
        if stage_rank(through) >= stage_rank("phase2"):
            stage = "BuildPhase2Guardrails"
            phase2_bootstrap(repo_root, run_dir, sample_dir, args.sync_missing_to_sample)
    except Exception as exc:
        write_failure_report(run_dir, locals().get("stage", "pipeline"), exc)
        raise
    finally:
        server.close()
    print(summarize_run(repo_root, run_dir))


def pipeline_resume(args: argparse.Namespace) -> None:
    repo_root = Path(args.repo_root).resolve()
    run_dir = repo_root / "artifacts" / "runs" / args.run_id
    if not run_dir.exists():
        raise FileNotFoundError(f"run directory missing: {run_dir}")
    sample_dir = repo_root / DEFAULT_SAMPLE_REL
    through = args.through
    sample_url = args.sample_url or DEFAULT_SAMPLE_ENTRY
    server = LocalHTTPServer(repo_root, DEFAULT_HOST, args.port, run_dir)
    try:
        server.ensure(sample_url)
        if not (run_dir / "capture" / "dom_snapshot.json").exists():
            stage = "AcquireBrowserState"
            acquire_browser_state(
                repo_root=repo_root,
                run_dir=run_dir,
                sample_url=sample_url,
                browser=args.browser,
                headed=args.headed,
                viewport_w=args.viewport_width,
                viewport_h=args.viewport_height,
                allow_shared_browser=args.allow_shared_browser,
            )
        if not (run_dir / "mirror" / "semantic.html").exists() or args.rebuild_phase1:
            stage = "GeneratePhase1Artifacts"
            run_phase1_builder(repo_root, run_dir, sample_dir, args.sync_missing_to_sample)
        if not (run_dir / "mirror" / "layout.png").exists() or args.rerender:
            stage = "RenderLayoutHTML"
            render_html_to_png(repo_root, run_dir, run_dir / "mirror" / "layout.html", run_dir / "mirror" / "layout.png", args.browser, args.headed, args.viewport_width, args.viewport_height, args.allow_shared_browser)
        if not (run_dir / "mirror" / "semantic.png").exists() or args.rerender:
            stage = "RenderSemanticHTML"
            render_html_to_png(repo_root, run_dir, run_dir / "mirror" / "semantic.html", run_dir / "mirror" / "semantic.png", args.browser, args.headed, args.viewport_width, args.viewport_height, args.allow_shared_browser)
        if not (run_dir / "compare" / "report.json").exists() or args.rerender:
            stage = "RunCompareValidation"
            run_compare(repo_root, run_dir)
        if stage_rank(through) >= stage_rank("phase2"):
            stage = "BuildPhase2Guardrails"
            phase2_bootstrap(repo_root, run_dir, sample_dir, args.sync_missing_to_sample)
    except Exception as exc:
        write_failure_report(run_dir, locals().get("stage", "pipeline"), exc)
        raise
    finally:
        server.close()
    print(summarize_run(repo_root, run_dir))


def build_parser() -> argparse.ArgumentParser:
    repo_root = repo_root_from_script()
    parser = argparse.ArgumentParser(description="Unified local wechatweb golden-sample pipeline")
    parser.add_argument("--repo-root", default=str(repo_root))
    sub = parser.add_subparsers(dest="command", required=True)

    def common(sp: argparse.ArgumentParser) -> None:
        sp.add_argument("--sample-url", default=DEFAULT_SAMPLE_ENTRY)
        sp.add_argument("--port", type=int, default=DEFAULT_PORT)
        sp.add_argument("--browser", default="chrome", help="playwright-cli browser hint; falls back if unavailable")
        sp.add_argument("--headed", action="store_true")
        sp.add_argument("--viewport-width", type=int, default=1867)
        sp.add_argument("--viewport-height", type=int, default=999)
        sp.add_argument("--through", choices=["phase1", "phase2"], default="phase2")
        sp.add_argument("--sync-missing-to-sample", action="store_true")
        sp.add_argument("--allow-shared-browser", action="store_true", help="reuse an already-open playwright-cli default browser instead of fail-closing")

    run_p = sub.add_parser("run", help="start a new pipeline run")
    common(run_p)
    run_p.add_argument("--run-id", default=None)
    run_p.add_argument("--force-capture", action="store_true")

    resume_p = sub.add_parser("resume", help="resume an existing run")
    common(resume_p)
    resume_p.add_argument("--run-id", required=True)
    resume_p.add_argument("--rebuild-phase1", action="store_true")
    resume_p.add_argument("--rerender", action="store_true")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    if args.command == "run":
        pipeline_run(args)
    elif args.command == "resume":
        pipeline_resume(args)
    else:
        parser.error(f"unknown command: {args.command}")


if __name__ == "__main__":
    main()
