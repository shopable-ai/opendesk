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

- [COMPETITORS.md](COMPETITORS.md) 与 [competitors.csv](competitors.csv)：43条候选（第一版38条+增量5条），包含产品、平台、组件与对照，不是38款已验证个人微信软件。低证据、低star单列；UNKNOWN不可当否定或许可。
- [TENCENT-OFFICIAL-CAPABILITIES.md](TENCENT-OFFICIAL-CAPABILITIES.md)：官方能力边界与权限。
- [TECH-FEASIBILITY.md](TECH-FEASIBILITY.md)：10类技术及适用性。
- [RISK-AND-COMPLIANCE.md](RISK-AND-COMPLIANCE.md)：规则与门禁。
- [INCIDENT-EVIDENCE.md](INCIDENT-EVIDENCE.md)：事故与版本。
- [PRODUCT-DECISION.md](PRODUCT-DECISION.md)：评分、取舍、架构。
- [SOURCES.md](SOURCES.md)：102条来源/入口（第一版82+增量20）（含失败入口与历史引用，不等于均独立验证）；所有核验日期2026-12-02。
- [NEXT.md](NEXT.md)：本专项唯一后续执行入口。

## 研究边界

使用多轮中英文/混合关键词联网检索、网页原文、GitHub API/源码和现有仓库文档。覆盖近30天（11月20插件、11月27站点、11月29深度集成、12月1更新）、90天（9月28事故、10月24公告）、12个月（1月29公告、3月上线）。未使用登录Edge、未逐一执行Google/Bing/百度/Gitee/B站/知乎等站内搜索；未取得所有厂商下载、合同、定价、截图原件与独立长测。官网截图以链接引用，不下载或复制版权图像。初版未取得微信协议；增量取得腾讯托管协议正文，版本生效日期未知。微信客服开发原文及npm实时dist-tags仍未取得（镜像+腾讯指南+SDK交叉核对）。所有商业化许可、真实运营/并发和用户规模缺证明确UNKNOWN。

研究质量自审：87.17/100（初版82.8），不是独立专家认证；未达95，不因此虚构或重复执行研究。详见PRODUCT-DECISION。

## 2026-12-02 增量证据审计（基线 57e4f588b3276c3eb2dba2d03deb235b38e62998）
本轮在原10个owner原位增量，无第二套报告。补足腾讯托管微信协议8.2.1.6（S83）、ClawBot发布记录（S84，11月20称稳定2.4.10，预发布3.0.0-beta-1，768项维护者测试）、#370原文（S85，海外媒体上传故障，不是绑定封禁）、新竞品wxAgent产品/价格/合同（S86-S89），以及企业微信官方Bot SDK与社区KF Java SDK（S90-S94）。全部新证据见SOURCES。43条候选不等于43个实测产品。
维持一核两方式，优先OFFICIAL-R6/KF验证、个人好友人工副驾、ClawBot独立Agent。推荐生产主线开源参考WxJava/Chatwoot，第三个独立Agent参考Tencent/openclaw-weixin；Jev用于副驾感知与失效设计。不得复制高风险通道。仍缺厂商授权、实机稳定性、微信客服官方开发原文、当前npm标签及独立商业试点；不宣称95或生产验收。增量审计只使用公网搜索与GitHub连接器，不操作真实微信、未使用Edge、未安装竞品、未改应用源码。
