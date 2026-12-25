# OD-AI-DESKTOP-AUTOMATION-REASONING-R1｜基线审计与阶段状态

日期：2026-12-14
仓库：shopable-ai/opendesk
分支：master
审计 HEAD：68b978d4eba28c13f39c0cd466c35590bd7c90b4
性质：历史成果继承、源码/文档基线审计和阶段规划；不包含微信业务代码改动或真实微信写操作。

## WX-04 离线增量｜未读私聊到人工审核候选

R2 已完成本地资产复核、合成未读会话到知识建议的接线和检查点去重回归。当前进度见 [R2 质量报告与接续入口](customer-service-r2.md)。

2026-12-15。代码 1d62ba2，测试 ad79a75。以下仅更新 WX-04 的离线子项，后文保留原计划。

- [x] WX-04.1 已验证的结构化私聊输入可构造 draft 请求。群聊、己方、非未读不进入请求，身份不明、已有手工草稿或接管时交人工。
- [x] WX-04.2 单个会话处理器内按账号、会话和消息 ID 去重。同文不同 ID 独立，身份键相同但内容变化时阻止原候选。
- [x] WX-04.3 复用 Query API 适配器，模拟有来源的 FAQ 响应可生成待审建议。证据缺失、冲突、绑定过期和直接回复权限异常均不能产出候选。
- [ ] WX-04.4 下一步先核对本地已实现的消息读取入口。用脱敏数据映射到 [prepare 的输入](../../../examples/ai-customer-support/desktop/wechat-review.js)，由可信宿主确认账号、消息、最新状态与人工接管；结果到达时向 finish 提供最新观察。未证实的字段不得默认填真。
  - [ ] 接入独立审核 UI，验证跨重启去重、超时后人工恢复、多条追问合并及真实知识查询。不得把此模块作为自动发送授权。

**决策记录** 按文本去重会丢失两条同文追问，改以稳定身份去重。测试客户端的固定客户标识没有证明微信身份，不修改其自动执行入口。首轮保留人工审核，真实读写另行授权。

**复核** 在隔离 Node 环境使用仓库 Query API 适配器和上述两份文件运行 17 项测试，17 通过。仓库根目录复跑命令为 `node --test examples/ai-customer-support/tests/wechat-review.test.mjs`。测试使用合成消息、模拟 rag_raw 响应，模型调用与真实发送均为 0。未验证真实客户端、网络调用、UI 或完整测试套件。

## 2026-12-15 增量交接｜优先推进未读私聊与回复草稿

原始目标是让 macOS 上的 AI 客服识别未读私聊、理解新消息并可靠回复。用户本日确认本地已完成搜索和私信发送。以下勾选标识用户报告的功能进度。后文保留上次审计范围，M0-E、M1–M3 的正式验收需逐项匹配证据。

- [x] WX-01 本地搜索已跑通（用户确认）。
- [x] WX-02 本地私信发送已跑通（用户确认）。
  - [ ] WX-03 复用已有结果。只读核对本地脚本入口、实际输入方式、提交 SHA、推送状态、未提交改动与脱敏日志。以上信息本轮未知。
    - 核对目标是否唯一、进入后的会话身份是否匹配、是否能区分发送前已有消息与本次新增的己方消息。缺哪项只记哪项，结果不明只核对，不自动重发。
- [ ] WX-04 与 WX-03 并行，先用脱敏样本做未读私聊 Demo。
  - [ ] 区分私聊、群聊、己方消息、已处理消息和身份不明的消息。身份或新旧不明时交人工。
  - [ ] 对同一条可确认的新私聊连续回放两次，预期只产生一份可审核草稿。两条不同的新消息即使同文也应分别处理。群聊和己方消息均产生零份草稿。
  - [ ] 记录样本 ID、预期、实际、失败原因和证据位置。离线通过后再按授权验证真实只读数据。
- [ ] WX-05 人工审核回复。真实发送另需明确授权、发送前复核目标与消息、发送后独立读回。群聊 @ 延后。

**本轮边界** 先检查现有实现，沿用已有 Runtime 与 HID 能力。禁止用 Computer Use 直接操作微信，禁止为补记录重复发信。通用研发方法研究不阻塞 WX-03、WX-04。

**新对话接续指令** 读取本节和本地 AGENTS.md，核对现有工作区，保留未提交修改。先报告 WX-03 已有证据和缺口，再执行 WX-04 离线回放，输出通过与失败样本、草稿数、真实发送次数和下一步。不要将离线结果写成实机验收。

## 1. 结论

- OpenDesk 已有 Go/native 桌面自动化 Runtime、JavaScript Runtime、窗口、输入、截图、Vision/OCR、Accessibility、Recorder、Agent/Recipe 方法与 App Adapter 架构。
- 不应新建第二套通用桌面自动化 Runtime，也不应把 AI Agent 变成每一步都重新猜测并点击的执行器。
- 本轮核心缺口不是“能否截图/能否发送键盘事件”，而是微信能否提供足够可靠的会话身份、消息身份、发送方归属和业务后置条件。
- 推荐顺序：只读页面识别 → 联系人候选和身份验证 → 单次受控发送 → 未读消息读取 → AI 客服 → 群聊/@。

## 2. 仓库基线与关键文件

HEAD 如上。仓库为 public，当前连接具备读取与写入权限。

关键架构文件：
- docs/frameworks/automation-framework.md
- docs/frameworks/automation-problem-solving-framework.md
- docs/frameworks/demonstration-to-automation-pipeline.md
- docs/architecture/desktop-automation/README.md
- docs/architecture/desktop-automation/app-adapter-contract.md
- docs/architecture/desktop-automation/native-accessibility.md
- docs/architecture/desktop-automation/action-target-model.md
- docs/architecture/desktop-automation/structured-ui-collection-reading.md
- docs/architecture/runtime-capability-contract.md
- docs/architecture/llm-agent-runtime.md
- docs/api/agent/README.md

关键源码：
- automation/accessibility.go、automation/accessibility_backend_darwin.m
- automation/esp32_hid.go、internal/esp32usbhid/、extensions/esp32-usb-hid/
- automation/keyboard.go、automation/mouse.go
- automation/screen_capture.go、automation/screen_capture_darwin.go
- automation/vision.go、automation/vision_apple_provider.go、automation/ocr.go
- automation/window_manager.go、automation/window_content.go、automation/desktop_vision.go

## 3. 历史证据继承表

| 能力/事件 | 证据状态 | 结论和边界 |
|---|---|---|
| ESP32 USB 发现、C2 ACK/CRC、ASCII 键盘、基础鼠标 | HISTORICALLY_VERIFIED | 继承历史 Mac96 实机记录；不重新从零验证 |
| TextEdit Accessibility 读回 | HISTORICALLY_VERIFIED | 只证明 TextEdit 场景，不外推微信 |
| 中文 IME | FAILED | 历史失败保留；不隐藏、不重置为待测 |
| 微信截图读取 | HISTORICALLY_VERIFIED | 用户历史确认曾成功；当前任务不重复做截图 POC |
| 系统屏幕共享 | HISTORICALLY_VERIFIED | 用户历史确认曾成功；不作为本轮待办 |
| 微信 4.1.10 AX/Apple Vision 只读探针（2026-10-29） | HISTORICALLY_VERIFIED / BLOCKED | 窗口可定位；AX 未取得可信会话/消息字段；OCR 仅候选；R2.4 闭环 NO |
| 微信 4.1.10 双机接入预检（2026-10-30） | BLOCKED | 重新登录提示、远端运行器 AX 权限 denied；消息发送 0、草稿写入 0 |
| 微信 4.2.0 只读能力核对（2026-11-06） | HISTORICALLY_VERIFIED / BLOCKED | AX 仅窗口外壳 5 节点；OCR 14 行候选；实时可靠消息读取未通过；发送 0 |
| 微信 4.2.1（2026-12-02 历史环境记录） | HISTORICAL_CONTEXT | 作为后续环境版本线索；本轮未连接该现场核验，不能声称当前版本仍相同 |
| 2026-12-14 ESP32 HID 记录 | HISTORICALLY_VERIFIED | 设备发现、C2 ACK 与 IOHID 命令协调、ASCII 键盘、基础鼠标、TextEdit AX 读回通过；中文 IME 失败；Wi-Fi/Windows 未验证 |

重要限制：
- 2026-10-29 的 AX 完整遍历只表示当时可见 AX 树已读完，不表示微信业务数据完整。
- Apple Vision 的 8 行/14 行结果均是候选文字，不等于消息列表或真实消息事件。
- OCR bbox、显示名、头像、消息正文、行号和坐标不能伪造稳定联系人/消息 ID。
- 2026-10-30 头像导航后出现重新登录提示，但历史报告明确原因未确定；不得断言动作导致登出。
- 2026-11-06 微信版本为 4.2.0；不能把该版本的失败范围直接外推所有版本。
- 历史用户报告 2026-12-02 的微信版本为 4.2.1；尚无本轮同现场证据。

## 4. 安全约束

- 不以 Codex/通用 Computer Use 直接搜索真实微信联系人作为默认测试路径。历史出现过账号被踢出登录的风险事件。
- 不重测历史已成功的截图、屏幕共享、HID 基础能力；除非源码/环境变化或某阶段存在明确证据缺口。
- 不自动读取未授权侧栏或其他会话；先确认窗口和读取范围。
- 不发送真实客户消息；测试写操作必须限定测试账号、会话、消息、次数和授权。
- 发送结果未知时先只读对账，不重发、不切换 backend 进行第二次点击。
- 用户账号登录状态、系统 TCC 权限和远端权限不可通过代码假设已授予。

## 5. 本轮尚未验证

- 最新 master 的完整公开 API 行为与微信现场能力没有在本轮真机重测。
- 微信当前安装版本、PID、窗口 ID、登录状态、AX 树、实时 OCR 和会话身份未在本轮核验。
- M1 页面识别、M2 联系人可信身份、M3 发送和读回、M4 未读读取、M5 AI 客服、M6 群聊/@均未完成本轮验收。
- 未验证任何新建的微信 JS Adapter 或 Automation Function；设计名称不是已发布 API。

## 6. M0-M6 当前状态树

- [x] M0-A：恢复正式仓库 HEAD 与主要架构入口
  - 证据：master HEAD 68b978d4eba28c13f39c0cd466c35590bd7c90b4；读取 AGENTS.md 与核心架构文档。
- [x] M0-B：确认历史微信探针结论和失败分类
  - 证据：docs/quality/ai-customer-support-r24-wechat-readonly.md、docs/quality/ai-customer-support-wechat-20261030.md、docs/quality/ai-customer-support-wechat-20261106-readonly.md、docs/quality/wechat/failure-taxonomy.md。
- [x] M0-C：确认 ESP32 HID 现有源码与验收文档
  - 证据：automation/esp32_hid.go、docs/quality/esp32-usb-hid-acceptance.md、docs/api/esp32-usb-hid.md。
- [x] M0-D：确认树形推理方法不应复制既有 S1-S12 / Agent-to-Recipe 工作流
  - 证据：docs/frameworks/automation-problem-solving-framework.md、workflows/agent-to-recipe/WORKFLOW.md。
- [ ] M0-E：对关键 Runtime API 与当前源码逐方法完成差距核对
  - 范围：Window、Accessibility、Screen、Vision/OCR、Keyboard/Mouse、HardwareKeyboard、Agent/LLM。
  - 不执行桌面写操作；只核对 canonical contract、owner、实现、测试与平台支持。
- [ ] M1：微信只读页面/状态识别
  - 先建立应用/窗口身份与状态分类，不读取未授权聊天、不执行输入/搜索。
- [ ] M2：联系人搜索与身份验证
  - 仅在 M1 的目标窗口和页面状态稳定后执行；无法唯一确认则停止。
- [ ] M3：受控单次消息发送与独立读回
  - 仅使用明确授权的测试会话；必须先通过 M2。
- [ ] M4：未读私聊只读读取
  - 依赖可靠会话身份与消息结构。
- [ ] M5：AI 客服建议/草稿/发送分层
  - 依赖 M4 和可信知识来源；先人工批准。
- [-] M6：群聊与 @ 提醒
  - 暂缓到私聊身份、读取和发送链稳定后。

## 7. 评分规则与当前结论

评分必须基于独立评审和证据，不可用“目标 95 分”替代验收。

设计审查维度：产品/需求、OpenDesk 架构、HID/设备、macOS 原生、Vision、JS Runtime、Workflow、QA/可靠性。每项分别给出证据覆盖、未决风险和评分；算术平均才是综合分。没有独立审查证据时标记 NOT_SCORED，不以自评填充。

当前状态：架构方向可进入下一轮定向深化；真实微信功能整体不得评分为通过，端到端验收为 NOT_TESTED/BLOCKED。

## 8. 下一阶段唯一优先工作包

OD-AI-DESKTOP-AUTOMATION-M0-API-CONTRACT-AUDIT

对 M0-E 做只读源码/API 合同核对，交付矩阵：
能力 → canonical API → owner 源码 → 平台支持 → 公开测试 → 历史现场证据 → 当前缺口 → 是否需要实现。

先读取各方法完整 canonical contract，不通读全部 API。禁止新增微信业务代码、禁止触碰真实微信输入/发送、禁止重跑截图/HID 成功测试。输出后再决定 M1 的最小只读验证方案。

---

## 9. M0 API Contract Audit R1（2026-12-14）

本节记录 M0 专项审计的增量状态；第 1–8 节保留原始历史基线，不回写成当前现场证据。

- 指定审计锚点：`47d5cd9e06b5cc16eb542d51ab5fdef113330ed4`
- 本次审计远端 HEAD：`4b633b8c2a1013b7c921a41bfa6ed30d7f73761d`
- 两者比较：ahead 3 / behind 0；变更仅为树形任务格式指南及其索引/规范链接，不影响本轮 Runtime 能力结论。
- 专项报告：[`od-ai-desktop-automation-m0-api-contract-audit-r1.md`](od-ai-desktop-automation-m0-api-contract-audit-r1.md)

### M0 当前结论

1. 已有 Window、Accessibility、Page/Screen Screenshot、Vision/OCR、UI Perception Resolver、Keyboard/Mouse、HardwareKeyboard/ESP32HID、Execution、LLM、Agent 能力。没有证据支持新增第二套通用桌面自动化 Runtime。
2. 首选方案为现有 API + JS Automation Function；只有跨应用、跨平台、原生资源/生命周期层的真实缺口，才考虑扩展 Go/Native。
3. 当前微信业务阻塞集中在登录状态、会话/联系人稳定身份、消息身份/发送方归属、中文 IME 与发送后独立读回；不是缺少截图或基本输入接口。
4. ScreenCaptureKit 实时帧流尚无实现证据；当前 `Screen.getCaptureCapabilities().frameStream` 为 `supported:false / notImplemented`。仅在 M1 证明现有截图不足后再立项。
5. 历史 AX/OCR 失败、中文 IME 失败和已成功的截图/HID 证据均按原范围继承；本轮未重复成功实机测试。

### M0 树状态增量

- [x] M0-A：恢复远端仓库、当前 master 与指定锚点关系。
- [x] M0-B：继承历史微信、HID、截图、IME 成功/失败记录。
- [x] M0-C：关键 Runtime Go/Native Source Owner 初步映射。
- [x] M0-D：相关公开 API Reference、平台限制与测试资产核对。
- [ ] M0-E：最终合同/环境闭环仍待本地执行器补齐。
  - 需要按 `AGENTS.md` 运行 `node scripts/api-docs.js plan/read/verify`，生成并核对选中方法的完整 API reading packet。
  - 需要检查本地工作区 `git status`；GitHub 远端接口无法证明本地无未提交修改。
  - 本轮没有运行 Runtime tests、构建或真实微信现场验证。
- [ ] M1：微信只读页面/状态识别；不输入、不搜索、不点击、不读取未授权聊天。
- [ ] M2：联系人身份验证；依赖 M1。
- [ ] M3：单次受控发送与独立读回；依赖 M2 和明确授权。
- [ ] M4：未读私聊读取；依赖可信会话/消息身份。
- [ ] M5：AI 客服；依赖 M4、知识源与人工审批。
- [-] M6：群聊/@；暂缓到私聊链路稳定后。

**M0-E 不得标记完成。** 本轮完成了远端源码/API/测试资产的主体审计与文档沉淀；本地 API 阅读账本、工作区状态及 Runtime 执行记录尚未闭环。评审分项均为 NOT_SCORED，不计算虚构的综合分。

