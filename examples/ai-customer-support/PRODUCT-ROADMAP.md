# OpenDesk AI 客服：产品定位、聊天接入与后续研究路线

> 日期：2026-11-30。状态：研究与设计提案（PROPOSED），不是已实现合同、产品发布或验收结论。
> 审计基线：`shopable-ai/opendesk@05ea1d5ad5417e323d88592de5f61f2aa0d64cda`（master）。
> 本文由本轮需求讨论沉淀，供后续竞品研究、Jev Chat 真机试验和架构评审复用。既有 [DESIGN.md](./DESIGN.md)、[README.md](./README.md) 仍是产品设计和当前运行说明的 owner；未获确认的提案不得覆盖它们。

## 1. 原始需求与关键决策

目标不是再做一个只会润色聊天的 AI 工具，而是在客服原有聊天场景中完成「理解问题 → 找可信业务知识及客户、商品、图片、订单资料 → 生成并审核回复 → 客服采纳 → 完成接待」。将聊天平台接入能力与业务能力分离，以便在个人微信辅助使用、企业微信官方渠道及其他适用渠道间复用已有业务逻辑。

Jev Chat 是感知与交互的参考，而非完整业务需求的上限。现有六个业务 Tab（推荐回复、知识库、客户档案、商品、图片、订单）先保留，独立设置仍为低频入口。后续用真实任务和使用频率判断哪些应留在首屏、按需展开、整合到详情，或迁到管理面；不以页面数量或竞品功能数量为评判标准。

当前优先验证平台输入的可行性和回复质量；不为追求功能齐全立即引入完整 CRM、呼叫中心、工单系统或跨渠道全自动托管。

## 2. 现有实现和已知缺口

- React/TypeScript 前端、380px 双窗助手、六业务页、来源审核、编辑及复制/受控填稿、商品与订单等结构化数据已经有代码。参见 [README](./README.md)、[设计](./DESIGN.md)、[React state owner](./src/state.tsx)。
- [原生入口](./native-demo.js) 与 [native-adapter](./desktop/native-adapter.js) 绑定自有 fixture 的进程、窗口、固定客户和消息标识，不是真实微信适配器。
- [2026-10-30 微信预检](../../docs/quality/ai-customer-support-wechat-20261030.md)、[2026-11-06 微信能力核对](../../docs/quality/ai-customer-support-wechat-20261106-readonly.md) 记录 AX 缺少消息与输入语义、离线截图 OCR 候选，以及重新登录提示。具体风控因果未证实；截图识别不等于稳定会话/消息 ID，也不证明长期安全。
- [2026-11-19 复现报告](../../docs/quality/ai-customer-support-trial-repro-20261119.md) 的历史合成聊天实窗+真实 Query 验收有通过证据，但四例业务案例仅 1 例通过；不能将 1/4 外推为总体回答准确率。上游检索质量作为独立任务，不通过放宽证据门槛绕过。
- [2026-11-20 客户档案报告](../../docs/quality/ai-customer-support-customer-profile-20261120.md) 采用一客一份 Markdown 和 CRM 身份关联；真实客户端的可信关联与写回仍有缺口。
- 已有公共能力见 [Screen](../../types/Screen.d.ts)、[Vision](../../types/Vision.d.ts)、[OCR 示例](../vision/ocr.js)；先验证复用，不重复开发 Runtime。
- 以上基线来自源码和历史报告，本次未启动应用、未重跑测试、未操作微信。

## 3. 产品类型和初步竞品功能证据

以下为官方说明与 README 的初步调查，不是全面竞争对比、价格研究或实测。后续记录版本、日期、许可证、截图/文档定位、实际适用平台、收费档位和验证等级。

| 参考 | 类型 | 公开功能证据 | 借鉴方向 |
| --- | --- | --- | --- |
| [Jev Chat macOS](https://github.com/jev-chat/jev-chat-jarvis-mac) | 聊天副驾 | 截图 OCR、气泡/引用识别、意图/风险、话术与候选排序、区域校准、复制/受支持的填写 | 感知、校准、紧凑交互；不把写入能力当成所有平台通用 |
| [Customer-Agent](https://github.com/JC0v0/Customer-Agent) | 电商 AI 客服 | README 介绍拼多多接入、商品/客服双知识库、商品同步、推荐、转人工、队列 | 商品与业务知识、业务工具、接入与引擎解耦 |
| 回柚（[同作者说明](https://github.com/JC0v0/Customer-Agent)） | 旁挂客服 | 本地话术面板、团队版 AI 推荐与协作 | 轻量日常工作区；独立官网与付费项待核 |
| [微伴助手聊天增强](https://weibanzhushou.com/help/2022/05/13/%E8%81%8A%E5%A4%A9%E5%A2%9E%E5%BC%BA/) | 企业微信侧栏 | 文字/图片/链接素材、分类和快捷回复 | 常用素材就地使用；区分企业微信官方能力与个人微信 |
| [微盟企微侧栏](https://help.weimob.com/os/article/5171) | 商业侧栏 | 客户画像、订单、话术、商品链接 | 客户/商品/订单在当前对话中的关联 |
| [晓多帮助中心](https://www.xiaoduoai.com/help-center) | 电商客服 | 客伴、跨平台商品知识库、Agent Cloud、图片知识、工作台文档 | 商品数据和知识治理 |
| [Chatwoot Captain](https://www.chatwoot.com/hc/user-guide/articles/1738101283-captain-_-introduction) | 多渠道客服平台 | 知识、摘要、拟稿、客户记忆、自定义工具、转人工、自动翻译 | 业务工具、上下文、人工接管 |
| [智齿科技](https://www.zhichi.com/) | 企业客服平台 | 全渠道、订单/业务、工单、Copilot、语音摘要等官网功能描述 | 业务闭环、运营反馈；不直接照搬整套系统 |

既有研究：[开源选型](../../docs/research/ai-customer-support-automation-options-20261106.md)、[GitHub 参考](../../docs/research/ai-customer-support-references-20261106.md)。后续增量核对，不原样重做旧报告。Jev Chat [Issue #139](https://github.com/jev-chat/jev-chat-jarvis-mac/issues/139) 是进一步核实的风险案例；供应商声明并不证明当前版本一定不触发限制。

## 4. 产品能力树（建议）

```mermaid
flowchart TD
    Root["OpenDesk AI 客服助手"]
    Root --> Work["接待工作区"]
    Root --> Know["业务知识与数据"]
    Root --> Connect["聊天渠道接入"]
    Root --> Ops["质量与运营"]
    Work --> Reply["理解意图 / 推荐回复 / 审核 / 采纳"]
    Work --> Customer["客户档案 / 历史沟通"]
    Work --> Material["商品 / 图片 / 话术 / 订单"]
    Know --> FAQ["FAQ 与政策 / 商品知识 / 来源版本"]
    Know --> Tools["查询订单等获准业务工具"]
    Know --> Admin["导入 / 同步 / 管理"]
    Connect --> Manual["主动导入 / 截图识别"]
    Connect --> Fixture["原有测试客户端"]
    Connect --> Official["获准官方渠道"]
    Ops --> Review["人工核实 / 接管 / 异常处理"]
    Ops --> Eval["质量评测 / 错题回流 / 统计"]
```

这里的树是产品范围，不是导航结构；单个能力也不一定需要独立 Tab。实证后选择保留、前置、按需呈现、迁移管理或延期。

## 5. 聊天平台接入架构（建议，非当前实现）

```mermaid
flowchart TD
    UI["现有 React 六业务页 + 设置"]
    Core["客服业务：Query / 证据审核 / 客户 / 商品 / 图片 / 订单"]
    Contract["Chat Adapter 合同：上下文 / 能力 / 授权 / 失效 / 动作回执"]
    UI <--> Core
    Core <--> Contract
    Contract --> Fixture["Fixture：保留现有 AX 测试"]
    Contract --> Manual["Manual：用户主动导入文本"]
    Contract --> Vision["Vision：获准截图与本地 OCR"]
    Contract --> Official["Official：获准官方消息 API"]
    Fixture --> Runtime["现有 OpenDesk Runtime：窗口 / 截图 / Vision / 剪贴板 / AX"]
    Manual --> Runtime
    Vision --> Runtime
    Official --> API["渠道官方接口"]
```

抽象放在业务与具体渠道之间；Runtime 不承载客服专有知识。Official adapter 不依赖桌面窗口操作，不与个人微信好友会话能力混为一谈。不要为抽象另建第二套 reducer、RAG 或宿主 Runtime。

能力声明至少区分：用户提供上下文、窗口绑定、稳定会话身份、稳定消息身份、可读上下文完整性、可信新消息事件、复制、受支持的草稿写入、正式发送、独立回执。截图来源若只有候选文字，应当明确不具备可靠客户关联、完整历史、可信自动触发或发送能力。Fixture 标识绝不能当成真实客户身份。具体字段和目录迁移留待结合现有协议评审，不预造 API。

## 6. 客服接待链路与异常分支（建议）

```mermaid
flowchart TD
    Start["选择接入方式并获准输入"]
    Input["采集/导入当前会话上下文"]
    Verify{"范围与上下文可核对？"}
    Confirm["用户确认/纠正识别内容，或补充问题"]
    Search["查询知识、商品、订单等适用资料"]
    Evidence{"事实依据及覆盖充分？"}
    Human["澄清 / 人工核实 / 交接"]
    Candidate["生成带证据的待审候选"]
    Review["核对来源、选用、编辑"]
    Fresh{"仍是当前上下文且动作可用？"}
    Copy["复制，由用户在原聊天自行处理"]
    Draft["受支持且获准时填稿，独立读回"]
    Send["由用户确认发送或获准官方流程处理"]
    Stop["停止旧动作，保留人工稿，重新确认"]
    Start --> Input --> Verify
    Verify -->|不足| Confirm --> Verify
    Verify -->|可核对| Search --> Evidence
    Evidence -->|不足或冲突| Human
    Evidence -->|充分| Candidate --> Review --> Fresh
    Fresh -->|否| Stop
    Fresh -->|人工复制| Copy --> Send
    Fresh -->|受支持的填稿| Draft --> Send
```

首期人工导入不是自动捕获或自动发送；在个人微信侧优先复制并由用户粘贴。外部模型数据授权、用户显式选择、可信身份关联、迟到响应、原草稿保护、账号/会话失效、未知回执不重试须沿用既有设计的严格边界。真实平台新动作以官方许可、实际能力和单独验收为前提。不得以绕过风控为目标。

## 7. 后续执行分工与非重复原则

| 工作流 | 要解决的问题 | 输出/阶段出口 |
| --- | --- | --- |
| JEV-R1（独立实验） | 第三方程序到底能否运行、能看到什么、怎样生成和采纳建议 | 独立目录真实启动、脱敏证据、已测/阻塞；不修改本仓库客服 |
| PRODUCT-R1（本次后续） | 开源与收费产品都有哪些真实功能、哪些值得做、如何组织界面 | 功能矩阵、用户任务、信息架构、优先级、商业价值、差量预览；未实机证实的结论分级 |
| CHANNEL-R4 | 在不依赖 fixture 的情况下接入用户主动提供的聊天上下文 | 通用合同与最小闭环；保留既有 UI 和回归；不假设真实微信可自动写入 |
| VISION-R5 | 聊天截图和识别是否可靠 | 基于 JEV-R1 与现有 Runtime 的差量验证；合成/获准样本、错误率与失效条件 |
| QUERY-Q1（并行） | 真实客户问题答复质量 | 上游独立任务、固定测试与留出集、知识覆盖/冲突/限定条件，不削弱证据审核 |
| OFFICIAL-R6 | 商业渠道的稳定正式接入 | 核实具体渠道和权限、独立验收 |

上表是建议顺序和分工，不表示已派发或执行。PRODUCT-R1 可与 JEV-R1 并行，但不得重跑安装或真机实验；引用其真实报告，未取得时标记 BLOCKED 或 NOT_TESTED。尚未确认的 UI 删除/合并只做候选方案；不以此文替代用户确认。

## 8. 后续产物与归属

- 本文：目标、能力树、接入架构图、接待流程图、决策与任务交接；Mermaid 是可维护图源，GitHub 可直接渲染。无需保存聊天中不可编辑的示意图片作为正式真相；需要离线查看时从同一图源导出 SVG 并标记为派生产物。
- 竞品报告、功能比较及外部证据索引：沿用 `docs/research/`，原始公开材料引用的 manifest 归 `docs/research/external/`。记录版本、来源、付费条件和证据级别。
- 产品需求和已确认 UI：增量更新现有 `DESIGN.md`；启动/当前实现/限制归 `README.md`；现有 `src/` 生成唯一 `preview/index.html`，不维护第二套正式原型。
- 真实实施质量与验收矩阵归 `docs/quality/`；稳定合成 fixture 与测试归现有测试 owner；执行日志、真实截图、探测记录等落到本机 `.runtime/tests/ai-customer-support/`，不提交含私聊、密钥、真实客户资料的证据。
- 新提示词/交接只引用基线、已完成产物、实际提交、剩余任务、硬门槛；不要复制全文另造需求真相。

## 9. 产品研究的评价方法

以同一组客服任务比较竞品和现有实现：接待咨询、查商品、发图片素材、查询订单、核实历史承诺、异常转人工、关闭或切换会话。记录完成步骤、耗时、上下文错误、依据可靠性、认知负荷、功能使用频率和真实接入成本。用独立专家百分制评估产品价值、任务覆盖、界面易用性、架构复用、渠道可行性、验收与维护性，综合取算术平均。设计目标 >=95/100；证据不足不补分、P0/P1 缺陷不宣称完成。任何具体产品或当前 OpenDesk 运行质量需真实验证后再评分。

本轮仅为设计和研究入口，没有改动应用代码、现行设计合同、安装包、上游 Query、微信权限或认证，也没有新增已验收功能。

## 10. PRODUCT-INTELLIGENCE-R1 研究增量（2026-11-30）
本轮远端审计基线 b25f4321c77c51c061b8f8fc93a045045d0db142；未改现有能力树/架构图/接待流程图。补充三份研究与验收 owner：
- [竞品、功能矩阵及商业价值](../../docs/research/ai-customer-support-product-intelligence-r1.md)
- [源码差量、通用合同与六页交互候选](../../docs/research/ai-customer-support-channel-and-workspace-r1.md)
- [阶段验收及交接](../../docs/quality/ai-customer-support-product-intelligence-r1.md)

决策：软件/SaaS 与小店高频业务咨询为先；个人微信自动感知不作为首期发布的硬依赖。保留六页及现有审核；把相关资料按需放入推荐回复，先做真实任务对照而非删页。P0 CHANNEL-R4 为下一轮代码，QUERY-Q1 并行独立；两者分别验收。随后 PRODUCT-TOOLS-R1 复用本地业务模型，可信客户与订单、Vision、官方渠道均单独验证。UseChat 当前固定版本已转向 macOS Skill/单步脚本，不能照搬旧版 README 的跨平台观察能力；Jev 真机实验依赖仍未取得，未重跑。所有研究项是设计候选，当前 runtime/业务/预览不变。综合设计自审 91.875/100，尚未获得独立评分 ≥95；未测项不能因文档提交关闭。

## 11. WECHAT-AUTOMATION-R2 / OFFICIAL-R6 接续（2026-12-02）
目标：真正的微信客服自动接待，而非 Jev 克隆或个人微信桌面自动回复。优先选择企业微信「微信客服」官方 API；个人微信既有好友私聊不等同客服入口。沿用已有六页、业务资料、Query 证据审核、人工辅助/fixture 安全边界；不创建第二套应用。
- [竞品及 Jev 原始证据增量](../../docs/research/ai-customer-support-product-intelligence-r1.md)
- [官方渠道对比、消息协议、状态机与架构](../../docs/research/ai-customer-support-channel-and-workspace-r1.md)
- [事故、本机阻塞、测试和实施 gate](../../docs/quality/ai-customer-support-product-intelligence-r1.md)
- [外部证据 manifest](../../docs/research/external/ai-customer-support-wechat-automation-r2.json)
- [R1 test-only 合成合同参考模型](tests/wechat-kf-contract-mock.test.mjs)：V8 同步 13/13，尚未在 Node 本地运行，未接入 runtime，不是实际 HTTP/微信接入。

审计基线 `2edab5c950710fc2ef3ab6e1b3e1e03b7fecac90`。未取得官方原文和账户授权、本机 MCP 不可用，真实消息收发/人工接管/AI 自动发送均未验收。设计先行、Mock 可复验；下一轮仅 OFFICIAL-R6-KF-PILOT（真实 HTTP mock→事务持久化→官方获准测试账号），不提前重做 UI/Query/AI 模型/个人微信实验。通过 R1 独立双向证据后再推进业务整合与自动回复。综合证据自评 72.25/100，未达 95。

## 11. WECHAT-MARKET-INTELLIGENCE-R1 专项研究（2026-12-02）

[专项总入口](research/wechat-market-intelligence/README.md)：区分个人微信桌面RPA、官方ClawBot及企业微信客服；保存38条候选数据与源码、授权、风险、评分。建议官方微信客服优先验证自动接待，原有客户维持用户主动导入的人工副驾；ClawBot独立Agent通道，不承诺接管个人好友。当前研究有缺证，非生产批准，不覆盖CHANNEL-R4/QUERY-Q1和既有商业试点。专项后续唯一入口：[NEXT.md](research/wechat-market-intelligence/NEXT.md)。
