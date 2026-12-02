# OpenDesk Screen Recorder R1.3-A

独立 Script App 版本 0.3.1-dev。macOS 默认使用 OpenScreen v2.4.0 原生 Helper 录制全屏 H.264 MP4，前台使用 OpenDesk 原生 FloatingWindow，区域选择沿用 AppKit 控件。

## macOS 开发态使用

从仓库根目录运行，要求 OpenDesk Runtime 2.6.1 或更新版本。首次构建使用完整 Xcode 和当前 macOS SDK。FFmpeg 与 Python 用于开发验收。

```bash
python3 apps/screen-recorder/openscreen-smoke.py prepare
apps/screen-recorder/openscreen-bridge/build.sh --helper-receipt .runtime/screen-recorder/openscreen-prepared.json
./dist/opendesk app validate apps/screen-recorder --json
./dist/opendesk app doctor apps/screen-recorder --json
./dist/opendesk permissions status --json --feature desktop-automation
./dist/opendesk -app apps/screen-recorder -console-mode script
```

开始前核对目标显示器和屏幕录制权限。工具栏支持切换显示器、控制光标及检查权限，录制时显示状态、计时和停止按钮。正常停止后，MP4 保存到 `~/Movies/OpenDesk Screen Recorder/`，工具栏启用成片和目录按钮。

胶片按钮切换到 macOS 系统录屏 MOV，再用区域按钮打开 AppKit 选区。选定区域后点击开始。录制中可以点击停止，或关闭录屏窗口并等待保存。全屏 MP4 和区域 MOV 均保存到同一个目录。OpenScreen 当前提供无音频的全屏录制。Windows 构建及真机运行待验收。

从 Finder 启动的独立包使用自己的 macOS 权限。若工具栏提示需要屏幕录制权限，点击齿轮为 OpenDesk Screen Recorder 授权并重新打开应用。

## 本地脚本与业务接口

从仓库根目录运行交互式脚本会调用 AppKit 选择器和确认框，使用系统录屏备用路径。

```bash
./dist/opendesk -ui -script apps/screen-recorder/native-record.mjs -console-mode script
```

有结构化输入的可信本地执行可指定 `confirmed`、`target`、`durationSeconds`（1–1800）、`showCursor` 与可选 `engine`。`target` 需要真实 `displayIndex` 和 `displayId`。全屏默认使用 `openscreen`。区域另需 `x`、`y`、`width`、`height`，使用 `opendesk-native`。脚本仍显示本地确认和前台指示。脚本与 App Mode 各自持有会话，业务逻辑和本机排他租约共用。

- `native-core.js` 管理开始、状态、停止、收据校验与失败隔离。用户 Movies 目录中的 `.capture.lock` 协调使用该控制器的本机实例。
- 应用内 Swift Bridge 持有 Helper 的 stdin，经明确的 `stop`、对应的停止事件、正常退出和 AVFoundation 媒体验证后，使用同卷原子移动发布 MP4。构建方式、MIT 许可证及保存失败恢复见 [Bridge README](openscreen-bridge/README.md)。
- App Automation 可用时，`screenRecorder.status` 和 `screenRecorder.result` 通过现有权限公开为只读。当前权限合同未开放远程开始或停止录屏。

## 验证

```bash
node --test tests/screen-recorder/*.test.mjs
python3 tests/screen-recorder/openscreen-smoke.test.py
python3 tests/screen-recorder/openscreen-bridge.test.py
```

真机命令、成片哈希、QuickTime 和进程证据见唯一接续入口 [NEXT.md](NEXT.md)。
