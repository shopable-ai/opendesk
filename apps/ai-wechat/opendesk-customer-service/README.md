# OpenDesk 微信 AI 客服 MVP

回复决策与草稿流程已实现，当前可使用模拟私聊验证。真实微信接入仍待验证，完成条件以[立项目标](../../../docs/plans/2026-12-06-wechat-customer-service-mvp.md)为准。

- [reply-decision.mjs](reply-decision.mjs) 优先匹配已配置的规则，再匹配知识条目。唯一匹配返回预批准原文及来源 ID。信息不足、多个匹配项或需要人工处理时返回交接原因。
- [draft-flow.mjs](draft-flow.mjs) 核对唯一的目标私聊、最新来信与草稿状态，写入前复查，写入后独立回读。重复检查的作用域是当前 runner 实例，同一实例会阻止重放写入结果未知的消息。

## 离线验证

从仓库根目录运行 Node 回归测试。

~~~sh
node --test tests/wechat/customer-service-reply-decision.test.mjs tests/wechat/customer-service-draft-flow.test.mjs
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

在已登录的 macOS 微信中准备一个受控私聊。先确认当前版本能可靠识别会话、最新来信和完整草稿，再实现该会话的桌面 adapter。验收要从实际输入框重新读取草稿全文并与候选回复比对，随后由操作者决定是否发送。
