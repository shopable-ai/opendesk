# macOS 提示词快捷栏：回归定位与发行验收预检

2026-11-26（Asia/Shanghai）。本轮复查了代码、签名和历史实窗证据。**当前已确定两个导致空稿的失败环节，尚未确定共同根因。正式发行实窗未运行，未评分。**

开发回归补证：[真实 OpenCode 2.4.2 同屏验收](opendesk-prompt-shortcuts-opencode-menu-draft.md)已通过系统菜单首击及「验稿」填入空稿；各保存一张同时可见原生竖栏和同一 OpenCode 输入框的实窗原图。该结果只适用于签名开发包的本次空稿场景。

## 草稿为什么仍为空

最早有证据支持的实现差异发生在 **10 月 29 日的无剪贴板改动**，早于菜单抽取。旧的 [OpenCode 2.2.0 试次实际加载脚本](../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/toolbar-02/insert.js#L289)把正文写入剪贴板，再发 `Cmd+V`；历史 OpenCode 有三项按钮实点及全文读回，历史 [Codex 有四项](codex-prompt-shortcuts-codex-desktop.md#四项真实按钮结果局部通过不是整轮-succeeded)。这些试次证明当时的粘贴流程有效。随后 [10 月 29 日 22:18 的来源记录](../../.runtime/tests/prompt-shortcuts-no-clipboard-20261029/final-provenance.json)中，helper 已是 SHA-256 `a5703b49a1d7…`，和当前冻结包逐字节相同；它核验草稿、焦点及选区后调用 [`keyboard.type(suffix)`](../../examples/custom-ui/codex-prompt-shortcuts/insert.js#L299)，在 macOS 上向 [HID 事件流发 Unicode CGEvent](../../automation/keyboard_type_darwin.go#L28)。该记录注明只完成加载预检，未点按钮。同目录名为 `insert.js` 的归档文件实际是粘贴版（`ccda8e4e9dfd…`）；日期、目录名或当时的 Git HEAD 均不能替代已加载哈希。

菜单抽取前的 Git 基线与签名包相比，`insert.js`、`targets.js`、`currentInserter` 和 `insertPrompt` 两段函数正文均逐字节相同。这个比较排除了菜单抽取改写这几段代码的说法，仍允许两条入口的窗口或焦点交接出现差异。另按历史 SHA-256 核对了 32 个本地 OpenDesk bundle 主程序及可用的配套宿主，以及一个旧 ZIP；没有匹配历史试次的主程序或宿主。无法用旧脚本与当前宿主拼出受控的旧版 A/B。

| 冻结开发包试次 | 原始观察 | 能归因到的环节 |
| --- | --- | --- |
| OpenCode 2.2.7，显式菜单，PID 45920 / 窗口 2585 | 菜单打开栏 2603；按钮探针停在预检。日志另有一个归属不明的回调，读到编辑器后报 [`FOCUS_UNVERIFIED / focus`](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/opendesk.log#L36)，没有 `type-start`；[同窗只读采样](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/independent-after.jsonl)为空。 | 该回调在文字派发前停止；不能算探针实点，也不能据此判定菜单一定抢走焦点。 |
| OpenCode 2.2.7，共享 CLI，同一 PID / 窗口、合成库与栏原点 | [实点轨迹](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/click.jsonl)命中栏 2609 唯一提示词按钮。日志先有 [`type-start / type-dispatched`](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/opendesk.log#L34)，再有 [`READBACK_MISMATCH / unknown`](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/opendesk.log#L76)；六秒独立观察仍是空稿，观测未见发送。 | 已进入键盘调用；调用返回仅证明派发请求完成。还缺系统路由、目标接收及目标写入的独立证据，也不能把历史 AX 投影当逐码元全文。 |
| OpenCode 2.4.2，默认菜单，PID 52091 / 窗口 2677 | [回调日志](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/opendesk-default/opendesk.log#L33)报告 `TEXT_OBSERVED`、`verified:false`；约 3.4 秒后，[独立 AX 样本](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/live-editor/observe-before.jsonl)在该焦点编辑器见合成草稿，长度 41 个 UTF-16 码元。 | 点前、操作者归属和独立未发送证据不全，旧比较还允许尾部换行及 Unicode 规范等价。仅保留为一次正向观察。 |

**最小改点取决于接收侧证据。** 在独占环境先跑 OpenCode 默认发现。再固定目标版本、路径、PID/窗口及编辑器身份、合成库和宿主，顺序对照匹配旧入口（若取得）、共享 CLI、原生菜单。用同一单调时钟把点击、聚焦、派发前的原生前台和焦点、键盘调用、目标端接收、全文独立读回和未发送串起来。菜单与 CLI 若只有菜单在派发前失焦，修菜单回调返回目标的焦点交接；若焦点稳定且同宿主同目标的独立对照显示 `Cmd+V` 稳定成功、Unicode 输入稳定失败，优先修共享 macOS 输入路径；成功路径继续不访问剪贴板。若目标确实接收但未写入，先定位目标编辑器的处理；若目标确实写入但探针读不到全文，先修验收读回。`Cmd+V` 对照只在剪贴板也隔离的独立合成试次执行。焦点不明、结果未知或发现外部输入立即终止该试次，不重放。不建议依据现有证据全局恢复剪贴板、放宽身份检查或修改位置常量。

## 位置证据单列

较早 [OpenCode 2.2.7 实窗](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/)两条菜单入口在顶部手势后回跳，报 `FloatingWindow.setPosition / UI_DRIVER_FAILURE`，未写偏移；CLI 一次通过但目标坐标不同。较新 [OpenCode 2.4.2 实窗复测](opendesk-prompt-shortcuts-macos-window-followup.md)在同一窗口、合成库和屏幕坐标下，默认菜单、显式菜单和 CLI 三路都观察到双轴手势及偏移写入；保留了拖回与重启恢复、移动/缩放、切 Finder 后隐藏及切回重显的开发证据。双窗切换曾停留在旧窗位置，日志有 `STALE_TARGET`；不能判为稳定通过。Bundle ID 与路径键会选中不同的偏移，但同键菜单/CLI 同场景都能拖动，不能用键名解释旧回跳。优先验证在保留旧目标拒绝检查的前提下，短重试能否重新取得新焦点窗口。若回跳重现，再对齐原生拖动、跟随写位置和最终移动事件。两颗按钮对应一个管理入口和一个启用的提示词。

## 正式验收门槛与状态

| 项 | 本轮正式发行状态 | 诊断证据边界 |
| --- | --- | --- |
| 一级菜单首击（三款） | 未运行 | 开发 OpenCode 见唯一竖栏，未弹管理器或额外终端；变更计数只能辅助排除写入。缺正式的独立草稿、剪贴板读写及动作轨迹。 |
| 实际按钮（三款 × 空稿、中间光标、选区、失焦） | 未运行 | 历史及开发观察见上；当前隔离 Codex 未测；Claude 打开过隔离实窗，报 [`ERR_PROXY_CONNECTION_FAILED`](../../.runtime/tests/configurable-tool-menu/placement-drag-paired.upznfa7d/claude-window-check/claude.log)，未进入 Code 工作区。 |
| 三款位置与实体拖动 | 未运行 | OpenCode 开发部分通过，双窗及早期拖动有失败；其余两款、真实跨应用切换及各自位置键未证。 |
| M1 默认菜单与原入口 | 未运行 | 部分开发包原生菜单和窗口证据。 |
| M2 精简与恢复 | 未运行 | 部分开发配置/AX 树。 |
| M3 故障及重试 | 未运行 | 部分开发负例；不推定全部可恢复。 |
| M4 会话与数据 | 未运行 | 部分开发重开、十连击和退出记录；首击未访问剪贴板未由运行轨迹证实。 |
| M5 Finder 离线安装与升级 | 未运行 | 缺发行包、可安装前版和隔离环境。 |
| M6 视觉、键盘、焦点与延迟 | 未运行 | 开发样本冷开 19/30、切回 0/30 有效；失败计入，两组 p95 均未达门槛。中英、深浅、普通及缩小工作区的正式截图与 AX 缺失。 |
| 两位独立专家 | 未启动、无分数 | 待同一发行候选全部硬门槛通过后独立核对，每位 ≥96/100、各维 ≥18/20。 |

首击和按钮是两项分开的证据。固定真实编辑器身份，先采样，再点一级菜单；独立核对只出现一条原栏、窗口归属和草稿，核对无剪贴板 API 读写、键入、发送及额外终端后，才实点唯一合成按钮。按钮正文包含首尾空白、多行和 Unicode；已聚焦且无选区时原光标插入、无分隔；未聚焦或有选区保留原稿并移末尾，非空稿加两个换行，空稿直接填。独立通道读取同一编辑器完整原文，逐 UTF-16 码元比对并独立确认未发送；仅 AX 投影或回执不够。现有校验器只核对全文、身份及时序，九项合成收据按预期返回，属于离线验证。

## 制品与环境核对

- 本地冻结件 `dist/OpenDesk.app`（2.0.1 build 1，arm64）深度严格签名验证通过；OpenDesk Local Development，无 TeamIdentifier。主程序路径 `Contents/MacOS/opendesk`，CDHash `800cc4da0f302c84d0a7051a15f15b6fc6573ece`；宿主路径 `Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host`，CDHash `6238a999863472413cfbdf2f731b580e7ad8f89d`。56 项 SHA-256 与交接逐字节相同，`/Applications/OpenDesk Personal Menu.app` 除路径外指纹也相同，仍是开发副本。Git HEAD `ada827ed7ad538968f6971570ce7f2c1a571d477` 只作基线，包内含未提交菜单改动。先前配对位移的默认菜单日志确认实际主程序 PID 2130、UI host PID 2145，加载包内 `Contents/Resources/AppMode`；本轮未启动任何候选，因而没有新运行 PID。
- 所查本地制品未见正式候选或可安装前版；GitHub 公开接口三次 HTTP 200，发行列表 0、Actions 工件 36，未见 macOS 安装件。macOS 26.5.1 (25F80) 的控制台是日常账号，未找到可独占的离线 GUI 环境；运行中的日常 Codex PID 30817 未触碰。仅核对安装件：OpenCode 2.4.2 `422fabdd7c145b91694506dc14de69f2a7ab5e45`，Codex 26.1120.50957 `0e026cbe154d7efca1c73333657415106aea67ae`，Claude 4.4212.0 `fba052d34945e6aa467414b4f41ebd4559788db9`；这些是磁盘制品 CDHash。
- 原始复查：[冻结包指纹](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/frozen-fingerprint.json)、[来源差异](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/input-path-provenance.txt)、[菜单抽取比较](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/menu-extraction-comparison.txt)、[历史二进制比对](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/historical-runtime-match.txt)、[制品清单](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/local.txt)、[GitHub 发行](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/github-releases.json)与[工件](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/github-artifacts.json)、[控制台进程清单](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/desk.txt)、[离线收据复算](../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/synthetic-replay.tsv)。

恢复需要发行方的签名安装介质、SHA-256、Team ID、源码快照和资源清单、可安装的前一版本，以及已能打开三款原生合成工作区的独占离线 macOS 桌面。取得后先核对 Finder 实际启动的路径、PID、签名和资源，再按[架构合同](../architecture/opendesk-configurable-tool-menu.md#完成目标和关键测试)和[独立验收规范](opendesk-configurable-tool-menu.md)执行。M6 从原生动作或前台切换计到真实可见且可交互，冷开与切回分别留 30 个原始样本（计入全部失败），p95 分别 ≤2 秒和 ≤500 ms。本轮只增加本记录和新本地证据；不变更来源对话、产品源码、分支、已装包或系统权限。

## 续跑复核：菜单首击前停止

只读复核发现一份新增开发记录：OpenCode 2.4.2，PID 45700／窗口 3158，候选前后指纹相同，双 CDHash 与冻结开发包一致。[试次摘要与 SHA-256](../../.runtime/tests/configurable-tool-menu/native-goal-gate-recheck.Qdh1daH4/development-stop-before-menu.txt)仅有 `beforeMenu` 样本，动作表为空，输入记录为零条、未报告丢失。截图前的窗口几何守卫记录两个与目标区域相交的更上层窗口，随后以 `capture region is occluded or toolbar is outside target` 退出。此处只检查几何相交，不能据此认定两个窗口都实际遮挡像素。[预检在截图及一级菜单动作之前](../../tests/app-lifecycle/tools/configurable-tool-menu/open-code-menu-draft.swift#L173)，该试次因此没有运行菜单或按钮，不能解释空草稿，也不计正式结果。恢复时应先验证独占场景和叠层归属，保留安全守卫。

现有源码进一步界定了旧失败的边界：[`insert.js` 在派发前核对同一编辑器的草稿、焦点、选区和前台窗口](../../examples/custom-ui/codex-prompt-shortcuts/insert.js#L299)，随后调用不带目标 PID 的 `keyboard.type`。[macOS 原生实现](../../automation/keyboard_type_darwin.go#L11)向 HID 事件流发出 Unicode 事件；返回值记录事件创建和发出路径，没有目标窗口的收件回执。因此 2.2.7 共享 CLI 的 `type-dispatched` 与空读回之间，仍须分辨焦点或路由变化、接收后未写入、以及 AX 读回局限。不能仅凭日志把其中一项写成根因。

[续跑预检原始记录](../../.runtime/tests/configurable-tool-menu/native-goal-gate-recheck.Qdh1daH4/local-release-and-console.txt)仍只找到同一 Local Development 包；共享控制台仍在使用，未取得独占离线会话。本次复核没有启动应用或操作桌面，正式验收与专家评分状态不变。

2026-11-26 23:02 CST，[第三轮只读预检](../../.runtime/tests/configurable-tool-menu/native-goal-blocked-audit.ymyBBiHN/preflight.txt)仍未收到发行候选/可安装前版和独占离线桌面交接。未见新的合格试次。回归定位已记录可证明的失败环节，正式验收仍未运行；取得上述外部交付后才能继续，不以开发包、模拟结果或专家设计评审代替。

用户重新启用 Goal 后，扩查了本地已装副本、默认签名身份和公开发行入口。[本机签名和控制台复查](../../.runtime/tests/configurable-tool-menu/native-goal-resume-handoff.Warwtp0a/local.txt)确认 `/Applications/OpenDesk.app` 也是 `OpenDesk Local Development`、无 TeamIdentifier，CDHash `63e6604e1db2d5a7080d3145abc7668cac97c9b4`，与冻结包不同但不能作为发行前版。默认钥匙串没有可用 Developer ID Application 身份；授权本身不提供签名身份。[公开发行](../../.runtime/tests/configurable-tool-menu/native-goal-resume-handoff.Warwtp0a/releases.json)和 [Actions 工件](../../.runtime/tests/configurable-tool-menu/native-goal-resume-handoff.Warwtp0a/artifacts.json)均返回 HTTP 200，分别为 0 个发行和 36 个工件，未见 macOS 安装件。共享控制台仍没有独占离线会话交接。

[独立 OpenCode 验收补记](opendesk-prompt-shortcuts-opencode-menu-draft.md)中的截图裁剪几何 6 例仅通过离线检查；没有新的原生菜单动作、按钮动作或合格截图。正式验收状态不变。

续跑准备了三款应用共用的[四类草稿预声明样例](../../tests/app-lifecycle/tools/configurable-tool-menu/draft-scenarios.json)。正文含首尾空格与制表符、三行、组合重音和补充平面字符；中间光标按 UTF-16 定位在表情之后，选区覆盖 `-AZ`，失焦场景不预设可见光标。每个场景预先写明全文期望。正式试次将该场景的 `expected` 复制到试次回执，并另行证明点前焦点／选区、两次实际动作、同一编辑器的独立全文及未发送。现有 OpenCode 实窗探针仅支持空稿和单行 ASCII，不能直接用它覆盖此四类矩阵。

[离线校验](../../.runtime/tests/configurable-tool-menu/native-goal-draft-expectations.q25rZt0W/offline-results.tsv)在四个合成场景中均接受精确全文，均拒绝 Unicode NFC 规范化和多出的尾部换行。另一份 [OpenCode 2.4.2 开发记录](../../.runtime/tests/configurable-tool-menu/native-goal-draft-expectations.q25rZt0W/development-foreground-stop.txt)由前台／进程身份守卫退出，没有可归因的菜单或按钮回执；未重放，也不计正式结果。

重新启用后的[第三轮预检](../../.runtime/tests/configurable-tool-menu/native-goal-resumed-blocked.Xe8xOLzo/preflight.txt)仍未收到正式发行候选、可安装前版或独占离线 macOS 会话。交接目录未变，冻结包仍是原开发签名，未见新正式试次。两项外部交接到位后，先核对安装包和实际加载制品的指纹，并核验测试环境，再进行实窗验收；此前的正式状态仍为未运行，专家不评分。
