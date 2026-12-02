# 唯一接续入口 · Screen Recorder R1.2 — 原生轻量录屏、既有 UI 复用及双平台选型验证

更新日期：2026-12-02。替代此前 R1.1 将完整 OpenScreen 作为默认依赖的执行顺序。历史 R1 Demo 已提交于 a36c4fa4de219a2d360097ada0335ddcf25806aa；源码仍为未实测的 OpenScreen 定时录制适配器，本轮只更新执行合同和研究，不声称已经改造运行代码。

## 原始目标（不得漂移）
在 apps/screen-recorder/ 内实现独立的轻量录屏小应用，利用已有 OpenDesk UI、原生 Screen API 和可复用平台捕获引擎，普通用户、AI Agent、脚本共享同一录屏业务能力。优先 macOS 与 Windows，默认不新增完整 Electron/Chromium，不重做已有区域选择、自动化 Recorder 或公共框架。

## 1. 固定真实基线与 UI 参考
- 读取最新 master、AGENTS.md、build-script-app Skill、当前 app 源码、docs/api/screen.md、automation/screen_capture_darwin.go、automation/screen_capture_other.go、types/Screen.d.ts。
- 读取 examples/desktop/screen-record-region.js 和 docs/plans/desktop-automation/platform-primitives/TASK-006-screen-recording-stream.md。前者只有原生选区和录屏流程，不含完整录屏工具栏。TASK-006 有 2026-09-02 历史原生测试记录；不得冒充当前实测。
- 读取 examples/custom-ui/recording-console-simple.js 及其真正 owner apps/opendesk/recorder/controller.js、controller-core.js；查看 docs/assets/readme/recording-console-toolbar.png、examples/custom-ui/floating-toolbar-controls.js。优先运行已有示例查看横向紧凑工具栏和选区 overlay；如果本地有用户指的不同示例，先按实际路径与 UI 证据核实。
- 只复用视觉、布局、控件、事件和必要公共能力；Recorder 的 click/type/replay/flow.js 不是视频录制，不把其业务逻辑搬进新应用，不改原示例与主产品。

## 2. 最小功能闭环：先原生 macOS
- 使用 Screen.getCaptureCapabilities()、Screen.getDisplays()、Screen.selectRegion()、Screen.startRecording()、handle.stop() 的正式合同；验证全屏/区域录制、立即开始、手动正常停止、计时、输出文件、退出 finalize。
- 基础录屏不依赖 OpenScreen、FFmpeg 或其他新二进制；接受 H.264/MOV，MP4 转封装和音频作为后续有证据的缺口。不假装当前 Screen API 支持麦克风、系统音频、暂停、窗口录制或 Windows。
- R1 已有 OpenScreen 路径保留为显式高级/比较适配器，而不是静默启动或默认安装。先跑通原生链路再重构共享业务合同，避免全量推倒重来。
- 以现有 FloatingWindow 紧凑横向布局或确有必要的 ui.createWindow 实现，目标操作顺序：录制范围 | 录制/停止 | 计时 | 文件夹/设置；系统不支持的功能禁用并说明。选区复用原生 overlay，状态明确可见，评估工具栏避开录制区域；不为了隐藏状态提示而取消可见录制告知。App Mode 的 window.mainId 和实际宿主类型必须遵守真实合同，不猜测 FloatingWindow 可以直接作为主窗口。
- 先交互/实窗确认，再扩展功能；不做时间线、复杂编辑器、云同步或新 React/Electron 宿主。

## 3. Windows 与原生组件复用（下一道技术 gate）
- OpenScreen v2.4.0 (2026-11-23) 源码有独立 Swift ScreenCaptureKit 和 C++ WGC helper（electron/native/screencapturekit、electron/native/wgc-capture、scripts/build-macos-screencapturekit-helper.mjs、scripts/build-windows-wgc-helper.mjs）。先读固定 tag 的实际 helper、协议、依赖、许可证、构建脚本，确认能否在不启动 Electron 的条件下单独编译和执行，不能凭目录存在宣称可用。
- Windows 优先验证 WGC helper / Windows 原生 API 的真实录制和正常停止，比较其他轻量 SDK 仅用于明确缺口；macOS 仅在原生 Screen 能力不足（例如音频/窗口/60fps）时考虑独立 helper 或 Aperture。若 Windows 设备不具备，记录 not run。
- 核对平台最小系统、Intel/ARM/x64、权限主体、稳定 ID、状态、进程 stdin/IPC/stop/finalize、签名和再分发许可；当前 Command.run 无交互式 stdin/流式 handle，不用强杀模拟正常停止。先判断是否有现有能力，不为单个 app 新建通用进程框架。
- 方案评估分开给出开发效率、增量磁盘、运行内存、CPU、功能质量、可维护性和 AI 接入；暂定轻量方案新增 app ZIP 目标 <=1 MB（不含宿主/媒体/外部引擎）；若原生 helper 必须新增依赖，目标每平台增量压缩包 <=20 MB，仅为研究目标，不承诺；记录实测与例外决策。
- 分开量化安装包 bytes、安装后实际磁盘、开发依赖、输出/缓存、模型、空闲/录制/导出进程树 RSS 峰值、CPU/GPU、启动及停止耗时。以相同 1080p30、10s/60s/30min 测试场景对比原生、独立 helper 和完整 OpenScreen（后者可选），不将本机单进程 RSS 当全进程树，不把安装包当解压后大小。记录测量命令、OS/架构、版本和文件校验结果。

## 4. Human + AI + Automation 同核
- 人工 UI 与脚本复用同一个 session/controller、start/status/stop/result 契约；先核对现有 App Automation 版本和 scopes，跨 execution 不得假装同一 handle 可访问。
- AI 开始采集必须有明确的来源、时长和音源授权、可见录制状态以及正常停止/超时清理；只读 metadata 权限不能变成屏幕录制权限。先验证本地脚本，之后再开放经授权的 MCP 开始/停止。
- 原生输出需 finalized、文件存在、可解码、时长/尺寸正确、首尾可播放。权限拒绝、取消选区、重复停止、多屏/Retina、退出/异常清理、磁盘错误和进程残留纳入测试。
- 本地运行 README 中现有 App Mode validate/doctor/-app 入口并核对实际 Runtime/UI host；只在明确选定非敏感目标、用户已授权录制时执行。保留截图及真实输出证据至 .runtime/；源码、测试、正式文档才进 Git。
- 不重做仓库级市场研究，见 docs/research/engine-first-app-factory-r1.md。交付实际运行状态、已完成/未完成、代码提交、分项100分和平均分、阻塞及唯一 NEXT。没有 Windows/live 证据不得计为通过；95 分是验收目标而非预先保证。

## 历史 R1.1 合同
旧内容可通过 Git 历史 a36c4fa4de219a2d360097ada0335ddcf25806aa 查阅。仅当显式验证 OpenScreen 高级功能时再执行其中安装与定时导出对照测试。
