"""Exercise the archived normal-mode loop with an in-memory SQLite fixture."""

import json
from pathlib import Path
import runpy
import sqlite3
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch


SOURCE = Path(__file__).resolve().parents[1] / "source"
RUNTIME = Path(__file__).resolve().parents[4] / ".runtime/analysis/jingjing-tests"
ROOM = "room_test@chatroom"
PRIVATE = "wxid_fixture_peer"
SENDER = "wxid_fixture_member"


class NormalWechatTests(unittest.TestCase):
    def setUp(self):
        RUNTIME.mkdir(parents=True, exist_ok=True)
        directory = self.enterContext(tempfile.TemporaryDirectory(dir=RUNTIME))
        self.state = Path(directory) / "state.json"
        self.settings = Path(directory) / "settings.json"
        self.settings.write_text(json.dumps({"knowledge_dir": directory}), encoding="utf-8")
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("CREATE TABLE MSG(localId INTEGER, IsSender INTEGER, Type INTEGER, StrTalker TEXT, StrContent TEXT)")
        self.db.execute("CREATE TABLE Contact(UserName TEXT, NickName TEXT, Remark TEXT)")
        self.db.executemany("INSERT INTO Contact VALUES(?, ?, ?)", [
            (ROOM, "Room", "Allow Room"), ("skip@chatroom", "Skip", ""), (SENDER, "Member", ""),
        ])
        self.wcf = Mock(spec_set=["get_self_wxid", "get_user_info", "query_sql", "send_text"])
        self.wcf.get_self_wxid.return_value = "wxid_fixture_self"
        self.wcf.get_user_info.return_value = {"name": "Bot"}
        self.wcf.query_sql.side_effect = self.query
        self.wcf.send_text.return_value = 0
        self.ai = Mock(spec_set=["refresh", "reply"])
        self.ai.reply.return_value = "answer"
        self.wcf_class = Mock(return_value=self.wcf)
        with patch.dict(sys.modules, {
            "wcferry": SimpleNamespace(Wcf=self.wcf_class),
            "ai": SimpleNamespace(AiReplier=Mock(return_value=self.ai)),
        }):
            self.bot_class = runpy.run_path(str(SOURCE / "bot_core.py"))["WeChatBot"]

    def query(self, db, sql):
        expected_db = "MSG0.db" if "FROM MSG" in sql else "MicroMsg.db"
        self.assertEqual(db, expected_db)
        return [dict(row) for row in self.db.execute(sql)]

    def rows(self, *rows):
        self.db.executemany("INSERT INTO MSG VALUES(?, ?, ?, ?, ?)", rows)

    def run_bot(self, polls=1):
        bot = self.bot_class(str(self.settings), str(self.state))
        bot._wechat_running = Mock(return_value=True)
        bot._log = Mock()
        sleeps = []

        def sleep(interval):
            sleeps.append(interval)
            if len(sleeps) == polls:
                bot.stop()

        with patch.dict(bot._run.__globals__, {"time": SimpleNamespace(sleep=sleep)}):
            bot._run()
        self.assertEqual(sleeps, [2] * polls)
        self.assertFalse(bot.running)
        return bot

    def cursor(self):
        return json.loads(self.state.read_text(encoding="utf-8"))["last_id"]

    def test_first_run_skips_history_and_restart_reads_only_new_text(self):
        self.rows((1, 0, 1, PRIVATE, "earlier"), (2, 1, 1, PRIVATE, "operator answer"))
        first = self.run_bot()
        self.assertEqual((first.last_id, self.cursor(), self.wcf.query_sql.call_count), (2, 2, 2))
        self.wcf_class.assert_called_once_with(debug=False, block=True)
        self.assertIn("MAX(localId)", self.wcf.query_sql.call_args_list[0].args[1])
        self.ai.reply.assert_not_called()
        self.wcf.send_text.assert_not_called()

        self.wcf.reset_mock()
        self.rows((3, 0, 1, PRIVATE, "  fresh  "), (4, 1, 1, PRIVATE, "own"),
                  (5, 0, 3, PRIVATE, "non-text"), (6, 0, 1, "gh_fixture", "public"),
                  (7, 0, 1, PRIVATE, "  "), (8, 0, 1, "", "no target"))
        second = self.run_bot()
        self.assertEqual((second.last_id, self.cursor(), self.wcf.query_sql.call_count), (8, 8, 2))
        self.assertIn("localId > 2", self.wcf.query_sql.call_args_list[0].args[1])
        self.assertIn("localId < 3", self.wcf.query_sql.call_args_list[1].args[1])
        self.ai.reply.assert_called_once_with(PRIVATE, "fresh", memory=[
            ("user", "earlier"), ("assistant", "operator answer"),
        ])
        self.wcf.send_text.assert_called_once_with("answer", PRIVATE, "")

    def test_group_whitelist_and_mentions(self):
        self.state.write_text('{"last_id": 1}', encoding="utf-8")
        self.settings.write_text(json.dumps({"group_whitelist": ["ALLOW"], "reply_to_groups": True}), encoding="utf-8")
        self.rows((2, 0, 1, "skip@chatroom", f"{SENDER}:\n@Bot ignore"),
                  (3, 0, 1, ROOM, f"{SENDER}:\nwithout mention"),
                  (4, 0, 1, ROOM, f"{SENDER}:\n@Bot first"),
                  (5, 0, 1, ROOM, f"{SENDER}:\n@ALL second"),
                  (6, 0, 1, ROOM, "@所有人 third"))
        self.run_bot()
        self.assertEqual(self.cursor(), 6)
        self.assertEqual(self.wcf.query_sql.call_count, 7)  # poll, 3 contacts, 3 histories
        self.assertEqual([c.args[1] for c in self.ai.reply.call_args_list], [
            "（群聊「Allow Room」，发言人：Member）first",
            "（群聊「Allow Room」，发言人：Member）second",
            "（群聊「Allow Room」，发言人：群成员）third",
        ])
        self.assertTrue(all(c.args[0] == ROOM for c in self.ai.reply.call_args_list))
        self.assertEqual(self.wcf.send_text.call_args_list, [
            call("@Member answer", ROOM, SENDER), call("@Member answer", ROOM, SENDER),
            call("answer", ROOM, ""),
        ])

    def test_group_switch_off_does_not_query_contacts_or_send(self):
        self.state.write_text('{"last_id": 1}', encoding="utf-8")
        self.rows((2, 0, 1, ROOM, f"{SENDER}:\n@Bot question"))
        self.run_bot()
        self.assertEqual((self.cursor(), self.wcf.query_sql.call_count), (2, 1))
        self.ai.reply.assert_not_called()
        self.wcf.send_text.assert_not_called()

    def exercise_single_message(self):
        self.state.write_text('{"last_id": 1}', encoding="utf-8")
        self.rows((2, 0, 1, PRIVATE, "question"))
        bot = self.run_bot(polls=2)
        self.assertEqual((bot.last_id, self.cursor(), self.wcf.query_sql.call_count), (2, 2, 3))
        self.assertIn("localId > 2", self.wcf.query_sql.call_args_list[-1].args[1])
        self.ai.reply.assert_called_once_with(PRIVATE, "question", memory=[])
        return [c.args[0] for c in bot._log.call_args_list]

    def test_model_error_consumes_message_without_send_or_retry(self):
        self.ai.reply.side_effect = RuntimeError("fixture model failure")
        logs = self.exercise_single_message()
        self.wcf.send_text.assert_not_called()
        self.assertIn("处理消息出错: fixture model failure", logs)

    def test_send_exception_consumes_message_without_retry(self):
        self.wcf.send_text.side_effect = RuntimeError("fixture send failure")
        logs = self.exercise_single_message()
        self.wcf.send_text.assert_called_once_with("answer", PRIVATE, "")
        self.assertIn("处理消息出错: fixture send failure", logs)

    def test_nonzero_send_status_is_ignored_and_logged_as_reply(self):
        self.wcf.send_text.return_value = -1
        logs = self.exercise_single_message()
        self.wcf.send_text.assert_called_once_with("answer", PRIVATE, "")
        self.assertIn(f"回复 {PRIVATE}: answer", logs)

    def test_empty_model_result_is_forwarded(self):
        self.ai.reply.return_value = ""
        self.exercise_single_message()
        self.wcf.send_text.assert_called_once_with("", PRIVATE, "")
