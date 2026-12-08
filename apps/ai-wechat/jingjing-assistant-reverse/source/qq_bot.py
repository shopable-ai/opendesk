"""QQ 渠道：通过 OneBot v11（NapCatQQ / LLOneBot）收发消息。

需要你本机先运行 NapCatQQ 或 LLOneBot，并在其配置里开启 WebSocket（默认 ws://127.0.0.1:3001）
和 HTTP（默认 http://127.0.0.1:3000）。
"""
import json
import threading
import time

import requests

try:
    import websocket  # websocket-client
except ImportError:
    websocket = None


class QQBot:
    def __init__(self, settings_file, build_ai, log):
        self.settings_file = settings_file
        self.build_ai = build_ai
        self.log = log
        self.running = False
        self.connected = False
        self.ws = None
        self._thread = None

    def _cfg(self):
        try:
            with open(self.settings_file, "r", encoding="utf-8") as f:
                s = json.load(f)
            return s.get("qq", {}) or {}
        except Exception:
            return {}

    def start(self):
        if self.running:
            return False
        if websocket is None:
            self.log("QQ 启动失败：缺少 websocket-client，请先 pip install websocket-client")
            return False
        self.running = True
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        return True

    def stop(self):
        self.running = False
        try:
            if self.ws:
                self.ws.close()
        except Exception:
            pass

    def _run(self):
        cfg = self._cfg()
        ws_url = cfg.get("ws_url") or "ws://127.0.0.1:3001"
        while self.running:
            try:
                self.log(f"QQ 正在连接 {ws_url} …")
                self.ws = websocket.WebSocketApp(
                    ws_url,
                    on_open=self._on_open,
                    on_message=self._on_msg,
                    on_error=self._on_error,
                    on_close=self._on_close,
                )
                self.ws.run_forever()
            except Exception as e:
                self.log(f"QQ 连接异常：{e}")
            self.connected = False
            if self.running:
                self.log(f"QQ 未连接（{ws_url}），5 秒后重试…请确认 NapCatQQ/LLOneBot 已运行并开启 WebSocket")
                time.sleep(5)
        self.log("QQ 已停止")

    def _on_open(self, ws):
        self.connected = True
        self.log("QQ 已连接成功")

    def _on_error(self, ws, e):
        self.connected = False
        self.log(f"QQ 连接错误：{e}")

    def _on_close(self, ws, *args):
        self.connected = False

    def _on_msg(self, ws, message):
        try:
            data = json.loads(message)
        except Exception:
            return
        if data.get("post_type") != "message":
            return
        if data.get("message_type") != "private":
            return  # 先只处理私聊
        user_id = data.get("user_id")
        text = ""
        for seg in data.get("message", []):
            if seg.get("type") == "text":
                text += seg.get("data", {}).get("text", "")
        text = text.strip()
        if not text:
            return
        self.log(f"QQ 收到 {user_id}: {text[:60]}")
        try:
            reply = self.build_ai().reply(str(user_id), text)
            self._send_private(user_id, reply)
            self.log(f"QQ 回复 {user_id}: {reply[:60]}")
        except Exception as e:
            self.log(f"QQ 回复失败：{e}")

    def _send_private(self, user_id, text):
        cfg = self._cfg()
        http = cfg.get("http_url") or "http://127.0.0.1:3000"
        requests.post(f"{http}/send_private_msg", json={"user_id": user_id, "message": text}, timeout=15)

    def status(self):
        return {"running": self.running, "connected": self.connected}
