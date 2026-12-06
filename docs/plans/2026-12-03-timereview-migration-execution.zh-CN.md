# TimeReview 迁入 OpenDesk 执行清单

2026 年 12 月 3 日。用户从签名 OpenDesk 的「小应用 → TimeReview」启动，在 macOS 菜单栏按旧方式操作。同一入口由 Go helper 自动观察并生成、持久保存和补传真实业务格式的活动。`apps/timereview/` 的 Manifest、`main.js` 和 `tray.js` 使用公开 App Shell API 管启动、托盘和命令。helper 持有业务资源并复用 `internal/timereview`，整个应用只有一个业务 owner、一个采样时钟和一个队列写者。合成观测与 SQLite 演示保留在测试入口。[并行增补](2026-12-03-timereview-migration-parallel-execution.zh-CN.md) · [冻结验收规格](../quality/timereview-migration-acceptance-2026-12-03.zh-CN.md) · [旧采集端 PRD](../../../../workspace-old/timebank-log-go/docs/PRODUCT-REQUIREMENTS.md)

## 用户操作与验收

菜单顺序按旧版构造和显隐规则核对。可见时先显示状态、登录或退出登录，分隔后依次是时间报表、暂停或恢复记录、开机启动、设置开机启动、界面语言、账户与充值、待办任务，再分隔并显示退出程序。[旧 onReady 与点击处理器](../../../../workspace-old/timebank-log-go/main.go#L204) · [旧托盘呈现](../../../../workspace-old/timebank-log-go/tray_presenter.go#L55)

| 用户操作 | 旧处理器 | 当前接入点（源码） | 验收动作 |
| --- | --- | --- | --- |
| 从小应用启动、再点一次 | `onReady`，次启动 `TypeShow` | OpenDesk catalog → signed linked-app → TimeReview Manifest / `main.js` → helper `serve` | 在签名产品菜单实点当前包。记录主程序、linked-app、实际 UI 承载路径、脚本和 helper 哈希、PID 与业务 owner。无额外业务主窗，重复启动沿用同一实例和 State。 |
| **时间报表** | `openLocalizedWebpage(cfg.ActionDashboard)` | `timereview.report` → `dash` → Dashboard URL | 首个托盘动作点报表。普通 query 和 hash 路由各实点一次，切换语言后核对。独立回环页面实收浏览器请求并记录最终 URL，两层原参数与 `uiLocale`、`uiLocaleSource=native` 按路由位置保留。 |
| 查看托盘、登录或退出登录 | `trayPresentation` / `applyTrayView`，`handleLogin` / `handleLogout` | `tray.js` 状态投影，`timereview.login` / `timereview.logout` → helper 会话管理 | 用实窗截图和 AX 核对顺序、状态行、登录与退出登录互斥、未登录及恢复中禁用暂停。走回环网页登录并验证下述四状态。手动退出后重启保持停采停发及原归属积压，由用户显式登录恢复。 |
| 暂停或恢复记录 | `togglePause` → `Monitor.Pause` / `Resume` | `timereview.pause` → helper `pause` / `resume` | 实点按钮，验证文案、托盘图标及 tooltip，暂停期间零新增且已持久的同归属积压可收有效 ACK 并持久出队。恢复以新观测生成，空闲期间另证零新增。 |
| 开机启动与系统设置 | `toggleAutostartPreference` / `openAutostartSettings` | `timereview.autostart`、`timereview.autostart.settings` → helper 登录项控制 | 实点两项，核对勾选、系统设置目的地和状态。开发轮使用隔离替身，发布轮查真实 OS 注册、撤销和下次登录。关闭登录项后当前采集继续。 |
| 界面语言 | 跟随系统、简体中文、English、重读系统语言 | `timereview.language.*` → helper 语言偏好 → `tray.js` | 比对中英文菜单、所选项勾选、手动模式禁用重读、系统模式重读及重启持久化。按选择再次打开报表。 |
| 账户与充值、待办任务 | `growth` → `ActionBaseWWW + "common/pay"`，`money` → `ActionBaseWWW + "todo/task"` | `timereview.account` / `timereview.tasks` → `growth` / `money` | 分别实点并用回环接收端核对配置站点、原路径、参数与语言。 |
| 退出程序 | `systray.Quit` → `onExit` | `timereview.quit` / App Shell 退出请求 → helper `quit` → App Shell 退出 | 确认 helper、监听及队列锁释放，队列归属与有效会话保留，再走同一入口恢复。 |

旧图标三态为未登录 `logout`、已登录记录 `normal`、已登录暂停 `stop`。各用对应的中文或英文 tooltip，已登录并有显示名时使用带显示名版本。直启历史轮只证明 Manifest 初始静态图标。当前 `tray.js` 已对 macOS 接入 `app.updateTray` 更新图标与 tooltip。用加载当前源码的签名候选实测未登录 → 登录 → 暂停 → 恢复 → 退出登录，保存实际图标和 tooltip。当前语言与登录项勾选由 JS 将 ✓ 投影进文案，实窗按显示和状态分别核对。[旧图标及 tooltip 应用](../../../../workspace-old/timebank-log-go/tray_presenter.go#L152) · [当前投影](../../apps/timereview/tray.js) · [Manifest](../../apps/timereview/opendesk.app.json)

报表两种 URL 分别使用普通查询（如 `/dashboard?view=week`）和 hash 路由（如 `/dashboard?outer=keep#/report?range=today`）。前者在查询串设置语言，后者在片段路由的查询串设置语言并保留外层参数。用网页见证浏览器最终位置，HTTP 接收端同时核对实际导航与外层查询。网页登录属于独立动作，按配置登录页、回环回调及一次性 state 验收。报表站内统计由报告产品验收。[旧网页 URL](../../../../workspace-old/timebank-log-go/webpage_url.go#L13) · [当前网页动作](../../apps/timereview/native/session/session.go#L257)

## 启动与会话

| 启动条件 | 预期行为 |
| --- | --- |
| 已存会话有效 | 恢复后立即启用正常采集与同归属重放，浏览器打开次数为零。 |
| 凭据待恢复 | 后台非交互重试，恢复前零开页、零采发。 |
| 有效登录事务待回调 | 保持一个事务并等待回调，重复启动时开页次数不增加，回调提交前零采发。 |
| 空配置首启，无待恢复凭据、无有效等待事务 | 自动打开系统浏览器一次。用隔离登录页与回环服务验证。 |

手动退出登录后重启是另一个必须验证的回归场景。退出标记须持久化，启动继续停采停发，浏览器计数不增加，原归属的积压可在显式重新认证后继续交付。当前会话实现以持久化的 `ManuallySignedOut` 区分手动登出与空配置，`Manager.Start` 据此抑制恢复和自动开页。产品菜单轮仍须单独验证重启行为。正常退出应用须释放 helper 与锁，重启恢复有效会话。[旧启动分支](../../../../workspace-old/timebank-log-go/main.go#L246) · [旧恢复](../../../../workspace-old/timebank-log-go/startup_login_restore.go) · [当前会话管理](../../apps/timereview/native/session/session.go)

## 采集与交付

1. 从同一产品菜单启动隔离包，确认一个业务 owner 和采样时钟。按旧规则每秒观察前台，约每 60 秒尝试成片，上报前复查空闲，空闲达到 30 秒、样本过旧、前台不可信或忽略时跳过。应用级模式的原生标题读取计数为零，业务表单标题为空。用原生观测验真实采集，用 fixture 复核精确的跨午夜与并发边界，逐轮注明采用的观测来源。[旧 monitor](../../../../workspace-old/timebank-log-go/internal/activity/monitor.go#L166) · [旧上报规则](../../../../workspace-old/timebank-log-go/internal/activity/monitor.go#L340) · [当前原生观测](../../apps/timereview/native/bridge/source_darwin.go)
2. F1 首次请求前由独立只读 SQLite 观察者确认已落盘。令回环接收端实际不可达，成片 F2／F3 后正常退出，再从同一入口重启。逐条对账原墙钟及毫秒、事件键、相同表单、账号和后端，以原 FIFO 补传。缺 `code` 或无效 ACK 保留队首。当前合法会话的有效 ACK 持久出队，再重启查空队列。另在暂停状态让已有积压收到有效 ACK，证明只减少旧积压且暂停期间没有新事件。恢复后只接受新观测。独立查队列和接收端，分开记录签名产品菜单、直接 linked-app、无桌面 helper 三条入口的结果。[旧表单与重放](../../../../workspace-old/timebank-log-go/internal/activity/monitor.go#L397) · [当前 runner](../../tests/timereview-tray/run.py)
3. 覆盖 A/B、X/Y 跨后端同数字账号、注销及同／异 token 重登。活动和图标分别挂起旧请求，覆盖旧有效 ACK、HTTP 401 与业务 401。提交新会话后，在提交锁内以请求的后端、账号和会话代数判断，活动 ACK 再核对事件键和队首。独立证实旧结果未注销新会话或删除队列，新会话继续采发，当前代 401 有停采停发正对照。分别标记「App Mode 客户端实际收到并进入弃置处理」「旧连接已取消」「仅 Go 核心受控竞态」。服务端写回最多证明服务端动作。图标上传走旧图标通道，区别于菜单栏三态图标。[旧图标上传](../../../../workspace-old/timebank-log-go/internal/activity/monitor.go#L504) · [旧失效处理](../../../../workspace-old/timebank-log-go/main.go#L641) · [冻结 C4](../quality/timereview-migration-acceptance-2026-12-03.zh-CN.md#c--登录与隐私20-分)

## 复跑入口与资格

从 OpenDesk 仓库根执行。前两条是签名 App Mode 直启复跑，产品菜单实点另立一轮，记录相同来源信息与证据。

```bash
python3 tests/timereview-tray/run.py --tray-only
python3 tests/timereview-tray/run.py
```

按需加 `--runtime /绝对路径`。交接时 runner 只有 `--runtime` 和 `--tray-only`。此次静态核对的在途源码已声明 `--runtime-home` 和 `--evidence-dir`，现有历史轮的证据按各自命令登记。重跑前验证实际单实例 Unix socket 路径及 Data 卷可以绑定，确认签名执行身份、短路径隔离 home/catalog 和独立 State。使用测试账号、隔离凭据和登录项替身。按轮记录代码、实际加载、视觉、功能及平台资格。原始路径、故障及负责人与证据停点见[并行增补](2026-12-03-timereview-migration-parallel-execution.zh-CN.md)。

本轮开机启动开发包为 0.4.1，最低宿主为 2.9.0。开发服务、F1–F3 和 Vue 复跑入口及通过条件见[本地联调](../../tests/timereview-migration/README.md#timereview-本地服务和-vue-联调)，实际证据见[开发记录](../quality/timereview-development-evidence-2026-12-03.zh-CN.md)。发布另验独立签名安装候选、真实系统凭据与登录项、授权目标服务及 `days`／DB 对账、双旧源迁移与回滚、真实系统边界及资源基线。冻结的 26 行按目标版本逐项计分，未测、部分满足、证据不齐或结果有歧义的行记零，G1–G4 分开判断。方案和实际产品各需独立评分严格大于 95 且硬门槛全通过。交接所载上轮方案 88/100，当前实际产品尚无独立总分。[资格与计分](../quality/timereview-migration-acceptance-2026-12-03.zh-CN.md#资格与计分)

## 历史旧版复跑入口

旧用例从 `/Users/a0000/Documents/workspace-old/timebank-log-go` 运行。证据在 OpenDesk 的 `.runtime/tests/timereview-migration/`，属于本地运行目录。

```bash
env -u TIMEREVIEW_DATA_DIR -u TIMEREVIEW_CONFIG_DIR -u TIMEREVIEW_STATE_DIR -u TIMEREVIEW_CACHE_DIR -u TIMEREVIEW_LOGS_DIR \
  go test -mod=readonly -count=1 -timeout=90s -json \
  -run '^(TestIntegrationLoginOfflineRestartReplay401Relogin|TestUnauthorizedActionStaysOnDiskAndReplaysAfterRelogin|TestLoginCallbackRejectsMalformedDuplicateAndInvalidState|TestConcurrentInvalidationDoesNotClearNewSession|TestReplayPreservesFIFOCheckpointsAndDeduplicates|TestReplayPersistenceFailureDoesNotSend|TestReportSkipsIdlePauseIgnoreAndSuspension|TestMonitorStopCancelsAndJoinsDesktopWork|TestUploadAcknowledgementValidationAndBodyClosure|TestUploadRejectsRedirectsWithoutForwardingCredentials|TestUploadRequestTimeoutRetainsUnacknowledgedAction)$' . ./internal/activity
```

其中 `legacy-baseline.ndjson` 为 11 项复跑记录。迟到 401 的隔离探针用回环服务、合成前台、内存凭据及临时 State，确保在新登录提交后才释放旧回调。`late-401-probe.log` 记录不同 token 通过、同 token 失败。`late-401-overlay.json` 与探针源码同目录，可在旧仓库通过 `go test -mod=readonly -vet=off -count=1 -timeout=30s -overlay <overlay的绝对路径> -run '^TestMigrationProbeLate401$' -v .` 复跑，沿用上面的隔离环境。Go 源码和旧项目状态未改动。探针验证旧活动通道的一条交错，图标通道与新候选待验证。
