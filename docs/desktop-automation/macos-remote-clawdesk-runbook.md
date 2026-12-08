# Clawdesk macOS 远程桌面运行手册

本文保存 Clawdesk 在远程 macOS 图形会话中进行截图、窗口识别和桌面自动化时的可复用经验。
根目录 README 只负责索引，权限细节和截图排障分别见文末的参考文档。

## 1. 固定运行主体

长期调试固定使用同一个 App 身份：

```text
App:       /Users/mac/Documents/workspace/clawdesk/dist/Clawdesk.app
Binary:    /Users/mac/Documents/workspace/clawdesk/dist/clawdesk
Bundle ID: com.clawdesk.cli
```

不要在同一条授权链路中混用 `go run`、直接编译出的临时二进制和多个
`Clawdesk.app` 副本。macOS TCC 权限绑定的是调用主体身份，不是脚本文件；
主体或签名发生变化后，可能出现“之前能用、重新编译后又要授权”。

## 2. 权限边界

- `Screen Recording`：截图、OCR 和屏幕内容读取。
- `Accessibility`：窗口枚举、活动窗口、聚焦、鼠标和键盘自动化。
- `Automation`：控制 `System Events`、Finder、Safari、微信等其他 App。
- `Input Monitoring`：仅在热键、录制等场景需要，不能默认当作基础权限。

权限弹窗必须确认主体显示为 `Clawdesk`。如果显示 `Terminal`、`iTerm`、
`Codex` 或 `sshd-keygen-wrapper`，说明授权给了宿主进程，不是给 Clawdesk App。

Accessibility 的解锁、输入密码和勾选 App 仍需在系统设置中人工完成；不要修改
TCC 数据库来绕过系统授权。权限状态异常时，只针对目标主体做定向 `tccutil reset`，
再用固定 App 重新触发授权。

## 3. 截图和窗口识别的判断方式

截图成功与窗口识别成功是两条独立链路：

1. 先运行 `page.checkScreenshotPermissions()`。
2. 用 `page.screenshot({ target: "screen" })` 生成整屏证据。
3. 验证 PNG 存在、尺寸和字节数，再判断 OCR/UI 元素。
4. 窗口枚举或 `activeWindow` 失败时，单独检查 Accessibility，不要把它误判成截图为空。

`target: "screen"` 用于整屏；`activeWindow` 依赖活动窗口和 Accessibility。Dock、
菜单栏或系统状态项没有出现在图像中，也可能是自动隐藏、桌面状态或截图范围问题，
不能单凭这一点判断屏幕录制权限失败。

多屏时先调用 `Screen.getDisplays()`，再使用 `displayIndex` 和目标屏幕局部坐标；
不要盲用固定的右上角 `800x600` 区域。

## 4. 进程生命周期

- `-script` / `-script-text` 是一次性执行，脚本完成后进程正常退出。
- `-http` 是常驻服务模式，适合持续接收请求。
- `open -n -W` 会等待 App 结束；包装脚本在后台启动时可能会立即返回。
- 从 SSH 启动 App 时，空的 `DISPLAY` 不足以证明 GUI 不可用；应以 Clawdesk 实际生成的截图和尺寸为准。
- 首次从 `Documents` 目录读取脚本时，可能额外出现 `Documents Folder` 提示；这不是桌面自动化必需权限。

## 5. mac4g 基线（2026-08-30 实测）

以下是一次有日期的现场记录，不应当被当作永久权限状态：

- 主屏为单屏 `1280x1024`，缩放为 `1`。
- `page.screenshot({ target: "screen" })` 成功生成 `1280x1024` PNG，整屏截图链路可用。
- `page.checkScreenshotPermissions()` 当时为 `screenCapture=true`、`accessibility=false`、`ok=false`。
- `AXIsProcessTrusted()` 为 `false`，窗口枚举、聚焦和鼠标键盘自动化尚未就绪。
- `System Events` 的 Automation 已允许。
- Accessibility 页面仍需要用户解锁后勾选固定的 `Clawdesk` App；Screen Recording 也应在现场再次确认。

## 6. 推荐复核入口

```bash
./scripts/build_macos_app.sh
./dist/clawdesk -console-mode agent -timeout 5 \
  -script-text 'const r = await page.checkScreenshotPermissions(); console.log(JSON.stringify(r));'
./dist/clawdesk -console-mode agent -timeout 5 \
  -script-text 'await page.screenshot({path: "temp/mac/permission-screen.png", target: "screen"});'
```

需要触发系统授权弹窗时，优先使用固定 App：

```bash
open dist/Clawdesk.app --args -script examples/mac/request-macos-permissions.js -timeout 2
```

## 7. 证据和隐私

可复用的命令、路径、失败症状和恢复步骤放在 `docs/`；诊断脚本放在
`examples/mac/`；构建、启动和重置脚本放在 `scripts/`。临时截图和运行日志放在
`temp/mac/` 或运行产物目录，不要混入通用手册。

不要提交密码、完整 TCC 数据库、临时 PID、未脱敏截图或长篇 SSH 原始日志。

## 参考文档

- [macOS 自动化授权配置](../macos_automation_config.md)
- [macOS 截图排障手册](../macos-screenshot-troubleshooting.md)
- [桌面自动化框架经验](../DESKTOP_AUTOMATION_FRAMEWORK_EXPERIENCE.md)
