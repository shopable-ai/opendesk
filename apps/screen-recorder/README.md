# OpenDesk Screen Recorder R1.2 · 原生轻量录屏

状态：原生开发源码与纯 JS 会话测试；本轮未进行 macOS/Windows 真实桌面验收。小应用版本 0.2.0-dev，宿主版本不变。

## 使用（开发态命令，真机待验收）

从仓库根目录、使用同一个实际运行的兼容 Runtime：
```bash
./dist/opendesk app validate apps/screen-recorder --json
./dist/opendesk app doctor apps/screen-recorder --json
./dist/opendesk permissions status --json --feature desktop-automation
./dist/opendesk -app apps/screen-recorder -console-mode script
```
实际入口可能是已授权的 ./dist/development/opendesk；需核实其版本、UI host 和加载源码。检查 screenCapture 权限；辅助功能仅在所用验收控制路径需要时授权。

界面是紧凑置顶横向 Custom UI，参考既有 Recorder dark toolbar；保留 App Mode 正式主窗口 id。全屏按钮在显示器间切换，区域按钮调用原生可移动/缩放选区；确认选择后，再点击开始（本次所选来源、无音频的明确授权）。录制期间显示状态、计时和停止按钮。保存到 ~/Movies/OpenDesk Screen Recorder/ 下唯一 MOV 文件；播放、文件夹按钮仅在实际 finalize receipt 后启用。⚙ 检查/请求系统权限，鼠标按钮切换光标。Windows 当前禁止开始录制；不静默启动 OpenScreen。

本地脚本入口（先通过 UI/权限检查；选择区域、确认后录制最多 10 秒，允许手动停止）：
```bash
./dist/opendesk -ui -script apps/screen-recorder/native-record.mjs -console-mode script
```
有结构化输入的可信本机调用可使用 native-record.mjs 的 confirmed、target、durationSeconds（1..1800）、showCursor 参数；target 必须提供当前 1-based displayIndex、displayId（拒绝 synthetic primary fallback）；region 还需逻辑坐标 x/y/width/height。即便 confirmed 为 true 仍须可见指示和本地确认；ai run + UI 的具体组合未验收，不提供猜测的命令。

## 同核业务与边界

- native-core.mjs 负责同一 execution 的 start/status/stop/result、重复停止、正常停止回执验证、异常隔离。native-runtime.mjs 将其接到已有 Screen API；native-app.mjs 与 native-record.mjs 共享该模块。
- 原生文件锁在同一用户 Movies 目录的 .capture.lock 上；只协调遵守此协议的 R1.2 实例，不删除锁文件。停止结果不明时保留锁直到 Runtime teardown，不使用 kill 作为成功停止。
- App Automation 有可用宿主时，screenRecorder.status（metadata.read）和 screenRecorder.result（content.read）只读当前 App Mode 实例。现有权限协议无 capture scope，不注册远程 start/stop。独立脚本拥有独立 execution/session，不能操纵 UI 进程内 handle；共享的是业务实现和本机排他租约，不伪造跨 execution 同一 session。
- H.264/MOV、固定 30fps 以已有 Runtime 合同为准；返回 metadata 不等于实际媒体探测/首尾播放。暂停、系统声音、麦克风、窗口录制、Windows 仍不支持。工具栏可能被全屏捕获；无窗口排除能力时不隐瞒状态。
- 不引入额外 Electron/Chromium、录屏 helper 或 FFmpeg 运行依赖。现有 OpenDesk Custom UI 使用系统 WebView，独立发布包仍须另计宿主体积。R1 OpenScreen 源码 app-mode.mjs/core.mjs/runtime.mjs/record.mjs 保留，历史文档见 R1-OPENSCREEN.md；旧 UI 不再是默认入口。

## 测试
```bash
node --test tests/screen-recorder/core.test.mjs tests/screen-recorder/native-core.test.mjs
```
纯逻辑不能代替 Runtime UI、权限、视频或性能。当前唯一执行入口：[NEXT.md](NEXT.md)。本轮证据与缺口：[R1.2-VERIFICATION.md](R1.2-VERIFICATION.md)。
