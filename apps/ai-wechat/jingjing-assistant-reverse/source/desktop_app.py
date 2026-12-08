"""京京助手桌面版：内置 Flask 服务 + 原生 WebView 窗口（不跳浏览器）。"""
import os
import threading
import time

import webview
from werkzeug.serving import make_server

from app import app


def run_server(port):
    server = make_server("127.0.0.1", port, app, threaded=True)
    server.serve_forever()


def main():
    port = int(os.environ.get("PORT", "8765"))
    threading.Thread(target=run_server, args=(port,), daemon=True).start()
    time.sleep(1.5)
    webview.create_window(
        "京京助手",
        f"http://127.0.0.1:{port}",
        width=1100,
        height=760,
        min_size=(900, 620),
    )
    webview.start()


if __name__ == "__main__":
    main()
