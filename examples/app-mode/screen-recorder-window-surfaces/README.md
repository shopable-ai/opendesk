# 录屏窗口 Demo

从 OpenDesk 仓库根目录运行。使用此工作区已签名的 OpenDesk Runtime 2.8.0 和 Demo 专用的 macOS UI Host。

```sh
OPENDESK_APP_DATA_DIR="$PWD/.runtime/tests/screen-recorder/window-surfaces-candidate-20261203/app-data" ./dist/opendesk -app ./examples/app-mode/screen-recorder-window-surfaces -ui-host ".runtime/tests/screen-recorder/window-surfaces-candidate-20261203/host/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host" -console-mode script -log-dir .runtime/tests/screen-recorder/window-surfaces-candidate-20261203/runtime -scheduler-db .runtime/tests/screen-recorder/window-surfaces-candidate-20261203/scheduler.db
```

点击「录制声音」后的选项按钮，或聚焦按钮后按空格键或方向键，打开 AppKit 菜单。菜单按声音来源和设置操作分组，标出当前来源与不可用设备。靠近工作区下缘时，菜单在按钮上方完整展开。Esc 或点击菜单外收起。

「声音设置…」打开独立表单。用 Tab 和 Shift+Tab 切换控件。「应用」更新控制台的模拟预设。「取消」、Esc 或关闭设置窗会丢弃草稿。

「收起」隐藏控制台并关闭设置窗。再次执行启动命令可唤回控制台。主窗的系统关闭按钮退出 Demo，预设随执行结束释放。

Demo 身份为 `com.opendesk.example.recorder-window-surfaces`。应用数据、Scheduler 数据库和日志位于 `.runtime/tests/screen-recorder/window-surfaces-candidate-20261203/`。所有声音选项均为模拟数据。

维护时，从仓库根目录运行 `bash examples/app-mode/screen-recorder-window-surfaces/native/build-host.sh` 可重新生成并用现有签名身份验证隔离宿主。宿主基于 Runtime 2.8.0 构建源的已提交快照；Demo 补丁复用可信页面消息桥。编辑 HTML 后，用 `shasum -a 256` 更新 `main.js` 中对应的摘要，再退出旧进程并重新运行启动命令。
