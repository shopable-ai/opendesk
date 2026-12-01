# OpenDesk 个人菜单：JS 优先版本独立验收

2026-11-26（Asia/Shanghai）。**发布验收未通过：正式发行候选和隔离测试环境尚未交接。** 当前包仍为冻结的本地签名开发包。用户报告浮栏相对多款 AI 应用的位置异常，且无法拖动；[三款应用的原生位置、实体拖动与重启恢复](#相对位置与拖动回归)仍是放行必测项。两位独立评审已留下拒评分回执，没有发布分数。

2026-11-25（Asia/Shanghai）。**发布验收未完成，正式发行输入缺失；没有发布评分。** [架构验收合同](../architecture/opendesk-configurable-tool-menu.md#完成目标和关键测试)要求同一冻结发行候选通过 M1–M6，再由两位未参与实现的评审各给至少 96/100，且每维至少 18/20。当前 [js-candidate.json](../../.runtime/tests/configurable-tool-menu/handoff/js-candidate.json) 只冻结了签名开发包。已独立复核交接、包指纹及开发实窗记录；开发 M6 有已观察到的不通过项，正式 M1–M6 尚未运行。

仓库起点只读复核：`master` 的 HEAD 为 `ada827ed7ad538968f6971570ce7f2c1a571d477`，跟踪 `origin/master`，有实现改动和其他未提交文件；未 fetch。原实现对话的 goal 为上次观察 `active`，供背景参考。独立验收本轮只读复核整合方的实窗资料，未另行启动产品、输入桌面动作、操作已装 OpenDesk、修改权限或向 Codex 输入。

## 候选适用表

历史路径统一相对于 [证据根目录](../../.runtime/tests/configurable-tool-menu/)。指纹栏为“主程序 / UI host / 关键工具脚本”的 SHA-256 前缀，完整值在同列的清单。路径重用不代表候选相同。

| 候选与指纹 | 可复查证据 | 能证明的范围与限制 |
| --- | --- | --- |
| 改动前基线；已归档菜单与进程身份，未找到可关联的冻结包指纹 | `baseline-menu.json`、`baseline-quit.json` | M1/M2 的中文系统菜单行为参考：原有 16 个入口、9 个分隔行。旧格式将行按类型分桶，不能据此还原每个分隔线位置；可对照原入口次序。 |
| 早期默认及 picker 探索；`089584c9356a / e86f44c9ec86 / dda84b5d0eee`、`4c5c30c55ae8 / a95ceedb3094 / f9115accf663` | `candidate.sha256`、`picker.sha256`、`default-manager.*`、`picker-*-open.json` | 说明演进过程。旧设计的管理器或选择器窗口不能证明当前首击行为。 |
| 浮栏跟随候选；`32bd186e7871 / b77dc4bcc86b / ee7818a2950e` | `follow.sha256`、[浮栏截图](../../.runtime/tests/configurable-tool-menu/follow-menu-toolbar.png)、`follow-menu-{root,window,returned}.json`、`follow-focus-away.txt`、`follow-repeat-{1,2,3}.json`、`follow-menu.log` | 历史 M1/M4 的部分实窗证据：截图显示竖排栏和四个合成按钮；窗口记录为 60×280 点，切 Finder 时记录为不可见，切回同一窗口 ID `266698`；日志有重复点选与一次工具 Execution。日志反复出现窗口枚举超时，也没有按原生动作计时，不能据此判断 M6。 |
| 原系统动作观察；收据都指向当时共用的 `dist` 路径，未找到这组动作自身的完整指纹清单 | `native-retained-root.json`、`native-retained-{show,recorder,config}-action.json`、相应 `*-inventory.json` / `*-window.png`、`native-retained-quit-action.json` | M1 历史部分证据：主窗口、Recorder、配置编辑器和退出均有动作及结果；主窗口的 `*-show-window.json` 为空，凭同期 inventory 和截图复查。配置编辑器是显式选择「菜单配置…」后的结果。不能凭路径将整组动作绑定到任何后来的包。 |
| 退出保护修复候选；`3e35e8372b05 / 75a3a9dbf4be / b3677ab08ba0`，storage `474a381b99f7` | `quit-guard.sha256`、`quit-live/quit-confirm-dialog.png`、`after-cancel-{pids.txt,draft.json}`、`after-discard-draft.json`、两次 `quit-*-action.json`（首份为 `quit-cancel-attempt.json`） | M4 历史部分证据：取消后主进程、UI host 仍在且 dirty 草稿匹配；后续放弃草稿清理并退出。未证明 JS 版本、显式保存或写入失败时不会丢数据。 |
| 最后一版历史开发包及复制包；`66d9eca92fc5 / 7a742547122e / b3677ab08ba0`，storage `91d462163511` | `final-native/` 下的 `candidate.sha256`、`{one,both,invalid,restored}-menu.json`、`{one,both,invalid}-input.json`、`invalid-preserved.json`、`invalid.log`、`signature.log`；另见 `final-dev-build.log`、`final-go.log`、`final-node.log` | 盘点时，两包严格签名校验及四个文件的指纹均匹配；主程序 CDHash `0c5b0868f8fb8a85f5aeb2467ef60bbf9d37a242`，本地开发签名、无 Team ID。原生树证明一项/两项隐藏、坏配置回退及移走配置恢复：两项隐藏时一级工具仍在；重复 ID 输入和保留文件逐字节相同，日志建议编辑或移走再重启。只有这些 M2/M3 部分行为；`both-open.json` 为空。历史 Go 定向包通过；历史 Node 574 通过、3 跳过、0 失败。复制包直接运行不等于 Finder 清洁账户离线安装。 |
| 最后一次中断尝试 | `final-live/{pid,focus.txt,app.log,prompt-action.json}` | 菜单输入前中断；动作文件 0 字节，启动或清理日志不证明打开过浮栏，也不证明失败发生于产品动作。 |
| JS 优先冻结开发候选 | [交接](../../.runtime/tests/configurable-tool-menu/handoff/js-candidate.json)、[本次指纹复核](../../.runtime/tests/configurable-tool-menu/release-readiness.WR4EtMDW/current-development-fingerprint.json) | 仅用于下节列出的开发证据；正式签名发行候选尚未交接。正式 M1–M6 未运行，无评分。 |

新增只读盘点位于 [本轮准备目录](../../.runtime/tests/configurable-tool-menu/js-acceptance-prep.MjdZ6l5K)：`historical-evidence.sha256` 固定选取的历史记录，`historical-fingerprint.json` 固定复制开发包签名、二进制和 AppMode 资源；`signing-identities.txt` 记录当时用户钥匙串为 0 个有效代码签名身份。已有本地签名可验证与当前钥匙串里没有有效签名身份是两个观察。没有取用/安装发行凭证。

## 本轮冻结开发包与可用实窗证据

交接 SHA-256 为 `aac4c4fc036426bc0cdbfe3185d65b2df0ce91a4b29b6d70989a2238df9c3335`。产物为 `dist/OpenDesk.app`，2.0.1（build 1）、arm64、`OpenDesk Local Development` 签名，无 Team ID。主程序与 UI host 的 CDHash 分别为 `800cc4da0f302c84d0a7051a15f15b6fc6573ece` 和 `6238a999863472413cfbdf2f731b580e7ad8f89d`。[独立重新计算的指纹](../../.runtime/tests/configurable-tool-menu/js-acceptance.amu6Wa8l/candidate-fingerprint.json)与交接清单及整合方实测前、中、后的三份清单逐字节一致（清单 SHA-256 `a244b68562a53dfeaa1fad28a59dac41603f960856b9bd7d9a1b925148f24fe6`）。独立预检可编译 AX 探针、当前授权可读；这不等于新包已通过授权测试或具备发行资格。

下表的开发原生资料由[整合方](../../.runtime/tests/configurable-tool-menu/integration/delivery.md)运行，独立验收核对原始回执、窗口和截图。整合窗口有结束记录；未对既有桌面脚本或活动进程接管输入。所用目标是按 PID/可执行路径匹配的 [Codex 夹具](../../.runtime/tests/configurable-tool-menu/integration/native/default/targets.json)，不是真实 Codex、Claude Code 或 OpenCode；不证明生产识别、定位或真实输入焦点。实现方 Node 319 项及 Go 定向通过属于构建验证。

| 门槛 | 同指纹开发包的复核结果 | 证据范围与缺项 |
| --- | --- | --- |
| M1 | [默认 AX 菜单](../../.runtime/tests/configurable-tool-menu/integration/native/default/menu-default.json)显示一级入口位于「录制自动化」后。[首击窗口](../../.runtime/tests/configurable-tool-menu/integration/native/default/host-after-first-click.json)为既有主窗和一个 60×280 点的竖排浮栏（ID 329），无新增编辑器或搜索窗。[主窗](../../.runtime/tests/configurable-tool-menu/integration/native/retained/show-inventory.json)、[Recorder](../../.runtime/tests/configurable-tool-menu/integration/native/retained/recorder-inventory.json)和[配置入口](../../.runtime/tests/configurable-tool-menu/integration/native/retained/config-action.json)有独立动作和结果。 | 部分；三种真实合成工作区、官方资源入口、系统编辑器以及完整的无副作用核对待测。 |
| M2 | [配置重启 AX 树](../../.runtime/tests/configurable-tool-menu/integration/native/config-restart/)覆盖隐藏一项/两项、禁用快捷栏、重新启用、移走配置恢复；[英文精简](../../.runtime/tests/configurable-tool-menu/integration/native/supplement/slim-en/menu.json)保留隐藏效果。 | 部分；从菜单栏开始的键盘验证、恢复后的官方路由待测；查找不到隐藏项不能证明迟到回调不可执行。 |
| M3 | [负例记录](../../.runtime/tests/configurable-tool-menu/integration/native/supplement/)和[重复 ID 日志](../../.runtime/tests/configurable-tool-menu/integration/native/config-restart/invalid-app.log)显示无效配置被拒绝并回退；原文件保留。非匹配夹具前台时[未出现浮栏](../../.runtime/tests/configurable-tool-menu/integration/native/supplement/no-target-en/inventory.json)。 | 部分；可见错误与重试、无效目标配置、资源/宿主/签名来源和权限负例待测。 |
| M4 | [十连击后窗口](../../.runtime/tests/configurable-tool-menu/integration/native/default/host-repeat.json)仍为 329；切走消失、切回同 ID。退出[取消后草稿仍在](../../.runtime/tests/configurable-tool-menu/integration/native/default/draft-after-cancel-files.txt)，[放弃后退出并清理隔离草稿](../../.runtime/tests/configurable-tool-menu/integration/native/default/quit-discard-result.txt)。[菜单先开](../../.runtime/tests/configurable-tool-menu/integration/native/shared-lease/menu-first/)和 [CLI 先开、释放后重试](../../.runtime/tests/configurable-tool-menu/integration/native/shared-lease-retry/cli-first/)有占用、状态和库哈希。 | 部分；合成输入与剪贴板计数未变不能证明未读剪贴板或未发出请求。重复启动/重新打开与隐藏主窗、显式保存、保存失败保护、断点恢复仍需收齐。 |
| M5 | 未运行。现有包没有正式发行签名，本机复核 0 个有效签名身份；没有随交接提供发行安装包或旧版升级夹具，尚无可核对的清洁离线测试账户。 | 正式签名包、旧版、隔离账户和 Finder 安装/升级均缺证。开发包和直接启动不计入。 |
| M6 | **开发实测未通过。** [英文 AX 菜单](../../.runtime/tests/configurable-tool-menu/integration/native/english-visual/menu.json)已有英文一级入口，菜单打开后[方向键和 Return](../../.runtime/tests/configurable-tool-menu/integration/native/english-visual/keyboard.json)可激活。但[英文模式浮栏截图](../../.runtime/tests/configurable-tool-menu/integration/native/english-visual/toolbar.png)及[原生窗口名](../../.runtime/tests/configurable-tool-menu/integration/native/english-visual/inventory.json)仍显示中文。计时见下。 | 缺深浅色、长库、窄工作区、完整键盘与焦点矩阵。区分夹具内置文案、产品固有文案与用户自定义库文案后，在发行候选复测。 |

计时原始 [60 个样本槽](../../.runtime/tests/configurable-tool-menu/integration/native/timing-continue/latency/)未被改写。[独立复算](../../.runtime/tests/configurable-tool-menu/js-acceptance.amu6Wa8l/integration-latency-recomputed.json)与整合汇总逐字节一致。冷开 19/30 有效（623.8–807.9 ms），10 次精确前台预检失败，1 次不满足菜单、可用入口与目标的联合预检；切回 0/30 有效，全部未证明指定应用到目标的直接切换。失败按无穷计，两项 p95 都没有有限值，各自未满足 2000 ms / 500 ms 门槛。这批失败不应被替换为后续成功，也不足以判断真实目标的产品时延。正式复测须先验证夹具能稳定切换，再分配全新样本槽。

切回诊断补充：按 host PID 和窗口 ID [只读复核第 02–30 槽](../../.runtime/tests/configurable-tool-menu/js-acceptance-probe.eZN8GIM7/return-window-audit.json)，同一窗口 685 在切走时均隐藏，在稍后的窗口清单均已重显。第 01 槽来自较早一轮，不能借用这组窗口身份。重显快照不能证明直接切换、可交互时刻或耗时，30 槽仍为失败。原探针对「停留在切出应用直到超时」和「观察到第三方或未知前台」使用同一错误；独立复测探针现在分开记录这两种结果和单调时间。新增探针以 warnings-as-errors 编译及 AX 无输入预检通过，本轮未执行切换测试或修改旧收据。

最终只读复核：[发行协调预检](../../.runtime/tests/configurable-tool-menu/integration/release-coordination.QeRAOeqS/release-preflight.txt)仍未发现正式签名包或升级安装夹具；版本标签不能替代旧版安装包。另一个桌面操作者的 [Finder 双击](../../.runtime/tests/configurable-tool-menu/local-install.bh7qIDZ3/finder-double-click.txt)和[进程回执](../../.runtime/tests/configurable-tool-menu/local-install.bh7qIDZ3/processes-after-finder.txt)显示系统在日常账户从另一应用路径创建了进程；该[副本指纹](../../.runtime/tests/configurable-tool-menu/local-install.bh7qIDZ3/installed-fingerprint.json)除包路径外与冻结开发包一致，依然是开发签名。双击和进程存在不证明应用就绪、离线、源码不可达或升级保留数据。本轮只读查验回执，未参与其桌面操作。

本次[只读复核](../../.runtime/tests/configurable-tool-menu/release-readiness.WR4EtMDW/observations.txt)重新取得开发包指纹，与冻结清单逐字节一致；[发行身份预检负例](../../.runtime/tests/configurable-tool-menu/release-readiness.WR4EtMDW/development-intake.json)用合成 Team ID，主程序和 UI host 均按预期被拒绝。当前控制台仍是日常账户，本轮没有桌面输入。在交接、发行协调目录和本地制品目录的限定范围内，未发现替代它的正式安装介质、旧版升级安装器或隔离桌面交接。

**续验触发条件：** 一并提供正式安装介质、SHA-256、Developer Team ID、发行方冻结的 App 指纹清单及其 SHA-256、源码快照身份；提供实际升级来源版本的安装器和 SHA-256；落实由唯一操作者使用的清洁账户、离线且不可访问源码的环境、必要权限及三款真实客户端的一次性合成工作区。按[发行入场说明](../../.runtime/tests/configurable-tool-menu/integration/release-intake.PaFSNcgC/README.md)核对介质和签名，安装后用同一冻结清单复核实际包。入场后先跑 M1/M4 三应用的默认锚点、实体拖动与偏移恢复，再收齐余下矩阵。当前开发交接已验证，不轮询、不重建；正式候选未到位前不重复开发实测。

## 冻结、隔离和接续

1. 交接到达后一次性核对其状态和路径：记下交接文件 SHA-256、源码 HEAD 与工作树补丁或源码清单指纹、开发包和（若提供）正式发行产物身份、版本及签名。JS 动作入口、菜单配置接线、两套本地化、工具脚本及依赖必须与实际包内资源对应。候选缺路径或指纹对不上就停在预检，记缺哪一项；不要重建同一个 `dist` 或猜测当前包就是候选。开发包可排查，发布证据最终必须归入同一冻结发行候选；有不同签名/产物时分别记账，不能把开发实窗拼成发布通过。
2. 在证据根下创建一个新的独立 run，保留 `candidate-fingerprint.json`、交接快照的哈希、`journal.tsv`、各 M 项的原始收据和截图。操作前与实现方清点归属，确认只有一个桌面操作者。进程收据记 PID、可执行文件绝对路径、启动时间；核对 UI host 是该实例子进程，记录加载的 AppMode 路径、Run/Execution ID、AX/CG 窗口 ID。任何操作超时而副作用不明时，保留现场，先只读核对菜单、窗口、执行日志、数据指纹，再决定后续；禁止重复点选以掩盖空回执。
3. 开发验证使用专用测试身份或已获授权的隔离 HOME、绝对 `OPENDESK_APP_DATA_DIR`，使用唯一、足够短的 HOME 路径，验证产品实际使用的目录。设置覆盖时菜单是 `$OPENDESK_APP_DATA_DIR/menu.json`；否则为 `$HOME/.opendesk/apps/com.opendesk.desktop/menu.json`。CLI 和托管工具用同一合成库可用公开说明中的 `OPENDESK_SHORTCUTS_LIBRARY_DIR`。分别准备默认/空库、含多行 Unicode 的小库、长名称和超出可见高度的长库，以及专用恢复稿/旧库；每场只用该场合成数据。验证旧库迁移时另设隔离的旧库源和固定库，不能用显式覆盖把迁移路径跳过。确认系统编辑器、权限状态、剪贴板观测及目标窗口都处于专用桌面；没有专用安全环境就留下相应实测缺项。不给实际 Codex 会话输入、复制到会话或发送提示词。
4. 按 M 项和场景记 `planned / started / passed / failed / interrupted / not-run`，逐条链接正反结果。中断后重新核对签名/资源、PID/启动时间、焦点、配置/库/草稿哈希和上一次动作的可能结果，从稳定断点继续；不覆盖日志、失败样本或较早候选。清理只结束已证明由本轮创建的实例，保留退出与无残留证据。已有 `/Applications/OpenDesk.app`、用户数据、系统授权和他人进程不属于本轮。

## M1–M6 验收记录

| 编号 | 冻结发行候选须收集的证据 | 发行态当前状态 |
| --- | --- | --- |
| M1 默认菜单和动作 | 实窗截图及顺序完整的 AX 树对照基线；「录制自动化」后是一级「提示词快捷栏」，「菜单配置…」在「退出」前，无扩展管理器。实际打开并验证主窗口、Recorder、隔离配置文件和退出；官方入口验证原目标。首击分别在干净 Codex、Claude Code 和 OpenCode 工作区观察原竖排浮栏位置与数量、原生进程和窗口变化；不得弹出编辑器、搜索、额外终端或在目标输入、复制或发送。无合格目标时应提示并继续等待，回到合格目标后只显示一个浮栏。Codex 须使用一次性隔离窗口，跳过会触及真实会话的步骤。 | 未运行；早期 M1 部分证据只作基线。 |
| M2 精简、不可调用和恢复 | 独立冷启动覆盖默认、隐藏一项/两项、`shortcuts: []`、重新启用、移走配置。存菜单截图和有序 AX 树，检查首尾/相邻分隔线、隐藏项的键盘不可达、恢复后官方动作路由、语言切换保留配置。被隐藏的迟到回调需独立路由/测试证据，单凭菜单树缺项只能证明不可见。 | 未运行；历史开发包只有部分树和文件证据。 |
| M3 错误和重试 | 坏 JSON、重复键/ID、未知版本/字段、越权隐藏、未知或不可用工具、未受信包来源、工具资源/宿主启动失败、AX 不可用，逐例留设置、原文件哈希、错误反馈和可重试路径；恢复后实际再次成功、主窗口和 Recorder 仍可用。错误反馈需区分日志与用户实见。需要故障夹具时只用明确隔离的测试环境、既有 seam 或另记身份的负例，不能修改冻结签名包或改动实际授权。 | 未运行；历史只证实重复 ID 回退。 |
| M4 生命周期与数据 | 首击前后记录候选宿主、全部候选窗口和目标输入状态、库/草稿哈希；用只读观察对照剪贴板 change count，并用动作路由检查或可审计跟踪核对没有剪贴板读取、未调用目标输入/发送和未发出新工具网络请求。单凭剪贴板未变化不能推出无读取。快速连点 10 次、再次启动进程、关闭重开、隐藏主窗、工具退出、整体退出及取消：关联一次会话与单一浮栏、共享 UI host，无第二托盘或残留监听。CLI→菜单与菜单→CLI 分开用合成夹具验证共用库、会话互斥、兼容迁移及已有库保留。用隔离接收面验证显式复制逐字匹配，绝不对真实会话注入或发送。验证取消退出保留编辑和草稿，放弃按预期清理，显式保存只改目标数据，写入失败保留可恢复内容，异常中断重开恢复草稿；对照库、草稿和进程状态。 | 未运行；旧浮栏跟随及旧退出取消/放弃不能累加为通过。 |
| M5 Finder 安装和升级 | 使用签名发行包，在仓库不可访问、网络已离线的清洁测试账户通过 Finder 正常安装并双击，存版本、签名、运行包路径、资源加载及实际 M1/M2 主路径证据。无终端启动、开发环境变量、专用参数或源码回读。用旧版装入合成偏好、提示词和可恢复草稿后走正常升级，再从实际窗口和数据哈希核对保留。正式包、账号、签名、离线环境、隔离权限或旧版本不可得时分别记缺项。 | 未运行；没有可用的发布态证据。 |
| M6 视觉、键盘、焦点与延迟 | 中文/英文 × 深色/浅色，普通和缩小工作区；检查长名称、多条目、滚动可达、裁切、对齐、无目标与故障反馈及重试。截图保存默认、精简、工具打开和错误/恢复；AX 树核对控件名、角色、状态及键盘焦点次序。验证键盘从系统菜单到工具以及工具内管理/退出，不因切回、首击或打开浮栏夺取目标输入焦点。实际测冷开 30 次及切回 30 次，按下节保留失败。 | 未运行；历史截图不覆盖该矩阵，无 60 个真实样本。 |

针对 M1/M4 的无副作用检查，最先在无会话内容的一次性目标上完成。若看到非目标窗口、输入、发送、剪贴板变化、数据或权限异常，应在已确认归属的测试环境中停止该场并保留证据；不换后端补点。正式安装时，无法通过开发隔离变量取得的证据应在测试账户内从实际应用数据位置采集。

## 相对位置与拖动回归

**2026-11-26–27 内置菜单实窗复测。** [OpenCode 2.4.2 窗口跟随与拖动](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#跟随拖动与内置菜单)。同窗口、同坐标、同合成库下，默认菜单、显式菜单和 CLI 均未重现拖动回跳，默认菜单与 CLI 均恢复了重启前的偏移。双窗口切换仍观察到间歇旧位置；Codex、Claude Code 及跨应用偏移互不覆盖尚无完整实窗证据。下文保留 OpenCode 2.2.7 的历史失败。

用户反馈启动后，浮栏相对多个 AI 应用的位置不正确，且拖不动。按 M1（原浮栏及目标）和 M4（按应用保存偏移）硬阻断处理，M6 补验几何、布局与焦点。隔离 OpenCode 已在系统菜单入口复现拖动时跳回、松手后隐藏及偏移未写入。用户还反馈两套运行中的浮栏左侧间距不同；旧版约 8 px 是用户估计，现场尚无两栏对同一有效内容边缘的成对测量。

- 开发实窗记录使用一个强制绑定为 Codex profile 的合成目标。它证明浮栏曾出现，未证明真实三应用的默认布局、顶部拖动或位置恢复。[旧相对位置记录](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#跟随拖动与内置菜单)也明确区分离线回归与未完成的拖动实窗验收。
- 只读复核看到签名开发包的副本在运行（主进程 62434，配套 UI host 62445；仅为当时身份，不能用于后续操作）。打包目录和副本的内置 `tool.js`、`targets.js`、`storage.js` 分别同哈希。副本运行不能证明用户遇到的就是这一实例。未接触真实会话、用户设置、库或浮栏。
- [打包资源和旧入口的静态对照](../../.runtime/tests/configurable-tool-menu/placement-regression.aVUZlymG/static-comparison.json)显示，候选仍保留定位计算、按身份读写偏移、原生 `draggable: true` 及 `move` 回调；打包的 `targets.js` 与旧版字节相同。候选菜单入口不取 CLI 的 `Execution.input.scope/scopes`，仍可读取显式目标配置；宿主模式不从仓库迁移旧库，并允许宿主数据目录参与选库。若某部署依赖旧入口的范围或仓库库路径，需要用合成配置对照这两个差异；它们不能单独解释拖动失灵。复盘时优先核对实际目标身份、合成旧偏移的选库与恢复，再依次区分原生拖动未移动、已移动但被刷新复位、已稳定但未保存。

**同一冻结开发包的离线复现。** [对照回执](../../.runtime/tests/configurable-tool-menu/placement-offline.pb7KJJ/comparison.json)从通过签名及交接指纹复验的包内加载 JS，首次定位和移动使用合成窗口，选库使用新的合成目录。开始和结束的包指纹一致。[现有 Node 回归](../../.runtime/tests/configurable-tool-menu/placement-baseline.rNWTbq02/node.tap)通过 299 项、失败 0 项，两个可选 Browser oracle 跳过。

| 场景 | 已观察到的结果 | 诊断边界 |
| --- | --- | --- |
| 同库、同目标、旧 CLI 显式范围 → 默认菜单 | 合成 Codex 窗口中，CLI 的路径键使用 `(+75,+22)`，默认菜单的 Bundle ID 兼容键使用 `(+21,−10)`；栏原点相差 54×32 pt。使用显式目标文件把菜单限定到同一路径后，栏原点与 CLI 一致。 | 证实身份选择可改变旧偏移的恢复。未读取用户配置，不能确定用户现场命中了这个分支；也不能解释实体拖动失灵。 |
| 旧库仅存在于仓库、菜单先开 | 菜单创建空的固定目录库；关闭后 CLI 迁入旧库，菜单再开按字节读回同一固定库，旧源保留。有 `OPENDESK_APP_DATA_DIR` 覆盖时，菜单选择另一目录。 | 可解释特定旧库部署或覆盖路径下偏移暂未恢复；不能推断用户数据丢失。清洁离线安装与升级仍未验收。 |
| 菜单已注册的 `move` 回调收到事件 | 模拟移动 `(+60,+29)`，再模拟拖回起点；每次合并保存后都未弹回，只改当前键，重建会话并更换目标 PID 后都恢复到刚保存的点。 | 证明事件成功送达时，该合成场景的 JS 保存与恢复有效。没有模拟指针输入，也没有通过 AppKit 拖动、焦点或拖动送达验收。 |

上述离线试次没有执行实体手势。运行中的安装副本未接管，旧范围兼容仍需按产品契约处理，不能直接修改用户配置、库或偏移键。

2026-11-26 隔离桌面补测停在预检。真实 OpenCode 2.2.7 在独立测试根目录已建立桌面与会话目录，但[启动日志](../../.runtime/tests/configurable-tool-menu/opencode-native.zxlTdqV6/opencode.log)记录 Chromium 单实例 socket 目录及应用自身沙盒初始化失败；此前未启动 OpenDesk 候选，也未点击快捷栏。随后以合成 AppKit 窗口代跑；[已加载身份](../../.runtime/tests/configurable-tool-menu/fixture-native.0GM6EapM/loaded-processes.txt)与[系统菜单](../../.runtime/tests/configurable-tool-menu/fixture-native.0GM6EapM/menu-root.json)可核查。合成窗口[在打开菜单前处于前台](../../.runtime/tests/configurable-tool-menu/fixture-native.0GM6EapM/target-before-click.json)，但[打开菜单后前台 PID 已变](../../.runtime/tests/configurable-tool-menu/fixture-native.0GM6EapM/target-menu-open.json)，因此停在选择菜单叶节点之前，无首击、无拖动样本。退出后复验候选指纹未变，只清理本轮启动进程，没有再向共享桌面发出动作。两次尝试均不能判定产品定位或拖动的结果。

重验以[原相对位置需求](../../apps/codex-prompt-shortcuts/MAINTAINERS.zh-CN.md#拖动后的相对位置需求)为准。由唯一桌面操作者在隔离 HOME、合成库及不含真实会话的一次性工作区进行；每款记录真实应用版本、精确 PID/可执行路径、候选签名和资源指纹、两侧窗口 ID、逻辑点坐标与截图。先跑默认发现（无强制 scope），再单列明确配置的路径范围及旧 CLI 偏移兼容。若隔离真实应用不可用，记未运行。模拟 profile 可辅助诊断，不代替原生通过。

| 关键 UI 场景 | 通过条件 |
| --- | --- |
| 三应用默认位置与切换 | 分别在 Codex、Claude Code 的 Code 界面和 OpenCode 从系统菜单打开，恰有一个原生竖排浮栏，落在各自有效内容区原锚点；以旧位置合同及同条件历史基线校核。目标移动、缩放、同应用切窗以及切到另一款真实应用后重算位置；无关前台应用隐藏，切回恢复。首次只显示浮栏，无编辑器、搜索、输入、复制或发送。 |
| 顶部实体拖动 | 每款通过原顶部拖动区实际拖两次（两轴改变），第二次拖回原程序位置。每次保留选定窗口的拖前、移动中及松手后证据；松手后连续两次稳定采样，跨过 160 ms 保存合并及一次跟随刷新；目标不动，浮栏确有位移且不弹回。比较窗口 ID、绝对和相对坐标；不使用 API 的 `setPosition` 代替手势。 |
| 位置保存、独立与恢复 | 为三款分别设置三个不同偏移；松手后核对合成库中只有当前应用偏移变化。验证同应用另一窗口继承、跨应用来回各自恢复、管理器隐藏往返、关闭重开和受控重启；仅重置当前应用；迟到旧移动不覆盖新位置。另以带非零偏移的旧库跑 CLI→菜单及反向，并记录两入口实际解析的库路径与目标身份。 |
| 边界和布局 | 目标纯平移时，无遮挡且未裁切的浮栏跟随相同位移；改变目标高度或浮栏高度后，按新锚点保留用户偏移。覆盖屏幕边缘、空间不足、空间恢复、长栏；有混合缩放显示器时测试跨屏并记录条件。自动裁切和自动跟随不得写偏移。观察焦点、拖动起点和实际窗口布局。 |

只读 `menu-ax placement` 复用候选 PID、子 UI host 和 AX/CG 精确窗口匹配，读取两窗稳定坐标和相对原点差；原点差不等于库偏移。[编译及拒绝错误 PID 的回执](../../.runtime/tests/configurable-tool-menu/placement-regression.aVUZlymG/)只证明探针可用。

**2026-11-26 真实 OpenCode 复现。** [试次目录](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/)记录真实 OpenCode 2.2.7（PID 96326、窗口 2316）的隔离启动、工作目录和可用窗口。应用的 Chromium 沙盒无法在外层进程沙盒内初始化；测试进程保留外层隔离，只关闭嵌套的 Chromium 沙盒，并窄放行必要的测试 socket 和设备路径。没有改系统权限。冻结 `dist/OpenDesk.app` 的[试前指纹](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/candidate-before.json)、[试后指纹](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/candidate-after.json)与交接一致，严格签名复验通过。主程序与 UI host CDHash 分别是 `800cc4da0f302c84d0a7051a15f15b6fc6573ece`、`6238a999863472413cfbdf2f731b580e7ad8f89d`；`master` 的 `ada827ed7ad538968f6971570ce7f2c1a571d477` 只标识 Git 基线，菜单源码改动在原有未提交工作树中。三个入口各自启动并结束，中间没有共用活跃工具会话；三次日志都确认实际读取同一合成 `fixture-library/library.json`。显式菜单和 CLI 指向同一 PID、executable 和路径键。CLI 加载已核对字节的包内共享模块副本及工作树薄入口。

| 场景 | 判定 | 窗口和库证据 |
| --- | --- | --- |
| OpenCode 默认发现、一级菜单首击、初始锚点 | 通过 | [真实原生菜单回执](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-default/menu-action.json)为一次 AXPress，OpenCode 保持前台；[打开前后的 host 清单](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-default/host-after.json)只多了一个原竖栏（ID 2360），无独立编辑器或搜索窗口。目标 `(256,104,1280,800)`，栏 `(300,383,60,280)`，相对窗口原点 `(+44,+279) pt`，符合 16 pt 左锚点和合成偏移 `(+28,+19)`。[稳定读回](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-default/initial-placement.json)及[原栏截图](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-default/toolbar-initial.png)。 |
| 首击无输入、复制、发送 | 部分核实 | 菜单动作前后剪贴板 change count 均为 64、库 SHA 未变，没有看到已发送消息。隔离目标启动截图和稍后截图之间出现草稿及模型选择变化，采样未锁住交互时间窗，不能归因于菜单，也不能据此签发“无输入、无发送”整项通过。 |
| 默认菜单顶部两轴拖动与保存 | 失败 | 栏顶部系统 AX 命中 UI host，AppKit/AX 观察到 8 条窗口移动通知。目标一直前台且框不变；栏从 `(270,385)` 移到 `(321,415)` 后，在松手前跳到 `(278,390)`；松手为 `(283,393)`，稳定采样无栏。日志报 `FloatingWindow.setPosition / UI_DRIVER_FAILURE`，库与 seed 逐字节一致。[物理指针与 WindowServer 轨迹](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-default/drag-out-physical.jsonl)。 |
| 显式目标菜单顶部两轴拖动与保存 | 失败 | 目标框、前台 PID、拖动起点、库和偏移与默认菜单相同。栏在松手前回跳，松手只剩 `(+5,+3) pt`，随后隐藏并报同一位置错误；路径键没有写入。[轨迹](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-explicit/drag-out-physical.jsonl)及[库读回](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-explicit/library-after-drag.json)。 |
| 当前共享模块 CLI 顶部拖动一次与保存 | 通过该试次 | 同一 OpenCode PID 和窗口 ID、同一显式身份，目标在试次内不动，但此时已在另一屏幕坐标。栏 `(443,402) → (503,437)`，松手及跨过保存合并期后保持 `(+60,+35) pt` 位移。[独立读回](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-cli/drag-after.json)与[截图](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/opendesk-cli/toolbar-after-drag.png)一致；只有 OpenCode 路径位置键改为 `(+82,+54)`（按拖后栏和目标实际坐标减去锚点计算）；OpenCode Bundle ID、Codex 兼容偏移和 Claude 键未改。CLI 首次读回为 `(+44,+279)`，探针下手前为 `(+38,+279)`；两者之间目标有未受控移动，不能把这 6 pt 归为入口默认差。 |
| 目标纯平移、缩放、双窗切换、切到无关应用隐藏再回来、拖回与重启 | 未运行正式验收 | 有目标移动后相对原点仍保持的只读样本，无受控的同条件前后库校验；CLI 重启前发现前台已切到日常 Codex，预检停止。用户报告正在比较浮栏后停止发送鼠标输入。未复跑拖回、目标调整、切换或重启。 |
| Codex 和 Claude Code 交叉确认、三应用独立性、旧版实窗对照 | 未运行完整验收 | Codex 正在使用的日常实例只做下述窗口几何只读采样；未启动或接管其会话。未取得隔离的 Claude Code 工作区。CLI 试次只证明写入 OpenCode 路径键没改动其他合成键。[历史记录](../../.runtime/tests/prompt-shortcuts-position-20261029/final-provenance.json)可核对旧快照和主程序/UI host 哈希，但未取得已确认正常的整套旧包；OpenCode 2.2.0 按钮测试和离线测试不能代替本轮实窗合同。 |

**左边距现场补测。** 用户报告一个浮栏的间距较正常，另一个过宽；[只读几何快照](../../.runtime/tests/configurable-tool-menu/placement-real.lBQhoGj3/observed-user-margin-windows.json)时，只见安装副本的浮栏（host 62445、窗口 1187，x=460），在 Codex（PID 1785、窗口 1175，x=125）前方。栏距窗口左原点 335 pt；按当前 profile 的固定 300 pt 侧栏估算，栏外侧距名义内容边缘 35 pt，比默认 16 pt 多 19 pt。实际侧栏宽度、现场所读偏移、另一个栏的位置及旧版约 8 px 均未核实。OpenCode 隔离首击的 44 pt 是到窗口左边缘的距离，其中 28 pt 来自合成库；与 Codex 的名义内容间距不能直接比较。

**最早差异和建议。** 在目标前台和目标窗框都未变化的拖动采样内，两个菜单入口均在松手前回跳，CLI 没有。真实窗口能移动，显式身份也能复现，所以先核对原生拖动期间的程序定位请求和松手事件交接：在同一单调时间线上关联 `dragActive`、跟随端 `setPosition` 的请求坐标/时机、原生最终 `move` 事件、JS 收件及保存判据。AX 窗口通知不证明 JS 收到最终事件。若证实跟随在同一目标的手势期间写回旧位置，最小改点是延后这次位置写入，保留目标丢失、切窗及换应用时的及时隐藏语义。间距另用相同目标和库对照有效内容左缘、身份键、偏移和裁切；只有读回证明是偏移选择问题时，再处理入口兼容，不先改三应用的布局常量。测试启动的进程已清理，已安装副本及日常 Codex 的进程未动；本记录不作发布或专家评分。

### 2026-11-26：Codex 提示词按钮未填入

用户报告旧版点击浮栏上的提示词按钮会填入 Codex 草稿，当前未填入。该项和系统菜单首击是两个动作：菜单首击只打开浮栏；浮栏上的启用提示词按钮应填入当前已核验的 Codex 输入框，保留已有草稿且不发送。此项现场为用户报告失败；本轮未在日常会话中重放点击或读取草稿、剪贴板和用户库。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 现场浮栏归属及当前目标 | 已确认 | Codex 前台 PID 1785、窗口 1175，安装版本 `26.1120.50957`；浮栏 1187 属于 `/Applications/OpenDesk Personal Menu.app` 的 UI host PID 62445，主程序 PID 62434。见[首个只读窗口样本](../../.runtime/tests/configurable-tool-menu/codex-insertion.4eYJobxj/window-owners-codex-front.json)（摘自探针输出，非点击时刻）及[可执行路径](../../.runtime/tests/configurable-tool-menu/codex-insertion.4eYJobxj/executable-paths.txt)。稍后前台已切走，探针无匹配窗口。 |
| 当前入口与候选指纹 | 已确认 | 现场是已安装的菜单副本。磁盘上主程序、UI host 的 CDHash 和 SHA-256、产品入口及工具 JS 资源与冻结候选相同；冻结包指纹与 handoff 完全一致。另一个 `/Applications/OpenDesk.app` 签名不同，未观察到它拥有这条浮栏。见[指纹](../../.runtime/tests/configurable-tool-menu/codex-insertion.4eYJobxj/bundle-fingerprints.txt)。这确认进程路径和包内资源；本轮未读取现场进程的实际配置或内存中的 JS。 |
| 旧版填入依据 | 历史通过四项 | [10 月 29 日的真实按钮记录](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#旧输入候选与窗口隔离)使用独立 CLI、显式配置和合成库，在 Codex `26.1023.50603` 上逐字读回四项；当时主程序指纹不同。该记录不证明用户当时运行的完整包身份，也不证明旧入口在当前 Codex 仍通过。 |
| 当前按钮逻辑与差异 | 离线 8 项符合预期 | 冻结 `insert.js`、`targets.js` 与 HEAD 及 10 月 29 日最终快照的对应指纹相同；HEAD 单文件和打包 `tool.js` 的按钮填入主体未改，默认 Codex profile 仍为 `paste`。使用冻结包 JS 和合成窗口、编辑器通过同一按钮回调：稳定前台时，默认与显式身份均能填入。模拟默认 `window.current` 无法确认前台、而显式 PID/路径查询正常时，默认菜单回执为 `NO_CURRENT_TARGET / not_started` 并复制，显式菜单与 CLI 仍填入；若浮栏实际夺前台，模拟回执为 `NOT_FOREGROUND / not_started` 并复制。[离线回执](../../.runtime/tests/configurable-tool-menu/codex-insertion.4eYJobxj/offline.json)不证明现场发生任一分支。 |
| 新版 Codex 实窗按钮、库及结果读回 | 未运行 | 未取得与日常 Codex 隔离的空白工作区；没有读取现场提示词、会话、事件日志或库，没有合成鼠标或键盘输入。此次不把拖动的回跳证据归为按钮插入证据。 |

可测的最早差异在发现和点击时的前台/窗口核验，先于编辑器输入；具体现场拒绝码未知。最小实窗对照是在同一隔离的当前 Codex 空窗口、同一合成库中，比较当前 CLI 显式范围 → 菜单默认 → 菜单显式范围，每次只点一个测试提示词。同步记录菜单宿主、UI host 和目标的前台/窗口 ID，以及回调的 `code`、`actionState`；独立确认草稿全文及未发送。若只有菜单默认返回 `NO_CURRENT_TARGET`，查点击时默认窗口核验；若实际失焦则查原生浮栏为何夺焦；若两入口均已确认窗口但拒绝，查当前版本的编辑器发现和回执。保留拒绝时保护草稿和不盲目重试的限制。此轮未改产品代码或包。

### 2026-11-26：OpenCode 实窗提示词按钮未填入

本次验证的是浮栏上的提示词按钮。预期为将全文填入草稿且不发送。使用 /Applications/OpenCode.app 的 OpenCode 2.2.7、隔离 HOME、空工作区、独立服务端口和合成库；为独立读回测试编辑器，Electron 启用了 `--force-renderer-accessibility`。

| 入口 | 判定 | 证据 |
| --- | --- | --- |
| 默认发现并从系统菜单打开 | 受控点击未完成 | [日志](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-default/opendesk.log)收到一次探针未发出的按钮回调，预检报告 `MISSING_FIELD / not_started / preflight`，随后复制了合成提示词。期间前台在多个窗口间切换，点击时的目标身份不明。 |
| 显式目标，从系统菜单打开 | 填入失败 | [原生菜单回执](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/action.json)显示菜单项 AXPress 已发出；打开后[位置读回](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/placement.json)确认栏窗口 2603，目标为 OpenCode PID 45920、窗口 2585。菜单探针未认定管理图标即时可点击，后续点击探针在预检停止；[程序日志](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/opendesk.log)捕获一次探针未发出的按钮回调，确认编辑器后在键盘输入前报 `FOCUS_UNVERIFIED / unknown / focus`。[同窗独立读回](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-explicit/independent-after.jsonl)仍为空。 |
| 显式目标，共享模块 CLI | 填入失败 | 同一目标 PID/窗口、同一合成库、[同一栏原点](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/placement.json) `(338,441) pt`；栏窗口 2609。此前台目标、窗口身份和唯一提示词按钮经预检，[实点及读回](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/click.jsonl)记录指针 (368,549) 和随后 6 秒的同窗采样，始终无合成草稿、无发送，剪贴板 change count 均为 76。[程序日志](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/opendesk.log)进入键盘输入阶段，最终报告 `READBACK_MISMATCH / unknown / readback`。 |

[栏截图](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/opendesk-cli/toolbar.png)里的两个可见按钮分别是管理入口和合成库中唯一启用的提示词。这种布局不能识别版本或证明同时开了两条栏。两次显式试次的合成库 SHA-256 相同。使用的[冻结包指纹](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/candidate.json)和[退出后指纹](../../.runtime/tests/configurable-tool-menu/opencode-buttons.jT8FT803/candidate-after.json)一致；候选包含未提交的工作树改动，master HEAD 只作只读基线。本轮没有接管已安装的 OpenDesk 或日常 OpenCode；Codex 和 Claude Code 按钮实测未运行，也未取得已知正常旧包做当前版本对照。

最早观察到的入口差异在焦点交接：菜单试次停止于焦点验证，CLI 试次进入键盘输入阶段后仍读不到草稿。菜单按钮点击的时序未由探针控制，两者都失败，不能据此把问题归因于菜单。建议最先记录同一编辑器在点击前、聚焦后、输入前的原生焦点，以及输入后的同窗读回；保持无发送，并在动作结果未知时停止。

### 2026-11-26：旧粘贴路径与当前 Unicode 键入对照

能确认的最早输入实现差异早于菜单抽取：10 月 29 日的无剪贴板改动把「写入剪贴板并模拟 `Cmd+V`」改成「重读草稿、焦点和选区，再调用 `keyboard.type(suffix)`」。旧实现见 [OpenCode 2.2.0 实际加载的 helper 快照](../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/toolbar-02/insert.js)第 289–299 行；冻结候选见 [当前 helper](../../apps/codex-prompt-shortcuts/insert.js)第 299–307 行。macOS 这一路通过 [Unicode CGEvent](../../automation/keyboard_type_darwin.go) 发往 HID 事件流；`type-dispatched` 只表示调用返回，不能证明目标编辑器收到了事件。该版 helper SHA-256 前缀为 `a5703b49a1d7`，[10 月 29 日记录](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#旧输入候选与窗口隔离)和[当时运行指纹](../../.runtime/tests/prompt-shortcuts-no-clipboard-20261029/final-provenance.json)已经注明真实输入未通过（`nativeInputPassed:false`）。之后抽取共享菜单模块时，按钮的 `insertPrompt` / `currentInserter` 主体、`insert.js` 和 `targets.js` 没有随之改变；库和锁的变更不解释同库、同目标的显式菜单/CLI 差异。

旧版来源可以核对到通过试次，尚不能复现其完整运行环境：[OpenCode 2.2.0 历史记录](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#旧输入候选与窗口隔离)有空稿、连续插入和选区追加三项实点及独立逐字读回，[加载快照](../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/toolbar-02/loaded-provenance.json)中的 main/helper/targets SHA-256 前缀分别为 `e34e6a37d8d3` / `11701b6716fe` / `a83b421f6d46`，记录的主程序/UI host SHA-256 前缀为 `e7ccda541b94` / `44e68f6db6ca`。[Codex 10 月 29 日的历史记录](../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#旧输入候选与窗口隔离)有四项实点、独立 AX 和 Copy 全文相等，main 前缀 `1b36e53c7763`，主程序/UI host 前缀 `1f0bf0ea09cd` / `556cb5385510`；当时的懒加载 helper 没有同一时点独立哈希。所查旧构建和安装副本未找到与通过试次同时匹配的签名主程序和 UI host，未运行旧入口。历史记录不是用户当时完整包的来源证明。

**本轮运行身份。** 冻结包仍是 `dist/OpenDesk.app`；[试前](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/candidate-before.json)、[试后](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/candidate-after.json)、[交接](../../.runtime/tests/configurable-tool-menu/handoff/js-candidate-bundle-fingerprint.json)与 2.2.7 试次的指纹完全一致。主程序 / UI host CDHash 为 `800cc4da0f302c84d0a7051a15f15b6fc6573ece` / `6238a999863472413cfbdf2f731b580e7ad8f89d`，深签名验证通过。`master` 的 `ada827ed7ad538968f6971570ce7f2c1a571d477` 仅是参考基线，候选含未提交菜单代码。当前实机 OpenCode 已是 **2.4.2**，[签名与路径](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/opencode-signing.txt)；实际隔离目标从 `/Applications/OpenCode.app` 启动，CDHash 为 `422fabdd7c145b91694506dc14de69f2a7ab5e45`。第一个隔离实例遇到 SecurityAgent，没有处理授权提示；第二个用测试 keychain 参数、隔离 HOME/工作区、独立服务端口与 Electron AX 开关启动。未修改系统权限或已装应用。

**2.4.2 窗口观察（非受控）。** 冻结候选主程序 PID 52368、UI host PID 52380。在探针尚未选择菜单或点击按钮时，[候选日志](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/opendesk-default/opendesk.log)先收到原生菜单动作，向隔离目标 PID 52091／窗口 2677 打开浮栏 2691；约三秒后又收到唯一启用提示词的按钮回调，记录 `type-start`、`type-dispatched` 和 `TEXT_OBSERVED / acknowledged`。按钮回调后约 3.4 秒，[独立 AX 读回](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/live-editor/observe-before.jsonl)确认同一个目标窗口前台、系统及应用 AX 均焦于同一编辑器，合成文本逐字相同（`exactFixture:true`、UTF-16 长度 41）；[实窗截图](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/live-editor/observed-after-unowned-event.png)显示该文本仍在草稿框。读回文件虽名为 `observe-before`，采样时间戳在按钮回调之后。启动后和读回时剪贴板 change count 均为 88，[合成库](../../.runtime/tests/configurable-tool-menu/insertion-followup.reg6MPm1/fixture-library/library.json)前后 SHA-256 均为 `ad04f5477f934814d1521bc342e2728b22fd5b9c069a0c271d409d466cf19d65`。没有受控的首击→按钮观察间隔、点击前后的原生焦点序列、实际输入事件接收轨迹或完整发送轨迹；截图只能证明当时的草稿状态。随后发生非本探针的窗口移动和前台切换，结束本轮，不重放。未读取日常 Codex 编辑器；本轮隔离目标、候选及已识别的子进程均已退出。

| 动作或矩阵 | 判定 | 证据范围 |
| --- | --- | --- |
| 一级系统菜单首击只打开一条原浮栏 | **打开浮栏有证据；完整合同未验证** | 前轮 2.2.7 有原生首击与一条浮栏的位置读回，但未锁住首击之后的无副作用区间。本轮 2.4.2 观察到一条栏，菜单与按钮事件来源均未归属；不能签发首击无编辑器、无搜索、无输入、无复制、无发送的独立通过。 |
| 前轮 2.2.7：共享模块 CLI 实点提示词 | **失败** | 显式目标 PID 45920／窗口 2585，合成库与栏原点和显式菜单相同。实际点唯一按钮，日志包含 `type-start` 和 `type-dispatched`，最后 `READBACK_MISMATCH / unknown / readback`；此前台同窗独立观察六秒仍是空稿，无发送。缺目标接收原生键盘事件的证据。 |
| 前轮 2.2.7：显式菜单的提示词回调 | **该回调填入失败；受控按钮点击未完成** | 探针在点按钮前停止；非探针回调发现了编辑器，在键盘调用前报 `FOCUS_UNVERIFIED / unknown / focus`，同窗为空。前轮默认菜单的 `MISSING_FIELD` 并复制合成正文，窗口身份不明，不计受控失败。 |
| 本轮 2.4.2：默认菜单的提示词回调 | **观察到完整草稿；受控按钮验收未完成** | 同窗独立全文通过比对，但点前状态、操作者、发送轨迹未受控。当前 CLI、显式菜单、既有草稿与选区，本轮未运行。 |
| 匹配旧版入口 / 当前隔离 Codex 与 Claude Code | **未运行** | 未取得与历史通过试次匹配的完整签名旧包；未进入当前两款应用的隔离输入验收。Codex 现场为空是用户报告，仍无可归因的点击时焦点与投递证据。 |
| 位置与真实顶部拖动 | **前轮默认/显式菜单失败，CLI 单次通过；其余未运行完整验收** | 见上方位置记录。首击打开有部分位置证据；移动/缩放、同应用双窗和跨应用跟随、隐藏恢复、拖回、应用偏移隔离及重启恢复仍未齐。本轮未补位置/拖动矩阵。 |

在 2.2.7，最早观察到的入口差异是菜单回调在焦点核验止步，而 CLI 进入键盘派发。CLI 也失败，因此菜单抽取无法单独解释空稿；产品没有观察到编辑器值变化，独立 AX 读回也为空。仍需区分事件未抵达、抵达后未改写编辑器、以及读回没有反映实际内容。2.4.2 已观察到当前候选报告派发后同窗出现完整草稿，但动作来源未受控；不能断言 Unicode 路径全局失效，也不能把当前 Codex 现场归为已证实的投递故障。

**最小修正方向。** 桌面能由单一操作者控制后，在同一应用版本、签名宿主、显式目标和合成库下，分别开全新空白试次，仅改变输入方式（诊断用的单次 `Cmd+V` 对照当前 Unicode 键入）。每次实点一次，记录点击前、聚焦后、派发前三个原生焦点与前台 PID/窗口 ID，区分调用返回和目标接收，再对同窗独立全文、未发送和剪贴板取证。若同一焦点下仅 Unicode 稳定失败，最小产品改点是共享 `insert.js` 的输入方式，按受影响应用/版本核验，保留成功不占用剪贴板及既有草稿语义。若同条件下只有菜单在派发前失焦，修该入口向目标编辑器的焦点交接。保留窗口、草稿和选区守卫；任何 `unknown` 都不尝试第二种输入。拖动按独立故障继续验证，暂无依据改定位常量。

## 探针与计时复现

从仓库根目录运行。以下只准备工具、读取签名和预检；`MENU_CANDIDATE_APP` 要先从已验证的交接中取绝对路径，禁止默认指向 `dist` 或已装应用。

```sh
cd /Users/shopme/Documents/workspace/opendesk
umask 077
menu_tools=tests/app-lifecycle/tools/configurable-tool-menu
menu_run=$(mktemp -d .runtime/tests/configurable-tool-menu/js-acceptance.XXXXXXXX) || exit 1
node "$menu_tools/fingerprint-candidate.mjs" "${MENU_CANDIDATE_APP:?先核对交接中的候选绝对路径}" > "$menu_run/candidate-fingerprint.json" || exit 1
xcrun swiftc -warnings-as-errors "$menu_tools/main.swift" -o "$menu_run/menu-ax" || exit 1
"$menu_run/menu-ax" preflight > "$menu_run/ax-preflight.json"
```

[`fingerprint-candidate.mjs`](../../tests/app-lifecycle/tools/configurable-tool-menu/fingerprint-candidate.mjs) 只读输出应用版本、主程序与 UI host 的签名和哈希，以及 AppMode 资源指纹。它不判定发行资格，也不启动应用。实测前及实测结束重新运行，核对同一路径的清单未漂移。[`main.swift`](../../tests/app-lifecycle/tools/configurable-tool-menu/main.swift) 的 `list --root-only` 用于捕获有序真实菜单；核对目标进程身份后才允许 `select` 或 `dismiss`。点击收据仅证明动作调用，后续必须核对窗口/动作结果。现有测量探针以固定的中文 AX 窗口/按钮名匹配；如冻结包的实测名称不同，先用该候选的 AX 证据调整独立探针并记工具版本，不能用放宽匹配掩盖重名。

- 冷开：在目标窗口和前台 PID 就绪、托管壳已就绪而工具会话确实未运行时，先打开系统菜单（`list --root-only`），再用 `measure-open --bundle … --pid … --target-pid …`。从真实原生菜单叶节点 AXPress 起算；AX 窗口和 CG 可见窗口一致，且工具图标按钮启用、可按、原生命中时停止。探针不会替用户按图标；每次样本后单独验证工具已关闭、会话已回收，再准备下一次。只有窗口不存在不足以证明冷状态。
- 切回：保留上下文与已验窗口 ID，切至确定无关应用，证明旧 ID 不可见，再用 `measure-return --bundle … --pid … --target-pid … --away-pid … --window-id …`。收到 armed 后由唯一操作者直接切回合成目标。以最后一次观测到离开前台应用的单调时间为保守起点，以同一 ID 的原生可见可交互时刻为终点。记录切换前后身份和失败原因。环境、窗口尺寸、语言、外观、探针版本、签名与目标进程均随样本保留。
- 预先分配 `latency/cold-01.json` 至 `cold-30.json`、`return-01.json` 至 `return-30.json`；标准错误单存。已排定样本若中断/探针没出 JSON，保留原始文件，以有理由和关联现场的 `status: failed` 收据登记该槽；尚未进行的留为缺项。不能用后续成功替换失败槽。运行 `node tests/app-lifecycle/tools/configurable-tool-menu/summarize-latency.mjs "$menu_run/latency"`，p95 用第 29 个有序值，失败计为无穷；冷开 ≤ 2000 ms、切回 ≤ 500 ms。有效 p95 也不豁免 M6 的其他条件或架构硬失败项。

准备验证：Swift 探针以 `-warnings-as-errors` 编译成功，`preflight` 返回 `accessibilityTrusted: true`；Node 指纹工具在历史开发副本验证成功且拒绝相对路径。延迟汇总使用合成回执验证：一处失败仍计入、有两处失败时 p95 无穷且失败、样本缺失时矩阵不完整。上述数据位于准备目录，**均不是 JS 候选原生验收或实际延迟数据**。

## 独立评审与发布判定

[评审 A](../../.runtime/tests/configurable-tool-menu/integration/release-coordination.QeRAOeqS/reviewer-a.md)核对了冻结开发包、实际加载和本地安装记录，因缺合格发行候选及 M5 等证据拒绝评分。[评审 B](../../.runtime/tests/configurable-tool-menu/integration/release-coordination.QeRAOeqS/reviewer-b.md)独立复核了首击、十连击和 60 个原始延迟槽，因缺正式候选、M5 未运行且开发 M6 计时未达标拒绝评分。两份回执指向同一开发交接，均无数值分，不计入发行评分。

待同一冻结发行候选 M1–M6 全过，两位未参与实现的评审各自提交候选指纹、五维每维四项分数、逐项证据链接与扣分理由；若仍缺证则写明拒评分原因。两人须各 ≥96/100、各维各 ≥18/20。没有评分或任何必需证据缺失，结论保持未通过。

### 2026-11-26：真实 UI 与独立评分 Goal 预检

正式 Goal 已设为进行中。首击、按钮填入、位置与拖动，以及 M1–M6 必须归于同一个合格发行候选。现有历史实窗通过项和开发包结果留作诊断证据。两位未参与实现的评审仍须分别至少 96/100、每维至少 18/20；无发行实窗证据不出分。

| 前置条件 | 本次复核 |
| --- | --- |
| 正式候选与可安装前版 | 未找到。冻结开发包签名完整、指纹与交接一致，但签名是 `OpenDesk Local Development`，没有 TeamIdentifier。本机默认身份查询无有效代码签名身份。已核对[本地制品](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/local-artifacts.txt)、[签名人](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/development-signer.txt)、[GitHub 发行列表](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/github-releases.json)和 CI 工件[第一页](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/github-artifacts.json)、[第二页](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/github-artifacts-page2.json)：发行列表为空，36 项 CI 工件中无 macOS 安装包。未知私有分发渠道。 |
| 独占隔离桌面 | 未交接。当前控制台是日常账号；只读 [AX 探针](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/ax-preflight.json)通过当前权限预检。[安装版本](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/installed-app-versions.txt)为 OpenCode 2.4.2、Codex 26.1120.50957、Claude 4.4212.0，未启动或接管会话。 |
| 本轮正式 UI 结果与专家评分 | M1–M6 均未运行，两位专家均无数字评分。未复用 2.4.2 非受控草稿观察作为通过。前次隔离 OpenCode 留下的一个 CLI 服务经执行路径和专用端口双重确认后已[清理](../../.runtime/tests/configurable-tool-menu/release-goal-preflight.HjYROusm/prior-owned-sidecar-cleanup.txt)。 |

收齐签名发行候选及源码/指纹交接、正常可安装的前一版本、独占离线测试环境后，先从 Finder 核对实际运行身份。在三款真实隔离应用分别验证首击和按钮，再完成位置、拖动及 M1–M6；全部通过后由两位评审独立看同一份证据。

**草稿证据工具。** [独立草稿校验器](../../tests/app-lifecycle/tools/configurable-tool-menu/verify-draft-trial.mjs) 只读隔离合成试次的 `TRIAL.json`。从仓库根目录运行 `node tests/app-lifecycle/tools/configurable-tool-menu/verify-draft-trial.mjs "$TRIAL"`；0 表示两项草稿比较相等，1 表示至少一项不相等，2 表示收据不足。输出无草稿正文，分别给出首击与按钮的草稿核对结果。

收据的 `target` 记录 `pid`、`windowID`、`launchEpochUs`、`editorToken`；`expected.before` 与 `expected.afterButton` 在试次前确定，后者写入按光标或选区约定应保留的完整草稿。`actions.menuUs` / `actions.buttonUs` 来自两个归属已确认的实际动作。`samples` 依序保存 `beforeMenu`、`afterMenu`、`beforeButton`、`afterButton`，每条包含同一目标身份、`frontPID`、`focusedWindowID`、`startedUs`、`endedUs`、`source` 和 `draft`；动作和采样使用同一单调微秒时钟。`editorToken` 必须由独立探针核对同一编辑器实例后关联，不能用编辑器名、角色或固定字符串代替。只有原样全文读回可标 `source: "independent-exact-editor"`；投影值、代理回执和仅截图不得标记为精确全文。未确认动作来源、无发送、无复制或唯一浮栏时，草稿相等也不能判 UI 通过。

[离线验证](../../.runtime/tests/configurable-tool-menu/draft-trial-verifier.QDrMS4Sf/verification.json)覆盖精确保留、多余换行、Unicode 组合差异、错编辑器与时序异常等九项，未执行产品 UI。对本轮既有 2.4.2 日志的重新比对确认：首次独立读回在按钮回调后 3435 毫秒才开始，不能把文件名 `observe-before` 当作点击前证据。旧探针的 `exactFixture` 允许末尾换行，而且 Swift 字符串会按 Unicode 规范等价比较；该观察不转为新的逐码元通过。
