# TimeReview migration fixtures

## 本机手动启动

TimeReview 开发包版本见 [应用清单](../../apps/timereview/opendesk.app.json)。Windows 的本地记录和隔离测试见 [应用说明](../../apps/timereview/README.md)。以下步骤在 macOS 的桌面会话中，从 **OpenDesk 仓库根目录**运行。需要 Python 3.10+、仓库所需的 Go 工具链及本机构建工具，并已备好签名 Runtime。

```sh
python3 tests/timereview-tray/run.py --manual
```

这个入口复用 `dist/development/opendesk`，临时暂存当前 TimeReview 源码和 fixture helper。每次启动有新的私有 State、随机回环端口和文件凭据，使用合成账号 X-A。使用此入口体验登录、托盘和网页。若需要查看新版图标和提示文字，当前机器上已核对的诊断宿主可用以下同一入口。

```sh
python3 tests/timereview-tray/run.py --manual --runtime "$PWD/.runtime/build/timereview-host-volume/native-diagnostic/opendesk"
```

1. 在浏览器地址栏打开终端打印的 `http://127.0.0.1:<端口>/fixture/open`。页面回执会完成合成账号登录，无需输入密码。
2. 从菜单栏的 TimeReview 图标操作暂停／恢复、语言或「时间报表」。请求网页后，等终端提示页面就绪，再在地址栏打开同一回环地址。这里显示测试页。实际 Vue 报表走[本地服务和 Vue 联调](#timereview-本地服务和-vue-联调)。
3. 从托盘选择「退出程序」。终端返回后，查看启动时打印的 `.runtime/tests/timereview-migration/manual-*/`。正常退出会核对 Runtime 实例 socket、helper 控制端和 writer 锁，再关闭回环服务。再次启动会创建新 profile。

手动入口捕获托盘发出的 fixture URL，网页由使用者显式打开。系统默认浏览器、自然采样及自动回归各有独立验收。正常开发脚本 `./scripts/run_timereview_macos.sh` 同样使用签名开发 Runtime，但构建的是普通 helper，使用独立 Keychain 身份，缺少 `profile.json` 时采用产品 HTTPS 配置。上述合成试跑请使用 `--manual`，通过它把端点、凭据、启动项和数据限制在夹具内。

## 开机启动托盘定向验收

开机启动默认关闭。用户从 TimeReview 菜单决定是否随当前 macOS 用户登录启动。勾选跟随系统确认。关闭后，当前实例、采集 owner 和会话继续工作。界面语言、暂停／恢复及其他托盘操作延续原行为。

| 状态 | 菜单与动作 |
| --- | --- |
| 正常关闭／开启 | 单行「开机启动」／“Start at login”。开启且经系统确认后勾选。实点直接切换，菜单收起。 |
| 明确开启后需要授权 | 未勾选，显示「待授权」／“Permission needed”及「允许开机启动…」／“Allow start at login…”。菜单收起后显示 TimeReview 授权对话框，解释 macOS 需要许可。“打开系统设置”／“Open System Settings”打开登录项页面。“稍后”／“Later”、Esc 和窗口关闭都保留待授权意图。主行可取消待授权意图。 |
| 系统随后撤销授权或停用 | 刷新为未勾选，临时授权入口可重开同一个引导。主行可清除已保存的开启意图。系统恢复后刷新勾选并隐藏临时入口。 |
| 待确认或退出启动项尚未完成 | 用主行状态短语反馈。主行取消待确认意图或继续完成关闭。 |
| 保存／注册失败 | 菜单显示失败和简短原因，勾选跟随实际状态。可重试的失败继续原开启或关闭目标。 |
| 系统设置无法打开 | 本次操作显示手动路径「通用 → 登录项与扩展」。关掉提示后仍可主动从临时入口重试。 |

轮询、应用启动、切回和外部状态变化只读刷新。单次开关操作和授权引导进行期间合并重复点击。应用退出时结束引导并关闭自有资源。应用只建立临时授权对话框。验收需逐语言实点正常开关，检查菜单、窗口布局、键盘取消、关闭与窗口焦点，再用隔离回执核对显式打开设置的去向。状态变化期间核对无自动弹窗或登记写入，并注入保存和登记错误。关闭后用只读 owner、会话和合成活动 ACK 证明当前实例持续工作。

在 macOS 桌面会话中，从 **OpenDesk 仓库根目录**运行。命令使用已签名的诊断宿主、辅助功能和屏幕录制权限，以及已安装 Chromium 的 Playwright。本例读取全局 Playwright，项目能直接解析 Playwright 时可省略环境变量。

```bash
TIMEREVIEW_PLAYWRIGHT_MODULE="$(npm root -g)/playwright" python3 tests/timereview-tray/run.py --autostart-only --runtime "$PWD/.runtime/build/timereview-host-volume/native-diagnostic/opendesk"
```

命令用目标 PID 的原生 AX 预检后实点中英文托盘与授权对话框。隔离 profile 内的夹具模拟系统确认、待授权、停用、恢复和设置页打开结果，并注入写入失败验证重试。关闭后核对原进程、合成会话、报表与新活动 ACK。菜单与对话框截图、AX、只读 helper 状态和实际加载来源均写到命令打印的 `.runtime/tests/timereview-migration/autostart-*/`。真实系统授权、注销后登录和整机重启按 [D4 验收手册](../../docs/quality/timereview-d4-login-restart-runbook-2026-12-03.zh-CN.md) 在独立测试桌面和发布候选上进行。

### 旧版隔离安装

旧仓库 `dist/TimeReview.app` 当前严格签名校验失败。2026 年 10 月 7 日的历史隔离安装由 `outputs/live-ui-evidence/installed-manifest.json` 指定，记录中的 bundle 本轮仍通过严格签名校验。维护者从 `/Users/a0000/Documents/Codex/2026-10-07/timereview-midway-real-integration` 查看 `outputs/start-local-viewer.sh` 与 manifest 所述安装及 profile。历史启动需要该环境的回环 Midway 18001、MySQL 13306、Redis 16379 和前端 19100，以及该 profile 已有的隔离测试凭据。本轮未启动旧包。若需恢复历史现场，保留原隔离安装与 profile，避免覆盖安装或复制凭据。参见[旧版运行记录](../../../../workspace-old/timebank-log-go/docs/LOCAL-PROGRAM-STATUS-2026-10-07.md)。

### 验收入口

自动网页验证使用下文的无头 Chromium 入口。目标签名安装和隔离 Midway 就绪后，按[冻结 G1–G4](../../docs/quality/timereview-migration-acceptance-2026-12-03.zh-CN.md#资格与计分)补验。已有开发证据、未满足的前置和复跑索引见[开发证据](../../docs/quality/timereview-development-evidence-2026-12-03.zh-CN.md)，迁移决策见[设计](../../docs/plans/2026-12-03-timereview-opendesk-migration.zh-CN.md)。

## Legacy deterministic fixture

From the OpenDesk repository root, use Node.js and the legacy module’s Go toolchain with its dependencies already in the local module cache.

```sh
node tests/timereview-migration/run-legacy.mjs
```

The runner defaults to the sibling workspace checkout at `../../workspace-old/timebank-log-go` and accepts a checkout path as a positional argument. It uses the current legacy working tree, including its existing edits. Each invocation writes a private run directory under `.runtime/tests/timereview-migration/legacy-*/` with the commands, source fingerprints, overlays and raw Go output. The legacy checkout is read in place. Its module metadata is copied before running Go. The harness uses synthetic observations, test credentials, isolated State and loopback HTTP.

## Shared fixture

`fixtures/deterministic.json` follows section 5 of the legacy `docs/PRODUCT-REQUIREMENTS.md`. The contract uses account 42 and legacy configuration index 42. `observedAt` and `reportAt` are RFC 3339 times with explicit offsets. `foreground` holds the synthetic foreground values. `wantForm` is the complete single-value URL-encoded POST contract represented as a string map. The synthetic title values exercise title-enabled mode.

The main variant acknowledges F1 during the initial report, keeps F2 and F3 offline and replays them at `replayAt`. The late variant also holds F1 offline until that replay. A guard uses the referenced sample's foreground and report time, replaces the idle duration with `idleMs` and sets observation time to report time minus `ageMs`. The `late401` cases distinguish token equality. The replacement session must survive the old result in both cases.

## Legacy checks

- `baseline.ndjson` runs the 11 existing legacy regressions selected by the migration plan.
- `deterministic.ndjson` uses a per-monitor clock through a Go test overlay and calls the legacy observation and report methods at scheduled times. The receiver independently reads the disk queue before responding and captures the complete form. The driver reconstructs the monitor within the test process, verifies that a missing-code ACK preserves the queue, and verifies FIFO replay and durable removal with valid ACKs. The guard cases check the exact idle and observation-age boundaries.
- `late-401.ndjson` uses the unmodified legacy monitor and a barrier at its activity 401 callback. The legacy login callback commits a replacement to the test credential repository and publishes it before the barrier is released. The raw Go result must show that a different token preserves the replacement and that the same token clears it while retaining the queued activity. The runner reports this as `legacy-defect-reproduced` and retains the original exit status of 1. Other probe results cause the runner to fail.

## Target Go owner

From the OpenDesk repository root:

```sh
go test -race -count=1 -timeout=70s ./internal/timereview ./cmd/timereview-core
```

The target reuses the same F1–F3, idle, freshness and late-401 inputs. The target's application-level form keeps the title empty. Separate loopback and SQLite readback prove partitioning, invalid ACK retention, FIFO replay, full-database send suppression and failed ACK checkpoints. The HTTPS test trusts a local test certificate only after the default client has rejected it.

The Go host passes its approved HTTPS activity base, including any path prefix, as `timereview.Options.ProductBackend`. The same base belongs in `Session.Backend`. Without this option the owner uses literal loopback origins for isolated testing. One owner must have one clock and one private queue directory. `Owner.Disconnect()` cancels the in-flight request and keeps durable pending records for a future session. A stale completion yields `ErrSessionChanged`. `ErrUnauthorized` from `Flush` applies to the session that is current when its 401 is settled.

## macOS TimeReview tray and activity

Run from the OpenDesk repository root in the macOS desktop session with the fixed signed development Runtime and Accessibility and screen capture available.

```sh
python3 tests/timereview-tray/run.py --tray-only
python3 tests/timereview-tray/run.py
```

The runner stages the TimeReview JavaScript, Manifest and assets, then builds a separate helper with a deterministic observation source and loopback-only session configuration. It uses a private profile and a short Runtime HOME alias into the run directory. It verifies the effective Darwin instance socket and checks owner and writer locks at shutdown. Use `--runtime /absolute/executable` for a different signed App Mode executable, including the linked-app helper. Optional `--runtime-home` and `--evidence-dir` targets resolve within the repository's `.runtime`. Raw results include isolated fixture state and should stay local.

For the diagnostic bundle with a headless browser, run from the OpenDesk repository root with Playwright and its Chromium installed. This example resolves a globally installed Playwright module. Omit the environment assignment when the test can resolve Playwright locally.

```sh
TIMEREVIEW_PLAYWRIGHT_MODULE="$(npm root -g)/playwright" python3 tests/timereview-tray/run.py --tray-only --headless --runtime "$PWD/.runtime/build/timereview-host-volume/native-diagnostic/opendesk"
```

The helper compiled with the fixture tag records the actual browser requests in its private profile. The runner checks the receiver origin and destination, loads that URL in a fresh headless Chromium context, then waits for the fixture page's own JS beacon. The receiver uses the callback from the beacon to complete login for a synthetic account. Review the five status-item and menu captures alongside the AX inventory, helper states and PID/lock evidence. Omit `--headless` when qualifying launch through the default system browser.

To exercise the signed product's linked-app launch from the actual OpenDesk menu, run from the same directory.

```sh
python3 tests/timereview-tray/product_entry.py --mode business
```

Provide the product's absolute `Contents/MacOS/opendesk` path with `--runtime` if the recorded development bundle is elsewhere. The runner installs its ZIP in an isolated catalog, verifies the deployed files, clicks the actual menu route and reuses the tray and activity checks. The default report mode checks the two dashboard URL styles. An existing macOS development Runtime without `automation.app.updateTray` can exercise the actions and activity. In that case the three-state appearance checks record the visual gap.

The activity oracle reads SQLite independently before acknowledging an upload and checks the accepted loopback rows separately. A closed server connection after logout proves cancellation. A receiver writing a late status cannot prove the client processed that status. See the [development evidence index](../../docs/quality/timereview-development-evidence-2026-12-03.zh-CN.md) for actual runs and remaining release qualification.

## TimeReview 本地服务和 Vue 联调

目标是让开发者从干净的本地 SQLite 一条命令启动服务，关闭后用同一入口恢复数据，并用仓库中的实际 Vue 报表读回 Go helper 刚采集并补传的一批活动。验收输入是共享的 F1–F3 前台观测与时钟、合成账号 A（42）和 B（43）、两个互相隔离的回环服务 X 和 Y。F1 在 2026 年 12 月 3 日 23:59，F2 和 F3 在 12 月 4 日 00:00、00:01（北京时间）。

| 检查 | 观测点与通过条件 |
| --- | --- |
| F1 在线 | 接收端在首次提交前独立只读核对客户端 SQLite 队首，事件键及原表单一致。服务先持久提交，helper 收到数值成功 ACK 后持久出队。再次启动 helper 时仍为空。 |
| F2/F3 离线和恢复 | 停止 X 并确认 TCP 连接被拒绝，在跨午夜的原时刻采集后正常退出 helper。用相同入口和 profile 重启，核对完整队列、原六位墙钟、Unix 毫秒、账号和目标服务。缺失或字符串成功码都保留队首。恢复数值 ACK 后，服务按原 FIFO 提交，helper 再次重启仍为空。 |
| 重复、冲突和隔离 | X 重启后保留活动和账号。同键同表单增量为零，改内容及改归属被拒绝，A/B 的读写和 X/Y 同号账号的凭据隔离。Y 的精确午夜探针验明 12 月 3 日无该行，12 月 4 日包含 `.000000` 和 `.000001`。旧 Midway 按闭区间查询，精确午夜 `.000000` 会落入相邻两日。 |
| 实际报表 | 从真实登录表单进入报表，浏览器通过 Vite `/dev/` 读取同一 X 的 `days`。A 实点后一天，活动由 Editor 变为 Browser 和 Chat。B 两日均为空。网络响应的事件键、原时刻、毫秒和账号与 helper 证据逐条一致。 |
| 页面视觉 | 审查 A/B 两天截图中的日期控件、图标、图表、时间线与空状态。图标显示字形，通知和错误提示未遮挡内容，重要文本与控件没有裁切或错位。记录实际加载的 Vue 版本和源码来源。 |

服务可启动并同入口恢复、F1–F3 及隔离对账通过、两个账号的数据和截图通过，才记录本地联调完成。保存本轮命令、SQLite 对账结果、服务日志和截图路径。此处的采集是确定性夹具。签名 OpenDesk 产品菜单与托盘交互、自然 macOS 前台采样及 Midway/MySQL 实时合约分别记录，发布 G1–G4 继续按冻结规格验收。

从 OpenDesk 仓库根运行以下一行。需要 Python 3.10+。

```sh
python3 tests/timereview-tray/dev_server.py
```

服务只监听 `127.0.0.1:18001`。SQLite 在 `.runtime/tests/timereview-migration/dev-server/`，正常停止后用原命令重启即可继续使用。`timereview-a`（42）和 `timereview-b`（43）是首次启动时生成的合成账号。从 OpenDesk 根查看本地登录密码。

```sh
sqlite3 -readonly .runtime/tests/timereview-migration/dev-server/timereview-server.sqlite 'SELECT username, password FROM account ORDER BY id;'
```

在依赖已安装的 `todo-user-vue` 仓库根或磁盘隔离副本根运行 `npm run dev:timereview:local`，打开 `http://127.0.0.1:19100/login`，以合成账号登录并打开 `/todo/time-review`。Vite 将 `/dev/` 请求代理到 18001 并移除路径前缀。第二个后端可用 `--port` 和 `--state` 指定独立的回环端口及状态目录。两个账号同时验收需要普通密码登录入口，启动时清除 `TIMEREVIEW_LOCAL_FIXTURE`。使用隔离副本时记录实际运行目录，并核对 `src/`、`scripts/local/` 和 Vite 配置与 Vue 当前工作树一致。

服务接收当前桌面端的单条 `POST /app/todo/action/add` 表单，使用请求的 `Idempotency-Key`。同键、同授权账号及同原表单的重试返回数值成功码 `1000`，冲突返回 HTTP 409。支持 `loginSimple`、授权 `action/config`、`action/days`、`exe/dict`、`user/info/person` 和 `task/page`。应用词典和任务页为空，活动从服务器 SQLite 读取。Android `{times}` 批量写入、图标上传及生产登录流在本地服务范围外。

`days` 按原六位本地墙钟筛选 `[日初, 次日日初)`，保留活动的毫秒、事件键和账号。`--observe-queue <隔离 profile>` 启用独立只读检查，在新增活动提交前核对队首和原表单。状态目录里的 `ack-mode` 可设为 `missing-code`、`string-code` 或 `ack`。文件缺省时使用 `ack`。切回 `ack` 后由客户端自己的时钟重试。

### F1–F3 和浏览器复跑

先从 OpenDesk 根运行 `./scripts/build_timereview_helper.sh --fixture`。让出本轮使用的 18001 和 18002，再运行。

```sh
python3 tests/timereview-tray/check_dev_server.py
```

运行会打印事件键、六位墙钟、Unix 毫秒、账号、行数和私有证据目录。它从隔离 Helper 的 `serve/ctl` 入口运行，使用确定性的前台观测和时钟。将打印的绝对路径记为 `RUN_DIR`，从 OpenDesk 根重新启动同一服务器数据库。

```sh
python3 tests/timereview-tray/dev_server.py --state "$RUN_DIR/server-x" >> "$RUN_DIR/vue-backend.jsonl" 2>&1
```

从 Vue 根启动上述 Vite 入口，再从 OpenDesk 根运行浏览器验收。需要 Playwright、配套 Chromium 和 `sqlite3`。Playwright 全局安装时可设 `TIMEREVIEW_PLAYWRIGHT_MODULE="$(npm root -g)/playwright"`。

```sh
node tests/timereview-tray/check_dev_report.cjs "$RUN_DIR"
```

验收使用两个独立浏览器会话和实际登录表单。它通过 `person` 核对两个登录身份，以 2026 年 12 月 3 日及 4 日的 `days` 响应和页面时间线、总时长表核对活动，再将 API 响应的事件键及原时间与 helper 证据对账。截图在图标字体就绪、登录提示退出及图表动画结束后生成。逐张观察日期栏、图表、表格和空状态，记录视觉判定。浏览器检查只连接本地 Vite，页面数据由回环服务 SQLite 提供。

## macOS storage demo

From the OpenDesk repository root, use the fixed signed runtime in `dist/development` and a macOS desktop session with screen capture available:

```sh
python3 tests/timereview-migration/run-app-macos.py
```

The runner starts `tests/timereview-tray/storage-demo` at the usual `-app` entry under the test-only ID `com.opendesk.timereview.storage-demo`. It stages a bounded Go helper in its private temporary State directory. The first App process collects one F1 while the reserved loopback port is offline. The second App process reads the same queue and sends the frozen form and key. It verifies the row in SQLite before ACK, reads the receiver's committed row as account 42 and confirms account 7 sees zero rows. Each App process exits through the Runtime's SIGTERM lifecycle. The independent WindowServer evidence and screenshots are in the run's `collect/` and `replay/` directories. Evidence lands in `.runtime/tests/timereview-migration/app-core-*/`.

This demonstration uses synthetic observations and accounts. Native sampling, system credential integration, the tray-first production launch and the target service have separate acceptance criteria.
