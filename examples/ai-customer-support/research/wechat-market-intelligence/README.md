# 微信自动客服市场与技术情报 R1

> 任务 OD-WECHAT-CUSTOMER-SERVICE-MARKET-INTELLIGENCE-R1；核验 2026-12-02；仓库基线 1b55c227c60d14365ce3f66452e32ff3eaf2e393；状态：RESEARCH_PARTIAL / 建议决策，非实机验收、非法律意见、非平台授权。

## 核心结论

1. 微响、有客RPA、微客AI明确面向个人微信自动回复；证据是厂商说明，不是独立可用性或腾讯授权。微响的隐私政策明确AX/录屏及外部AI数据流。有客和微客称桌面RPA。三者均不能作为生产许可证明。
2. 腾讯ClawBot公开插件确有官方接入及MIT代码。当前固定源码仅direct，多个绑定账号以及他人Bot实名授权不等于接管个人好友或微信群。推荐Gateway桥接作为单独Agent功能，不替代微信客服。S20-S29。
3. WorkBuddy微信助理/客服号用于远程任务；企微深度集成曾有企业授权办公能力，但11月29日入口处于升级优化中。未取得普通第三方同等权限或个人微信好友接管证据。
4. 官方微信客服是首个全自动渠道优先验证对象；智齿、美洽、腾讯Desk提供具体授权案例。现有个人客户以主动导入—可信知识—人工复制发送保持服务价值，后续引导客户自愿使用企业客服入口。
5. 2026-01-29微信公告明确涉及模拟按键/自动脚本及违规数据采集；10-24企微公告确认第三方外挂被攻破。Jev #139记录登出，#141未闭合。没有封号概率数据，不将任何产品指认为10-24涉事工具。
6. Dify-on-wechat明确个人号依赖失效；不复制非官方接入。复用现有OpenDesk业务逻辑，不重写UI/Runtime。

## 继承现状

既有 [PRODUCT-ROADMAP](../../PRODUCT-ROADMAP.md)、[商业决策](../../BUSINESS-DECISION-R1.zh-CN.md) 和 [业务集成合同](../../integrations/README.md)。历史文档记录六业务页、Query/证据审核、fixture native adapter、四个业务样本仅1通过；现有business sync DTO与聊天消息渠道不是同一合同。本轮读远端文档，未重跑测试或真机。此前CHANNEL-R4、QUERY-Q1仍按原owner继续，不能被此专项覆盖。

## 文件入口

- [COMPETITORS.md](COMPETITORS.md) 与 [competitors.csv](competitors.csv)：38条候选，包含产品、平台、组件与对照，不是38款已验证个人微信软件。低证据、低star单列；UNKNOWN不可当否定或许可。
- [TENCENT-OFFICIAL-CAPABILITIES.md](TENCENT-OFFICIAL-CAPABILITIES.md)：官方能力边界与权限。
- [TECH-FEASIBILITY.md](TECH-FEASIBILITY.md)：10类技术及适用性。
- [RISK-AND-COMPLIANCE.md](RISK-AND-COMPLIANCE.md)：规则与门禁。
- [INCIDENT-EVIDENCE.md](INCIDENT-EVIDENCE.md)：事故与版本。
- [PRODUCT-DECISION.md](PRODUCT-DECISION.md)：评分、取舍、架构。
- [SOURCES.md](SOURCES.md)：82条来源/入口（含失败入口与历史引用，不等于均独立验证）；所有核验日期2026-12-02。
- [NEXT.md](NEXT.md)：本专项唯一后续执行入口。

## 研究边界

使用多轮中英文/混合关键词联网检索、网页原文、GitHub API/源码和现有仓库文档。覆盖近30天（11月20插件、11月27站点、11月29深度集成、12月1更新）、90天（9月28事故、10月24公告）、12个月（1月29公告、3月上线）。未使用登录Edge、未逐一执行Google/Bing/百度/Gitee/B站/知乎等站内搜索；未取得所有厂商下载、合同、定价、截图原件与独立长测。官网截图以链接引用，不下载或复制版权图像。未取得微信官方协议和微信客服开发原文（镜像+腾讯/厂商指南交叉核对），未取npm dist-tags。所有商业化许可、真实运营/并发和用户规模缺证明确UNKNOWN。

研究质量自审：82.8/100，不是独立专家认证；未达95，不因此虚构或重复执行研究。详见PRODUCT-DECISION。
