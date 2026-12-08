"""Run from this deliverable's root: python3 -B tests/test_other_channels.py -v."""

import ast
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "source"
RUNTIME = ROOT.parents[2] / ".runtime"
QQ_URL = "http://onebot.invalid/send_private_msg"
API_URL = "https://qyapi.weixin.qq.com/cgi-bin"
KF = "offline-kf"
TOKEN = "offline-callback-token"
CIPHERTEXT = "offline-ciphertext"
TIMESTAMP = "100"
NONCE = "offline-nonce"


def archived_class(filename, class_name, **namespace):
    """Execute only the archived class definition, with explicit globals."""
    path = SOURCE / filename
    parsed = ast.parse(path.read_bytes(), filename=str(path))
    (definition,) = (
        node for node in parsed.body
        if isinstance(node, ast.ClassDef) and node.name == class_name
    )
    if filename == "wecom.py":
        (api_constant,) = (
            node.value for node in parsed.body
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "QYAPI"
                    for target in node.targets)
        )
        namespace["QYAPI"] = ast.literal_eval(api_constant)
    exec(compile(ast.Module(body=[definition], type_ignores=[]), str(path), "exec"), namespace)
    return namespace[class_name]


def response(**payload):
    return SimpleNamespace(json=lambda: payload)


def inline_thread(*, target, args, daemon):
    if not daemon:
        raise AssertionError("callback worker must be a daemon")
    return SimpleNamespace(start=lambda: target(*args))


def onebot_text(text):
    return {"type": "text", "data": {"text": text}}


def onebot_event(**fields):
    event = {
        "post_type": "message", "message_type": "private", "user_id": 10001,
        "message_id": 111, "message": [onebot_text("你好")],
    }
    return json.dumps({**event, **fields})


def kf_message(content="客服咨询", **fields):
    message = {
        "msgid": "msg-offline", "external_userid": "visitor", "open_kfid": KF,
        "msgtype": "text", "text": {"content": content},
    }
    return {**message, **fields}


def kf_page(next_cursor, *messages, has_more=False):
    return response(errcode=0, msg_list=messages, next_cursor=next_cursor, has_more=has_more)


def kf_event(**fields):
    root = ET.Element("xml")
    event = {"MsgType": "event", "Event": "kf_msg_or_event", "Token": TOKEN, "OpenKfId": KF}
    for name, value in {**event, **fields}.items():
        ET.SubElement(root, name).text = value
    return ET.tostring(root, encoding="unicode")


class OfflineFixture(unittest.TestCase):
    def setUp(self):
        RUNTIME.mkdir(exist_ok=True)
        temp = TemporaryDirectory(prefix="jingjing-j05-", dir=RUNTIME)
        self.addCleanup(temp.cleanup)
        self.settings = Path(temp.name) / "settings.json"
        self.cursor_file = Path(temp.name) / "wecom_cursors.json"
        self.log = Mock()
        self.model = Mock(return_value="合成回复")
        self.build_ai = Mock(return_value=SimpleNamespace(reply=self.model))

    def write_settings(self, **channels):
        self.settings.write_text(json.dumps(channels), encoding="utf-8")

    def assert_logged(self, snippet):
        self.assertTrue(any(snippet in entry.args[0] for entry in self.log.call_args_list),
                        self.log.call_args_list)


class QQTests(OfflineFixture):
    def setUp(self):
        super().setUp()
        self.write_settings(qq={"http_url": "http://onebot.invalid"})
        self.post = Mock(return_value=response(status="ok", retcode=0))
        bot_class = archived_class("qq_bot.py", "QQBot", json=json,
                                   requests=SimpleNamespace(post=self.post))
        self.bot = bot_class(self.settings, self.build_ai, self.log)

    def receive(self, payload=None):
        self.bot._on_msg(None, onebot_event() if payload is None else payload)

    def send_call(self, user_id=10001):
        return call(QQ_URL, json={"user_id": user_id, "message": "合成回复"}, timeout=15)

    def test_private_joins_text_and_replies_to_original_user_id(self):
        self.receive(onebot_event(message=[
            onebot_text("  第一段"), {"type": "image", "data": {"file": "fixture"}},
            onebot_text("第二段  "),
        ]))
        self.model.assert_called_once_with("10001", "第一段第二段")
        self.assertEqual(self.post.call_args_list, [self.send_call()])

    def test_group_notice_empty_text_and_bad_json_do_not_send(self):
        cases = {
            "group": onebot_event(message_type="group", group_id=20001),
            "notice": onebot_event(post_type="notice"),
            "non-text": onebot_event(message=[{"type": "image", "data": {}}]),
            "blank text": onebot_event(message=[onebot_text(" 	")]),
            "bad JSON": "{",
        }
        for name, payload in cases.items():
            with self.subTest(name=name):
                self.receive(payload)
                self.build_ai.assert_not_called()
                self.post.assert_not_called()

    def test_valid_json_with_wrong_event_shape_raises_before_send(self):
        for payload in ("[]", onebot_event(message=[None])):
            with self.subTest(payload=payload):
                with self.assertRaises(AttributeError):
                    self.receive(payload)
                self.build_ai.assert_not_called()
                self.post.assert_not_called()

    def test_duplicate_message_id_sends_twice(self):
        event = onebot_event()
        self.receive(event)
        self.receive(event)
        self.assertEqual(self.model.call_args_list, [call("10001", "你好")] * 2)
        self.assertEqual(self.post.call_args_list, [self.send_call()] * 2)

    def test_model_error_logs_failure_without_sending(self):
        self.model.side_effect = RuntimeError("offline model error")
        self.receive()
        self.model.assert_called_once_with("10001", "你好")
        self.post.assert_not_called()
        self.assert_logged("QQ 回复失败：offline model error")

    def test_transport_exception_attempts_once_and_logs_failure(self):
        self.post.side_effect = TimeoutError("offline send timeout")
        self.receive()
        self.assertEqual(self.post.call_args_list, [self.send_call()])
        self.assert_logged("QQ 回复失败：offline send timeout")

    def test_http_and_onebot_rejection_still_log_reply(self):
        self.post.return_value = Mock(status_code=500, raise_for_status=Mock(), json=Mock(
            return_value={"status": "failed", "retcode": 100},
        ))
        self.receive()
        self.assertEqual(self.post.call_args_list, [self.send_call()])
        self.post.return_value.raise_for_status.assert_not_called()
        self.post.return_value.json.assert_not_called()
        self.assert_logged("QQ 回复 10001: 合成回复")


class WeComTests(OfflineFixture):
    def setUp(self):
        super().setUp()
        self.write_settings(wecom={
            "corpid": "offline-corp", "secret": "offline-secret",
            "token": "offline-signing-token", "aeskey": "unused-by-fixture",
        })
        self.sync = Mock()
        self.send = Mock(return_value=response(errcode=0, msgid="offline-sent"))
        self.http = SimpleNamespace(
            get=Mock(return_value=response(errcode=0, access_token="offline-access")),
            post=Mock(side_effect=self.route_post),
        )
        client_class = archived_class("wecom.py", "WeComClient", hashlib=hashlib,
                                      time=time, requests=self.http)
        self.worker = Mock(side_effect=inline_thread)
        self.bot_class = archived_class("wecom_bot.py", "WeComBot", json=json, ET=ET,
                                        threading=SimpleNamespace(Thread=self.worker),
                                        WeComClient=client_class)
        self.decrypt = Mock(return_value=(kf_event(), "offline-corp"))
        self.start_bot()

    def start_bot(self):
        self.bot = self.bot_class(self.settings, self.build_ai, self.log, self.cursor_file)
        self.assertTrue(self.bot.start())
        self.bot.client.decrypt = self.decrypt

    def seed_cursor(self, cursor):
        self.cursor_file.write_text(json.dumps({KF: cursor}), encoding="utf-8")
        self.start_bot()

    def assert_cursor(self, cursor):
        self.assertEqual(self.bot.cursors, {KF: cursor})
        self.assertEqual(json.loads(self.cursor_file.read_text(encoding="utf-8")), {KF: cursor})

    def route_post(self, url, **kwargs):
        if url == f"{API_URL}/kf/sync_msg":
            return self.sync(**kwargs)
        if url == f"{API_URL}/kf/send_msg":
            return self.send(**kwargs)
        raise AssertionError(f"Unrecognized offline URL: {url}")

    def callback(self, body=None, signature=None):
        if body is None:
            body = f"<xml><Encrypt>{CIPHERTEXT}</Encrypt></xml>"
        if signature is None:
            signature = self.bot.client.sign(TIMESTAMP, NONCE, CIPHERTEXT)
        return self.bot.handle_callback(body, signature, TIMESTAMP, NONCE)

    def assert_syncs(self, *cursors):
        expected = []
        for cursor in cursors:
            body = {"token": TOKEN, "open_kfid": KF, "limit": 1000}
            if cursor:
                body["cursor"] = cursor
            expected.append(call(params={"access_token": "offline-access"}, json=body, timeout=15))
        self.assertEqual(self.sync.call_args_list, expected)

    def assert_sends(self, *recipients):
        expected = [
            call(params={"access_token": "offline-access"}, timeout=15, json={
                "touser": user, "open_kfid": kf, "msgtype": "text",
                "text": {"content": "合成回复"},
            })
            for kf, user in recipients
        ]
        self.assertEqual(self.send.call_args_list, expected)

    def test_verify_url_returns_plain_echo_and_rejects_bad_signature(self):
        self.decrypt.return_value = ("offline-echo", "offline-corp")
        signature = self.bot.client.sign(TIMESTAMP, NONCE, CIPHERTEXT)
        self.assertEqual(self.bot.verify_url(CIPHERTEXT, signature, TIMESTAMP, NONCE), "offline-echo")
        self.assert_sends()
        with self.assertRaisesRegex(ValueError, "signature mismatch"):
            self.bot.verify_url(CIPHERTEXT, "bad", TIMESTAMP, NONCE)
        self.decrypt.assert_called_once_with(CIPHERTEXT)
        self.http.get.assert_not_called()
        self.assert_syncs()
        self.assert_sends()

    def test_invalid_callbacks_ack_without_worker_or_send(self):
        self.bot.stop()
        self.assertEqual(self.callback(), "success")
        self.decrypt.assert_not_called()
        self.worker.assert_not_called()
        self.http.post.assert_not_called()
        self.assert_sends()
        self.start_bot()

        cases = [
            ("bad envelope XML", {"body": "<xml>"}, kf_event(), False),
            ("missing Encrypt", {"body": "<xml/>"}, kf_event(), False),
            ("bad signature", {"signature": "bad"}, kf_event(), False),
            ("decrypt error", {}, ValueError("offline decryption error"), True),
            ("bad decrypted XML", {}, "<xml>", True),
            ("wrong MsgType", {}, kf_event(MsgType="text"), True),
            ("wrong Event", {}, kf_event(Event="other"), True),
            ("missing Token", {}, kf_event(Token=" "), True),
            ("missing OpenKfId", {}, kf_event(OpenKfId=" "), True),
        ]
        for name, callback_args, plain, decrypted in cases:
            with self.subTest(name=name):
                self.decrypt.reset_mock()
                self.decrypt.side_effect = plain if isinstance(plain, Exception) else None
                self.decrypt.return_value = (plain, "offline-corp")
                self.assertEqual(self.callback(**callback_args), "success")
                self.assertEqual(self.decrypt.call_count, int(decrypted))
                self.worker.assert_not_called()
                self.model.assert_not_called()
                self.http.get.assert_not_called()
                self.assert_syncs()
                self.assert_sends()
                self.assertFalse(self.cursor_file.exists())

    def test_bootstrap_skips_history_and_restart_resumes_with_filtered_replies(self):
        self.sync.side_effect = [
            kf_page("old-page-1", kf_message("历史一"), has_more=True),
            kf_page("old-page-2", kf_message("历史二")),
        ]
        self.assertEqual(self.callback(), "success")
        self.worker.assert_called_once()
        self.assert_syncs("", "old-page-1")
        self.assert_cursor("old-page-2")
        self.build_ai.assert_not_called()
        self.assert_sends()

        self.start_bot()
        self.assert_cursor("old-page-2")
        self.sync.reset_mock()
        self.sync.side_effect = [
            kf_page("new-page-1", kf_message("  新消息一  "),
                    kf_message(external_userid=""), kf_message(msgtype="image"), has_more=True),
            kf_page("new-page-2", kf_message(" 	"), kf_message(open_kfid=""),
                    kf_message("新消息二", external_userid="visitor-2", open_kfid="message-kf")),
        ]
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("old-page-2", "new-page-1")
        self.assertEqual(self.model.call_args_list, [call("visitor", "新消息一"),
                                                     call("visitor-2", "新消息二")])
        self.assert_sends((KF, "visitor"), ("message-kf", "visitor-2"))
        self.assert_cursor("new-page-2")

    def test_paging_stops_on_repeated_or_missing_cursor(self):
        self.seed_cursor("before")
        for next_cursor in ("before", ""):
            with self.subTest(next_cursor=next_cursor):
                self.sync.reset_mock()
                self.sync.side_effect = [kf_page(next_cursor, has_more=True)]
                self.assertEqual(self.callback(), "success")
                self.assert_syncs("before")
                self.assert_cursor("before")
                self.build_ai.assert_not_called()
                self.assert_sends()

    def test_token_error_prevents_sync_and_send(self):
        self.seed_cursor("before")
        self.http.get.return_value = response(errcode=40013, errmsg="offline rejection")
        self.assertEqual(self.callback(), "success")
        self.http.get.assert_called_once_with(f"{API_URL}/gettoken", timeout=15, params={
            "corpid": "offline-corp", "corpsecret": "offline-secret",
        })
        self.assert_syncs()
        self.model.assert_not_called()
        self.assert_sends()
        self.assert_cursor("before")
        self.assert_logged("企业微信拉取消息失败：gettoken 失败")

    def test_sync_error_on_second_page_preserves_cursor_and_restarts_from_it(self):
        self.seed_cursor("before")
        self.sync.side_effect = [
            kf_page("intermediate", kf_message(), has_more=True),
            response(errcode=40014, errmsg="offline rejection"),
        ]
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("before", "intermediate")
        self.assert_cursor("before")
        self.model.assert_not_called()
        self.assert_sends()
        self.assert_logged("企业微信拉取消息失败：kf/sync_msg 失败")

        self.sync.reset_mock()
        self.sync.side_effect = [kf_page("after", kf_message())]
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("before")
        self.model.assert_called_once_with("visitor", "客服咨询")
        self.assert_sends((KF, "visitor"))
        self.assert_cursor("after")

    def test_model_error_still_advances_cursor(self):
        self.seed_cursor("before")
        self.sync.side_effect = [kf_page("after", kf_message())]
        self.model.side_effect = RuntimeError("offline model error")
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("before")
        self.model.assert_called_once_with("visitor", "客服咨询")
        self.assert_sends()
        self.assert_cursor("after")
        self.assert_logged("企业微信回复失败：offline model error")

    def test_send_error_attempts_once_and_advances_cursor_without_replay(self):
        self.seed_cursor("before")
        self.sync.side_effect = [kf_page("after", kf_message()), kf_page("after")]
        self.send.return_value = response(errcode=45009, errmsg="offline rejection")
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("before")
        self.assert_sends((KF, "visitor"))
        self.assert_cursor("after")
        self.assert_logged("企业微信回复失败：kf/send_msg 失败")

        self.send.reset_mock()
        self.assertEqual(self.callback(), "success")
        self.assert_syncs("before", "after")
        self.model.assert_called_once_with("visitor", "客服咨询")
        self.assert_sends()
        self.assert_cursor("after")


if __name__ == "__main__":
    unittest.main()
