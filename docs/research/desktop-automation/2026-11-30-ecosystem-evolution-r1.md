# OpenDesk 自动化生态演进与产品技术决策 R1

> 任务：`OD-ECOSYSTEM-EVOLUTION-R1`；决策日期：2026-11-30（Asia/Shanghai）。  
> 范围：`shopable-ai/opendesk` 独立桌面 Runtime 及其已有网页执行能力；既有分支 `master`。  
> 研究基线：`b25f4321c77c51c061b8f8fc93a045045d0db142`，`VERSION=2.2.0`。本文是有条件决策，不是新功能或平台验收证书。  
> 阅读顺序：先看第 1、6、10 节；需要证据再读第 2—5 节。唯一下一轮方案见[最小对照与验收](ecosystem-r1-minimal-acceptance.md)。固定外部来源见 [manifest](../external/automation-ecosystem-r1.json)。

## 1. 当前最重要的结论

1. **先核对并修复或停用失真的证据入口，不先接入新框架。** 本轮在 `browser-source-adapter.js` 受控复现：源输入为 `OUTCOME_UNKNOWN`、`NOT_DISPATCHED`、`FAILED_CONFIRMED` 时，投影的副作用仍是 `confirmed / SUCCEEDED`。这会损坏后续推理的事实输入。已证明的是投影不保真；没有证明真实误操作、下游必然误判或现行已安装任务链失效。该入口未经修复不能被标为合格；它是否仍有活动消费者需先核对，不能只因P0标签扩大研发。[O5]
2. **OpenDesk 的价值需要按任务证明。** 当前有原生桌面、既有脚本和浏览器任务交接的实用基础；但“有 Recorder、Recipe、验证、调度”已经不足以证明独特价值。OpenAdapt 覆盖整段录编播与核验，Cua 覆盖驱动、环境与用户产品，浏览器框架也跨越执行与规划。允许用户直接用成熟组合，也允许替换 OpenDesk 的一整段链路。[X3–X8]
3. **最值得长期维护的是目标、业务数据、参数、独立验收器、失败样本、授权和迁移出口。** Runtime、Recorder、编译器、规划器、调度器、验证实现都可替换；具体实现不因当前已投入而永久保留。OpenDesk 是否继续拥有顶层任务主控，同样由使用与总成本证据决定。
4. **网页能力必须按现行链路区分。** 11 月 23 日的固定订单查询已经走“桌面 Recipe → 当前已安装浏览器 Task → 持久结果和资源释放 → 桌面文件”。旧 BrowserDOM/MCP/生成链仍有消费者，不能整体删除；`legacy/upgraded/playwright` 只是兼容 facade，不是真正的 Playwright。停止为该 facade 新增通用 API parity，保留必要兼容。[O3–O5]
5. **当前没有外部候选在同任务、同环境上证明总成本胜出。** 8 个项目初筛、3 个深入研究足以改变投资顺序，不足以宣布替换成功。下一轮先在1小时内核对消费者；有活动需求才收口状态保真并比较“修复自动投影”与“停用自动投影、直接 Recipe 加原始证据审阅”；不安装外部候选，不借机重写架构。

术语：Oracle 指独立结果核验器；qualified 指通过既有作者链资格验证；facade 指兼容接口外观，不代表底层实现等价。

## 2. 当前基线及承接边界

### 2.1 实际核对与并发

- GitHub 元数据确认默认分支 `master`、具备写入权限；本轮建立独立的 `master` 浅克隆，起始工作树干净。未访问用户 Mac 的本地工作区，不能据此声称其未提交文件为空。
- 当前基线相对前轮 `ada827ed7ad538968f6971570ce7f2c1a571d477` 前进 3 个提交：`41bdcd6…`、`05ea1d5…`、`b25f432…`。其中 `05ea1d5…` 汇入大量桌面/Runtime 积累，不能把“只前进三次提交”理解成没有实现变化。
- 已读取根 `AGENTS.md`；根目录没有 `WORKFLOW.md`，实际自动化脚本工作流位于 `workflows/agent-to-recipe/WORKFLOW.md`。本轮只维护研究，不进入 S1—S12 生产业务 Recipe。
- 已核对产品化路线、Runtime capability、外部 workflow、Windows 台账、Browser stack/桥接、原生 AX/UIA、Recorder lowering、Scheduler owner 及相关质量记录。未重新开展前轮已支持的 Windows-MCP 泛化介绍。
- 提交前远端已前进到 `bf4f432ee814140cde16ab3960fe8e04d7302b01`，新增的是AI客服研究/设计文档；逐文件比对确认与本轮6个目标文件及相关执行源码无重叠。保留该并行提交，并以它为写入父提交。不切换、不新建、不强推分支；最终提交/推送状态以Git回执为准。

### 2.2 当前事实与证据上限

| 范围 | 当前核查 | 能支持什么 | 不能据此声称什么 |
| --- | --- | --- | --- |
| Runtime / CLI / MCP / Execution | 当前源码与公开合同存在；历史受控及原生记录可查 | 已有可复用执行与结果基础 | 全部 API、所有宿主或当前发行包全通过 |
| AX / UIA | `automation/accessibility*` 已实现；API 明示 Experimental；共享动作状态保留 `not_started/not_needed/acknowledged/unknown` | 原生 owner 存在，ACK 与业务结果分开 | Windows UIA 完整实机资格，任意原生控件可用 |
| Windows | `windows-compatibility.md` 保留 Hosted 窗口/构建/分发通过与 UIA/DPI/Recorder 待验 | 指定历史候选、指定 gate 的证据 | 当前 HEAD 在混合 DPI、多显示器、真实输入会话中通过 |
| Recorder / Recipe | 原始记录、语义 lowering、普通 JS 和资格链存在；历史 Calculator 有固定候选重复与扰动记录 | 有可维护资产与窄场景技术证据 | 演示一次即生成所有应用可靠流程；中文最终值可由拼音击键推断 |
| Scheduler | `pkg/scheduler/service.go`、`internal/processlock` 及 owner 文档已有 single-active runner / standby 基线 | 不必再创建同样的 Scheduler owner | Scheduler 的 DB 锁等于全设备跨提供方输入租约 |
| 当前固定网页任务 | 已安装 Task 两次不同订单查询、原 Run 持久结果与资源释放的历史实机记录 | 该受控开发包路径可行 | 普通网站、后台运行、侧栏关闭、上传文件或生产分发通过 |
| 旧网页链 | BrowserDOM/MCP/作者链/CI 仍引用旧 Core | 必须先盘点消费者再退役 | 同名 playwright facade 具有浏览器驱动语义 |

补充反证：`check-artifact-chain.js` 仍要求输入回执的 `receipt.ok` 和各项 `completed.ok` 为真，不能据此断言上述简单异常会通过正常资格链。全仓检索未定位到受版本控制的直接adapter调用点；历史本地调用仍未知。下一轮先核对使用归属，无活动消费者则优先隔离/停用，不强行修建新链。

本轮没有下载旧 `.runtime` 证据全集，没有重跑上述现场结果。历史报告中旧目录名和机器路径仅为来源标识，不作为本轮工作目录。[O1–O7]

## 3. 先固定三类代表任务

以下用户画像、频率和收益均是待验证假设；技术用例和失败依据分别给出。计算器是工程校准任务，不能把“计算器可自动化”当成付费需求。

| ID / 任务 | 谁使用、价值和频率 | 已有流程与实际记录 | 主要失败或成本 | 成功与独立核验 | 事实 / 假设 |
| --- | --- | --- | --- | --- | --- |
| T1 读取计算器结果再继续计算 | 跨应用自动化开发者验证真实数据消费；每次相关升级回归，实际频次未统计 | macOS Calculator `21×2→读取42→42+8→读取50`；11-18 同机单次优化从 133,232 ms 到 45,285 ms，仅缩小窗口枚举范围 | 窗口枚举耗时；焦点切走造成 STALE_TARGET；旧超时曾留下部分输入，之后未盲重放 | 第二段必须消费实际读值；独立观察 UI 两次稳定值，核对源读与消费关联；不能只验算预期数值 | 运行与计时是历史记录；通用性能与 Windows 成功均未知 [O2] |
| T2 中文多行编辑、改状态、保存为新文件 | 需要重复生成/修改本地业务文档的运营用户；假设每周多次，未测工时/付费意愿 | 当前 `macos-textedit-recipe.js` 有参数化 RTF 保存与目标/几何检查；历史 TextEdit smoke 只做输入、替换、AX 读回后丢弃，没有保存；另有受控字段中文 replay 证据 | IME 按键不等于最终值；模态保存、几何和焦点；跨应用文本最终值不可得；完整保存资格未定位到 | 新文件路径唯一；外部 evaluator 解码 RTF 核对精确中文、换行、状态和输入参数，记录原始字节 hash；原文件/旁窗不变；保存次数单独计 | 脚本存在与部分输入证据属事实；完整任务频率与保存成功率仍未知 [O6] |
| T3 桌面发起订单查询，再消费浏览器结果写回执 | 已有桌面脚本并需要网页查单的人；假设每日批量，当前没有业务量数据 | 11-23 现行安装 Task 查询 `ORD-104/paid/USD18.40` 与 `ORD-207/pending/USD71.25`；桌面确认同 Run 的持久结果、released、workerRetired 后写文件 | 配置/安装/目标文档固定成本；曾受残留输入影响超时；断连、撤权、ACK 丢失仅部分合同证据，现场注入未做 | 独立读取页面与回执文件，确认原 orderId/状态/金额、唯一 run/result、资源释放；未知时只查原 admission，不重新 start | 两次受控开发包历史记录属事实；用户价值、普通网站与生产运行仍是假设 [O3] |

**另保留一项工程 fixture，而不增加第四个用户任务：**旧 Demo2 是“读金额→填写→提交订单→服务端计数=1”，有三次 fresh run 和负控记录。它涉及业务写入，T3 是订单查询；两者不得混在一个成功率分母。该旧 fixture 可用来检验本轮发现的作者链投影问题，但其 PASS 不能转移给变化后的当前源码。[O4]

投资身份固定：T1是研发基准，T2是候选用户需求，T3是现有资产利用候选。T2需求未确认前只维护现有能力和失败证据，不因入表而启动大规模保存链。

场景价值的下一份必要数据不是 star：记录连续 10 次真实使用的意图、手工耗时、失败后修复分钟数、复用次数及替代方案。未有这些数据前，不建立收入预测或宣称产品市场匹配。10条记录不是通过门槛：若没有重复使用，或直接路线在结果等价下持续减少安装、维护和人工处理成本，降低或停止该模块新增投入；只有记录显示明确收益才继续。

## 4. 生态筛选与证据规则

### 4.1 记录规则

本研究使用文字标签，避免覆盖仓库已有 E0/E1 等验收定义：

- **官方述**：README、演示、发布说明或供应方成绩；只证明声称或报告存在。
- **源码**：固定 SHA 的具体组件/入口存在；没有运行承诺。
- **受控**：指定环境/fixture 的契约测试。明确标“上游”或“本轮”。测试源存在不等于测试通过。
- **设备实测**：指定设备、应用、权限、候选与真实后置条件；历史来源单列。
- **重复/回归**：同候选重复、扰动及版本变化后的重验；不由单次通过推断。

上游 CI success 不等于本轮测试；本轮合成 Node probe 不等于桌面实测。查不到的性能、成功率、成本写“未知”，不补估计数。MCP、CLI、SDK、HTTP 只是入口。完整 40 位 SHA、部分发布 tag 解引用、来源路径和许可在 manifest；表内缩写可追溯。[X1–X8]

### 4.2 八项初筛

层号：①平台观察/执行；②浏览器/移动；③Agent 探索规划；④录制编译参数化重放；⑤编排恢复调度会话；⑥验证测试诊断；⑦运行环境/交付/用户产品。覆盖层次不代表整层成熟。

| 项目及研究固定版 | 具体职责与入口 | 和 OpenDesk 的关系 | 证据及实际依赖影响 | 当前清单状态 |
| --- | --- | --- | --- | --- |
| Windows-MCP `79d2c2a…`；树中 0.9.0 | ①UIA/截图/输入/窗口，⑤控制权，⑥等待/读回；MCP stdio/SSE/HTTP，CLI 启服务 | UIA 重叠、有限执行器替代；也可由用户直接配现有 Agent | MIT；Windows + Python≥3.14；源码、上游 Windows pytest；本任务未测。发布 v0.9.0 是不同 SHA | 重点候选，深入 |
| MacOS-MCP `43af521…`；v0.4.7 | ①AX/窗口/输入，⑤服务生命周期，⑦分发；MCP/启动 CLI | 既有 macOS native 的替代入口，尚无收益证明 | MIT；Python≥3.11、AX/屏幕权限；增加另一宿主身份的维护成本；源码/上游材料 | 参考 |
| Playwright MCP `2337aff…`；0.0.86 | ②浏览器观察执行，⑥trace，⑦profile/session；MCP stdio/HTTP | 浏览器执行段与测试基础设施可替代；主控由客户端承担 | Apache-2.0；Node≥20；wrapper 固定依赖 `playwright-core 1.66.0-alpha-2026-11-18`，底层源码已迁 Playwright monorepo；不强制云 | 参考；需要通用浏览器能力时优先复用真实驱动 |
| Stagehand `2290e72…`；源码 SDK 4.5.0 | ②真实浏览器，③自然语言单步，④Action重放，⑥schema/trace，⑦本地/托管；TS/Python/Go SDK、CLI | 浏览器执行与局部规划整段重叠；可直接用脚本，非单纯 Provider | MIT；本地可运行；模型按需；server cache 依赖 Browserbase。已查源码/测试源，发行包与该 SHA 等价未证 | 重点候选，深入 |
| browser-use `456ff15…`；1.0.9 | ②③persistent Python REPL+CDP 的自主网页 Agent，⑥judge，⑦Cloud/本地；SDK/CLI/MCP/Cloud HTTP | 用户可直接采用的上层替代/产品竞争者 | MIT；Python≥3.11；默认云/gateway，可显式本地与自选模型；judge 不是独立业务结果 | 参考 |
| OpenAdapt `d749779…`；Flow源码4.0.1 | ①②④⑤⑥⑦；Capture/Compiler/Replay/Verify/Kernel/产品；CLI/Python SDK/stdio MCP，Cloud另计 | Recorder→Recipe→执行→验证的整段替代、完整产品竞争 | 相关核心组件MIT；Flow等要求Python3.11/3.12；平台extras/模型另计；Cloud可选专有；源码、测试源、上游有限实测 | 重点候选，深入 |
| Midscene `0941e3a…`；1.18.3 | ①②③视觉 Agent，④YAML/缓存，⑤测试生命周期，⑥aiAssert/报告，⑦SDK/CLI/Playground | 测试基础设施候选，同时与上层 Agent 重叠 | MIT；web/mobile/desktop分驱动，需模型；源码/发布可查；视觉断言不能替代数据Oracle | 参考 |
| Cua `c4cd5ce…`；Driver发布0.68.1另有SHA | ①Driver，②桌面/浏览器，⑤SDK/daemon，⑥Bench，⑦Lume/Spaces；MCP/CLI/SDK/C ABI | 驱动可替代、环境可复用、Spaces为上层产品竞争 | Driver/SDK/Lume MIT；Spaces/Driver Bench FSL-1.1-MIT，不能按根MIT整仓复用；上游分平台Delivered/Refused记录 | 参考；有隔离/多设备需求时升重点 |

Android-MCP 已做入口排除核查：`b5fd1b5…`，adb/mobile、MIT（可选 ADBKeyboard 另有 GPL-2.0）。当前没有代表移动任务，不计入八项活跃初筛，不新增移动适配。旧 AstronRPA/Peekaboo 研究保留为历史参考，本轮没有足够新缺口要求重扫。[O8][X9]

### 4.3 三项深入：哪些能力真正改变选择

#### Windows-MCP：借鉴观察成本和控制权，不把工具返回当成功

固定源码把 Screenshot 与完整 Snapshot 分开，提供 DisplayInventory、区域/显示器选择与控制状态。这说明“按需观察、局部取树”值得借鉴；OpenDesk 已有窗口枚举成本实据，但不能移用对方延迟宣传值。

`label` 最终由上次 Snapshot 数组解析成保存的中心坐标。它不是 OpenDesk AX/UIA ref，也不是窗口移动后仍新鲜的身份证明。Click 的回包甚至可能附带模态阻断警告。Type 的 `_read_back` 在无法读字段、焦点移动或部分多行/控制字符分支也能返回宽松成功，不能代替精确中文文件验收。

默认 relaxed Control 只管直接桌面输入；PowerShell 等在别的策略下才受 gate 约束。控制权是该服务器局部机制，不是跨进程独占、宿主能力授权或可强制取消的业务事务。若以后试用，先限定已证实的共同动作与坐标域；两执行器不能并发操纵一个设备会话；结果未知不能切换提供方补点。[X1]

**现在决定：借鉴/观察，不正式接入。** 只有同一 Windows 设备、相同编辑保存 fixture 和独立文件 Oracle 的重复证据显示实际收益，才升级；没有设备时继续做源码/合同工作，不伪造 UIA/DPI 通过。

#### Stagehand：当前 v4 不是旧 Agent 包装层

官方 v4 已去掉内置 `agent()`，以外部代码生成或 tool calling 拥有控制流；采用 `Stagehand.create({browser})`，动作/提取/观察返回 `{data, metadata}`。本地 browser 路径存在，Browserbase 不强制；server cache 则是独立的托管依赖。源码版本不能自动当发行包版本。[X4]

已观察 `Action` 可免推理重放，`extract` schema 检查形状，但这些都不验证订单、文件或业务副作用。缓存重放失败后的 live fallback、自愈重试路径存在**静态的部分执行风险**；本轮没有复现其真实重复提交，不能宣称为已确认上游事故。官方也提醒错误返回可能发生在动作之后。以后有界验证须明确关闭缓存/自愈或证明提交边界不可重复；模型/缓存条件不一致必须分组报告。

**现在决定：借鉴/观察。** 稳定网页优先考虑真正 Playwright 的确定性能力；页面变化导致维护成本被实证后，再比较 Stagehand 的局部规划。不要为使用它新写一套通用 browser agent loop。

#### OpenAdapt：允许替换录编播整段，严格核对验证强度

当前 Capture 接到 Flow 的 desktop record/转换，Compiler 生成 workflow、templates 和可读 Python，Replayer 有身份、后置、effect 与未知处理；Verify、Agent/MCP、Kernel 和产品入口覆盖多个层次。这构成 Recorder/Recipe 的完整替代候选，不能限定为底层 Provider。[X6]

固定 `execution_profiles.py` 的 Standard 最低核验可接受 `IMMEDIATE_SCREEN`，Regulated 才要求 `INDEPENDENT_SESSION`，workflow可提高门槛。`VERIFIED` 与签名回执不能直接映射成我们所需的独立文件/服务端真值。编录播 E2E 的 MockMed/漂移覆盖存在，但部分参数检查依赖屏幕 OCR。公开 Calculator native-authoring JSON 只观察未点击；calibre native 记录有一次误停与一次后续通过；这些都不是 T2 中文保存的通过证明。

**现在决定：重点候选/观察，停止无场景的自研编译链扩张。** 不立即迁移。若未来 Flow 完整子流程比自研维护成本低、可导出原始演示/参数/证据、并通过同一独立 Oracle，则允许替换整段生成与执行；不要求先转成 OpenDesk 私有 IR。MIT核心与可选Cloud、模型、测试目标的许可边界分开核查。

## 5. 产品价值与总成本：接受反方检验

### 5.1 用户直接用成熟组合会怎样

| 用户实际任务 | 直接替代路线 | OpenDesk 必须额外证明的价值 | 当前判断 |
| --- | --- | --- | --- |
| 稳定网页查询/表单、无需桌面 | 真Playwright + 普通脚本 + 独立业务Oracle；探索型可直接browser-use/Stagehand | 减少安装、授权、恢复或维护成本，而不是多一个入口 | 不要求经过OpenDesk；没有数据证明我们更便宜 |
| 演示一次、反复录入 | 直接OpenAdapt Capture/Flow/Verify | 在其未解决的目标应用/中文/已有资产迁移中降低总成本 | 暂保留现有可用链；整段替换是有效选项 |
| 多台隔离电脑交给Agent | Cua Driver/SDK/Lume/Spaces按组件选用 | 自定义业务集成和本地交付确有增益 | 停止泛化自建VM/多设备平台；真实需求触发评估 |
| 已有OpenDesk桌面脚本+浏览器安装任务 | 延续当前已安装Task交接；或迁移对应网页段 | 原始任务与参数跨执行器传递、可靠取消/未知处理、可核对文件结果 | 最接近已有资产的差异化假设，仍需10次真实使用记录 |

不存在“只要所有工具可插拔，OpenDesk就必有价值”的推论。若用户直接路线的功能和结果同等、安装更容易、维护更少，就推荐直接路线，减少或终止对应产品模块投入。

### 5.2 用同一张成本表，而不是比较star或一次延迟

每条路线记录 `建成首次可用的工时 + 安装/授权工时 + N次运行成本 + 失败后人工处理 + 升级回归 + 迁移退出`。模型费、托管费和人工分钟分别保留，只有写明单价假设后才换算；不虚构统一货币成本。

并列指标：业务完成率、错误目标动作率、误报成功率、重复副作用率、误停止率、冷/热端到端时长（中位数/尾部）、模型调用/Token、安装步骤与耗时、定位修复工时、一次版本升级改动、导出/回退工时。拒绝和停止计入全部尝试，不把“全拒绝、零误操作”称为高成功率。

| 路线选择 | 成功/错误/耗时影响 | 安装、成本、维护与退出 | 当前证据结论 |
| --- | --- | --- | --- |
| 修好OpenDesk | 可直接修已定位的真实缺口；重复任务成功率仍需测 | 保留已有安装与资产；继续承担native/作者链维护 | 本轮状态缺陷确定；优先投入最小修复 |
| 复用组件 | 有机会减少DOM/locator/测试实现；边界适配可能引入误判 | 增依赖与升级成本；保持普通文件/脚本出口降低退出成本 | 未有本任务收益，不先全平台接入 |
| 接入框架/服务 | 可能减少探索或录制成本；存在双主控/重试风险 | 新宿主、模型、服务、数据流与版本锁成本；必须可独立停用 | 仅重点候选，待任务数据 |
| 直接采用/整段替换 | 少一层集成；也可能失去现有会话/权限或UI体验 | 迁移资产与培训要计入；不能只算单次推理 | 对纯网页/演示编译/多设备都是有效反事实 |
| 收窄场景 | 减少无效范围、提高可测覆盖；不代表所有需求都完成 | 降维护面；可能减少潜在市场 | 当前默认：先保已有三类任务，市场价值待证 |

### 5.3 一年后的投资检验

仍值得保留：用户原始目标、业务真值、参数/结果定义、原始演示、独立验收器、可复位失败fixture、授权与操作归属、版本与证据关联、迁移导出。它们可由 OpenDesk 或外部方案继续消费。

减少或停止：未经需求证明的通用规划循环、跨所有平台的万能Provider接口、Playwright同形facade扩写、重建录编播/编排/VM整栈、只能在私有表示中存在的任务资产。保持兼容不等于继续扩张；真正删除必须完成消费者、导出、替代与退役验证。

## 6. 模块级有条件决定

此表是本轮取舍唯一台账；其他 owner 只链接本表，不另建路线表。“复用/替换”表示目标方向时，显式注明尚未实施。

| 模块 | 本轮决定 | 适用场景与依据 | 未知项/代价 | 会改变决定的证据 |
| --- | --- | --- | --- | --- |
| 任务目标、参数、业务结果、独立验收资产 | **自研维护**可迁移资产 | T1—T3；资产属于用户任务，不绑定执行器 | 用户流程/实际频次仍少；导出维护成本 | 成熟方案能同等表达、导入导出并降低维护时，可迁移owner |
| Browser Source Adapter | **自研最小修复**；失败则停用自动投影 | 本轮受控复现事实失真，先恢复可信输入 | 下游是否受影响尚未完整重验 | 最小修复不能无损表达状态或超预算，改为保留原始trace的人工/直接Recipe路线 |
| macOS AX / 现有native Runtime | **自研定向维护** | 有T1证据与已定位瓶颈，继续现有用户能力 | 当前头部/发行包回归及T2保存未知 | 外部同场景+升级回归证明总成本低且合同不丢失时替换该平台段 |
| Windows UIA/观察 | **借鉴/观察**Windows-MCP；继续补现有契约证据 | WIN-UIA/DPI/Recorder仍待验 | 双宿主、Python、句柄/坐标适配；无同设备对照 | 同Windows fixture重复通过且明确省成本后接入；未胜出继续现有实现 |
| 浏览器通用DOM/locator/等待 | **复用组件方向**，当前不接入 | 后续普通网站需要时优先真Playwright | 与现有登录会话/权限边界是否匹配未知 | 同任务安装+运行+维护总成本胜出，才替换限定网页段 |
| 现行已安装浏览器Task交接 | **复用现有链路** | T3已有两笔实机记录；不新造协议 | ACK丢失等现场注入、后台和production未验 | 直接驱动证明更简单且等价再替换；不能由旧Core结果代替 |
| legacy/upgraded/playwright facade | **停止新增投入**通用parity | 已明确只是兼容层，扩写会继续误导 | 现有调用者需迁移，保留错误/兼容修复 | 有真实消费者迁移需求时接真实驱动，仍不扩假parity |
| Recorder采集/编译/Recipe生成 | **借鉴/观察**OpenAdapt；停止无场景泛化 | 有既有资产也有整链外部替代 | 中文/IME、原生应用、迁移与人力成本未知 | 对同一演示的首次可用/维护/验收收益成立，允许Capture或整个Flow替换 |
| 通用Agent规划 | **停止新增投入**重复循环 | 现有Agent.run/外部Agent可承担；Stagehand v4主动移除内置loop | 用户体验与目标责任仍要明确 | 只有已确认任务在现有Agent上存在可复现缺口才补窄能力 |
| 复杂编排/恢复 | **接入框架方向**，沿现有CLI bridge；不新接服务 | 复杂分支可让Python/LangGraph拥有graph；原native执行仍独立 | durable resume/HTTP adapter仍非既成事实 | 真实长流程需求出现且checkpoint+副作用对账验证后扩大 |
| 本地调度/设备控制权 | **自研维护**既有Scheduler；会话合同可由外部实现 | 不复制single-active DB runner；跨提供方同桌面串行 | DB锁不管真人/别的driver；lease互通尚未实现 | 候选可验证提供取消/清理/交接且更低成本时替换实现 |
| 验证/测试/诊断 | **复用组件方向** + 保留业务Oracle | Playwright测试、Midscene视觉、OpenAdapt核验分级可参考 | aiAssert/judge/receipt等级不等于独立真值 | 误报/漏报/运行费实测合理后有限复用；业务真值仍不可省略 |
| VM、多设备、通用环境产品 | **停止新增投入**泛化自建；观察Cua/Lume | 本轮无确定需求，外部覆盖已广 | Spaces/Bench组件许可与产品依赖不同 | 确认多设备任务且直接方案缺必要能力再做窄扩展 |
| 移动端 | **停止新增投入**，Android仅留参考 | 无当前代表任务 | adb/IME/设备与部署成本 | 有可复用移动需求时重新入围 |

没有任何一行表示本轮已换掉执行器；没有删除既有代码。Runtime capability 的 `enabled/supported/configured/available` 语义仍遵守正式 owner；研究证据等级不能偷偷添加为已支持字段。[O7]

## 7. 集成与退出必须守住的职责

1. **先选任务主控。** 固定Recipe由其原主控负责步骤；外部自主Agent/Flow负责完整子任务时，OpenDesk只负责已约定的输入、取消、结果和交接，不能两边同时规划并重试同一动作。也允许外部完全主控、OpenDesk仅执行一个桌面步骤，或用户直接不用OpenDesk。
2. **再选设备/浏览器会话owner。** 同一桌面默认一个mutation owner；调度锁、Windows-MCP Control、Cua会话权各有作用域，不能假装天然互通。真人接管后停止派发，核对in-flight结果；控制权恢复不自动续做未知副作用。
3. **仅适配已验证交集。** 保留provider、session、snapshot/document epoch、坐标空间、观察时间与原始回执；label、AX/UIA ref、DOM target不互相强制转换。无法证明freshness则重新观察或停，不猜当前活动窗口。
4. **结果强度单独表达。** 工具ACK、schema合法、模型判定、屏幕回读、独立文件/服务端读回是不同证据；不能统一压成一个success。取消客户端不等于底层进程已停；未知不等于可重试。
5. **退出资产可用。** 采用前能导出目标、参数、原始演示、普通代码或外部bundle、结果/证据、依赖锁、失败fixture。停用时可回到旧Recipe或直接调用候选，先关闭旧调度/owner再切换；删除代码是另一个有消费者清单的动作。

这些是约束现有 owner 和将来适配器的评审要求，不是本轮新增的公共协议、全局锁或统一IR。具体生命周期仍归 `external-workflow-runtime-integration.md` 和 `pkg/execution`。[O7]

## 8. 唯一最小对照：保留修复，还是收窄自动作者链

本轮发现了确定的保真缺陷；它的当前业务影响要先核对消费者。没有活动消费者就停用/隔离，不强行推进实验。有需求时，下一轮只比较：

- **路线 A：**最小修复既有 Browser Source Adapter，保留源状态、关联与部分副作用，现有消费者不得仅凭投影把未知/失败升级为qualified；获得新独立对账证据后按既有合同重新判断，保留原始历史状态。
- **路线 B：**暂时停用该自动投影入口；冻结的直接Recipe继续走原执行合同，原始canonical trace、独立Oracle和人工审阅保留。明确显示“未经过自动作者链资格”，不得以人工阅读自动伪造qualified。
- **旧错误实现：**只作失败负控，不是可采用路线。成功样本仍须正常可用，不能靠把全部材料拒绝来达标。

同一组冻结的合成轨迹、同一原始任务/输入、同一独立预期表与预算；无模型、无桌面输入、无新依赖安装。先比较合同是否保真、有效任务是否还能交付、人工成本与停止比例。完整输入、样本/重复次数、冷暖条件、采用/只借鉴/停止阈值在唯一[验收方案](ecosystem-r1-minimal-acceptance.md)。它只证明作者链保真与消费资格，不证明T1—T3真实完成率。

后续只有实际成本数据指向网页段、录编播段或Windows缺口时，才从 Playwright、OpenAdapt、Windows-MCP 中选**一个**新现场实验。当前不预订三个集成项目。

## 9. 有限跟进与阶段路线

### 9.1 候选清单规则

- 正在使用：现有OpenDesk native/Recipe、现行已安装浏览器Task、已存在的外部CLI bridge；只按已证实范围写使用状态。
- 重点候选上限3：Windows-MCP、Stagehand、OpenAdapt。参考：Playwright MCP、MacOS-MCP、browser-use、Midscene、Cua；Android为范围外记录。
- 已淘汰是“该版本/组件不再选”，不是封杀项目。旧Cua已停维护的agent/computer入口不作为新选型；旧Stagehand v3接法不用于本轮v4设计；OpenDesk facade通用parity停止扩张。
- 复查责任归本仓库产品化协调owner，由当轮维护者执行；每次记录实际执行人，不虚构已分配个人。
- 月度最多60分钟，读重点候选发布差量和当前阻塞；季度最多2小时，重看直接采用路线与任务价值。这里是建议，不创建定时任务。
- 触发定向复核：解决当前阻塞；有价值的新场景；接口/平台/重要版本变化；总成本显著变化；原方案回归/停维护/依赖变化；外部覆盖了原先自研上层。star变化本身不触发实现。
- 两次季度复核无任务相关变化、没有使用者/消费方的参考项移出活跃清单，保留manifest历史来源。重点候选一个季度无决策价值降为参考；新项进入时替换旧项，不无限扩表。
- 每次只记 `日期、旧pin→新pin、变化来源、受影响任务/决定、需补证、负责人/预算、结论`。继续更新本表与manifest，不另建总架构或路线台账。

### 9.2 分期产物和完成条件

| 阶段 | 依赖与具体工作 | 产物与完成条件 |
| --- | --- | --- |
| 现在：恢复可信决策输入 | 当前研究和投影缺陷；重读最新master与原有P0任务，避免重复实现 | 本文、来源manifest、最小验收方案入仓；不升级任何live资格 |
| 下一轮：唯一P0 Goal | 先确认原缺陷仍在；按路线A/B对照，不重做整个S1—S12 | 最小修复或停用边界、稳定负控/消费者测试、真实状态报告；旧错误负控必须被抓住，未知不得生成成功 |
| 证据成立后：收集任务成本再选一段 | P0闭合；10次使用记录或一个明确新需求 | 写一个具体Goal，固定同设备/任务/候选/模型/Oracle；收益不成立就继续现有，不做外部接入 |
| 条件采用/替换 | 同场景重复、故障与升级验证通过；迁移/退出可演示 | 仅替换选定组件/子流程；owner、停止、兼容、回退和消费者迁移完成后才退役旧代码 |
| 长期扩展 | 真实移动/多设备/长流程需求 | 重用生态优先；无需承诺全平台或所有框架通用 |

## 10. 完成、未完成与下一轮唯一 Goal

本轮已完成：当前源码/owner及历史证据核对、三任务区分、八项初筛/三项深入、条件取舍、反方总成本判断、状态投影缺陷的合成复现、唯一最小对照与有限跟进方案。文件写入和Git状态见交付回执。

未完成：外部候选安装/集成/实测；Windows同场景对照；T2完整中文保存；现行网页任务现场断连/撤权/ACK丢失；当前HEAD所有历史资格重验；用户频率与付费价值验证；P0源码修复。这些未完成项不自动否定本轮研究交付，但阻止生产替换和全产品完成声明。

**唯一下一轮 Goal：`OD-BROWSER-SOURCE-TRUTH-P0-R1`——核对使用归属，让浏览器执行事实无损进入自动化作者链；无消费者或无法保证时停用该自动投影。**

具体修改范围：优先 `workflows/agent-to-recipe/scripts/browser-source-adapter.js`，复用 `artifact-validation.js` 和现有消费者/资格合同；必要稳定fixture与测试归 `tests/workflows/`，运行产物归 `.runtime/tests/browser-source-truth-p0/`。先用不超过1小时核对活动/历史调用者和原P0是否已由并行会话修复；若已修复只补缺证。不得顺带新增Browser协议、统一IR、外部Agent或Recorder重写。

验收核心：成功输入可正常处理；未知、未派发、确认失败、部分执行、错关联和过期目标不能提升为成功；原始来源不变；下游不能据此宣称已qualified或自动重放；不影响11-23独立installedTask路径。精确矩阵、预算及两条路线见验收方案。

## 11. 五视角独立审查

研究设计质量、任务真实成功率与工程验收分开。设计目标为95分，不因此调分。严重事实保真缺陷独立阻断自动作者链资格，不被均分抵消。

三个独立AI审阅任务分别核对五个视角；修正术语、冷暖分母、消费者先验与路径后形成以下最终分数。这是设计审查，不是具名真人专家背书。

| 视角 | 分数（100分） | 缺分原因 / 证据限制 |
| --- | ---: | --- |
| 产品价值 | 95 | 已有直接采用与退出规则，但重复需求、手工工时和替代成本仍待采集；不能宣称产品市场匹配 |
| 证据充分性 | 93 | 当前HEAD的完整作者链、目标设备同场景对照与路线B真实人工成本未测；部分历史原始产物不在克隆中 |
| 工程可实施性 | 94 | 范围、输入、分母与预算明确，但真实活动调用点、修复及停用入口尚待下一轮核对/实施 |
| 演进能力 | 95 | 可整段替换和有限跟进明确；迁移导出/回退未实测，复查由当轮维护者落实 |
| 可理解性 | 95 | 已区分任务、链路与验收级别；真实现场与降级成本仍需后续产物解释 |

算术平均：`(95 + 93 + 94 + 95 + 95) / 5 = 94.4 / 100`。没有达到95的综合设计目标；保留差距，不调分。

未发现阻止本轮研究文档交付的严重文档缺陷。旧adapter事实保真缺陷仍待处理；它不等同于已证实的现场误操作或资格绕过。

当前外部候选本任务成功率：**未测**；本轮仅一个合成投影探针，不能报告总体成功率。工程状态：**研究/文档已形成，生产接入未开展，P0待修**。旧场景的历史通过只对各自冻结候选和环境有效。

## 12. 来源索引

仓库来源均在本轮基线重新读取；关键实现已抽查，不把旧路线状态直接当源码事实。外部固定URL与所读路径在manifest，以下链接是阅读入口。

- **O1** [AGENTS](../../../AGENTS.md)、[Runtime capability](../../architecture/runtime-capability-contract.md)、[Windows台账](../../quality/windows-compatibility.md)、[原生Accessibility](../../architecture/desktop-automation/native-accessibility.md)、[API Experimental边界](../../api/accessibility.md)。
- **O2** [11-18 capability-first](../../quality/mcp/2026-11-18-capability-first.md)、[同机性能与未完成网页证据](../../quality/mcp/2026-11-18-capability-efficiency.md)、[当前计算器Recipe](../../../examples/ai-cli/macos-calculator-recipe.js)。
- **O3** [11-23已安装Task验收](../../plans/browser-automation/desktop-installed-task-flow.md)、[Recipe与Controller](../../../examples/integrations/installed-browser-task/README.md)、[实际flow.js](../../../examples/integrations/installed-browser-task/flow.js)。
- **O4** [Browser stack](../../architecture/browser-automation/stack.md)、[旧Core报告](../../quality/browser-automation/core-demo-report.md)、[旧Demo2报告](../../quality/browser-automation/integration-golden-demo-report.md)。
- **O5** [Browser Source Adapter](../../../workflows/agent-to-recipe/scripts/browser-source-adapter.js)、[现有消费者保护](../../../workflows/agent-to-recipe/scripts/check-artifact-chain.js)、[独立probe复现说明](ecosystem-r1-minimal-acceptance.md#2-本轮已复现的失败基线)。本轮原始输出 `.runtime/tests/ecosystem-evolution-r1/browser-source-state-probe.json` 仅本地留存，不进入Git；稳定复现步骤已写入验收文档。
- **O6** [TextEdit源码](../../../examples/ai-cli/macos-textedit-recipe.js)、[历史Recorder/TextEdit smoke](../../quality/recorder/2026-09-01-agent-first-recorder-calculator-vertical-slice.md)、[IME最终值研究](2026-09-10-recorder-ime-final-value.md)、[runtime surface audit](../../quality/runtime-api-surface-audit.md)。
- **O7** [Scheduler owner](../../architecture/scheduler-runtime-concurrency.md)、[service源码](../../../pkg/scheduler/service.go)、[外部workflow owner](../../architecture/external-workflow-runtime-integration.md)、[Recorder lowering](../../architecture/desktop-automation/recorder-semantic-evidence-lowering.md)、[产品路线](../../architecture/productization-roadmap.md)。
- **O8** [既有生态研究增量](2026-09-10-computer-use-agent-competitor-rescan-addendum.md)。
- **X1** [Windows-MCP固定源码](https://github.com/CursorTouch/Windows-MCP/tree/79d2c2a3da8bf8a9630daefe7cf4d7f7fc27866d)。
- **X2** [MacOS-MCP固定源码](https://github.com/CursorTouch/MacOS-MCP/tree/43af521b282ebaa9f7a5acb4206ccb260d68273e)。
- **X3** [Playwright MCP固定源码](https://github.com/microsoft/playwright-mcp/tree/2337aff0213d28db41d3e3daf48cee19b3d0bd82)。
- **X4** [Stagehand固定源码](https://github.com/browserbase/stagehand/tree/2290e72aeecea208ca9fe11c941c74b4480326f4)、[v4迁移](https://docs.stagehand.dev/v4/migrations/v3)、[缓存](https://docs.stagehand.dev/v4/best-practices/caching)。在线文档为检索日快照，源代码结论以固定SHA为准。
- **X5** [browser-use固定源码](https://github.com/browser-use/browser-use/tree/456ff150afb8fd09fc32db1a0d4d64bd85c505cd)。
- **X6** [OpenAdapt固定源码](https://github.com/OpenAdaptAI/OpenAdapt/tree/d749779c14a23fa2a28d8a74d514f9fd769365c5)、[readback ladder](https://github.com/OpenAdaptAI/OpenAdapt/blob/d749779c14a23fa2a28d8a74d514f9fd769365c5/packages/flow/docs/READBACK_LADDER.md)、[execution profiles](https://github.com/OpenAdaptAI/OpenAdapt/blob/d749779c14a23fa2a28d8a74d514f9fd769365c5/packages/flow/openadapt_flow/execution_profiles.py)。
- **X7** [Midscene固定源码](https://github.com/web-infra-dev/midscene/tree/0941e3adf2b682ecd88130d0305c4fb4fb93a0d8)。
- **X8** [Cua固定源码](https://github.com/trycua/cua/tree/c4cd5cef8819642f209a1f0073591eea5348d732)、[组件许可](https://github.com/trycua/cua/blob/c4cd5cef8819642f209a1f0073591eea5348d732/legal/LICENSING.md)、[分平台动作证据](https://github.com/trycua/cua/blob/c4cd5cef8819642f209a1f0073591eea5348d732/libs/cua-driver/docs/action-support.md)。
- **X9** [Android-MCP范围外参考](https://github.com/CursorTouch/Android-MCP/tree/b5fd1b56de0eaa5b46d98361155548914b0fe6ac)。
