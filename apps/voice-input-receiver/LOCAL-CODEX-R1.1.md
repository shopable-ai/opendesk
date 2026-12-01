# GOAL：OpenDesk · Voice Input Receiver R1.2 — 本地启动、修复与真实联调

这是 R1.1 时编写的历史交接。当前完成情况见 [R1.2 交付](R1.2-DELIVERY.zh-CN.md)，下一阶段使用 [R1.3 提示词](NEXT-R1.3.zh-CN.md)。
仓库 shopable-ai/opendesk，唯一分支 master，正式目录 apps/voice-input-receiver/。原始需求冻结 voice-input 7c4aae2db89ad7006c7c9d1a55ee80882d33990d。以调用本任务时明确给出的 R1.1 Git SHA 为接续提交；若 master 已前进，核对祖先关系、并发修改及真实变更，不回退用户修改。

原始目标：将手机的定稿 Markdown 可靠发送到明确授权的电脑与目标编辑器，实现连续文字、全文、条件修订/撤销、设备管理、后台常驻与可靠回执，并用真实小应用验证 OpenDesk 外部事件、HTTP 入站及后台能力。不重做手机 UI/ASR，不建设中央 Gateway，不维护双生产接收器。

先读 AGENTS.md、README.md、HOST-CAPABILITY-DESIGN.zh-CN.md、R1.1-DELIVERY.zh-CN.md、tests/voice-input-receiver/README.md 及冻结 API/DR/LF/LB。已提供 App Mode、业务 core/SQLite、受控编辑器、独立协议客户端、私有 LAN ingress 候选；不要重复历史研究或完整重写。

1. 同步实际 master，记录 dirty worktree 和构建身份；检查所有源码的格式、依赖与 Manifest。运行 core.test.js、Node SQLite service.test.js、go test -race ./internal/voiceinputingress；执行适用测试架构审计。先修编译/运行阻塞，再执行实际 desktop，保留用户修改。完整构建实际 OpenDesk 和 UI host。
2. 按 tests README 的隔离数据根启动正式 app；验证实际 PID/package/主窗口/托盘、隐藏及重开、重复启动单实例、暂停、退出资源关闭；不得杀归属不明进程。用真实独立 Python caller 跑 health/held/basic/paused/replay/revoked，确认真实 HTTP URL/权限/错误。数据库 read-only Oracle + 真实 GUI 内容分别取证。核验字节、格式、连续输入、条件 undo/修订、丢回执、重启、错投及 DB fault；如失败定位 transport/router/schema/SQLite/UI/生命周期，最小修复后回归。增加容量和崩溃门禁。
3. 只在自有授权外部编辑器验证目标识别、焦点、原子范围追加/逆操作以及独立后置证据；现有 Accessibility directed append 不可直接假设。若无可靠能力，保持 BLOCKED/复制降级，不做全框覆盖、盲粘贴/删除、自动提交。若涉及不可原子 OS 副作用，实现持久 intent/UNKNOWN/freeze，不重复效果。
4. G1 真实通过后，按冻结协议补足 LAN 候选缺口：App Mode owner 注册与解绑、明确接口批准、安全存储、长期设备身份、多 peer/epoch 持久授权、一次性邀请 claim/本地批准/恢复/撤权，TLS pin、正式业务 dispatcher、错误、队列、锁屏/网络变更、资源回收。禁止公开原 Webhook 或管理面、禁止 trust-all；新增正式 Runtime API 必须遵循 docs/api/.rules.md、原生 owner、正式 JS 测试及适用版本更新规范。未接线前默认关闭。将同一业务协议真实连到唯一持久业务服务，不另建生产 ledger；先在同机真实 LAN HTTPS 验证，再跨电脑。
5. 第二台电脑执行同一个 Python simulator，使用真实 HTTPS、授权和 pin；记录两端 ID、时间、回执、真实 target 内容与 receiver-side Oracle。另行测试配对拒绝/过期、撤权、网络变更、断网重连、重复、重启和容量。实际手机可用后再进行手机发现/配对/ASR/格式→实际目标；无法连接则明确 BLOCKED。
6. 根据设计文档实测性能、8h/10000 次模拟、资源回收、平台。结果按 LF/LB/DR 矩阵 PASS/FAIL/BLOCKED/NOT_RUN；记录 actual/expected、命令、SHA、环境、日志与复现。误投/误删/未授权/重复副作用/已 ACK 数据丢失/伪成功/正文触发命令一票否决。设计分与运行门禁分离，不能评分代替资格。
7. 把修复与可复现测试写入 master，核验实际远端 SHA、diff、证据与未完成项；运行产物在 .runtime/tests/voice-input-receiver，不提交凭据或真实稿件。完成基础功能与真实 LAN/跨设备证据后再宣布相应阶段完成，不得止于计划或 HTML 预览。
