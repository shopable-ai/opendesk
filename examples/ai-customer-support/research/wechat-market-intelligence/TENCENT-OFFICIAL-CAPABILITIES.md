# 腾讯官方产品权限和可复用边界

> 任务 OD-WECHAT-CUSTOMER-SERVICE-MARKET-INTELLIGENCE-R1；核验 2026-12-02；仓库基线 1b55c227c60d14365ce3f66452e32ff3eaf2e393；状态：RESEARCH_PARTIAL / 建议决策，非实机验收、非法律意见、非平台授权。

## WorkBuddy四类权限

| 能力 | 证据 | 第三方可得性 |
|---|---|---|
| 微信助理 | 4.6.4+ / 手机微信8.0.70+，扫码绑定Bot、远程任务 | 官方ClawBot插件可研究；不是好友聊天授权 |
| 微信客服号 | 扫码后向电脑WorkBuddy发送任务/取回结果 | 产品内绑定机制；不能等同企业自行获得微信客服管理Secret |
| 企业微信深度集成 | 10-14旧索引曾列企业授权的消息/文档/会议；10-30管理员权限和席位；11-29现入口仅升级公告 | 普通第三方是否同等权限UNKNOWN；不能推断个人好友接管 |
| 连接器 | 11-03 MCP+CLI / Skill+CLI，单独授权 | 可按外部服务公开权限开发；不是微信万能Token |

9月远程任务文档说明专属工作目录、单一会话及电脑常开，区别于多客户服务。12月1日企业控制台更新涉及融合迁移与动态凭证。[S10](https://cloud.tencent.com/document/product/1831/134438)、[S11](https://cloud.tencent.com/document/product/1831/134440)、[S12](https://cloud.tencent.com/document/product/1831/134392)、[S13](https://cloud.tencent.com/document/product/1831/139454)、[S14](https://cloud.tencent.com/document/product/1831/139455)、[S15](https://cloud.tencent.cn/document/product/1831/139460)、[S16](https://cloud.tencent.cn/document/product/1831/134525)、[S17](https://cloud.tencent.com/document/product/1831/134327)。

结论：官方产品存在产品内置和联合集成优势，但没有可证明其任意接管个人微信好友的特殊权限。腾讯内部机制、第三方同等开放清单未知。QClaw、Lighthouse、ClawPro上线适配证据来自3月22/24报道与资讯；CodeBuddy实际官方指南是企微Bot长连接。ADP支持企微机器人和微信ClawBot远程入口；其产品有绑定互斥约束，不是客服号。[S18](https://www.ithome.com/0/931/431.htm)、[S19](https://developer.cloud.tencent.com/article/2644471)、[S31](https://cloud.tencent.com/document/product/1759/121473)、[S32](https://cloud.tencent.com/document/product/1831/137051)、[S33](https://cloud.tencent.cn/document/product/1759/132562)。

## ClawBot源码审计

固定提交 ffc7ae1686e84da944579af37f4fbef522183688（2026-11-20），package main=3.0.0-beta-1，Node>=22.13、peer OpenClaw>=2026.5.12，运行兼容说明另有最低2026.3.22；不是稳定版声明，npm latest未取得。LICENSE和package明确MIT，即使API license为NOASSERTION。src/channel.ts明示 capabilities.chatTypes仅direct、media=true、blockStreaming=true。README说明扫码、多个账号、长轮询、媒体、配对与按账号/渠道/对端隔离。当前代码可作为多个独立绑定Bot的宿主，但不能据此读取其他好友聊天。[S20](https://github.com/Tencent/openclaw-weixin/tree/ffc7ae1686e84da944579af37f4fbef522183688)、[S21](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/README.zh_CN.md)、[S22](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/LICENSE)、[S23](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/package.json)、[S24](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/src/channel.ts)、[S26](https://docs.openclaw.ai/zh-CN/channels)。

11月9日预发布说明：后续计划适配PIN及他人Bot实名授权，文档该版默认入口关闭；主分支README列beta-1配置，实际服务端要求与稳定版默认仍需核。维护者报告48测试文件/750测试、真实微信基础文字媒体及本人/他人绑定联调；故障路径并未全部真机验证。源代码许可允许按MIT条件复制/修改/分发；服务使用范围、商用资格、非Gateway接入不因此获授权。不要复制认证或绕过流程。[S25](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/docs/release-notes-bot-realname-auth_zh_CN.md)、[S21](https://github.com/Tencent/openclaw-weixin/blob/ffc7ae1686e84da944579af37f4fbef522183688/README.zh_CN.md)。

| 问题 | 结论 |
|---|---|
| 能否接OpenDesk Agent | Gateway桥接技术上可行候选；需本地模拟及正式绑定验收 |
| Gateway是否必须 | 当前官方npm插件依赖OpenClaw SDK/Gateway；独立实现技术可能性与获准使用是不同问题 |
| SDK/协议独立复用 | MIT代码可审计复用，直接服务使用授权和正式接入流程UNKNOWN；不自行调用未明确开放接口 |
| 多用户 | README支持多个微信账号；他人Bot绑定有实名/PIN流程，不等于一个商家账号接待所有好友 |
| 绑定用户聊天 | 支持独立Bot私聊；个人好友历史、其他好友主动进入同一Bot、群聊均未证明开放；源码只声明direct |
| 企业商用客服 | 无明确广泛客服授权证据；第三方条款转录指自身部署/使用的AI服务，须核正式客户端条款 |
| 图片/文件/语音 | README列媒体类型；入出方向、大小、限制分别验收，出站语音有用户需求issue，不能笼统承诺 |
| 稳定性 | 有兼容、绑定与消息未达用户报告线索；不保证官方通道零风险 |

第三方阿里云JVS和ClawCreek显示非腾讯产品能提供独立Bot入口；JVS注明只私聊、绑定互斥及推送问题。这不等于能进行个人好友托管，也不证明任意第三方享有腾讯内部权限。[S27](https://github.com/Tencent/openclaw-weixin/issues/42)、[S28](https://github.com/Tencent/openclaw-weixin/issues)、[S29](https://github.com/hao-ji-xing/cc-weixin/blob/main/protocol.md)、[S30](https://help.aliyun.com/zh/jvs/wechat-access)、[S70](https://clawcreek.ai/docs/wechat?lang=zh)、[S77](https://github.com/Tencent/openclaw-weixin/issues/370)。社区作者3月有基本个人Bot对话报告，非长期客服实测（S82）。

## 微信客服/企业微信/公众平台

官方微信客服入口S73和开发页S74直开失败，以下字段依API镜像S34-S37与腾讯Desk、智齿、美洽交叉验证。需企业开通、管理员授权应用及具体客服账号；接收事件后拉取消息，自动发送仅在允许状态及窗口；镜像称客户发消息后48小时/5条、再次发消息可再次回复。sync_msg镜像为最近3天、不同类型与失败事件，不包括自己通过接口发送的消息；自身出站需本地账本。一客服号同时只由一个第三方管理；授权撤销和切换需明确迁移。文本/图片/语音/视频/文件等能力以该渠道接口为准。多会话ID可独立处理，不保证吞吐和SLA。[S34](https://s.apifox.cn/apidoc/docs-site/406014/doc-417793)、[S35](https://s.apifox.cn/apidoc/docs-site/406014/api-10061678/)、[S36](https://s.apifox.cn/apidoc/docs-site/406014/api-10061327)、[S37](https://s.apifox.cn/apidoc/docs-site/406014/doc-417890)、[S38](https://help.zhichi.com/pages/423660/)、[S39](https://www.meiqia.com/help/article/access-channel/)、[S40](https://cloud.tencent.com/document/product/269/117050)。

企微智能机器人是Bot单聊及获准群、长连接或Webhook；不是客户联系通用读写。客户联系和会话内容存档需管理员、告知员工及外部联系人同意，不能由存档推导任意发送权限。公众号、小程序为独立入口，规则分别核实。[S31](https://cloud.tencent.com/document/product/1759/121473)、[S32](https://cloud.tencent.com/document/product/1831/137051)、[S47](https://cloud.tencent.com/document/product/269/117049)、[S48](https://cloud.tencent.com.cn/document/product/269/117048)、[S49](https://qiyeweixin.apifox.cn/doc-417831)、[S50](https://s.apifox.cn/apidoc/docs-site/406014/doc-417834)。

## 2026-12-02 增量证据审计（基线 57e4f588b3276c3eb2dba2d03deb235b38e62998）
- S84官方11月20预发布说明明确 npm beta=3.0.0-beta-1，latest当时保持2.4.10；维护者报告768项测试、构建/CI/网关健康通过。不是本项目实测，不证明稳定版本支持他人绑定流程。现有750项为较早实名预发布文档的测试数，不可与768混为一组。main仍为ffc7ae1686e84da944579af37f4fbef522183688；registry直接访问失败。下一次试验先独立核验dist-tags与校验值，不默认安装beta。
- S97 OpenClaw宿主正式文档确认渠道插件加载及私聊/媒体能力，群聊未声明支持。S95腾讯云页面将QClaw/WorkBuddy/Lighthouse/ClawPro归入企业微信智能办公接入生态；非个人好友托管权限。S99 2026-03-20历史文档面向个人/小团队开放用户身份办公数据及机器人消息，不能外推任意用户身份发私聊。
- S90–S93确认还有独立官方企微组件：WecomTeam/wecom-openclaw-plugin（Bot WebSocket/Webhook和Agent回调）、wecom-cli（官方办公CLI；macOS/Linux/Windows）、aibot-node-sdk（Node长连接）。这些是企业管理员/用户按范围配置的Bot和办公能力，不是KF或个人微信好友消息API；权限以官方管理端为准。S102列出微信助理(Bot)、微信客服号、企微助理和企业微信集成四种内置渠道，关闭总开关断开绑定。无证据证明普通第三方享有WorkBuddy所有内部权限。
- S40 Desk原文（2026-09-17）明确已开通微信客服、管理员扫码授权、唯一托管、按渠道选智能体与会话配置；管理客服号还可能需要解绑。Desk当前指南要求中国站中国数据中心，不应外推自研KF只能在中国部署。S100/S101镜像与S94社区SDK源码支持发送窗口、授权指定客服号、同步及服务状态合同。直接访问developer.work.weixin.qq.com三个入口及Desk链接kf.weixin.qq.com/api/doc/path/94830仍失败；限额/状态/历史/服务商资格须正式账号控制台文档复核，不声称当前政策已完全核验。
