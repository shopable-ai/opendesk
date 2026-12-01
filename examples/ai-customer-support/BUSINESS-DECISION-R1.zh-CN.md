# AI 客服商业决策 R1 与主研究索引

任务：`OD-AI-BUSINESS-INTELLIGENCE-R1`。日期：2026-11-30（Asia/Shanghai）。状态：研究交付；真实付费验证尚未开展。

## 决定

优先用现有 AI Reply 客服副驾验证一个狭窄付费任务：国内中文 B2B SaaS 小型支持团队，依据获准知识准备带依据、由人审核的回复。先证明真实问题的净处理时间与质量收益，再扩渠道、团队共享或云端业务。知识库先作为客服内部能力，暂不另立通用知识库 SaaS。

主研究保存在独立 Browser 仓库，本文件只记录与 Desktop 有关的商业取舍和索引，不复制案例数据库或改写现有产品路线。

| 主研究 | 固定版本入口 |
| --- | --- |
| 统一入口、样本与并行研究口径 | [README](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/README.md) |
| 结论与 TOP 3 | [EXECUTIVE-SUMMARY](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/EXECUTIVE-SUMMARY.zh-CN.md) |
| 两仓能力、历史验收与语言/容量边界 | [CAPABILITY-AUDIT](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/CAPABILITY-AUDIT.zh-CN.md) |
| 成本、首单与可调模型 | [UNIT-ECONOMICS](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/UNIT-ECONOMICS.zh-CN.md) |
| 有界试点与停止条件 | [PAID-PILOT-PLAN](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/PAID-PILOT-PLAN.zh-CN.md) |
| 唯一下一任务及完整提示词 | [NEXT-ACTIONS](https://github.com/shopable-ai/opendesk-browser/blob/5572a3e039d2b96ab868d499be239145299e2723/docs/research/ai-business-intelligence/NEXT-ACTIONS.zh-CN.md) |

Browser正式研究提交：[`5572a3e039d2b96ab868d499be239145299e2723`](https://github.com/shopable-ai/opendesk-browser/commit/5572a3e039d2b96ab868d499be239145299e2723)，默认分支 main。本索引在 Desktop 默认 master 差量保存，不创建分支、PR 或第二套客服项目。

## 首个报价与真实边界

首选假设为299元/30日：单负责人、单设备、1000次草稿、一次≤2小时批准资料整理/导入、月≤30分钟支持。先覆盖一个产品的5–10个高频中文意图；若选Browser现有FAQ入口，整库还须同时≤20条且规范化JSON UTF-8≤8192字节，5–10意图也不保证装得下。不能把此Browser限制误写成Desktop知识存储的统一上限。

当前安装包、Provider、输入与审核复制路径必须先验，不能承诺整站文档RAG、团队ACL、云同步、个人微信监听或全自动发送。并行499元/14日、≤4小时的知识整理与效果验证是不同服务范围；若软件门槛未过或客户主要购买治理服务，记录理由后整体改走服务方案。首批客户只验证一个具体报价，不把一次试点费、订金或实施费记成MRR。

资料和成本均需获真实客户证据。按299元方案国内60元/小时、首单导入2小时+支持半小时及其他直接预算，余量约109.02元尚未扣获客与固定费；百户稳态毛利不能冒充首单利润。完整假设与敏感性以主研究模型为准。

## Desktop复用与依赖顺序

- 沿[PRODUCT-ROADMAP](PRODUCT-ROADMAP.md)既有owner复用六页业务、商品/客户/订单资料结构、知识/来源审核、受控草稿与失效保护；有真实本地文件/窗口需求才把Desktop设为必装入口。
- `CHANNEL-R4`继续处理获准真实上下文。现有`native-adapter.js`的t1/t2/t3、自有窗口fixture与21/21状态保护历史，不证明微信、电商或任意桌面渠道已可交付。
- `QUERY-Q1`继续处理真实知识质量与外部知识工程归属。当前Query launcher依赖两仓之外的`apps/query-api`与`libs.project_knowledge`；2026-11-19四个业务案例仅1通过的记录保留，不能被状态保护成绩覆盖。
- 不新增第三套知识库、第二个Host或共享云平台。模型来源、账号/资料隔离、人工审核、旧稿失效及UNKNOWN不重发沿现有合同；实付不授予自动发送或订单操作权限。
- 单机付款试点可采用明确对账和人工开通；现有entitlement包/激活资产与完整SaaS团队计费不同。未上线的权益、同步和订阅运行能力不写入报价。

原审计冻结Desktop `bf4f432ee814140cde16ab3960fe8e04d7302b01`；另补读 `3de05fc09dde5296c90393ef7b320033514e493d` 的生态研究。后者记录2026-11-23两次受控Recipe→已安装Browser Task→持久结果/资源释放→桌面文件查单成功，属于窄场景历史证据，不替代WebFlow/Codex全链、当前渠道或商业验收。旧browser-source-adapter状态投影风险沿生态原owner核消费者后处理，本研究不修改其代码。

## 下一轮唯一目标

`OD-AI-BUSINESS-VALIDATION-R2`：同一客户画像取得首批三家非关联客户的真实付款，并记录回答质量、全流程净省时、实施/支持成本和到期续费观察。7/30/90日是计划周期，不是未经验证的承诺。

先完成可审阅的试点范围、演示、报价、授权和数据记录；已有授权范围直接推进。外发邀请、具体合同与收费按用户明确授权执行，不把研究任务自动扩为对外联系。没有真实资料或客户资源时完成不受阻工作，明确缺项，不捏造样本或付款。指标、对照和停止条件直接使用主研究的试点计划。

本轮只读审计与文档交付；没有修改产品代码、配置、依赖、版本或既有路线，没有在用户Mac启动/验收当前产品，没有实际客户访谈、付款或留存数据。
