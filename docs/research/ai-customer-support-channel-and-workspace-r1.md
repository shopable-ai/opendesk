# Product Intelligence R1 · 通用接入及客服工作区差量设计
2026-11-30｜基线 b25f4321c77c51c061b8f8fc93a045045d0db142｜PROPOSED，未升级为运行协议。现有 DESIGN.md 为正式设计基线。本文件不复制 PRODUCT-ROADMAP 的能力树、接入图和流程图。

## 1. 源码审计与迁移边界
| 文件 | 静态证据与真实缺口 | 下一步 |
|---|---|---|
| native-demo.js:10–28,39–93 | 启动配置绑定 pid/exePath，自有 adapter，受控发送仅无 Query fixture；窗口独立核对及失效 | 保留 Host 生命周期与可信门禁；提取 adapter 调度，不将 UI 设为权限 owner |
| desktop/native-adapter.js:4–30,57–134 | t1–t3 固定姓名、support.session / support.message.* / draft 协议，complete snapshot 与 generation/dedup；真实平台不可套用 | 原样封装为 Fixture Adapter，fixture ID 不迁移为真实客户身份 |
| desktop/query-api-adapter.js:2,72–80,94,165 | 可信 Host 构建请求/项目，返回绑定结果、需要人工审核；目前知识型 evidence | 保留旧 Query 及鉴权，不改模型/provider；归一上下文后继续走既有调用/校验 |
| desktop/controlled-reply.js:15–21,76,123 | fixture-only 自动门禁、watermark/证据状态 | 不把 Manual/Vision 加入受控发送，不重造自动机 |
| src/desktop.ts:6–35 | Binding 含 pid/windowId/customerId/messageId；Observation 全是文本，Receipt verified/refused/unknown | 先为 fixture 兼容边界加版本合同；禁止通过 fake pid 或 fake messageId 兼容 |
| src/state.tsx:15–22,130–149,191–225 | 唯一 reducer；三槽映射；native 时 businessOrders 直接为空；待答轮和迟到保护 | 逐步迁移上下文 selector，保留 reducer、草稿锁、store scope；不开放 native order 直通 |
| src/domain/ai.ts:3–24,31–75 | EvidenceItem 仅 knowledge_base；逐句字面比对不等于语义蕴含 | P0 不改宽审核，P1 版本化新增业务证据类型与字段级验证 |
| src/main.tsx:102–143、views/Reply.tsx:235–255,341–365 | 六 Tab、独立设置、原话及候选；商品匹配 active&&!native | 复用 Reply 区，先有上下文再渲染业务线索；不直接将演示匹配标真实 |
| views/Knowledge,Customer,Products,Images,Orders.tsx | 各业务页已有搜索、详情、关联图及订单筛选；客户文件读取与代次保护 | 保留手动兜底与管理入口，按需链接深定位，不另造数据源 |
| preview/index.html | 单一离线生成 HTML，React R2.0；静态检查，非渲染验收 | 只修改 src 后生成；不建立并行原型 |

Runtime 复用：docs/api/window.md 的 getCapabilities/current/watch 等窗口观察及作用域；Screen.screenshot/屏幕边界（截图目标、遮挡、坐标需按实际 API 核对）；Vision.runOCR / getCapabilities / analyzeLayout（图像像素坐标非屏幕逻辑坐标，provider failure 与 no-match 分开）；clipboard.copy/stageText/read/write（共享剪贴板需要明确交互，非发送回执）；Accessibility Experimental，权限与 execution capability 独立，不全局开放、不把不完整树解释为无消息。任何 native API 新增先核对 canonical docs、现有 owner 与测试；不为客服单独 fork Runtime。

## 2. 合同建议（不是已存在的 API）
最小版本化 ChatContextV1 由可信 Host/适配器生成：
- scope: channelKind, adapterInstanceId, authorizedAccountRef|null, conversationRef|null, identityKind=stable|user-confirmed-local|unknown, workspaceScope|null（后者必须来自可信业务授权映射，不由模型或显示名声明）；本地观察会话临时 UUID 与 CRM key 分开。
- observation: generation、revision、observedAt、source=fixture|manual|vision|official、captureId|null、completeness=visible-partial|bounded-history|authoritative-range、state=ready|needs-confirmation|paused|revoked|unavailable。captureId 和 fingerprint 仅观察去抖、非稳定消息身份。窗口目标可选独立结构，只有窗口渠道使用。
- messages: 有序数组 {localObservationItemId, providerMessageId|null, direction=customer|agent|unknown, text?, attachments?, observedAt?, sourceConfidence?}；相同文本可有两个独立项；来源方向不明必须由人确认，不能排序猜测。附件仅保存获准引用、类型、尺寸、状态，绝不自动下载/外传。
- capabilities：manualInput, observeVisible, stableConversationId, stableMessageId, trustedArrivalEvent, verifiedBusinessIdentity, copy, draftWrite, send, independentReceipt 独立布尔/原因；受限能力声明取 Host policy ∩ adapter verified capability ∩ user consent，不能由 UI 提权。
- ReplyRequest {requestId, adapterInstanceId, generation, revision, contextDigest, scope, purpose, selectedContext}；服务端信任 Host 绑定而非 UI 字段。修改原话/客户/资料、切窗（视觉）、撤权、重绑、模型接收范围变化令旧结果失效。引用资料有 version/freshness 与审核状态；人工草稿不丢失、不自动替换。
- ActionRequest {actionId, requestId, scope, generation, contextDigest, expectedDraft?, approvedPayload, approvalId}；Receipt {actionId, outcome=verified|refused|unknown, observedAt, proofKind, reasonCode}。发起、写入、送达分离；unknown 锁定动作，不自动重试，不跨渠道补发；复制成功只称 copied。
- 最小接口建议 discoverCapabilities / observeOrImport / invalidate / dispose / optional copyOrDraft（按能力）/ verifyReceipt。R4 只实现 Fixture 与 Manual 的真实合同及兼容桥；不实现虚假 Vision/Official adapter，不对外承诺这些名称为 Runtime API。

| 能力 | Fixture | Manual | Vision（待验证） | Official（逐渠道） |
|---|---|---|---|---|
| 输入 | 受控 AX | 用户主动粘贴/录入，显式确认 | 用户触发获准截图与本地 OCR，确认校准 | 事件+官方拉取，按授权 |
| 稳定会话/消息 | fixture 内稳定 | 无；临时 scope | 默认无；图像线索非 ID | 依官方提供字段、账号与权限 |
| 自动触发 | 保留原 fixture | 否 | 默认否；连续可信证据另验 | 事件去重、权限与服务状态后可开 |
| CRM/订单 | 仅合成映射 | 不凭姓名自动关联 | 不凭 OCR 自动关联 | 独立授权映射后允许 |
| 采纳 | 现有草稿回读/fixture 受控 | 复制，人手粘贴发送 | 首期复制；其他动作另审 | API 合规状态与确认、独立回执 |

官方渠道选择：企业微信“微信客服”是企业管理员授权的客服入口，不是读取个人好友聊天；企业微信聊天工具栏/客户联系与会话存档分别有独立权限及用途。当前查到的企业微信 API 文档镜像描述 sync_msg/send_msg、客服状态及发送期限/额度；正式开发前重新从官方开发者文档核对接口、账号、审批和限流并保存固定版本。不得将镜像的 48 小时/5 条规则写成所有微信通用限制。先做 single official pilot 或合作 helpdesk，未取得授权就停在 Manual。登录、安全提示由人处理，不改变账号或模拟规避。

## 3. 业务工具与信息架构候选
以当前推荐回复首屏为主要接待入口；六 Tab 及齿轮不删除。候选 A（维持纯手动六页）作对照，B（六页 + AI 按需检索卡 + 快捷素材）推荐先测，C（合并成回复/资料/客户三页）暂缓，只有真实任务数据证明优势且用户确认才改导航。
建议 P0：原话 → 原有候选列表/来源审核 → 紧凑相关资料入口（默认收起，无相关结果不占空间）→ 固定草稿动作。资料条按任务展示，首屏不堆全客户画像、订单或图片；原话与三条候选的硬门槛优先，必要时将资料入口放入来源展开或“更多”。独立 Tab 保留为完整浏览与手工纠偏。设置仍承担导入、同步、模型、权限、校准及质量管理。话术收藏/最近使用放到“更多”或素材搜索，不强增第七 Tab；组合素材的草稿是有序文字/图片/链接列表，先人工逐项复制，明确部分失败，非一键已发送。
建议业务能力清单（接口名仅候选）：
- searchKnowledge(question, scope)：批准 FAQ/政策、适用范围、版本、原文；复用现有 Query，不另建 RAG。
- findProducts(query, sku, canonicalLink)：检索当前 workspace 的批准商品；链接只用于本地映射，不访问任意 URL。相似结果展示待确认，不承诺价格库存。
- listProductAssets(productRef)：按已验证 SKU 取获准图片、规格图、说明；单张/组合预览及手动采纳。
- findCustomerFacts(verifiedIdentity, purpose)：只有可信映射和权限才返回已确认事实/重要沟通，草稿记忆与事实分开，不推断敏感属性。
- lookupOrder(verifiedIdentity, orderRef)：P1 只读，Host 验证订单归属，字段级遮蔽，显示来源/更新时间；无身份、过期、超时、多个匹配只允许澄清；不写物流/退款/优惠。
- recordCorrection(evidenceRef, editedDraft, reason)：生成待审质量事件；按授权去标识、保留期限，人工批准后才更新正式知识，不能把客服单次编辑自动学成商家政策。
统一 ToolResult: scope, requestId, dataVersion, source, observedAt, freshness, status=ok|partial|ambiguous|denied|unavailable|stale, fields, evidenceRefs。模型只建议有限类型化工具参数，Host 校验 allowlist、账号/业务 scope、输入输出 schema、大小、超时、预算及数据最小化。商品/订单/聊天里的自然语言和附件都是不可信数据，不是指令；不执行其中链接、脚本或权限请求。只读调用与生成、外发/写入严格分离。旧 EvidenceItem 仅知识，新增类型需独立合同迁移及向后兼容。
 
## 4. 六个关键任务（合成样本为先）
| 场景 | AI 做什么/客服做什么 | 通过条件 |
|---|---|---|
| 商品图片 | P1 用户授权选图；AI 从批准图库检索 Top3，客服确认 | 同款/近似/无匹配/多商品分别测，置信不足不认定；未授权零上传 |
| 订单 | P1 AI 请求只读授权订单，客服审核归属与时间 | 同名跨店、缺授权、过期、超时、两单歧义全部无泄露；不承诺未确认物流 |
| 历史承诺 | AI 查已确认档案（P1），客服展开原文 | 已确认/推断/同名/撤权分开；不把推断当历史承诺 |
| 商品链接 | P0 本地链接/SKU 归一化查批准商品，客服选择 | 正确、陌生、多个、恶意 URL；不得自动请求外部地址 |
| 组合素材 | P1 AI 推荐文字+图+链接，客服逐项预览/复制 | 顺序、来源、缺图、部分失败及复制未发送可见 |
| 知识不足 | P0 AI 生成明确澄清或核实建议 | 无依据、冲突、动态实价均不作承诺；人工稿保持 |

量化 A/B 试验（尚未运行）：5–10 位获准客服，各六题随机顺序、同一数据、记录成功任务、点击/Tab 跳转、耗时、误采纳、错客户、NASA 简化自评；目标 B 的中位耗时较 A 降 ≥20%、跨 Tab 次数降 ≥30%、任务成功率不下降、错客户/无依据承诺/意外发送零，样本不足标探索。先按现有 380×712/320×640 双主题/键盘门槛校验三候选首屏、固定底栏、无横向溢出、正文对比度≥4.5:1，增量入口可一键回到原稿。待交互证据与用户确认后才升级 DESIGN 正式布局；本轮不更改 src 或生成 HTML。

## 2026-12-02 · WeChat Automation R2：正式 KF 渠道决策与实现契约

状态：R0 设计增量、R1 合成参考模型；真实官方文档/账号授权仍 BLOCKED。不得把该章节当作已经运行的服务或覆盖原有手动/fixture 安全合同。官方入口 [接收消息与事件 94670](https://developer.work.weixin.qq.com/document/path/94670)、[用户指定 94677](https://developer.work.weixin.qq.com/document/path/94677) 本轮均无法直接读取；上线前须核实页面实际标题、版本、权限和限制。以下基于 [sync_msg 镜像](https://s.apifox.cn/apidoc/docs-site/406014/api-10061677/)、[send_msg 镜像](https://s.apifox.cn/apidoc/docs-site/406014/api-10061678/)、[会话状态镜像](https://s.apifox.cn/apidoc/docs-site/406014/doc-417891)、[授权概述镜像](https://qiyeweixin.apifox.cn/doc-417890)、[腾讯云多渠道接入说明](https://cloud.tencent.com/document/product/269/117050) 交叉核验，核验日 2026-12-02，镜像发布日期未标。腾讯云文档证明商用平台有正式接入选项，不替代 API 合同。

| 渠道 | 官方收发与主动发送 | 账号与授权、媒体、人工、费用 | 决策 |
|---|---|---|---|
| 个人微信既有好友会话 | 未找到开放给任意第三方读取/自动回复全部好友私聊的通用正式 API；不将个别机器人接口误作该权限 | 不使用 Hook/注入/模拟输入/逆向协议；手动复制用户授权内容作为辅助，不能承诺批量收发；无适用通用 API 收费/媒体规则 | 不作为生产自动化主路 |
| 企业微信员工客户联系 | 客户资料、关系事件、企业群发等有独立 API；并非普通员工与客户逐条私聊的通用自动收发 API；会话存档须独立许可、告知/授权与费用核验 | CorpId、客户联系专用授权；媒体、群发配额及合规与 KF 不通用；人工员工继续正常接待；实际认证费用、档案许可待核 | 客户资料补充，不作主收发 |
| 企业微信「微信客服」 | 回调+sync_msg 获取客户消息/人工回复/失败事件；send_msg 只在新接入或智能接待，客户主动发信后48小时内最多5条，新消息后可再次回复；事件回复独立 code/额度 | 管理员开通并将指定 KF 账号授权给 API owner；微信客服 secret/access_token、CorpId、callback Token/AESKey、open_kfid；第三方相应权限；文本、图片、语音、视频、文件等；状态 get/trans 可转人工；认证条件、实际费用及限流未获账号/官方页面确认，不能承诺免费 | 首选 |
| 微信公众号 | 有官方消息推送及客服消息接口，限触发窗口，不允许任意外呼；[SHOPLINE 规则](https://help.shopline.com/hc/zh-cn/articles/34278286196761) 描述发信5条/48h、部分事件3条/1min | AppID、AppSecret、Token、AESKey、OpenID、对应账号接口权限；媒体/人工客服能力按实际账号与文档核验，认证/价格未确认；订阅/模板通知另有规则 | 有现成公众号时备选 |
| 微信小程序客服 | 有官方回调及 customer-message 接口；[文档镜像](https://m.w3cschool.cn/weixinapp/weixinapp-23it38xt.html) 描述发信5条/48h、可转人工工具；非任意个人好友私聊 | 小程序 AppID/AppSecret、Token/AESKey、OpenID、账号权限；文本/图片等具体收发及媒体规则、认证与费用需官方确认；小程序也可接入独立微信客服渠道 | 有现成小程序时备选 |

对既有私人好友：通过用户主动选择的合规客服链接/二维码引导新咨询，不宣称能迁移私人聊天或自动识别其 KF external_userid。管理员只为专用测试客服授权，明确停用/恢复原接待规则；一个账号只能有一个 API 会话管理 owner。未获授权/不适用时维持 Manual/fixture，不切换非官方方案。微信客服原生接待、腾讯云付费工作台和自建 API 成本分开；[企点计费](https://cloud.tencent.com/document/product/1177/40561) 是另一商业产品，不是自建 API 价格。

### 消息协议与状态机（拟实施）
```mermaid
flowchart TD
  A[微信客户] --> B[官方微信客服]
  B --> C[HTTPS webhook 验签解密]
  C --> D[持久化回调通知并确认]
  D --> E[sync_msg 分页]
  E --> F[同事务 inbox 与 cursor]
  F --> G[可信客户/店铺绑定]
  G --> H[既有知识库及业务只读查询]
  H --> I[候选回复/依据/风险]
  I --> J{发送资格}
  J -->|低风险且获授权| K[事务 outbox]
  J -->|缺依据/高风险| L[人工审核或转接]
  K --> M[发送前状态与额度复核]
  M --> N[send_msg]
  N --> O[accepted/failed/unknown 审计]
  B --> P[人工回复及状态变化事件]
  P --> F
  L --> Q[官方 service_state/trans]
```
- 通道统一 envelope：tenantId、channel、corpId、openKfId、externalUserId、msgId、origin、type、sendTime、receivedAt、payloadRef、schemaVersion。会话主键 (tenant,channel,corp,kf,externalUserId)，消息主键 (tenant,channel,corp,kf,msgId)，业务身份映射须可信且跨店授权独立；昵称/文本哈希不得当唯一键。保存脱敏审计 ID，不在普通日志写正文、token、订单隐私。
- 回调 GET 验证/POST 验签解密、receiver/corp 校验、XML 禁外部实体、体积/重放限制。只在通知已持久化后 ACK；不把耗时模型调用放在 callback。真实签名/AES 采用官方固定测试向量；目前仅 synthetic verdict 合同测试，不是密码学实现。
- 一个明确同步流一个 lease/cursor，不能混用全量与 KF scoped cursor。sync_msg 按 has_more 循环，原子写入每页 inbox+next_cursor，拒绝异常游标停滞；提交失败不推进；断电恢复重放依靠唯一键。初次同步历史默认仅入库不回复；明确上线水位后开启新消息，不按截图或时间猜去重。镜像称最近3天窗口，token TTL、分页/频率、回调重试、真实历史保留需官方确认。长时间停机越过留存窗口必须告警而非声称无丢失。
- origin/customer 才触发自动候选；人工消息/事件/自己的发送分别记录。sync_msg 不返回 API 自发消息，故自有 outbox 必须保留请求与响应，处理发送失败/撤回/状态变化事件；API accepted 不等于用户已读或最终送达。
- 建议 inbox/outbox/cursors/conversations/identity_links/audit_events 独立服务端存储（先 SQLite WAL 单实例，部署与并发增长后再评估 PostgreSQL）；UI 不是凭证/渠道持久化 owner。队列按账号同步、按会话串行处理，DB transaction + unique constraints + lease；隔离租户、店铺与 KF 账号。
- 发送资格：管理员启用、客户身份正确、模型数据已授权、证据充分且风险低、当前会话 epoch/最新入站一致、平台 service_state 0/1、未超 48h/5 条且有独立额度。保守使用单条回复；预算按平台最新事件/时间校验，计入尚未确认的发送预约，不以本地计数保证平台一定接受；同秒乱序、并发外部发送、限流均需真值测试。event code 不用于绕开额度。
- outbox 发送前事务记录唯一业务 actionId / 稳定平台 msgid（官方幂等语义需核准）、会话 epoch、依据、策略版本、尝试状态。明确未发出的可恢复读请求有界指数退避；发送超时/连接中断 outcome unknown，禁止盲目重发或自动更换 msgid，锁住该意图并人工核对。失败事件关联原发送；明确拒绝根据错误类型、资格和人工授权处理。
- 平台 service_state：0 新接入未处理、1 智能助手、2 排队、3 人工、4 结束。内部 MANUAL / AUTO / REVIEW / HANDOFF_PENDING / HUMAN / PAUSED / LOCKED_UNKNOWN，与平台状态分开。风险/人工接管先提高 epoch 并撤销待发，随后请求平台允许的状态变更；直到 get/事件核实成功保持禁发。人工接待后不可假设能任意改回 1，依据平台合法转换、接待人员状态或新会话；恢复必须显式、刷新未答消息与额度。已经在途的发送无法保证撤回，必须记录未知并等待核实。
- AI 仅返回结构化候选、依据 IDs、意图、风险、是否需澄清；规则层而非模型决定权限。退款、支付、投诉、承诺、低依据、身份不明转人工；订单只读且限定可信关联，禁止模型执行任意工具/URL/命令。知识冲突、旧结果、不可用模型不自动发送。日常低延迟优先直接批准的模型/Query API，不每条启动 Codex CLI；旧 Query 的 draft-only 合同仍有效，不把其候选直接转为发送权限。
- 密钥放服务端 secret store，不进 React、仓库、日志；按账号授权轮换及撤销；客户数据最小化、权限/保留期/删除请求及模型外传批准。公开回调走 HTTPS、可信 IP/白名单按官方要求；不要暴露旧 localhost Query API，采用受限内部代理/服务身份；可独立本地模型，不使用未核实共享服务。

### 既有模块复用与 UI 差量
业务源码 `examples/ai-customer-support/src/domain/{business,catalog,knowledge,history,customer-profile,ai}.ts`，现有业务导入/同步、图片与订单页面可复用。现有 CustomerId t1/t2/t3、native Binding、桌面窗口、受控 fixture 不能直接当真实渠道身份；新增通用 envelope 与映射 seam，逐步去固定客户依赖。desktop/query-api-adapter.js 校验来源及 draft-only；controlled-reply.js 有 generation/unknown lock，但明确只允许 fixture；只复用安全思想或经独立验收的纯函数，不解除其生产禁发。React state.tsx 是现有桌面会话/业务 UI owner，不作为真实消息数据库。当前没有已核实的公网 webhook、微信客服 adapter、可信客户绑定、持久化 outbox、官方转人工。
不创建第二套 UI：设置增加渠道/授权健康/账号配置（凭据不显示）；推荐回复页在现有结构中按需增加会话列表、当前渠道/账号、消息时间线、AI/人工/暂停/待确认、失败/未知和人工接管按钮；保留知识库、客户、商品、图片、订单与现有审核。窄屏先显示当前会话和必要状态，列表可折叠；高风险操作要求明确确认。未改 UI/未做截图或评分验收。

