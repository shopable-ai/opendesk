"""Execute the archived screen channel with stdlib-only, offline doubles."""

import base64
import builtins
from collections import deque
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch


SOURCE = Path(__file__).resolve().parents[1] / "source" / "screen_bot.py"
RECT = (100, 200, 996, 848)
CHAT_LIST = (56, 40, 310, 648)
CHAT_AREA = (310, 80, 896, 480)
HEADER_AREA = (315, 40, 520, 75)
REPLY = "合成回复"
JPEG = b"synthetic jpeg payload"


def ocr_row(text, x, y, area):
    x -= area[0]
    y -= area[1]
    return ([(x, y), (x + 20, y), (x + 20, y + 10), (x, y + 10)], text, 0.99)


def red_dots(*tops):
    return {
        (x, y): (255, 5, 5)
        for top in tops
        for x, y in ((80, top), (81, top), (80, top + 1))
    }


class Crop:
    def __init__(self, rows):
        self.rows = rows

    def save(self, buffer, *, format):
        if format != "JPEG":
            raise AssertionError(format)
        buffer.write(JPEG)


class Frame:
    def __init__(self, *, title="", rows=(), chat=(), pixels=None, extra=None):
        self.ocr = {
            HEADER_AREA: [ocr_row(title, 330, 50, HEADER_AREA)] if title else [],
            CHAT_LIST: [ocr_row(t, 140, cy - 5, CHAT_LIST) for t, cy in rows],
            CHAT_AREA: [ocr_row(t, x, y, CHAT_AREA) for t, x, y in chat],
        }
        self.ocr.update(extra or {})
        self.pixels = pixels or {}
        self.crops = []

    def crop(self, area):
        self.crops.append(area)
        return Crop(self.ocr.get(area, []))

    def convert(self, mode):
        if mode != "RGB":
            raise AssertionError(mode)
        return self


class PixelMask(set):
    def __and__(self, other):
        return PixelMask(super().__and__(other))

    def __setitem__(self, index, value):
        all_rows, columns = index
        if all_rows != slice(None) or value is not False:
            raise AssertionError((index, value))
        left = 0 if columns.start is None else columns.start
        right = 896 if columns.stop is None else columns.stop
        self.difference_update({point for point in self if left <= point[0] < right})


class ColorChannel:
    def __init__(self, pixels, channel):
        self.pixels = pixels
        self.channel = channel

    def __gt__(self, threshold):
        return PixelMask(point for point, rgb in self.pixels.items() if rgb[self.channel] > threshold)

    def __lt__(self, threshold):
        return PixelMask(point for point, rgb in self.pixels.items() if rgb[self.channel] < threshold)


class SparseRGB:
    """Implement the two NumPy operations used by find_unread on explicit pixels."""

    def __init__(self, pixels):
        self.pixels = pixels

    def __getitem__(self, index):
        rows, cols, channel = index
        if rows != slice(None) or cols != slice(None):
            raise AssertionError(index)
        return ColorChannel(self.pixels, channel)

    @staticmethod
    def where(mask):
        ordered = sorted(mask, key=lambda point: (point[1], point[0]))
        ys = [y for _, y in ordered]
        xs = [x for x, _ in ordered]
        return SimpleNamespace(tolist=lambda: ys), SimpleNamespace(tolist=lambda: xs)


class ScreenBotTest(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.tmp = Path(workspace.name).resolve()
        settings = self.tmp / "settings.json"
        settings.write_text(json.dumps({
            "screen": {
                "client_whitelist": ["客户"],
                "group_whitelist": ["项目群"],
                "my_group_name": "小助理",
            },
            "api_keys": ["synthetic-unused", "synthetic-selected"],
            "active_key": 1,
        }), encoding="utf-8")

        self.now = 1000.0
        self.sleep = Mock()
        self.input = Mock(spec_set=[
            "click", "hotkey", "press", "moveTo", "scroll",
            "OpenClipboard", "EmptyClipboard", "SetClipboardText", "CloseClipboard",
        ])
        clipboard = SimpleNamespace(CF_UNICODETEXT=13, **{
            name: getattr(self.input, name)
            for name in ("OpenClipboard", "EmptyClipboard", "SetClipboardText", "CloseClipboard")
        })
        self.gui = SimpleNamespace(
            EnumWindows=Mock(side_effect=self.enumerate_windows),
            IsWindowVisible=Mock(side_effect=lambda hwnd: self.windows[hwnd][0]),
            GetWindowText=Mock(side_effect=lambda hwnd: self.windows[hwnd][1]),
            GetWindowRect=Mock(side_effect=lambda hwnd: self.windows[hwnd][2]),
            GetForegroundWindow=Mock(return_value=2),
            ShowWindow=Mock(), SetForegroundWindow=Mock(), BringWindowToTop=Mock(),
        )
        self.windows = {2: (True, "微信", RECT)}
        self.grab = Mock(side_effect=AssertionError("unexpected synthetic screenshot"))
        self.ocr = Mock(side_effect=lambda crop: (crop.rows, None))
        self.post = Mock(side_effect=AssertionError("unexpected synthetic HTTP call"))
        self.log = Mock()
        self.model_inputs = []
        self.reply = Mock(side_effect=self.record_reply)
        self.build_ai = Mock(return_value=SimpleNamespace(reply=self.reply))

        fake_modules = {
            "time": SimpleNamespace(time=lambda: self.now, sleep=self.sleep),
            "threading": SimpleNamespace(Thread=Mock(side_effect=AssertionError("unexpected thread"))),
            "numpy": SimpleNamespace(
                array=lambda obj: SparseRGB(obj.pixels) if isinstance(obj, Frame) else obj,
                where=SparseRGB.where,
            ),
            "pyautogui": self.input,
            "requests": SimpleNamespace(post=self.post),
            "win32clipboard": clipboard,
            "win32gui": self.gui,
            "PIL": SimpleNamespace(ImageGrab=SimpleNamespace(grab=self.grab)),
            "rapidocr_onnxruntime": SimpleNamespace(RapidOCR=Mock(return_value=self.ocr)),
        }

        def offline_import(name, globals=None, locals=None, fromlist=(), level=0):
            if level == 0 and name in fake_modules:
                return fake_modules[name]
            if level == 0 and name in {"base64", "collections", "io", "json", "os", "re"}:
                return builtins.__import__(name, globals, locals, fromlist, level)
            raise AssertionError(f"unexpected import: {name}")

        def fixture_open(path, *args, **kwargs):
            path = Path(path).resolve()
            if self.tmp not in path.parents:
                raise AssertionError(f"unexpected file access: {path}")
            file = open(path, *args, **kwargs)
            self.addCleanup(file.close)
            return file

        self.module = ModuleType("archived_screen_bot")
        self.module.__file__ = str(SOURCE)
        self.module.__builtins__ = dict(vars(builtins), __import__=offline_import, open=fixture_open)
        exec(compile(SOURCE.read_bytes(), str(SOURCE), "exec"), vars(self.module))
        self.bot = self.module.ScreenBot(settings, self.build_ai, self.log, self.tmp / "memory")

    def enumerate_windows(self, callback, data):
        for hwnd in self.windows:
            callback(hwnd, data)

    def record_reply(self, name, text, *, memory):
        self.model_inputs.append(call(name, text, memory=deepcopy(memory)))
        return REPLY

    def use_frames(self, *frames):
        pending = deque(frames)
        unexpected = []
        self.addCleanup(self.assertFalse, pending, "unused synthetic screenshots")
        self.addCleanup(self.assertFalse, unexpected, "unexpected synthetic screenshot requests")

        def grab(*, bbox):
            self.assertEqual(bbox, RECT)
            if not pending:
                unexpected.append(bbox)
                self.fail("unexpected synthetic screenshot")
            return pending.popleft()

        self.grab.side_effect = grab

    def assert_sends(self, count):
        sequence = [
            call.click(600, 730), call.OpenClipboard(), call.EmptyClipboard(),
            call.SetClipboardText(REPLY, 13), call.CloseClipboard(),
            call.hotkey("ctrl", "v"), call.press("enter"),
        ]
        send_calls = [
            event for event in self.input.mock_calls
            if event[0] in {"OpenClipboard", "EmptyClipboard", "SetClipboardText", "CloseClipboard", "hotkey"}
            or event in (call.click(600, 730), call.press("enter"))
        ]
        self.assertEqual(send_calls, sequence * count)

    def assert_no_reply(self):
        self.build_ai.assert_not_called()
        self.reply.assert_not_called()
        self.assert_sends(0)
        self.assertEqual(self.bot._handled, {})
        self.assertEqual(self.bot._last_reply_at, {})

    def test_missing_window_disconnects_without_screen_or_input(self):
        self.windows = {1: (False, "微信", RECT), 2: (True, "合成编辑器", RECT)}
        self.bot.connected = True
        self.bot.run_once()
        self.assertEqual(self.bot.status(), {"running": False, "connected": False})
        self.gui.GetWindowRect.assert_not_called()
        self.gui.GetForegroundWindow.assert_not_called()
        self.grab.assert_not_called()
        self.assertEqual(self.input.mock_calls, [])
        self.assert_no_reply()

    def test_foreground_failure_skips_round_but_reports_window_connected(self):
        self.gui.GetForegroundWindow.return_value = 9
        self.gui.BringWindowToTop.side_effect = RuntimeError("synthetic focus denial")
        self.bot.run_once()
        self.assertTrue(self.bot.connected)
        self.assertEqual(self.gui.ShowWindow.call_args_list, [call(2, 9), call(2, 6), call(2, 9)] * 3)
        self.assertEqual(self.gui.SetForegroundWindow.call_args_list, [call(2)] * 6)
        self.grab.assert_not_called()
        self.assertEqual(self.input.mock_calls, [])
        self.log.assert_called_once_with("微信窗口未能置前，跳过本轮")
        self.assert_no_reply()

    def test_missing_ocr_blocks_start(self):
        with patch.object(self.module, "RapidOCR", None):
            self.assertFalse(self.bot.start())
        self.assertFalse(self.bot.running)
        self.module.threading.Thread.assert_not_called()
        self.grab.assert_not_called()
        self.assert_no_reply()

    def test_current_whitelisted_chat_precedes_badged_row_and_due_sweep(self):
        self.windows[1] = (True, "Weixin", (0, 0, 400, 300))
        self.gui.GetForegroundWindow.side_effect = [1, 2]
        start = Frame(title="客户当前", rows=[("客户未读", 237)], pixels=red_dots(200))
        visible = Frame(chat=[("请问库存", 370, 230), ("10:01", 370, 125), ("您好", 600, 180)])
        self.use_frames(start, visible, Frame(), Frame())

        self.bot.run_once()

        self.gui.ShowWindow.assert_called_once_with(2, 9)
        self.assertEqual(self.model_inputs, [call("客户当前", "请问库存", memory=[["assistant", "您好"]])])
        self.assertEqual(self.input.click.call_args_list, [call(600, 730)])
        self.assertEqual(self.input.scroll.call_args_list, [call(6), call(6), call(-20)])
        self.assertEqual(self.bot._last_sweep, 0)
        self.assert_sends(1)

    def test_selects_first_badged_target_in_ocr_row_order(self):
        pixels = red_dots(28, 200, 300)
        pixels[80, 113] = (200, 0, 0)
        pixels[400, 113] = (255, 0, 0)
        start = Frame(title="客户冷却", rows=[
            ("项目群客户", 337), ("陌生人", 65), ("客户无未读", 150),
            ("客户甲 预览", 237), ("客户甲 另一 OCR 行", 250),
        ], pixels=pixels)
        self.bot._last_reply_at["客户冷却"] = self.now - 1
        self.use_frames(start, Frame(title="客户甲"), Frame(chat=[("在吗", 370, 150)]), Frame(), Frame())

        self.bot.run_once()

        self.assertEqual(self.input.click.call_args_list, [call(280, 437), call(600, 730)])
        self.assertEqual(self.model_inputs, [call("客户甲", "在吗", memory=[])])
        self.assertEqual(self.bot._last_sweep, 0)
        self.assert_sends(1)

    def test_badged_target_with_wrong_header_kind_aborts_without_fallback(self):
        start = Frame(rows=[("客户甲", 237), ("客户乙", 337)], pixels=red_dots(200, 300))
        self.use_frames(start, Frame(title="项目群丙"))

        self.bot.run_once()

        self.assertEqual(self.input.mock_calls, [call.click(280, 437)])
        self.assertEqual(self.grab.call_count, 2)
        self.assertEqual(self.bot._last_sweep, 0)
        self.log.assert_any_call("  顶部名字「项目群丙」与预期（客户）不符，跳过")
        self.assert_no_reply()

    def test_same_kind_different_header_uses_actual_name(self):
        self.use_frames(Frame(title="客户乙"), Frame(chat=[("乙的消息", 370, 150)]), Frame(), Frame())

        self.assertTrue(self.bot._handle_client(RECT, "客户甲", 237, "client"))

        self.assertEqual(self.model_inputs, [call("客户乙", "乙的消息", memory=[])])
        self.assertEqual(self.bot._handled, {"客户乙": "乙的消息"})
        self.assertEqual(self.bot._last_reply_at, {"客户乙": self.now})
        self.assertTrue((self.tmp / "memory" / "客户乙.json").is_file())
        self.assert_sends(1)

    def test_sweep_at_300_seconds_scans_visible_whitelisted_rows(self):
        rows = [("项目群客户", 300), ("客户甲", 150), ("陌生人", 70), ("客户甲 摘要", 163)]
        self.bot.running = True
        self.bot._last_sweep = self.now
        self.now += 299
        self.use_frames(Frame(rows=rows))
        self.bot.run_once()
        self.assertEqual(self.grab.call_count, 1)
        self.assertEqual(self.bot._last_sweep, 1000)
        self.assert_no_reply()

        self.now += 1
        self.use_frames(
            Frame(rows=rows), Frame(rows=rows),
            Frame(title="客户甲"), Frame(chat=[("客户询问", 370, 150)]), Frame(), Frame(),
            Frame(title="项目群客户"), Frame(chat=[("@小助理 群里询问", 370, 150)]), Frame(), Frame(),
        )
        self.bot.run_once()

        self.assertEqual(self.bot._last_sweep, 1300)
        self.assertEqual(self.model_inputs, [
            call("客户甲", "客户询问", memory=[]), call("项目群客户", "群里询问", memory=[]),
        ])
        self.assertEqual(self.input.click.call_args_list, [
            call(280, 350), call(600, 730), call(280, 500), call(600, 730),
        ])
        self.assert_sends(2)

    def test_no_valid_message_or_group_mention_never_calls_model(self):
        for name, chat in (
            ("客户甲", []),
            ("客户甲", [("  ", 370, 100), ("12:34", 370, 140), ("我方文本", 430, 210)]),
            ("项目群甲", [("@其他人 请回复", 370, 150)]),
        ):
            with self.subTest(name=name, chat=chat):
                self.use_frames(Frame(chat=chat), Frame(), Frame())
                self.assertFalse(self.bot._handle_client(RECT, name))
                self.assert_no_reply()

    def test_repeat_text_and_per_chat_cooldown(self):
        first = Frame(chat=[("相同内容", 370, 150)])
        self.use_frames(first, Frame(), Frame())
        self.assertTrue(self.bot._handle_client(RECT, "客户甲"))
        self.assert_sends(1)

        self.now += 59
        grabs = self.grab.call_count
        new = Frame(chat=[("新内容", 370, 150)])
        self.assertFalse(self.bot._handle_client(RECT, "客户甲", 237))
        self.assertEqual(self.grab.call_count, grabs)
        self.assertNotIn(call(280, 437), self.input.click.call_args_list)
        self.use_frames(first, Frame(), Frame())
        self.assertTrue(self.bot._handle_client(RECT, "客户乙"))

        self.now += 1
        repeat = Frame(chat=[("较早文字", 370, 110), ("相同内容", 370, 150), ("稍后我方文字", 610, 190)])
        self.use_frames(repeat, Frame(), Frame())
        self.assertFalse(self.bot._handle_client(RECT, "客户甲"))
        self.assert_sends(2)
        self.use_frames(new, Frame(), Frame())
        self.assertTrue(self.bot._handle_client(RECT, "客户甲"))

        self.assertEqual(self.model_inputs, [
            call("客户甲", "相同内容", memory=[]), call("客户乙", "相同内容", memory=[]),
            call("客户甲", "新内容", memory=[["user", "相同内容"], ["assistant", REPLY]]),
        ])
        self.assert_sends(3)

    def test_group_dedup_compares_raw_text_with_saved_trimmed_text(self):
        visible = Frame(chat=[("@小助理 同一条", 370, 150)])
        for _ in range(2):
            self.use_frames(visible, Frame(), Frame())
            self.assertTrue(self.bot._handle_client(RECT, "项目群甲"))
            self.assertEqual(self.bot._handled["项目群甲"], "同一条")
            self.now += 60
        self.assertEqual([event.args[:2] for event in self.model_inputs], [("项目群甲", "同一条")] * 2)
        self.assert_sends(2)

    def test_model_failure_does_not_mark_reply_and_next_attempt_can_send(self):
        visible = Frame(chat=[("待回复", 370, 150)])
        self.use_frames(visible, Frame(), Frame())
        self.reply.side_effect = RuntimeError("synthetic model error")
        self.assertFalse(self.bot._handle_client(RECT, "客户甲"))
        self.assert_sends(0)
        self.assertEqual(self.bot._handled, {})
        self.assertEqual(self.bot._last_reply_at, {})
        self.assertEqual(self.bot._load_mem("客户甲"), [])
        self.log.assert_any_call("  生成回复失败：synthetic model error")

        self.reply.side_effect = self.record_reply
        self.use_frames(visible, Frame(), Frame())
        self.assertTrue(self.bot._handle_client(RECT, "客户甲"))
        self.assertEqual(self.reply.call_count, 2)
        self.assert_sends(1)

    def test_enter_failure_propagates_with_no_reply_checkpoint(self):
        self.use_frames(Frame(chat=[("待回复", 370, 150)]), Frame(), Frame())
        self.input.press.side_effect = RuntimeError("synthetic input error")
        with self.assertRaisesRegex(RuntimeError, "synthetic input error"):
            self.bot._handle_client(RECT, "客户甲")
        self.reply.assert_called_once()
        self.assert_sends(1)  # Records the attempted call sequence, including the raising Enter.
        self.assertEqual(self.bot._handled, {})
        self.assertEqual(self.bot._last_reply_at, {})
        self.assertEqual(self.bot._load_mem("客户甲"), [])

    def test_transcribed_voice_and_image_description_reach_model(self):
        menu_area = (130, 0, 680, 445)
        transcript_area = (370, 150, 710, 250)
        visible = Frame(chat=[("较新问题", 370, 110), ("7′", 370, 140), ("看到了", 600, 215)])
        menu = Frame(extra={menu_area: [ocr_row("转文字", 460, 170, menu_area)]})
        converted = Frame(extra={transcript_area: [
            ocr_row("补发", 370, 160, transcript_area), ocr_row("一张图", 370, 180, transcript_area),
        ]})
        older = Frame(chat=[("旧问题", 370, 105), ("较新问题", 370, 170)])
        self.use_frames(visible, visible, menu, converted, older, older)
        desc = "合成图片" * 35
        self.post.side_effect = None
        self.post.return_value = SimpleNamespace(json=lambda: {
            "choices": [{"message": {"content": f" {desc} "}}],
        })
        with patch.object(self.bot, "_find_image_regions", return_value=[(64, 64, 144, 144)]) as regions:
            self.assertTrue(self.bot._handle_client(RECT, "客户甲"))
        regions.assert_called_once_with(visible)
        self.assertIn((374, 144, 454, 224), visible.crops)
        self.assertEqual(self.input.click.call_args_list, [
            call(480, 345, button="right"), call(570, 375), call(600, 730),
        ])
        self.post.assert_called_once_with(
            "https://api.deepseek.com/chat/completions",
            headers={"Authorization": "Bearer synthetic-selected", "Content-Type": "application/json"},
            json={"model": "deepseek-flash", "messages": [{"role": "user", "content": [
                {"type": "text", "text": "这张聊天里的图片/表情包是什么内容？用一句话描述；如果是表情包，说明它表达的情绪。"},
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(JPEG).decode()}},
            ]}]}, timeout=60,
        )
        context = [["user", "旧问题"], ["user", "较新问题"], ["user", "补发一张图"], ["assistant", "看到了"]]
        current = "[图片] " + desc[:120]
        self.assertEqual(self.model_inputs, [call("客户甲", current, memory=context)])
        self.assertEqual(self.bot._load_mem("客户甲"), context + [["user", current], ["assistant", REPLY]])
        self.assertEqual(self.bot._handled, {"客户甲": current})
        self.assert_sends(1)

        cache = self.bot._load_voice_cache("客户甲")
        self.assertEqual(cache, {"||较新问题||7′": "补发一张图"})
        self.grab.reset_mock()
        self.assertEqual(self.bot._transcribe_visible(visible, RECT, "客户甲", cache), context[1:])
        self.grab.assert_not_called()

    def test_media_failures_keep_ocr_voice_token_and_continue_to_model(self):
        visible = Frame(chat=[("7′", 370, 140)])
        self.use_frames(visible, visible, Frame(), Frame(), Frame())
        self.post.side_effect = RuntimeError("synthetic image model error")
        with patch.object(self.bot, "_find_image_regions", return_value=[(64, 64, 144, 144)]):
            self.assertTrue(self.bot._handle_client(RECT, "客户甲"))
        self.assertEqual(self.input.press.call_args_list, [call("esc"), call("enter")])
        self.post.assert_called_once()
        self.log.assert_any_call("  图片识别失败：synthetic image model error")
        self.assertEqual(self.bot._load_voice_cache("客户甲"), {})
        self.assertEqual(self.model_inputs, [call("客户甲", "7′", memory=[])])
        self.assert_sends(1)
