"""机器人核心：连接微信、轮询消息库、AI 回复，可在独立线程中启动/停止。

群聊支持：
  reply_to_groups   总开关
  group_only_at_me  只处理 @我 的群消息（默认开）
  group_at_sender   回复时 @ 发言人（默认开）
  group_whitelist   群名/群ID 关键词白名单，空 = 全部群
"""
import json
import os
import re
import threading
import time

from wcferry import Wcf

from ai import AiReplier

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

WXID_RE = re.compile(r"^([A-Za-z0-9_@\-]{5,})[ \t]*:\n(.*)$", re.S)


class WeChatBot:
    def __init__(self, settings_file=None, state_file=None):
        self.settings_file = settings_file or os.path.join(BASE_DIR, "settings.json")
        self.state_file = state_file or os.path.join(BASE_DIR, "state.json")
        self.wcf = None
        self.ai = None
        self.running = False
        self.thread = None
        self.self_wxid = ""
        self.last_id = 0
        self._sig = ""
        self._logs = []
        self._lock = threading.Lock()
        self._self_nick = ""
        self._name_cache = {}

    def _log(self, msg):
        line = f"[{time.strftime('%H:%M:%S')}] {msg}"
        with self._lock:
            self._logs.append(line)
            self._logs = self._logs[-300:]
        print(line)

    # ---------- 配置 ----------
    def load_settings(self):
        with open(self.settings_file, "r", encoding="utf-8") as f:
            return json.load(f)

    def save_settings(self, s):
        with open(self.settings_file, "w", encoding="utf-8") as f:
            json.dump(s, f, ensure_ascii=False, indent=2)

    def _load_state(self):
        try:
            with open(self.state_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except (FileNotFoundError, json.JSONDecodeError):
            return {"last_id": 0}

    def _save_state(self, state):
        try:
            with open(self.state_file, "w", encoding="utf-8") as f:
                json.dump(state, f, ensure_ascii=False)
        except Exception:
            pass

    def _active_key(self, s):
        keys = s.get("api_keys") or []
        idx = int(s.get("active_key", 0) or 0)
        return keys[idx] if 0 <= idx < len(keys) else ""

    def _signature(self, s):
        kb = []
        kdir = os.path.join(BASE_DIR, s.get("knowledge_dir", "knowledge"))
        if os.path.isdir(kdir):
            for fn in sorted(os.listdir(kdir)):
                p = os.path.join(kdir, fn)
                if os.path.isfile(p):
                    try:
                        kb.append((fn, os.path.getmtime(p)))
                    except Exception:
                        pass
        return json.dumps([s.get("api_keys"), s.get("active_key"), s.get("model"),
                           s.get("system_prompt"), kb], ensure_ascii=False)

    def _rebuild_ai(self, s):
        self.ai = AiReplier(
            api_key=self._active_key(s),
            model=s.get("model", "deepseek-chat"),
            system_prompt=s.get("system_prompt", ""),
            knowledge_dir=os.path.join(BASE_DIR, s.get("knowledge_dir", "knowledge")),
            temperature=float(s.get("temperature", 1.1) or 1.1),
        )
        self.ai.refresh()

    # ---------- 启停 ----------
    def start(self):
        if self.running:
            return False
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        return True

    def stop(self):
        self.running = False

    def _wechat_running(self):
        try:
            import subprocess
            r = subprocess.run('tasklist /FI "IMAGENAME eq WeChat.exe"', shell=True,
                               capture_output=True, text=True, timeout=10)
            return "WeChat.exe" in (r.stdout or "")
        except Exception:
            return False

    def _run(self):
        self.running = True
        try:
            while self.running and not self._wechat_running():
                self._log("微信未运行，等待微信启动（请用「2-启动微信-兼容版.bat」打开并登录）…")
                time.sleep(5)
            if not self.running:
                return
            self._log("正在连接微信…")
            self.wcf = Wcf(debug=False, block=True)
            self.self_wxid = self.wcf.get_self_wxid()
            self._log(f"已连接微信，wxid: {self.self_wxid}")

            s = self.load_settings()
            self._rebuild_ai(s)
            self._sig = self._signature(s)
            self._self_nick = ""
            self._name_cache = {}
            self._log(f"我的昵称: {self._self_nick_of()}")

            state = self._load_state()
            if not state.get("last_id"):
                try:
                    rows = self.wcf.query_sql("MSG0.db", "SELECT MAX(localId) AS m FROM MSG")
                    if rows and rows[0].get("m") is not None:
                        state["last_id"] = int(rows[0]["m"])
                    self._save_state(state)
                except Exception as e:
                    self._log(f"初始化读取消息库失败: {e}")
                self._log(f"跳过历史，从 localId > {state['last_id']} 开始")
            self.last_id = int(state.get("last_id") or 0)

            self._log("开始轮询消息库…")
            while self.running:
                try:
                    s2 = self.load_settings()
                    sig = self._signature(s2)
                    if sig != self._sig:
                        self._rebuild_ai(s2)
                        self._sig = sig
                        self._log("配置已更新，AI 已刷新")
                except Exception:
                    s2 = self.load_settings()

                try:
                    rows = self.wcf.query_sql(
                        "MSG0.db",
                        "SELECT localId,IsSender,Type,StrTalker,StrContent FROM MSG "
                        f"WHERE localId > {self.last_id} ORDER BY localId ASC LIMIT 100",
                    )
                    for r in rows:
                        self.last_id = max(self.last_id, int(r.get("localId") or 0))
                        self._handle(s2, r)
                    self._save_state({"last_id": self.last_id})
                except Exception as e:
                    self._log(f"轮询出错: {e}")
                time.sleep(2)
        except Exception as e:
            self._log(f"机器人异常退出: {e}")
        finally:
            self.running = False
            self._log("机器人已停止")

    def _get_history(self, talker, before_local_id, limit=40):
        """检索该好友此前的聊天记录，作为长期记忆。"""
        try:
            t = talker.replace("'", "''")
            rows = self.wcf.query_sql(
                "MSG0.db",
                f"SELECT IsSender, StrContent FROM MSG "
                f"WHERE StrTalker = '{t}' AND Type = 1 AND localId < {int(before_local_id)} "
                f"ORDER BY localId DESC LIMIT {limit}",
            )
            history = []
            for r in reversed(rows):
                is_sender = int(r.get("IsSender") or 0)
                c = (r.get("StrContent") or "").strip()
                if not c:
                    continue
                history.append(("assistant" if is_sender == 1 else "user", c))
            return history
        except Exception as e:
            self._log(f"检索历史失败: {e}")
            return []

    # ---------- 联系人 / 群 ----------
    def _name_of(self, wxid):
        """通过通讯录表查昵称/备注（wcferry 的 get_info_by_wxid 在本版本未实现）。"""
        if not wxid:
            return ""
        if wxid in self._name_cache:
            return self._name_cache[wxid]
        name = ""
        try:
            w = wxid.replace("'", "''")
            rows = self.wcf.query_sql(
                "MicroMsg.db",
                f"SELECT NickName, Remark FROM Contact WHERE UserName = '{w}' LIMIT 1;",
            )
            if rows:
                r = rows[0]
                name = (r.get("Remark") or r.get("NickName") or "").strip()
        except Exception:
            pass
        self._name_cache[wxid] = name
        return name

    def _self_nick_of(self):
        if self._self_nick:
            return self._self_nick
        try:
            ui = self.wcf.get_user_info() or {}
            self._self_nick = (ui.get("name") or ui.get("nick") or "").strip()
        except Exception:
            pass
        if not self._self_nick and self.self_wxid:
            self._self_nick = self._name_of(self.self_wxid)
        return self._self_nick

    @staticmethod
    def _split_group(content):
        """群消息内容形如 'wxid_xxx:\\n实际内容'，拆出说话人和正文。"""
        content = content or ""
        m = WXID_RE.match(content)
        if m:
            return m.group(1), m.group(2).strip()
        return "", content.strip()

    @staticmethod
    def _group_allowed(s, roomid, roomname):
        wl = [str(x).strip() for x in (s.get("group_whitelist") or []) if str(x).strip()]
        if not wl:
            return True
        hay = f"{roomname} {roomid}".lower()
        return any(w.lower() in hay for w in wl)

    @staticmethod
    def _at_me(text, my_nick):
        t = text or ""
        if "@所有人" in t or "@all" in t.lower():
            return True
        if my_nick and ("@" + my_nick) in t:
            return True
        return False

    def _handle(self, s, r):
        try:
            is_sender = int(r.get("IsSender") or 0)
            mtype = int(r.get("Type") or 0)
            talker = (r.get("StrTalker") or "").strip()
            raw = (r.get("StrContent") or "").strip()
            local_id = int(r.get("localId") or 0)
            if is_sender == 1 or mtype != 1 or not talker or not raw:
                return

            # ---- 群聊 ----
            if talker.endswith("@chatroom"):
                if not s.get("reply_to_groups", False):
                    return
                roomname = self._name_of(talker)
                if not self._group_allowed(s, talker, roomname):
                    self._log(f"群「{roomname or talker}」不在白名单，跳过")
                    return
                sender, content = self._split_group(raw)
                if not content:
                    return
                my_nick = self._self_nick_of()
                if s.get("group_only_at_me", True) and not self._at_me(content, my_nick):
                    return
                if my_nick:
                    content = content.replace("@" + my_nick, "")
                content = re.sub(r"^@\S+\s*", "", content).strip()
                if not content:
                    return
                sender_name = self._name_of(sender) or sender or "群成员"
                label = roomname or talker
                self._log(f"群「{label}」{sender_name}: {content[:60]}")
                memory = self._get_history(talker, local_id)
                if memory:
                    self._log(f"已检索 {len(memory)} 条群历史")
                prompt = f"（群聊「{label}」，发言人：{sender_name}）{content}"
                reply = self.ai.reply(talker, prompt, memory=memory)
                if s.get("group_at_sender", True) and sender:
                    self.wcf.send_text(f"@{sender_name} {reply}", talker, sender)
                else:
                    self.wcf.send_text(reply, talker, "")
                self._log(f"群回复「{label}」: {reply[:60]}")
                return

            # ---- 公众号等 ----
            if talker.startswith("gh_"):
                return

            # ---- 私聊 ----
            receiver = talker
            self._log(f"收到 {talker}: {raw[:60]}")
            memory = self._get_history(talker, local_id)
            if memory:
                self._log(f"已检索 {len(memory)} 条历史记忆")
            reply = self.ai.reply(talker, raw, memory=memory)
            self.wcf.send_text(reply, receiver, "")
            self._log(f"回复 {receiver}: {reply[:60]}")
        except Exception as e:
            self._log(f"处理消息出错: {e}")

    # ---------- 状态 ----------
    def status(self):
        return {
            "running": self.running,
            "wxid": self.self_wxid,
            "logs": list(self._logs),
        }
