# 唯一接续入口 · Screen Recorder R1.2-A — 原生录屏真机验证与既有工具栏直接复用

更新：2026-12-02。用户纠偏：上一轮 native-app.mjs 采用 HTML/CSS 重画工具栏，不是直接复用已有原生按钮，必须优先修正。此更新只改执行合同，不声称已替换运行代码。本轮原生源码已接入正式目录，纯 JS 会话测试 20/20（独立 JS 执行环境；旧版 5/5）；小应用目录已生成并校验内存 ZIP STORE 体积；真实桌面、目标 Runtime、Windows、运行资源占用尚未验收。详细证据 [R1.2-VERIFICATION.md](R1.2-VERIFICATION.md)。原始 R1.2 执行合同保留 [R1.2-PLAN.md](R1.2-PLAN.md)。

## 原始目标（不得漂移）
在 apps/screen-recorder/ 中使用 OpenDesk 现有小应用 UI、原生 Screen API，做轻量独立录屏软件。人/AI/脚本共用业务语义，优先 macOS/Windows，不默认引入 Electron/Chromium，不修改自动化操作 Recorder。先让用户真实录制、停止、播放；未验收前不开发深层功能。

## 已完成（避免重复）
默认 manifest entry native-app.mjs、版本 0.2.0-dev；native-core.mjs/native-runtime.mjs 与 native-record.mjs，App Mode 横向工具条、区域/全屏、权限、计时、手动停止、输出路径、打开成片/目录；同核 controller、租约、只读 App Automation 代码与 tests/screen-recorder/native-core.test.mjs。以上均是代码状态，不是目标 Runtime 已运行。旧 OpenScreen 适配器保留且不作为默认入口。固定 v2.4.0 helper 构建定义/Windows stdin 协议已经源码核查，不重新做相同市场研究。

## 固定核心技术与原生 UI 复用决策（本轮纠偏，必须先执行）

- **核心录屏引擎：macOS 自带 `/usr/sbin/screencapture`，不是 OpenScreen、不是 FFmpeg，也不是独立 ScreenCaptureKit Helper。** 调用链：native-core.mjs → native-runtime.mjs → Screen.startRecording() → automation/screen_capture_darwin.go → screencapture -x -v -D…（region 时传 -R…）。正常停止通过 recording.stop() 由 Go 写入 stdin q\n 并等待进程结束、校验 MOV 回执。Screen.selectRegion() 使用已有 AppKit overlay helper；复用其移动/八方向调整/确认取消，不另造选区。H.264/MOV/30fps 是当前合同，实际帧率、编码、完整性需媒体探测。禁止修改已可用原生后端或引入新录屏引擎来规避 UI 问题。
- **UI 复用对象是原生 FloatingWindow 控件，不是仿照截图重新画 HTML/CSS。** 先运行 examples/desktop/screen-record-region.js、examples/custom-ui/recording-console-simple.js、examples/custom-ui/floating-toolbar-controls.js；核对 apps/opendesk/recorder/controller.js、controller-core.js 及 docs/assets/readme/recording-console-toolbar.png。如果另有历史视频录屏 UI，实际找出并比较后优先复用。禁止复制自动化 Recorder 的 action/replay/generation 业务逻辑。
- 已查源码证据（固定基线 87e3b18c22b17a264199e2696680e83a34643d0a）：automation/floating_window.go:813–883 的 show() 生成原生 floating WindowSpec、调用 appWindowSpec、session.Create/Show、通知 mainWindowReady；automation/custom_ui.go:669–678 按 manifest.Window.MainID 设置 AppOwned/AppCloseBehavior。因此 FloatingWindow 作为 App Mode 主窗口具有现有源码支持路径；上一轮担忧不能绑定并不足以证明 HTML/CSS 必须重写。仍须在当前兼容 Runtime 验证 window.mainId=screenRecorder、实际主窗口 close/quit、第二次启动唤回和正常录制结束，不能把源码证据当真机通过。
- 先用最小无录屏 native toolbar 验证主窗口 id 与生命周期，再将 native-app.mjs 改为复用 controller-core.js 的 FloatingWindow 结构：深色、原生40pt按钮、原有图标注册表、单行横向、置顶、拖动、分隔线、底部居中；优先保留独立的开始(play.fill)和停止(stop.fill)按钮及既有图标、状态更新方式。区域可复用 viewfinder，目录可复用 folder.fill；按实际已存在图标和录屏需要补全屏、计时、设置等最少控件。禁止 emoji、Unicode 字符假装原生图标，不再自行绘制主工具栏 HTML/CSS，不另加大面板。使用现有 addButton/addLabel/addSeparator/updateButton 等接口，不导入整套操作 Recorder controller。
- native-core.mjs、native-runtime.mjs 与现有回归测试尽量保持，仅为接入 UI/真机缺陷最小修复；native-record.mjs 已使用 FloatingWindow，可复用其原生状态/stop 实现思路。上一轮 HTML 版可从 Git 历史恢复，不需要保留第二个默认入口。若真实 App Shell/driver 缺陷阻塞，先记录并修复最小生命周期问题；如无法修复则提供直接运行的 -ui 原生 demo 及明确 blocker，不静默回退 HTML/CSS，不提前扩展通用 Runtime。
- 真实 UI 先行：给出原例与新应用截图对比，逐项说明复用的控件、图标、布局和生命周期。UI 需通过可操作、视觉与生命周期检查后，才进入正式录屏及性能验收。用户原始要求为复用已有布局，不是重新设计。

## P0：本地 Codex macOS 真机（未完成）
1. 最新 master + AGENTS.md + build-script-app Skill；核对本机分支、HEAD、未提交改动，安全同步本轮源码，不覆盖并行成果。按 README 命令 validate/doctor；确认实际 executable/host provenance、同一 execution 权限检查，记录身份。按上方固定复用决策运行已有示例并截图，已有 UI 不改。先运行原生录屏 example 确认系统引擎，再检查 native toolbar；与历史 screenshot 对照。
2. 运行 node --test tests/screen-recorder/core.test.mjs tests/screen-recorder/native-core.test.mjs，检查 manifest/ESM、FloatingWindow 原生控件及实际 UI 加载；先验证主窗口绑定，再在正式 native-app.mjs 接入原生工具栏，使用 ./dist/opendesk -app apps/screen-recorder -console-mode script 或已有已授权兼容入口。先确认真实窗口及复用对比，修复主窗口关闭与 guardQuit、按钮事件、无裁切及原生 selector；不是重新设计。使用专用无敏感内容测试屏幕/窗口，用户明确授权，选区创建/拖动/8向调整/Esc/Retina；全屏明确授权后再测试。
3. 区域 10 秒、全屏 60 秒分别实际手动停止；再测退出时正常 finalize、连续第二次、取消、权限拒绝、同用户并发租约、输出错误、重复停止。成片 QuickTime 实际首尾可播放，ffprobe 轨道、时长、尺寸、帧率、SHA-256、ffmpeg 全程解码；实际工具栏是否入画。区分 Runtime metadata 与实测。
4. 仅 P0 通过后进行 30 分钟（持续记录进程树 RSS/CPU/GPU）及包体/磁盘/启动停止耗时；上一轮 64,573 bytes 仅属于 87e3b18c2 快照，UI 修改后重新实测。ZIP 只含 app 源码，不包含宿主/用户数据，目标 <=1 MB，helper 增量 <=20 MB 仅目标。记录命令、机器、时间、进程树、样本、文件 hash、截图。证据放 .runtime/，不将含敏感内容截图/视频提交 Git；只提交源码、脱敏证据索引与测试数据。
5. 启动 native-record.mjs 的可见本地脚本，核实 UI 和脚本在同一业务契约下、租约生效；实测 App Automation list/grant/call 与 MCP 只读 status/result，metadata.read 不得读结果路径，content.read 可读本次 receipt。当前无 capture scope，不实现远程 start/stop，不伪造同一跨 execution session；记录必要的最小后续授权设计。

## P1：Windows 独立 helper（P0 后）
使用固定 OpenScreen v2.4.0 source：Windows x64/ARM64 原生 WGC helper 独立编译/依赖审计，验证 stdin JSON argv、NDJSON、显式 stop/EOF、正常退出、真实 MP4、音频、系统版本、硬件编码、体积、签名与许可。不要通过一次性 Command.run 直接接入，也不要 kill 冒充 stop。macOS 13+ Swift helper 只在原生不足时做独立对照。没有 Windows 真机则明确 NOT RUN，不用 cross-build 冒充。不要先开发通用 Runtime。

## 退出条件
在实际可运行源代码上修复 P0 缺陷，验证当前 macOS 真实 UI 与视频；补完性能、跨平台和授权后才可整体 95+。独立维度100分、综合算术平均；未验证不得计通过。记录实际 PASS/FAIL/BLOCKED/NOT RUN、交付物路径、提交 SHA；更新本 NEXT.md，不再创建平行执行入口。
