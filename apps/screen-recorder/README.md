# OpenDesk Screen Recorder R1 · 开源录屏引擎 Demo

状态：开发源码，未做真实 OpenDesk/macOS/Windows 运行验收。应用版本 0.1.0-dev，独立小应用；不修改宿主 Runtime 或正式产品版本。

**最新执行决策：** [NEXT.md](NEXT.md) R1.2 原生轻量优先，现有 R1 源码仍依赖 OpenScreen，下面命令是历史 Demo 的试跑说明，不是新原生版已实现的使用说明。不要先安装完整 Electron 软件再进行基础录屏验证。

## 原始目标
基于 OpenDesk App Mode 自定义人机 UI，复用外部成熟录屏引擎；通过同一业务模块提供显式授权的本地脚本录制，并为后续 MCP 业务操作扩展保留路径。优先 Mac/Windows。

## 使用方法（目标系统实测前为待验收命令）
1. 安装官方 OpenScreen 桌面发行版：https://github.com/getopenscreen/openscreen/releases 。Windows 使用独立安装程序而不是 Store 路径。macOS 13+、Windows 10 19041+ 优先；核对当前版本与架构。
2. 使用兼容 OpenDesk Runtime 2.6.0 或以上，从仓库根目录运行：
   - `./dist/opendesk app validate apps/screen-recorder --json`
   - `./dist/opendesk app doctor apps/screen-recorder --json`
   - `./dist/opendesk permissions status --json --feature desktop-automation` （分别检查实际录制执行者 OpenScreen 权限）
   - `./dist/opendesk -app apps/screen-recorder -console-mode script`
   Windows 使用实际 opendesk.exe 路径，参数相同。若默认安装路径未命中，可在启动进程环境中设置本应用专用的 OD_SCREEN_RECORDER_OPENSCREEN 为受信的 OpenScreen 绝对可执行路径；不是 Runtime 配置字段。不从远端安装或下载可执行文件。
3. 点击检查录屏源，填写屏幕编号，选择 5–60 秒，默认 10 秒，按需勾选麦克风和系统声音；点击开始定时录制。完成后显示 MP4 路径与字节数。输出到 .runtime/screen-recorder/ 下每次独立目录。原始录制可能位于 OpenScreen 自有数据目录；不会自动删除。
4. 本地脚本入口（目标 Runtime 的 mjs + ai run 组合仍须验收）：
   `./dist/opendesk ai run apps/screen-recorder/record.mjs --input '{"confirmed":true,"displayIndex":0,"durationSeconds":10,"microphone":false,"systemAudio":false}' --timeout 8m`
   confirmed 必须为 true；只在用户明确同意目标屏幕、音源和时长后调用。脚本和 UI 共用 core.mjs。不得并行运行 UI 与独立脚本；R1 无跨进程租约。
5. 当前 App Automation 可在 host 支持时注册只读 screenRecorder.status；使用既有 list/grant/call/MCP 发现机制，参照 apps/codex-prompt-shortcuts/AUTOMATION.zh-CN.md。远程录制 start/stop 未开放，不将 metadata.read 扩权为采集授权。

## R1 边界
OpenScreen CLI 是 Electron 有桌面会话的无窗口命令，不是服务器无显示器录制；主机 Command.run 不提供流式 stdin/进程 handle，因此 R1 只做定时录制，禁止把 abort/kill 伪装成安全停止。没有暂停、手动停止、区域录制、摄像头、自动剪辑。状态 capture_requested 只表示请求已发，不代表实际开始。结果需同时满足 CLI 成功回执与非空文件；不等于音画/播放/时长正确，后续 ffprobe 和真实播放。正常退出守卫仅在 Runtime 声明支持时注册；强退或关闭入口未验收，任务中保持窗口打开。

## 测试
仓库根目录 `node --test tests/screen-recorder/core.test.mjs`（纯逻辑/mock）。
真实桌面验收看 NEXT.md。研究与许可看 RESEARCH.md；通用方法见 ../../docs/research/engine-first-app-factory-r1.md。
