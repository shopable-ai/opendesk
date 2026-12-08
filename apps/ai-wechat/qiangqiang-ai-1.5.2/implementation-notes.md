# OpenDesk 自研参考

可以独立实现的客服链路为 **读取已核验的来信 → 规则筛选和知识检索 → 生成带依据的草稿 → 复核会话和来信 → 填入并回读草稿 → 人工决定是否发送**。现有 OpenDesk 示例有待答轮次识别、知识查询、引用核验和人工审核。单一 macOS 私聊的草稿交付目标详见 [微信 AI 客服 MVP](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)。

## 三项可复用业务决策

| 决策 | 接入位置与输入要求 | 优先覆盖的用例 |
| --- | --- | --- |
| 关键词规则 | 在 `inspectKnowledge` 的候选阶段加入排除词、必含词和可选词。沿用已有的精确命中和异答案冲突判定。群聊发送者过滤依赖稳定的发送者 ID 和群聊标记。见 [knowledge.ts](../../../examples/ai-customer-support/src/domain/knowledge.ts#L22)。 | 排除词否决正向命中。两条合格规则按配置顺序取首条。无正向词的规则跳过普通关键词选择。相似候选冲突时进入澄清。 |
| 同会话消息合并 | 在 `askAI` 形成待答问题前接入。以已核验的会话绑定作为队列键，以各条消息 ID 保持去重。现有示例聚合最近一条客服消息后的待答轮次，并限制为 8 条、3,800 UTF-16 码元。见 [native-demo.js](../../../examples/ai-customer-support/native-demo.js#L439)。 | 等于窗口时合并。更新队尾时间后，下一条相对于新时间计算。不同会话隔离。已在生成的任务保持原轮次。超容量可观测。 |
| 知识召回与排序 | 在配置的 Query 服务生成 `locked_hits` 前完成词法缩减、向量排序、去重与接受阈值。保留 OpenDesk 的项目、请求、来源绑定和人工审核。见 [local-query.py](../../../examples/ai-customer-support/scripts/local-query.py#L146)、[query-api-adapter.js](../../../examples/ai-customer-support/desktop/query-api-adapter.js#L110)、[ai.ts](../../../examples/ai-customer-support/src/domain/ai.ts#L44)。 | 索引未就绪、指纹不一致或无达标候选时显式报告。FAQ 按 ID 去重，文档片段按哈希去重。低分候选可供诊断，接受集合供后续形成回答证据。 |

OpenDesk 现有 350 ms 静默期与 1,200 ms 上限用于等待待答轮次稳定。强强队列的合并窗口用于决定是否追加到待处理队尾，直接构造默认为 0 ms，应用配置默认为 1,500 ms。接入时分别定义这两个时间条件。群聊可用已核验的群会话和发送者组合建键。向量的 0.55 来自强强方法默认值，OpenDesk 的关键词计分保有独立量纲。见 [state.tsx](../../../examples/ai-customer-support/src/state.tsx#L824) 和 [knowledge.ts](../../../examples/ai-customer-support/src/domain/knowledge.ts#L22)。

## 渠道与草稿验收

把渠道适配器放在业务逻辑之外，让规则、队列和检索都接受合成消息。微信私聊首版按 MVP 先核对会话身份和最新来信，再生成、写入和回读文本草稿。生成期间的新来信、同名歧义、知识不足和人工接管都用合成场景验证，并单独以受控会话验证真实读取和回读。企业客服场景可按取得授权的渠道接口实现同一适配器边界。见 [微信 AI 客服 MVP](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)和 [OpenDesk AI 客服示例](../../../examples/ai-customer-support/README.md)。

## 组合入口和端到端验收

`createTextSupport` 接受规范化消息，经 `matchTextActions` 决定普通回复，通过专用规则适配器返回单个候选动作，或把兜底消息交给原有生命周期队列。调用方提供同一会话的规则配置、托管状态及已核验的消息和发送者标识。`searchKnowledge` 复用分词、向量排序、查询向量缓存和文档展开，可接入现有 Query 服务的检索阶段。`answerText` 每个服务实例复用一个 `createAnswerState()`，按会话键保留回合和连续知识不足次数。`onDecision` 的文本动作可作为草稿候选，仍由现有 `reviewCandidate` 验证引用。`onHandoff` 可作为待人工处理事件。见[消息编排](reference/customer-support-reference.mjs)、[组合检索](reference/retrieval-context/reference.mjs)、[回答服务](reference/answer/reference.mjs)和[草稿复核入口](../../../examples/ai-customer-support/src/domain/ai.ts#L44)。

| 合成场景 | 验收结果 | 对应静态证据 |
| --- | --- | --- |
| 私聊询问人工服务时间，普通规则配置私聊池和 750 ms 延时 | 返回原来信绑定的文本动作和 0.75 秒延时，AI worker 没有启动。 | 普通规则 `0x2a05450`、动作构造 `0x2a0d35e`、私聊延时 `0x286cd90`。 |
| 合成退款 FAQ，查询与文档向量同向 | FAQ 命中达标，问答证据进入提示。模型替身回传 FAQ 文本并形成文本动作，用户与助手回合以同一会话键保存。 | 阈值 `0x140c766–0x140c940`、服务接受集合读取 `0x142af8e`、交付 `0x15e92b0`。 |
| 连续两次询问演示包裹寄月球，向量正交，配置两次转人工且话术为空 | 记录两次知识缺口，第二次产生人工接管事件，无客户文本。活动接管阻断同一键后续入队。 | `_follow_up` `0x141faa0`、启动接管 `0x156a46e`、回退接管门控 `0x155952f–0x1559543`。 |
| 知识索引指纹未建立 | 停在检索未配置分支，无模型调用、缺口登记、人工接管或文本动作。 | `Retriever.search` `0x14075a0`、`AIReplyService._answer` `0x1428dc0`。 |

模拟线程池、模型、向量和接管存储用于控制输入与断言。FAQ 测试使用本地词法和向量排序及组装后的真实提示构造。真实渠道、Windows 宿主和媒体发送仍需独立运行验证。见[合成场景源码](reference/customer-support-reference.test.mjs)和[复跑命令与日志](README.md)。
