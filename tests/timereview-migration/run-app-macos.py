#!/usr/bin/env python3
"""Exercise the TimeReview fixture through the signed development App Mode entry."""
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import platform
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import closing, contextmanager
from urllib.parse import parse_qs, urlencode


TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent.parent
PACKAGE = ROOT / "tests/timereview-tray/storage-demo"
BUNDLE = ROOT / "dist/development/OpenDesk.app"
RUNTIME = BUNDLE / "Contents/MacOS/opendesk"
UI_HOST = BUNDLE / "Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
FIXTURE = TESTS / "fixtures/deterministic.json"
TOKEN = "fixture-account-42"
MARKER = "TimeReview fixture: "


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_database(path, query):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute(query)]


def queue_rows(state):
    return read_database(state / "timereview-queue.sqlite", "SELECT * FROM activity_queue ORDER BY sequence")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_logged(run, argv, output):
    with (run / "commands.log").open("a", encoding="utf-8") as commands:
        commands.write(json.dumps([str(x) for x in argv]) + "\n")
    with (run / output).open("w", encoding="utf-8") as log:
        subprocess.run(argv, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=120)


def app_running():
    processes = subprocess.check_output(["/bin/ps", "-axo", "pid=,comm=,args="], text=True)
    for line in processes.splitlines():
        if "opendesk" in line and (f"-app {PACKAGE}" in line or "-app ./tests/timereview-tray/storage-demo" in line):
            return True
    return False


def find_window(observe, proc, directory):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        children = subprocess.run(["/usr/bin/pgrep", "-P", str(proc.pid)], capture_output=True, text=True).stdout.split()
        observed = subprocess.run([observe, str(proc.pid), RUNTIME, UI_HOST, *children], capture_output=True, text=True)
        if observed.returncode != 0:
            if proc.poll() is not None:
                break
        else:
            evidence = json.loads(observed.stdout)
            write_json(directory / "window.json", evidence)
            windows = [w for w in evidence["windows"] if w["title"] == "TimeReview"]
            if len(windows) == 1:
                screenshot = directory / "window.png"
                capture = subprocess.run(["/usr/sbin/screencapture", "-x", "-l", str(windows[0]["id"]), screenshot],
                                         capture_output=True, text=True, timeout=10)
                if capture.returncode == 0 and screenshot.is_file() and screenshot.stat().st_size > 0:
                    return True
                (directory / "screenshot-error.txt").write_text(capture.stderr, encoding="utf-8")
                return False
        time.sleep(0.2)
    return False


@contextmanager
def run_phase(run, state, observe, backend, phase):
    if app_running():
        raise RuntimeError("a different TimeReview process already owns the App Mode instance")
    directory = run / phase
    directory.mkdir()
    write_json(state / "timereview-fixture.json", {"backend": backend, "phase": phase})
    command = [RUNTIME, "-app", PACKAGE, "-scheduler-db", state / "scheduler.db",
               "-log-dir", directory, "-console-mode", "script"]
    with (run / "commands.log").open("a", encoding="utf-8") as commands:
        commands.write(json.dumps([str(x) for x in command]) + "\n")
    env = {**os.environ, "OPENDESK_APP_DATA_DIR": str(state), "TIMEREVIEW_DEV_CORE": str(state / "timereview-core")}
    terminal = directory / "terminal.log"
    with terminal.open("w", encoding="utf-8") as log:
        proc = subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
        outcome = {"pid": proc.pid}
        try:
            deadline = time.monotonic() + 50
            while time.monotonic() < deadline:
                lines = terminal.read_text(encoding="utf-8", errors="replace").splitlines()
                status = None
                for line in lines:
                    if MARKER in line:
                        try:
                            status, _ = json.JSONDecoder().raw_decode(line.split(MARKER, 1)[1])
                            break
                        except json.JSONDecodeError:
                            continue
                if status is not None:
                    break
                if proc.poll() is not None:
                    raise RuntimeError(f"{phase} exited before reporting, exit {proc.returncode}")
                time.sleep(0.2)
            else:
                raise RuntimeError(f"{phase} fixture result timed out")
            outcome["status"] = status
            outcome["screenshot"] = find_window(observe, proc, directory)
            yield status
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGTERM)
            try:
                outcome["exitCode"] = proc.wait(timeout=12)
            except subprocess.TimeoutExpired:
                proc.kill()
                outcome["exitCode"] = proc.wait(timeout=5)
            write_json(directory / "app.json", outcome)
    if outcome["exitCode"] != 0:
        raise RuntimeError(f"{phase} App Mode shutdown exited {outcome['exitCode']}")


def receiver_for(path, state, expected):
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE accepted (event_key TEXT PRIMARY KEY, account INTEGER, form TEXT)")
        db.commit()

    class Receiver(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, status, data):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            if self.path != "/app/todo/action/add" or self.headers.get("Authorization") != TOKEN:
                self.reply(401, {"code": 401})
                return
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096 or self.headers.get("Content-Type") != "application/x-www-form-urlencoded":
                self.reply(400, {"code": 400})
                return
            form = self.rfile.read(size).decode()
            key = self.headers.get("Idempotency-Key")
            rows = queue_rows(state)
            write_json(path.parent / "queue-before-ack.json", rows)
            want = (expected.get("event_key"), 42, expected["form"])
            if (key, 42, form) != want or parse_qs(form).get("userId") != ["42"] or rows != [expected]:
                self.reply(409, {"code": 409})
                return
            with closing(sqlite3.connect(path)) as db:
                with db:
                    db.execute("INSERT OR IGNORE INTO accepted VALUES (?, ?, ?)", want)
            self.reply(200, {"code": 1000})

        def do_GET(self):
            accounts = {TOKEN: 42, "fixture-account-7": 7}
            account = accounts.get(self.headers.get("Authorization"))
            if self.path != "/fixture/readback" or account is None:
                self.reply(401, {"code": 401})
                return
            with closing(sqlite3.connect(path)) as db:
                db.row_factory = sqlite3.Row
                self.reply(200, [dict(row) for row in db.execute("SELECT * FROM accepted WHERE account = ?", (account,))])

    # Reserve an OS-assigned port. Until activate(), nothing is listening.
    receiver = http.server.HTTPServer(("127.0.0.1", 0), Receiver, bind_and_activate=False)
    receiver.server_bind()
    return receiver


def read_receiver(port, token):
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as client:
        client.request("GET", "/fixture/readback", headers={"Authorization": token})
        response = client.getresponse()
        if response.status != 200:
            raise RuntimeError(f"receiver readback failed with HTTP {response.status}")
        return json.loads(response.read())


def main():
    if sys.platform != "darwin" or not RUNTIME.is_file():
        raise RuntimeError("macOS and the signed dist/development Runtime are required")
    if app_running():
        raise RuntimeError("a different TimeReview process already owns the App Mode instance")
    os.umask(0o077)
    evidence = ROOT / ".runtime/tests/timereview-migration"
    evidence.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="app-core-", dir=evidence)).resolve()
    print(run, flush=True)
    state = run / "state"
    state.mkdir()
    observe = run / "observe-window"
    run_logged(run, ["/usr/bin/codesign", "--verify", "--deep", "--strict", BUNDLE], "codesign.log")
    run_logged(run, ["go", "version", "-m", RUNTIME, UI_HOST], "runtime-build.log")
    run_logged(run, [RUNTIME, "permissions", "status", "--json", "--feature", "ui-automation"], "permissions.json")
    run_logged(run, [RUNTIME, "app", "validate", PACKAGE], "validate.log")
    run_logged(run, [RUNTIME, "app", "doctor", PACKAGE], "doctor.log")
    run_logged(run, ["go", "build", "-mod=readonly", "-o", state / "timereview-core", "./cmd/timereview-core"], "helper-build.log")
    run_logged(run, ["/usr/bin/xcrun", "swiftc", TESTS / "timereview-app-window.swift", "-o", observe], "observer-build.log")
    inputs = [RUNTIME, UI_HOST, state / "timereview-core", FIXTURE, *(PACKAGE / name for name in ("main.js", "panel.html", "opendesk.app.json"))]
    write_json(run / "provenance.json", {"os": platform.platform(), "files": {str(p): digest(p) for p in inputs}})
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    first = next(sample for sample in fixture["samples"] if sample["id"] == "F1")
    form = urlencode(sorted({**first["wantForm"], "title": ""}.items()))
    expected = {}
    with receiver_for(run / "receiver.sqlite", state, expected) as receiver:
        port = receiver.server_port
        backend = f"http://127.0.0.1:{port}"
        with run_phase(run, state, observe, backend, "collect") as status:
            if status != {"phase": "collect", "connected": True, "paused": False, "pending": 1, "delivery": "retry"}:
                raise RuntimeError(f"wrong offline status {status}")
            rows = queue_rows(state)
            write_json(run / "queue-offline.json", rows)
            if len(rows) != 1:
                raise RuntimeError("offline app failed to persist one row")
            expected.update(rows[0])
            if not expected["event_key"] or (expected["backend"], expected["account"], expected["app_id"],
                    expected["occurred_unix_ms"], expected["form"]) != (backend, 42, "fixture.Editor", int(first["wantForm"]["timestamp"]), form):
                raise RuntimeError("durable row differs from the application-level fixture")
        if queue_rows(state) != [expected]:
            raise RuntimeError("offline row failed to survive process exit")
        receiver.server_activate()
        worker = threading.Thread(target=receiver.serve_forever, daemon=True)
        worker.start()
        try:
            with run_phase(run, state, observe, backend, "replay") as status:
                if status != {"phase": "replay", "connected": True, "paused": False, "pending": 0, "delivery": "complete"}:
                    raise RuntimeError(f"wrong replay status {status}")
                readback = {"original": read_receiver(port, TOKEN), "other": read_receiver(port, "fixture-account-7")}
                write_json(run / "receiver-readback.json", readback)
                if readback != {"original": [{"event_key": expected["event_key"], "account": 42, "form": form}], "other": []}:
                    raise RuntimeError("receiver readback differs from offline queue")
            final = queue_rows(state)
            write_json(run / "queue-after-replay-exit.json", final)
            if final:
                raise RuntimeError("ACK failed to checkpoint across process exit")
        finally:
            receiver.shutdown()
            worker.join(timeout=5)
    phases = {name: json.loads((run / name / "app.json").read_text()) for name in ("collect", "replay")}
    if phases["collect"]["pid"] == phases["replay"]["pid"]:
        raise RuntimeError("replay did not start a new App process")
    write_json(run / "run.json", {"closedLoop": "passed", "phases": phases})
    if not all(p["screenshot"] for p in phases.values()):
        raise RuntimeError("activity replay passed, but real window evidence was incomplete")
    print("App Mode offline restart, ACK, queue and receiver readback passed.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
