# 强强 AI 1.5.2 主程序静态反编译

## 样本与技术栈

| 输入 | SHA-256 |
| --- | --- |
| 安装包 `qiangqiang-ai-1.5.2-setup.exe` | `9dcc8ebf7ef44d3e5fc9d0f81fd88f0089a530f6ba261b11d94a5f9b9cd81241` |
| 解包文件 `qiangqiang-ai.exe` | `dc014b5ca2b9ecea0e461ee728cc4959fad46709ba5d0fe8f0a086a5a723555e` |

已用 7-Zip 从仓库里的 NSIS 安装包重新流式提取 `qiangqiang-ai.exe`，其哈希与前序分析样本一致。主程序是 Windows x64 PE，直接导入 `python313.dll`，安装包随附 PySide6 和 Qt 6。Nuitka 的模块加载表与常量记录中可枚举 184 个 `wxmonitor` 模块或包。见[前序安装包报告](../../../.runtime/analysis/qiangqiang-1.5.2.yrAd6n/static-analysis.md)和[模块清单](../../../.runtime/analysis/qiangqiang-1.5.2.yrAd6n/wxmonitor-modules.txt)。

Windows 原生组件 `runtime/qt6_render_cache.dat` 和 `runtime/qt6_codec_ext.dat` 经 PE 检查分别对应 `rsweixin.dll` 和 `mp_patch.dll`。主程序常量表里有 `RsWeixinAdapter._on_event` 与 `send_text`。前序静态检查显示原生组件采用进程级微信集成，配套说明指定 Windows 微信 4.2.0.9。前序未发现有文档的客服 SDK、CLI 或可直接复用的公共调用契约。独立调用和兼容范围未验证。见[安装说明](../安装教程-必读.txt)和[前序安装包报告](../../../.runtime/analysis/qiangqiang-1.5.2.yrAd6n/static-analysis.md)。

## 消息到 AI 回复

首选镜像基址为 `0x140000000`。下文使用 RVA。根据 Nuitka 模块初始化中的函数构造器调用，将入口指针与限定名绑定。用 PE `.pdata` 校验函数范围，再交叉读取 Capstone 指令与 Ghidra 12.2 伪 C。`wxmonitor.bot` 与 `wxmonitor.ai.service` 的模块加载表行分别是 `0x2e18860`、`0x2e18760`。当前归档复核解码了两个模块的 1,271 和 301 个常量槽。见[函数注册指令](../../../.runtime/analysis/qiangqiang-1.5.2-archive.nC41Ne/registration.txt)。

| 主程序函数 | 入口 RVA | 名称绑定的构造器调用 RVA | 已从函数体复核的路径 |
| --- | --- | --- | --- |
| `Bot._process_message` | `0x15e3f70` | `0x16038af` | 在 `0x15e45a4` 查找 `match`。另有 `_match_ai_rules` 调用（`0x15e660c–0x15e6629`）。规则动作路径读取 `notify_only`（`0x15e7a01`），可调用 `_run_actions`（`0x15e8cdd–0x15e8cfa`）。存在带“规则未命中”原因的 AI 入队路径（`0x15e83f2–0x15e841d`）。 |
| `Bot._enqueue_ai` | `0x1590030` | `0x1606077` | 取得消息的 `conversation_id`、`sender_wxid` 和 `is_group`（`0x15903bf–0x1590464`），由 `wxmonitor.ai.history.history_key` 生成键，再调用 `_ai_queue.submit(key, message)`（`0x15904eb–0x159053b`）。 |
| `AIReplyService.reply` | `0x141d520` | `0x1438747` | 先调用 `_answer`（`0x141d65b–0x141d694`）。`inquiry` 为真时计算同样的历史键，把回答结果和去除首尾空白的用户文本交给 `_follow_up`，正常完成后返回原结果（`0x141d6a5`、`0x141d8f8` 起）。 |
| `AIReplyService._answer` | `0x1428dc0` | `0x1438904` | 查找 `_retriever.search`（`0x142ad2e–0x142ad66`），以 `top_k`、`min_score`、`full_scan_max`、`lexical_gate`、`context_radius` 作为关键字参数调用（`0x142aeab–0x142aeb7`），随后读取结果的 `accepted`（`0x142af8e`）和 `hits`（例如 `0x142c232`）。 |
| `wxmonitor.ai.history.history_key` | `0x1387730` | `0x1391e7e` | 私聊取非空 `conversation_id`，为空则用 `sender_id`。群聊按 `group:{conversation_id}:{sender_id}` 隔离同一群中的不同发送者，发送者为空时用 `?`（`0x138780c`、`0x1387840`）。 |

普通规则先产生动作，专用 AI 规则补位，通用 AI 回退最后检查托管、群触发与人工接管。队列 worker 合并待处理正文，用同一会话键读取回合历史。知识不足时由 `_follow_up` 根据配置记录缺口、推进连续失败计数并可升级转人工。`Bot._ai_worker` 会先启动接管，再根据 `should_send` 交付动作。见[消息编排与会话键](message-routing-evidence.md)和[回复与转人工](answer-evidence.md)。

## 规则匹配

核心函数 `_text_matches`（`0x29f7ef0`）按如下顺序求值。

~~~text
正文缺省为空串
任一非空排除词命中正文，返回 false
任一必含词在正文中缺失，返回 false
可选词列表有配置时，返回是否有任一非空词命中
其余返回 true
~~~

1. 排除词、必含词、可选词的槽读取分别在 `0x29f7ffe`、`0x29f812e`、`0x29f8184`。子串查找保留大小写、空格和 Unicode 表示。空必含词作为空子串参与匹配，空排除词和空可选词被跳过。
2. `first_keyword_hit`（`0x29fe480`）按配置顺序找首条启用且配置了正向词的候选，检查消息类型、目标与正文。JS 参考覆盖普通文本、由调用方判定目标、无提取正则及无接龙的路径。词表都空时正文判定可通过，但普通关键词选择会跳过该规则。
3. 会话级 `_shield_word_in`（`0x2a026f0`）按斜杠、回车或换行分割配置，去除首尾空白，返回配置顺序中第一个命中的非空词。`_sender_is_listened`（`0x2a01870`）只筛群消息，非空允许列表优先，此时成员判定直接决定是否通过。
4. 普通 `match`（`0x2a05450`）在 `0x2a0b09d` 调用正文判定。它允许无正向词的兜底规则，按配置顺序取首条可构造动作的规则。正则失败进入下一条候选。普通动作的十个构造字段、私聊回复、仅通知，以及图片、语音和接龙的门控和动作细节见[文本动作与媒体分支](text-action-evidence.md)。

证据见[正文伪 C](../../../.runtime/analysis/qiangqiang-1.5.2-business/rules/text_matches.c)和[前序业务报告](../../../.runtime/analysis/qiangqiang-1.5.2-business/report.md)。JavaScript 见[规则实现](reference/rules-reference.mjs)。

## 待处理会话队列

`ConversationQueue.submit`（`0x13e3af0`）拒绝空键或已关闭队列。每个键有独立待处理队列。先尝试合并，成功时在原队尾的文本列表追加新文本、刷新单调时钟入队时间，保留原 payload。`_merge_into_pending`（`0x13e2e80`）要求窗口为正、队列非空，且距队尾时间戳不超过窗口。等于窗口仍可合并，已出队的运行项不参与。构造默认窗口为 0 ms、最多 3 条待处理项、默认 4 个工作线程。超限逐出最早待处理项并报告，派发用在途键去重。

提交与合并的关键指令见 `0x13e40b7–0x13e40f2`、`0x13e523b–0x13e5319` 和 `0x13e3206–0x13e33e9`。应用入口 `Bot._start_ai_queue`（`0x1590d70`）读取配置的 `merge_window_ms`（`0x1591159`）并交给队列（`0x1591223–0x159125b`）。应用默认值 **1,500 ms** 对应配置槽 `0x37e3a18`（`0x136fc21–0x136fc32`），输入取整后限制在 0–10,000 ms，显式 0 关闭合并。见[队列反编译记录](../../../.runtime/analysis/qiangqiang-1.5.2-business/queue/report.md)和[窗口配置实现](reference/queue/caller/window-config.mjs)。

`_dispatch`（`0x13e0c90`）在锁内取队首，释放锁后向池提交，完成回调为同一键继续派发。若池提交抛 `RuntimeError`，清除该键的在途标志，已取出的项不再入队，后续同键提交可恢复派发。`stop`（`0x13dee20`）持锁标记关闭、清空待处理队列，随后请求池取消等待中的任务，已进入运行的任务可以继续。停机与已通过入口检查的提交交错时，晚到项可能留在队列中。静态结论及交错用例见[生命周期反编译记录](../../../.runtime/analysis/qiangqiang-1.5.2-business/queue/lifecycle/report.md)和[队列实现](reference/queue/reference.mjs)。

## FAQ 和文档检索

`Retriever.search`（`0x14075a0`）先去除查询首尾空白，处理空查询、少于两个字符、知识库或向量未就绪。准备好后先取词法分数。可选词法门控开启且无得分时提前返回。文档片段数严格超过 `full_scan_max` 且阈值为正时，从词法分数取前 300 项再做向量评分。其余扫描全部片段，跳过缺少向量的项。

向量分数降序，FAQ 按 `faq_id` 去重，其余按 `chunk_hash` 去重。去重后截断成 `hits`，再用 `score >= min_score` 形成 `accepted`，供后续回答及上下文展开。方法默认 `top_k=5`、`min_score=0.55`、`full_scan_max=8000`、词法门控关闭、上下文半径为 0。应用调用方可传入其他值。

扫描、向量排序与接受集合的关键 RVA 分别包括 `0x1409d85`、`0x140be11–0x140c500`、`0x140c766–0x140c940`。证据见[检索反编译记录](../../../.runtime/analysis/qiangqiang-1.5.2-business/retriever/report.md)和[检索实现](reference/retrieval-reference.mjs)。

词法索引的后续反编译补齐了公式。`bigrams`（`0x1403030`）先将正文转小写，收集连续 `[a-z0-9]+` 词元。再去除 Unicode 空白，以相邻两个码点成对补充词元，过滤两个码点都非字母数字的组合。两步共用去重集合。`BigramIndex.scores`（`0x13fc980`）用倒排索引累加重叠数，得分为 **重叠词元数 ÷ √文档片段的唯一词元数**，无重叠项不进入结果。同分保持扫描顺序。大库词法筛选的顺序受 Python 集合迭代和进程哈希种子影响，单个 Windows 进程的种子未验证。见[词法分析与本地对照](../../../.runtime/analysis/qiangqiang-1.5.2-business/retriever/lexical/report.md)。

查询向量缓存以去空白、转小写的查询为键，默认 256 项和 900 秒 TTL。文档上下文按文档 ID 与片段序号合并相邻范围，FAQ 保留问答证据。配置重载、索引刷新、缓存判定和展开去重的指令及相应合成契约见[检索、缓存与上下文](retrieval-context-evidence.md)。

## 静态证据复核

- 以表中的两个 SHA-256 固定样本。复核指定入口时，在 Ghidra 使用 `VA = 0x140000000 + RVA` 聚焦反编译，同步检查 Capstone 指令和对应模块的名称槽。原始伪 C、反汇编和日志保存在本地 `.runtime/analysis/`。
- 前序五份伪 C 保留在原归档，续研新产生的指令、函数入口、日志和测试结果集中于独立运行目录。见[样本哈希](../../../.runtime/analysis/qiangqiang-1.5.2-completion/sample.sha256)、[Bot 指令复核](../../../.runtime/analysis/qiangqiang-1.5.2-completion/bot/verification.txt)、[答复原始证据](../../../.runtime/analysis/qiangqiang-1.5.2-completion/answer/)和[检索原始证据](../../../.runtime/analysis/qiangqiang-1.5.2-completion/retrieval/)。
- 离线 Node 回归包含固定规则回复、FAQ 建议、连续知识不足转人工、索引不可用四条端到端链路。详细映射及运行命令见[自研接入与验收](implementation-notes.md)。Windows 实机、真实微信收发及完整媒体分发的运行行为仍待验证。
