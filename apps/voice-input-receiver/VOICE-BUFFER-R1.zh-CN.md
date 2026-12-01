# Voice Buffer R1 — 临时语音恢复缓存
此文记录 Voice Buffer R1 的历史交付。当前无需数据库的接收器及缓存行为见 [R1.2 实运行验收](R1.2-DELIVERY.zh-CN.md)。

任务：OD-VOICE-BUFFER-R1；接续基线 5f44c233898153b96b816a588e007fa83f41e869。独立应用版本 0.2.0；不修改 Runtime、主产品版本、手机 ASR、LAN、提示词快捷栏或 SQLite schema。

## 产品与边界
手机定稿文字经既有 Webhook 接收、校验并持久回执后，明确没有应用的本次新收件进入进程内 Map。主窗只增加「语音缓存 N」按钮，点击经串行队列调用既有同步、验证型 clipboard.copy；成功与失败均保留缓存。接收过程不写系统剪贴板，复制不代表已粘贴。正文按原始 payload 无新增分隔符拼接，与受控文稿追加一致。

- 仅缓存新提交的 RECEIVED（未绑定/租约到期/本次无应用）或本次已持久 NOT_APPLIED/REJECTED/DOCUMENT_FULL；APPLIED/PROVED、未知结果、非法或重复请求均不新增。事务未确认则沿用原 fail-closed，并阻止本地复制可能已取消的旧缓存。绑定后不会自动重放。
- 同一串行 owner 内以已验证 deliveryId 去重。范围固定为 senderId + targetDeviceId + pairingEpoch + documentId + documentGeneration；当前只有一个受控文稿恢复目标，未绑定和绑定失败属于同一恢复目标。异常不同范围拒绝追加并显示警告。
- 已持久 CANCELLED/UNDONE 才移除对应缓存，取消重传无额外效果。沿用原 undo 合同（NOT_APPLIED/REJECTED 的取消尚无有效协议转移，不扩展远端撤销权限）。
- 默认 1,048,576 UTF-8 正文字节、4,096 条；不是 JS heap 精确上限。超限不截断、不替换，既有回执仍保留原文；已有状态栏显示粘性警告直到清空或撤权。重传旧收件不会补入，即使已清空或重启。清空缓存不是删除 SQLite 数据。
- 主窗关闭策略仍为 hide；服务对象随单一 App Execution 常驻。托盘菜单明确清空；撤权成功后清空旧授权代缓存，保留投递记录；退出清空，重启不复原。不把正文写入新文件、日志、AppStorage 或数据库。既有 SQLite 投递及文稿持久化不变。

## 验收与证据分层
从仓库根：
```sh
node --test tests/voice-input-receiver/core.test.js tests/voice-input-receiver/voice-buffer.test.js
node --experimental-sqlite --test tests/voice-input-receiver/service.test.js
./dist/opendesk app validate ./apps/voice-input-receiver
```
真实 App Mode/同机独立 HTTP 客户端按 tests/voice-input-receiver/README.md 的隔离根启动步骤执行，核对实际 Runtime/UI host 及加载源码；正常退出旧实例，避免单实例唤醒旧版本。不使用真实文稿或打印凭据。

| 门禁 | 验收 |
|---|---|
| 纯逻辑 | 100 段/顺序/去重、Unicode、原始字节、容量、scope、清除/复制失败 |
| SQLite adapter | 新收件/成功排除/过期/撤权/取消/重传/拒绝/容量/未确认事务/重启 |
| 真实 Runtime + 独立客户端 | held/basic、原有 SQLite 只读 Oracle、真实 receipt 不回归 |
| 系统剪贴板 | 未点击不变；点击完整、复制后保留；覆盖后重复制；失败保留 |
| UI/生命周期 | 唯一主窗新增按钮，禁用/计数/反馈、无裁切；隐藏保留、托盘清空、退出/重启为空 |
| 外部编辑目标、LAN/手机 | 保持原 R1.1 未资格化边界，不以 mock 或受控文稿冒充外部输入 |

本文件为源码及本地验收合同，不声明真实桌面或跨机 PASS。网页验证以同一候选源码的测试执行结果为准。本地证据放 .runtime/tests/voice-input-receiver/。当前不接入 codex-prompt-shortcuts；真实接收器验收后评估最小、用户显式触发的跨应用复制入口，不共享数据库或新增通用消息总线。

## R1 网页实际测试证据（2026-12-01）
在隔离 Linux 临时目录复制本次生产源码与正式测试，逐文件以 git hash-object 对照候选 Git tree（非用户本地工作区、非完整 checkout）。Node v22.16.0：

| 命令 | 实际结果 |
|---|---|
| node --test tests/voice-input-receiver/core.test.js tests/voice-input-receiver/voice-buffer.test.js | PASS 7/7；原核心 22 个断言、新缓存 6 组；同一源码 V8 网页执行也通过 4250 个新缓存断言 |
| node --experimental-sqlite --test tests/voice-input-receiver/service.test.js | PASS 9/9（原三组回归＋六组缓存集成，包含并发取消/投递/重传/复制/撤权；真实 Node SQLite 文件与 read-only 文稿 Oracle；非 OpenDesk SQLite Runtime） |
| main.js（顶层 await）、service.js、voice-buffer.js、测试和 Manifest | JS 解析及 JSON 解析 PASS；不是 app validate 或宿主加载 |
| OpenDesk app validate / doctor / -app、真实 Webhook 客户端、系统 Clipboard、真实 UI/隐藏/托盘、完整进程重启、外部目标与跨机手机 | NOT_RUN；按本机接续合同补齐；外部目标/LAN 原资格阻塞未解除 |

经实际测试的 Git blob：core.js `5b25a0b5451e9540e7fddfadcd6fd91bc65c4202`；service.js `bfec0cf7334f849b5e2f581319714a09e422663d`；voice-buffer.js `ae549ee0a1e23c94a943c24977677449d8a320a6`；core.test.js `7a3478a9fd54e1c3d1d5f9f9e6c2d140ece6560c`；voice-buffer.test.js `f14f333b7dab81903f98237a2212ba22bca7b585`；service.test.js `8444a0cec4a54b1305671adaf12c7b77fabf2c8a`。不以测试替身复制代替系统剪贴板。未做完整仓库回归；用户本地并行未推送改动不可见，后续同步前须核对工作树。
