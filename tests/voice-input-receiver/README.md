# Voice Input Receiver · 独立协议模拟器

工作目录：仓库根。工具使用 Python 3 标准库，模拟真实 HTTP 客户端，不依赖 OpenDesk 或 ASR。

```bash
node --test tests/voice-input-receiver/core.test.js tests/voice-input-receiver/voice-buffer.test.js
node --experimental-sqlite --test tests/voice-input-receiver/service.test.js
go test -race ./internal/voiceinputingress
```
第二条需 Node 22.13+（或支持 node:sqlite 的更新版本），是真 SQLite 测试 adapter，不是 OpenDesk Runtime API 测试。第三条为 Go 私有 native seam，不是 LAN/手机资格。R1.1 历史交付仅在 V8 执行纯核心 22 项断言；本次 Voice Buffer R1 已在隔离 Linux 目录用相同 Git blob 实际运行上述两条 Node 命令，分别 PASS 7/7 与 9/9。Go native 及真实 Runtime 本轮 NOT_RUN。

## 同机 G1
1. 使用新的隔离测试数据根（不要使用现有真实文稿）；从仓库根启动：
```bash
mkdir -p .runtime/tests/voice-input-receiver
OPENDESK_APP_DATA_DIR="$PWD/.runtime/tests/voice-input-receiver/app-data" ./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
```
2. 确认实际 App Mode 窗口及托盘。点击“启用本机测试设备”，再点击“复制测试连接配置”。在 macOS 同机终端将剪贴板保存到仅当前用户可读文件（勿开启同步剪贴板；不要提交/打印文件）：
```bash
umask 077
pbpaste > .runtime/tests/voice-input-receiver/config.json
chmod 600 .runtime/tests/voice-input-receiver/config.json
```
Windows 请通过本地安全文件/ACL 传递 JSON；不把凭据放命令行。以下以 macOS 路径为例：
```bash
python3 tests/voice-input-receiver/tools/simulator/simulator.py health --config .runtime/tests/voice-input-receiver/config.json
python3 tests/voice-input-receiver/tools/simulator/simulator.py held --config .runtime/tests/voice-input-receiver/config.json
```
3. held 会消耗一个序列号；重新复制配置并覆盖本机私有 config，再点击“绑定文稿（30 分钟）”。执行：
```bash
python3 tests/voice-input-receiver/tools/simulator/simulator.py basic --config .runtime/tests/voice-input-receiver/config.json --report .runtime/tests/voice-input-receiver/basic.json
```
期望三段连续 Markdown、同文不同 ID、全文快照、Unicode/CRLF 字节不变；重复 ID、异内容、非法序列、未授权、错误 epoch、不允许路径不造成额外效果；过期锚点撤销拒绝，最新锚点撤销及 operation 重传一致；丢回执使用原 ID 查证与重传；独立 read-only SQLite 检查实际文稿 hash/revision/receipt，而不是只看 HTTP code。basic.json 仅含合成测试正文、ID、hash、回执，不含 token/连接配置。GUI 中真实内容/焦点/隐藏/托盘另留本机证据。

4. 暂停后运行 paused（不允许新收件；文稿不变）：
```bash
python3 tests/voice-input-receiver/tools/simulator/simulator.py paused --config .runtime/tests/voice-input-receiver/config.json
```
退出真实 app、确认监听停止，再用同一数据根重启、重新启用设备并复制新 config（不撤权、不旋转 epoch，不需重新绑定文稿），执行：
```bash
python3 tests/voice-input-receiver/tools/simulator/simulator.py replay --config .runtime/tests/voice-input-receiver/config.json --prior .runtime/tests/voice-input-receiver/basic.json
```
期望原回执、正文/版本不变。撤权时保留旧 config 的私有副本，点击“撤权”，运行 revoked 检查旧端点不可用；再重新授权，用新配置确认新 epoch 与旧 epoch 拒绝，不能仅凭连接关闭宣称撤权全部通过。断网、崩溃/磁盘故障、容量、焦点、外部应用、8h 稳定性必须独立补证。

## 跨电脑 G2/G3（默认禁止，须本地接线及资格通过）
LAN 候选未注册，下面仅说明正式 owner 完成后的客户端输入格式（不表示有可连接服务）。从可信本地配对流程安全取得配置 JSON：
```json
{"transport":"lan-https","url":"https://192.168.1.20:44321","caFile":"/private/receiver-cert.pem","spkiSha256":"<可信邀请中的 SHA-256 SPKI hex>","token":"<已批准设备凭据>","peer":{"senderId":"<UUID>","targetDeviceId":"<UUID>","pairingEpoch":"<UUID>"},"nextSequence":1}
```
客户端先完成证书链/主机名及 SPKI 校验，再发送请求，不使用 trust-all；当前客户端没有邀请 claim/approve 自动化，须由正式本地 pairing owner 提供已批准凭据。第二台电脑用同一 simulator 的 basic --empty-remote --report（仅隔离空文稿）；报告标记 PENDING_RECEIVER_SIDE，复制报告到接收机后执行 oracle：
```bash
python3 tests/voice-input-receiver/tools/simulator/simulator.py oracle --db .runtime/tests/voice-input-receiver/app-data/voice-receiver.sqlite --prior .runtime/tests/voice-input-receiver/cross-device.json
```
只有 receiver-side 文稿/receipt Oracle 通过并结合实际 UI、网络身份、权限与撤权证据，才可判跨设备 PASS。所有报告写 .runtime，不提交私密运行产物。

## Voice Buffer R1 验收增量
沿用隔离测试数据根、Webhook 配置和 held/basic 客户端。未绑定时 held 增加缓存数量，文稿不变；绑定后新 APPLIED 不增加缓存。重复 deliveryId 不补入；取消已接收段减少缓存。点击缓存按钮，以系统剪贴板读回核对原始 Unicode/CRLF/Markdown；覆盖剪贴板后再次点击仍得到相同文字。关窗隐藏后从托盘打开，计数不变；托盘清空后文稿、回执不变；再次接收后完整退出重启，缓存为零，旧回执可查询且重传不重建。撤权清空旧 epoch，新授权文字不混合。仅使用合成正文，不打印凭据。分别报告纯逻辑、SQLite adapter、真实 Runtime/Webhook、系统 Clipboard、窗口/托盘、外部目标、跨机/手机；未运行标 NOT_RUN。[本轮合同](../../apps/voice-input-receiver/VOICE-BUFFER-R1.zh-CN.md)。
