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
