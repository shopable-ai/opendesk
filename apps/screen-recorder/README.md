# OpenDesk Screen Recorder R1.3-A

独立 Script App 版本 0.8.0-dev。macOS 使用 OpenScreen v2.4.0 原生 Helper 录制全屏或单个窗口的 H.264 MP4，原生工具栏使用 OpenDesk FloatingWindow，区域选择沿用 AppKit 控件。

## macOS 开发态使用

从仓库根目录运行，要求 OpenDesk Runtime 2.7.2 或更新版本及对应 UI host。首次构建使用完整 Xcode 和当前 macOS SDK。FFmpeg 与 Python 用于开发验收。

```bash
python3 apps/screen-recorder/openscreen-smoke.py prepare
apps/screen-recorder/openscreen-bridge/build.sh --helper-receipt .runtime/screen-recorder/openscreen-prepared.json
./dist/opendesk app validate apps/screen-recorder --json
./dist/opendesk app doctor apps/screen-recorder --json
./dist/opendesk permissions status --json --feature desktop-automation
./dist/opendesk -app apps/screen-recorder -console-mode script
```

工具栏显示当前屏幕和输出格式。点击「录制」后查看状态和计时，点击「停止」等待保存完成。MP4 保存到 `~/Movies/OpenDesk Screen Recorder/`，保存后可点击「视频」或「目录」。录制前可用「指针」切换光标录入，用「权限」复查或打开系统设置。

点击控制台「键盘」查看快捷键帮助；没有全局或可自定义的快捷键。点击标题栏进入键盘导航。Tab 和 Shift-Tab 在可用按钮间移动，按空格或回车执行当前操作。菜单栏中的打开命令会唤回同一录屏实例，待命时也会展开控制台。录制中从菜单栏退出会先停止并保存。

在录屏控制台点击「区域」并确认后打开 AppKit 选区，选定后输出切换为 MOV，再点击「录制」。「MOV」也可切换到 macOS 系统整屏录制。

点击「窗口」，从 AppKit 下拉框选择当前桌面上的应用窗口，点击「选择窗口」，再点击「录制」开始录制该窗口的 MP4。取消选区或选窗会保留上次来源和格式。窗口在开录前关闭时，工具栏提示重新选择来源。

录制前可在控制台点击「计时」，输入 1–86400 秒或用 0 关闭，默认关闭。macOS 会保存「指针」和「计时」并在下次启动恢复；写入失败保留当前设置并提示。计时从引擎报告录制已启动后开始，到时与手动「停止」、关闭录屏窗口共用同一保存流程。三种模式均不录制系统音频、麦克风和摄像头，当前不支持暂停。Windows 构建及真机运行待验收。

## 本地脚本与业务接口

从仓库根目录运行交互式脚本会调用 AppKit 选择器和确认框，使用系统录屏备用路径。

```bash
./dist/opendesk -ui -script apps/screen-recorder/native-record.mjs -console-mode script
```

有结构化输入的可信本地执行可指定 `confirmed`、`target`、`durationSeconds`（1–1800）、`showCursor` 与可选 `engine`。全屏和区域需要真实的 `displayIndex` 和 `displayId`。区域另需 `x`、`y`、`width`、`height`，使用 `opendesk-native`。窗口需要 `type: 'window'` 及当前窗口的 `windowId`、`windowOwnerPid`。全屏和窗口默认使用 `openscreen`。脚本仍显示本地确认和前台指示。脚本与 App Mode 各自持有会话，业务逻辑和本机排他租约共用。

- `native-core.js` 管理开始、状态、停止、收据校验与失败隔离。用户 Movies 目录中的 `.capture.lock` 协调使用该控制器的本机实例。
- 应用内 Swift Bridge 持有 Helper 的 stdin，经明确的 `stop`、对应的停止事件、正常退出和 AVFoundation 媒体验证后，使用同卷原子移动发布 MP4。构建方式、MIT 许可证及保存失败恢复见 [Bridge README](openscreen-bridge/README.md)。
- App Automation 可用时，`screenRecorder.status` 和 `screenRecorder.result` 通过现有权限公开为只读。当前权限合同未开放远程开始或停止录屏。

## 验证

```bash
node --test tests/screen-recorder/*.test.mjs
python3 tests/screen-recorder/openscreen-smoke.test.py
python3 tests/screen-recorder/openscreen-bridge.test.py
```

界面设计、评分和关键测试条件见 [UI-QUALITY.md](UI-QUALITY.md)。引擎和成片的历史验证见 [NEXT.md](NEXT.md)。
