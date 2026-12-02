# Voice Input Receiver 0.6.0 mac96 验收

验收日期为 2026 年 12 月 2 日。工作树在 mac96 的 /Users/shopme/Documents/workspace/opendesk，master 基线为 5c039b47b13a41907a25cd4800c026f30587a4d6，工作树包含并行未提交修改。收尾时 HEAD 为 492fe28bde0b5ff1c3b6a2099eb445435d2406a1，其间三个并行提交属于屏幕录制，未改本轮接收器或已核对的原生输入和 UI host 文件。本轮在该工作树修改并测试，未切换分支、提交、推送或部署。共享接收器与 UI host 的 PID 和启动时间前后一致。隔离进程和两份合成文稿关闭，本轮临时配置已清除。主要证据目录为 .runtime/tests/voice-input-receiver/controlled-host/live.wRHBpkhr/，签名构建、权限与回归日志在它的上一级。

## 宿主与验证范围

- App ID 为 com.opendesk.voice-input-receiver，入口 main.js，开发态，Manifest 0.6.0 校验通过。
- 以当前源码生成开发签名的 OpenDesk 2.7.0 arm64 主程序及配套 UI host。两者的路径、哈希、构建时间和签名记录在 provenance.txt。同入口只读预检显示辅助功能已授权，屏幕录制未确认。AX 观察器有辅助功能权限，屏幕录制预检为 false。
- 共享实例已经运行。实窗测的是 App Mode 的隔离副本，关闭了单实例、托盘及跨应用自动化注册，关闭窗口时退出，并把配置复制动作的输出改为权限 0600 的验收文件。正式一行命令与正式托盘、单实例和跨应用行为本轮未重跑。普通一行命令从仓库根目录执行 ./dist/opendesk -app ./apps/voice-input-receiver -console-mode script。
- 独立验证通过接收器 Node 回归 42 项（包含浏览器手测服务器用例）、Go 私有 TLS ingress 与版本对齐回归，以及使用独立签名入口执行的公开 Accessibility Runtime API 测试 5 项。真实输入另有宿主 loopback、面板与两个 TextEdit 测试文稿的读回证据。macOS / Windows 发布 staging 本轮不适用。

## 实际验证

| 目标 | 结果及证据 |
| --- | --- |
| 显式绑定、面板自测 | 真实宿主。出现在正确 PID 的 App Mode 窗口。用 AX 选择并绑定面板文稿、触发自测，逐字读回完整样本。未绑定投递只缓存，原稿不变。见 actual-self-test-tree.json、unbound-tree.json。 |
| 中文、英文、Emoji、Markdown、连续三段及重试 | 真实 OpenDesk Webhook 与面板，收到三段后逐字读回。重试返回原回执且全文未变。见 live-draft-results.json、three-segment-tree.json。 |
| 无效授权、暂停、撤销和本机重连 | 真实 loopback。缺凭据、错误 epoch、暂停都未写入。撤销后原监听关闭，重连后旧 epoch 被拒绝，已写面板原稿完整。见 live-draft-results.json、paused-tree.json、revoked-tree.json、reconnected-tree.json。 |
| TextEdit | 实际 Runtime、真实 TextEdit。使用当前 App 源码的精确绑定模块及接收服务，从验收 JS 捕获并显式选择合成目标。连续三段、同 ID 重试、同进程旁侧文稿不变均以独立 AX 全文核对。非空选区用最终模块复测只缓存，原文和选区保留。见 native-main.log、textedit-readback-result.json、selection-real.log 和前后 AX JSON。一次前台识别重试未匹配合成目标，未发生写入。真实面板的 TextEdit 确认与自测组合未闭环。 |
| 拒绝权限、焦点变更和错误窗口 | 辅助功能权限拒绝、失焦及同名换窗有模拟用例。确实改变焦点后的组合流程未完成独立真实窗口验收。 |
| 手机选电脑、桌面批准或拒绝、过期、手机撤权 | 产品路径未接入。未验收。 |
| 真实 LAN 的发现、手动入口、同名、离线重连与真手机 | 当前工作树只注册 IPv4 loopback Webhook，私有 LAN TLS 入口没有注册到 App。无已连接的可用移动设备，未验收。 |

## 正式客户端契约

对照 Voice Input upstream 529cb357dbafcb116bfc7fd82f5989fb7bc8109f 的 Go 接收器、共享 ReceiverOutbox 及 mobile App，也核对了正式 React/mobile 工作树基线 050b62796f4359c49e36941902b69f8d71b58cfe 的电脑页。手动电脑表单目前校验 host 与 port，发现、配对、保存凭据与投递还未接通。源码检查未发现启用 Bonjour _voice-input._tcp 的成品链路。

| 契约 | 独立 Go 接收器 | OpenDesk App |
| --- | --- | --- |
| 传输与身份 | 直接 TLS 1.3，使用 SPKI pin 和长期设备 UUID | 单次监听的 IPv4 loopback Webhook URL、请求头和临时会话标识。 |
| 配对与撤权 | 120 秒邀请码，手机先 claim，电脑批准产生 epoch，活动凭据和 epoch 校验，支持撤权 | 已有同机配置的本机撤销。OpenDesk 的私有 HTTPS transport 候选有 Owner 接口，尚无已注册的配对、身份与业务 owner。 |
| 送达 | 直接 v1 HTTP routes，Bearer、X-Voice-Pairing-Epoch、持久化回执，首次 202、相同重投 200，已写入回执含字节锚点 | Webhook POST 内嵌 method/path/peer/body，接收 segment，会话内回执。APPLIED 无 outbox 所需锚点，UNKNOWN/UNCONFIRMED 与标准客户端要求的 UNKNOWN/UNCERTAIN 不同。 |

两套接收器当前无法直接互换。互操作需要正式移动客户端实现本机网络发现／手动端点、pin 校验、安全凭据存储与 outbox。OpenDesk 侧需要复用私有 HTTPS listener，接入持久且可撤销的配对和回执 owner，在已授权的本地目标上验证效果后提供 outbox 可校验的锚点。同名候选需要稳定设备身份区分，恢复投递前重新验证设备身份和当前授权。独立网页 relay 是明文手测工具，未用于本轮产品链路验收。

## UI 证据与分数

实窗显示发生在 macOS 的实际 WindowServer；AX 与 CG 核对了 640 × 580 的 Mac 窗口和 480 × 520 的缩小窗口。两次精确窗口截图均返回 could not create image from window，因此缺少 1440 × 900 与 1024 × 768 的合格截图。Tab 和 Shift+Tab 在真实 WKWebView 中经过 TextEdit 选择器与面板文稿，两者有独立辅助技术标签，见上一轮同面板控件布局 live.lwDQxM0Y/key-1.json 至 key-3.json。回车没有证明可以提交核心按钮。本轮未评估可见焦点、长设备名或独立视觉复审。

| 评分项 | 本轮有证据的分数 | 扣分缘由 |
| --- | ---: | --- |
| 层次、对齐、可读性 | 0/25 | 真实截图采集失败。几何与标签不足以评定视觉。 |
| 配对和任务可发现性 | 8/25 | 显式面板文稿绑定与入口自测有证据。手机发现、批准和撤权未接入。 |
| 状态和恢复反馈 | 7/20 | 本机暂停、撤销、重连可操作，原稿保留。过期、真实设备离线及权限失败反馈未实窗复核。 |
| 键盘、焦点、对比和标签 | 4/15 | 两个字段可 Tab/Shift+Tab 且 AX 标签可读。核心按钮回车及焦点或对比视觉未验。 |
| 两种尺寸的稳定性 | 2/15 | 两种实际宿主窗口尺寸有 AX/CG 证据，缺完整内容与系统分辨率截图。 |

已证项目合计 21/100。95/100 门槛未达到，功能硬门槛按上表逐项保留，未验收的产品连接路径不能通过平均分抵消。
