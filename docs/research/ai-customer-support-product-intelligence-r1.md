# OpenDesk AI Customer Support · Product Intelligence R1
日期：2026-11-30｜任务：OD-AI-CUSTOMER-SUPPORT-PRODUCT-INTELLIGENCE-R1
基线：shopable-ai/opendesk@b25f4321c77c51c061b8f8fc93a045045d0db142（master）。状态：研究增量，非发布或真机验收。

## 1. 决策摘要
产品为独立于聊天渠道的、以可核实业务知识和人工审核为核心的桌面客服副驾。保留六业务 Tab；把查找能力前置到推荐回复，不强迫客服在多个管理页来回切换。首发为软件/SaaS、小商家标准售前与售后咨询（具备获准知识资料，允许主动导入与复制）；企业微信正式接入随后验证，个人微信自动感知不是首发硬依赖。已有业务模型、工作区、Query、来源审查是资产，真实业务调用而非更多菜单是增量。不得用竞品宣称替代平台许可或真实验收。

## 2. 研究证据口径
S=固定提交源码抽查；D=官方帮助/操作/价格或上游 README（供应商自述）；M=官网营销信息；U=证据缺失；L=独立实机。本轮无 L，未采购或登录各商业后台、未观看完整操作视频，未运行第三方代码。日期均为 2026-11-30 的访问/核对日期，页面日期另列。商业价格为网页快照，非正式报价；未核实不写免费或无功能。上游版本引用见 [外部来源清单](external/ai-customer-support-product-intelligence-r1.json)；旧研究 [20261106 参考](ai-customer-support-references-20261106.md) 保留，不重复归档。第三方源码仅阅读，不引入依赖；许可与版本变动另行审核。

## 3. 产品与技术比较
| 产品、对象 | 可证实能力/工作流 | 渠道及接入证据 | 计费证据 | 借鉴/不借鉴 |
|---|---|---|---|---|
| Jev Chat macOS，个人沟通 | 看屏、OCR、气泡结构、意图/风险、候选回复、手工校准、用户决定发送 | D/S: macOS 微信/QQ，发布页 v0.6.2，固定 master cbf6fe45；perception.py 有窗口识别及有界采集，fill.py 记录 #139 风险反馈；不证明实机/因果 | MIT 源码；模型/部署费用另计；付费功能未核 | 校准、分离感知与面板、异常停机；不复制恋爱语气或模拟输入路线，不把文字 hash 当消息 ID |
| UseChat，Agent 技术连接器 | S: 当前 731b0613 的 README 已改为 wechat-visual Skill + Node 单步脚本，宿主看图，前后画面检查；scripts/wechat.mjs 的命令表可证；当前无 OCR/监听声明 | 当前仅 macOS 微信、可见桌面；较早 README 曾宣称 macOS/Windows、OCR、Helper、watch，不代表当前版本；作者自述实机非我方证据 | MIT；宿主模型成本，未核商业定价 | 观察/动作分离、目标和草稿核对、诊断；不增加第二 Runtime、不执行真实写入 |
| 狗头军师 Chat，个人聊天 | D: 可见对话或截图、关系分析、候选草稿、悬浮窗，发送由人决定；隐私页区分本地 OCR 与可选远程视觉 | macOS/Windows/Android 预览；iOS 源码；Android 微信不支持（隐私页）；版本未钉 | 未核收费/许可 | 确认识别、风险提示；不复制关系分析业务 |
| 回柚，小团队 | D: Customer-Agent 同作者 README 介绍旁挂话术、AI 建议及团队协作 | Windows/macOS，具体支持渠道和接入技术未核 | 本地话术免费、团队 AI 与协作付费；金额未核 | 快捷素材库及轻量模式；不宣称独立官网/实际体验 |
| Customer-Agent，电商 | D/S: 商品和客服知识分开、商品同步、工具调用、转人工、队列；固定 172f6786 有 query_order_status.py、bridge/context.py，含渠道/账号/会话键及订单查询逻辑；不是完整真实订单验收 | README 拼多多 WebSocket；源码还有抖音 context/订单分支，实际授权与运行未核 | 安装包/公开源码；许可元数据未确认，收费未知 | 商品/政策分离、只读工具、渠道键；不采用未经核实的渠道协议、隐匿机器身份的失败话术或自动写动作 |
| Chatwoot Captain，客服团队 | D: FAQ、Copilot、回复建议、摘要、客户记忆、内容缺口、自定义工具、转人工；工具按 assistant 配置，管理员掌控凭据 | 多渠道统一 inbox；具体微信接入未知；develop 06e6bf2b 有 enterprise Captain custom tools/memory 相关代码路径，未审完整实现 | Hacker 免费不含 Captain；Startups 有额度；Business/Enterprise 工具；增量 $20/1000 credits；自托管 Captain 有付费条件 | 只读工具、记忆审核、FAQ 缺口；不重建 inbox/ticket，不把商业模块视为可任意复用 |
| CowAgent，通用 Agent | D/S: 多渠道、多模态、Skill、长期记忆；817e6dc4 conversation_store.py 的 agent_id/session_id/seq 复合键；不等于商用客服隔离 | README 列 Web、Telegram、Slack、Discord、微信、飞书、钉钉、企微 bot/app、微信客服及公众号；各路线许可/版本需独立核 | MIT；模型与部署成本 | 渠道/上下文隔离、工具注册；不引入可任意执行 OS 命令的客服 Agent |
| 晓多，电商商家 | D: 帮助中心有客伴、跨平台商品知识、图片、工作台；商品知识应用从详情图提取信息；平台商品数据、说明书等是知识来源 | D: 淘宝、京东、抖音、拼多多列于商品知识应用；技术协议未知 | 商品知识应用需订购知立方及应用，金额未核 | 多模态商品知识、统一 SPU/SKU；先用本地已批准资料，不爬店铺 |
| 智齿，企业客服 | M: 官网 Agents/Nexus、订单/业务工具、推荐回复、知识、摘要、工单、回流 | 宣称全渠道、WhatsApp、语音/工单；内部技术未核 | 15 天试用；正式价未核 | 交接、根因质量回流；延期呼叫中心、工单和团队工作台 |
| 乐言，电商 | M: 官方关于页全平台机器人、智能客户管理、工单 RPA、海外运营 | 具体渠道、协议和产品当前版本未核 | SaaS，金额未核 | 业务生命周期；不做全链路营销 |
| 美洽，企业在线接待 | M/D: 官方 chatbot 与产品页支持 FAQ、多轮、外部业务查询、人工协同，产品页有跨渠道接待与数据回流 | 官网网站/社媒/电话；具体私聊权限未核 | 免费试用/预约，金额未核 | 有效期与知识反馈；不做电话、获客群发 |
| 网易七鱼，企业客服 | U: 本轮搜索返回有数 BI 手册，不能用于客服能力证明；待核官方客服产品文档 | 未核 | 未核 | 暂不据此做产品决策 |
| 微伴助手，企微私域 | D: 侧栏快捷回复支持文字、图片、外链、图文等多类型分类素材 | 企业微信外部联系人聊天工具栏，不能外推个人微信 | 开通要求，具体套餐未核 | 组合素材/收藏/搜索；不做群发 |
| 微盟，企微零售 | D: 2022-02-21 帮助页列客户画像、微盟订单、快捷话术、商品链接 | 企业微信侧栏；依赖商家系统，版本变化未核 | 金额未核 | 当前客户下的商品/订单上下文；不做红包、营销 SOP |
| 有赞，企微商家 | D: 2026-08-13 侧栏升级，订单详情需商城权限；2026-05-19 身份打通有主体认证条件；侧栏配置与快捷商品分享 | 企业微信官方配置入口/有赞商城关联，不是任意好友历史读取 | 企微助手/商城权益，具体套餐未核 | 可信身份映射、直接查看相关订单、商品素材；不照搬营销及客户资产全量 |
| Intercom Fin/Copilot，SaaS | D: 既有 helpdesk 可用 Fin，外部系统动作、转人工；Copilot 在 inbox 辅助 | 邮件、live chat、电话等；官方集成，微信未核 | Fin $0.99/outcome 起；Copilot 10 次会话/人/月免费额度，年付 $29/人/月或月付 $35；席位另计 | 证据、人工副驾订阅、分开结果计价；不把人工草稿当已解决 |
| Zendesk，客服团队 | D: 建议回复、智能分流、摘要、写作、相似工单；已有角色授权的集成 | Suite 的消息/邮件/语音体系，个人微信未核 | 价格页 Copilot add-on $50/人/月年付；帮助说明有资格基础额度，套餐冲突须按实际结算 | 知识候选、摘要、同类问题；不复制工单/SLA |
| Gorgias，Shopify 商家 | D: Shopify 授权订单、物流、动作库/条件、人工 handoff；不可逆动作有确认机制 | 邮件/chat/SMS/社交，渠道细则以实际套餐；Shopify 连接 | 2026-11-23 计费说明：工单用量+AI 完整解决追加费；价格随档位，2026-05 说明多数 $0.90/次 | 有权限的订单查询、动作确认与回执；首期只读，不执行退款/取消 |
| Tidio Lyro，小团队 | D: 2026-11 帮助文档：知识来源、图片理解、商品推荐、Action/MCP、转人工、未答问题补知识 | 网站 chat、邮件、社交，店铺 Shopify/WooCommerce/API | 2026-11-24 价格：Free 人工50/月，Lyro 首50一次性；Starter AI $39/月50会话，年付 $390；Growth 起 $75/月100 | 知识测试台、错题回流、有限用量试用；不复制统一 inbox |

以上“不借鉴”是 OpenDesk 范围决策，不是说竞品无该功能。商业产品内部接入协议、收费精确项和功能实际可靠性多数不可见；采购前按渠道/地区/席位核实。重点证据：有赞、微盟证明客户/订单/商品存在于接待侧栏的价值；晓多证明商品知识是独立业务问题；Chatwoot/Gorgias/Tidio 证明工具调用、知识质量反馈是成熟设计模式。供应商 ROI 不纳入本报告。

## 4. 统一功能矩阵
频率/价值为假设（高 H/中 M/低 L），非实测；成本相对已有仓库，S/M/L 表示小/中/大；A=静态代码存在，F=历史 fixture/浏览器验证，R=真实商业路径未通过/未测。P0 先交付低权限可用副驾；P1 需渠道或业务授权；P2 另立项。

| 能力 | 市场证据 | OpenDesk 基线与验收边界 | 频率/价值 | 成本/依赖 | 决策 |
|---|---|---|---|---|---|
| 1 聊天感知 | Jev/UseChat | native-demo+AX fixture A/F；微信 OCR 仅离线候选 R | H/H | M/权限、窗口 | P0 Manual；P1 Vision 校准 |
| 2 消息与上下文 | Jev/CowAgent | 固定 t1–t3、末尾待答轮、8条上限 A/F；非真实身份 | H/H | M/合同 | P0 泛化，不宣称完整历史 |
| 3 意图与风险 | Jev/Zendesk | 知识冲突/风险审核 A/F，独立意图多标签未证 | H/H | M/标签集 | P0 结构化分类与澄清 |
| 4 推荐回复 | Intercom/Chatwoot | Query/证据/候选 A/F，真实 1/4 | H/H | M/Query 批准资料 | P0 修质量 |
| 5 快捷话术/组合素材 | 微伴/回柚 | 回复卡/图片/商品复制 A；组合模板未证 | H/H | S-M/素材权利 | P0 常用文字；P1 组合包 |
| 6 FAQ 政策 | 晓多/Tidio | 导入/范围/冲突、Query A/F | H/H | M/版本与批准 | P0 检索、澄清、过期控制 |
| 7 商品/推荐 | 晓多/Customer-Agent | 商品模型与离线文字线索 A/F；原生推荐禁用 | H/H | M/稳定 SKU、来源 | P0 文本/SKU/链接匹配，P1 实时查询 |
| 8 图片/以图找货 | 晓多/Tidio | 图片图库与关联 A/F；客户图片识别/相似检索未证 | M/H | L/获准图片、匹配集 | P1 先用户选图+候选校验 |
| 9 客户档案/历史 | 有赞/微盟 | Markdown/CRM 映射 A/F；原生无授权关联 | M/H | M/可信映射 | P0 无身份不显示；P1 授权关联 |
| 10 订单物流退款 | Gorgias/有赞 | 订单模型/离线按客户筛选 A/F；native orders 空 | M/H | L/订单接口与身份 | P1 只读；P2 写动作另审 |
| 11 多轮记忆 | CowAgent/Chatwoot | 待答轮、历史与事实 A/F；持久完整记忆未证 | H/H | M/来源、保留期限 | P0 当前轮；P1 经审核记忆 |
| 12 翻译/润色/摘要 | Zendesk/Chatwoot | 人工编辑/交接摘要 A；专用翻译未证 | M/M | S/模型 | P1 按需，不增加 Tab |
| 13 人工接管/交接 | Chatwoot/Gorgias | takeover/锁/人工核实稿/节选 A/F；真实跨坐席转接未证 | H/H | S-M/渠道 | P0 本机；P2 正式团队交接 |
| 14 质量/错题回流 | Tidio/智齿 | 依据审核、质量 fixture、business-feedback A/F；真实闭环未证 | M/H | M/人工审核 | P0 错题候选、批准再发布 |
| 15 数据同步/工具 | Gorgias/Chatwoot | JSON/HTTP adapters、版本游标、工作区 A/F；非实时授权工具 | M/H | M/可信 Host | P0 读本地；P1 外部只读 |
| 16 多渠道/团队 | Chatwoot/CowAgent | fixture/原生桥 A；无正式多渠道/多用户 RBAC | L/M | L/正式 API | P1 一条官方渠道；P2 团队 |

## 5. 市场进入与定价假设
| 场景 | 与现状匹配 | 进入策略/限制 |
|---|---|---|
| SaaS/软件客服 | 高：FAQ、政策、版本更新、人工确认；无需实时订单即可试用 | 首批设计伙伴；真实 Query 原四题是首个验收 |
| 小商家 | 高：重复售前/售后、商品手册、图片素材 | 第二组试用，先获准导入资料；无实时库存不得承诺 |
| 个人微信商业咨询 | 中高需求、低接入可靠性 | Manual 复制 MVP，不宣称自动捕获/发送；等待 Vision 单独验证 |
| 电商售前售后 | 高价值、高依赖 | P1 可信 SKU/订单/物流，图片理解后续；不写退款 |
| 企业微信私域 | 中高价值、管理员和账号认证依赖 | P1 单一正式渠道及身份映射验证 |
| 多渠道团队 | 现阶段低匹配 | 现成 helpdesk 集成优于自建；P2 团队权限再评估 |

MVP 计费建议为免费本地话术与少量 AI 试用（额度/成本明确）、Pro 付费的业务知识检索、可核实商品/素材、批量导入、质量反馈与可选 BYOK；保留安全门禁、导出、撤权、人工审核在全部档位。先试验人民币 39/79/129 每月三种定价（研究假设，不是市场成交价），5–10 个获准商家对照试用，按活跃席位+可控用量，不先按自动解决收费。计量每个获准接待任务的中位耗时、采纳/改稿、事实正确、重复询问、每个成功人工辅助任务的模型成本及留存；付费意愿以真实试用/报价选择而非问卷单一指标。示例：每天50次咨询、每次节省30秒=25分钟/天；22天=约9.2小时/月。只是情景测算，不是实测 ROI。试验不采集未授权对话；无足够样本不外推。
反对方案：单纯做 Jev 克隆（容易同质化）；先做完整 CRM/工单/群控（高成本且偏离原聊天）；先做微信无人值守（技术与权限风险、阻塞商用）；多渠道同步铺开（维护面扩大）。均暂不采用。

## 2026-12-02 · WeChat Automation R2 / R0 增量证据（不覆盖历史结论）

任务 OD-AI-CUSTOMER-SUPPORT-WECHAT-AUTOMATION-R2；审计基线 `2edab5c950710fc2ef3ab6e1b3e1e03b7fecac90`，2026-12-02。目标从手动建议提升为官方微信客服稳定收发、业务知识回复、风险转人工；Jev 仅研究对象。当前无可核实的企业授权/凭证。GitHub 源码与 Release/Issue 原文已读，微信开发者官方页面 94670/94677 及旧地址访问失败，采用 API 文档镜像交叉核对，未将镜像冒充官方原文。所有以下 Star/Fork 为本轮 GitHub API 快照；推送时间（UTC，日期粒度）不是最近提交时间；仅四个用户指定仓库另取得最后提交时间。运行均未亲测。

| 项目（原始仓库） | Stars / Forks | 最近推送 UTC / 最近提交（已核者） | 语言 / 许可 | 证据、用途与局限 |
|---|---:|---|---|---|
| [CowAgent](https://github.com/zhayujie/CowAgent)（原 chatgpt-on-wechat 上游） | 48174 / 10461 | 2026-12-02 / 待核 | Python / MIT | 实际 channel/wechat_kf/wechat_kf_channel.py 与 cursor_store.py；官方 KF 回调、sync/send、游标文件；首选代码参考，不引入完整 Agent；其源码注释提及历史回放时间与镜像3天冲突，必须以官方为准 |
| [dify-on-wechat](https://github.com/hanfangyuan4396/dify-on-wechat) | 2821 / 410 | 2026-04-03 / 2026-04-03 | Python / MIT | wechatcs/、wechatmp/ 真实代码树，Dify 组合有价值；具体 KF 收发/人工接管/现时授权仍待运行核验 |
| [Jev Chat](https://github.com/jev-chat/jev-chat-jarvis-mac) | 547 / 158 | 2026-10-12 / 2026-10-12 | Python / MIT | 读屏、Apple Vision OCR、意图/风险、候选、AX 草稿与人工复制；非官方消息渠道，不作为生产自动接待依赖 |
| [wecom-ragflow-bridge](https://github.com/tianhxk/wecom-ragflow-bridge) | 11 / 3 | 2026-07-07 / 待核 | Python / 根许可未核 | src/wechat_kf.py 有验签/解密、HTTP sync/send、cursor/seen 状态文件及首轮策略；Dify/RAGFlow 组合参考；不能证明崩溃一致性或真实人工接管；未确认许可证前不复制代码 |
| [partme-ai/openclaw-plugins](https://github.com/partme-ai/openclaw-plugins) | 1 / 1 | 2026-11-17 / 2026-11-17 | TS / KF 子模块 MIT，根未核 | extensions/wecom-kf README、LICENSE、技术目录；声明独立 KF 转人工、账号路由、去重、未知结果不盲重试、test 命令；未运行/未深入验证全部实现。技术案例，不参加主榜 |
| [trilever/chatgpt-on-wechat](https://github.com/trilever/chatgpt-on-wechat) | 0 / 0 | 2024-03-24 / 2024-03-24 | Python / MIT | 旧 fork，wechatcom/wechatmp 与 itchat；未见独立 KF 目录，不推荐 |
| [wecom-dify-customer-service-public](https://github.com/zhuy24721-cmyk/wecom-dify-customer-service-public) | 0 / 0 | 2026-06-28 / 待核 | Python / 许可未核 | app/wecom_kf_client.py 真实 sync/send 源码；内存 cursor、SAFE_MODE；人工提醒不等于平台接管，重启去重不足 |
| [huo15-wecom-plugin](https://github.com/zhaobod1/huo15-wecom-plugin) | 0 / 0 | 2026-06-26 / 待核 | TS / MIT | src/transport/kefu/ 分离 api-client/cursor-store/inbound/outbound；仅技术案例，版本文档与官方消息长度规则需独立对照 |

技术优先级：CowAgent 的 KF 适配层 > wecom-ragflow-bridge 的结构 > partme 的状态/失败处理设计参考（低星技术案例）；不按 Stars 直接判定可用性。Jev 的感知、风险分层、人工草稿可借鉴设计，不采用对个人微信自动读写的生产路径。Dify 不是必须替代现有 Query；保留业务引擎 owner。没有复用外部源码、安装依赖、运行竞品或证明真实线上持续可用。第三方许可、测试覆盖/实际维护质量仍需独立审计。

### Jev Chat 原始事故与版本
- [Issue #139](https://github.com/jev-chat/jev-chat-jarvis-mac/issues/139) 2026-09-28，Closed；维护者报告填入后强制登出及其他相似反馈；v0.6.1 停用微信合成填入，AX 不可用时由用户手动粘贴。维护者推测不等于腾讯确认根因。
- [Issue #141](https://github.com/jev-chat/jev-chat-jarvis-mac/issues/141) 2026-09-28，GitHub API 本轮 Open；4.1.x AX 可用与 runtime 定位失败并存，诊断区分过期定位、AX 树不可用、读取异常。
- [Releases](https://github.com/jev-chat/jev-chat-jarvis-mac/releases)：v0.6.1 2026-09-28 07:43 UTC；v0.6.2 2026-09-29 01:13:41 UTC 为最新公开版，手动校准优先 AX。master 2026-10-12 的 cbf6fe45 不等于新 Release。
- [README](https://github.com/jev-chat/jev-chat-jarvis-mac/blob/master/README.md)：Apple Silicon、macOS 13+；本地判断模型约3.8GB，生成层可能默认共享服务。需验证权限、模型去向，真实客户资料不得进入未批准服务。
- [微信安全中心公告转载](https://static.cdsb.com/micropub/Articles/202601/f50621ec6d1c36a29e6cb24fa264e5c9.html) 2026-01-29 公告、01-30 刊载；治理模拟按键/脚本操控及违规获取聊天内容。不是本机事故的直接因果证据；未取得搜索框粘贴或头像点击的同动作独立复现。
- 本机桌面 MCP HTTP 429、本地工作区连接失败；浏览器仅可列标签，未操控 Edge/GPT，实际使用公开网页检索。未安装/启动 Jev、未变更系统、未读取真实客户聊天、未发送。详细现场证据与下一步见质量文档。

