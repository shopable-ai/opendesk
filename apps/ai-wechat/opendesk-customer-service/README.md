# OpenDesk 微信 AI 客服 MVP

客服窗口沿用 OpenDesk AI 客服示例的原生宿主。合成模式可完整审阅、填写和核验草稿，微信模式当前可读取前台窗口中可见的会话候选和消息行。真实草稿验收以[立项目标](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)为准。

- [reply-decision.mjs](reply-decision.mjs) 优先匹配已配置的规则，再匹配知识条目。唯一匹配返回预批准原文及来源 ID。信息不足、多个匹配项或需要人工处理时返回交接原因。
- [draft-flow.mjs](draft-flow.mjs) 核对唯一的目标私聊、最新来信与草稿状态，写入前复查，写入后独立回读。重复检查的作用域是当前 runner 实例，同一实例会阻止重放写入结果未知的消息。
- [wechat-review.mjs](wechat-review.mjs) 管理本次审阅、分页和写入回执。同一窗口实例只处理每条消息一次，写入或回读不确定时保持待人工确认。关闭进程前先人工核对未确认草稿，重启后的历史去重尚待验证。
- [wechat-hid-observer.mjs](wechat-hid-observer.mjs) 复用 HID 任务的窗口观察、左侧会话列表、右侧历史 OCR 和重叠判定。原图只在内存中使用，运行 JSON 记录分类、条数与停止原因。

## 启动客服窗口

从 Git 仓库根目录使用已经签名的 `dist/OpenDesk.app` 和配套 UI Host。

~~~sh
./examples/ai-customer-support/scripts/run-desktop.sh --wechat-demo
~~~

先查看带本轮标记的来信、FAQ 正文及来源 ID。勾选「我已核对草稿全文和来源」后点「填入草稿」，检查「输入框回读」与建议全文一致。点「重新读取」应显示该来信已处理。需要检查重叠页时，在填写前点「向上读取历史」，展开「可见会话」并核对相同文本的两条消息各有 ID。翻页后重新读取最新来信并审阅。

正式原生窗口验收从相同入口使用 `--verify-wechat-demo`，逐项结果与合成截图保存在启动时打印的 `.runtime/tests/wechat/customer-service-mvp/ui.*`。执行前让出桌面上的并行 HID 验收时段。

## 离线验证

从仓库根目录运行 Node 回归测试。

~~~sh
node --test tests/wechat/customer-service-*.test.mjs
~~~

跨包验收使用 Node.js 24，从仓库根目录运行以下命令。

~~~sh
node --test tests/wechat/customer-service-draft-integration.test.mjs
~~~

组合测试向同一草稿运行器传入会话 ID、消息 ID 和来信原文。普通规则未匹配时，测试注入 FAQ 决策并用既有候选审查核对引用。带日志的复跑命令和逐场景结果见[离线验收报告](../../../docs/quality/wechat/qiangqiang-draft-integration.md)。

本机已有 OpenDesk 开发包时，从仓库根目录运行同一份模块的模拟测试。

~~~sh
./dist/development/OpenDesk.app/Contents/MacOS/opendesk ai run tests/wechat/customer-service-opendesk-smoke.mjs --timeout 30s
~~~

预期脚本输出包含 `drafted: true`、`duplicateBlocked: true` 和 `writeCount: 1`。测试使用内存中的模拟微信消息和草稿，输出位置由命令结果的 `result.artifacts.stdoutPath` 给出。维护者记录保存在 `.runtime/tests/wechat/customer-service-mvp/`。

## 真实微信接续

准备一个已登录、可手动进入的受控私聊，在本机的私有 JSON 文件填写该会话显示名。待写能力接通时，`rules` 和 `knowledge` 使用既有 `{id, phrases, reply}` 格式，只提供操作者已批准的原文。

~~~json
{"conversationName":"客服测试私聊","rules":[],"knowledge":[]}
~~~

当前仓库需含 HID 并行任务的 `examples/esp32-usb-hid/wechat/` 模块。由操作者打开目标私聊，将微信保持在前台，在客服浮窗点「重新读取」。启动命令从仓库根目录运行。

~~~sh
./examples/ai-customer-support/scripts/run-desktop.sh --wechat .runtime/tests/wechat/customer-service-mvp/local-config.json
~~~

从指定会话取得首屏后，在微信消息区手动向上滚动，然后点「读取上滚后的历史」。客服窗口复查前台、窗口和可见会话候选。只有两页具有唯一重叠且位移一致时才合并候选行。重叠不明时显示当前页，消息实例和两端边界保留未知。回到最新页后点「重新读取」重置分页基线。

微信 4.2.1 上的 HID 观察当前无法证明账号和私聊身份、最新边界、消息实例与完整输入框值。微信模式因此在审阅和写入前停止，窗口保留可读的候选行及原因。真机程序发送次数为 0，草稿闭环、跨页合并和恢复仍待同一受控私聊验证。

接入已验证的写入能力时，`driver.observe()` 应返回前台窗口、账号、私聊匹配、当前私聊 ID、消息实例、最新边界和完整 `draftText`。`driver.writeDraft(expected, text)` 在输入边界重新核对 `expected` 中的窗口、账号、私聊、来信 ID 和原文、原输入框。只有证明未写入时才返回 `stale`，已经执行的写入返回 `written` 等待新观察核验，其余结果交人工。`driver.scrollHistory(target)` 在滚动前校验同一绑定，返回带消息实例与历史边界的当前页。客服界面只提交审阅 ID，候选正文和来源由宿主保管。
