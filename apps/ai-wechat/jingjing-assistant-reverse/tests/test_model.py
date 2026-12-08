"""Exercise archived model request construction with synthetic HTTP responses."""

from pathlib import Path
import runpy
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


SOURCE = Path(__file__).resolve().parents[1] / "source"
RUNTIME = Path(__file__).resolve().parents[4] / ".runtime/analysis/jingjing-tests"


def response(text="fixture answer", status=200):
    return SimpleNamespace(
        status_code=status,
        text=text,
        json=lambda: {"choices": [{"message": {"content": text}}]},
    )


class ModelTests(unittest.TestCase):
    def setUp(self):
        RUNTIME.mkdir(parents=True, exist_ok=True)
        directory = self.enterContext(tempfile.TemporaryDirectory(dir=RUNTIME))
        self.knowledge = Path(directory)
        self.post = Mock(return_value=response("  fixture answer  "))
        with patch.dict(sys.modules, {"requests": SimpleNamespace(post=self.post)}):
            module = runpy.run_path(str(SOURCE / "ai.py"))
        self.api_url = module["API_URL"]
        self.reply = module["AiReplier"]("fixture-key", "fixture-model", "fixture prompt", directory, 0.4)

    def messages(self):
        return [(m["role"], m["content"]) for m in self.post.call_args.kwargs["json"]["messages"]]

    def test_prompt_refresh_history_order_and_conversation_isolation(self):
        (self.knowledge / "b.md").write_text("B", encoding="utf-8")
        (self.knowledge / "a.TXT").write_text("A", encoding="utf-8")
        (self.knowledge / "c.text").write_text("C", encoding="utf-8")
        (self.knowledge / "ignored.json").write_text("EXCLUDED", encoding="utf-8")
        (self.knowledge / "bad.txt").write_bytes(b"\xff")
        (self.knowledge / "dir.md").mkdir()
        self.assertEqual(self.reply.reply("a", "first"), "fixture answer")
        self.assertEqual(self.messages(), [
            ("system", "fixture prompt\n\n【参考资料】（回答时优先参考，不要编造）\n[a.TXT]\nA\n\n[b.md]\nB\n\n[c.text]\nC"),
            ("user", "first"),
        ])

        (self.knowledge / "b.md").write_text("new B", encoding="utf-8")
        long_history = [("user", "old question"), ("assistant", "old answer")]
        self.reply.reply("a", "second", memory=long_history)
        self.assertIn("[b.md]\nnew B", self.messages()[0][1])
        self.assertEqual(self.messages()[1:], long_history + [
            ("user", "first"), ("assistant", "fixture answer"), ("user", "second"),
        ])
        args, kwargs = self.post.call_args
        self.assertEqual(args, (self.api_url,))
        self.assertEqual(kwargs["headers"], {"Authorization": "Bearer fixture-key", "Content-Type": "application/json"})
        self.assertEqual(kwargs["timeout"], 60)
        self.assertEqual(kwargs["json"] | {"messages": []}, {
            "model": "fixture-model", "messages": [], "stream": False, "temperature": 0.4,
        })

        self.reply.reply("b", "isolated")
        self.assertEqual(self.messages()[1:], [("user", "isolated")])
        self.assertEqual(list(self.reply.history["a"]), [
            ("user", "first"), ("assistant", "fixture answer"),
            ("user", "second"), ("assistant", "fixture answer"),
        ])
        self.assertEqual(self.post.call_count, 3)

    def test_success_retains_at_most_sixteen_role_entries(self):
        for i in range(9):
            self.reply.reply("a", str(i))
        history = list(self.reply.history["a"])
        self.assertEqual(len(history), 16)
        self.assertEqual(history[::2], [("user", str(i)) for i in range(1, 9)])
        self.assertEqual(self.post.call_count, 9)

    def test_http_status_transport_and_invalid_shape_do_not_append(self):
        self.reply.reply("a", "kept")
        kept = list(self.reply.history["a"])
        cases = [
            (response("fixture service unavailable", 503), None, RuntimeError),
            (response(), TimeoutError("fixture timeout"), TimeoutError),
            (SimpleNamespace(status_code=200, json=lambda: {}), None, KeyError),
        ]
        for result, side_effect, error in cases:
            with self.subTest(error=error):
                self.post.return_value = result
                self.post.side_effect = side_effect
                with self.assertRaises(error):
                    self.reply.reply("a", "failed")
                self.assertEqual(list(self.reply.history["a"]), kept)
        self.assertEqual(self.post.call_count, 4)

    def test_whitespace_response_is_empty_and_still_recorded(self):
        self.post.return_value = response(" \n ")
        self.assertEqual(self.reply.reply("a", "question"), "")
        self.assertEqual(list(self.reply.history["a"]), [("user", "question"), ("assistant", "")])
        self.assertEqual(self.post.call_count, 1)
