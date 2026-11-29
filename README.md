# OpenDesk

OpenDesk 是一个本地桌面自动化运行时。你可以直接运行 JavaScript 文件，使用窗口、鼠标、
键盘、截图、视觉/OCR、文件、网络和系统能力，也可以通过原生 UI、HTTP 或 MCP 触发任务。

普通用户使用发行包中已经编译好的程序，**不需要安装 Go，也不需要执行 `go run`**。下面的
命令均从 OpenDesk 目录（也就是包含 `dist/`、`examples/` 的目录）执行。

## 快速开始

### OpenDesk Desktop（macOS）

正式 `OpenDesk.app` 默认包含官方 `apps/opendesk` App Mode 包。双击或使用 Finder/Launchpad
启动时，Runtime 会自动发现 bundle 内的 `Contents/Resources/AppMode/`，打开 **OpenDesk** 主界面，
并由同一个 App Shell / Tray 承载自动化列表、Recorder、Scheduler Center、开发者入口以及退出生命周期。
它不是“只启动 60844 HTTP/Scheduler、没有业务窗口”的后台服务模型。

在「菜单配置…」中隐藏、排序或恢复菜单项，点「保存」后重新打开菜单即可看到新布局。也可直接编辑 [菜单配置文件](docs/maintenance/opendesk-personal-menu-local.md#菜单配置)，应用会在下次启动时读取。

已安装发行包时直接启动：

```bash
open "/Applications/OpenDesk.app"
```

从源码构建官方 bundle（首次先配置本机固定签名身份）：

```bash
./scripts/setup_macos_signing.sh
./scripts/build_macos_app.sh
./scripts/open_macos_app.sh
```

源码开发时也可以显式运行同一个官方 App Mode 包：

```bash
./dist/opendesk -app apps/opendesk -allow-recorder-capture -console-mode script
```

`-http` 是另一条显式的 headless / integration 入口，不是 OpenDesk Desktop 的产品主入口。App Mode、
App Shell 与 `automation.app.*` 的关系见 [`docs/api/app-shell.md`](docs/api/app-shell.md) 和
[`docs/api/automation-app.md`](docs/api/automation-app.md)。

### 直接运行 JavaScript 文件

```bash
./dist/opendesk -script examples/notifications/send.js
```

把路径换成自己的脚本即可：

```bash
./dist/opendesk -script /absolute/path/to/task.js
```

### 打开录制 UI

下面这条命令会直接打开原生录制工具栏：

```bash
./dist/opendesk -ui -allow-recorder-capture -script workflows/human-to-recipe/recording-console-simple.js
```

![OpenDesk 原生录制工具栏](docs/assets/readme/recording-console-toolbar.png)

点击播放按钮后选择目标窗口并开始录制；停止后会保存录制结果并生成 JavaScript，需要重放时
可以直接点击工具栏中的循环箭头。默认不记录键盘输入。仅在确认录制内容不敏感时，显式开启
键盘录制：

```bash
OPENDESK_RECORDER_CAPTURE_KEYBOARD=1 ./dist/opendesk -ui -allow-recorder-capture -script workflows/human-to-recipe/recording-console-simple.js
```

这里保留的参数都有实际作用：`-ui` 启用原生界面，`-allow-recorder-capture` 授权本次本地进程
捕获输入，`-script` 指定脚本。日常运行不必再传 `-console-mode script` 或 `-log-dir`；日志和
执行摘要默认写入 `.runtime/runs/<executionId>/`。

### 其他脚本入口

直接执行一段 JavaScript：

```bash
./dist/opendesk -script-text "console.log('hello from opendesk')"
```

从 stdin 执行：

```bash
printf "console.log('hello from stdin')\n" | ./dist/opendesk -script-stdin
```

三种脚本入口一次只使用一个：

```text
-script
-script-text
-script-stdin
```

### 全局快捷键示例

从 OpenDesk 目录运行：

```bash
./dist/opendesk -script examples/events/global-shortcut.js
```

在 macOS 按 `Command+Shift+9`，终端会显示 `copied`，并把示例文本写入剪贴板；按
`Ctrl-C` 正常停止脚本会自动注销快捷键。这个普通体验不需要运行测试控制器、WindowServer
工具或 System Events 脚本。首次配置时，运行下列单独的引导（它调用
`page.requestPermissions({ section: 'globalShortcut', openSettings: true, strict: false })`）：

```bash
./dist/opendesk -script examples/events/global-shortcut-permission-setup.js
```

它只会为缺少的 Accessibility / Input Monitoring 权限打开设置；两项已授权时不会重复弹窗。
普通 `globalShortcut.register()` 不会隐式弹权限，也不需要 Screen Recording 或 Automation。
完整 API 契约见 [`docs/api/global-shortcut.md`](docs/api/global-shortcut.md)。

### 原生 Dialog 示例（macOS）

发行包中的 `dist/opendesk` 和 `dist/opendesk-ui-host` 应保持在同一目录，然后直接运行：

```bash
./dist/opendesk -ui -script examples/dialog/async-await.js
```

Promise 链式 `.then()` / `.catch()` / `.finally()` 版本：

```bash
./dist/opendesk -ui -script examples/dialog/promise-chain.js
```

两条命令任选其一。普通体验不需要切换到 `dist/`，也不需要运行 AX/窗口控制工具；完整的
操作顺序、预期终端输出、构建物新鲜度和自动化验收说明见
[`examples/README.md`](examples/README.md) 与
[`docs/api/dialog.md`](docs/api/dialog.md)。

### 客服纵向快捷回复示例（macOS）

从 OpenDesk 目录执行下面这一行；它会打开五个从上到下排列的原生按钮，用户
点击按钮即可把不同快捷回复复制到系统剪贴板，关闭窗口后脚本结束：

```bash
./dist/opendesk -ui -script examples/custom-ui/quick-replies/main.js
```

vertical 工具栏固定为单列、最多五个按钮，超过上限会以 `INVALID_SPEC` 失败。正式
WindowServer/Accessibility gate 与截图证据使用
`OPENDESK_RUNTIME_API_MODE=custom-ui ./dist/opendesk -script scripts/test_runtime_apis.js -console-mode script`，不要求
普通用户手工运行控制器或 watchdog。

### Agent 友好输出

```bash
./dist/opendesk \
  -script-text "console.log('agent run')" \
  -console-mode agent
```

或：

```bash
./dist/opendesk \
  -script-text "console.log('agent run')" \
  -output-format json
```

默认执行产物位于：

```text
.runtime/runs/<executionId>/
```

包括：

```text
script_snapshot.js
stdout.log
stderr.log
summary.json
agent_summary.json
events.ndjson
```

### AI / Coding Agent CLI

OpenDesk 也提供 `opendesk ai`：一个为 Codex、Claude Code 与 shell-based coding agents 设计的
低 Token JSON desktop-tool surface。

```bash
./dist/opendesk ai capabilities
./dist/opendesk ai windows
./dist/opendesk ai screenshot --window-title "TextEdit"
./dist/opendesk ai mouse click --window-title "TextEdit" --x 300 --y 200
./dist/opendesk ai keyboard type --text "Hello"
./dist/opendesk ai run workflows/macos/calculator/calculate-and-reuse-result.js
```

运行 `./dist/opendesk ai schema` 可从 CLI 本身发现命令与参数。截图默认只返回 PNG artifact
路径，不在 stdout 输出 Base64。完整的 JSON contract、坐标空间、权限、Vision、Workflow 作者约定
和兼容 recipe 见 [`docs/api/ai-cli.md`](docs/api/ai-cli.md) 与 [`workflows/README.md`](workflows/README.md)。

### JavaScript Runtime 与 Execution

新脚本直接使用默认 Runtime，不需要选择 browser stack。每次运行都会注入 `Execution`，可读取
本次运行的 ID、结构化输入、工作目录和 artifact 目录：

```bash
./dist/opendesk -script-text "console.log(Execution.id, Execution.artifactDir)"
```

完整契约见 [`Execution Context`](docs/api/execution.md) 和
[`JavaScript Runtime`](docs/api/runtime.md)。早期 `upgraded` / `playwright` 仅是进程内兼容 shim，
不提供浏览器进程、DOM、selector 或 Playwright 语义，不应在新 workflow 中使用。

## HTTP 服务

`-http` 是显式的 headless / integration 模式；它适合让其他本机程序通过 HTTP 触发 Runtime，
不要把它等同于正式 OpenDesk Desktop 的 App Mode 启动语义。

启动：

```bash
./dist/opendesk -http -port 60844
```

当前默认 container 模式提供：

```text
POST /SCRIPT_RUN
POST /executions
GET  /executions/{id}
GET  /executions/{id}/summary
GET  /executions/{id}/events
GET  /status
POST /vision/ocr
POST /vision/detect-ui
```

创建 execution：

```bash
curl -X POST http://127.0.0.1:60844/executions \
  -H 'Content-Type: application/json' \
  -d '{
    "script": "console.log(page.title())",
    "stack": "legacy",
    "timeout": 30
  }'
```

完整接口说明：

```text
docs/api/http-server.md
```

`USE_DI_CONTAINER=0` 保留为 HTTP 路由兼容别名；它与默认模式共享同一执行、超时、事件、产物和错误语义。

## Vision / OCR CLI

OCR：

```bash
./dist/opendesk \
	-vision-ocr-image tests/extensions/native-process/fixtures/ocr/opendesk-ocr-123.png \
	-vision-provider apple \
  -vision-lang ch
```

UI 文本检测：

```bash
./dist/opendesk \
	-vision-detect-ui-image tests/extensions/native-process/fixtures/ocr/opendesk-ocr-123.png \
	-vision-target-text 你好 \
	-vision-provider apple \
  -vision-lang ch
```

用户 API：

```text
docs/api/vision.md
docs/api/image-color.md
```

## macOS

长期使用桌面自动化时，建议使用发行包中的固定 App 身份，避免临时可执行路径导致 TCC 权限主体变化。
当前官方构建默认把 `apps/opendesk` 作为 App Mode package，经过 release payload 规则放入：

```text
OpenDesk.app/Contents/Resources/AppMode/
```

Finder / Launchpad 无参数启动时，Runtime 会自动发现这个 bundled package。当前产品模型是：

```text
OpenDesk.app
→ OpenDesk Runtime
→ bundled App Mode
→ 一个 App Shell / Tray
→ OpenDesk 主界面（自动化）
   + Recorder
   + Scheduler Center
   + Developer / Official actions
```

因此“没有业务窗口、只监听固定 60844、主要从 Web Scheduler 使用”是旧模型，不再是正式 Desktop
产品的启动说明。显式 `-http -port 60844` 仍然保留，但它属于独立的 headless / integration 入口。

### 普通用户安装

把发行包中的 `OpenDesk.app` 拖入 `/Applications`，然后启动：

```bash
open "/Applications/OpenDesk.app"
```

主界面关闭/隐藏不等于退出；正式退出由 OpenDesk Tray/Menu 的 Quit 动作负责。Recorder、Scheduler
Center 等产品能力由同一个 App Shell 生命周期管理，而不是通过多个独立 Desktop Runtime 拼接。

### 开发者从源码构建

只有开发或制作发行包时才需要 Go。首次执行 `./scripts/setup_macos_signing.sh`，以后用同一身份构建 App：

```bash
./scripts/build_macos_app.sh
```

本机自签开发不需要 Apple 付费会员。配置位置、原证书恢复、首次 ad-hoc 迁移、A/B 连续性检查及
Developer ID 发行边界见 [macOS 开发签名与权限延续](docs/development/macos-signing.md)。

构建结果位于 `dist/OpenDesk.app`，默认已经包含官方 App Mode payload。可以直接验证源码 package：

```bash
./dist/opendesk app validate apps/opendesk --json
```

把 bundle 安装到 `/Applications` 后启动：

```bash
open "/Applications/OpenDesk.app"
```

Finder 的“应用程序”网格应显示彩色 OpenDesk 图标；构建者可从仓库根目录运行
`APP_BUNDLE="/Applications/OpenDesk.app" bash scripts/test_app_icons.sh` 检查图标资源、Info.plist 和签名。
首次辅助功能、屏幕录制或自动化授权应针对固定的 `com.opendesk.cli` App 身份，而不是 Terminal
或临时二进制。

源码开发/验收官方产品包可显式运行：

```bash
./dist/opendesk -app apps/opendesk -allow-recorder-capture -console-mode script
```

需要带一次性脚本参数时仍可使用：

```bash
./scripts/open_macos_app.sh -script examples/mac/request-macos-permissions.js -timeout 2
```

App Mode / App Builder / macOS 相关文档：

```text
docs/api/app-shell.md
docs/api/automation-app.md
docs/api/app-builder.md
docs/implementation/macos/automation-config.md
docs/implementation/macos/screenshot-troubleshooting.md
docs/implementation/macos/gocv-build-guide.md
```

## 开发与测试（需要 Go）

普通用户不需要执行本节命令。从源码构建命令行程序及配套 UI host：

```bash
make build
```

基础回归：

```bash
go test ./...
```

项目的非 UI e2e smoke 由 OpenDesk Runtime JavaScript 编排（工作目录为仓库根目录）：

```bash
./dist/opendesk -script scripts/e2e_smoke.js -console-mode script
```

真实 macOS App probe 不进入默认 smoke 或 CI，只有显式授权后才运行；其进程成功也不等于视觉通过：

```bash
OPENDESK_LIVE_E2E=1 ./dist/opendesk -script scripts/e2e_smoke.js -console-mode script
```

浏览器自动化质量与 smoke：

```text
docs/quality/browser-automation/test-matrix.md
docs/quality/browser-automation/http-smoke.md
```

整体质量规则：

```text
docs/quality/gates-and-evidence.md
docs/quality/testing-guide.md
docs/quality/failure-taxonomy.md
```

## 文档

### 项目与工程文档

入口：

```text
docs/README.md
```

当前分类：

```text
docs/
├── project/
├── architecture/
├── implementation/
├── quality/
├── integrations/
├── scenarios/
├── research/
├── plans/
└── maintenance/
```

### 用户 API 文档

唯一正式用户 API 文档根：

```text
docs/api/
```

推荐入口：

```text
docs/api/agent/README.md
docs/api/index.md
docs/api/cookbook.md
```

Agent 从 `docs/api/agent/README.md` 按当前业务步骤展开；用户总导航与 Cookbook 按需读取，不是顺序必读清单。完整合同以选中方法的 canonical Reference 为准，类型只在需要时读取。

JavaScript Runtime API contract、unit、safe smoke、Safari live 与 acceptance 测试位于
`tests/runtime-api/`，OpenDesk JS 入口为 `scripts/test_runtime_apis.js`；默认 smoke 从仓库根目录运行
`./dist/opendesk -script scripts/test_runtime_apis.js -console-mode script`，其他 mode 通过
`OPENDESK_RUNTIME_API_MODE` 选择。一次性证据只写入 `.runtime/tests/runtime-api/`；旧 shell
wrapper 已删除。

编辑器声明位于：

```text
types/*.d.ts
jsconfig.json
```

## 仓库主要目录

```text
automation/      # 桌面/视觉/系统等 runtime primitives
pkg/             # execution、HTTP、container 等核心包
polyfills/       # JavaScript runtime polyfills
jslibs/          # 内置 JS libraries
types/           # VS Code / TypeScript 声明
examples/        # 可执行示例
scripts/         # 构建、权限和 smoke 脚本
docs/            # 项目/工程文档
docs/api/   # 用户 API 文档
schemas/         # 分领域维护的 JSON Schema 数据契约
tests/**/fixtures # 按测试领域归属的可复用 fixture
docs/quality/    # 正式质量报告与评审结论
docs/research/external/ # 外部参考 manifest
.runtime/        # 运行期输出
.archive/        # 历史材料
prompts/         # 分领域维护的 AI orchestration prompts
```

## 文档与事实规则

- 当前源码和可复现测试/运行证据优先于历史文档。
- 用户 API 只维护在 `docs/api/`；任何退役接口文档均不得恢复或作为事实源。
- 报告、Prompt、运行日志和历史总结不要直接堆进 `docs/` 根目录；正式质量报告归入 `docs/quality/` 对应领域，运行报告归入 `.runtime/`。
- 当前文档不要使用 `_V2`、`FINAL`、`COMPLETE_SUMMARY` 等文件名保存版本历史；版本历史由 Git 负责。

仓库文档治理规则见：

```text
docs/maintenance/repository-documentation-map.md
docs/maintenance/repo-file-lifecycle-policy.md
```
