# Voice Input Receiver 验收

所有命令从仓库根运行。Node 纯逻辑用例单独验证协议、进程内状态与语音缓存。Go 用例验证原生模块和版本对齐。

~~~sh
node --test tests/voice-input-receiver/*.test.js
go test -race ./internal/voiceinputingress ./pkg/runtimeversion
./dist/opendesk -script tests/runtime-api/accessibility.js -console-mode script
~~~

准备两份独立 TextEdit 测试文稿，记录目标初始文字、插入光标和旁边文稿在编辑器中的初始文字。正文使用合成测试数据。检查同一入口的辅助功能权限，然后运行正式接收器：

~~~sh
./dist/opendesk permissions status --json --feature ui-automation
./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
~~~

启用本机连接并点击「复制连接配置」。在仓库根保存为私有文件，勿打印或提交：

~~~sh
mkdir -p .runtime/tests/voice-input-receiver
(umask 077; pbpaste > .runtime/tests/voice-input-receiver/session.private.json)
chmod 600 .runtime/tests/voice-input-receiver/session.private.json
~~~

先验证未绑定只进入进程内缓存，再绑定精确窗口。以下命令假定这是一个新会话，`held` 使用序号 1。报告文件要求此前不存在。

~~~sh
python3 tests/voice-input-receiver/tools/simulator/simulator.py held --config .runtime/tests/voice-input-receiver/session.private.json
python3 tests/voice-input-receiver/tools/simulator/simulator.py basic --sequence 2 --config .runtime/tests/voice-input-receiver/session.private.json --report .runtime/tests/voice-input-receiver/basic.json
~~~

在 TextEdit 实窗逐字核对 `expectedInsertion` 已准确插在初始光标处，且原文及另一份文稿保留。HTTP 校验覆盖原 ID 重传、冲突、乱序、错误授权、丢回执后的查询和重传。暂停后使用 `reject --sequence 20 --status 503 --code PAUSED`，恢复并关闭接收器面板后使用 `send --sequence 20`，对比实际文稿。R2 在设置非空选区前先用托盘清空已有未绑定缓存；此时 `send --sequence 21` 应返回 RECEIVED，目标文字不变。若保留不同范围的旧缓存，应验证 `reject --sequence 21 --status 409 --code SCOPE_MISMATCH`，旧缓存不变。用托盘退出后运行 `closed`；每条命令均带私有 `--config` 路径。原生截图、窗口回读和 HTTP 报告统一放在 `.runtime/tests/voice-input-receiver/`。
