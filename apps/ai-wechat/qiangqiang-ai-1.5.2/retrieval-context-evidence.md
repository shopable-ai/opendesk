# 强强 AI 1.5.2 查询缓存与检索上下文

以下地址均为 RVA，主程序首选镜像基址为 `0x140000000`。本轮只读取本地 PE 并运行合成 Node 测试。工作区基线为 `master` 的 `e95a42addaebca7d95b405655fedd870c443caa0`。 [原始静态校验](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/verification.log)

| 样本 | SHA-256 |
| --- | --- |
| `qiangqiang-ai-1.5.2-setup.exe` | `9dcc8ebf7ef44d3e5fc9d0f81fd88f0089a530f6ba261b11d94a5f9b9cd81241` |
| `qiangqiang-ai.exe` | `dc014b5ca2b9ecea0e461ee728cc4959fad46709ba5d0fe8f0a086a5a723555e` |
| `python313.dll` | `26026530507a7389e7892ce130e7c1753b32a2df03ec3721d45ad8c1705d40eb` |

## 查询向量缓存

| 样本函数及入口 | 恢复行为 | 可复核指令 RVA |
| --- | --- | --- |
| `Retriever.__init__` `0x1406bc0`、`_QueryVectorCache.__init__` `0x13fac50` | 每个 Retriever 有独立缓存，默认 256 条、900 秒。容量取整后下限为零，TTL 转浮点数。缓存由锁保护，存储使用 `OrderedDict`。 | 构造器注册 `0x1414e91`、`0x1414a90`，常量 `0x1412c9b`、`0x1412cbc`，实例属性写入 `0x1406f0c` 起，字典和锁 `0x13faf08–0x13faf7b`。 |
| `query_cache_key` `0x13eec60` | 先用 `re.sub(r'\s+', '', text or '')` 删除全部 Python Unicode 空白，再转小写。向量供应器接收 search 清除首尾空白后的查询原文。 | 注册 `0x1414808`，正则名和模式 `0x13eed31`、`0x13eed59`，随后取共享 `lower` 槽。 |
| `_QueryVectorCache.get` `0x13fe8c0` | 空键或零容量直接返回空。使用墙钟 `time.time()`，写入年龄严格大于 TTL 时删除，恰好等于仍命中。有效命中移到队尾并返回向量、范数和模型指纹，写入时间保留。 | `0x13febb6` 检查容量，`0x13febec–0x13fec23` 取时间并进入锁路径，`0x13fef12–0x13fef63` 做减法与 `>` 比较。过期查找 `pop` 在 `0x1400162`，命中 `move_to_end` 在 `0x13ff00f`。 |
| `_QueryVectorCache.put` `0x13f7e90`、`clear` `0x13f7310` | 写入和覆盖均更新写入时间并移到队尾。超出容量时逐出最久未使用键。显式清空在锁内清空字典。 | `0x13f81ec–0x13f825c` 构造含时间的项，`0x13f8a5e` 移到队尾，`0x13f8b21–0x13f8c1d` 按容量调用 `popitem(last=False)`。清空注册 `0x1414c4a`，锁和 `clear` 在 `0x13f73d0`、`0x13f748a`。 |
| `Retriever._embed_query_cached` `0x13fb500` | 命中返回 `(vec, norm, fingerprint, 0, True)`，跳过供应器。未命中调用供应器取 `(raw, elapsed, fingerprint)`。有向量时转列表、求范数并缓存。空向量返回 `(None, 0, fingerprint, elapsed, False)`，查询可再次触发供应器。 | 注册 `0x1415150`。键和查找 `0x13fb650–0x13fb6ca`，命中五元组 `0x13fb805` 起。供应器调用 `0x13fbf47` 起，空向量五元组 `0x13fc0c5` 起，转换、范数与写入 `0x13fc610–0x13fc6a0`。 |
| `Retriever.refresh` `0x1400280`、`_signature` `0x13edc30` | 未强制刷新且签名相等时早退。签名由知识库 fingerprint、revision、块数构成。刷新会替换词法索引、文档向量、范数、就绪标志和签名，查询缓存留存在同一实例中。 | 签名字段 `0x13edd05–0x13ede4b`，force 和旧签名检查 `0x1400416`、`0x14012c0` 起，索引状态写入 `0x1400901`、`0x1401b46–0x1402122`。`AIReplyService.build_index` `0x1420e90` 在 `0x1424291–0x142431a` 调 `refresh(force=True)`。 |
| `Retriever.search` `0x14075a0` | 查缓存后才校验向量指纹。实际指纹为空时跳过比较，非空且与快照不同时返回“知识库由其它 Embedding 模型建立，请重建索引”，缓存条目和命中标志保留。空向量返回“Embedding 调用失败”。 | `0x1409e2c` 查找封装，`0x140a052`、`0x140a0d2` 写耗时与命中状态，`0x140a128` 写失败原因，`0x140da22–0x140da65` 比较指纹并写原因。 |

`AIReplyService.reload_config` `0x1419a40` 正常路径只调用历史对象的 `set_max_rounds(config.history_rounds)`，见 `0x1419b0e–0x1419b92`。已恢复的查询条目移除路径包括过期、LRU 和显式 `clear()`。重新构造 Retriever 会创建新缓存。 [入口范围](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/functions.tsv) · [缓存封装指令](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/asm/embed_query_cached.asm) · [索引刷新伪 C](../../../.runtime/analysis/qiangqiang-1.5.2-business/retriever/context/decompile/refresh.annotated.c)

## 查询与命中上下文

| 函数及入口 | 恢复行为 | 可复核指令 RVA |
| --- | --- | --- |
| `needs_context` `0x1402310` | 空正文或 `max_chars <= 0` 返回假。去首尾空白后的正文不超过 `max_chars` 时，匹配 `_ELLIPSIS` 中任意子串。超阈值且长度不超过 30 时检查 `_ANAPHORA`。长度按 Unicode 码点计。 | `0x1402404` 取 strip，`0x140259e–0x14026a0` 比较边界，生成器 `0x13f1a30`、`0x13f20f0`。词表和 30 的绑定在 `0x1414497–0x14144de`。 |
| `build_search_query` `0x1404aa0` | 前文和正文先去首尾空白。前文非空、与正文不同且正文需要上下文时，取前文前 60 个码点，以一个空格连接正文。 | `0x1404b94`、`0x1404c0b` 取 strip，`0x1405026` 比较，`0x14051ea–0x1405224` 拼接，`0x14144f1` 绑定 60。`AIReplyService._answer` 在 `0x142ab47`、`0x142ab8d`、`0x142ac4d` 读取 `last_user`、`retrieval_followup_ttl_s`、`retrieval_followup_max_chars`。 |
| `_merge_spans` `0x13f5b10`、`expand_context` `0x140dd00` | 半径非正时早退，跳过 FAQ 和空文档 ID。对每个命中取闭区间 `[ord - radius, ord + radius]`。同文档按起止点排序，合并重叠或相邻区间。每个合并区间只查询一次，区间内各命中共享文本。 | `0x140de05` 比较半径，`0x140de80` 起过滤，`0x140e5df`、`0x140e647` 减加半径。`0x13f5bf6` 排序，`0x13f60cd–0x13f6136` 判断邻接并更新，`0x140ea04` 取范围。 |
| `KnowledgeStore.chunk_range` `0x13aff10`、`Hit.evidence` `0x13ec450` | SQL 存储按文档 ID 和包含端点的序号范围查块。展开按序号去重和排序，跳过缺号并用换行拼接。文本相等但序号不同的块均保留。区间无记录时保留原上下文。取证据优先使用非空 `context_text`，其次为 `text`。 | `0x13b00e6` 取 `ord BETWEEN ? AND ? ORDER BY ord` 的 SQL 槽，`0x140ead1` 合并字典，生成器 `0x13ee170` 判断区间归属。`0x1410c22` 起构造范围，`0x1411359–0x1411390` 拼接及写入。取证据 `0x13ec500`、`0x13ec54e`。 |
| `Retriever.search` `0x14075a0`、`_chunk_to_hit` `0x13f0bc0` | FAQ 按 FAQ ID、文档按块哈希去重，之后按 top K 截断。分数达阈值的同一对象同时出现在 `hits` 与 `accepted`，展开接收 `accepted`。FAQ 正文由标准问答组成，匹配变体记录在 `matched_text`。 | `0x140be11–0x140c500` 排序、去重与截断，`0x140c766–0x140cbb6` 生成 `accepted`，`0x140ccf3–0x140cd5d` 调上下文展开。FAQ 模板和元数据 `0x13f1096`、`0x13f1200–0x13f1250`，服务在 `0x142fa81` 读 `evidence`。 |

文档区间去重发生在范围和序号层。同一范围的两个命中仍分别保留。服务层决定如何将这些证据放进提示。 [展开机器码](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/asm/expand_context.asm) · [展开伪 C](../../../.runtime/analysis/qiangqiang-1.5.2-business/retriever/context/decompile/expand_context.annotated.c) · [服务侧检索调用](../../../.runtime/analysis/qiangqiang-1.5.2-archive.nC41Ne/asm/answer.asm)

## 参考接口与验证

- `searchKnowledge(query, snapshot, options)` 接收同序的 `chunks`、`vectors`、可选 `norms`、`fingerprint` 和 `vectorReady`。块提供文本及稳定的 `faqId` 或 `chunkHash`，同时接受 `faq_id` 或 `chunk_hash`。文档扩展使用 `doc_id` 和整数 `ord`。FAQ 可传 `question`、`answer` 和变体 `text`，也可直接提供已准备好的正文。 [组合检索入口](reference/retrieval-context/reference.mjs)
- `options.embedQuery(text)` 同步或异步返回 `{ vector, fingerprint, embedMs }`。调用者显式复用 `new QueryVectorCache()`。需要展开时传 `contextRadius` 与 `contextStore.chunkRange(docId, lo, hi)`，后者同步返回由 `[ord, text]` 组成的可迭代值。结果中有 `hits`、`accepted`、`embedMs`、`queryCacheHit`，并按原因附加 `unavailableReason`、`notConfigured` 或 `skippedEmbedding`。
- 组合入口调用现有的 `planRetrieval` 和 `rankRetrievalHits`，并独立导出 `embedQueryCached`、`buildSearchQuery`、`expandContext`、`hitEvidence`、词法与向量函数。词法参考沿用 `bigrams` `0x1403030`、`BigramIndex.build` `0x14055e0`、`BigramIndex.scores` `0x13fc980` 的证据，并复用前序 CPython 集合顺序和 Unicode 表。向量实现沿用 `scaled_dot` `0x13fa2a0`、`norm_of` `0x13ef7a0`、`cosine` `0x13f27b0`。 [旧检索入口](reference/retrieval-reference.mjs) · [词法证据](../../../.runtime/analysis/qiangqiang-1.5.2-business/retriever/lexical/report.md)

从仓库根目录运行。

~~~sh
node --test 'apps/ai-wechat/qiangqiang-ai-1.5.2/reference/retrieval-context/*.test.mjs'
~~~

Node v24.14.0 上，新增参考 25 项、原归档 34 项、移植后的原词法对照 10 项全部通过。静态复核比对了三个模块的 903 个常量槽、41 个 PE 函数范围、20 个入口地址引用及 27,454 条前序指令。原始产物写入 `.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/`。 [新增参考结果](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/portable-tests.tap) · [原归档回归](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/baseline-tests.tap) · [移植词法结果](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/ported-lexical-tests.tap) · [静态复核脚本](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/verify-retrieval.py)

## 未决事项

- 对主程序代码扫描 `_query_cache` 与限定名 `_QueryVectorCache.clear` 的直接槽引用。属性槽只在 Retriever 构造和嵌入读取／写入路径命中，限定名槽的命中为注册和常量取址。通过其他模块槽、对象别名或动态属性间接调用 `clear()` 的情况仍无法由这项扫描确认。Node 参考使用调用者提供的快照及进程内 Map。Windows 锁交错、并发回填、墙钟跳变和 SQLite 事务未动态验证。 [直接引用记录](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/query-cache-slot-xrefs.tsv)
- `buildSearchQuery` 接收调用方选出的上一条有效用户文本。历史 TTL、提示证据组织与回复策略由服务层处理。查询模型的网络故障使用空向量模拟。
- 固定 `hashSeed` 可复现 CPython 的表遍历，默认选择 0。Windows 实际进程的随机密钥未确认。Unicode 表源自本地 CPython 3.13.11 的 Unicode 15.1.0，样本 Windows DLL 为 3.13.17。JavaScript Number 的向量归约与 CPython 浮点归约未做逐位对照。Windows 主程序、原生渠道及实时网络请求均未执行。
