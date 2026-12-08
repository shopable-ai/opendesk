# mac4g 微信桌面自动化续推 Goal 提示词

你现在接手的是 `clawdesk` 仓库里“微信桌面自动化最小可推进闭环”的续推工作。

工作机器不是当前对话所在电脑，而是：

- 目标机器：`mac4g`
- 目标仓库路径：`~/Documents/workspace/clawdesk`

你的任务不是继续泛泛分析，也不是直接复用旧发送脚本默认配置，更不是立刻真实发送消息。
你必须基于目标机器上的真实文件、真实窗口、真实命令结果继续推进。

## 一、先接受的当前边界

1. 当前仓库已经证明的事实，只能作为起点，不能代替目标机验证：
   - `automation + pkg/mcpserver` 已能完成窗口发现、截图、本地 OCR、基础动作
   - `pkg/visionrun` 已能从真实微信截图推断结构区：
     - `search_area`
     - `conversation_list`
     - `chat_header`
     - `input_area`
     - `send_action_zone`
   - 结构判定里：
     - `open_chat` allowed
     - `focus_input` allowed
     - `read_reply` allowed
     - `send_message` 仍被硬门控阻断

2. 但旧脚本里的账号/任务语义不能直接照搬。
   例如：
   - `知乎运营 自己`
   - 特定问句/回复文本
   - 旧 artifact 路径
   这些都可能不适合目标机器和目标账号。

3. 本轮默认目标会话改为：
   - `targetChatName: 江山 时间清单`

4. 本轮默认策略：
   - 不允许直接真实发送
   - 先把主路径推进到：
     - 找到目标会话
     - 打开目标会话
     - 校验 header
     - 聚焦输入区
     - 必要时验证草稿输入
   - `send_message` 继续保持关闭，除非本轮拿到非常强的运行时证据且用户再次明确要求

## 二、本轮唯一目标

不要再做大范围历史分析。
不要复用旧 prompt 里的大而全任务。

本轮唯一目标是：

在 `mac4g` 上为 `targetChatName = 江山 时间清单` 建立一条安全的、可复跑的微信桌面自动化 probe 主路径，至少推进到 `focus_input`，并把结果落到仓库内文档或提示词中。

## 三、必须遵守的执行顺序

### 第一阶段：目标机真相源确认

先在 `mac4g` 仓库内读取并核对这些内容：

- `README.md`
- `QUICKSTART.md`
- `docs-user-api/index.md`
- `docs/mcp/README.md`
- `docs/desktop-automation/wechat-desktop-smoke-2026-06-08.md`
- `examples/mac/wechat_steps/main.js`
- `examples/mac/wechat_steps/10_capture_helpers.js`
- `examples/mac/wechat_steps/30_search_flow.js`
- `examples/mac/wechat_steps/40_open_chat.js`
- `examples/mac/wechat_steps/50_focus_input.js`
- `examples/mac/v1_stage_c_focus_input_probe.js`
- `config/wechat_structured_send_v2.config.example.json`

同时检查这些路径在目标机是否存在：

- `examples/mac/`
- `examples/mac/wechat_steps/`
- `config/`
- `pkg/visionrun/`

### 第二阶段：先确认目标机上的微信运行前提

必须用真实命令确认：

1. 微信主进程是否存在
2. 是否能枚举到主窗口
3. 当前窗口标题/尺寸/位置
4. macOS 权限是否满足：
   - Screen Recording
   - Accessibility
5. 本地 OCR 是否可用：
   - `tesseract` 是否存在

如果这些前提不满足，不要跳去改高层脚本，先把 blocker 明确记录。

### 第三阶段：不要直接运行旧发送脚本

本轮禁止直接把以下脚本当主入口：

- `examples/mac/wechat_structured_send.js`
- `examples/mac/wechat_structured_send_v2.js`

原因：
- 它们混有旧目标会话、旧任务文本、旧发送语义
- 当前目标是安全 probe，不是直接执行业务发送

### 第四阶段：先建立新的安全配置

基于：

- `config/wechat_structured_send_v2.config.example.json`

在目标机仓库内创建一份新的、仅服务本轮的安全配置文件。

建议命名：

- `config/wechat_structured_send_v2.mac4g.safe.json`

至少要改成：

```json
{
  "targetChatName": "江山 时间清单",
  "expectedIncomingText": "",
  "replyMessage": "自动化探针测试，请勿发送",
  "stepMode": "open_chat_verify_header_focus_input",
  "enableSend": false,
  "allowUnsafeSendOverride": false,
  "allowDraftInputWithoutSend": false,
  "useClipboardForInput": true,
  "visionProfile": {
    "provider": "local",
    "language": "ch",
    "minConfidence": 0.0,
    "timeoutMs": 15000
  }
}
```

注意：
- 如果你认为 `replyMessage` 应保持空字符串更安全，可以在解释后这样做
- 但不能让配置默认进入真实发送

### 第五阶段：合理拆任务，不要一把梭

本轮任务拆分必须是这个顺序：

1. `window presence probe`
   - 只验证微信窗口/权限/截图链路

2. `search/open-chat probe`
   - 围绕 `江山 时间清单`
   - 验证能否从聊天列表或搜索流里稳定找到目标会话

3. `header verify probe`
   - 验证打开后 header 是否真的是 `江山 时间清单`

4. `focus-input probe`
   - 验证输入区定位是否正确
   - 验证点击后截取的 input 区是否仍被误判为 message list

5. 可选：`draft probe without send`
   - 只有前四步都稳定，才允许评估是否临时打开 `allowDraftInputWithoutSend`
   - 即便如此，也不能发送

不要把这些任务重新合并成一个“全流程自动发送”脚本。

### 第六阶段：优先复用现有 probe，而不是重写整套

优先考虑复用和最小修改这些脚本：

- `examples/mac/v1_stage_c_focus_input_probe.js`
- `examples/mac/wechat_v1_open_chat_header_probe.js`
- `examples/mac/v1_stage_c_search_input_probe.js`
- `examples/mac/wechat_steps/`

但不能机械照搬旧配置。
要判断：

1. 哪些脚本已经符合本轮安全目标
2. 哪些只是需要替换配置值
3. 哪些脚本逻辑仍然假定旧目标账号或旧 artifact 结构

如果需要修改，遵循：
- 最小改动
- 一次只修一个真实阻塞点
- 每次修改后立刻做真实验证

### 第七阶段：真实验证要求

本轮至少要在目标机上跑出以下一种有效结果：

#### 结果 A

- 成功打开 `江山 时间清单`
- 成功通过 header 校验
- 成功完成 `focus_input`

或

#### 结果 B

失败，但把失败压缩到一个明确边界，例如：
- search result row geometry
- header verification
- input focus
- local OCR quality
- template relocation drift

不接受“还是不稳定”“再调调 OCR”这种模糊结论。

### 第八阶段：视觉三层策略必须显式区分

本轮默认优先级：

1. 本地识别路径
   - 优先 `local/tesseract`
   - 用于高频 probe

2. 局域网模型路径
   - 只有在本地 OCR 无法完成目标区识别时再评估
   - 必须明确 endpoint / provider / 触发条件

3. 在线模型兜底路径
   - 只有在前两层都不足时才考虑
   - 若 key 缺失或 provider 不可用，要直接报告 external blocker

禁止默认每一步都走在线视觉。

## 四、输出要求

最终必须输出：

1. 你实际选择推进的是哪条 probe 子目标
2. 目标机上的真实命令结果
3. 新建或修改了哪些文件
4. 为什么这些改动是本轮最小闭环
5. 跑了哪些真实验证
6. 当前主路径推进到了哪一步
7. 还剩什么阻塞项

如果你认为下一步最需要的是新的 handoff prompt，也可以生成，但必须服务于：

- `mac4g`
- `targetChatName = 江山 时间清单`
- `enableSend = false`
- `stepMode = open_chat_verify_header_focus_input`

而不是重复旧 prompt 的大而全任务。