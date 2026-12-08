# 京京助手逆向证据与自研微信客服技术方案

2026 年 12 月 7 日。分析对象为 `/Users/a0000/Downloads/京京助手安装程序.exe`，SHA-256 为 `e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0`。核对时仓库 HEAD 为 `e95a42addaebca7d95b405655fedd870c443caa0`。源码归档和 OpenDesk 客服候选均取自该工作区的实际文件，包含未提交成果。参考聊天「完成京京助手逆向与验收」，ID `01a250cc-3b9a-7f40-9a8d-3ba24e0a98c5`。本次交付为方案与证据核对。 [逆向入口](README.md) · [验收目标](GOAL.md) · [源码哈希](source-manifest.json)

## 一、京京助手如何运行

安装快捷方式经 VBS 和 BAT 启动随包的 Windows x64 CPython 3.12，执行 `app.py`。Flask 默认监听 `127.0.0.1:8000`，控制台管理普通微信、屏幕模式、QQ、企业微信的启停，以及模型设置、知识库和日志。另有 pywebview 入口。业务代码在模型返回后直接调用渠道发送。 [安装与控制台](installer-and-console.md) · [启动代码](source/app.py#L313) · [渠道注册](source/app.py#L65)

### 普通个人微信

WeChatFerry 是第三方个人微信桥。样本的 Python 客户端、x86 `wcf.exe` 与三份原生 DLL 均匹配 PyPI 的 `wcferry 39.6.0.0` 发行物。样本使用 x86 子进程承接原生桥工作，x64 Python 端以 NNG 和 Protobuf 请求本机桥。应用先等待 `WeChat.exe`，随后阻塞等待登录。ZIP 内附 `WeChatSetup_x86_3.9.12.exe`。经静态解包，其内部 `WeChat.exe` 和 `WeChatWin.dll` 的 PE 机器类型均为 x86，文件版本均为 `3.9.12.56`。这是随包客户端版本，实际运行和其他版本兼容性仍待 Windows 实测。 [包内归因](wechatferry.md) · [客户端构造](third-party/wechatferry/client.py#L66) · [安装器证据](installer-and-console.md) · [PyPI 发行物](https://pypi.org/project/wcferry/39.6.0.0/#files)

| 机制 | 样本调用与证据 |
| --- | --- |
| 查库轮询 | 普通模式调用 `query_sql`，用 `FUNC_EXEC_DB_QUERY` 请求 `MSG0.db` 中的文本及其他类型消息行，另查联系人和历史。轮询是在应用侧，桥负责查询 RPC。 [业务循环](source/bot_core.py#L163) · [客户端查库](third-party/wechatferry/client.py#L627) |
| 实时消息 Hook | 随包客户端提供独立的 `enable_receiving_msg` 订阅，使用 `FUNC_ENABLE_RECV_TXT`。公开参考提交的监听处理用 MinHook。归档普通模式的入口未订阅。随包原生字节已匹配 PyPI wheel，与公开 C++ 提交的构建对应关系及运行时 Hook 状态仍未知。 [订阅入口](third-party/wechatferry/client.py#L546) · [上游监听](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/message_handler.cpp#L212) · [归因边界](wechatferry.md) |
| 发文本 RPC | `send_text` 经 `FUNC_SEND_TXT` 提交正文、目标 ID 和可选的群 @ 成员，返回整数状态。应用忽略返回值。包内客户端遇到 NNG 超时会重发整个 RPC，二次异常可能返回空响应并读出默认状态 0。应用调用次数、桥接受与对端实际收到是三个观测层。 [发送封装](third-party/wechatferry/client.py#L312) · [超时逻辑](third-party/wechatferry/client.py#L28) · [上游分派](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/rpc_server.cpp#L244) |

- **输入和分流。** 按 `localId` 升序每批最多 100 行，批间睡眠 2 秒。跳过自己发的、非文本、空会话或空正文和 `gh_` 公众号。普通私聊没有客户白名单。`@chatroom` 进入群分支，群默认关闭。开启后按群备注或昵称及群 ID 做子串匹配，空群白名单放行全部。默认按 `@昵称`、`@所有人`、`@all` 的正文匹配判断提及，解析得到发言成员时可在原群 @ 该成员。私聊向 `StrTalker` 回发。 [过滤及路由](source/bot_core.py#L264) · [群规则](source/bot_core.py#L238)
- **游标和去重。** `state.json.last_id` 缺失或为 0 时尝试取当前最大 `localId` 跳过存量，初始化异常后可能仍从 0 轮询。续读只查询大于游标的行，单一游标缺少账号和数据库世代。循环先推进内存游标，再处理，最后写整个批次。过滤、模型异常和应用捕获的发送异常都消耗该行，非零发送返回也照常记录回复。落盘异常被吞掉，重启可能从旧值重复处理。 [初始化与轮询](source/bot_core.py#L139) · [游标落盘](source/bot_core.py#L56) · [J02 替身结果](normal-mode.md#j02-合成验收)
- **历史。** 以 `StrTalker` 为模型键，读取此会话早于当前行的最多 40 条文本，按时间顺序传入。人工发出的我方消息同样记为 `assistant`，群成员信息另拼进当前提示词。历史查询异常降级为空列表。 [历史查询](source/bot_core.py#L182) · [私聊与群聊入参](source/bot_core.py#L293)

### 个人微信屏幕模式

Windows 屏幕模式查找并前置微信窗口，截图后结合 RapidOCR 和会话列表红点调度。存在红点且当前页眉命中白名单时先试当前会话，随后尝试第一条与红点匹配的目标行。其他轮次达到 300 秒间隔时巡检列表可见目标。群白名单先于客户白名单做子串分类，客户默认关键词为「客户」。点开目标后只校验实际页眉的会话类别，同类别异名仍可进入后续处理。群默认要求文本包含配置的群昵称提及，未配昵称时含任意 `@` 即满足该条件。 [窗口与循环](source/screen_bot.py#L528) · [白名单](source/screen_bot.py#L149) · [会话校验](source/screen_bot.py#L421)

聊天区按 OCR 位置、行顺序推断角色并取最近一条对方文本。程序用页眉名作为会话键，合并翻阅历史和磁盘记忆，磁盘最多保留 200 条角色消息。语音可经客户端「转文字」菜单和 OCR 转写，图片或表情裁剪后尝试经 DeepSeek 的 `deepseek-flash` 生成描述，两者均可进入模型输入。现有媒体替身验证了调用和降级，真实识别与视觉模型兼容性待验。 [屏幕历史及语音](source/screen_bot.py#L202) · [图片处理](source/screen_bot.py#L350) · [J03 替身结果](screen-mode.md)

屏幕模式没有稳定消息 ID 或持久游标。它按页眉名保存内存中的上一条文本和 60 秒冷却，重启后这两项从空开始。相同正文的独立来信可能被去重，群聊提及清理前后文本不同也可能造成重发。发送路径是点击固定输入点、写剪贴板、粘贴、按 Enter，函数正常返回后才更新去重、冷却和磁盘记忆。模型异常时不会进入发送或更新回复状态，下次看到同一条可再试。输入异常前可能已发生副作用，回复状态仍未写入。代码缺少发送时重新绑定目标及发送回显核对。 [去重与记忆](source/screen_bot.py#L421) · [桌面发送](source/screen_bot.py#L388) · [J03 执行证据](tests/test_screen.py#L363)

### DeepSeek 与其他渠道

`AiReplier.reply` 每次重读知识目录中的文本资料。消息顺序为系统提示与资料、渠道历史、同键短期历史（最多 16 条角色消息）、当前文本。成功解析即追加一问一答，包含去除空白后为空的回复，此时渠道发送尚未发生。非 200、超时或无有效响应结构会抛错，历史不追加。普通微信自建模型实例，屏幕、QQ、企业微信共用控制台缓存，裸字符串键撞值时会串历史。同一外部联系人经多个客服号也会共用企业微信侧的短期历史。重建模型实例会清空其短期历史。 [DeepSeek 请求与记忆](source/ai.py#L44) · [模型实例缓存](source/app.py#L41) · [J04 替身结果](adapter-contract.md#j04-模型与记忆)

| 渠道 | 收发与身份 | 去重和失败状态 |
| --- | --- | --- |
| QQ | OneBot WebSocket 输入。只处理私聊，合并文本段，以 `user_id` 为模型键，HTTP 调用 `send_private_msg` 回原用户。 | 忽略事件 `message_id`，替身中重复投递发两次。模型异常时零发送，HTTP 或 OneBot 拒绝响应仍可能记为回复。 [QQ 源码](source/qq_bot.py#L88) · [J05 QQ 结果](other-channels.md#qq-私聊链路) |
| 企业微信 | 微信客服回调经签名检查和解密触发 `sync_msg`。首次按客服号推进游标并跳过历史，之后按条目的 `open_kfid + external_userid` 回文本，模型键仅用 `external_userid`。 | 续读拉取失败保留旧游标，模型或发送单条失败仍推进已拉批次的游标。回调并发、读写游标和重复回复需单独验证。 [企业微信源码](source/wecom_bot.py#L70) · [J05 客服结果](other-channels.md#企业微信客服链路) |

## 二、自研路线与复用范围

**首选 OpenDesk 的 macOS 个人微信私聊草稿。** 只处理操作者明确绑定的一条受控私聊，规则和预批准 FAQ 负责起草。运行器在写入之前复核账号、唯一会话、最新来信和空输入框，写入后重新读取整段草稿。操作者在微信原窗口核对并发送。该路线保留个人微信私聊入口，同时能复用仓库已经跑通的回复决策和草稿保护。正式客服业务能迁入企业微信「微信客服」时，优先通过官方接口扩展渠道。 [现有应用](../opendesk-customer-service/README.md) · [仓库 MVP 目标](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)

| 路线 | 可覆盖会话与平台 | 验证成本与误发控制 |
| --- | --- | --- |
| 官方「微信客服」 | 企业开通的客服账号与访客会话。接入点是获准调用客服 API 的服务端应用。个人号现有好友私聊和群聊不在该 API 的会话范围内。 | 需要配置并实测回调、客服账号权限、分页游标、会话接待状态与发送额度。按来信来源确认方向，使用 `open_kfid + external_userid` 严格路由，按平台消息 ID 对账。`errcode=0` 只记渠道接受，后续需要处理发送失败事件。 [官方接收文档](https://developer.work.weixin.qq.com/document/path/94670) · [官方发送文档](https://developer.work.weixin.qq.com/document/path/94677) |
| OpenDesk 桌面适配 | 首个目标为当前 macOS 微信里受控已登录账号的前台私聊。Windows、更多 UI 版本和群聊需要各自验证。 | 无需迁移联系入口。成本集中在窗口/账号归属、同名会话、稳定来信标识、写入竞争与独立回读。先只填草稿，身份或时序无法证明时交由人工处理。 [现有运行器](../opendesk-customer-service/draft-flow.mjs) · [桌面验收说明](../opendesk-customer-service/README.md#真实微信接续) |
| WeChatFerry 等版本依赖桥 | 样本展示 Windows 特定个人微信组合的私聊和群聊路径。可用范围由微信 build、位数、桥和数据库结构共同决定。 | 可以按来源会话 ID 定向，仍需证明登录账号、版本、消息分片和发送回执。原生桥、版本可用性及超时重提成本高，当前作为研究对照。 [样本桥接与局限](wechatferry.md) |

官方发送能力受接待状态、客户主动来信后的 48 小时窗口及普通场景的条数配额约束，有具体例外和状态条件。官方可接受调用方的 `msgid`，同一客服账号内重复会报错。重复错误只能作为对账线索，收到异步失败事件须更新记录。 [官方发送规则](https://developer.work.weixin.qq.com/document/path/94677)

现有 `decideReply` 可直接复用规则优先、唯一知识匹配和人工交接。`createDraftRunner` 已实现来信绑定、写入前复查、独立回读与同一实例下的重复保护，可复用作流程编排。持久去重、实际桌面 adapter、可运行入口和确认记录需要实现。已有 FAQ 组合用例使用注入的检索、嵌入、模型及引用审查。首阶段可直接用预批准 FAQ 原文，后续开放模型生成时才接入正式检索与证据审查。 [回复决策](../opendesk-customer-service/reply-decision.mjs#L78) · [草稿运行器](../opendesk-customer-service/draft-flow.mjs#L46) · [组合验收](../../../docs/quality/wechat/qiangqiang-draft-integration.md)

## 三、建议的接口与状态

单机先用一个本地持久库保存来信、游标、草稿与动作尝试，建议用 SQLite 事务和唯一约束。渠道只交付规范化输入与可复核观测，决策模块只产出文本和依据，草稿及确认由独立流程管理。按完整会话键串行处理，同一账号的桌面输入由单一执行者持有。以下符号描述业务契约。 [逆向接口对照](adapter-contract.md)

| 契约 | 字段与约束 |
| --- | --- |
| `InboundMessage` | `channel, accountId, sourceGeneration, conversationId, messageId, direction, senderId, kind, text, observedAt`。来源原生事件还附来源顺序与游标。仅白名单会话中的新入站文本可进入首阶段草稿。桌面按可确认的最新来信实例处理，反馈不确定时不得用正文哈希当作消息 ID。 |
| `ConversationRef` | 以 `(channel, accountId, conversationId)` 隔离会话、历史和白名单。官方适配的 `accountId` 绑定组织及客服号，`conversationId` 用对应访客 ID。桌面绑定需能在重读时证明属于同一账号和会话。展示名只供审阅。身份无法区分同名或在重启后无法重新证明时转人工，停止动作。 |
| `observe(binding) → Observation` | 只读返回账号及窗口归属、唯一性、会话、最新来信 ID 与原文、完整草稿、观测版本。前台窗口、账号、会话、来信或人工草稿变化都使旧观测失效。只有适配器能重新证明绑定并可靠写入时才进入桌面动作。 |
| `prepareReply(message, context) → Draft / Handoff` | `Draft` 包含 `draftId, revision, conversationRef, sourceMessageId, text, evidenceIds, knowledgeVersion, policyVersion`。命中预批准规则/FAQ 返回确定内容，空白、歧义、敏感来信和知识缺口返回原因。模型后续只读已授权的必要上下文，异常记录到入站事件，草稿与已发生的对话历史分别保存。 |
| `writeDraft(expected, draft, attemptId) → DraftWriteResult` | 动作边界复核 `expected`，至少核对账号、前台窗口、会话、最新来信和空草稿。`no_write` 表示能证明没改动。写入后以新的只读观察验证同会话、同来信和全文相等，再记 `draft_verified`。异常或全文无法核验时写入 `draft_unknown` 并停止自动重入。 |
| `confirmSend(confirmation) / recordOutcome(attemptId, evidence)` | 确认绑定 `draftId + revision + target + sourceMessageId + textDigest`、操作者和时间。首阶段由操作者在微信中核对并完成发送，应用确认记录只证明其审阅的草稿版本。人工编辑、切会话或新消息使该确认失效，需按当前上下文重新确认。后续官方 adapter 才消费一次性确认来提交发送，并另登记渠道消息 ID、原始状态和对账证据。 |

**接收进度。** 支持游标的来源按 `(channel, accountId, sourceGeneration)` 持久化检查点。首次成功建立基线后接入增量，初始化失败保持暂停。拉取结果先按完整会话和稳定来源 ID 幂等入库，再在同一事务提交检查点。模型错误由已入库事件独立重试或转人工，出站失败不回拨来源游标。桌面只有当前观测边界，缺少来源顺序或稳定 ID 时将候选交给人工，避免把画面快照当作完整消息队列。

**历史和去重。** 以 `(channel, accountId, sourceGeneration, conversationId, messageId)` 唯一标识来源事件。重复回调、重启重放和并发对同一事件只登记一条来信及一个回复意图，同文异 ID 分别登记。变更来源世代后重新建立接收基线，确认会话身份后才沿用该会话历史。历史按会话键和来源事件标识合并，保留方向与作者，模型草稿及未确认发件单独记账。只有从渠道或人工对账获得的实际出站证据才作为对话记录。提交动作前先持久登记尝试，进程在动作边界退出时按未知恢复。

**发送结果。** 统一状态为 `not_submitted`、`rejected`、`accepted`、`observed_sent`、`recipient_confirmed`、`unknown`。输入前复核失败属于 `not_submitted`，渠道明确拒绝带原始状态，API 受理和发件人侧回显分别记录，收件方验收需要对端证据。请求超时、在按键后异常或进程中断一律按 `unknown` 对账，自动重试只发生在确认无副作用或已核实幂等语义的条件下。发送失败事件可以更正先前的受理结果。草稿写入状态与发送结果独立，`draft_verified` 只表示草稿已回读。

## 四、验收计划与本轮证据

### 首阶段离线验收

使用合成账号和会话、合成规则/FAQ、内存或本地渠道替身、固定时钟及离线模型响应。对每个用例断言事件、草稿和状态记录，并统计副作用。

| 场景 | 通过条件 |
| --- | --- |
| 唯一允许的私聊文本 | 规则优先，唯一 FAQ 命中保留证据 ID。仅一次条件写入，独立观察的会话、来信与全文完全相等，发送调用为 0。 |
| 敏感、歧义、空回复、知识不足或模型故障 | 给出可定位原因，草稿写入和发送均为 0。模型故障仍可从已保存的入站事件恢复，历史中没有虚构的发件记录。 |
| 同名会话、换账号或窗口、最新来信变化、已有人工草稿 | 写入和发送均为 0，人工草稿原样保留。模拟复查之后发生竞争，适配器仍须停在写入前，或在无法确定副作用时进入 `draft_unknown`。 |
| 重复、同文、并发、重启 | 相同事件最多一个回复意图。不同 ID 的同文独立入库。写入后抛错、回读不一致及中途退出恢复为待核对，重启后也不会盲目再写。 |
| 确认、否决与未知发送 | 用替身验证错误账号、失效草稿版本、目标变化和重复确认不会提交。响应丢失只记未知，无法确认副作用时提交次数上限为 1。人工审阅或本端回显均不会产生对端送达记录。 |

### 后续实机验收

1. **首个桌面试点。** 使用两个受控微信测试账户和合成文本，由操作者打开预先绑定的一条私聊。记录运行入口、源码版本或哈希、实际 OpenDesk 主程序/UI 宿主与微信版本、账号归属、权限和窗口证据。先进行只读预检，证明会话身份、最近来信实例和输入框全文可读。再验收一条从仓库根目录运行的入口，核对正向草稿全文回读以及已有草稿、同名会话、失焦、新来信等停止场景。若实机无法证明可靠的目标绑定和条件写入，本阶段只展示草稿供手动复制，桌面写入项保持待验。 [现有 MVP 完成条件](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md) · [实机定位核验规范](../../../docs/frameworks/ui-locator-repair.md)
2. **人工发送验收。** 操作者在正确微信窗口审阅后手动发送一条合成文本，由另一测试账号独立核对会话与完整正文，记录一次观察到的收件。停在草稿、取消和内容改动场景检查零自动发送。截图及证据留在 `.runtime/tests/wechat/`，区分实际加载、窗口或回读证据、功能结果。 [既有应用验收边界](../opendesk-customer-service/README.md#真实微信接续)
3. **官方渠道试点。** 企业开通后单独使用测试客服号和受控访客，验证真实验签解密、分页和续读、消费状态、消息 ID、频控、拒绝、回调重投和发送失败对账。唯有对端见到合成消息才记录本次验收已收到。若业务要求验证原生桥兼容性，则作为独立 Windows 测试，记录确切微信 build、桥哈希、登录、收发与超时后的对端实测。 [官方接收文档](https://developer.work.weixin.qq.com/document/path/94670) · [官方发送文档](https://developer.work.weixin.qq.com/document/path/94677) · [样本归因边界](wechatferry.md)

### 本轮已核实

| 证据 | 实际结果 |
| --- | --- |
| 安装包与归档 | 重跑 `verify_archive.py`。样本哈希吻合，ZIP 起点 13,312，7,317 个条目通过 CRC，15 份业务源码逐字节一致，8 个 Python 模块和 1 段页面 JavaScript 通过语法检查。与 PyPI wheel 的 13 个文件比对，12 个相同，差异为 `RECORD`。 [只读核验脚本](tests/verify_archive.py) · [原核验日志](../../../.runtime/analysis/jingjing-2026-12-07/archive-reverification.txt) |
| 京京助手离线替身 | 重跑 **41/41 通过**。普通微信 7、屏幕 15、模型 4、QQ 与企业微信合计 15。 [普通微信](tests/test_normal_wechat.py) · [屏幕](tests/test_screen.py) · [模型](tests/test_model.py) · [其他渠道](tests/test_other_channels.py) · [原离线输出](../../../.runtime/analysis/jingjing-2026-12-07/offline-tests.txt) |
| OpenDesk 候选 | Node.js v24.14.0 重跑 **44/44 通过**，规则 13、草稿流程 9、跨模块组合 22。另用 Node 调用模拟 smoke 的入口，得到 `drafted: true`、`duplicateBlocked: true`、`writeCount: 1`。组合测试中的未知写入保护限于单个 runner 实例。 [回复测试](../../../tests/wechat/customer-service-reply-decision.test.mjs) · [草稿测试](../../../tests/wechat/customer-service-draft-flow.test.mjs) · [组合测试](../../../tests/wechat/customer-service-draft-integration.test.mjs) · [模拟入口](../../../tests/wechat/customer-service-opendesk-smoke.mjs) · [既有离线输出](../../../docs/quality/wechat/qiangqiang-draft-integration.md) |
| 待现场核实 | Windows 安装与精确版本兼容、随包 DLL 的运行动态、真实微信/QQ/企业微信收发、OpenDesk 真实微信适配的账号与会话身份、来信与全文回读等能力，及真实模型和媒体兼容性。本轮验证使用静态证据和离线替身，未运行安装器或登录任何真实账号。 |

上述复跑的工作目录均为仓库根目录。

```sh
python3 -B apps/ai-wechat/jingjing-assistant-reverse/tests/verify_archive.py '/Users/a0000/Downloads/京京助手安装程序.exe' --wheel .runtime/analysis/jingjing-2026-12-07/upstream/wcferry-39.6.0.0-py3-none-any.whl
python3 -B -m unittest discover -s apps/ai-wechat/jingjing-assistant-reverse/tests -v
node --test tests/wechat/customer-service-reply-decision.test.mjs tests/wechat/customer-service-draft-flow.test.mjs tests/wechat/customer-service-draft-integration.test.mjs
```
