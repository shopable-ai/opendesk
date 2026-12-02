# Screen Recorder · UI R1.1 交互原型

目标：继承历史专业视频录屏控制台，独立于脚本自动化 Recorder。人、AI 与脚本最终共享正式录屏业务接口。本目录只含原型及历史档案，不修改正式入口、Manifest、引擎、宿主和产品版本。

## 使用（仓库根目录）
- 浏览器直接打开 `apps/screen-recorder/prototype/index.html`（单文件、离线、安全模拟）；也可从本目录执行 `python3 -m http.server 8765 --bind 127.0.0.1`，访问 http://127.0.0.1:8765/index.html 。不要将整个私有仓库对外暴露。
- `baseline.html` 为历史 tray HTML + 原 CSS + 原内嵌图标，附安全浏览器模拟 bridge 与说明；展开高级工具后可进入 `baseline-workbench.html`。历史原样文件放在 `history/recording-console/`、`history/recording-console.js`，原控制器与原 server **仅档案，不运行**。原控制器含真实截图 API 及 MCP intent。
- 正式引擎研发和真机验收继续以 ../NEXT.md 为唯一主入口。本原型不是正式 UI；不调用任何 Screen、MCP、getDisplayMedia、摄像头或音频 API，无文件生成，无网络连接。模拟视频列表仅内存，刷新清空；模拟定时录制只配置，不启动实际计划。

## 历史来源与许可
历史 Git commit ca4b3d04ad1d148687499d031f259da56c15b602，目录 examples/custom-ui/recording-console/ 与上级 recording-console.js。原 HTML/CSS/服务器/控制器及 icons/ 直接使用原 Git blob/tree SHA，无转码。历史 tray 895 宽、原生外框 272/450 高；内容约 233/411 高。历史原 workbench 860×610（原生外框）。
ApowerREC.png 与 ApowerREC-more.jpeg 未发现可证明再分发权利的许可，未复制；仅在原提交中保留引用。历史 icons 的 Swift 源显示使用 macOS SF Symbols 导出 PNG；现有档案只供内部历史审计，未将其作为跨平台产品分发素材。正式产品优先 Runtime 语义图标映射（docs/api/ui-icons.md），优化 HTML 使用独立 SVG，发布前仍需确认第三方素材许可并排除 history/ 和 baseline*.html。不要把本目录自动打入产品发行包。

## 证据边界
index.html 经过隔离 Chromium / Playwright 32 项交互检查，浏览器测试的 Git blob 是 f7b4b89a93b2103a13e3aa6e616847e7c629c42f。历史精确原始资产已恢复；本轮环境无法直连 GitHub 下载大文件，因此历史截图为原始 DOM 构图、CSS 关键尺寸和提取 PNG alpha 缩采样的近似复现，非原始 128px PNG 逐像素浏览器验收。历史独立工作台原源码已恢复，未实窗确认。原生实窗 macOS / Windows 未运行。见 UI-AUDIT.md。

## 可重复的浏览器验收
本轮 Playwright 检查脚本已保存为 `verify-preview.py`（Git blob e35354b5109070da75b51ed78b30aad9f7c13c78）。在已安装 Python Playwright 与 Chromium 的开发环境，从仓库根目录执行 `python3 apps/screen-recorder/prototype/verify-preview.py`。若系统 Chromium 不在 PATH，可设置 `CHROMIUM_PATH` 或使用 Playwright 已安装的 Chromium；缺失时先按 Playwright 官方安装说明准备。证据默认写入 `.runtime/tests/screen-recorder-ui/`，可用 `OD_UI_EVIDENCE` 指定目录。无屏幕/麦克风/摄像头采集，无原生应用启动。仅验证当前 HTML 原型。
