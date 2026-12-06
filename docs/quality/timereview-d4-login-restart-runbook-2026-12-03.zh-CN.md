# TimeReview D4 · macOS 登录启动与整机重启验收

本手册接续冻结验收 D4（4 分），为 G1 提供真实登录启动证据。macOS 用户登录触发 LaunchAgent。整机重启用例仍需在重启后登录指定用户，并单独记录关机前、系统重新引导和用户登录三个时点。D4 其余条件按冻结规格核验，G1 仍需同一签名安装完成 A3–A5、C1、D1–D4 的全部判据。 [冻结验收 D4](timereview-migration-acceptance-2026-12-03.zh-CN.md#d--桌面与发布20-分) · [资格与计分 G1](timereview-migration-acceptance-2026-12-03.zh-CN.md#资格与计分)

**当前状态（2026-12-03）**。真实注销后登录、系统授权／拒绝／撤销／恢复及整机重启均待运行。发布签名候选、独立测试桌面与后续操作窗口待填。仓库当前开发 Manifest 为 TimeReview 0.4.2、最低 Runtime 2.9.0、ID `com.opendesk.timereview.dev`。开发托盘使用隔离夹具。 [开发证据](timereview-development-evidence-2026-12-03.zh-CN.md#042-开机启动授权引导) · [开发 Manifest](../../apps/timereview/opendesk.app.json)

## 暂停前填写的验收记录

先在证据目录建立 `D4/handoff.md`。每次注销或重启前更新本表、对应的系统快照和下次预期，再把同一份交接留在测试用户重新登录后仍可访问的本地磁盘。若换包、移动入口、更换 profile 或改变注册配置，标明变化并为新组合重新取得对应证据。

| 字段 | 开跑前填写 |
| --- | --- |
| 运行与责任 | 运行 ID、当前用例、执行者和独立复核者、待续作步骤、约定的注销／重启时间、证据目录绝对路径均待填。 |
| 目标机与用户 | 测试机代号、macOS 版本及 build、架构、时区、独立测试用户代号与 UID、测试家目录与实际 TimeReview profile 绝对路径均待填。 |
| 冻结来源 | 候选源码 SHA，或 SHA 加未提交内容的可校验快照，实际 App 版本、Runtime／UI host 版本及构建来源、Manifest ID、宿主 bundle ID 与 Team ID、发行渠道均待填。 |
| 签名候选路径和 SHA-256 | 签名发布件（如有 ZIP／DMG）的绝对路径与 SHA-256、已安装的签名宿主 `.app` 绝对路径与包内文件 SHA-256 清单路径及清单哈希均待填。OpenDesk 小应用渠道另填安装 ZIP 的哈希、实际 catalog 安装包根目录及其文件清单哈希。 |
| 实际执行文件和脚本 | 正常入口、实际 Runtime（含适用的 linked-app）、配套 UI host、Manifest、`main.js`、`tray.js`、`native/autostart/launch.sh`、包内及运行中 helper 的各自绝对路径和 SHA-256 均待填。 |
| 注册与期望 | 规范化 data root、profile、LaunchAgent label、plist 路径和存在时的 SHA-256、实际 `ProgramArguments`、应用状态与 OS 状态、旧端状态、合成账号代号和 fixture 标识均待填。 |
| 跨边界记录 | 操作前 boot time、GUI 会话登录时间、旧 Runtime／owner PID 和启动时间、恢复上次窗口选项、计划操作及预期、预先约定的观察时限、只读观察者和覆盖情况均待填。 |

## 开跑前置

1. 冻结目标渠道、正式入口和安装位置。OpenDesk 小应用渠道从获准的签名 OpenDesk 托盘实点已安装的 TimeReview，核对当前 catalog 副本及签名宿主内实际执行的 linked-app。独立 `.app` 渠道从已记录路径由 Finder 双击，核对 `Contents/Resources/AppMode/` 和实际执行路径。每个声明支持的渠道分别取证，同轮固定入口和 profile。对于 OpenDesk 小应用，记录 System Settings 里实际归属的宿主和目标 label，避免把宿主的其他后台项计入 TimeReview。
2. 存档实际 staging、校验、签名、公证及安装命令与工作目录。核对 Manifest、托盘资源、启动脚本、普通 macOS helper 都来自冻结输入并进入对应安装布局。签名要覆盖宿主和其交付组件，按渠道记录公证状态。外部 catalog 副本另留安装件与实际文件的完整性证据。可用 `codesign --verify --deep --strict --verbose=2 "$candidate_app"` 与 `codesign -dv --verbose=4 "$candidate_app"` 取宿主证据。使用本次入口对应的可执行文件做 `permissions status --json` 只读预检，按实际执行身份核对本轮所需权限。仓库的 `main.js` 与原生控制器目前都检查开发 Manifest ID。若冻结渠道采用其他 ID，先核验签名候选的兼容实现，尚缺则记录阻塞。 [打包技能](../../workflows/script-app-packaging/skills/build-script-app/SKILL.md) · [安装与打包入口](../api/script-app-packaging.md) · [App Mode 入口](../architecture/app-mode-desktop-launch.md#macos-released-app)
3. 只在另行安排的测试窗口使用独立 macOS 测试用户和合成桌面。预先在私有 profile 配置受控隔离服务，核对实际后端、登录、站点和报表地址。当前普通 helper 的 `profile.json` 缺失时会采用产品地址，须在首次启动前确认配置生效并能隔离生产流量。先用合成账号按正常登录路径建立有效会话，记录脱敏账号、后端标识和已提交会话的只读投影，验后端在注销／重启后仍可达。只使用测试用户及候选身份下的测试凭据，保留应用状态，勿复制旧凭据、导出 Keychain 内容或记录回调 state。真实登录项步骤使用启用原生注册的候选。`timereview_fixture` 构建只在 profile 内模拟注册。 [会话配置](../../apps/timereview/native/session/profile.go) · [helper 与隔离夹具](../../apps/timereview/native/bridge/README.md)
4. 新装默认关闭与迁移旧开启意图分别使用干净、可追溯的起始状态。旧开启分支只用受管签名旧候选和合成旧资料。冻结旧安装路径／哈希、设置与独立 OS 启动状态，备份旧资料和回退入口。验证旧注册关停、旧 owner 和 worker 全部退出、切换栅栏及持久化允许端已交目标，再应用已证实的旧开启意图并启用目标注册。目标取得所有权前保持关闭。无法识别旧项、未完成交接、缺少受管旧入口或回滚输入时，旧开启分支记为受阻。历史安装及资料按原样保留。 [迁移设计的交接与回滚](../plans/2026-12-03-timereview-opendesk-migration.zh-CN.md) · [冻结验收 D5](timereview-migration-acceptance-2026-12-03.zh-CN.md#d--桌面与发布20-分)

## 同一目标的识别与取证

- 应用意图来自 `<profile>/start-at-login.json` 或明确记录的初始缺省，当前状态取辅助进程只读 `state` 的 `startAtLogin.{desired,checked,state,errorCode}`。OS 侧单独取登录项设置截图、plist、`launchctl print` 和 `print-disabled`。当前实现的 label 为 `com.opendesk.timereview.` 加规范化 profile 绝对路径 SHA-256 的前 32 个十六进制字符，真实 plist 位于测试用户的 `~/Library/LaunchAgents/`。注册仍在、意图开启、系统允许、任务已加载及当前进程存活分别记账。macOS 13 起源码通过 ServiceManagement 查询 legacy URL 授权，页面位置和实际反馈按测试系统取证。 [原生控制器](../../apps/timereview/native/autostart/controller.go) · [macOS 系统查询](../../apps/timereview/native/autostart/system_darwin.go) · [设置入口](../../apps/timereview/native/autostart/system_darwin.m)
- 正向用例把 OS 中目标 label 的启动记录／PID、进程执行路径和参数、归属 UID、启动时间及每次产生的 `<data-root>/launch.*` 日志目录互相核对。plist 应指向 `/bin/sh`、包内 `native/autostart/launch.sh`、实际 Runtime、实际包目录与 data root，且为 `RunAtLoad`。脚本以同一 data root 运行固定入口、使用该目录下 Scheduler DB，再以 `exec` 进入 Runtime。CLI argv 中出现脚本参数、PPID 为 `1` 或同会话新建日志都只能作旁证。开启动作本身可通过 `bootstrap` 产生同会话启动记录，先记录并隔开。 [LaunchAgent 生成](../../apps/timereview/native/autostart/controller.go) · [启动脚本](../../apps/timereview/native/autostart/launch.sh)
- 观察者在每次边界前准备好，保留操作前最后时点和从登录开始的系统事件、进程观测及桌面就绪后的读回，写明 UTC 与本地时间、采样间隔、权限和丢档。新会话先读 OS 证据及窗口清单，再点托盘。操作员记录从退出旧会话起到观察窗口结束期间的所有输入。禁用「重新登录时重新打开窗口」，记录注销／重启确认界面与目标用户状态，核对该用户其他登录项、恢复任务或管理自动化没有启动目标。观察窗口内不点 Finder、Dock、OpenDesk 的 TimeReview 启动入口，不运行 `open`、直接 Runtime／helper `serve` 或会主动启动任务的 `launchctl` 命令。若覆盖存在空档、恢复来源不明或有人手动启动，标记证据不足并重跑。
- 负向用例沿用正向校准过的观察方式。登录前约定覆盖时限，至少覆盖成功正向中从登录到 tray／owner 就绪的耗时，并留出观察余量。窗口内须无目标 label 的启动证据、无目标 Runtime／owner 和菜单栏项、无新 `launch.*` 目录及其他目标启动尝试。只见最终无 PID 时仍须回查早期事件，区分从未启动与启动后早退。系统状态无法解释或缺关键证据时保留为证据不足。

从独立测试用户的目标桌面会话进入仓库根目录，用只读命令取样。先填好 `label`、绝对路径 `login_plist` 和 `candidate_app`。观察到目标进程后再填 `runtime_pid`、`owner_pid` 并运行 `ps`。记录实际命令、cwd、时间和退出码，仅归档目标 label 与候选相关的脱敏结果。

```sh
id -u
who
sysctl -n kern.boottime
launchctl print "gui/$(id -u)/$label"
launchctl print-disabled "gui/$(id -u)"
plutil -p "$login_plist"
ps -p "$runtime_pid,$owner_pid" -o uid,pid,ppid,lstart,command
codesign --verify --deep --strict --verbose=2 "$candidate_app"
```

新会话的 `who` 和 boot time 与登录／注销系统事件交叉核对。先从系统证据取得实际 PID，再查进程表。`Could not find service`、plist 不存在和读取失败分别记录，系统项关闭可表现为目标项已禁用或移除，结论取决于实际状态与新会话行为。记录 System Settings 所见的批准／禁用状态和归属，即使名称显示为宿主。

## 实际操作与逐轮判定

每次注销前记录测试 UID、会话与 boot time、plist 及系统状态、应用快照和仍在运行的 PID。确认窗口恢复复选框已取消，真正注销并重新登录同一用户。屏幕锁定、快速切换用户和 App 退出单独记为其他事件。适用用例均核对简中与英文的菜单标签、勾选与提示，保留实窗截图、AX 和只读状态。只有在待授权或系统停用的状态下才从授权对话框点击「打开系统设置」，确认实际打开系统登录项区域。切回并重开菜单，读取自动刷新的状态。

| 用例 | 操作和通过条件 |
| --- | --- |
| 全新 profile 默认关闭 | 从正常入口首次实点启动，确认菜单未勾选、应用无开启意图且无目标注册。建立合成会话后仍保持关闭，完成一次真实注销再登录。符合负向判据后才允许手动进入下一用例。 |
| 开启后的下次登录 | 从 TimeReview 托盘显式开启。如需授权，使用系统 UI 在测试用户下允许目标项。勾选、应用意图和系统证据一致后，跨真实注销／登录取正向证据。新登录先无输入观察，确认达成下文的唯一实例与会话判据。 |
| 迁入旧开启意图后的下次登录 | 完成旧端交接前置并留存顺序。旧注册关闭与旧 owner 退出应早于目标注册启用。真实登录时只由目标 label 启动候选，且旧包和旧 owner 均未运行。 |
| 托盘关闭后的下次登录 | 从当前已启用实例实点关闭。记录关闭前后原 Runtime 和唯一 owner 的 PID／启动时间一致，托盘仍可用，合成账号继续采集且可用只读业务观察核对，目标 plist 移除且 OS 禁用或无目标服务。当前会话残留的已加载任务单列，判定以下次登录无启动为准。注销前保留该实例继续工作的证据，再验证负向判据。 |
| 系统拒绝、撤销和恢复 | 初次授权出现待批准或拒绝时留 OS 与显式动作证据，未允许状态不应勾选，下次登录符合负向判据。对已成功启用的正向环境另从 System Settings 撤销目标项，保留应用的已保存意图，切回托盘核对未勾选及系统停用／待授权等实际状态，下次登录再取独立负向证据。负向窗口结束后可手动从正常入口打开，先确认启动时没有重新启用系统项，再按当时界面指引显式恢复系统授权或由用户明确请求重建并授权。恢复后另跨真实登录取正向证据。若系统没有可观测的拒绝或恢复路径，按实际动作与状态记对应子项未跑或受阻。 |
| 保存与注册失败后重试 | 独立引用定向故障注入证据或在获准的隔离夹具补齐保存及注册失败。核对错误可见、勾选与实际状态一致、意图及注册的可解释状态，解除故障后实点重试原目标，分别验证恢复开启或关闭的结果。现有夹具的正常设置／取消证据只用于对应子项。 |

**正向用例的实例、窗口与会话判据**。从新会话早段至观察窗口结束，系统由目标 label 拉起签名候选映射的 Runtime，使用相同包、profile 和 Scheduler DB。全程只有一个驻留 Runtime、一个 Go `serve` owner 和一套采集与发送资源，同时检查旧入口和其他 TimeReview 副本。区分短命 `ctl` 子进程和按需宿主组件，人工重复启动验证安排在因果证据封存后。读 WindowServer／AX 窗口清单并截图，确认零额外业务主窗、菜单栏恰有一个 TimeReview 且可实点。只读会话投影与隔离接收端须对应预存的合成账号，只有该会话恢复，且观察窗口内无新增登录页／事务和其他账号活动。用合成前台观察和业务只读证据核对采集仍可工作。视觉或功能失败均按实际结果记录。

## 独立的整机重启验收

1. 等另行安排的整机重启窗口。选择已通过真实注销／登录的启用组合，重新核验签名、安装路径和 SHA-256、隔离配置、账号会话、窗口恢复选项、plist、系统允许状态以及当前实例。将即将进行的系统重启与预期「重启后首个指定 GUI 登录由目标 LaunchAgent 启动」写入交接。若暂停时系统项仍开启，交代测试用户此后每次登录都会受该设置影响，约定何时续跑或清理。
2. 操作员从 macOS 系统界面执行「重新启动」，在系统重启后正常登录同一测试用户。取变化后的 boot time 和系统引导事件，以及时间在其后的真实 GUI 登录记录。用离线期间仍可保留的 OS 日志及就绪后只读观测关联目标 label、PID、包与 profile。按正向判据检查零额外业务主窗、唯一实例、托盘及合成会话。若注销／登录后的启用与关闭／撤销结果已经齐备，整机重启仍单列结果与证据；若本轮另安排关闭／撤销后重启，则分别保留 boot time 与相应负向证据。

## 证据、结论与清理

证据统一写入仓库根的 `.runtime/tests/timereview-migration/<run-id>/`，以下路径相对该根目录。上层的 `run.json`、`commands.log`、`fixture-manifest.json`、`provenance/`、`evidence-index.json`、`checksums.sha256` 按冻结验收登记。保留操作时间线、独立观察者和采集条件，归档前清除凭据、真实标题、回调参数与非测试用户资料，只留下候选核验需要的受控路径、标识和哈希。

| 路径 | 内容 |
| --- | --- |
| `D4/handoff.md` | 下次操作、签名候选与测试用户记录、前置结果、完成项、证据链接，以及意外中断时的归属和清理办法。 |
| `D4/os-login-events.json` | 注销、登录、引导、目标 label 启动与相关 PID 的时间线，区分同会话加载和系统在新会话启动，记录采集区间、来源和缺口。 |
| `D4/login-items.png`、`D4/system-state.json` | 登录项截图与逐轮前后状态索引，附 plist／参数、launchd 读回、脱敏偏好和 helper 状态。 |
| `D4/<case>/before/`、`D4/<case>/after/` | 带时间的进程树、执行路径与哈希读回、窗口清单、托盘及设置截图、AX、launch 日志摘要、账号恢复和采集独立观察。整机重启用 `D4/reboot/`。 |
| `D4/result.md`、`D4/cleanup.json` | 按用例列出代码版本、实际加载、视觉、功能及因果判定，并附证据和阻塞。单列真实登录与整机重启结果和清理读回。全部 D4 条件齐备后才计 D4 分。 |

验证结束后从测试用户的 TimeReview 托盘关闭本 profile 的登录项，若系统侧仍有注册或撤销状态，按本轮获准的设置界面和冻结的清理步骤仅处理该 label。用只读状态确认自动启动已关闭后，从托盘正常退出。核对 Runtime、helper、套接字和写者锁已释放、该用户下一次登录没有残留的自动启动条件。残留状态若无法确认归属，保留证据交给负责人处理。确认撤销所有目标启动路径后，再按测试环境约定归档或移除本轮测试副本、合成 profile 与测试服务；若演练回退，先证明目标已关停，再按 D5 清单恢复受管旧测试注册并核对唯一 owner。清理结果和仍需处理的状态写回交接。
