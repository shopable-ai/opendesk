"""京京助手 —— 多渠道（微信 / QQ / 企业微信）自动回复控制台。"""
import json
import os
import subprocess
import threading
import time

import requests
from flask import Flask, jsonify, request, send_from_directory

from ai import AiReplier
from bot_core import WeChatBot
from qq_bot import QQBot
from screen_bot import ScreenBot
from wecom_bot import WeComBot

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SETTINGS_FILE = os.path.join(BASE_DIR, "settings.json")
KNOWLEDGE_DIR = os.path.join(BASE_DIR, "knowledge")
MUSIC_DIR = os.path.join(BASE_DIR, "music")
WECOM_CURSOR_FILE = os.path.join(BASE_DIR, "wecom_cursors.json")

app = Flask(__name__)

LOGS = []


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOGS.append(line)
    if len(LOGS) > 400:
        del LOGS[:-400]
    print(line)


def load_settings_file():
    with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


_ai_cache = {"sig": "", "ai": None}


def build_ai():
    s = load_settings_file()
    keys = s.get("api_keys") or []
    idx = int(s.get("active_key", 0) or 0)
    key = keys[idx] if 0 <= idx < len(keys) else ""
    sig = json.dumps([s.get("api_keys"), s.get("active_key"), s.get("model"),
                      s.get("system_prompt"), s.get("temperature")], ensure_ascii=False)
    if _ai_cache["ai"] is None or _ai_cache["sig"] != sig:
        ai = AiReplier(
            api_key=key,
            model=s.get("model", "deepseek-chat"),
            system_prompt=s.get("system_prompt", ""),
            knowledge_dir=os.path.join(BASE_DIR, s.get("knowledge_dir", "knowledge")),
            temperature=float(s.get("temperature", 1.1) or 1.1),
        )
        ai.refresh()
        _ai_cache["ai"] = ai
        _ai_cache["sig"] = sig
    return _ai_cache["ai"]


wechat_bot = WeChatBot()
qq_bot = QQBot(SETTINGS_FILE, build_ai, log)
wecom_bot = WeComBot(SETTINGS_FILE, build_ai, log, WECOM_CURSOR_FILE)
screen_bot = ScreenBot(SETTINGS_FILE, build_ai, log, os.path.join(BASE_DIR, "memory"))

CHANNELS = {
    "screen": {"label": "模拟真人", "bot": screen_bot},
    "wechat": {"label": "微信", "bot": wechat_bot},
    "qq": {"label": "QQ", "bot": qq_bot},
    "wecom": {"label": "企业微信", "bot": wecom_bot},
}

os.makedirs(KNOWLEDGE_DIR, exist_ok=True)
os.makedirs(MUSIC_DIR, exist_ok=True)


def _safe_name(name):
    name = (name or "").strip()
    if not name or "/" in name or "\\" in name or ".." in name:
        return ""
    return name


@app.get("/")
def index():
    return send_from_directory(BASE_DIR, "index.html")


@app.get("/logo.png")
def logo():
    return send_from_directory(BASE_DIR, "logo.png")


# ---------- 渠道管理 ----------
@app.get("/api/channels")
def api_channels():
    out = []
    for key, c in CHANNELS.items():
        st = c["bot"].status() or {}
        item = {"key": key, "label": c["label"], "running": bool(st.get("running"))}
        for k in ("wxid", "configured", "connected"):
            if k in st:
                item[k] = st[k]
        out.append(item)
    return jsonify(out)


@app.post("/api/channel/<key>/start")
def api_channel_start(key):
    c = CHANNELS.get(key)
    if not c:
        return jsonify({"ok": False, "error": "未知渠道"}), 404
    ok = c["bot"].start()
    return jsonify({"ok": ok, "status": c["bot"].status()})


@app.post("/api/channel/<key>/stop")
def api_channel_stop(key):
    c = CHANNELS.get(key)
    if not c:
        return jsonify({"ok": False, "error": "未知渠道"}), 404
    c["bot"].stop()
    return jsonify({"ok": True, "status": c["bot"].status()})


# ---------- 兼容旧接口 ----------
@app.get("/api/status")
def api_status():
    st = wechat_bot.status() or {}
    st["logs"] = list(LOGS)[-200:]
    return jsonify(st)


@app.post("/api/start")
def api_start():
    ok = wechat_bot.start()
    return jsonify({"ok": ok, "status": wechat_bot.status()})


@app.post("/api/stop")
def api_stop():
    wechat_bot.stop()
    return jsonify({"ok": True, "status": wechat_bot.status()})


# ---------- 设置 ----------
@app.get("/api/settings")
def api_get_settings():
    try:
        return jsonify(load_settings_file())
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.post("/api/settings")
def api_save_settings():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"ok": False, "error": "数据格式错误"}), 400
    with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    _ai_cache["ai"] = None  # 强制下次重建
    return jsonify({"ok": True})


# ---------- 知识库 ----------
@app.get("/api/knowledge")
def api_list_knowledge():
    files = []
    for fn in sorted(os.listdir(KNOWLEDGE_DIR)):
        p = os.path.join(KNOWLEDGE_DIR, fn)
        if os.path.isfile(p) and fn.lower().endswith((".txt", ".md", ".text")):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    content = f.read()
            except Exception:
                content = ""
            files.append({"name": fn, "content": content})
    return jsonify(files)


@app.post("/api/knowledge")
def api_save_knowledge():
    data = request.get_json(silent=True) or {}
    name = _safe_name(data.get("name", ""))
    content = data.get("content", "")
    if not name:
        return jsonify({"ok": False, "error": "文件名不能为空或含非法字符"}), 400
    with open(os.path.join(KNOWLEDGE_DIR, name), "w", encoding="utf-8") as f:
        f.write(content)
    return jsonify({"ok": True})


@app.delete("/api/knowledge/<path:name>")
def api_delete_knowledge(name):
    name = _safe_name(name)
    if not name:
        return jsonify({"ok": False, "error": "文件名不合法"}), 400
    p = os.path.join(KNOWLEDGE_DIR, name)
    if os.path.isfile(p):
        os.remove(p)
    return jsonify({"ok": True})


# ---------- 音乐 ----------
@app.get("/api/music")
def api_list_music():
    songs = []
    for fn in sorted(os.listdir(MUSIC_DIR)):
        if fn.lower().endswith((".mp3", ".m4a", ".wav", ".flac")):
            songs.append({"name": fn, "url": "/music/" + fn})
    return jsonify(songs)


@app.get("/music/<path:name>")
def music(name):
    return send_from_directory(MUSIC_DIR, name)


# ---------- 企业微信回调 ----------
@app.get("/wecom/callback")
def wecom_verify():
    try:
        plain = wecom_bot.verify_url(
            request.args.get("echostr", ""),
            request.args.get("msg_signature", ""),
            request.args.get("timestamp", ""),
            request.args.get("nonce", ""),
        )
        return plain
    except Exception as e:
        return str(e), 403


@app.post("/wecom/callback")
def wecom_post():
    return wecom_bot.handle_callback(
        request.data,
        request.args.get("msg_signature", ""),
        request.args.get("timestamp", ""),
        request.args.get("nonce", ""),
    )


# ---------- AI 自检与修复 ----------
@app.get("/api/selfcheck")
def api_selfcheck():
    items = []
    all_ok = True

    try:
        s = load_settings_file()
        items.append({"name": "配置文件", "ok": True, "msg": "settings.json 正常"})
    except Exception as e:
        return jsonify({"all_ok": False, "items": [{"name": "配置文件", "ok": False, "msg": f"settings.json 损坏：{e}"}]})

    keys = s.get("api_keys") or []
    idx = int(s.get("active_key", 0) or 0)
    key = keys[idx] if 0 <= idx < len(keys) else ""
    if not key:
        items.append({"name": "API Key", "ok": False, "msg": "未配置 DeepSeek API key"})
        all_ok = False
    else:
        try:
            r = requests.post("https://api.deepseek.com/chat/completions",
                              headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                              json={"model": "deepseek-chat", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 4},
                              timeout=20)
            if r.status_code == 200:
                items.append({"name": "API Key", "ok": True, "msg": "DeepSeek 连接正常"})
            else:
                items.append({"name": "API Key", "ok": False, "msg": f"DeepSeek 返回 {r.status_code}"})
                all_ok = False
        except Exception as e:
            items.append({"name": "API Key", "ok": False, "msg": f"连不上 DeepSeek：{e}"})
            all_ok = False

    try:
        r = subprocess.run('tasklist /FI "IMAGENAME eq WeChat.exe"', shell=True, capture_output=True, text=True, timeout=10)
        if "WeChat.exe" in (r.stdout or ""):
            items.append({"name": "微信进程", "ok": True, "msg": "微信正在运行"})
        else:
            items.append({"name": "微信进程", "ok": False, "msg": "微信未运行（如需微信渠道请先登录微信）"})
    except Exception as e:
        items.append({"name": "微信进程", "ok": False, "msg": str(e)})

    channels = []
    for key_, c in CHANNELS.items():
        channels.append({"key": key_, "label": c["label"], "running": bool(c["bot"].status().get("running"))})
    items.append({"name": "渠道", "ok": True, "msg": "；".join(f"{ch['label']}:{'运行' if ch['running'] else '停'}" for ch in channels)})

    return jsonify({"all_ok": all_ok, "items": items})


@app.post("/api/repair")
def api_repair():
    for key_ in ("wechat", "qq", "wecom"):
        bot = CHANNELS[key_]["bot"]
        if bot.status().get("running"):
            bot.stop()
    time.sleep(1)
    restarted = []
    for key_ in ("wechat", "qq", "wecom"):
        if CHANNELS[key_]["bot"].start():
            restarted.append(CHANNELS[key_]["label"])
    return jsonify({"ok": True, "restarted": restarted})


if __name__ == "__main__":
    import webbrowser
    port = int(os.environ.get("PORT", "8000"))

    def _autostart_qq():
        time.sleep(2)
        try:
            qq_bot.start()
            log("已自动启动 QQ 渠道（等待 NapCatQQ/LLOneBot 上线后自动连接）")
        except Exception as e:
            log(f"QQ 自动启动失败：{e}")

    threading.Thread(target=_autostart_qq, daemon=True).start()

    print(f"京京助手已启动，浏览器将自动打开 http://127.0.0.1:{port}")
    threading.Timer(1.5, lambda: webbrowser.open(f"http://127.0.0.1:{port}")).start()
    app.run(host="127.0.0.1", port=port, debug=False)
