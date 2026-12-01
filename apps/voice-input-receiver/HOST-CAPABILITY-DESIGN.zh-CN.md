# OpenDesk · Voice Input Receiver 宿主能力差量与架构决策 R1
状态 PROPOSED / STATIC_VERIFIED。来源、历史需求、测试矩阵见 [README](README.md)。框架基线 `5f6eb884931a58d488caa60f5cdf5ae8d81c837f`，业务基线 `7c4aae2db89ad7006c7c9d1a55ee80882d33990d`。本设计不改变已发布 API、Manifest、生产代码、手机协议，不声明实机通过。

## 1 核心决策
首先实现独立 OpenDesk App Mode package（不是在官方 OpenDesk 主 Execution 内热加载多个子应用；也不是独立 Python Flask 进程）。每个 App Mode package 拥有稳定 packageId、独立 Execution 和 single-instance 生命周期。小应用用 JS/ESM 表达业务流程，原生资源由宿主拥有。阶段一同机 Webhook MVP 完成真实文本输入；阶段二补可信 LAN 入站能力。若两个 package 分别常驻，不能声称它们已共享同一个 HTTP 端口；只有真实多个业务需要中央管理时才建设独立宿主级 ingress registry/broker。
原先 voice-input R2 推荐在现有 Go 应用内 receiver-only；本方案以 OpenDesk 承载作为新的候选实现归属。先做对照 spike，成功后只保留一个 receiver 生产实现；原 Go 工程的录音/ASR 客户端不受影响。

## 2 已查证能力及缺口
框架源均为该提交下相对路径。
| ID | 已有/缺口 | 源与限制 | 处置 |
|---|---|---|---|
| HC01 | App Mode、窗口/托盘/单实例、隐藏 | docs/api/app-shell.md, examples/app-mode/basic/, cmd/opendesk/app_mode.go；App Mode EnableWebhook=true | 直接复用；实际启动、隐藏不抢焦点、退出、重复启动门禁 |
| HC02 | 本机 Webhook 注册、异步、生命周期、队列、去重 | docs/api/webhook.md, automation/webhook.go（ensureServerLocked: tcp4 127.0.0.1:0）, polyfills/009-webhook.js, examples/local-webhook-order-query/ | 复用；只接受授权 loopback POST JSON/opaque URL；name 不是系统路由；单 listener single-flight、默认32条队列、5分钟去重，不承诺跨重启 |
| HC03 | 现有管理 HTTP | docs/api/http-server.md, pkg/http/handler.go | 保持管理接口本地隔离；不得把 /SCRIPT_RUN、/executions、MCP、Scheduler 或 Inspector 暴露给手机。存在专用 Workbench LAN 路径，仅作为安全边界参考，不能当通用入站 API |
| HC04 | 输入与窗口 | docs/api/input.md, clipboard.md, agent/targets.md, examples/ai-cli/write-to-focused-app.js | keyboard.type/press/combination、clipboard、window.getActiveWindow；成功返回不是已输入证明；macOS clipboard.stageText 是实验性、不能原子 CAS、需确认目标读取，Windows 能力另验 |
| HC05 | 存储与身份 | docs/api/agent/data.md（AppStorage/SQLite）、pkg/securestore/store.go、keychain_darwin.go、dpapi_windows.go | 业务配置/ledger 可复用 SQLite；securestore 是宿主私钥窄边界，非 JS 通用密钥 API；分命名空间复用前核验平台、安全和迁移；不把密钥写 AppStorage |
| HC06 | LAN 发现与入站 | 已读公开 Webhook 合同禁止指定远程地址、端口/路由；原管理 mux 固定 | P0 同机无需新能力；LAN 需独立 TLS ingress、设备授权/发现、固定业务 route contract、owner 生命周期；先检查其他原生实现是否可复用，不能只把 bind 改成 0.0.0.0 |
| HC07 | 可靠接收与真实执行 | Webhook 去重实例级；现有键盘/剪贴板/窗口不保证跨 app 事务 | 业务 ledger、持久 receipt、目标绑定/互斥、UNKNOWN 停止；跨 execution 或进程全局输入租约、可验证范围适配器不足才扩宿主 |
| HC08 | App 打包 | docs/api/script-app-packaging.md、docs/architecture/app-package-format.md、AGENTS.md | 先验证再打包，capabilities 元数据不等于权限强制；不发明 manifest 字段；依规范维护正式合同时阅读 docs/api/.rules.md |

## 3 入站方案比较与推荐
A 旧 Flask 独立移植：不复用宿主，身份/可靠性/跨平台需重做，淘汰。B 原 Voice Input Go receiver-only：可独立部署；若 App Mode/宿主扩展代价太大，作为对照或临时可信桥（只走已有 loopback，避免双生产实现）。C App Mode + 当前 Webhook 同机验证 + 窄宿主 LAN ingress：推荐，先用现有能力，再以证据提升缺口。D 直接做官方主程序中央多应用路由平台：长期候选；本轮缺少多个消费者及同进程多应用生命周期证据，不先做。
最小增量是独立的 LAN listener/mux 和原生授权/生命周期 owner，业务路由白名单映射到已注册且活跃的受信 App package/Execution handler；复用 Webhook dispatch、队列、取消、限额/去重的底层设计，不能把现有 loopback hook 公开暴露。优先内进程调用已有可靠 dispatch，避免多余网络跳；如需要外部 Go bridge，内部环回或本机 IPC 使用专用凭据、禁止转发任意目标，且只接受正式业务协议。新 API 名称、Manifest 字段、实际端口尚未定；不要写成已经存在的 API。

### 3.1 运行链
手机 final ASR→Markdown→outbox→已配对 HTTPS→专用 LAN listener/mux→认证/设备/epoch/size/schema→路由 owner→业务 durable transaction→receipt/HTTP ACK→单目标 apply coordinator→适配器输入→可验证结果或 UNKNOWN→手机按原 deliveryId 查询。
内部注册的候选语义（非现有 JS API）：宿主固定 packageId + method + versioned path + handler owner + capability scope；注册仅受信本地 App Mode，用户批准 LAN；相同 path/method 拒绝覆盖；映射只在 READY 可用，quit/撤权/cancel/reload 撤销；停机中拒绝新请求、对已开始请求分开记录真实结果。网络不接受任意 JS、脚本名、命令、文件路径、键盘动作。路由只采用业务仓库 API v1：/v1/device/info、/v1/pairing/*、/v1/health、/v1/voice-input/segments、/undo、/operations 等明确白名单，不另立传输协议；route namespace 如未来共享必须显式迁移，不能偷偷改手机 URL。
LAN 默认关闭、选择用户批准的网络接口，TLS pin 通过可信 QR/邀请建立，发现不是信任；复用同身份的动态端口及 DHCP 重定位，避免硬编码8088、管理端口或公开 CORS。端口冲突可在获准范围重新绑定并更新发现，不结束其他进程；切网/睡眠/锁屏/撤权时暂停或拒绝，恢复前重新授权/重验身份，不自动补发。安全存储失败 fail closed。详细参数以业务 API v1 为唯一候选合同。

### 3.2 状态与副作用
RECEIVED 是 durable inbox commit，APPLIED 仅在受控 editor transaction 或可信目标后置条件成立时标记；ACK 不是 APPLIED。去重键含身份/epoch/deliveryId，比较全部不可变字段；按 lane sequence，真实全局输入租约串行，不同手机/目标不得串扰。同 ID 相同内容返原 receipt，冲突拒绝；同文本不同 ID 正常插入。先 durable intent 再 OS effect；进程崩溃或超时且可能输入则 UNKNOWN，冻结目标，绝不自动回放；超时未开始与结果不明区分。取消/撤销与 apply 竞争只有一方赢；撤销只在原目标/文档代/版本/范围/内容 hash 一致时执行。
受控编辑器优先直接插入事务；随后验证一个授权外部编辑目标；通用 keyboard/clipboard 仅可证条件下自动输入，不能证明则降级用户主动复制/受限手动，不冒充 APPLIED；永远不触发发送消息/提交。锁屏、焦点/PID/进程创建代/window/element变化、密码控件、权限拒绝、用户主动编辑冲突时停止。若现有 API 无可用锚点/互斥/事务，则按 AGENTS native owner 修复或记录 BLOCKED，不凭 PID 等同目标身份。无条件自动退格、全局 Ctrl+Z、旧选择复制算法不迁移。正文普通文本永远不隐式触发快捷动作；动作本地 allowlist + 显式意图/确认，默认关闭，搜索 URL 编码/固定应用和目录，不接受任意远端 URL/path/script/key。

## 4 性能与长期运行设计
ASR 与格式化留在手机；桌面只做传输、验证、SQLite 持久化与输入。常驻同一 execution，事件驱动，无 while true、每请求启动 Runtime、每字复制；最终段单次批量插入，短事务、reuse DB/连接、有界 queue；正文不进默认日志，诊断只记录 ID/状态/耗时/大小。UI 仅更新必要状态，隐藏不抢前台。
目标（工程起测阈值，非测量结果；定义目标硬件/OS/构建、网络 RTT、样本及资源基线）：同 Wi-Fi 正常段 payload<=4 KiB，1000次或30分钟代表性测试；durable ACK p95<=150ms、p99<=300ms；受控编辑目标 end-to-end p95<=500ms、p99<=1000ms；一般外部应用单独报告能力/耗时；idle 10min CPU均值<单核1%、相对同一空 App Mode RSS 增量<=30MiB；8h持续运行及10000次模拟投递后无单调增长、队列归零、无泄漏。旧删除100*20ms仅等待约2秒，替换为目标范围事务或明确拒绝，按真机结果报告，不宣称所有应用速度。沿 API v1 起测：64KiB payload、256KiB body、peer 10req/s burst20、32连接；最大容量按真实资源校准；429/503/507 返回明确错误；不静默丢弃、不无限队列。记录 p50/p95/p99、延迟分段、内存/CPU/线程/句柄/连接、重试、UNKNOWN、重复副作用、数据丢失；误投/重复/丢稿/越权为零容忍。

## 5 研发门禁与评审
G0 文档和现有能力锁定；G1 loopback App Mode demo，真实受控插入、隐藏/重复启动/退出、同 ID/冲突/过期/取消/焦点；G2 LAN 安全层设计+实现，真实手机配对、发现/断网/换网、端口冲突、撤权和拒绝未授权；G3 durable receipt/跨重启、真实目标事务/条件撤销、第三方应用逐个支持，不能只做收件箱；G4 性能、故障和跨平台验证；G5 一次交付和证据回填，更新实现归属。G1 与 G2 可以先用受控 editor 验证，G3 不可因接收成功就省略真实日常目标验证。
设计角色化自评（非独立专家认证）：历史功能97、框架复用97、安全边界96、性能方案95、维护/分期96、验收可追溯95，等权平均96/100；扣分来自真实 LAN/存储边界、焦点跨进程、平台和性能未验证。生产得分尚不可评；任一误投/盲删/未授权接入/重复副作用/丢失已 ACK 段/伪成功/原文触发命令为一票否决，不能用平均分覆盖。反方重点：独立 Go 更简单？以 G1/G2 成本和实测比对；central gateway 过度设计？仅真实第二 app 才抽象；通用文本输入不可证？按 T1/T2/T3 分级并降级；HTTP200 不等同持久/应用完成？明确 receipt/UNKNOWN；持久文本隐私？本地最小保留、用户清理、ledger 退休防重。未实施、未运行本地 Runtime 或真机，不能声称95生产通过。

## 6 架构复评与网页版 → 本地 Codex 交付顺序（R1.1）
本节补充第3、5节，不改变已确认业务协议及安全边界；下表 A/B 是用户讨论的两种 OpenDesk 架构，分别对应第3节 C/D，并非旧 Flask/Go 对照选项。
| 评审维度（等权，0–100） | A 独立 App Mode + 窄 LAN ingress | B 统一宿主多应用 Gateway |
|---|---:|---:|
| 产品需求覆盖 | 97 | 92 |
| 框架复用 | 98 | 79 |
| 安全与可靠性 | 96 | 85 |
| 性能与资源控制 | 95 | 82 |
| 研发成本与维护 | 96 | 86 |
| 测试与交付可行性 | 96 | 84 |
| 综合平均 | 96.3 | 84.7 |
角色化设计自评，非独立专家、运行或性能认证。A 本期胜出：现有 App Mode/托盘/单实例/安装/业务 Execution 和 loopback Webhook 可复用；B 尚无多个真实 LAN 业务消费者、进程间注册和故障隔离/权限 owner 的充分证据。B 长期保留，达到真实第二消费者及集中管理必要性才重新评分。A 不允许将已有 loopback Webhook 的地址直接改为 LAN，不允许开放管理 mux，不预设公共 API 或 manifest 新字段。
本轮优先在网页版将正式应用代码、协议模拟客户端、测试、启动说明以及有证据支持的最小宿主差量写入 master。允许依据已确认静态缺口先编写独立 LAN ingress 候选代码和非桌面测试，但 LAN 默认禁用；G1 真实资格是 G2 实际启用与联调的前置，不用网页版静态测试替代 G1。未知的 native 接口或安全契约必须有证据并注明阻塞，不能为赶进度伪造。随后本地 Codex 从网页提交接续，启动、核对实际构建、测试、修复、验收；先真实同机 TCP，再真实跨电脑 TCP/TLS，最后手机实机。两阶段具体合同以 NEXT-R1.md 为准。
