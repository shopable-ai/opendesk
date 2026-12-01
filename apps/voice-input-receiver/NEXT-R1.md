# GOAL：OpenDesk · Voice Input Receiver R1.1 — 网页版代码交付 → 本地 Codex 运行、修复与协议联调
任务 ID OD-VOICE-INPUT-RECEIVER-R1.1。仓库 https://github.com/shopable-ai/opendesk ，master；正式目录 apps/voice-input-receiver/；本地 /Users/shopme/Documents/workspace/opendesk。业务需求冻结基线 shopable-ai/voice-input main `7c4aae2db89ad7006c7c9d1a55ee80882d33990d`，以 README 链接的正式合同为唯一业务来源。
## 0 原始目标与当前事实
手机是独立语音输入设备；已定稿 Markdown 可靠投递到已授权电脑，并实际进入用户明确绑定的编辑目标，保持连续输入、格式、条件修订/撤销与明确结果。复用 OpenDesk 独立 App Mode、托盘、安装和输入能力，不重做手机 UI/ASR，不另立手机协议，不在 examples 维护第二套实现，不默认内置或开机启动。
已经完成：历史功能 LF01–18/LB01–10 与 DR 基线、源码证据、静态框架审计、apps 正式目录；未完成：可运行应用、LAN ingress、实际接收/输入/性能及跨设备验收。选 A 独立 App Mode + 现有 Webhook + 窄 LAN ingress（设计复评96.3）；不建设中央多应用 Gateway（84.7）。当前 Webhook 仅 loopback 动态端口/不透明路由、认证 POST JSON、实例级去重；现有 App Mode 允许常驻。LAN 需独立安全入口，不能改绑现有 Webhook 或暴露管理 API。
## 1 启动前
读取 AGENTS.md、README.md、HOST-CAPABILITY-DESIGN.zh-CN.md、所链接的业务 R2/API v1/DR/历史需求；核对当前 master、并发修改、实际 source/owner，保留用户修改。复用 docs/api/agent 入口和选中 canonical Reference；新增 Runtime API 先读 docs/api/.rules.md，按 native owner 更新代码、类型、文档、测试；打包按相应 Skill。参考 apps/ai-assistant/ 与 docs/maintenance/opendesk-mini-apps.zh-CN.md；不得臆造公开 API/Manifest 字段。不要重复旧 EXE 恢复、全库研究或重写 ASR。
## 2 阶段 W：ChatGPT 网页版 — 必须提交真实代码，不只设计
在可用的 GitHub 连接/远程代码执行环境工作，禁止把本地 Codex 的真实桌面启动任务当作网页版前置或擅自调用本地桌面；没有编译或真实执行环境则标 NOT_RUN/BLOCKED。静态检查、纯逻辑测试、CI、构建与真机验收独立。
- W1 / G1 应用核心（必须交付）
  - 在 apps/voice-input-receiver/ 实现真实 App Mode package、manifest、entry、模块、必要资源、最小状态/设备/暂停/目标绑定 UI、隐藏窗口/托盘/退出。复用当前 Webhook 和输入/存储；不是 HTML-only preview，不重做官方 App Shell。README 明确当前构建可执行文件与仓库根目录一条启动命令（候选 ./dist/opendesk -app ./apps/voice-input-receiver -console-mode script，实施时核对）。
  - 纯业务层与传输/目标 adapter 分离。按照既有 API v1 严格验证身份、epoch、ID、hash、sequence、kind、UTF8、限额，SQLite durable inbox/receipt；RECEIVED 只在 commit 后，APPLIED 只在可信后置条件后，UNKNOWN 停止；同ID同参原回执、同ID异参冲突、同文不同ID有效、跨重启不盲重放。
  - 手机为最终格式真相；普通段、连续3段、Markdown标题/列表/待办/引用/加粗、中文/英文/emoji、结构换行/全文、条件修订与撤销。受控编辑器事务 adapter 必做；至少实现可证的真实日常目标适配接缝，权限/目标不明则明确拒绝；不盲退格/Ctrl+Z、不自动提交消息、不把正文触发命令。未确认快捷动作默认禁用并追踪 LF13/14。
  - G1 仅授权 loopback，使用现有 Webhook 实际 URL + headers；本机测试传输 wrapper/测试身份与正式业务 schema 清楚区分，绝不声称它已实现正式 LAN 配对与固定路由。避免每请求新 Execution、轮询保活、无限队列。
- W2 / G2 最小框架差量（尽量在网页完成源码；真实启用受 L1 门禁）
  - 确认当前代码缺口与既有 LAN/TLS/securestore/worker/输入 lease owner；优先复用已有 dispatch、资源回收、队列语义。独立 TLS listener/mux、限定接口、可信设备配对/撤权、版本化业务 route owner、注册/注销/关闭；按 API v1 支持健康、delivery/receipt 查询、undo 等明确路由。仅为一个 App Mode 业务入口实现必要通用 seam；不建设中央多进程路由平台。
  - 允许在静态证据充分且契约明确时实现候选 native 代码和 non-live tests，默认 LAN 禁用；G1 真实运行确认后才启用、跨机验收。对无法确认的安全或平台 seam 记录具体阻塞、复现和最小修复方向，不能将 insecure prototype 当已完成；必要时由 L1 证据驱动增量修复。保留现有 loopback Webhook 与管理面隔离，禁止公网、任意脚本/远端按键、旧8088明文、无鉴权 CORS、trust-all 或泄露凭据。
- W3 / G3 协议模拟客户端与测试资产（必须交付）
  - 目录 tests/voice-input-receiver/（公共 Runtime API 测试仍归 tests/runtime-api/），提供独立 CLI sender、fixture/期望、自动断言/报告；可在本机或另台电脑运行，不要求安装 OpenDesk 或真实 ASR。优先已有 Node/Python 等轻量方式、少依赖。发送真实 HTTP/TCP，不只 import handler；同一业务 payload 与协议版本，两种传输：loopback 现有 Webhook URL+凭据；LAN 启用后正式 API v1 HTTPS/配对/证书 pin。连接参数运行时安全传入，不把凭据写仓库/日志，不以 curl -k 绕过验证。
  - 必测连接、未授权、有效文本/格式、连续段/顺序、同ID重传与冲突、相同文字不同ID、条件撤销/失败、无绑定/焦点改变、暂停/退出、超时/丢ACK/重启/容量；受控编辑器文档内容/版本为独立结果 Oracle，不能只看 HTTP code 或 JS 日志；网络层不可能判断的 OS effect 用真实目标证据单独核验。记录每条 LF/LB/DR→实现→用例→证据/未完成。
- W4 / 网页交付门禁
  - 运行当前环境能执行的语法、逻辑、合同、Go/native 非桌面测试及构建；不可运行项精确标 NOT_RUN，不报告真机 PASS。核验 diff、提交到既有 master 并复读远端 HEAD；按 AGENTS 正式产品版本要求处理适用改动，不创建分支。
  - 提供代码清单、启动/停止命令、模拟客户端真实命令、实际测试输出、已知缺陷和覆盖矩阵；生成以实际网页交付 SHA 为基线的本地 Codex GOAL（仅验收/修复/差量，不重复 W1–W3 已实现内容），标明哪些 G2 候选仍禁用或阻塞。不能只交付 PRD、伪 API、假成功页面。
## 3 阶段 L：本地 Codex — 基于 W4 实际提交运行/测试/修复直到门禁或明确环境阻塞
- L0 同步与构建：读 W4 交接，核对远端/本地 HEAD、未提交修改、平台权限和实际主程序/UI host provenance。按规范构建或复用兼容产物；不得清理用户数据或杀归属不明进程。按 README 原样一条命令启动正式 app，确认真实进程/PID、package identity、Execution、监听 URL、托盘、窗口加载、后台隐藏和退出。UI 与功能验收分别留证。
- L1 同电脑协议测试（无需手机）：独立 sender 作为另一个进程，通过真实 loopback TCP 请求到真实 app；从连接检查→三段输入→格式/全文→去重/冲突→条件撤销→焦点安全/暂停→重启→退出回收逐条跑。核对受控编辑器实际文本，至少一项授权日常外部目标；不向生产会话自动发送、禁止盲删。失败定位 transport/router/schema/store/adapter/OS 权限，最小修复后复跑该项及回归。只有真实 G1 通过才启用 LAN 候选；W2 缺口依实测补足，不要求重写已完成业务。
- L2 同电脑正式 LAN 协议路径：在本地用户明确启用并批准接口后，以真实 HTTPS listener、正式 v1 路由、测试设备配对/身份/pin、真实 HTTP caller 验证；不能把 loopback Webhook 通过等同 LAN 通过。重启、撤权、旧凭据拒绝、重复与未知结果、关闭端口。必要时仅用受控网络接口，绝不禁用 TLS 验证/安全机制。
- L3 两台电脑联调（优先独立 sender，可选实际手机）：A机运行真实 receiver，B机运行同一 sender CLI，走真实局域网、正式配对和 pinned TLS；真实文本插入、重复/乱序/重连、撤权/端口冲突，记录两端时间/ID/接收及文档证据。无需两台都装 OpenDesk；设备未可用则单独 BLOCKED，不把同机测试当跨机。随后真实手机端发现/配对/投递与手势、ASR final 链验证，不能用电脑模拟替代手机联调。
- L4 稳定性：按 HOST-CAPABILITY-DESIGN 性能阈值测实际硬件、p50/p95/p99、空闲CPU/RSS、8h/10000次模拟、连接与句柄；区分真实输入与压力 mock。macOS 优先，Windows 构建和实机分别列，未测试明确。完成基本功能优先，长稳/跨平台可单列未完成，不得把基础通过当生产发布。
- L5 收口：记录 PASS/FAIL/BLOCKED/NOT_STARTED，关联实际 SHA/构建/证据。失败循环修复、重验和回归，达到基本功能门禁才宣布 basic ready；误投/误删/未授权/重复副作用/丢已ACK/伪成功/正文触发命令任一硬否决。生产与设计自评分离。将可维护代码/测试/文档提交并核验 master；运行产物归 .runtime/tests/。真实手机通过后再协调 voice-input 实现归属，不维护两套生产 receiver。
## 4 完成定义
网页版完成 = 实际代码+测试资产+远端提交+可运行交接，非本地实机完成。本机基本完成 = 正式 app 实际运行、独立真实 TCP caller、受控编辑器真实写入与主要安全/可靠性回归通过；外部目标受限或 LAN 未验收必须显式列出，未达到旧功能等价。LAN 完成 = 真实 HTTPS/授权/路由/跨机证据；手机完成 = 实机手机→receiver→实际目标。最终产品发布另需性能、跨平台、安装包与权限证据。按门禁推进，禁止只返回计划或为评分凑数。
