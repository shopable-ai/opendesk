# OpenDesk 微信客服开发方案

2026 年 12 月 7 日 · Windows 单机试点 · 保留个人微信。依据 [技术选型与验收](technical-selection.md) 和 [微信客服 MVP](../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)。OpenDesk 基线 `e95a42addaebca7d95b405655fedd870c443caa0`，另含工作区的既有草稿模块。

## 立项摘要

**用现有 OpenDesk 交付一个 Windows 草稿工作台。** 只服务一个指定操作员、一个经人工核对的微信账号和一条已绑定的文本私聊。客服录入选定来信，工作台给出唯一命中的预批准规则或 FAQ 原文及出处，无可靠答案就转人工。客服审阅、编辑、确认，在微信复核账号、私聊、来信和原草稿后手工粘贴并亲自发送。Windows 工作台、授权测试收发和正式上线分别签收。

**首版无需另写后端。** 业务 JS 运行在内建 Go Runtime，使用内置 SQLite。规则、绑定、草稿、审核、对账和恢复都由应用 JS 负责。Windows 的 .NET/WinForms/WebView2 宿主只承载 OpenDesk 窗口与固定控件桥。锁定基线的可信窗口仅支持 macOS。现有客服 React 示例的浮窗入口在 Windows 仍有缺口。首版复用 JS 业务与 HTML 交互设计，用 Windows 受限控件做一屏表单。原样运行 React 是有条件的宿主工作。

| 决策 | 本期范围 |
| --- | --- |
| 交付 | 一个独立 Script App、一个本地 SQLite 库、一屏输入/来源/可编辑草稿/审核/对账。微信全程人工。 |
| 工期 | **4.5–7.5 个 Codex 工程日**，含应用代码、测试、修复和交付材料。现场资格与移交占其中 **1–1.5 工程日**，另预留 **0.5–1 日现场窗口**给操作员与对端。设备、账号、授权及签收排期独立计算，当前未知，可与离线工作并行。 |
| 负责人签批 | 确认人工模式、试点范围、规则/FAQ 和数据留存。先验 Windows 合成工作台，再用授权测试账号做真实文本闭环。缺实机时可开工和签离线项。 |

## 复用盘点与分阶段选择

可以先在 Windows 证明京京原样业务源码能启动，同时复验现成 Query API。两项各自有独立产物，共用一组获准的合成咨询与期望来源。拿到结果再决定暂用原控制台，还是在 OpenDesk 复用规则、问答接口及回归样例。原包启动不作为自有工作台开发的前置依赖。

| 现有资产 | 可直接沿用的范围 | 需要补齐的事项 |
| --- | --- | --- |
| 京京助手 · 原样可编辑业务源码 | 已核对 **15 份原文件**，含 **8 个 Python 模块**、控制台 HTML/JS、启动脚本和依赖清单。已有用原始 Flask 入口和页面做成的隔离控制台候选，macOS 冒烟与 **41 项**合成回归已有记录。可优先原样启动并验配置、知识条目及退出。 [Windows 起点与证据](jingjing-assistant-reverse/windows-acceptance.md#控制台现场起点) | Windows 现场尚待验证。完整安装器源码、渠道依赖和新发行包是独立验收项。选型记录已复现发送状态被忽略及错会话仍可能尝试发送的反例，启动验证只开隔离控制台，真实渠道、模型和自动启用保持关闭。内部使用、修改及分发范围按相应授权确认。 [验收矩阵](jingjing-assistant-reverse/windows-acceptance.md#windows-验收矩阵) |
| 强强 AI · 可编辑行为参考 | 现有 Node 参考覆盖规则、队列、FAQ 检索、回答和转人工，已有 **109 项**离线测试。可以复用测试向量、接口形状和期望行为。强强参考已经和 OpenDesk 草稿运行器及候选审核器通过合成接线。 [业务参考](qiangqiang-ai-1.5.2/implementation-notes.md) · [组合证据](../../docs/quality/wechat/qiangqiang-draft-integration.md) | 原 Qt/Python 完整工程及可重建产物暂缺。若要把参考实现直接并入发布包，先核代码与素材来源和许可，维持合成回归。 |
| Pooon-X · 部分复原候选 | 20 个模块已有候选，**11 个整模块、9 个局部模块**共 **293/448 个代码对象**达到各自匹配口径。先利用分流、关键词、消息缓冲、人工优先和迟到回包作为回归样例。 [复原范围与缺口](../../.runtime/analysis/pooon-x-3.7.1.ejVnwZ/restoration-20261206/report.md#尚欠的证据) | 主窗口初始化、配置加载、消息循环启动和最终发送仍有缺口。匹配率用于衡量复原覆盖，整应用可启动率与可发版权仍各自待验。 |
| OpenDesk 既有客服 JS 与 UI | 直接沿用 `decideReply` 的本地规则和唯一 FAQ、候选来源审核、普通工作流与 **44 项**离线回归。草稿 runner 已有身份复查、读回和单实例内防重行为，接入新工作台时复用测试及边界。现有 React 可复用审核/编辑交互和业务域代码。 [规则](opendesk-customer-service/reply-decision.mjs) · [草稿](opendesk-customer-service/draft-flow.mjs) · [候选审核](../../examples/ai-customer-support/src/domain/ai.ts#L44) | 当前 Windows 受限窗口需要绑定自己的表单控件。跨重启账本、版本绑定、未知恢复、发布包和 Windows 资格仍需实现或验证。 |
| 既有 RAG／问答服务 | 客服示例已有 `query-api-adapter.js` 和 HTTP `POST /api/query`，已用私有上游 `878c619`、隔离项目及真实模型在 macOS 独立测试聊天走通待审建议和来源回读。可直接复用请求与解析合同，接入成功即可省去重做知识索引、检索排序、提示词和模型服务。 [调用与配置](../../examples/ai-customer-support/README.md#r30-a--可选本机-query-api-知识回复实验能力) · [适配器](../../examples/ai-customer-support/desktop/query-api-adapter.js) · [试用实证](../../docs/quality/ai-customer-support-trial-repro-20261119.md) | 既有适配器按可信项目配置连接 loopback，以 `draft` 模式解析请求 ID、项目、回执、来源和指纹。目标环境要有获准服务及知识资料，不能把开发入口直接发布到网络。历史四个真实业务请求只通过一个，另三例受冲突、覆盖不全或限定条件遗漏影响。接入前用当前业务题集验可答、歧义、知识不足、超时/晚到和跨项目拒绝，未通过就转人工。有依据的结果也只展示为待审草稿。 [历史请求结果](../../docs/quality/ai-customer-support-trial-repro-20261119.md#四例真实业务请求) |

### 阶段决策与投入

| 阶段或路径 | 产物与继续条件 | Codex 工程量 |
| --- | --- | ---: |
| 先验京京源码 · Windows 现成隔离控制台 | 复用已准备的控制台目录。记录 Windows、解释器和实际加载的 `app.py`／页面 SHA、进程、窗口或浏览器截图。读写一条合成知识、重启读回、正常退出。若另验获准原发行 EXE，记录原包 SHA 和正常授权下的实窗，单独签结果。若需证明可改造的新产物，再从可编辑目录改一处无副作用的可见文案，验证实载变化和新产物哈希。发现渠道、安装器或授权阻塞即单列，不扩大到完整原版恢复。 | **0.5–1 日**，以已准备的隔离控制台及 Windows 为前提。原 EXE、修改后重建、正式包装另估。 |
| 并行验现有 Query · 从接口到一条带来源草稿 | 以合成项目调用同一个获准服务，保留真实响应、匹配项目、来源原文和审核证据。目标服务若兼容，直接复用适配器。若用户提供的是另一套 API，先核请求、回复、来源和时限合同，按差异估小适配。保留 FAQ 路径作为服务不可用或质量不足时的工作入口。 | **0.5–1 日**用于探通，前提是服务与测试知识已就绪。上游配置、数据与质量修复另估。 |
| 对照后选择 · 原控制台或 OpenDesk | 若只要内部演示且京京源码启动、所需业务与使用范围均获准，可先保留 Python/HTML 控制台。只有通过对应资格才扩大范围。若目标是自有、可维护的个人微信草稿工作台，迁入规则、证据审核和已通过的测试用例，沿用 OpenDesk 持久化与人工交接设计。Query 通过则以独立可选配置接入，只负责给建议。 | FAQ 版 Windows 试点沿用 **4.5–7.5 日**，已按复用估算，未计重做 RAG。服务兼容且接口预验通过后，Query 正式接线及对应合成回归预估另 **0.5–1.5 日**。 |

最先能交付的是 Windows 源码启动证据和一次 Query 草稿验证，两项合计约 **1–2 个 Codex 工程日**，可以并行推进，设备、服务、授权等待另计。如果目的是尽快确认复用价值，到这一步先决策即可。Windows 原包启动、可编辑源码启动、改造后产物、真实收发和业务知识质量各自保留验收结果。本节为增加的探索路径和预算假设，95 分记录对应已冻结的 OpenDesk 工作台设计。

## 现有能力与方案选择

| 归属 | 当前事实和本期决定 |
| --- | --- |
| 应用 JS | 唯一业务状态 owner。复用 `decideReply`，借客服 React 示例的来源审阅、人工接管和防迟到机制。既有 `draft-flow.mjs` 的条件写入和独立读回合同做回归参考，内存 Map 只覆盖单 runner。 [决策](opendesk-customer-service/reply-decision.mjs) · [草稿](opendesk-customer-service/draft-flow.mjs) · [UI 状态](../../examples/ai-customer-support/src/state.tsx) |
| 内建 Go Runtime | 跑业务 JS，提供执行生命周期、SQLite 和已有桌面能力。SQLite Reference 的入口清单未列 App Mode，现有实现明确开启，按发行包入口验写入、关闭和重启读回。AppStorage 仅适合轻量偏好，跨重启账本用 SQLite 事务与唯一约束。 [SQLite](../../docs/api/sqlite.md#入口与文件边界) · [App Mode 注入](../../cmd/opendesk/app_mode.go#L868) · [AppStorage](../../docs/api/storage.md#公共约定) |
| **采用 · Windows 受限 HTML 原生窗口** | `ui.createWindow()` 加载受限 HTML/CSS，`textarea`、标签和按钮经固定桥，由外层 Runtime JS 处理 `ControlHandle.on/getState/update`。编辑与审核读取控件完整当前值。复用 App Mode 基础示例与受限表单例。需配套 WinForms host 和 WebView2，缺失先修部署。如果仍失败，只有已文档化的原生控件或 Dialog 能完成长文本、编辑、核对、视觉与功能重验时才接受简化替代，否则只签离线。 [窗口](../../docs/api/ui.md#uicreatewindowspec) · [固定桥](../../pkg/customui/winhost/bridge.js#L9) · [控件白名单](../../pkg/customui/validate.go#L818) · [基础 App](../../examples/app-mode/basic/main.js) · [表单](../../examples/custom-ui/form.js) · [Windows 分发](../../docs/architecture/windows-build-distribution.md) |
| **条件项 · 浏览器显示，Runtime 运行 JS** | `preview/index.html` 可独立验证页面。App Local Services 已由主实例绑定 `127.0.0.1:0`。Scheduler 用自己的 token，Inspector 的同源页面、一次性配对、Bearer/session 与撤销只供官方 OpenDesk。Windows 有该前端随包入口，普通 App 无注册任意 HTML/业务路由的公开合同。基础示例的 `automation.app.automation.register` 是应用操作的本机传输，底层 host 只支持 macOS，也不承载网页。App Mode 的 `Webhook.listen` 只接带 Bearer、匹配 Host 的本机 JSON POST，默认拒绝浏览器 Origin，不能承载页面。断开可取消排队或通知 handler，已开始无法强杀或假定回滚。关 handle 撤销新调用，execution 停止清理连接。若实时浏览器桥成为硬要求，先单列同源静态资源、应用专用配对和撤权、窄 JSON 业务白名单、取消/重载/退出和未知提交对账。浏览器不得拿 Scheduler token、脚本执行或任意文件能力，浏览器验收不计原生窗口。 [本机服务](../../docs/architecture/app-mode-local-services.md) · [路由](../../cmd/opendesk/app_scheduler.go#L118) · [Windows 前端打包](../../scripts/build_windows_app.ps1#L176) · [应用操作示例](../../examples/app-mode/basic/main.js#L58) · [平台限制](../../internal/appautomation/identity.go#L198) · [Webhook](../../docs/api/webhook.md#生命周期与运行入口) |
| **条件项 · Windows 原生 React** | 客服 `native-demo.js` 使用可信浮窗。提交基线在 Windows 拒绝可信窗。送审期间同一工作区出现 Windows 可信窗口候选，源码只接受 `normal` 和系统边框，且需宿主能力握手。该候选仍拒绝客服示例的 `floating`，尚无本次发行资格证据。普通 WebView2 窗口继续禁用页面脚本，仅宿主固定桥可执行。原样加载 React 若成硬要求，单列 Go 侧 driver/协议与 .NET host 的受信内容、摘要、消息隔离、握手、回收和实窗资格。受限窗口继续保持限制。 [客服入口](../../examples/ai-customer-support/native-demo.js#L10) · [基线与工作区对照](../../.runtime/analysis/ai-wechat-development-plan-20261207/trusted-window-provenance.txt) · [脚本设置](../../pkg/customui/winhost/WebSurface.cs#L36) |
| **条件项 · 额外能力或集成** | 首版零业务出网、无 Python/模型服务或新插件。以后如需要模型或已有 Python Query，先核权利、出网、项目数据和接口合同，应用 JS 调经批准的外部能力，绑定事件与项目，支持截止、取消、晚到失效和人工来源审核。缺通用原生能力先评估既有 driver/host owner 的权限、错误和生命周期修复；仅有界的设备/vendor 原语才评估 experimental Native Extension V1（每调用起一个进程，最长 60 秒，Host 无业务授权沙箱）。长驻工作另评估批准的外部集成或现有 App Mode 服务形态。 [示例 Query JS](../../examples/ai-customer-support/desktop/query-api-adapter.js) · [扩展放置](../../docs/frameworks/runtime-api-extension-framework.md#二默认决策顺序) · [Native Extension](../../docs/api/native-extension.md#nativeextensions启用和启动语义) |
| **可迁移才比较 · 企业微信官方「微信客服」** | 经负责人允许换客户入口、取得测试企业租户、客服号和 API 权限后另立阶段。复用工作台和审核，官方适配器负责消息通知/拉取与游标、身份、提交和对端核验。腾讯开发文档本轮直开未取得正文，接口字段及额度须在实际获准环境复核，既有替身不证明企微租户能力。 [渠道比较](technical-selection.md#首版投入决定) · [既有来源及限制](../../examples/ai-customer-support/research/wechat-market-intelligence/TENCENT-OFFICIAL-CAPABILITIES.md#微信客服企业微信公众平台) |

### Windows 微信可访问性

1. 从同一入口、同一桌面会话核对权限与 `Accessibility.getCapabilities()`。Windows 实现为 UIA。在精确 `WindowInfo` 内有界 `snapshot/find`，显式 `read` 读取值。失效、歧义、部分树、不可读或权限不足都停。UIA `identifier` 是控件 AutomationId。显示名、窗口/PID、正文、OCR 或坐标均不能单独作为账号、会话或来信 ID。需要在实际微信版本证明登录账号、唯一私聊、方向和稳定来信键。 [Accessibility](../../docs/api/accessibility.md#平台与能力) · [唯一搜索](../../docs/api/accessibility.md#accessibilityfindselector-options) · [Windows 实现](../../automation/accessibility_backend_windows.go#L1408)
2. `read` 的 `value` 来自 ValuePattern，实际 provider 才决定是否可读/写。`perform` 的 `setValue` 设置全文。`acknowledged` 只证明原生调用返回。Windows `textInputState` 为 `null`，定向插入和 append 准备也不可用。空框检查与 setter 无原子条件或人工编辑锁，事后全文一致无法证明没有覆盖期间新出现的人工稿。因此现有合同下**不启用程序填稿**。后续要证明原子保护或受支持的等效独占、独立全文回读及身份均成立才能验证条件填稿。否则一直保留独立草稿与人工粘贴。 [读值](../../automation/accessibility_backend_windows.go#L956) · [写值](../../automation/accessibility_backend_windows.go#L1515) · [原生动作](../../docs/api/accessibility.md#accessibilityperformref-action-options)
3. 未来桌面验证只用授权测试会话。候选路线先核当前程序、入口、scope，再无输入预检本阶段所有必需目标与独立结果读法。预检和授权通过后才做最小实测。未知或部分结果停止，只读对账，不切 backend 重做。只修受影响目标并重验。接入只用有授权的桌面/官方 API，排除私有 Hook、注入和绕过。 [定位修复与资格](../../docs/frameworks/ui-locator-repair.md#6-接入现有开发工作流)

## 文件地图与运行方式

以下业务路径相对于 `apps/ai-wechat/opendesk-customer-service/`。新增项为开发范围。

| 文件 | 任务 |
| --- | --- |
| 现有 `reply-decision.mjs`，新增 `config/approved-replies.json` | 规则优先、唯一预批准 FAQ、无答案/敏感/歧义转人工。配置含审批来源、ID、修订号与启停，非法配置阻断。版本变化废弃未交接审批。 |
| 新增 `workflow.mjs`、`manual-channel.mjs` | Runtime JS 拥有状态、版本、审核与交接。人工渠道接收确认的绑定、录入与对账，不提供微信读写方法。保留现有 `draft-flow.mjs` 及强强参考作为边界测试。 |
| 新增 `state-store.mjs`、`migrations/001.sql` | SQLite 建库、条件写入、唯一索引、事务迁移和清理。参数绑定，拒绝未知 schema。每个迁移单语句独立作为 `db.batch` 元素，一起提交。 |
| 新增 `app/main-entry.mjs`、`app/workbench.html`、`app/workbench.css`、`app/opendesk.app.json`、`scripts/build-workbench.mjs` | 窗口、控件事件、关闭与 UI 状态投影。主窗 ID 与 Manifest `window.mainId` 对应，设置 `window.closeBehavior: "quit"`。沿用示例固定 esbuild 将业务模块打成普通 `main.js`，App Mode 执行该文件。使用已发布 Manifest 字段、稳定应用 ID、`singleInstance`。生成到 `.runtime/build/wechat-customer-service/app/`。计划从仓库根目录的 PowerShell 执行 `.\dist\opendesk.exe -app .\.runtime\build\wechat-customer-service\app`。前提是该路径接有固定兼容的 Windows portable Runtime 和配套宿主。 [示例构建](../../examples/ai-customer-support/scripts/build-preview.mjs) · [包契约](../../docs/architecture/app-package-format.md) · [入口](../../cmd/opendesk/app_mode.go#L839) |
| 新增 `tests/wechat/customer-service-workbench.test.mjs`（仓库根目录）和 `tests/wechat/customer-service-workbench-windows-check.mjs` | 保持现有规则、草稿及组合回归，覆盖下文矩阵。App README 交付实际可复制开发/部署命令，存放可查的实测结果。 |

SQLite 位于已批准用户的本地专用目录，例如 `%LOCALAPPDATA%\OpenDesk\WeChatSupport\state.sqlite`，使用 `System.getEnv('LOCALAPPDATA')`、`File.ensureDir` 和 `SQLite.open`。仅用部署确认的本机绝对路径与批准的 Windows 用户 ACL。路径缺失、重定位或权限不符则阻断。开发数据与运行证据落 `.runtime/`。包根和单次 execution 产物目录不保存业务状态。Manifest 不增数据目录、端口或 capability 字段。 [环境快照](../../docs/api/system.md#systemgetenv--systemhasenv) · [建目录](../../docs/api/file.md#fileensuredirpath) · [SQLite 路径](../../docs/api/sqlite.md#入口与文件边界)

### Windows 入口门槛

从仓库根目录用 PowerShell。以下为阶段 0 要实现并原样执行的验收命令。构建脚本的应用专用 `--fixture-run` 参数只接受新的测试目录，已存在即失败。它生成合成包及本轮检查器输入文件 check-input.json，不使用业务库。Windows 两次启动共用本轮固定测试 ID 和库。查库进程从同一个专用测试目录读取记录。构建脚本自行解析其应用参数 `--fixture-run`，Runtime CLI 的 `--input-file` 见下文契约。

~~~powershell
$fixtureRun = ".runtime/tests/wechat/opendesk-customer-service/$([guid]::NewGuid().ToString('N'))"
node ./apps/ai-wechat/opendesk-customer-service/scripts/build-workbench.mjs --fixture-run $fixtureRun
& .\dist\opendesk.exe permissions status --json
& .\dist\opendesk.exe app validate "$fixtureRun/test-app" --json
& .\dist\opendesk.exe -app "$fixtureRun/test-app"
# 首次正常关窗后，用同一条 -app 命令重开并确认未结状态，再关闭。
& .\dist\opendesk.exe ai run ./tests/wechat/customer-service-workbench-windows-check.mjs --input-file "$fixtureRun/check-input.json"
~~~

同一可执行文件及交互式会话先查权限，再在 App entry 查实际 UI capability。合成入口连续启动两次，第一轮完成一条草稿/交接并正常关闭，第二轮读到未结记录且不能再次交接。检查器使用 SQLite `ro` 和独立 execution 查固定合成库，核对唯一键、版本及退出前持久化的预期状态。断言、权限或实际加载不符就记失败，脚本断言失败以非零退出和脱敏原因码报告，检查器只接受限定的合成运行目录且拒绝目录逃逸。独立验收对照固定 fixture 预期和真实数据库，QA 单独取窗口和控件证据。实际业务包也经同一 Runtime 的 `-app` 启动，另验加载、视觉及权限。 [权限入口](../../docs/architecture/permission-contract.md#L355) · [App validate](../../docs/api/app-package-cli.md#opendesk-app-validate) · [UI 能力](../../docs/api/ui.md#uigetcapabilities) · [CLI 输入](../../docs/api/execution.md#executioninput)

## 状态合同

| 记录 | 创建、变更与阻断 |
| --- | --- |
| 绑定 | 固定一个 `bindingId`，含渠道、操作员人工核准的账号和联系人识别线索、`bindingRev`。从当前微信资料页分别核对获准账号/联系人标识或预登记、可复查的唯一资料特征。仅有显示名或无法从当前会话核对对应资料时判为歧义。首次绑定、交接前和在微信实际粘贴和发送前复核账号、唯一私聊、来信方向与事件。重启重新确认，变更废弃旧待审或审批令牌。无法唯一确认就停止渠道交接，只保留独立文本。每个试点库仅有一个交接槽。切换或重绑废弃 UI 投影，但旧绑定未结操作继续占槽，全库阻止新交接直到负责人审结。 |
| 来信 | 主键为 `(bindingId,bindingRev,eventId)`。明确「登记新来信」登记一个本地 ID，重试或刷新沿用原请求 ID 与事件 ID，双击由唯一约束去重。同文不同事件允许经人工明示分别登记。重抄不能证明渠道 exactly-once，界面显示最近事件供对照。未来桌面接入须证明渠道事件键可在同账号、私聊和重启后稳定重读。绑定上只保留一个活动事件或未结交接，后续须先解决或明确撤销。 |
| 草稿 | `registered → draft → reviewed`，无可用答案转 `handoff_required`，另有 `abandoned`。候选带 `evidenceId/configRev` 与来源原文，人工编辑递增 `draftRev` 并取消审批。结果发布前同时比较绑定、事件、配置、草稿版本与暂停代次。提交审核先完成中文组合输入，等待禁用编辑框的宿主回执，再读实际完整文本，展示快照供二次确认。现有桥未公开 IME 组合状态，操作者需先完成输入再确认冻结后显示的版本，组合误触不会直接批准。发生输入异常或读回不全就退回编辑。解锁编辑要先取消旧审批。晚到回复或连点不得覆盖人工编辑。 |
| 交接 | 审核绑定操作者、事件键、`draftRev/configRev`。审批通过时在同一事务为该版本占用唯一交接槽，写入 `operationId` 和 `preparing`。用户确认交接后原子推进至 `pending_reconciliation`，才具备发布条件。确认持久记录并复查授权、身份及批准版本后，只展示绑定该操作 ID、来信、版本的只读副本（固定 `readonly textarea`，通过宿主写入并读回，隐藏编辑框）。新操作或失效时清空独立核对框和比较状态，核对结果只对当前操作 ID 生效。操作者从副本复制，在核对框粘贴，新鲜读回全文等值并核对操作号后再进入微信。同文旧剪贴板只能证明内容等值，必须以当前授权和绑定确认归属。核对原草稿为空，复查收件人、来信和完整待发内容，亲自发送。编辑、切换、暂停、撤权或到期撤下副本并取消许可，仍保留未结记录。旧剪贴板、部分复制、焦点或内容变化均停止，保护已有草稿。程序对微信读、写和发送为 0，无法管控微信中的人工违规。 |
| 对账 | 分开记录人工交接、操作员报告已发送、独立对端已验证。测试中用合成唯一标记由指定对端核对全文、会话、次数和时间窗口。只看到己方气泡、操作员声明、回读部分或超时，保留 `pending_reconciliation` 并冻结再次交接。仅在有证据核清旧操作且人工交接已停后，负责人可批准销项或重新审核，新操作用新 ID，保留旧记录。对端暂未收到不足以证明未提交或之后无迟到。 |
| 未来程序填稿 | 仅在 Windows 实机达到身份、权限、原稿保护和完整读回门槛后，先持久化操作意图，再从同一绑定且条件未变的目标提交最多一次，重新定位并独立回读全文。`unknown`、部分/不一致、权限丢失或后置缺失冻结该次，不清空、不自动重放。`not_started` 才能由人重新批准。 |

**事务与重启。** App Mode 单实例加应用顺序队列。数据库以唯一键和版本条件兜住双进程、编辑或双击。用条件 `UPDATE` 检查 `changes`，状态和审计同一个 `batch`，审计子写入须以该请求确实取得状态变更为条件。未知提交冻结，换健康句柄按唯一键回读，禁止自动重试。崩溃在交接提交后、显示前或显示后，都恢复为可能已交接。损坏、磁盘满、迁移失败暂停并留证，禁止新建空库继续业务。 [SQLite 事务](../../docs/api/sqlite.md#dbbatchstatements-options) · [写结果](../../docs/api/sqlite.md#单语句排队取消与写入结果)

| 恢复证据 | 分支与可见结果 |
| --- | --- |
| `not_started/false` 或 `rolled_back/false` | 查该操作状态：无保留行或仍在 preparing，且确认没有发布、资格有效时，操作员可重新确认。读到 pending_reconciliation 按已提交处理。 |
| `committed/true`（含提交后收到取消） | 查唯一 ID、留待对账。崩溃发生在提交后、发布前或发布后均按可能交接处理，重启不再次展示或派发。 |
| `unknown/null`、部分回读或数据库不健康 | 冻结该交接槽。换健康句柄按操作 ID 查询。存在待对账行则按已提交处理。preparing 或查不到时，由负责人结合发布边界及操作员现场证据解除。预留事务自身不确定时同样不显示副本。重启读到任一未结行都冻结。预留未知后若健康原库能证明无记录，且发布前置条件证明未开放副本，记录负责人裁决后方可恢复。原库不可验证时停线。 |
| 重启后缺正文且从未交接 | 废弃旧审批和草稿，保留事件元数据。重新核对、录入并审批。若仍为同一来信，复用原事件 ID。已交接与未知继续冻结。 |

**暂停、授权与退出。** 暂停或撤权使 UI/工作任务代次失效。有界工作用所在 API 的取消和截止，晚到结果检查代次。用 `automation.app.onAction(handler, {guardQuit:true})` 接 `app.quit-requested`。主窗系统关闭、退出按钮与菜单共用同一幂等清理。停接业务动作、撤下副本并登记未结状态，清除监听、定时器及本 execution 引用，`finally` 关闭 SQLite，再调用 `automation.app.quit()` 交由宿主关闭窗口。强退由宿主 teardown，业务从持久意图恢复。权限失效停止相应观察或操作，重授权且重新绑定前只允许独立草稿。负责人维护部署目录中受 ACL 保护的本地 `authorization.json`，仅负责人或部署管理员可变更。绑定指定 Windows 用户、测试账号/对端、模式、修订和到期时间。应用用 `File.readJSON` 在启动、审核、交接及剪贴板比对前复核。副本显示期间每两秒重读，缺失、损坏、撤销、修订变化或到期立即关闭发布，重启必须重新读盘。操作员的「停止试点」可在当前入口即时停用。到期或撤权停止试点录入、交接并撤下副本，保留最小未结行。已复制时停止粘贴和发送，按现场规程清理自己的剪贴板。已贴入或效果未知时由负责人对账，重新授权不自动恢复旧许可。取消不撤销已发生的外部效果。 [SQLite 关闭](../../docs/api/sqlite.md#dbclose) · [授权读取](../../docs/api/file.md#filereadjsonfilepath-options) · [退出守卫](../../docs/api/automation-app.md#automationapponactionhandler) · [App 退出](../../docs/api/automation-app.md#automationappquit) · [Runtime 取消](../../docs/api/runtime.md#异步完成与取消)

**最小数据。** 只输入当前事件必需文本，来信和草稿正文留内存，保存只记录草稿版本与状态，重启按恢复表处理。合成正文可单存固定 fixture 与受控证据。对账只保存随机键、状态、计数、原因码、时间、版本及受控证据引用，默认 7 天，未结项保留最小行至结案。启动和退出前检查留存并记录清理计数。数据库侧文件、快照和备份按相同留存政策管控。逻辑删除不作介质物理擦除证明。日志、错误和遥测禁止输出正文、账号明文或凭据，截图和对端验收用合成数据。SQLite 明文数据库及侧文件纳入本机 ACL、磁盘保护和批准的备份策略。试点不落盘敏感正文。手动复制会使用系统剪贴板，测试环境关闭云同步/历史并由操作员按现场规程清理。工作台业务路径无网络传输。

## 实施、验收与证据

| 阶段与责任 | Codex 工程日 | 产物与继续条件 |
| --- | ---: | --- |
| 0 冻结范围与入口 · 工程、负责人 | 0.5–1 | 确认固定 Windows Runtime/host、测试画像、试点授权和合成规则。用正常 App Mode 入口验受限控件、中文输入、关闭与 SQLite 重启读回。记录实际加载和入口门槛。Windows 未具备可并行离线，门槛失败则冻结现场签收。Codex 提交缺口、影响及重新估时，负责人决定受限替代、宿主修复或暂停。 |
| 1 本地业务和状态 · 工程、资料负责人 | 2–3 | 可运行规则、FAQ、人工渠道与状态 gate，资料负责人签内容。现有 44 个回归继续通过，补下表并发、未知、重启、撤权及清理。 |
| 2 一屏工作台和包 · 工程、客服 | 1–2 | 正常入口加载实际脚本/HTML。合成模式走录入、来源、编辑、审批、暂停、退出、重启和对账，交付可复制命令、截图及加载摘要。 |
| 3 Windows 试点资格和移交 · 工程、QA、操作员、独立对端 | 1–1.5 | 合成窗口及负例通过后，获准才做一条受控来信和一次人工回复。交齐实机用例、对端证据、回收/回退及签收。不具备授权或对端可签独立草稿，真实渠道待验。 |

后续预算独立。Windows 微信只读资格调查 **1–2 工程日**，另等设备与授权。条件填稿在原稿保护有可验证设计后再估。浏览器实时桥或原生 React 成为硬需求时，各先给 **1–2 工程日**做宿主验证原型与实施预算，目标机、权限审批和发行验收另计。企微、外部模型及正式发布不纳入首版估算。

| 门槛 | 可证伪验收与实际证据 |
| --- | --- |
| W1 Windows 工作台 | 固定 Windows 版本/build、DPI、Runtime、UI host、WebView2、当前脚本/HTML 路径及 SHA 和实际 PID。在 100%、125% 检查长文本、中文 IME（含组合中尝试审核）、键盘、换行、留白、裁切、输入与按钮对齐。明测从只读副本手工复制多行中文，独立核对框读回全文等值。从控件和 SQLite 独立读回实际值。分别签代码、实载、视觉、功能。 |
| W2 唯一目标及防误发 | 用合成或获准测试覆盖同名、换号、群聊/错误方向、选错来信、旧绑定/审批、原草稿或焦点变化、审核后编辑、旧剪贴板、只复制部分。负例在粘贴或发送前停止，用独立观察员记录误贴、误发为零，正目标及同名测试对端各自记录实收。程序读/写微信和发送次数为 0。仅当前三个身份条件均满足才执行一次获准闭环。 |
| W3 并发、恢复与权限 | 双击、相同正文的两事件、相同请求、两次打开、编辑与迟到结果、权限到期或撤销（含已复制未粘贴）、磁盘满/未知提交。分别对预留和转待对账两笔事务注入提交前终止、提交后取消、未知与部分读回。测试撤权落盘后重启仍停止，包含已复制未发。正常入口重开查库：唯一有效版本和操作 ID，无旧稿覆盖、无重复交接，未知仍待核。未来程序填稿的未知和部分读回目前只测替身。 |
| W4 真微信与独立对端 | 指定测试对端发合成文本，客服复核后手工回复 1 次。独立对端保存本次标记、会话、完整内容、次数、时间范围。分别记人工提交、实际接收和程序发送次数（0）。只有对端实证才可签真实收发。 |
| W5 回收与维护 | 正常关窗、二次打开、强退后验证监听/定时器、应用所有窗口、UI host/session、SQLite 句柄和单实例资源释放或重建。验证无需自建客服 listener。Runtime/host/微信升级前冻结旧资格，按相应范围重验。失败暂停交接，保留数据，关闭并封存当前库与必要侧文件。只有旧包兼容实际 schema 且能证明未结行、冻结槽和过往审批保护均保留时才回退。禁止用早期备份覆盖之后的未结操作。升级兼容用合成副本预先验，条件不满足时暂停并保留现账本供人工对账。 |

每个运行记录保存在 `.runtime/tests/wechat/opendesk-customer-service/<run-id>/`，含脱敏 `record.json`、授权范围、版本/路径/SHA、矩阵、窗口截图、查库、对端记录和回收摘要。逐例记录输入范围、预期、实际、证据引用、程序与人工动作次数、状态（通过／失败／未运行／不适用）、取证者及签收人。QA 签宿主/恢复，操作员与独立对端各签自身证据，负责人签放行。上线须另签运行范围、授权、支持人员和回退演练。

| 证据 | 当前记录 |
| --- | --- |
| 本轮规则、草稿与合成接线 | Node 24.14.0 复跑 **44/44**。既有 macOS OpenDesk CLI 的内存替身输出 `drafted=true`、`duplicateBlocked=true`、`writeCount=1`。组合中的微信渠道、嵌入与模型均为替身。 [本轮日志](../../.runtime/analysis/ai-wechat-development-plan-20261207/opendesk-draft.tap) · [既有 CLI](../../.runtime/analysis/ai-wechat-selection-20261207/opendesk-cli-smoke.json) · [组合证据](../../docs/quality/wechat/qiangqiang-draft-integration.md) |
| 浏览器、历史 Mac UI 与模型 | 既有浏览器业务 7 项通过。核心 smoke 卡在过期的设置控件定位，余项未跑。历史 macOS 真 Query 只用于独立测试聊天。真微信只读观察未证明强身份及草稿读回。 [浏览器结果](../../.runtime/analysis/ai-wechat-selection-20261207/browser-business/result.json) · [核心失败](../../.runtime/analysis/ai-wechat-selection-20261207/opendesk-browser.txt) · [macOS 试用](../../docs/quality/ai-customer-support-trial-repro-20261119.md) · [微信只读](../../docs/quality/ai-customer-support-wechat-20261106-readonly.md) |
| Windows UI、Windows 微信、真实收发及外部模型 | 本轮均 **未运行**，方案分不提供实机资格。外部模型本期不接。企微 **13/13** 是既有合同替身，实际租户未验。 [企微替身](../../.runtime/analysis/ai-wechat-selection-20261207/wechat-kf-contract.tap) |

## 公开设计评分与不可抵消门槛

首次送审前固定。十项各取 0–10 整数，等权。总分为十项算术平均乘 10，等于原始分之和。无交付物或证据为 0，只有方向为 1–4，有边界和实施办法为 5–7，8 基本可执行但仍有会阻断工程的细节，9 只有非阻断歧义，10 符合下列锚点。设计锚点评可实施性及真实验收门槛，Windows 资格另签。

| 项 | 5 分锚点 | 10 分锚点 |
| --- | --- | --- |
| 1 框架契合与复用 | 确定 Runtime 及可用模块 | 文件级复用、实际入口、契约/实现互证，适配和缺口明确 |
| 2 Windows 可行性 | 识别可信窗口限制 | 选择可验证首版承载，入口预检、退出与失败降级可执行，区分浏览器与原生 |
| 3 架构与边界 | JS、宿主、渠道具名 | 唯一业务 owner，数据流与职责明确，各扩展触发条件准确 |
| 4 主体工程量 | 有粗估 | 分阶段含 Codex 代码、测试、修复、现场实测和外部等待，覆盖后续触发 |
| 5 实施清晰度 | 有文件和阶段清单 | 文件可派工、每阶段有可运行或签字产物和依赖、继续/停止条件 |
| 6 身份与防误发 | 人工确认、无自动发送 | 账号/会话/方向/消息/审核绑定，同名、切换、草稿和独立对端可证伪 |
| 7 恢复与持久化 | 指明存储和去重 | 事务与唯一键、并发、重启/编辑、未知和部分读回与取消可直接测试 |
| 8 数据权限 | 本地存储和授权 | 角色、字段/时限、范围、证据和权限失效均可检查 |
| 9 验收与证据 | 有测试清单 | 离线/历史/真实和版本分层，Windows 实载/视觉/功能、真实收发和模型独立签收 |
| 10 运维维护 | 有版本和恢复思路 | 更新重验、回退/暂停、回收、现场负责人和证据可追溯 |

**硬门槛**。H1 身份、防误发和未知冻结明确。H2 公开 API 能由契约和实现核对，能力缺口显式。H3 准确说明 Windows 宿主和 UIA 差距与手动路径资格。H4 授权与证据等级边界明确。任一缺失均不得通过，无论总分。目标为独立技术评审 **≥95/100**。

## 独立技术评审记录

两位评审均为未参与撰写的 Codex 自动化技术评审代理。评审基于只读静态核对，实机资格单独登记。第一轮送审和评审均在 2026 年 12 月 7 日。 [首次冻结稿](../../.runtime/analysis/ai-wechat-development-plan-20261207/round1.md)

| 首评 | 十项原始分 | 总分 | 硬门槛与记录 |
| --- | --- | ---: | --- |
| A · 架构、Windows 和工程量（Plato） | 9, 9, 10, 9, 8, 8, 8, 9, 10, 9 | 89 | H1 未过，H2–H4 通过。 [逐项理由](../../.runtime/analysis/ai-wechat-development-plan-20261207/review-a-round1.md) |
| B · QA、安全、证据和恢复（Heisenberg） | 9, 9, 10, 10, 9, 8, 8, 8, 9, 8 | 88 | H1 未过，H2–H4 通过。 [逐项理由](../../.runtime/analysis/ai-wechat-development-plan-20261207/review-b-round1.md) |

首评未达标。主要缺陷是可编辑正文与批准版本之间的复制竞态。此次修订加入冻结只读副本、旧剪贴板和误贴负例，补 Windows gate、持久交接槽和未知恢复、授权到期、退出守卫及回退门槛。送审稿和回归日志可按 SHA 核对。 [回归来源及 SHA](../../.runtime/analysis/ai-wechat-development-plan-20261207/evidence-sha256.txt)

| 独立复评 | 十项原始分 | 总分 | 硬门槛与记录 |
| --- | --- | ---: | --- |
| A · Plato | 9, 10, 10, 10, 9, 9, 9, 9, 10, 10 | **95** | H1–H4 均通过。 [逐项理由](../../.runtime/analysis/ai-wechat-development-plan-20261207/review-a-round2.md) |
| B · Heisenberg | 10, 9, 10, 10, 9, 9, 9, 9, 10, 10 | **95** | H1–H4 均通过。 [逐项理由](../../.runtime/analysis/ai-wechat-development-plan-20261207/review-b-round2.md) |

两位复评均于 2026 年 12 月 7 日完成，按原量表各得 9.5/10 均值，等权总分均为 **95/100**。通过的是 [第二轮冻结稿](../../.runtime/analysis/ai-wechat-development-plan-20261207/round2.md) 对应的实施设计。文档收尾按复评意见明确合成库逐轮初始化、核对框清空、预留未知时的空槽证据和撤权信息落盘与重读，并记录并行开发的可信窗口候选。Windows 工作台、真实收发和外部模型均未取得本轮实机资格。


QA 评审代理对收尾增补进行了独立核验，维持 **95/100** 和 H1–H4 的设计结论。 [收尾核验记录](../../.runtime/analysis/ai-wechat-development-plan-20261207/review-b-closeout.md)
