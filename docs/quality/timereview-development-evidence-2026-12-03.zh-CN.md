# TimeReview 本地联调证据 · 2026-12-03

本页记录 OpenDesk `master` 的 `066f379b5bd39471572aea7c874f4eebee325d7a` 脏工作树上的 TimeReview 联调。先前 Go helper、本地服务与托盘综合联调使用 TimeReview 0.4.0，开机启动及授权引导分别使用 0.4.1 和 0.4.2，最低 Runtime 均为 2.9.0。复跑命令见 [联调说明](../../tests/timereview-migration/README.md#timereview-本地服务和-vue-联调)。

## 0.4.2 开机启动授权引导

本轮需求来自接续任务中的托盘反馈。状态、文案和回退路径见[定向验收设计与复跑命令](../../tests/timereview-migration/README.md#开机启动托盘定向验收)。在原 master 工作树交付，基线与本地 origin/master 同为本文页首 SHA，相关改动未提交或推送。

- **代码已修改。** 正常状态共用一行「开机启动」。系统确认后标记勾选。明确开启并得到待授权结果时使用 App Mode 的 `Dialog.confirm()`；临时入口重开引导，主行可取消保留的请求。设置页打开失败通过一次性回执显示手动路径。诊断宿主在对话框获得前台后可能继续持有焦点，TimeReview helper 仅在关闭时仍由本 Runtime 的 UI host 占据前台的情况下，恢复打开引导前的应用。TimeReview 为 0.4.2，OpenDesk 主产品仍为 2.9.0。
- **实际已加载。** 定向命令通过，证据在 `.runtime/tests/timereview-migration/autostart-7lprwhr2/`。实际进程为 Runtime 45420、业务 owner 45426、对话框 UI host 46823。待授权重启后为 Runtime 54701、owner 54706，两次入口快照相同。`provenance.json` 保存 Runtime 与 UI host 的 2.9.0 签名来源、构建文件和 SHA-256、脚本及 fixture helper 来源。签名完整性、Manifest、所需权限、脚本快照和运行中 helper 哈希均核对通过。运行前后只看到临时授权和当前操作反馈窗口，业务主窗为零。
- **视觉已确认。** 证据包含 49 张菜单截图、17 张对话框截图、485 份 AX 快照。逐语言查看正常／待授权菜单、引导和无法打开设置提示，核对勾选、临时入口、分隔、两行文案、按钮与留白。两种语言的引导窗口均为 440 × 153 pt。AX 提供窗口、按钮、位置与焦点，正文通过实际截图核对。诊断宿主显示对话框时可能尚未切到前台，键盘用例先实点标题栏再按 Esc，关闭后原前台 PID 恢复。
- **功能已验证。** 简中和英文实点开关、取消待授权、稍后、窗口关闭、Esc、重复点击、临时引导和显式设置路由。回执证明确认按钮才会发送设置请求。读回偏好和 plist 的 inode、mtime、文件校验信息，以及设置回执时间，确认系统变化和带待授权意图的应用重启期间没有登记写入、设置跳转或自动弹窗。保存和登记故障分别从菜单重试原目标。关闭后 PID、采集 owner、合成账号 X-A 会话连续，报表回执和新活动 ACK 出队均通过。两次托盘退出的 helper 状态、套接字与锁检查均通过。Go 普通和 fixture 测试及 Runtime 版本一致性检查通过。

原有托盘回归通过。签名诊断宿主的 `--tray-only --headless` 覆盖语言、三态图标与五态菜单、报表、账户、待办、暂停／恢复、单实例、会话恢复与正常退出。证据在 `.runtime/tests/timereview-migration/tray-5_pfzpeq/`。复跑见[托盘回归命令](../../tests/timereview-migration/README.md#macos-timereview-tray-and-activity)。

真实系统设置、授权／撤销／恢复、注销后登录和整机重启继续按 [D4 验收手册](timereview-d4-login-restart-runbook-2026-12-03.zh-CN.md) 在签名发布候选与独立测试桌面上安排。本轮使用隔离 profile 和合成会话，D4 与 G1 未计分。

## 0.4.1 开机启动托盘历史验收条件

依据冻结 D4、G1 和迁移设计中的「登录时启动」。从 TimeReview 托盘选择是否随当前 macOS 用户登录启动，沿用「开机启动」和紧随其后的「设置开机启动…」。其他菜单的顺序、图标、会话和暂停行为沿用现状。新的 profile 默认关闭。只读刷新尊重系统修改，只有明确点击才会写入当前 TimeReview 的启动意图和注册。取消后当前实例继续工作。

| 可见状态 | 通过条件 |
| --- | --- |
| 已关闭、待系统确认、未生效 | 均不勾选，能从菜单开启、取消未确认设置或重试未生效的设置。 |
| 已开启、待系统授权、系统已禁用 | 只有确认可自动启动时勾选，待授权时看得到系统设置入口。系统启用或停用后，回到菜单看到重新查询的状态，无需重启应用。 |
| 保存、注册或设置页打开失败 | 菜单显示简短的原因和下一步，有重试动作时才显示可重试。重新查询时保留已知的实际勾选。 |
| 关闭未完成或不可用 | 勾选仍以有效注册为准。关闭未完成时再次点击继续关闭。不可用时显示禁用的操作。 |

中文和英文都核对实窗菜单中的字形、宽度、对齐、提示文字和勾选。以同一 App Mode 入口的可执行文件、签名、PID、脚本及 helper 哈希确认实际来源。AX 测试操作前从该 PID 的菜单中查找唯一、可用的行，操作后独立读取私有 profile 的状态。使用签名诊断 Runtime 与隔离夹具模拟系统响应，记录截图、AX、状态和退出情况。真实系统设置授权、撤销、恢复与下一次登录使用发布候选和独立桌面上的 D4 验收。

### 0.4.1 隔离托盘结果

最终定向证据位于 `.runtime/tests/timereview-migration/autostart-eo1rwazt/`。从仓库根目录按[定向验收命令](../../tests/timereview-migration/README.md#开机启动托盘定向验收)运行，`run.json` 为通过。

- **代码已修改。** TimeReview 包递增到 0.4.1。菜单区分实际注册、待授权、系统停用、尚待确认和失败。设置入口下显示简短说明。保存失败保留已确认的勾选，重试继续原开启或关闭意图。旧 LaunchAgent 路径、设置入口和单实例启动方式继续沿用。
- **实际已加载。** 诊断 Runtime 2.9.0 与配套 UI host 通过严格深度签名校验。辅助功能和屏幕录制获授权。`provenance.json` 记录固定宿主的路径、签名和组件哈希、暂存脚本及夹具编译来源。当前仓库、暂存目录和证据的脚本及本地化哈希一致，实际入口快照和运行中的 helper 哈希与暂存版本一致。运行的 PID 17641、唯一业务 owner 17645，WindowServer 探针记录零业务主窗。
- **视觉已确认。** 26 张实际菜单截图与 257 条 AX 观察保留在 `autostart/`。逐语言核对关键状态的截图，标签、分隔和勾选显示完整，提示行采用 macOS 的禁用菜单项样式，菜单随内容宽度变化。保存失败时仍启用的启动项保留勾选，注册失败且没有启动项时未勾选。完成版探针先对实际状态图标做无输入命中核对，再实点图标。早期探针在 `autostart-cpaq3obk/`、`autostart-_xdw1rpz/`、`autostart-yti9u6w6/` 存下了未确认的菜单展开，未在同一会话重放业务动作。
- **功能已验证。** 中英文实点开启、关闭与设置入口，验证隔离模拟的确认、授权、停用和恢复，以及设置页打开失败后再次点击。通过偏好和 plist 的只读校验证实系统状态刷新未改写文件。两种写入故障均通过同一菜单动作重试成功。关闭后原 PID、owner 和合成账号 X-A 连续，报表可打开，新活动收到了回环 ACK 并出队。退出后复核套接字和写者锁。见 `checks.json`、`autostart/state.jsonl` 和 `autostart/after-autostart-*.json`。普通和 fixture 标记两个 Go 测试入口、Runtime 版本一致性及诊断宿主 Manifest 校验均通过。

同一签名诊断宿主与最终探针另通过 `--tray-only --headless` 回归，见 `.runtime/tests/timereview-migration/tray-3j0z14c0/`。覆盖原有托盘五态、页面请求、单实例、会话恢复与正常退出。

系统设置的打开和授权状态使用夹具响应。真实设置页、批准／拒绝／撤销／恢复、注销后登录与整机重启待具备签名发布候选、独立测试桌面和后续操作窗口后执行。当前日用账号的系统登录项没有改动。本轮未给 D4 或 G1 计分。见 [D4 验收手册](timereview-d4-login-restart-runbook-2026-12-03.zh-CN.md)。

## macOS 隔离手动入口

- **代码已修改。** 托盘 runner 新增 `--manual`，复用隔离 helper、回环接收器和合成账号。使用者显式访问终端打印的回环入口，接收器只跳转到当前捕获的同源夹具页面。启动使用新的私有 State，退出核对 helper、实例 socket 与锁，并关停接收器。按[本机手动启动](../../tests/timereview-migration/README.md#本机手动启动)复跑。
- **实际已加载。** 固定 `dist/development/opendesk` 和已核对的诊断 Runtime 均为 2.9.0，两份 bundle 通过严格深度签名校验。诊断实测在 `.runtime/tests/timereview-migration/manual-95xswgfs/`。暂存入口与实际脚本快照 SHA-256 一致，已安装 helper 和 fixture 构建哈希一致。`provenance.json` 记录可执行文件与配套 UI host 的哈希、签名和构建信息。独立探针看到一个 helper、零业务主窗。
- **视觉已确认。** 诊断实测的 `manual-launch/menu-signed-in.png` 和 `status-signed-in.png` 显示已登录菜单和蓝橙跟踪图标，菜单内容完整。原生 AX Help 和 Description 同为「TimeReview — 正在为 X-A 记录活动。」固定开发宿主有菜单，提示文字仍为静态 TimeReview。五态视觉以既有 `native-tray/tray-95xml3tl/` 为准。
- **功能已验证。** 按 README 的两种命令实际启动。烟测实点「时间报表」及「退出程序」，用无头 Chromium 访问手动入口，核对 `/login`、`/dashboard` 页面回执和 X-A 会话。固定宿主最终复跑在 `.runtime/tests/timereview-migration/manual-2n0u0maz/`，连续请求同一报表两次均有终端就绪提示及页面回执。两份 `checks.json` 记录锁与 helper 退出检查，`cleanup-check.json` 记录 Runtime、helper、回环 listener、实例 socket 和临时 HOME 别名已释放。自然采样和系统默认浏览器实际拉起仍按发布条件分别取证。
- **旧包只读复核。** 旧仓库 `dist/TimeReview.app` 缺签名声明的资源，严格校验失败。2026 年 10 月 7 日启动器对应的 `installed-manifest.json` 所指历史隔离包仍通过严格校验。未启动旧包，未读取其凭据，未修改历史安装或 profile。

## 诊断宿主托盘补验条件

采用[迁移需求的设置与状态](../plans/2026-12-03-timereview-opendesk-migration.zh-CN.md#设置与状态)以及冻结表 C1、D2 的适用开发场景。使用现有 TimeReview 0.4.0、固定诊断 Runtime、干净私有 State、原生 AX 观察器、回环接收器与合成账号 X-A。修改范围为联调夹具、runner 和验收记录。浏览器路径由夹具记录 App 请求的实际 URL，先校验回环来源和目的页面，再用无头 Chromium 接收页面 JS beacon。系统默认浏览器实际启动另列。

| 场景 | 观测与通过条件 |
| --- | --- |
| 来源与隔离 | 保存实际启动路径、Runtime 和配套 UI host 的哈希与签名、同入口权限报告、脚本及 helper 的哈希、PID、私有 State 和单实例 socket。核对已加载的脚本副本和 helper、一个业务 owner、零额外业务窗口。 |
| 菜单栏五个状态 | 依次观察未登录、X-A 跟踪、暂停、恢复、注销。逐态核对图标字形、真实 tooltip 的语言与授权用户名、菜单顺序和文字、显隐、启用及勾选。每态保留菜单栏截图、菜单截图和 AX 原始数据，观察截图裁切、错位与无关遮挡。实点动作后单独读取 helper 状态。 |
| 登录、网页与语言 | 首次仅一条登录请求，隔离回调恢复 X-A；实际菜单发起的报表覆盖 hash 和普通 query，保留已有参数及 native 语言参数。切换语言后再打开，并核对账户、待办导航的回环 URL。保留原生 URL 捕获和网页 beacon 两种记录。 |
| 重复启动与清理 | 在运行中启动同一入口，次实例正常退出，旧 PID、socket 与唯一业务 owner 保持。用菜单正常退出，核对进程、instance socket 和 writer 锁已释放。用同一 profile 重启，有效会话恢复且无新登录请求，再实点注销并正常退出。 |

以上功能与视觉证据全部通过且能用同一命令复跑，才记为诊断宿主托盘完成。无实窗或证据缺口时保留失败项与复跑命令。正式发布仍按 G1–G4 的签名安装、独立桌面测试主体、自然采样和目标服务条件验收。

## 当前复跑 · dev-loop-nr7aoc0v

证据目录为 `.runtime/tests/timereview-migration/dev-loop-nr7aoc0v/`。OpenDesk 工作树仍在 `master@066f379b5bd39471572aea7c874f4eebee325d7a`，Vue 仍在 `dev-quasar@3f8a10613df4d87cb7a76f6bb71fcac5fcd17d20`。变更未提交、未推送。

### 本地服务和 helper

- 从 OpenDesk 根运行 `python3 tests/timereview-tray/dev_server.py` 两次，使用默认路径及同一 SQLite，两个 PID 正常结束。两次 `/health` 均就绪，SQLite 哈希、两个合成账号及零活动的初始状态一致。见 `default-restart.json` 和 `default-start.log`。
- 从 OpenDesk 根运行 `./scripts/build_timereview_helper.sh --fixture` 和 `python3 tests/timereview-tray/check_dev_server.py`。F1 首次提交前由接收端独立读取并匹配队首和完整表单。数值 ACK 持久出队，原入口重启后查空。X listener 停止期间 TCP 连接被拒绝，F2/F3 跨午夜按原账号、后端和时刻入队。正常退出及重启保留队列，缺失和字符串 ACK 保留同一队首，恢复数值 ACK 后按 FIFO 提交并出队，再重启查空。
- X 重启后读回 A 的 1、2 行，B 均为零。重复增量为零。同键冲突、异账号写入、未授权读取和 X token 在 Y 使用均被拒绝。Y 的正对照分别为 A 三条、B 一条，精确午夜的半开窗口通过。见 `result.json`、`server-x.jsonl` 和 `server-y.jsonl`。

| 样本 | 事件键 | 墙钟 | Unix 毫秒 |
| --- | --- | --- | ---: |
| F1 Editor | `VWHNCP7GF37JVGA7D33E2MAJT4` | 2026-12-03 23:59:00.042125 | 1796313540125 |
| F2 Browser | `RPIZFKKW4KN5UM5UA6JZOHNL37` | 2026-12-04 00:00:00.042250 | 1796313600250 |
| F3 Chat | `QQRVT2H6MYW2VS3ROVHJGENZGV` | 2026-12-04 00:01:00.042375 | 1796313660375 |

### Vue 页面

- **代码已修改。** 本地 Vite 让 Quasar 图标内层继承包内 Material Icons 字体。关闭本地模式无关的壳层插件加载及成功操作、空任务提示。保留失败反馈，汇总表在没有词典别名和标题时显示活动名。浏览器检查让图表时钟从夹具时刻推进。前后诊断见 `vue-before-diagnostic.log` 和 `vue-font-span.log`。
- **实际已加载。** 从 OpenDesk 根按说明以 `--state "$RUN_DIR/server-x"` 重启服务，从磁盘隔离 Vue 副本根运行 `npm run dev:timereview:local`。逐文件核对当前 Vue 源码、Vite 和启动脚本。`vue-workdir.txt`、`vue-provenance.txt` 记录路径及哈希，`vue-served-style.txt` 记录实际响应。Vite 的 `/dev/` 继续代理 18001，插件入口仍返回 403。
- **功能已验证。** 运行 `node tests/timereview-tray/check_dev_report.cjs "$RUN_DIR"`。两个独立无头 Chromium 会话用实际登录表单和 `person` 核对账号。A 点「后一天」从 Editor 切换至 Browser、Chat，时间线和总时长表均显示原活动名称。B 两日为零。三个事件键、六位墙钟、毫秒和账号与同一 SQLite 完全一致。四页无失败 HTTP 响应或外网请求。请求恢复与会话定向测试 72/72，见 `vue-unit.log`。
- **视觉已确认。** 1440×1200 桌面视口的四张 `vue-*.png` 覆盖两账号两日期。五个工具栏图标为约 24px 的实际字形，通知数为零，截图包含图表、完整表格和空状态。见 `vue-result.json` 及四张截图。
- 磁盘隔离副本供本地复跑。上一轮 Vue RAM 卷在保存依赖和证据后已分离，见 `vue-ram-detach.log`。公共构建卷仅回收已确认的失败安装 `node_modules`，保留安装日志、缓存、原生构建和历史证据。

### 诊断 Runtime 2.9.0 托盘 · 通过

- **代码已修改。** 夹具在隔离 profile 启用现有 URL 捕获，从 stdin 将实际请求交给无头 Chromium。AX runner 根据当前唯一的语言行悬停展开子菜单，等指定叶子出现后才按下。注销后先只读核对完整菜单已刷新，再打开执行退出。保留中间失败证据 `native-tray/tray-41ed70hh/`、`tray-ys524p05/`、`tray-yswx0u9h/`。
- **实际已加载。** 最终运行 `native-tray/tray-95xml3tl/`，同一命令复跑亦通过，见 `tray-j5b8ostq/` 和 `tray-yginlzo0/`。Runtime `com.opendesk.cli` 和配套 UI host `com.opendesk.cli.ui-host` 均为 2.9.0、ad hoc 签名。深度签名校验通过，同一 Runtime 的辅助功能和屏幕录制均已获授权。`provenance.json` 保存两者及脚本、helper 的哈希和 State。两个实际 Runtime 的脚本快照均与暂存入口一致，实际运行的 helper 哈希与夹具构建一致。WindowServer 记录零业务主窗，UI host 文件已核对，托盘场景未启动独立 UI host 进程。
- **视觉已确认。** 逐张观察五组菜单及菜单栏实窗截图，三种图标分别为红色告警、蓝橙跟踪、蓝橙灰暂停。恢复图标与跟踪一致，注销后回到告警。菜单行、分隔及子菜单箭头显示完整，无裁切、错位或遮挡。原生 AX Help 和 Description 五态均匹配，首启简中，切到英文后已登录态包含 X-A，注销后显示 Signed out。见 `visual-review.json`。
- **功能已验证。** 实点菜单验证语言、报表、暂停、恢复、注销、退出，并验证夹具登录项的设置和取消。第一次 Runtime PID 75365、业务 owner 75451，次启动 PID 75891 正常退出并保留原 owner。正常退出后重启得到 78015、78179，有效会话继续使用 X-A 且无新登录请求。两次菜单退出均成功，实例 socket 与锁释放，两个 Runtime 和业务 owner 已离开进程表。见 `checks.json`、两轮 `instance.json`、`state.jsonl` 和 AX 记录。
- **网页回执已验证。** 原生请求捕获与接收端 JS beacon 逐条对账，六次均对应。初次登录回调建立 X-A 会话。报表 hash 与普通 query、原参数、切换前后的语言及 `uiLocaleSource=native` 均通过，账户和待办也命中预期回环页面。系统默认浏览器实际拉起本轮未验收。复跑命令见[原生联调说明](../../tests/timereview-migration/README.md#macos-timereview-tray-and-activity)。

### 先前托盘入口与自然采样

- 当前的 ad hoc 诊断宿主通过签名完整性检查，同一可执行文件的辅助功能和屏幕录制均获授权。`python3 tests/timereview-tray/run.py --tray-only --runtime "$RUNTIME" --evidence-dir "$RUN_DIR/native-tray"` 加载了隔离 App Mode 和夹具 helper，记录了 PID、单实例 socket 及脚本哈希。等待默认浏览器的 `/login` JS 回执超时，未到达托盘三态实窗检查。见 `native-diagnostic-permissions.json`、`native-tray/tray-8p95tj63/` 中的 `run.json`、`provenance.json` 和 `first-launch/instance.json`。
- 历史签名 OpenDesk 产品菜单实点使用回环 `/fixture/readback`，证据在 `.runtime/build/timereview-host-volume/live/product-entry-6jhgn_rh/`。该轮的旧宿主三态图标及 tooltip 核对未通过。当前轮的真实 Vue、诊断宿主启动和历史签名菜单属于不同执行入口。自然 macOS 前台采样需要独立桌面测试主体和目标签名安装，本轮未运行。

## 上轮开发证据

本轮主证据目录为 `.runtime/tests/timereview-migration/dev-loop-k77fnr_o/`。`result.json`、`server-x.jsonl`、`server-y.jsonl` 记录确定性前台观测、正常退出和重新启动、服务停止与恢复、无效 ACK、SQLite 队首和服务端对账。`vue-result.json` 和四张 `vue-*.png` 来自隔离 Chromium 会话。Vue 使用 `todo-user-vue` 的 dev-quasar/3f8a106 工作树源码和现有本地 Vite 入口，隔离副本的 src 与原工作树逐文件核对一致，18001 指向同一服务端 SQLite。

| 样本 | 事件键 | 墙钟 | Unix 毫秒 | 账号 | 服务提交后累计 |
| --- | --- | --- | --- | ---: | ---: |
| F1 Editor | `6XINYO3VTZ6ZTNBHXVTAQMB2RJ` | 2026-12-03 23:59:00.042125 | 1796313540125 | 42 | 1 |
| F2 Browser | `JKYGWCCKRFFJCHI5IW4PRXN5RN` | 2026-12-04 00:00:00.042250 | 1796313600250 | 42 | 2 |
| F3 Chat | `LQDGCN74PZQSOKSZVOBIVHSQJJ` | 2026-12-04 00:01:00.042375 | 1796313660375 | 42 | 3 |

- 三条标题均为空。服务独立只读查询客户端 SQLite，在每次首次提交前看到了同键、同表单的队首。停止 X 后实际收到 TCP 拒绝，F2/F3 仍落盘。正常重启后，缺 `code` 和字符串 `code` 均保留队首。数值 ACK 后按原顺序出队，另一次 Helper 重启仍为空。
- 服务重新启动后，X/A 两日读回 1 行和 2 行，X/B 均为 0 行。重复请求增量为 0。相同键的不同内容及异账号写入被拒绝，X token 在同号账号的 Y 服务上也被拒绝。用最终代码另在 18011 和 18012 复跑通过，结果在 `dev-loop-ratt_z9l/result.json`。
- Vue 通过实际登录表单、词典 GET、授权 `days` 和任务页打开报表。A 实点「后一天」后从 Editor 切换为 Browser 和 Chat，B 两日均显示无活动。事件键、原时间和毫秒由浏览器实际网络响应对账，活动名称和分钟由页面时间线核对。截图仍显示本地壳层的通知和图标字体缺失，因此视觉验收未通过。Vite 隔离规则拦截了 `/dev/app/extension/install/page` 等壳层请求。
- 签名产品托盘入口的上轮回环证据在 `.runtime/build/timereview-host-volume/live/product-entry-6jhgn_rh/`。该轮使用 `/fixture/readback` 并经过实际菜单，本轮使用 `days` 及实际 Vue 报表并从 Helper 入口启动。旧签名宿主的三态图标与 tooltip 未通过实窗核对。旧请求连接关闭只证明客户端取消。
- 当前 Go 隔离 Helper 已重新构建。internal/timereview 和 apps/timereview/native/bridge 的图标定向测试均通过，日志为 icon-tests.log。


## Midway 合同及发布门槛

已读取 `todo-admin-midway` 的 `dev/df17da6`（Cool 7.0.0-beta4、Midway 3.12.3）和 `todo-admin-midway-cool8-operate` 的 `upgrade/cool8-operate/90e0fd2`（Cool 8.0.8、Midway 3.20.24）。候选包含工作树里的鉴权改动。两份 `src/modules/todo/service/action.s.ts` 一致。两版支持单条桌面表单、按授权账号查 `days` 和 `exe/dict`。Vue 的 Android 原生分支调用 `{times}`，两版单条写入没有该批量处理。

两版 Midway 按闭区间读六位 `DATETIME(6)`，因此按源码精确午夜 `.000000` 会在相邻两日查询中出现，`.000001` 只归新日。全局 `createTime` 主键可发生跨账号碰撞。重试只比较旧库实际持久的字段，`timestamp`、`from`、`name` 和 `hwnd` 无独立持久列。开发服务使用客户端事件键和完整原表单，按半开自然日查询。Y 的精确午夜探针在旧日返回 0 行，在新日保留 `.000000` 与 `.000001`；同墙钟、不同账号及不同事件键另有正向对照。当前线上部署版本未核实。

历史旧 Midway 的 2026 年 10 月 7 日证据记录 13/13 API 检查、两账号数据库与 `days` 的 36/36 和 0/0，以及同毫秒的六位键分离。Cool 8 有双时区的离线归档。当前复跑中，三个候选均没有安装 Midway 锁定依赖，已有 npm 缓存各缺超过 1,200 个非可选条目。历史 Cool 7 的 Docker socket 不可用，Cool 8 现有启动产物未加载 `todo` 模块。本机原 Homebrew `mysqld` 缺 `libabsl_base.2508.0.0.dylib`。

本轮复用了 Cool 8 候选带的 arm64 MySQL 8.4.11 及本机 Redis 8.4。从 OpenDesk 根运行复制留证的 `python3 "$RUN_DIR/check_target_storage.py"`，使用新的磁盘数据目录及私有 Unix socket，关闭 TCP。MySQL 按候选实体重建合成活动表，验证闭区间下 `.000000` 在两日查询中出现、`.000001` 仅在新日，半开查询将两条都留在新日，跨账号同墙钟写入返回 1062。Redis `PING` 返回 `PONG`，两进程正常退出。见 `midway-readiness.json` 和 `target-storage-result.json`。Midway 应用未启动，真实 HTTP 鉴权、重试分支、ACK 和目标库的联合读回、图标上传均未验收。Android `{times}` 仅核查输入形状与当前单条实现。

本轮复核到 Cool 8 的另一份构建含 `todo`，构建清单标记 `BUILD_ONLY_NOT_RUNNABLE`。三个候选仍无法解析所需的锁定运行依赖，当前未找到可启动且与发行合同相符的隔离实例。

| 候选基线 | 锁定依赖 | 源码指纹 |
| --- | --- | --- |
| Cool 7 `dev@df17da6f87ebb4d414b2bbf9f5862cae70badad6` | Cool 7.0.0-beta4，Midway 3.12.3，TypeORM 0.3.17，mysql2 3.6.1，ioredis 5.6.0 | 锁 `452e68fb095d2761fffac76efd194bb73301d182e4eca2da2bfa22dcc81114ab`，隔离配置 `e513dfb690dd250a020d04e811ee0dd424d2b034973ed5b25fb98e2087537f86` |
| Cool 8 `upgrade/cool8-operate@90e0fd29a346396be59c32625fb59200e12db1c5` 加本地鉴权和启动配置改动 | Cool 8.0.8，Midway 3.20.24，TypeORM 0.3.20，mysql2 3.6.1，ioredis 5.4.2 | 锁 `da1323a0d56533170c02b2a711e02ebe6f588e8ed3a907bc240aa436321fbf76`，隔离配置 `55578d9da8ca4cbbbba0934b485542de703852a86c48b0e1c11e8431b532dd2e` |

两份源码 `todostudy.schema.sql` 的 SHA-256 均为 `920857a2db86c1e8a4ff2c7d961a9471320e4550f150ca174bd518dbcdb711e5`。隔离源码用回环 HTTP 18001、MySQL 13306、Redis 16379，关闭 ORM 同步及 Cool 的库／菜单初始化。复查时三个端口均无监听，目标服务版本、实际加载配置及目标库 `SHOW CREATE TABLE` 的签名或哈希待固定。候选源码新增冲突后只比较现存行，删除是硬删除。按该实现推断，删除后同键可能重新插入，需由目标合同确认并实测。现有 MySQL／Redis 存储探针及历史 HTTP 证据已复用。

| 门槛 | 当前可用证据和剩余前置 |
| --- | --- |
| G1 | 已有签名开发宿主托盘、回环登录和报表回执。未找到本轮目标签名安装和独立测试桌面，未运行目标包默认浏览器、自然采样、目标 ACK／持久出队、授权报表及真实睡眠恢复。 |
| G2 | 夹具使用文件凭据和合成账号。待目标签名身份、隔离测试 Keychain、两授权测试账号及跨后端同号账号就绪，补系统凭据和账户验收。 |
| G3 | 旧仓库包签名校验失败，历史隔离安装通过。待备齐双旧源隔离副本、受管旧候选与共享启动栅栏、可升级回滚的目标候选及目标持久库观察器，补导入、重导和回滚。历史现场继续保留。 |
| G4 | MySQL／Redis 存储探针可复用。待冻结实际 Midway 目标并提供可启动隔离副本、锁定依赖与独立测试库，复核其实际配置和 schema 后验 HTTP 鉴权、数值 ACK、删除后同键重试、跨账号冲突及授权 `days`／DB 联合对账。 |

真实登录项与下次 macOS 登录待同一目标签名安装和独立桌面账号就绪后覆盖。未访问生产。

冻结表的 26 个用例继续按目标版本逐行计分，部分证据按零计。开发结果未计入发布分，G1–G4 未通过正式验收。参见 [冻结验收](timereview-migration-acceptance-2026-12-03.zh-CN.md)。
