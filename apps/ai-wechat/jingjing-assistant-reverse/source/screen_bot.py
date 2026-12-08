"""模拟真人渠道 v2：客户优先 + 5 分钟巡检 + 每客户独立记忆 + 主动翻阅历史 + 语音转文字 + 图片理解。"""
import base64
import io
import json
import os
import re
import threading
import time
from collections import defaultdict, deque

import numpy as np
import pyautogui
import requests
import win32clipboard
import win32gui
from PIL import ImageGrab

try:
    from rapidocr_onnxruntime import RapidOCR
except ImportError:
    RapidOCR = None

# 布局常量（896x648 窗口）
CHAT_LIST = (56, 40, 310, 648)     # 会话列表
CHAT_AREA = (310, 80, 896, 480)    # 聊天区
HEADER_AREA = (315, 40, 520, 75)   # 顶部会话名
INPUT_BOX = (500, 530)
ROW_OFFSET_Y = 37
VOICE_RE = re.compile(r"^\d+\s*['′’\"]+$")


class ScreenBot:
    def __init__(self, settings_file, build_ai, log, memory_dir):
        self.settings_file = settings_file
        self.build_ai = build_ai
        self.log = log
        self.memory_dir = memory_dir
        os.makedirs(memory_dir, exist_ok=True)
        self.running = False
        self.connected = False
        self._engine = None
        self._thread = None
        self._last_reply_at = {}
        self._handled = {}          # 客户名 -> 已处理过的最后一条消息
        self._last_sweep = 0.0
        self._sweep_interval = 300  # 5 分钟

    def _ocr(self):
        if self._engine is None:
            if RapidOCR is None:
                raise RuntimeError("缺少 rapidocr-onnxruntime")
            self._engine = RapidOCR()
        return self._engine

    def _cfg(self):
        try:
            with open(self.settings_file, "r", encoding="utf-8") as f:
                s = json.load(f)
            return s.get("screen", {}) or {}
        except Exception:
            return {}

    # ---------- 窗口 ----------
    def find_window(self):
        wins = []

        def cb(hwnd, _):
            if not win32gui.IsWindowVisible(hwnd):
                return
            t = win32gui.GetWindowText(hwnd)
            if "微信" in t or "Weixin" in t:
                wins.append((hwnd, win32gui.GetWindowRect(hwnd)))

        win32gui.EnumWindows(cb, None)
        if not wins:
            return None, None
        return max(wins, key=lambda x: (x[1][2] - x[1][0]) * (x[1][3] - x[1][1]))

    # ---------- OCR 基础 ----------
    def _ocr_lines(self, img, area):
        crop = img.crop(area)
        result, _ = self._ocr()(np.array(crop))
        out = []
        for box, text, score in (result or []):
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            t = text.strip()
            if not t:
                continue
            out.append({
                "text": t,
                "x0": min(xs) + area[0],
                "x1": max(xs) + area[0],
                "y0": min(ys) + area[1],
                "y1": max(ys) + area[1],
                "cx": (min(xs) + max(xs)) // 2 + area[0],
                "cy": (min(ys) + max(ys)) // 2 + area[1],
            })
        return out

    # ---------- 未读 ----------
    def _clusters(self, pts):
        cells = defaultdict(list)
        for x, y in pts:
            cells[(x // 20, y // 20)].append((x, y))
        seen = set()
        result = []
        for key in list(cells):
            if key in seen:
                continue
            stack = [key]
            comp = []
            while stack:
                k = stack.pop()
                if k in seen:
                    continue
                seen.add(k)
                comp.append(k)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        nb = (k[0] + dx, k[1] + dy)
                        if nb in cells and nb not in seen:
                            stack.append(nb)
            cpts = []
            for k in comp:
                cpts += cells[k]
            xs = [p[0] for p in cpts]
            ys = [p[1] for p in cpts]
            result.append((min(xs), min(ys), max(xs), max(ys), len(cpts)))
        return result

    def find_unread(self, img):
        arr = np.array(img.convert("RGB"))
        red = (arr[:, :, 0] > 200) & (arr[:, :, 1] < 120) & (arr[:, :, 2] < 120)
        red[:, :CHAT_LIST[0]] = False
        red[:, CHAT_LIST[2]:] = False
        ys, xs = np.where(red)
        pts = list(zip(xs.tolist(), ys.tolist()))
        bad = []
        for x0, y0, x1, y1, n in self._clusters(pts):
            w = x1 - x0 + 1
            h = y1 - y0 + 1
            if w <= 22 and h <= 22 and n <= 600:
                bad.append((x0, y0, x1, y1))
        bad.sort(key=lambda b: b[1])
        return bad

    # ---------- 会话列表 / 客户 + 群 识别 ----------
    def _kind_of(self, name):
        """判断会话名属于 'client'（客户）、'group'（群）还是 None。"""
        n = re.sub(r"\s", "", name or "")
        if not n:
            return None
        cfg = self._cfg()
        for p in (cfg.get("group_whitelist") or []):
            p = re.sub(r"\s", "", str(p))
            if p and p in n:
                return "group"
        wl = cfg.get("client_whitelist") or ["客户"]
        for p in wl:
            p = (p or "").strip()
            if p and p in n:
                return "client"
        return None

    def _target_rows(self, img):
        """会话列表里所有需要处理的会话：[(name, cy, kind), ...]"""
        rows = self._ocr_lines(img, CHAT_LIST)
        out = []
        for r in rows:
            parts = r["text"].split()
            if not parts:
                continue
            name = parts[0].strip()
            kind = self._kind_of(name)
            if not kind:
                continue
            if not any(abs(r["cy"] - c[1]) < 28 for c in out):
                out.append((name, r["cy"], kind))
        out.sort(key=lambda c: c[1])
        return out

    def _client_rows(self, img):
        return [(n, cy) for n, cy, _k in self._target_rows(img)]

    def read_chat_name(self, img):
        rows = self._ocr_lines(img, HEADER_AREA)
        for r in rows:
            return r["text"]
        return ""

    def _is_whitelisted(self, name):
        n = re.sub(r"\s", "", name or "")
        wl = self._cfg().get("client_whitelist") or ["客户"]
        for p in wl:
            p = (p or "").strip()
            if p and p in n:
                return True
        return False

    # ---------- 聊天记录（含向上翻阅） ----------
    def read_history(self, img):
        rows = self._ocr_lines(img, CHAT_AREA)
        rows.sort(key=lambda r: r["y0"])
        msgs = []
        for r in rows:
            t = r["text"]
            if re.match(r"^\d{1,2}:\d{2}$", t):
                continue
            role = "user" if r["x0"] < 120 + CHAT_AREA[0] else "assistant"
            msgs.append([role, t])
        return msgs

    def _read_history_scrolled(self, rect, client, rounds=2):
        left, top, right, bottom = rect
        cache = self._load_voice_cache(client)
        img = ImageGrab.grab(bbox=(left, top, right, bottom))
        merged = self._transcribe_visible(img, rect, client, cache)
        merged = self._add_images(img, merged)
        try:
            pyautogui.moveTo(left + 600, top + 300)
            for _ in range(rounds):
                pyautogui.scroll(6)
                time.sleep(0.6)
                img2 = ImageGrab.grab(bbox=(left, top, right, bottom))
                older = self._transcribe_visible(img2, rect, client, cache)
                for m in reversed(older):
                    if m not in merged:
                        merged.insert(0, m)
            pyautogui.scroll(-20)
            time.sleep(0.3)
        except Exception:
            pass
        self._save_voice_cache(client, cache)
        return merged

    # ---------- 语音转文字（带缓存） ----------
    def _is_voice(self, text):
        return bool(VOICE_RE.match((text or "").strip()))

    def _voice_cache_path(self, client):
        safe = re.sub(r'[\\/:*?"<>|]', "_", client or "unknown")
        return os.path.join(self.memory_dir, safe + "_voice.json")

    def _load_voice_cache(self, client):
        try:
            with open(self._voice_cache_path(client), "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    def _save_voice_cache(self, client, cache):
        try:
            with open(self._voice_cache_path(client), "w", encoding="utf-8") as f:
                json.dump(cache, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    def _voice_key(self, msgs, idx):
        prev = msgs[idx - 1][1] if idx > 0 else ""
        prev2 = msgs[idx - 2][1] if idx > 1 else ""
        return f"{prev2}||{prev}||{msgs[idx][1]}"

    def _transcribe_at(self, rect, box):
        """右键并转文字，返回转换后的文字。"""
        left, top, right, bottom = rect
        pyautogui.click(left + box["cx"], top + box["cy"], button="right")
        time.sleep(0.7)
        menu = ImageGrab.grab(bbox=(left, top, right, bottom))
        rx0, ry0 = max(0, box["cx"] - 250), max(0, box["cy"] - 250)
        region = (rx0, ry0, min(896, box["cx"] + 300), min(648, box["cy"] + 300))
        for r in self._ocr_lines(menu, region):
            if "转文字" in r["text"]:
                pyautogui.click(left + r["cx"], top + r["cy"])
                time.sleep(1.0)
                after = ImageGrab.grab(bbox=(left, top, right, bottom))
                sub = (max(0, box["x0"]), box["y1"], min(896, box["x1"] + 320), min(480, box["y1"] + 100))
                parts = [r2["text"] for r2 in self._ocr_lines(after, sub)]
                return "".join(parts)
        pyautogui.press("esc")
        return ""

    def _transcribe_visible(self, img, rect, client, cache):
        """把当前可见的所有语音消息转文字（从下往上）。"""
        msgs = self.read_history(img)
        voices = [(i, role, t) for i, (role, t) in enumerate(msgs) if self._is_voice(t)]
        for i, role, text in reversed(voices):
            key = self._voice_key(msgs, i)
            if key in cache:
                msgs[i] = [role, cache[key]]
                continue
            img_now = ImageGrab.grab(bbox=rect)
            box = None
            for r in self._ocr_lines(img_now, CHAT_AREA):
                if r["text"] == text:
                    box = r
                    break
            if not box:
                continue
            self.log(f"  语音转文字（{text}）…")
            tx = self._transcribe_at(rect, box)
            if tx:
                cache[key] = tx
                msgs[i] = [role, tx]
                self.log(f"  转出：{tx[:40]}")
        return msgs

    # ---------- 图片 / 表情包识别 ----------
    def _find_image_regions(self, img):
        """用纹理方差找出聊天区里的图片/表情包气泡，返回 [(x0,y0,x1,y1)]（相对 CHAT_AREA）。"""
        area = img.crop(CHAT_AREA).convert("RGB")
        arr = np.array(area).astype(int)
        h, w, _ = arr.shape
        bs = 8
        rows = h // bs
        cols = w // bs
        if rows < 2 or cols < 2:
            return []
        blocks = arr[: rows * bs, : cols * bs].reshape(rows, bs, cols, bs, 3)
        std = blocks.std(axis=(1, 3)).mean(axis=2)  # (rows, cols)
        mask = std > 26
        # 去掉左右头像列
        mask[:, :7] = False
        mask[:, cols - 7 :] = False
        seen = np.zeros_like(mask)
        regions = []
        for r in range(rows):
            for c in range(cols):
                if not mask[r, c] or seen[r, c]:
                    continue
                q = deque([(r, c)])
                seen[r, c] = True
                cells = []
                while q:
                    rr, cc = q.popleft()
                    cells.append((rr, cc))
                    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nr, nc = rr + dr, cc + dc
                        if 0 <= nr < rows and 0 <= nc < cols and mask[nr, nc] and not seen[nr, nc]:
                            seen[nr, nc] = True
                            q.append((nr, nc))
                rs = [x[0] for x in cells]
                cs = [x[1] for x in cells]
                y0, y1 = min(rs) * bs, (max(rs) + 1) * bs
                x0, x1 = min(cs) * bs, (max(cs) + 1) * bs
                if (x1 - x0) >= 60 and (y1 - y0) >= 60:
                    regions.append((x0, y0, x1, y1))
        return regions

    def _describe_image(self, img, region):
        x0, y0, x1, y1 = region
        crop = img.crop((CHAT_AREA[0] + x0, CHAT_AREA[1] + y0, CHAT_AREA[0] + x1, CHAT_AREA[1] + y1))
        buf = io.BytesIO()
        crop.save(buf, format="JPEG")
        b64 = base64.b64encode(buf.getvalue()).decode()
        s = json.load(open(self.settings_file, "r", encoding="utf-8"))
        keys = s.get("api_keys") or [""]
        idx = int(s.get("active_key", 0) or 0)
        key = keys[idx] if 0 <= idx < len(keys) else keys[0]
        r = requests.post(
            "https://api.deepseek.com/chat/completions",
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json={"model": "deepseek-flash", "messages": [{"role": "user", "content": [
                {"type": "text", "text": "这张聊天里的图片/表情包是什么内容？用一句话描述；如果是表情包，说明它表达的情绪。"},
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
            ]}]},
            timeout=60,
        )
        data = r.json()
        if "choices" in data:
            return data["choices"][0]["message"]["content"].strip()
        return ""

    def _add_images(self, img, msgs):
        """检测图片并把描述追加到消息列表。"""
        try:
            regions = self._find_image_regions(img)
            for rg in regions:
                desc = self._describe_image(img, rg)
                if desc:
                    msgs.append(["user", "[图片] " + desc[:120]])
                    self.log(f"  图片识别：{desc[:40]}")
        except Exception as e:
            self.log(f"  图片识别失败：{e}")
        return msgs

    # ---------- 发送 ----------
    def send_text(self, rect, text):
        left, top, right, bottom = rect
        pyautogui.click(left + INPUT_BOX[0], top + INPUT_BOX[1])
        time.sleep(0.35)
        win32clipboard.OpenClipboard()
        win32clipboard.EmptyClipboard()
        win32clipboard.SetClipboardText(text, win32clipboard.CF_UNICODETEXT)
        win32clipboard.CloseClipboard()
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.35)
        pyautogui.press("enter")
        time.sleep(1.0)

    # ---------- 记忆 ----------
    def _mem_path(self, name):
        safe = re.sub(r'[\\/:*?"<>|]', "_", name or "unknown")
        return os.path.join(self.memory_dir, safe + ".json")

    def _load_mem(self, name):
        try:
            with open(self._mem_path(name), "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []

    def _save_mem(self, name, mem):
        try:
            with open(self._mem_path(name), "w", encoding="utf-8") as f:
                json.dump(mem[-200:], f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    # ---------- 处理单个客户 ----------
    def _handle_client(self, rect, name, cy=None, kind=None):
        left, top, right, bottom = rect
        kind = kind or self._kind_of(name) or "client"
        tag = "群聊" if kind == "group" else "客户"
        if time.time() - self._last_reply_at.get(name, 0) < 60:
            return False  # 冷却，避免反复读同一会话
        if cy is not None:
            self.log(f"处理{tag}「{name}」")
            pyautogui.click(left + 180, top + cy)
            time.sleep(1.0)
            img = ImageGrab.grab(bbox=(left, top, right, bottom))
            actual = self.read_chat_name(img)
            if self._kind_of(actual) != kind:
                self.log(f"  顶部名字「{actual}」与预期（{tag}）不符，跳过")
                return False
        else:
            actual = name
            self.log(f"处理当前打开的{tag}会话「{actual}」")
        history = self._read_history_scrolled(rect, actual)
        if not history:
            return False
        last_user_idx = -1
        for i in range(len(history) - 1, -1, -1):
            if history[i][0] == "user":
                last_user_idx = i
                break
        if last_user_idx < 0:
            return False
        current = history[last_user_idx][1]
        if self._handled.get(actual) == current:
            return False
        if kind == "group":
            cfg = self._cfg()
            my = (cfg.get("my_group_name") or "").strip()
            if cfg.get("group_only_at_me", True):
                if my:
                    if ("@" + my) not in current:
                        self.log("  群里没有 @我，跳过")
                        return False
                elif "@" not in current:
                    self.log("  群里没有 @ 任何人（建议在设置里填「我的群昵称」），跳过")
                    return False
            if my:
                current = current.replace("@" + my, "")
            current = re.sub(r"^@\S+\s*", "", current).strip() or current
        # 合并记忆
        memory = self._load_mem(actual)
        for role, t in history[:last_user_idx]:
            if not memory or memory[-1] != [role, t]:
                memory.append([role, t])
        self.log(f"  记忆 {len(memory)} 条，当前「{current[:30]}」")
        try:
            reply = self.build_ai().reply(actual, current, memory=memory)
        except Exception as e:
            self.log(f"  生成回复失败：{e}")
            return False
        self.send_text(rect, reply)
        self._handled[actual] = current
        self._last_reply_at[actual] = time.time()
        memory.append(["user", current])
        memory.append(["assistant", reply])
        self._save_mem(actual, memory)
        self.log(f"  已回复「{reply[:30]}」")
        return True

    # ---------- 5 分钟巡检 ----------
    def _sweep_clients(self, rect):
        left, top, right, bottom = rect
        img = ImageGrab.grab(bbox=(left, top, right, bottom))
        targets = self._target_rows(img)
        n_client = len([t for t in targets if t[2] == "client"])
        n_group = len([t for t in targets if t[2] == "group"])
        self.log(f"5 分钟巡检：发现 {n_client} 个客户会话、{n_group} 个群会话")
        for name, cy, kind in targets:
            if not self.running:
                break
            try:
                self._handle_client(rect, name, cy, kind)
            except Exception as e:
                self.log(f"  处理会话出错：{e}")
            time.sleep(0.4)

    def _focus(self, hwnd):
        """强制把微信窗口置前，并校验前台窗口确实是它。"""
        for _ in range(3):
            if win32gui.GetForegroundWindow() == hwnd:
                return True
            try:
                win32gui.ShowWindow(hwnd, 9)  # SW_RESTORE
                win32gui.SetForegroundWindow(hwnd)
                win32gui.BringWindowToTop(hwnd)
            except Exception:
                pass
            time.sleep(0.2)
            if win32gui.GetForegroundWindow() == hwnd:
                return True
            try:
                win32gui.ShowWindow(hwnd, 6)  # SW_MINIMIZE
                time.sleep(0.15)
                win32gui.ShowWindow(hwnd, 9)  # SW_RESTORE
                win32gui.SetForegroundWindow(hwnd)
            except Exception:
                pass
            time.sleep(0.2)
        return win32gui.GetForegroundWindow() == hwnd

    # ---------- 单轮 ----------
    def run_once(self):
        hwnd, rect = self.find_window()
        if not hwnd:
            self.connected = False
            return
        self.connected = True
        left, top, right, bottom = rect
        if not self._focus(hwnd):
            self.log("微信窗口未能置前，跳过本轮")
            return
        time.sleep(0.3)
        img = ImageGrab.grab(bbox=(left, top, right, bottom))
        badges = self.find_unread(img)
        cur_name = self.read_chat_name(img)
        cur_kind = self._kind_of(cur_name)
        if badges and cur_kind:
            if self._handle_client(rect, cur_name, None, cur_kind):
                return
        if badges:
            # 只处理白名单会话（客户 + 群）：OCR 会话列表，找有红点的
            targets = self._target_rows(img)
            target = None
            for name, cy, kind in targets:
                for x0, y0, x1, y1 in badges:
                    if abs((y0 + ROW_OFFSET_Y) - cy) < 32:
                        target = (name, cy, kind)
                        break
                if target:
                    break
            if target:
                self._handle_client(rect, target[0], target[1], target[2])
                return
        now = time.time()
        if now - self._last_sweep >= self._sweep_interval:
            self._last_sweep = now
            self._sweep_clients(rect)

    # ---------- 循环 ----------
    def start(self):
        if self.running:
            return False
        if RapidOCR is None:
            self.log("模拟真人启动失败：缺少 rapidocr-onnxruntime")
            return False
        self.running = True
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        return True

    def stop(self):
        self.running = False

    def _run(self):
        self.log("模拟真人渠道已启动（客户优先 + 5 分钟巡检）")
        while self.running:
            try:
                self.run_once()
            except Exception as e:
                self.log(f"模拟真人出错：{e}")
            time.sleep(1.5)
        self.log("模拟真人渠道已停止")

    def status(self):
        return {"running": self.running, "connected": self.connected}
