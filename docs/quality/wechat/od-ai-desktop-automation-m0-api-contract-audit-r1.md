# OpenDesk Desktop Automation M0 — Runtime API、源码 Owner 与历史证据差距审计 R1

- 任务 ID：`OD-AI-DESKTOP-AUTOMATION-M0-API-CONTRACT-AUDIT`
- 日期：2026-12-14
- 仓库：`shopable-ai/opendesk`
- 分支：`master`
- 指定基线：`47d5cd9e06b5cc16eb542d51ab5fdef113330ed4`
- 审计时远端 HEAD：`4b633b8c2a1013b7c921a41bfa6ed30d7f73761d`
- 性质：只读源码/API/测试/历史证据审计；未运行桌面测试，未操作真实微信，未修改 Runtime 业务代码。

## 1. 执行结论

**当前不需要新增第二套桌面自动化 Runtime，也没有证据支持本轮新增通用 Go/Native API。** OpenDesk 已有 Window、Accessibility、Screen/Page Screenshot、Vision/OCR、UI Perception Resolver、Keyboard/Mouse、HardwareKeyboard/ESP32HID、Execution、LLM 与 Agent 能力。确定性业务流程应先由现有 API + 普通 JavaScript helper 组合。

当前最重要的真实缺口集中在微信业务数据可信度，而非基础输入/截图能力：

1. 微信 AX 历史上只暴露窗口外壳，未取得可信会话/消息字段。
2. OCR/Vision 只能产生图像候选与 image-pixel bbox，不能建立联系人、会话或消息身份。
3. 中文 IME 历史失败，不能由 ASCII HID 成功外推。
4. 发送方、消息身份、登录状态与发送后读回仍需要针对当前微信版本做受控只读/实机验证。
5. 取消并非所有原生调用都能硬取消；尤其 Accessibility 明确报告 `hardCancel: false`，不能把 Promise 拒绝当作动作未发生。

因此：**M1 应先做只读窗口与页面状态识别；不做联系人搜索，不写输入框，不发送消息。**

## 2. 基线漂移与范围

指定提交 `47d5cd9e` 到当前 `master` 的比较结果为 ahead 3 / behind 0，差异文件仅：
- `docs/frameworks/README.md`
- `docs/frameworks/tree-evidence-driven-reasoning.md`
- 新增 `docs/frameworks/tree-task-format-guide.md`

该差异是树形任务格式文档链接/指南，不改变本轮 Runtime 能力判断。后续源码审计以当前 `master` 为准，指定 SHA 保留为任务锚点。

已读取：
- `AGENTS.md`
- `docs/architecture/desktop-automation/wechat-adapter-and-workflows-r1.md`
- `docs/quality/wechat/od-ai-desktop-automation-r1-baseline.md`
- `docs/frameworks/tree-evidence-driven-reasoning.md`
- 本轮涉及的 `docs/api` Reference、Agent API 入口、关键 Go/Native 源码与现有 Runtime API 测试文件。

**执行环境限制：** 当前连接提供 GitHub 仓库读写，但不提供本机 shell/Runtime 执行器。因此没有运行 `node scripts/api-docs.js read ...` 生成 CLI 阅读账本，也无法核对本地工作区未提交修改；相关结论不冒充已执行。API Reference 正文按远端同一 `master` 文件直接核对。正式 M0-E 的最终闭环仍需本地/具备仓库执行器的环境补齐阅读账本、构建版本与测试运行状态。

## 3. Runtime 能力地图与 Owner 矩阵

状态含义遵循树形证据规范。此处 SOURCE_CONFIRMED 表示当前源码与公开 Reference 存在；不等于当前机器已授权或已实测。

| Capability | Public API / Contract | Source Owner | Platform / Permission | Tests & Evidence | 当前判断 / Recommendation |
|---|---|---|---|---|---|
| App / Process identity | `App.get/list/isRunning/waitForLaunch`；`window.getCapabilities` | App Runtime；`automation/window_manager_core.go`；平台 window manager | macOS/Windows 有平台实现；Linux 使用 stub/unsupported 路径。进程身份与窗口身份必须分开 | `tests/runtime-api/single/app.js`、window tests | SOURCE_CONFIRMED。复用；M1 以 bundle/executable/PID 核验，不凭显示名 |
| Window discovery | `window.list/get/getWindowByTitle/getActiveWindow` | `automation/window_manager_core.go`、`window_manager_darwin.go`、`window_manager.go`、`window_manager_stub.go` | macOS/Windows；Linux 当前无同等桌面 backend。标题查询必须唯一 | `tests/runtime-api/live/window.test.js`、`window-target.js`、`window-list-pid.js`、`windows-window-live.js` | SOURCE_CONFIRMED；历史微信窗口定位继承 HISTORICALLY_VERIFIED。复用 |
| Exact foreground window | `window.getAppWindow({pid, exePath})`、`window.current(info)`、`window.activate(info)` | `automation/window_manager_core.go`、`window_manager_darwin.go` | `getAppWindow` 仅 macOS；要求 PID + executable 精确匹配、前台校验及 AX 权限 | `window-app-scoped.js`、`window-current-owned-macos.js`、`window-app-watch.js` | SOURCE_CONFIRMED；适合作 M1 身份入口。不可把窗口快照当永久句柄 |
| Window content | `window.content()`、`window.getContent(selector)` | `automation/window_content.go`、`window_content_ax_darwin.go` | AX 可读文本汇总；能力依目标应用暴露内容与权限 | `tests/runtime-api/window-content.js` | SOURCE_CONFIRMED；不是业务消息 API。历史微信失败不可被通用窗口文本读取覆盖 |
| Accessibility snapshot/find/read/perform | `Accessibility.snapshot/find/read/perform/release` | `automation/accessibility.go`、`accessibility_runtime.go`、`accessibility_backend_darwin.m`、`accessibility_backend_windows.go`、`accessibility_uia_windows.go` | macOS AX、Windows UIA；Experimental；macOS TCC Accessibility；受信本机 execution 能力授权；Linux unsupported | `tests/runtime-api/accessibility.js`、`accessibility-lifecycle.js`、`accessibility-native-macos.js`、`accessibility-real-app-about-macos.js`、Windows tests | SOURCE_CONFIRMED。ref 仅当前 execution 有效；Snapshot 有 complete/truncated；达到限制不能当完整树。复用 |
| Accessibility cancellation/lifecycle | request deadline、execution-owned ref、`release`、teardown | `automation/accessibility_runtime.go`、平台 backend | 原生 in-flight provider 调用不可保证硬取消；公开能力明确 `hardCancel:false` | lifecycle、limits、native fixture tests | SOURCE_CONFIRMED。JS 超时不能证明 native action 未提交；unknown 必须只读对账 |
| Screen / Page screenshot | `Screen.screenshot` 是 `page.screenshot` alias；`page.screenshot({target:'screen'|'activeWindow'...})` | `automation/page.go`、`automation/screen.go` | 平台采集实现及 Screen Recording/TCC 权限依 target；截图与 display logical/pixel 坐标必须区分 | `tests/runtime-api/live/screen.test.js`、`live/capture-screen.test.js`、`single/screen.js` | SOURCE_CONFIRMED；历史微信截图 HISTORICALLY_VERIFIED。不得重跑成功 POC |
| Screen selector / recording | `Screen.selectRegion`、`Screen.startRecording`、`Screen.getCaptureCapabilities` | `automation/screen_capture.go`、`screen_capture_darwin.go`、`screen_capture_other.go` | 当前 selector/recording 主要 macOS Experimental；非 macOS 返回 unsupported backend | `screen_capture_darwin_test.go`、`screen_capture_test.go` | SOURCE_CONFIRMED。不是 ScreenCaptureKit frame stream；capability 中 `frameStream.supported=false/status=notImplemented` |
| Vision OCR | `Vision.runOCR`、`Vision.getCapabilities`；legacy `OCR.extractText`、deprecated `Vision.detectUI` | `automation/vision.go`、`vision_apple_provider.go`、`vision_tesseract_provider.go`、`ocr.go` | macOS 默认 Apple Vision；其他平台默认 Paddle/provider 配置；Tesseract 是独立纯文本 OCR 路径 | `tests/runtime-api/unit/vision.test.js`、`unit/ocr.test.js`、`single/vision.js`、`single/ocr.js` | SOURCE_CONFIRMED。bbox 是输入图片像素坐标，不是屏幕逻辑坐标；OCR 仅候选 |
| Vision layout / template | `Vision.analyzeLayout`、`ImageColor.findImage(s)`、`UI.findImages` | `automation/vision_layout.go`（需随本地 packet 复核）、`automation/vision.go` 与 image-color owner | 依图片输入与 provider；不自动拥有输入动作 | `unit/vision-layout.test.js`、`live/image-template-active-window.test.js` | SOURCE_CONFIRMED（公开合同）；按需复用，不为微信先引入 OpenCV |
| UI Perception Resolver | `UI.findText(s)`、`UI.tapText(s)`、`UI.tapTargets`、`UI.within(win)` | `docs/api/desktop-ui.md` 定义合同；Go Runtime 内部 Resolver/Accessibility/OCR owner（需本地 packet 进一步定位精确文件） | 本地观察；文本候选由 AX 与 OCR 融合；cloud visual 默认关闭 | `tests/runtime-api/ui.js`、`ui-semantic-targets.js`、`ui-taptexts-native-macos.js`、`ui-scope-locator-native-macos.js` | SOURCE_CONFIRMED。优先使用既有 UI 层，不在 JS 自建 OCR fallback；序列等待为 Experimental |
| Keyboard | `keyboard.type/press/down/up/combination` | `automation/keyboard.go`、`keyboard_type_darwin.go`、平台输入实现 | macOS/Windows 的能力与文本注入机制不同；macOS 需相应输入/辅助权限 | `tests/runtime-api/unit/keyboard.test.js`、`live/keyboard.test.js` | SOURCE_CONFIRMED；ASCII/普通键盘历史证据不证明中文 IME。中文 IME 历史 FAILED |
| Mouse | `mouse.click/clickPoint/move/down/up/wheel/getPos` | `automation/mouse.go`、`mouse_permission_darwin.go`、平台事件 owner | macOS Accessibility/Input Monitoring 权限按操作要求；Windows 使用原生输入 | `unit/mouse.test.js`、`live/mouse.test.js`、`live/wheel.test.js` | SOURCE_CONFIRMED。必须使用当前窗口/显示器逻辑坐标，动作后独立读回 |
| HardwareKeyboard / ESP32 HID | `HardwareKeyboard.getCapabilities/status/tap`；`ESP32HID` 兼容 facade | `automation/esp32_hid.go`、`internal/esp32usbhid/hid.go`、`hid_darwin.go`、`platform_windows.go`、`extensions/esp32-usb-hid/` | macOS 与 Windows x64 具备 USB/C2 原生实现；需要受信本机 execution、匹配 ESP32-S3、USB vendor interface、固件 `0.2.0-usb-dev`、账本/设备身份 | `tests/runtime-api/esp32-usb-hid.js`；固件/协议与历史实机验收文档 | SOURCE_CONFIRMED；2026-12-14 基础 HID HISTORICALLY_VERIFIED。Wi-Fi/Linux 未验证；Windows 源码存在不等于 Windows 实机已验证 |
| Execution / JS lifecycle | `Execution.*` 只读上下文；Promise/async-await；AbortController 供支持 signal 的 API | `docs/api/execution.md`、`docs/api/runtime.md`、Runtime execution owner；Accessibility/Screen/Command 各自管理资源 | JS Runtime 多入口；停止整个 execution 由 CLI/Runner/transport 控制面执行；无 `Execution.cancel()` | `tests/runtime-api/unit/execution.test.js`、`async-lifecycle.js`、`page-wait*`、`accessibility-lifecycle.js` | SOURCE_CONFIRMED。取消是资源 owner 合同，不是 Promise.race；不可回滚已发生输入 |
| LLM | `LLM.generate/getCapabilities` | `docs/api/llm.md`；共享 LLM Runtime / execution-owned HTTP | 依 Profile、协议、credential、HTTPS 与授权 | `tests/runtime-api/llm-runtime.js`、`unit/llm.test.js` | SOURCE_CONFIRMED。当前没有共享多模态 image transport；不能把图像上传/云端视觉视为已有 |
| Agent | `Agent.run/getCapabilities` | `docs/api/agent.md`；复用 Command owner 和当前 Execution，不建第二套进程管理 | 当前 Codex/Claude Code adapter；本地 Command 授权；配置/认证/可执行程序分开判定 | `tests/runtime-api/agent-runtime.js`、`agent-real-cli.js`、`unit/agent.test.js` | SOURCE_CONFIRMED。Agent 适合不确定性决策/文本理解，不应每步重定位和点击，也不能直接获得微信业务身份真值 |

### 关键 API 合同结论

- Window：`WindowInfo` 包含 id/title/pid/geometry/executable/foreground/focus 等；id 是当前观察 identity。窗口关闭/重建后重取。标题匹配歧义时 fail closed。
- Accessibility：scope 必须明确；selector 的 role/name/identifier 精确 AND 匹配；默认 maxDepth=8、maxNodes=1000，最大 64/5000；结果显式 complete/truncated；ref 不可跨 execution 或窗口重建复用。
- Screen：`Screen.screenshot` 复用 Page screenshot；截图像素、屏幕逻辑坐标、显示器缩放不是同一坐标空间。
- Vision：`Vision.runOCR` 输出 line text/confidence/image-pixel bbox；provider failure 与成功但零候选必须区分。
- UI：文本查找/点击已在 Resolver 内协调 AX 与 Native OCR；目标歧义/搜索不完整/陈旧时 fail closed；提交后或 unknown 不换 backend 重试。
- Keyboard/Mouse：公开 API 是输入动作，不自带微信业务身份与发送结果 Oracle。
- HID：`acknowledged` 只代表协议 ACK/设备执行与释放条件满足，不代表目标 App 已显示正确文本；草稿仍需 AppKit/UIA/AX 独立读回。
- Agent/LLM：有各自 timeout/signal，但 execution cancel 由原生 owner 负责；Agent 默认不重跑整任务；LLM 仅有文本协议，当前没有共享多模态桌面图像 transport。

## 4. macOS / Windows / Linux 支持矩阵

| 能力 | macOS | Windows | Linux | 重要限制 |
|---|---|---|---|---|
| Window | SOURCE_CONFIRMED | SOURCE_CONFIRMED | UNKNOWN / stub unsupported | 不将 Linux stub 视为功能支持 |
| Exact foreground app window | SOURCE_CONFIRMED | NOT_SUPPORTED（该精确 AX API） | NOT_SUPPORTED | `window.getAppWindow` 明确 macOS only |
| Accessibility | SOURCE_CONFIRMED / Experimental | SOURCE_CONFIRMED / Experimental | NOT_SUPPORTED | Windows UIA 部分动作不支持；in-flight 不硬取消 |
| Screenshot | SOURCE_CONFIRMED | SOURCE_CONFIRMED（按 Page/backend capability） | UNKNOWN | 本轮未运行跨平台 live test |
| Region select / recording | SOURCE_CONFIRMED / Experimental | NOT_SUPPORTED | NOT_SUPPORTED | 不是 ScreenCaptureKit 实时帧流 |
| Apple Vision OCR | SOURCE_CONFIRMED | NOT_SUPPORTED | NOT_SUPPORTED | Windows/Linux 可走配置的其他 provider，不是 Apple Vision |
| Paddle/Tesseract OCR | SOURCE_CONFIRMED / 配置依赖 | SOURCE_CONFIRMED / 配置依赖 | UNKNOWN / 配置依赖 | provider 存在不代表已安装/已配置 |
| UI Perception | SOURCE_CONFIRMED | SOURCE_CONFIRMED（能力依赖） | UNKNOWN | 必须读取 capability，不推断全平台同等 |
| Keyboard / Mouse | SOURCE_CONFIRMED | SOURCE_CONFIRMED | UNKNOWN | 输入授权/IME/布局差异仍需目标机实测 |
| HardwareKeyboard USB/C2 | SOURCE_CONFIRMED | SOURCE_CONFIRMED（x64） | NOT_SUPPORTED / 未实现 | Windows 实机未验证；Linux 不应推断可用 |
| Agent / LLM | SOURCE_CONFIRMED | SOURCE_CONFIRMED（Runtime/CLI 配置依赖） | UNKNOWN | backend executable、auth、权限必须分别检查 |

注：SOURCE_CONFIRMED 仅代表平台源码/合同存在。没有目标 OS 的 live 证据时不得标 HISTORICALLY_VERIFIED 或 CURRENTLY_VERIFIED。

## 5. ScreenCaptureKit 专项判定

当前公开 `Screen.screenshot/page.screenshot` 与 `Screen.selectRegion/startRecording` 是不同能力：
- 截图走现有 Page screenshot owner。
- 选区/录屏走 `automation/screen_capture.go` 与 macOS `screen_capture_darwin.go` backend。
- 当前录屏 backend 名称为 `darwin-screencapture-video`；非 macOS 明确返回 unsupported。
- Screen capture capability 的 `frameStream` 默认补为 `supported:false, status:'notImplemented'`。

因此当前没有证据表明已经实现 ScreenCaptureKit 实时帧流或高效持续窗口捕获。ScreenCaptureKit 可以是未来有明确需求时的 Native Extension/helper 增强，但它不是 M0 的阻塞项，也不能在本轮重复开发截图/屏幕共享。

## 6. 历史实机证据继承

| 历史事件 | 状态 | 本轮处理 |
|---|---|---|
| ESP32 USB 发现、C2 ACK/CRC、ASCII 键盘、基础鼠标 | HISTORICALLY_VERIFIED | 继承 2026-12-14 记录；不重跑 |
| TextEdit AX 读回 | HISTORICALLY_VERIFIED | 仅证明 TextEdit，不外推微信 |
| 中文 IME | FAILED | 保留失败，不改写为 NOT_TESTED |
| 微信截图读取、系统屏幕共享 | HISTORICALLY_VERIFIED | 用户历史确认成功；不重复 POC |
| 微信 4.1.10 AX/OCR（2026-10-29） | HISTORICALLY_VERIFIED / BLOCKED | AX 未获可信会话/消息字段；OCR 8 行候选不构成身份 |
| 微信双机接入预检（2026-10-30） | BLOCKED | 远端 AX 权限 denied、重新登录提示；原因不确定；发送/草稿写入均为 0 |
| 微信 4.2.0 只读核对（2026-11-06） | HISTORICALLY_VERIFIED / BLOCKED | AX 仅窗口外壳 5 节点；OCR 14 行候选；实时可靠消息读取未通过 |
| 微信 4.2.1（2026-12-02 环境记录） | HISTORICAL_CONTEXT | 版本线索，不是当前现场验证 |
| 微信当前安装状态 | NOT_TESTED | 本轮禁止连接/操作真实微信 |

证据限制：AX 遍历完整只代表当时可见 AX 树遍历完成；OCR 文本/bbox/头像/显示名/坐标不能替代联系人 ID、会话 ID、消息 ID、发送方身份或发送成功回执。

## 7. 微信业务依赖与能力缺口

| 微信问题 | 已有能力 | 当前结论 | 状态 / 后续 |
|---|---|---|---|
| 识别微信主窗口 | App identity + Window PID/executable/WindowInfo | 可在 M1 通过精确进程和窗口身份建立候选；不能仅靠标题 | SOURCE_CONFIRMED；M1 只读验证 |
| 判断登录状态 | Window、AX、OCR、UI observation | 没有通用“微信登录状态”API；需要微信页面状态 Adapter 与可观测证据 | UNKNOWN；M1 验证 |
| 读取页面结构 | Accessibility snapshot/find/read | Runtime 有能力，微信历史 AX 只暴露窗口外壳 | HISTORICALLY_VERIFIED / BLOCKED；不宣称可读消息 |
| Vision 补充 AX | Screenshot + Apple Vision OCR + UI Resolver | 能提供局部可见文字候选和位置；不能证明业务身份 | SOURCE_CONFIRMED；M1 只读验证 |
| 联系人身份 | AX identifier/value 或可见候选 | 历史没有可信稳定身份字段；显示名/头像/文本不可作唯一身份 | UNKNOWN；M2 前置 |
| 消息身份/发送方 | AX tree 或 OCR 行 | 当前无可靠稳定消息 ID/发送方归属证据 | UNKNOWN；M4 前置 |
| 发送后独立读回 | Accessibility/UI readback、窗口内容、OCR | 通用读回路径存在；微信消息级 Oracle 尚未证明 | NOT_TESTED / 历史 BLOCKED；M3 不可开始 |
| 中文输入 | keyboard.type / HardwareKeyboard | 历史 IME FAILED；ASCII HID 成功不代表中文输入可用 | FAILED；后续单独验证 |
| 未知动作结果 | actionState、HID 状态与只读重查 | 现有机制支持停止/对账，不允许自动重发 | SOURCE_CONFIRMED |

## 8. 三种方案比较与决策

先排除不满足约束的方案：
- 另建截图/OCR/AX/键鼠/HID Runtime：重复建设，排除。
- 把 Agent 当作每一步视觉猜测和点击执行器：不可重复、难以验证，排除。
- 当前就扩展 ScreenCaptureKit：没有 M1 必要性证据，暂缓。
- 在 JS 中复制 AX/OCR provider chain：绕过既有 Resolver 与生命周期 owner，排除。

| 维度 | A 直接使用现有 API + JS Function | B 少量通用 JS helper | C 扩展 Go/Native Runtime |
|---|---|---|---|
| 开发成本 | 最低 | 低 | 高 |
| 复用范围 | 现有能力直接复用 | 可跨多个 Adapter 复用小型组合 | 只有真实缺失的原生能力可广泛复用 |
| 性能 | 满足 M1 观察/编排 | 通常无显著性能影响 | 原生热点/实时采集时可能更优 |
| 稳定性 | 取决于 API 合同和调用正确性 | 可统一 deadline、证据与停止语义 | 需承担更多平台/生命周期复杂度 |
| 跨平台 | 继承底层 capability 差异 | 可封装差异但不能制造平台能力 | 需要每个平台 owner 与测试 |
| 维护成本 | 最低 | 低到中 | 最高 |
| 测试成本 | 复用既有 API tests + 少量业务 fixture | helper contract + 集成测试 | Go/native、Runtime、跨平台、权限与实机多层测试 |
| 应用扩展 | 适合快速验证单一应用 | 适合多 Adapter 共用稳定流程 | 适合真正通用、跨应用的系统级能力 |

**决策：先 A，再按复用价值采用 B；C 必须由明确缺口驱动。** 目前没有已证实的缺失通用能力需要新增 Runtime。若 M1 发现当前 API 无法提供必要的窗口 generation/observer 或可信截图帧能力，再提交独立缺口证据和 ADR，不预先实现。

## 9. M1 最小只读实施方案

### 输入
- 受信本机 OpenDesk Runtime 和明确允许的只读 execution。
- 当前微信 App 的 bundle ID / executable 路径（先从本机 App 元数据只读确认）。
- 用户已授权的 macOS Accessibility 与 Screen Recording 状态；不得由脚本修改授权。
- 用户确认允许观察的微信窗口范围；不读取聊天正文或其他会话。

### JS 组合边界
1. 读取 `App.getCapabilities()` 与 `window.getCapabilities()` / `Accessibility.getCapabilities()`。
2. 通过 App identity 解析唯一微信 PID/executable；不按标题盲选。
3. 使用 `window.getAppWindow({pid, exePath})` 获取前台 AX 焦点窗口；如不满足前台/权限条件则停止。
4. 通过 `window.current(info)` 检查同一窗口 identity 与几何是否仍有效。
5. 在获准范围内获取一次窗口截图；只读，不调用 keyboard/mouse/tap。
6. 若 AX 可用，执行受限 `Accessibility.snapshot({within: win, maxDepth, maxNodes, timeout})`，记录 complete/truncated、role/name/identifier/value 属性来源与树统计；总预算内释放本轮创建的 refs。
7. 使用 `Vision.runOCR({imagePath, lang:'zh'})` 产生可见文本候选；记录 provider、confidence、image-pixel bbox 与截图尺寸。不得将 bbox 直接当屏幕坐标。
8. 形成 `PageStateCandidate`：`unknown / login-or-security / main-window / conversation-list / conversation / search / modal`。状态必须附来源和置信度；不能唯一判定时返回 unknown。
9. 再次核对窗口 identity；输出脱敏 JSON 观察结果与证据文件路径。

### M1 禁止
- 不输入、不搜索、不点击、不切换会话、不发送消息。
- 不自动读取聊天内容、客户资料、其他窗口或未授权侧栏。
- 不把 OCR 命中或 AX 节点数当作登录成功/联系人身份。
- 不在权限不足时自动切换 Computer Use、鼠标或 HID 兜底。

### M1 验收
- 微信 PID 与 executable 精确匹配；窗口快照有有效 ID、PID、bounds。
- 窗口切换/关闭/重建能被识别为 stale 并停止。
- AX 树完整性有明确 complete/truncated；权限/timeout/backend error 不被转换为空树。
- OCR provider 成功与 provider failure 可区分；bbox 坐标空间明确。
- 状态分类有证据和 unknown 兜底；不访问聊天内容，不发生输入副作用。
- 保留运行版本、权限状态、截图/AX/OCR 证据与实际测试结果。当前没有 M1 实机验收。

## 10. 缺口清单与责任归属

| Gap ID | 缺口 | Owner / 责任层 | 下一步 | 本轮决策 |
|---|---|---|---|---|
| G-01 | 微信当前 App/PID/窗口与登录状态未现场核验 | M1 JS observer + App/Window Runtime | 只读现场核验 | M1 |
| G-02 | 微信 AX 是否暴露可用业务树仍未知，历史仅窗口外壳 | 微信 Adapter（消费 Accessibility Runtime） | 只读 AX snapshot | M1 |
| G-03 | 会话/联系人稳定身份缺失 | 微信 Adapter / 业务证据模型 | M2 候选与唯一性研究 | 不扩 Runtime |
| G-04 | 消息 ID、发送方归属、分页去重缺失 | 微信 Adapter / Workflow | 依赖可信页面/会话 | M4 前不做 |
| G-05 | 中文 IME 输入历史失败 | Keyboard/HID Native Owner + 测试 | 独立中文 IME 资格任务 | 不在 M0 重测 |
| G-06 | Accessibility 原生调用不能硬取消 | Accessibility Native Owner | 保留 bounded timeout + unknown/对账语义 | 当前可接受；不假称可硬取消 |
| G-07 | ScreenCaptureKit 实时帧流未实现 | ScreenCapture Native Owner | 仅在 M1 证明截图不足后提案 | 暂缓 |
| G-08 | CLI API reading packet 与本机 worktree 状态未核验 | 仓库执行环境 | 在本机按 AGENTS.md 运行阅读工具与 git status | M0-E 最终闭环前补齐 |
| G-09 | Windows HID / UIA 仅源码和测试资产确认，未获当前 Windows 实机证据 | Windows Native Owner / QA | 目标机 live gate | 不阻塞 macOS M1 |

## 11. 评分与独立评审

本轮没有真正独立的外部评审执行记录，按任务书规则不虚构专家分数：

| 评审领域 | 状态 | 评分 |
|---|---|---:|
| 产品 / 需求 | NOT_SCORED | — |
| OpenDesk 架构 | NOT_SCORED | — |
| macOS Native | NOT_SCORED | — |
| HID / 设备 | NOT_SCORED | — |
| Vision | NOT_SCORED | — |
| JS Runtime | NOT_SCORED | — |
| Workflow | NOT_SCORED | — |
| QA / 可靠性 | NOT_SCORED | — |

算术平均综合评分：**NOT_SCORED**（没有可参与平均的独立评分样本）。本报告是证据审计，不将“文档完整度”伪装为实现质量评分。

## 12. M0 状态树与最终状态

- [x] M0-A：远端仓库、分支、HEAD 与权威文档恢复
  - 证据：当前 master `4b633b8c`；指定锚点 `47d5cd9e`；两者差异仅为三项框架文档变更。
- [x] M0-B：历史微信 AX/OCR、HID、截图、IME 成功/失败证据继承
  - 证据：R1 baseline 与历史质量文档索引；未重测已成功项目。
- [x] M0-C：关键 Go/Native Owner 初步映射
  - 证据：本报告第 3 节源码路径与平台实现。
- [x] M0-D：相关公开 API Reference、平台限制、测试资产核对
  - 证据：本报告第 3–5 节；未把源码/测试文件存在写成测试通过。
- [ ] M0-E：最终合同与环境闭环
  - 剩余：在仓库执行环境运行 `node scripts/api-docs.js plan/read/verify` 对所选方法生成并核对完整 reading packet；检查本地 `git status`；按需要确认构建版本和公开测试运行记录。不得因此重跑微信截图、屏幕共享或 HID 基础实机成功测试。
- [ ] M1：微信只读页面/状态识别
  - 依赖：M0-E 的本地合同/环境闭环；用户授权的只读微信现场。
- [ ] M2：联系人身份验证
  - 依赖：M1 稳定窗口/页面状态。
- [ ] M3：单次受控发送与独立读回
  - 依赖：M2 可信身份；本轮未授权。
- [ ] M4：未读私聊读取
  - 依赖：可信会话/消息身份。
- [ ] M5：AI 客服
  - 依赖：M4、知识源与审批。
- [-] M6：群聊/@
  - 暂缓到私聊链路通过后。

**M0-E 不标记完成。** 本轮已完成远端源码与 Reference 的主体差距审计，但本地执行器缺失使 AGENTS.md 要求的 API reading packet、工作区状态和运行记录无法闭环。该限制不影响核心架构决策：先复用现有 Runtime，不新增通用能力；M1 从只读窗口身份与页面观察开始。
