# 技术路线与实际能力

> 任务 OD-WECHAT-CUSTOMER-SERVICE-MARKET-INTELLIGENCE-R1；核验 2026-12-02；仓库基线 1b55c227c60d14365ce3f66452e32ff3eaf2e393；状态：RESEARCH_PARTIAL / 建议决策，非实机验收、非法律意见、非平台授权。

符号：是=在已授权范围内有文档证据；有限=范围受限；待验=未取得独立运行/规则证据；否=当前范围不提供或不作为此路线。以下均为设计分析而非本轮运行。

| 路线 | 账号 | 接收/历史 | 自动发送/确认 | 多客户 | 媒体 | 前台及平台 | 平台许可/用途 |
|---|---|---|---|---|---|---|---|
| 微信客服API | 企业客服号 | 是/近3天镜像 | 是，状态与窗口；无需逐条人工确认但须政策门 | 是，实测待验 | API支持多类型 | 服务端，不需GUI；跨平台 | 官方授权；首选 |
| ClawBot | 授权Bot私聊 | 是/Bot上下文有限 | 是，仅Bot | 多独立绑定，非好友并发 | 媒体支持，方向待验 | Gateway Node；Mac/Win部署待验 | 官方Bot许可，客服商用未知 |
| 企微智能机器人 | 企业Bot | 是/历史不承诺 | 是，Bot范围 | 企业会话有限 | 各类型待验 | 服务端；无需GUI | 企业授权；内部助理 |
| 公众号/小程序 | 各自客服会话 | 是/历史待验 | 有限；各自窗口 | 有限/吞吐待验 | 按各接口 | 服务端 | 官方授权；候选 |
| macOS AX | 个人微信GUI | 可见控件不稳定；非完整历史 | OS理论可控，真实微信未经许可不得自动 | 共享UI/并行未证实 | 可见内容有限 | Mac；需在线，焦点/窗口依赖待验 | OS授权不是腾讯授权 |
| Windows UIA | 个人微信GUI | 应用暴露决定/历史有限 | OS能力不等于微信许可 | 共享UI，待验 | 待验 | Windows；控件/前台依赖 | 不做真实微信托管 |
| Android通知及辅助功能 | 手机微信 | 通知片段/非全历史 | 仅通知动作或授权UI；具体暴露未知 | 待验 | 通知文本为主 | Android；后台限制及应用版本 | OS权限不等于微信许可 |
| OCR/视觉/RPA | 可见聊天窗口 | 可见像素/非稳定历史 | 视觉动作可能出错；个人侧禁自动 | 共享屏幕，待验 | 可见图像；原文件/语音未知 | Mac/Win视宿主；窗口可见性 | 合成fixture或主动导入，生产许可缺失 |
| 正式服务商 | 获准企业渠道 | 按合同 | 按合同 | 按服务限额 | 按服务合同 | 云/服务端 | 核验授权及数据协议后采用 |
| 非官方协议/注入 | 历史个人号 | 历史宣称，现状不确定 | 高风险；不实施 | 不承诺 | 不承诺 | 平台版本绑定 | 否决生产；只做风险历史分类 |

证据：S20-S28、S31-S40、S47-S50、S53、S56-S63、S72。Windows UIA/Android通知具体API及微信实测未完成；仅一般OS技术边界，不宣称具体可用。现有OpenDesk native fixture、Screen/Vision和business sync不能直接成为真实微信消息适配器。

## Gateway复用候选

优先原样运行官方插件及宿主，OpenDesk作为独立业务引擎通过已公开且获准的宿主接口接收经过严格隔离的Bot请求；先用合成请求验证，不操作微信。SDK复用需要适配宿主、许可证保留和独立许可核对；直接调用iLink服务没有正式第三方流程证明，暂不实施。官方微信客服与Agent Bot单独身份命名空间、独立凭证、队列与策略；Agent通道绝不可被第三方输入任意调用桌面工具。

## 建议接口（非现行合同）

ChannelCapabilities: kind/accountScope, inbound, stableConversationId, stableMessageId, historyScope, media, sendMode, humanHandoff, authorization, health；InboundEnvelope: tenantId/channelId/accountId/conversationId/messageId/receivedAt/sourceVersion/consentScope/contentRef；OutboundIntent: idempotencyKey/target/sourceMessageIds/reply/evidence/policyVersion；Receipt: PREPARED/SENT/FAILED/UNKNOWN/BLOCKED，未知发送先核对不盲重试。与已有合同字段冲突时适配现有owner，不新建另一套状态管理。禁止从屏幕昵称或模糊识别推导可信客户ID。

## 2026-12-02 增量证据审计（基线 57e4f588b3276c3eb2dba2d03deb235b38e62998）
新增优先参考 S94：WxJava WxCpKfService 声明 getAccountLink、getServiceState、transServiceState、syncMsg、sendMsg 等；新旧syncMsg重载并存，说明历史示例可能遗漏指定客服号。下一阶段以官方现行文档核对字段，不直接照搬注释中的旧配额。采用OpenDesk原有Node/TS合同+最小获准KF HTTP adapter；Java SDK为交叉验证的契约参考而非硬依赖。官方企微Bot/Agent SDK用于另一个企业内部助理通道；不把Bot长连接替代KF回调/同步或将办公权限当作外部客户授权。若合规KF无法直连，评估Desk/获准服务商方案，不转向个人微信自动托管。

建议工程验收重点新增：同一客户在不同客服号、不同企业下的身份隔离；接待状态变更与出站竞态；已有第三方托管冲突；客服号解绑/撤权；出站失败事件与独立账本对账；图片/文件/语音按允许类型、大小与隐私策略处理。现阶段只设计，不改变业务代码。
