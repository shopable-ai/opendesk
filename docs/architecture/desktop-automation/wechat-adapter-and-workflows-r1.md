# OpenDesk macOS 微信自动化适配与 Workflow 架构 R1

状态：架构研究与阶段规划基线；不是已实现功能声明，也不授权真实微信写操作。

## 1. 目标与边界

在 OpenDesk 既有桌面自动化 Runtime 上构建可复用自动化能力，当前首个应用是 macOS 微信。长期支持指定联系人、身份确认、消息读取/发送、未读私聊、AI 客服、群聊和 @ 提醒。

通用能力由 OpenDesk Runtime 提供；微信 Adapter 解释微信业务语义；JS Automation Functions 组合稳定操作；Recipe/Workflow 控制业务流程；Agent 负责不确定决策；Verification 独立判断结果。

禁止复制第二套截图、OCR、Accessibility、输入、窗口或通用 Locator Runtime。

## 2. 现有架构与职责映射

| 目标逻辑层 | OpenDesk 现有归属/入口 | 当前边界 |
|---|---|---|
| Device Layer | internal/esp32usbhid/、extensions/esp32-usb-hid/ | USB 设备发现、C2 协议、设备身份和硬件传输；不是页面理解层 |
| Input Layer | automation/keyboard.go、automation/mouse.go、automation/esp32_hid.go | OS 键鼠与外接 HID 是不同输入路径；当前 JS 已有 HardwareKeyboard 与兼容 ESP32HID |
| Window Layer | automation/window_manager.go、window_content.go、app_window_darwin.go | 应用/进程/窗口身份、前后台、几何和窗口内容；每次动作前应重新验证 |
| Vision Layer | automation/screen_capture.go、vision.go、vision_apple_provider.go、ocr.go | 截图、Apple Vision OCR、图像/布局分析；OCR 只能产生可见文字候选 |
| Accessibility Layer | automation/accessibility.go、accessibility_backend_darwin.m | macOS AX / Windows UIA 原生结构和动作；实际覆盖取决于目标应用暴露情况 |
| Application Adapter | docs/architecture/desktop-automation/app-adapter-contract.md 定义的职责 | 微信页面、会话、消息、联系人和业务状态映射；不得复制底层观察能力 |
| Automation Function | 普通 JS helper / 现有 Runtime API | 可复用、确定性的单一操作，如识别页面、搜索候选、读消息、验证草稿 |
| Workflow Layer | 普通 JS Recipe 与现有 Agent-to-Recipe 体系 | 控制步骤、循环、去重、部分完成、停止和交接；无需先造新 Workflow Runtime |
| AI Agent Layer | LLM.generate()、Agent.run() 与普通 JS 组合 | 处理歧义、意图分类、回复建议；不能把模型输出当作联系人身份或发送成功事实 |
| Verification Layer | Action Target / App Adapter / Recipe 的后置条件和证据合同 | 横切各层；动作回执、UI 状态与业务结果分开判断 |

这些层不是一条必须逐层经过的线性流水线。Vision 与 Accessibility 是并行观察来源；Window 是观察/动作的共同作用域；Verification 横切整个执行链。

## 3. 关键架构决策

### ADR-1：沿用既有 Runtime，不另建桌面自动化框架

Go/native 是平台资源和生命周期 owner；JavaScript 是业务编排和确定性函数层。需要 Apple 原生框架时可使用 Swift/Objective-C 小型 helper，但必须通过现有 Native Extension/Runtime 合同，不新建第二套进程管理、权限和协议。

### ADR-2：Go 与 JavaScript 是主线，Swift 是平台桥接

- Go：复用现有 Runtime、窗口、输入、截图、AX 和 native resource owner，适合稳定跨平台公共机制。
- JavaScript：负责应用 Adapter、Automation Function、Recipe、业务数据流和条件分支；不是 Node.js，也不能假设完整 Node API。
- Swift/Objective-C：仅在 ScreenCaptureKit、Vision、AppKit、AX 等 Apple 专有能力需要时使用；不是重写全部业务。
- Python：适合离线研究、数据处理、固件工具和测试辅助，不进入核心桌面 Runtime 热路径。
- Java：当前 macOS 桌面自动化链路没有明确收益，不作为本项目主实现语言。
- OpenCV：在模板匹配、几何/图像差分有明确需求时使用；不是 OCR、AX 或语义识别的默认替代品。

### ADR-3：优先使用 Accessibility 读取结构，Vision 补充缺失信息

优先评估 AX 可读字段、父子关系、role、identifier、value 和动作；不可用或不足时才用 OCR/图像作为候选补充。微信历史 AX 只暴露窗口外壳节点，不能把其他 App 的 AX 成功外推到微信。Apple Vision OCR 已有 provider，但其置信度不能证明会话身份、消息归属或发送方。

### ADR-4：HID 是输入执行器，不是自动化大脑

HID 只负责键鼠事件；不负责窗口、页面、目标身份、消息读取或结果验证。OS 输入与 ESP32 USB HID 必须作为可选执行 backend，而不是在结果未知时自动切换 backend 重放同一动作。

### ADR-5：Adapter 与 Recipe 分离

Adapter 把界面事实映射为 WeChatWindow、WeChatPageState、ConversationCandidate、MessageCandidate、DraftState 等应用对象，并保留证据引用和可信等级。

Automation Function 提供小而稳定的函数，例如 getWeChatWindow()、observeWeChatState()、findConversationCandidates(query)、readVisibleMessages(scope)、prepareDraft(conversationId,text)、verifyDraft(...)。这些是设计目标名，不代表现有公开 API。

Recipe 决定搜索、消歧、读取、发送、分页、去重、循环和停止。AI 只在需要理解语义或生成回复时介入。

## 4. 业务对象与身份规则

- AppIdentity：bundle ID、主 executable、PID 和运行实例。
- WindowIdentity：当前窗口 ID、所属 PID、标题、几何、焦点和观察时间。
- PageState：会话列表、私聊、群聊、搜索结果、登录/安全提示等有限状态。
- ConversationCandidate：显示名、头像/备注等可见属性、候选来源、证据、匹配状态。
- ConversationIdentity：只有可靠且可复核的业务标识才可建立；显示名、头像、行号、坐标或 OCR 文本 hash 不得伪造稳定 ID。
- MessageCandidate：正文、可见时间、气泡位置、发送方候选、来源和置信度；OCR 行不能直接等同一条消息。
- MessageIdentity：必须有可验证稳定标识或可证明的短生命周期复合身份；不得用正文或坐标伪造永久 message ID。
- DraftState：目标会话、编辑区内容、选择区、输入法组合态、观察时间。
- 所有临时引用带 observedAt、windowGeneration 或等价失效条件；切换窗口/会话、重新登录、进程变化后必须失效。

若微信不暴露可靠身份字段，首期可以提供“人工选择并短生命周期确认”的受限只读/草稿方案，但不能宣称自动可信绑定、跨会话关联或后台无人值守客服。

## 5. 四类 Workflow

### A. 指定联系人发送消息

输入：目标联系人线索、消息正文、发送授权。

步骤：核对微信实例与登录状态 → 搜索 → 收集候选 → 唯一性/人工消歧 → 打开候选 → 独立核对会话标题/身份 → 核对输入区与草稿 → Send Guard → 发送一次 → 只读核对正确会话中的新消息。

发送门禁至少要求：窗口和会话身份新鲜且唯一、目标会话匹配、草稿内容精确匹配、无重复发送风险、用户授权覆盖本次发送。结果 unknown 时停止并只读对账，不重发。

### B. 读取未读私聊

输入：授权账号、读取范围和时间/数量边界。

步骤：读取可见会话列表 → 标记未读候选 → 逐个打开前重新解析目标 → 验证会话身份 → 读取可见消息 → 区分发送方候选 → 去重并保留来源 → 输出未确定字段。

未读标记变化不证明已完整读取；列表滚动、加载更多和结束条件属于 Recipe，不属于通用 Collection Core。

### C. AI 客服自动回复

步骤：可靠读取新消息 → 可信绑定会话和发送方 → 识别意图/风险 → 检索业务知识 → 生成候选回复 → 规则校验 → 人工批准或授权策略 → 写入草稿 → 读回草稿 → 发送 → 读回发送结果。

阶段顺序：先只读建议，再人工批准草稿，最后才考虑受控自动发送。没有可信身份、消息归属、知识来源和发送后置条件，不进入自动回复。

### D. 群聊及 @ 提醒

步骤：识别群聊而非私聊 → 确认群身份 → 解析成员/提及对象候选 → 生成 @ 目标 → 验证提及对象和文本 → 发送前门禁 → 发送 → 独立验证。

群聊与 @ 涉及更高的误发范围，应在私聊链路稳定后独立实施；不得把私聊身份规则直接视为群成员身份验证。

## 6. M0-M6 实施阶段

| 阶段 | 输入与任务 | 输出 | 验收/完成条件 |
|---|---|---|---|
| M0 能力继承 | 现有源码、API、历史报告和设备证据；核对差距，不重测已成功项 | Capability Map、证据索引、缺口 | 现有 owner、契约、测试和历史成功/失败范围清楚 |
| M1 页面识别 | 已授权微信窗口的只读元数据、截图/AX 能力 | Window/PageState observer | 区分未运行、登录/安全提示、主窗、搜索、私聊、群聊等；不执行输入 |
| M2 联系人搜索与身份 | M1 状态、候选列表与用户指定联系人 | ConversationCandidate/Identity | 唯一匹配或明确歧义；无法证明身份则停止；不发送 |
| M3 消息发送 | M2 可信身份、草稿读取和 Send Guard | 单次发送函数及结果 Oracle | 受控测试会话内发送一次并独立读回；unknown 不重试 |
| M4 未读私聊读取 | 稳定的会话身份与消息读取能力 | 未读私聊只读 Workflow | 可追踪会话、消息、发送方证据；去重/分页正确 |
| M5 AI 客服 | M4 可信消息、知识源、策略与人工审批 | 建议/草稿/受控发送 Workflow | 建议、草稿、发送分层；来源可追溯；高风险转人工 |
| M6 群聊与 @ | M2-M5 的身份/消息/发送门禁能力 | 群聊与提及 Workflow | 群身份、成员身份和 @ 目标独立验证 |

并行允许：M0 文档审计可与只读技术研究并行；M1 可并行研究 AX 与 Vision 候选方案；M2 依赖 M1 的稳定窗口/页面身份；M3 依赖 M2；M4 依赖可信会话/消息结构；M5 依赖 M4；M6 依赖身份和写入门禁。不得因并行研究而同时操作同一个真实微信桌面。

## 7. 技术验证与失效条件

- AX：窗口身份、树完整性、属性来源、引用生命周期、超时/取消和目标应用实际暴露字段。
- Vision/OCR：截图来源、窗口/区域、坐标空间、语言、bbox、confidence、误识别/漏识别与重复消息场景。
- Input/HID：设备身份、输入源、焦点、草稿前后值、ACK 与物理边沿；不得以 ACK 替代应用读回。
- Window：PID、executable、window ID、前台/焦点、几何变化、登录/重新登录后的 generation 失效。
- Workflow：部分完成、重复观察、重复消息、未知结果、暂停/恢复和只读对账。
- Security：最小数据范围、敏感内容脱敏、本地证据留存、用户授权和停止条件。

任何真实写操作之前，必须明确指定测试账号/会话、动作数量、内容、授权时限和停止条件。不得使用真实客户消息做未经授权的自动发送实验。

## 8. 明确非目标

- 不重写 Go Runtime 或另建 Electron/Tauri 桌面壳。
- 不复制 Accessibility/OCR/ScreenCapture/Input Runtime。
- 不将 OCR 结果直接当联系人/消息身份。
- 不默认依赖微信私有协议、数据库或非官方接口。
- 不用 Codex/通用 Computer Use 直接操作真实微信作为默认执行路径。
- 不在 M1/M2 未通过时提前开发自动发送和 AI 客服闭环。
- 不因方案文档或 API 声明存在就报告真实微信功能已完成。
