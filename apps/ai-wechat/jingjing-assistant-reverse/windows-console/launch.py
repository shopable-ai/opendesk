"""Load the archived console on loopback with every live integration disabled."""

import hashlib
from importlib import metadata
from importlib.util import module_from_spec, spec_from_file_location
import json
import os
from pathlib import Path
import struct
import sys
from types import ModuleType


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
OFFLINE = "离线控制台，实际渠道和模型已停用"


def disabled(*args, **kwargs):
    raise RuntimeError(OFFLINE)


class DisabledChannel:
    def __init__(self, *args):
        pass

    def status(self):
        return {"running": False}

    def start(self):
        return False

    def stop(self):
        pass

    verify_url = handle_callback = disabled


def load_console():
    for module_name, attribute, replacement in (
        ("ai", "AiReplier", disabled),
        ("bot_core", "WeChatBot", DisabledChannel),
        ("screen_bot", "ScreenBot", DisabledChannel),
        ("qq_bot", "QQBot", DisabledChannel),
        ("wecom_bot", "WeComBot", DisabledChannel),
        ("requests", "post", disabled),
    ):
        stub = ModuleType(module_name)
        setattr(stub, attribute, replacement)
        sys.modules[module_name] = stub

    source = ROOT / "app.py"
    spec = spec_from_file_location("jingjing_archived_app", source)
    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)

    from flask import abort, jsonify, request

    console = module.app
    console.config["TRUSTED_HOSTS"] = [HOST]

    @console.before_request
    def require_local_origin():
        origin = request.headers.get("Origin")
        if origin and origin != f"http://{request.host}":
            abort(403)
        if request.path == "/wecom/callback":
            return jsonify(ok=False, error=OFFLINE), 503

    def selfcheck():
        return jsonify(all_ok=False, items=[{"name": "离线控制台", "ok": False, "msg": OFFLINE}])

    console.view_functions["api_selfcheck"] = selfcheck
    module.log(OFFLINE)
    return console


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def deny_outbound(event, args):
    if event in {"socket.connect", "socket.sendto", "subprocess.Popen", "os.system"}:
        raise PermissionError(OFFLINE)


def main():
    manifest = json.loads((ROOT / "console-manifest.json").read_text(encoding="utf-8"))
    source = ROOT / "app.py"
    source_hash = digest(source)
    if source_hash != manifest["files"]["app.py"]["sha256"]:
        raise SystemExit("app.py SHA-256 does not match the preparation manifest")

    sys.addaudithook(deny_outbound)
    console = load_console()
    from werkzeug.serving import make_server

    # Let the OS choose an unused port. Never reuse a pre-existing listener.
    server = make_server(HOST, 0, console)
    evidence = {
        "pid": os.getpid(),
        "listen": f"http://{HOST}:{server.server_port}",
        "python": str(Path(sys.executable).resolve()),
        "python_sha256": digest(Path(sys.executable)),
        "python_version": sys.version.split()[0],
        "python_bits": struct.calcsize("P") * 8,
        "app_py": str(source),
        "app_sha256": source_hash,
        "dependencies": {item["name"]: metadata.version(item["name"]) for item in manifest["inputs"]["wheels"]},
    }
    if sys.platform == "win32":
        evidence["windows_version"] = list(sys.getwindowsversion())
    print(json.dumps(evidence, ensure_ascii=True), flush=True)
    print(f"Open {evidence['listen']} in a browser. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
