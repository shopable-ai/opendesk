"""企业微信「微信客服」渠道：官方接口（回调 + sync_msg + 回复）。"""
import json
import threading
import xml.etree.ElementTree as ET

from wecom import WeComClient


class WeComBot:
    def __init__(self, settings_file, build_ai, log, cursor_file):
        self.settings_file = settings_file
        self.build_ai = build_ai
        self.log = log
        self.cursor_file = cursor_file
        self.client = None
        self.running = False
        self.cursors = {}
        self._load_cursors()

    def _cfg(self):
        try:
            with open(self.settings_file, "r", encoding="utf-8") as f:
                s = json.load(f)
            return s.get("wecom", {}) or {}
        except Exception:
            return {}

    def _load_cursors(self):
        try:
            with open(self.cursor_file, "r", encoding="utf-8") as f:
                self.cursors = json.load(f)
        except Exception:
            self.cursors = {}

    def _save_cursors(self):
        try:
            with open(self.cursor_file, "w", encoding="utf-8") as f:
                json.dump(self.cursors, f, ensure_ascii=False)
        except Exception:
            pass

    def start(self):
        cfg = self._cfg()
        corpid = (cfg.get("corpid") or "").strip()
        secret = (cfg.get("secret") or "").strip()
        token = (cfg.get("token") or "").strip()
        aeskey = (cfg.get("aeskey") or "").strip()
        if not (corpid and secret and token and aeskey):
            self.log("企业微信启动失败：请先在「设置 → 企业微信」里填写 CorpID / Secret / Token / EncodingAESKey")
            return False
        try:
            self.client = WeComClient(corpid, secret, token, aeskey)
        except Exception as e:
            self.log(f"企业微信初始化失败：{e}")
            return False
        self.running = True
        self.log("企业微信渠道已就绪（等待客户消息回调）")
        return True

    def stop(self):
        self.running = False
        self.log("企业微信渠道已停止")

    def verify_url(self, echostr, msg_signature, timestamp, nonce):
        if self.client.sign(timestamp, nonce, echostr) != msg_signature:
            raise ValueError("signature mismatch")
        plain, _ = self.client.decrypt(echostr)
        return plain

    def handle_callback(self, body, msg_signature, timestamp, nonce):
        if not self.running or not self.client:
            return "success"
        try:
            root = ET.fromstring(body)
            encrypt = root.findtext("Encrypt") or ""
            if not encrypt or self.client.sign(timestamp, nonce, encrypt) != msg_signature:
                return "success"
            plain, _ = self.client.decrypt(encrypt)
            msg = ET.fromstring(plain)
            msg_type = (msg.findtext("MsgType") or "").strip()
            event = (msg.findtext("Event") or "").strip()
            if msg_type != "event" or event != "kf_msg_or_event":
                return "success"
            token = (msg.findtext("Token") or "").strip()
            open_kfid = (msg.findtext("OpenKfId") or "").strip()
            if token and open_kfid:
                threading.Thread(target=self._pull_and_reply, args=(token, open_kfid), daemon=True).start()
        except Exception as e:
            self.log(f"企业微信回调处理出错：{e}")
        return "success"

    def _pull_and_reply(self, token, open_kfid):
        try:
            cursor = self.cursors.get(open_kfid, "")
            if not cursor:
                self._bootstrap(token, open_kfid)
                return
            msgs, next_cursor = self._pull(token, open_kfid, cursor)
            for m in msgs:
                self._reply_to(m)
            if next_cursor and next_cursor != cursor:
                self.cursors[open_kfid] = next_cursor
                self._save_cursors()
        except Exception as e:
            self.log(f"企业微信拉取消息失败：{e}")

    def _bootstrap(self, token, open_kfid):
        cursor = ""
        while True:
            data = self.client.sync_msg(token, open_kfid, cursor)
            nc = data.get("next_cursor") or ""
            if nc:
                self.cursors[open_kfid] = nc
                self._save_cursors()
            if not data.get("has_more"):
                break
            if not nc or nc == cursor:
                break
            cursor = nc
        self.log("企业微信首次接入，已跳过历史消息")

    def _pull(self, token, open_kfid, cursor):
        collected = []
        cur = cursor
        last = cur
        while True:
            data = self.client.sync_msg(token, open_kfid, cur)
            for item in data.get("msg_list") or []:
                if item.get("external_userid") and item.get("msgtype") == "text":
                    collected.append(item)
            nc = data.get("next_cursor") or ""
            if nc:
                last = nc
            if not data.get("has_more"):
                break
            if not nc or nc == cur:
                break
            cur = nc
        return collected, last

    def _reply_to(self, m):
        try:
            open_kfid = m.get("open_kfid")
            external_userid = m.get("external_userid")
            content = ((m.get("text") or {}).get("content") or "").strip()
            if not (open_kfid and external_userid and content):
                return
            self.log(f"企业微信收到 {external_userid}: {content[:60]}")
            reply = self.build_ai().reply(str(external_userid), content)
            self.client.send_kf_text(open_kfid, external_userid, reply)
            self.log(f"企业微信回复 {external_userid}: {reply[:60]}")
        except Exception as e:
            self.log(f"企业微信回复失败：{e}")

    def status(self):
        cfg = self._cfg()
        configured = bool(cfg.get("corpid") and cfg.get("secret") and cfg.get("token") and cfg.get("aeskey"))
        return {"running": self.running, "configured": configured}
