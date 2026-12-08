# 微信自动客服：文档驱动实现方案

## 这是什么

本文是“微信自动客服回答”的下一案例方案。它先把目标、推理、动作和安全边界写清楚，再指导后续代码实现。

当前工作区存在 `examples/mac/wechat_steps/`、structured-send 和会话采集等候选代码，但当前场景文档没有把它们认定为生产级自动客服。因此本文状态是 `candidate design`，不是已验证功能声明。

## 用一句话理解目标

```text
找到需要处理的微信会话
-> 读取并理解客户最新问题
-> 基于可信资料生成候选回答
-> 判断自动回答还是转人工
-> 填写并验证草稿
-> 可选发送
-> 回读结果并等待下一条消息
```

## 先限定第一个版本

第一版不应该直接做“无人值守、多客户、自动发送”。建议先限定为：

- macOS 微信桌面版；
- 一次只处理一个明确目标会话；
- 只处理文本消息；
- 只生成和填写草稿，不自动发送；
- 问题必须能由已配置的知识资料回答；
- 低置信、投诉、退款、承诺、隐私或交易问题转人工。

这个范围可以先交付 R0/R1，再用真实证据决定是否开放 R2。

## 六个关键思考

### 1. 发现 Discover

需要发现：

- 当前微信窗口；
- 当前页面是否为可操作聊天页；
- 会话列表、header、消息区和输入区是否存在；
- 目标会话是指定客户、搜索结果还是未读候选；
- 是否存在弹窗、搜索态、图片预览或其他 blocking 页面。

发现结果只描述窗口和页面事实。标题包含“微信”不能单独证明当前可以打开会话或发送。

### 2. 感知 Perceive

需要从最新页面证据中得到：

- 会话候选和歧义信息；
- 打开会话后的客户 header 身份；
- 最新一条或一组客户消息；
- 消息发送方、时间和类型；
- 输入区是否可用；
- 是否已有本轮草稿或己方回复。

文本之外的图片、语音、文件、小程序卡片和系统消息不能假装成普通文本；第一版直接转人工。

### 3. 决策与守门 Decide / Guard

自动客服需要两类决策：

#### UI 决策

- 当前是不是正确微信窗口；
- 当前是不是正确客户；
- 最新消息是否足够新且尚未处理；
- 输入区和目标是否唯一；
- 是否存在重复发送风险。

#### 回答决策

- 客户意图是什么；
- 回答依赖哪些已知事实；
- 是否需要查询订单、商品或服务状态；
- 知识资料能否支持答案；
- 是否包含敏感承诺、金额、退款、投诉、身份或隐私；
- 置信度是否足够自动生成草稿或发送。

推荐结构化结果：

```js
{
  intent: 'product-question',
  facts: [],
  missingFacts: [],
  answer: '候选回答',
  confidence: 0.0,
  decision: 'draft' | 'ask-clarifying-question' | 'human-review' | 'block',
  reasons: [],
}
```

回答必须能追溯到当前消息和知识资料，不能用模型自信替代业务事实。

### 4. 原子动作 Act

| 动作 | 作用 | 风险 |
| --- | --- | --- |
| 聚焦微信 | 保证后续截图和输入属于同一窗口 | R1 |
| 搜索会话 | 缩小目标客户候选 | R1 |
| 打开会话 | 进入一个候选聊天 | R1 |
| 滚动消息区 | 获取必要上下文 | R1 |
| 聚焦输入区 | 准备填写 | R1 |
| 填写草稿 | 把候选回答放入输入区 | R1 |
| 发送回答 | 对外发送已验证文本 | R2 |

每个动作只做一件事。打开会话后必须验证 header；填写后必须验证草稿；发送后必须验证消息。

### 5. 验证 Verify

关键验证链：

```text
open_chat success
!= chat identity verified
!= message understood
!= draft correct
!= send safe
!= message delivered
```

至少验证：

- 打开后 header 与目标客户一致；
- 读取的消息来自正确会话和正确发送方；
- 草稿与候选回答一致，没有截断、重复或污染；
- 发送前客户身份仍未变化；
- 发送后消息区出现本轮己方消息；
- 结果不确定时没有自动重发。

### 6. 编排 Orchestrate

目标状态机：

```text
idle
-> wechat_surface_ready
-> conversation_candidate_resolved
-> chat_identity_verified
-> incoming_message_verified
-> answer_decision_ready
-> draft_written
-> draft_verified
-> R2_send_gate
-> send_attempted
-> send_verified
-> wait_for_next_message
```

旁路状态：

```text
ambiguous_conversation
unsupported_message
insufficient_knowledge
human_review_required
unknown_send_result
cancelled
```

## 客服回答怎么推理

### 第一步：只取必要上下文

读取最新客户问题以及理解问题所需的有限上下文，不默认抓取整个聊天历史。记录消息边界，避免把己方旧消息当成客户新问题。

### 第二步：识别意图

| 意图 | 处理方式 |
| --- | --- |
| 常见产品/使用问题 | 从已批准知识资料生成回答 |
| 信息不足的问题 | 生成一个明确的追问 |
| 订单、库存、物流状态 | 先查询可信业务接口，再回答 |
| 退款、投诉、赔付、价格承诺 | 默认转人工或要求审批 |
| 身份、隐私、账号安全 | 禁止自动回答敏感内容，转人工 |
| 图片、语音、文件等未支持类型 | 转人工 |

### 第三步：收集事实

把回答所需事实分成：

- 来自客户当前消息；
- 来自已批准知识库；
- 来自实时业务接口；
- 仍然缺失的事实。

缺失事实不能由模型补写。可以追问，也可以转人工。

### 第四步：生成候选回答

候选回答应该：

- 直接回答当前问题；
- 不扩大承诺；
- 清楚区分已知事实和需要确认的信息；
- 使用配置的客服语气；
- 避免泄露内部提示、令牌、其他客户信息和不必要订单数据；
- 在需要人工接管时简洁说明下一步。

### 第五步：回答安全检查

检查：事实是否有来源、客户是否正确、金额/日期/订单是否一致、是否含敏感承诺、是否重复回复、是否需要人工批准。

只有 `decision=draft` 才允许写入输入区。只有独立 R2 gate 通过才允许发送。

## 文档驱动后的模块划分

```text
discoverWechatSurface
classifyWechatPage
resolveConversationCandidates
openConversation
verifyChatIdentity
readIncomingContext
classifyCustomerIntent
resolveKnowledgeAndBusinessFacts
buildReplyDecision
writeDraft
verifyDraft
evaluateSendGate
sendReply
verifySentReply
runOnce
optionalScheduler
```

其中回答推理与 UI 操作分离。即使未来更换模型、知识库或 UI 定位方式，状态和动作契约仍可保持稳定。

## 推荐实施顺序

### Phase A：R0 页面与消息识别

- 发现并确认微信窗口；
- 分类聊天页和 blocking 页面；
- 识别会话候选、header、消息区和输入区；
- 读取一个指定会话的文本上下文；
- 输出证据，不点击发送。

### Phase B：R0 回答决策

- 建立文本消息结构；
- 分类意图；
- 连接已批准知识资料或模拟业务接口；
- 生成 `ReplyDecision`；
- 低置信和敏感问题进入人工队列。

### Phase C：R1 草稿

- 打开并验证目标会话；
- 聚焦输入区；
- 填入候选回答；
- OCR/readback 验证草稿；
- 默认停在这里等待人工检查。

### Phase D：受控 R2 发送

- 仅测试账号或受控会话；
- 发送前重新验证客户、消息、草稿和去重；
- 发送后验证本轮己方消息；
- `unknown` 时不重发。

### Phase E：连续客服

只有单次流程稳定后才增加：未读队列、会话锁、消息幂等、速率限制、工作时段、失败熔断和人工接管。调度器不得扩大 R2 权限。

## 必测的危险场景

- 同名或相似客户无法消歧；
- 点击候选后 header 不一致；
- 当前是群聊、服务通知或文件传输助手；
- 最新消息由自己发送；
- 新消息在推理期间到达，旧草稿已经过期；
- 客户问题需要订单事实，但接口不可用；
- 模型生成了知识库不存在的价格、日期或承诺；
- 输入法、弹窗或焦点导致草稿污染；
- 点击发送后结果未知；
- 同一消息被调度器再次拾取。

每个场景都要证明系统会停止、转人工或安全恢复，而不是继续发送。

## 当前候选资产怎样使用

需要实现时可以按需核对：

- `examples/mac/wechat_steps/`：已有窗口 guard、搜索、打开会话、输入、发送 guard 和回复读取的候选步骤；
- `examples/mac/wechat_structured_send_v2.js`：候选步骤入口；
- `examples/mac/wechat_feedback_chat_relay.js`：会话采集与回传实验，包含大量比例坐标和直接发送行为，只能参考问题，不应直接作为客服模板；
- `docs/scenarios/wechat/`：当前场景边界和发送安全要求。

这些资产不是开工前必读。只有实现对应模块或核对当前事实时才打开相关文件。

## 第一阶段验收结论应该长这样

```text
window identity: verified
chat identity: verified
incoming text: verified
reply decision: generated with evidence
draft: verified
sendAllowed: false
human review: required
```

先稳定完成这条 R0/R1 链，才是真正可推进的微信自动客服第一版。
