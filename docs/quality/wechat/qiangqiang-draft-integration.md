# OpenDesk 微信私聊草稿离线验收

2026-12-07，离线阶段通过。需求来自「完善强强 AI 1.5.2 客服业务逆向」的接续交付，验收依据为[工作区目标](../../../apps/ai-wechat/qiangqiang-ai-1.5.2/draft-integration-goal.md)、[自研接入](../../../apps/ai-wechat/qiangqiang-ai-1.5.2/implementation-notes.md)和 [OpenDesk MVP](../../plans/2026-12-06-wechat-customer-service-mvp.md)。本对话未提供原生 Goal 写入和回读工具，完成状态保存在工作区目标文件。

## 工作区和加载来源

- 工作区为 `/Users/a0000/Documents/workspace/clawdesk`。本地 `master` 的 HEAD 和本地 `origin/master` 引用均为 `e95a42addaebca7d95b405655fedd870c443caa0`。本轮未提交、暂存、拉取或推送，远端服务器未查询。
- [OpenDesk 草稿运行器](../../../apps/ai-wechat/opendesk-customer-service/draft-flow.mjs)增加可选的来信绑定和异步后备决策。绑定包含会话 ID、消息 ID 及正文。运行器先走现有回复决策，只有 `no_match` 才进入后备决策。写入前重读，渠道替身在条件写入处重新比较状态。回读再次走独立观察入口。
- 测试在 Node.js `v24.14.0` 中直接导入本地草稿运行器、强强文本回答与检索参考以及客服示例的 `reviewCandidate`。测试用 Node 的解析钩子把后者的本地 `../desktop` 解析到 `desktop.ts`，无需安装预览项目依赖。实际文件 URL 和内容哈希分别保存在[模块加载记录](../../../.runtime/tests/wechat/qiangqiang-draft-integration/module-load.tap)与[来源记录](../../../.runtime/tests/wechat/qiangqiang-draft-integration/provenance.txt)。

本轮变更均保留在工作区。运行器、应用 README 和目标文件是交接时已有的未跟踪文件。

| 状态 | 本轮涉及的文件 |
| --- | --- |
| 已跟踪，有未提交修改 | [.gitignore](../../../.gitignore)、[微信测试 README](../../../tests/wechat/README.md) |
| 既有未跟踪文件，已更新 | [草稿运行器](../../../apps/ai-wechat/opendesk-customer-service/draft-flow.mjs)、[草稿应用 README](../../../apps/ai-wechat/opendesk-customer-service/README.md)、[离线目标](../../../apps/ai-wechat/qiangqiang-ai-1.5.2/draft-integration-goal.md) |
| 本轮新增，未跟踪 | [组合测试](../../../tests/wechat/customer-service-draft-integration.test.mjs)、本报告 |

强强业务参考、OpenDesk 既有回复决策和基线测试也是本轮使用的未跟踪输入。运行证据由 `.runtime/` 忽略。

## 复跑

从仓库根目录运行，先完成两组现有回归，再执行组合验证。

~~~sh
(
  set -e
  out=.runtime/tests/wechat/qiangqiang-draft-integration
  mkdir -p "$out"
  node --test --test-reporter=tap 'apps/ai-wechat/qiangqiang-ai-1.5.2/reference/**/*.test.mjs' > "$out/reference.tap" 2>&1
  node --test --test-reporter=tap tests/wechat/customer-service-draft-flow.test.mjs tests/wechat/customer-service-reply-decision.test.mjs > "$out/opendesk-baseline.tap" 2>&1
  node --test --test-reporter=tap tests/wechat/customer-service-draft-integration.test.mjs > "$out/combined.tap" 2>&1
  NODE_DEBUG=esm node --test --test-reporter=tap tests/wechat/customer-service-draft-integration.test.mjs > "$out/module-load.tap" 2>&1
)
~~~

| 测试 | 结果 | 原始输出 |
| --- | --- | --- |
| 强强合成参考 | 109/109 通过 | [reference.tap](../../../.runtime/tests/wechat/qiangqiang-draft-integration/reference.tap) |
| OpenDesk 既有草稿与回复决策 | 22/22 通过 | [opendesk-baseline.tap](../../../.runtime/tests/wechat/qiangqiang-draft-integration/opendesk-baseline.tap) |
| 单一私聊组合验证 | 22/22 通过 | [combined.tap](../../../.runtime/tests/wechat/qiangqiang-draft-integration/combined.tap) |

## 场景与断言

写入数统计替身草稿状态的实际修改。测试单独统计条件写入调用次数，成功例在写入之后从渠道的新观察读取完整草稿，并逐字符核对正文及会话绑定。用例编号对应 [combined.tap](../../../.runtime/tests/wechat/qiangqiang-draft-integration/combined.tap) 中的测试名。

| 用例 | 结果 | 主要断言 |
| --- | --- | --- |
| I01 唯一获准规则，FAQ 也能回答 | 通过 | `drafted/rule/rule-hours`。检索、嵌入和模型各 0 次，实际写入 1 次，独立回读正文完全相等。 |
| I02 达标 FAQ 草稿 | 通过 | `drafted/knowledge/faq-hours`。候选分数为 1 和 0，阈值 0.55。模型只收到达标 FAQ 的证据 ID 和原文，提示中没有低分答案。实际写入 1 次，独立回读验证多行正文。 |
| I03 追加无依据事实 | 通过 | `handoff/unsupported_claim`，条件写入调用和实际写入均为 0。 |
| I04 换用低分证据 ID | 通过 | `handoff/invalid_evidence_id`，条件写入调用和实际写入均为 0。 |
| I05 分数不足 | 通过 | `handoff/knowledge_insufficient`，登记知识缺口 1 次。达标证据、模型调用和实际写入均为 0。 |
| I06 索引未就绪 | 通过 | `stopped/index_not_ready`。嵌入、模型、知识缺口和实际写入均为 0。 |
| I07 嵌入不可用 | 通过 | `stopped/embedding_unavailable`。嵌入调用 1 次，模型、知识缺口和实际写入均为 0。 |
| I08 明确要求人工客服 | 通过 | `handoff/human_requested`，由文本参考的转人工关键词分支返回。检索、模型和实际写入均为 0。 |
| I09 敏感来信精确命中规则 | 通过 | `handoff/sensitive_message`，沿用 OpenDesk 人工分支。检索、模型和实际写入均为 0。 |
| I10 生成期间切到同名会话 | 通过 | `stopped/conversation_changed`，实际写入 0。 |
| I11 生成期间增加同名候选 | 通过 | `stopped/conversation_ambiguous`，实际写入 0。 |
| I12 生成期间最新消息 ID 变化 | 通过 | `stopped/message_changed`，实际写入 0。 |
| I13 生成期间同 ID 正文变化 | 通过 | `stopped/message_changed`，实际写入 0。 |
| I14 生成期间人工填入草稿 | 通过 | `stopped/existing_draft`，实际写入 0，人工内容完整保留。 |
| I15 前置读取之后、条件写入比较之前人工编辑 | 通过 | `stopped/observation_changed_before_write`，调用条件写入 1 次，实际写入 0，人工内容完整保留。 |
| I16 同来信并发及已核验后重放 | 通过 | 生成中的同键调用返回 `decision_in_progress`，成功回读后的同键调用返回 `duplicate_message`。模型和实际写入各 1 次。 |
| I17 实际写入后抛异常 | 通过 | 首次 `write_outcome_unknown`，重试 `previous_write_unknown`，实际写入累计 1 次。 |
| I18 适配器显式返回未知 | 通过 | 首次 `write_outcome_unknown`，重试 `previous_write_unknown`，实际写入累计 1 次。 |
| I19 回读与草稿差一个空格 | 通过 | 首次 `draft_unverified`，重试 `previous_write_unverified`，实际写入累计 1 次。 |
| I20 切换会话后沿用消息 ID | 通过 | 旧绑定被拒绝。新会话的独立绑定能发起自己的条件写入，并保有独立的未知状态。两会话各实际写入 1 次。 |
| I21 初次观察发现绑定已失效 | 通过 | `stopped/message_changed`，检索、模型和实际写入均为 0。 |
| I22 后备决策抛异常或缺少证据 ID | 通过 | 两者均返回 `decision_unavailable`，同键后续仍能完成转人工，实际写入始终为 0。 |

FAQ 文案沿用客服示例的候选审查契约。离线候选引用一个达标 FAQ ID。审查按中文句末标点、分号和换行拆分，去除分句首尾空白，每个完整分句必须出现在该 FAQ 的答案原文中。渠道回读另按完整字符串比对。分句核验覆盖文字依据，知识版本和当下适用性留待真实环境核验。

## 未运行

| 范围 | 状态 |
| --- | --- |
| 真实微信渠道、macOS OpenDesk 宿主和实机 UI | 未运行，单独验收实际会话标识、来信读取、输入框条件写入与回读。 |
| Windows 主程序、真实模型与嵌入服务、媒体动作 | 未运行，分别进入独立验收。 |

去重和未知写入保护的证据范围是单个运行器实例。模型、向量和渠道观测均使用合成数据。
