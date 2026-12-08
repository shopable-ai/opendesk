"""企业微信（微信客服）接口与回调加解密。"""
import base64
import hashlib
import os
import struct
import time

import requests
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives import padding as sym_padding

QYAPI = "https://qyapi.weixin.qq.com"


class WeComClient:
    def __init__(self, corpid: str, secret: str, token: str, aes_key: str):
        self.corpid = corpid
        self.secret = secret
        self.token = token
        self.aes_key = aes_key  # 43 位 EncodingAESKey
        self._access_token = None
        self._token_expires = 0.0

    # ---------- 加解密 ----------
    @property
    def key(self) -> bytes:
        return base64.b64decode(self.aes_key + "=")

    def sign(self, timestamp: str, nonce: str, encrypt: str) -> str:
        items = sorted([self.token, timestamp, nonce, encrypt])
        return hashlib.sha1("".join(items).encode("utf-8")).hexdigest()

    def decrypt(self, encrypt: str):
        iv = self.key[:16]
        cipher = Cipher(algorithms.AES(self.key), modes.CBC(iv))
        decryptor = cipher.decryptor()
        padded = decryptor.update(base64.b64decode(encrypt)) + decryptor.finalize()
        unpadder = sym_padding.PKCS7(128).unpadder()
        data = unpadder.update(padded) + unpadder.finalize()
        # 结构：16 字节随机 + 4 字节大端消息长度 + 消息明文 + receiveid(corpid)
        msg_len = struct.unpack(">I", data[16:20])[0]
        msg = data[20:20 + msg_len].decode("utf-8")
        receiveid = data[20 + msg_len:].decode("utf-8")
        return msg, receiveid

    def encrypt(self, plaintext: str) -> str:
        raw = plaintext.encode("utf-8")
        data = os.urandom(16) + struct.pack(">I", len(raw)) + raw + self.corpid.encode("utf-8")
        padder = sym_padding.PKCS7(128).padder()
        data = padder.update(data) + padder.finalize()
        iv = self.key[:16]
        cipher = Cipher(algorithms.AES(self.key), modes.CBC(iv))
        encryptor = cipher.encryptor()
        return base64.b64encode(encryptor.update(data) + encryptor.finalize()).decode("ascii")

    # ---------- access_token ----------
    def get_access_token(self) -> str:
        if self._access_token and time.time() < self._token_expires - 300:
            return self._access_token
        r = requests.get(
            f"{QYAPI}/cgi-bin/gettoken",
            params={"corpid": self.corpid, "corpsecret": self.secret},
            timeout=15,
        )
        j = r.json()
        if j.get("errcode") != 0:
            raise RuntimeError(f"gettoken 失败: {j}")
        self._access_token = j["access_token"]
        self._token_expires = time.time() + j.get("expires_in", 7200)
        return self._access_token

    # ---------- 发送微信客服消息 ----------
    def send_kf_text(self, open_kfid: str, external_userid: str, content: str):
        tok = self.get_access_token()
        body = {
            "touser": external_userid,
            "open_kfid": open_kfid,
            "msgtype": "text",
            "text": {"content": content},
        }
        r = requests.post(
            f"{QYAPI}/cgi-bin/kf/send_msg",
            params={"access_token": tok},
            json=body,
            timeout=15,
        )
        j = r.json()
        if j.get("errcode") != 0:
            raise RuntimeError(f"kf/send_msg 失败: {j}")
        return j

    # ---------- 拉取微信客服消息（游标分页） ----------
    def sync_msg(self, token: str, open_kfid: str, cursor: str = ""):
        tok = self.get_access_token()
        body = {"token": token, "open_kfid": open_kfid, "limit": 1000}
        if cursor:
            body["cursor"] = cursor
        r = requests.post(
            f"{QYAPI}/cgi-bin/kf/sync_msg",
            params={"access_token": tok},
            json=body,
            timeout=15,
        )
        j = r.json()
        if j.get("errcode") != 0:
            raise RuntimeError(f"kf/sync_msg 失败: {j}")
        return j
