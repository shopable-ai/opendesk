# 强强 AI 1.5.2 文本回答与转人工

分析对象是离线提取的 `qiangqiang-ai.exe`。本轮重新计算的 SHA-256 为 `dc014b5ca2b9ecea0e461ee728cc4959fad46709ba5d0fe8f0a086a5a723555e`，与[样本归档](static-decompilation.md#样本与技术栈)一致。前序归档提供 `_answer` 与 `reply` 的伪 C 和注册位置，业务目录提供检索结果结构和历史查询拼接的反汇编。本轮从 PE 文件重建注册表，并在 `.pdata` 边界内重新反汇编回答、跟进、提示构建和历史函数。以下地址是 RVA，首选镜像基址为 `0x140000000`。 [注册表](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/registration.txt) · [样本哈希](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/sample.sha256)

## 函数定位

| 函数 | 入口 RVA | 注册构造器调用 RVA |
| --- | --- | --- |
| `AIReplyService.reply` | `0x141d520` | `0x1438747` |
| `AIReplyService._answer` | `0x1428dc0` | `0x1438904` |
| `AIReplyService._follow_up` | `0x141faa0` | `0x14387dc` |
| `AIReplyService._attach_faq_files` | `0x1427fe0` | `0x143886f` |
| `AIReplyResult.should_send` | `0x141af60` | `0x1437d75` |
| `HistoryStore.get` / `add` | `0x138d580` / `0x138fd10` | `0x1392530` / `0x13925db` |
| `HistoryStore.note_user` / `last_user` | `0x138a020` / `0x138c0c0` | `0x139274c` / `0x13927f7` |
| `HandoffBoard.note_fallback` / `reset_fallbacks` | `0x1380290` / `0x1375bf0` | `0x1385370` / `0x1385404` |
| `prompt.build_messages` / `rules_note` | `0x13d71a0` / `0x13d9cf0` | `0x13dba23` / `0x13db691` |
| `prompt.control_marker` / `looks_unanswered` / `leaked_system_prompt` | `0x13d4820` / `0x13d6750` / `0x13d2660` | `0x13db989` / `0x13dbcc7` / `0x13dbd6a` |
| `wxmonitor._str_codec.d` | `0x10947c0` | `0x109781a` |

`wxmonitor.ai.service` 的加载表行是 `0x2e18760`，初始化入口是 `0x1435c30`。初始化在 `0x1436606` 调用常量加载器。解码的模块表有 301 槽。样本部分业务字符串由 `d` 在调用点还原。离线读取同一常量表中的密钥并按函数体中的索引和字节混合复算，得到 `reply`、`fallback`、`human`、`ignore`、`error`、`quota_exceeded` 及各分支原因。 [常量表](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/wxmonitor.ai.service.tsv) · [解码器指令](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/codec_decode.asm) · [解码复算结果](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/decoded-strings.txt)

## 回答与检索决策

| 输入或条件 | 结果 | 关键 RVA |
| --- | --- | --- |
| `strip` 后为空 | `ignore`，原因 `空消息`。直接给出结果。 | `0x1429010`、`0x14290d1` |
| 用户原文命中配置的转人工词 | `human`，原因 `命中转人工关键词`。正文取 `handoff_text or fallback_text`，该分支早于本地配额和检索。 | `0x1429a58`、`0x1429c00`、`0x142a664–0x142a782` |
| 本地 Token 达限 | `quota_exceeded`，原因 `已达今日 Token 上限（本地设置）`。 | `0x1429c00`、`0x142b9d1`、`0x1429cd8` |
| `not_configured` 为真 | `ignore`，原因直接取 `unavailable_reason`。 | `0x142e601–0x142e6c0`、`0x142eac8` |
| 已配置，`accepted` 为空，`unavailable_reason` 非空 | `fallback` 加配置话术，原因取检索原因，`knowledge_gap=False`。 | `0x142eb0c–0x142ecb2` |
| 已配置，`accepted` 为空，缺少不可用原因 | `fallback` 加配置话术，`knowledge_gap=True`。跳过嵌入时记录词面未匹配，否则格式化最高相似度和阈值。 | `0x142eb0c–0x142ec5d`、`0x142ecda–0x142ed7b`、`0x142f355–0x142f41b` |
| `accepted` 非空 | 把每个接受项的 `evidence` 交给提示构建器，调用模型。`hits` 同时用于诊断，未接受项不进入模型资料。 | `0x142af8e`、`0x142c232`、`0x142e0ee–0x142e230`、`0x142f978–0x142faaf`、`0x143002c–0x1430161` |

服务向 `Retriever.search` 转发 `top_k`、`min_score`、`full_scan_max`、`lexical_gate`、`context_radius`。配置初始化给出 5、0.55、8000、False、1。服务的上下文半径默认值来自 `0x136f885–0x136f893` 的公共槽 `+0x18`。延用前序检索排序及结果结构。诊断分数在 `hits` 为空时为 None（`0x142e181–0x142e19d`），而 `RetrievalResult.top_score` 的空集合默认值为 0.0（`0x13ecd77–0x13ecd84`），故知识不足原因仍可显示 `0.00`。 [回答反汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/answer.asm) · [配置初始化](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/config_init.asm) · [分数属性](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/top_score.asm)

## 提示、模型结果和 FAQ

`build_messages` 先组装系统人设、固定安全说明和可选场景。接受项资料放在后续的 system 消息中，按原顺序使用成对编号边界；再按需追加单独的控制规则 system 消息。历史仅纳入正文非空的 `user` 和 `assistant` 轮次，最后附当前去首尾空白后的用户原文。`rules_note` 用 `suppress_no_evidence_reply` 加入 `【查不到】` 规则，用 `ai_self_judge` 加入 `【转人工】` 规则，在后者开启且为群聊时再加入 `【不回复】`。配置查询与构造参数见 `0x142fc8c–0x142ff12`。消息构造位置包括 `0x13d72de–0x13d73d7`、`0x13d8308–0x13d8580`、`0x13d9218`、`0x13d7602–0x13d77b9`、`0x13d78f1–0x13d7929`。 [提示汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/build_messages.asm) · [控制规则汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/rules_note.asm) · [提示常量](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/wxmonitor.ai.prompt.tsv)

| 模型输出 | 处理 | 关键 RVA |
| --- | --- | --- |
| 调用抛错 | 分类为 `error` 或 `quota_exceeded`，保存异常文字。配额分类检查文本中 `Token` 及 `余额`、`用完`、`额度` 中的任一项。 | `0x1431cb6–0x1431dc7`、`0x1432470`、`0x14324a2`、`0x141bc7c–0x141c130` |
| 正文去首尾空白后为空 | `fallback`，原因 `模型返回空内容`。 | `0x14309f4`、`0x1430ad4–0x1430b95` |
| 含 `【转人工】`、`【查不到】` 或 `【不回复】` | `control_marker` 先去 Python 空白，再按转人工、查不到、不回复的顺序搜索，兼容 ASCII 方括号。依次产生 `human`、带缺口的 `fallback`、`ignore`。 | `0x13d4909–0x13d4930`、`0x13d4b94`、`0x1431134–0x1431244`、`0x1434994`、`0x1434aaf`、`0x1434c3a`、`0x1435a38` |
| 命中系统提示泄漏检查 | `fallback`，原因 `回复疑似泄漏系统提示词，已丢弃`。检查使用去空白、转小写后的 16 码点窗口。 | `0x14312cc–0x14314f2`、`0x13d1e1e–0x13d1ebf`、`0x13d2f42–0x13d31a6` |
| 配置开启 `suppress_no_evidence_reply` 且正文符合未答模式 | `fallback` 与知识缺口。两类模式分别匹配资料缺失描述和开头的无法回答措辞。 | `0x14318a1–0x1431904`、`0x14350ac`、`0x1435124–0x143523b`，提示表 73、74 |
| 其余非空正文 | `reply`，正文使用模型结果。对 `accepted[0]` 调用 FAQ 附件辅助函数。仅当类型为 FAQ、ID 为真且查到附件时填充附件信息。 | `0x143191e–0x14319e4`、`0x14280cb–0x142831b`、`0x1428ae8–0x1428ba4` |

`AIReplyResult.should_send` 要求动作属于 `reply`、`fallback`、`human`，且正文为真值（`0x141b020`、`0x141b340`、`0x141b420`、`0x141b490`、`0x141b4e0`）。因此空兜底话术下，缺口仍可登记并升级处理，客户侧没有文本动作。 [发送判定汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/should_send.asm) · [FAQ 附件汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/attach_faq.asm)

## 会话状态与跟进

- `history_key` 沿用群按群与发送者隔离、私聊取会话 ID 或发送者 ID 的规则。服务用 `HistoryStore.last_user`、TTL 和最大字符设定准备检索查询，模型仍接收当前原文。应用缺省为 180 秒、8 字符。查询发生后仅 `remember=True` 写入最近原文，其中包括检索无结果的路径。历史对话读取与最近原文分别存储。成功回答且 `remember=True` 时依次添加用户和助手轮次，缺省保留 5 轮。最近原文超过 TTL 时失效。 [回答汇编 `0x142ab1f–0x142ad28`、`0x142e3ed–0x142e405`、`0x143396e–0x14339ca`、`0x142fc8c–0x142fd10`、`0x14353e3–0x143561e`](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/answer.asm) · [最近原文读](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/history_last_user.asm) · [最近原文写](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/history_note_user.asm)
- `reply` 在 `inquiry` 为真时调用 `_follow_up`，跟进收到同一会话键、结果、去首尾空白的原文和来源。`reply` 重置该键的兜底计数。其他动作须同时有 `knowledge_gap` 且为询问才进入后续处理。`record_gaps` 为真时先以原文、原始原因和来源调用 `store.note_gap`，其异常进入日志路径。阈值启用时调用 `note_fallback`，用比较器 `0x2ddf8d0` 的 `Py_GE` 判断计数达到阈值。转人工时改写动作、正文和原因，保留知识缺口。`note_fallback` 按键和时间记数，1800 秒内沿用次数，严格超时后重计。 [跟进汇编 `0x141fba1–0x141ff99`、`0x1420420–0x142047d`、`0x1420620–0x14208f5`](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/follow_up.asm) · [计数汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/note_fallback.asm) · [TTL 默认值 `0x1384168–0x138417d`](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/asm/handoff_init.asm)

## Node 参考与验证

从 `reference/answer/reference.mjs` 导入 `answerText(request, adapters)`。请求读取 `{ text, conversationId, senderId, isGroup, sceneNote, remember, inquiry, source, config }`，默认记忆开启、询问开启。配置采用 camelCase，可传入 `fallbackText`、`handoffText`、`handoffAfterFallbacks`、`humanKeywords`、`recordGaps`、`aiSelfJudge`、`suppressNoEvidenceReply`、`systemPrompt` 及检索、历史、模型参数。

- `adapters.retrieve(query, { topK, minScore, fullScanMax, lexicalGate, contextRadius })` 返回 `{ hits, accepted, notConfigured?, unavailableReason?, skippedEmbedding?, topScore?, scanMode?, scanned?, queryCacheHit? }`。`accepted` 是排序后的命中数组。命中含 `text`，已有检索适配器可提供 `context_text`、`chunkHash`、`faqId` 等字段。检索侧将业务不可用条件表达为结果字段。
- `adapters.model(messages, { temperature, maxTokens, timeoutS })` 返回 `{ text, usage? }`，可同步或异步。可选 `quotaExceeded()`、`chargeUsage(usage)`、`recordGap(text, reason, source)`、`getFaqAttachments(faqId)` 分别用于配额、计费、缺口登记和合成附件数据。
- 同一回答服务复用 `adapters.state = createAnswerState()`，可注入秒单位时钟。与路由层共用其 `historyKey` 导出。返回值包括 `action`、`text`、`reason`、`knowledgeGap`、`shouldSend`、接受项计数、检索诊断和用量。参考的 `quota` 对应样本的 `quota_exceeded`。消费方可依据 `human` 建立其人工接管状态。

从仓库根目录运行以下命令。新增回答测试 11 项与既有 34 项合计 45 项通过。测试使用合成 FAQ、命中和模型替身。 [回答参考](reference/answer/reference.mjs) · [测试](reference/answer/reference.test.mjs) · [验收日志](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/answer-and-baseline-tests.tap)

~~~sh
base=apps/ai-wechat/qiangqiang-ai-1.5.2/reference
node --test "$base/rules-reference.test.mjs" "$base/retrieval-reference.test.mjs" "$base/queue/reference.test.mjs" "$base/queue/lifecycle/reference.test.mjs" "$base/queue/caller/window-config.test.mjs" "$base/answer/reference.test.mjs"
~~~

## 剩余缺口

- `_answer` 内还有计时、嵌入错误详情、配额计费等诊断路径。Node 实现通过注入的回调保留决策级入口，计时字段、持久化 Token 账本、真实模型错误文本及传输异常形态尚无等价验证。
- 原始 `HistoryStore` 与 `HandoffBoard` 的锁和跨线程交错只得到静态证据。Node 使用进程内状态，生命周期由调用方持有。人工接管的暂停和通知属于调用方，`_follow_up` 的已确认行为是改写结果及维护知识缺口计数。
- FAQ 附件只验证第一个接受项的选择、ID 门控和注入结果。真实附件存储、类型过滤和传输仍待独立复核。模型控制词和提示泄漏规则已用合成输出验证，尚无 Windows 实测来对照模型响应及提示内容的完整字节级结果。
