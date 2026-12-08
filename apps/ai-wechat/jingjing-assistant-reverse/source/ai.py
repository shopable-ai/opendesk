"""DeepSeek AI 回复：带知识库 + 短期记忆 + 可注入的长期聊天记忆。"""
import os
from collections import defaultdict, deque

import requests

API_URL = "https://api.deepseek.com/chat/completions"


def load_knowledge(knowledge_dir: str) -> str:
    if not knowledge_dir or not os.path.isdir(knowledge_dir):
        return ""
    parts = []
    for fn in sorted(os.listdir(knowledge_dir)):
        p = os.path.join(knowledge_dir, fn)
        if not os.path.isfile(p):
            continue
        if not fn.lower().endswith((".txt", ".md", ".text")):
            continue
        try:
            with open(p, "r", encoding="utf-8") as f:
                parts.append(f"[{fn}]\n{f.read()}")
        except Exception:
            continue
    return "\n\n".join(parts)


class AiReplier:
    def __init__(self, api_key: str, model: str = "deepseek-chat", system_prompt: str = "", knowledge_dir: str = "", temperature: float = 1.1):
        self.api_key = api_key
        self.model = model
        self.system_prompt = system_prompt
        self.knowledge_dir = knowledge_dir
        self.temperature = temperature
        self.history = defaultdict(lambda: deque(maxlen=16))
        self.prompt = ""

    def refresh(self):
        kb = load_knowledge(self.knowledge_dir)
        self.prompt = self.system_prompt
        if kb:
            self.prompt += "\n\n【参考资料】（回答时优先参考，不要编造）\n" + kb

    def reply(self, user_id: str, text: str, memory=None) -> str:
        """memory: 从聊天记录检索出的历史消息 [(role, content), ...]，按时间正序。"""
        self.refresh()
        messages = [{"role": "system", "content": self.prompt}]
        if memory:
            messages += [{"role": r, "content": c} for r, c in memory]
        messages += [{"role": r, "content": c} for r, c in self.history[user_id]]
        messages.append({"role": "user", "content": text})
        r = requests.post(
            API_URL,
            headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
            json={"model": self.model, "messages": messages, "stream": False, "temperature": self.temperature},
            timeout=60,
        )
        if r.status_code != 200:
            raise RuntimeError(f"DeepSeek {r.status_code}: {r.text[:300]}")
        reply = r.json()["choices"][0]["message"]["content"].strip()
        self.history[user_id].append(("user", text))
        self.history[user_id].append(("assistant", reply))
        return reply
