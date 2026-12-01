# 提示词快捷栏历史候选与证据

当前判据见[需求](requirements.zh-CN.md)、[测试矩阵](continuous-write-tests.zh-CN.md)和[发布验收](continuous-write-release.zh-CN.md)。本页的结果按实际加载的入口、候选和试次归属。链接指向仓库本机的 `.runtime/`，原始日志、图片和回执在产出机器保存。历史长文仍可从提交 `5fb3ec2d911acdaed86900a84359ea4ce572dc0f` 的 `docs/quality/` 查到，例如从仓库根执行 `git show 5fb3ec2d:docs/quality/codex-prompt-shortcuts-codex-desktop.md`。旧手测和原生管理器决策原文在该提交的小应用目录。

## 外观、管理与数据

- **2026-10-27 · R1.2 纯文字 `candidate2`。** `540be750 + dirty`，实际加载 `main.js=6208ac5c…`。五按钮、分页、禁用空槽及 tooltip/AX 标签经过自有窗口验收。红色角标被否决，评审从 92.6 和 93.0 到最终 95.4。旧 tooltip 预览另有实窗，公开 `preview.js` 当时仅对照过声明。[纯文字候选](../../../.runtime/tests/codex-prompt-shortcuts-r12/text-ui/candidate2/) · [预览证据](../../../.runtime/tests/codex-prompt-shortcuts-preview/)
- **2026-10-27 · logo、管理器及复制通知。** `39ff3eeb + dirty`，固定开发包 `main.js=16904426…`。独立确认复制 31 个 UTF-16 单元，12 次交替复制同时最多两个消息窗，管理器焦点和退出清理有回执。栏、管理器、消息视觉均分 94.4／94.0／94.6。[回执及评审](../../../.runtime/tests/codex-prompt-shortcuts-messages/)
- **2026-10-27–28 · R1.2 产品及库。** 产品候选使用 `39ff3eeb` 至 File 基础 `b7280bef` 的版本并携带未提交改动。保留了内核锁/旧 nonce 拒绝、异常退出草稿核对而不重放、正式 Browser 解析器验实际导出、+90/+30 偏移重启恢复。R15 `final-06` 自有窗口 22 个稳定场景最长 458 ms，冷开 974 ms，拖动 +70/+24 跨进程恢复。一轮 `exact-refresh` 自有跟随 14 个场景收敛最长 258 ms，但两张原图仅见壁纸，视觉失败。自有句柄和受控 Events 接线只证明该试次。[R1.2 原始记录](../../../.runtime/tests/codex-prompt-shortcuts-r12/) · [R15 自有窗口](../../../.runtime/tests/codex-prompt-shortcuts-r15/final-06/)

## 旧输入候选与窗口隔离

| 日期与入口 | 实际结果及范围 | 证据 |
| --- | --- | --- |
| 2026-10-28 · R21 `direct-03`，Claude 4.29.0，`b7280bef + dirty`，`main=fb8b8615…` | Claude Code 唯一 `Prompt` 在深度 44，两次经 Cowork 返回 Code 后恢复浮栏。严格追加以 `EXISTING_DRAFT / not_started` 拒绝，再复制全文，原草稿未变。无严格事务通过证据。 | [加载](../../../.runtime/tests/codex-prompt-shortcuts-r21/direct-03/) · [实窗回执](../../../.runtime/tests/codex-prompt-shortcuts-r21/direct-03-probes/) |
| 2026-10-28 · `latency-r2`，Claude Code 与 OpenCode 2.2.0，配套 CLI；`main=e34e6a37…`、`insert=11701b67…`、`targets=a83b421f…` | 两款各三次真实粘贴，独立 Copy 全文相等。OpenCode 的初始稿含预置空格，选区时该旧合同走追加。移窗 8 pt 后旧映射返回 `STALE_TARGET`。耗时每场景仅一个样本，OpenCode 全同屏视觉因 tooltip 遮挡未通过。 | [Claude](../../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/toolbar-01/) · [OpenCode](../../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/toolbar-02/) · [移动检查](../../../.runtime/tests/prompt-shortcuts-input-20261028/latency-r2/mapping-change-result.json) |
| 2026-10-29 · Codex `26.1023.50603`，隔离 CLI `toolbar-live-03`，`main=1b36e53c…`，Runtime/UI host `1f0bf0ea09cd… / 556cb5385510…` | 空稿、连续、中间光标及非空选区四项真实粘贴得到独立 AX 与 Copy 全文相等，按旧写入语义验。两份控制器整体失败；未聚焦追加缺证，随后测试窗有外部争用及来源未知的额外回调。懒加载 helper 未留同一时点指纹。后续占位歧义修复的 536 项是离线结果。 | [加载日志](../../../.runtime/tests/codex-desktop-session-20261029/toolbar-live-03/stdout.log) · [收口证据](../../../.runtime/tests/codex-desktop-session-20261029/closeout-evidence.json) |
| 2026-10-29 · Unicode `keyboard.type` 候选，`c65848c + dirty` / `main=ab1a317f…` | 沿用 `inputMode:'paste'` 的兼容字段，改为 Unicode 事件；验证了离线回执和锁止。隔离 TextEdit 仅到 hidden READY，候选回执为 `nativeInputPassed:false`。无真实键入或剪贴板不变结果。 | [运行指纹](../../../.runtime/tests/prompt-shortcuts-no-clipboard-20261029/final-provenance.json) |
| 2026-10-29 22:08 · 多应用 v5，`c65848c + dirty` / `main=1446cb17…` | 569 项离线通过，覆盖同名窗原生身份、通知前点击和旧引用失效；v5 实际仅观察 OpenCode 加载。此前三款各有一个窗口、分别两次旧粘贴成功。原始 OpenCode 空框选区不可读，旧结果使用过空格；两扇 Claude 旧测试窗的 AX identity 已失效。 | [旧一](../../../.runtime/tests/prompt-multi-app-live-20261029/accept-cross-app-console.log) · [旧二](../../../.runtime/tests/prompt-multi-app-live-20261029/accept-cross-app-02-console.log) · [v5 指纹](../../../.runtime/tests/prompt-multi-app-live-20261029/v5-candidate.json) |

早期 R1.2 产品记录曾把异常结果后的复制算入当时行为；之后的输入候选把可复制回退收窄到可信的未派发拒绝，未知结果保持剪贴板并锁止。2026-10-28 对 Chromium AXSelectedText / AXTextOperation、Electron、CDP 与 WebKit 的研究未找到三款桌面应用已提供的外部严格追加事务。固定源码和接口分析见 Git 原件 `codex-prompt-shortcuts-codex-desktop.md` 及旧 `README.zh-CN.md` 的「已核实的替代接口与实施条件」。

## 跟随、拖动与内置菜单

| 日期与入口 | 实际结果及范围 | 证据 |
| --- | --- | --- |
| 2026-10-28 · R22/R23 双显式 scope 与原生监听，`b7280bef + dirty` | R22 中间候选仍观察过 2292 ms；最终 JS 仅离线，原生位置 API 独立验证栏保持 280 pt。R23 的 `live-01` 20 次切换首次正确可见 p95 869 ms、稳定可见 p95 992 ms；`live-02` 执行被替换，14 次稳定、3 次超时、1 次前台干扰。收口跟随专项 20/20；当时全组仍 28 项失败。 | [R22](../../../.runtime/tests/codex-prompt-shortcuts-r22/) · [R23](../../../.runtime/tests/codex-prompt-shortcuts-r23/) |
| 2026-10-28 · 闪烁 `live-02 main=114cc3a5…` 与离线收口 `e34e6a37…` | 把同窗软提示与确认失活分开。OpenCode 一次有效重聚焦的 483 个样本没有隐藏，最大间隔 57.424 ms；未成功触发提示词按钮。 | [采样及修前回归](../../../.runtime/tests/codex-prompt-shortcuts-flicker/) |
| 2026-10-29 · 相对位置 `c65848c + dirty` / `main=48b10e8e…` | 回拖、迟到通知、A→B 在途→A、读回竞态共 577 项离线通过；原生 move 当时没有来源或 mouse-up。隔离 TextEdit 只到 hidden READY，本候选拖动与重启未跑。 | [回归与指纹](../../../.runtime/tests/prompt-shortcuts-position-20261029/) |
| 2026-11-26–27 · OpenCode 2.4.2 的旧 `dist/OpenDesk.app` 2.0.1 build 1，主包内置菜单及共享 CLI | 固定同窗口、同坐标和合成库，默认菜单、显式菜单与 CLI 均保存双轴偏移，部分作了重启读回。移动、Finder 稳定隐藏及返回有证据。11 月 27 日同 PID 双窗四次均遗留上一位置，观测跨度 1160–2682 ms；缩放旧位置至少 1330 ms。此前一轮有 `STALE_TARGET`，这四次没有。2.2.7 的两个菜单入口曾拖动回跳且未落盘，CLI 当时在不同坐标；原因未定。后段有未归属回调，已从验收中排除。 | [三入口拖动](../../../.runtime/tests/configurable-tool-menu/placement-drag-paired.upznfa7d/) · [双窗与缩放](../../../.runtime/tests/configurable-tool-menu/opencode-manual.wNOtf94Q/followup-20261127.kxydaLXd/) · [2.2.7 对照](../../../docs/quality/opendesk-configurable-tool-menu.md#相对位置与拖动回归) |
| 2026-11-27 · 安装的 `OpenDesk Personal Menu.app` 2.0.1，`ada827ed + dirty`，主程序 CDHash `6e59cc7a…` | LaunchServices 启动，OpenCode 2.4.2 在前台。一条一级菜单实点、复用同一原生栏、打开管理器、退出后重开、Finder 等待及切回通过；仅中性 UI 操作，未点提示词，局部 AX 仍报权限不足。 | [进程、签名与原图](../../../.runtime/tests/configurable-tool-menu/menu-launchservices-verified.aA3wxffv/) |
| 2026-11-28 · 焦点回归，`ada827ed + dirty`，签名开发主程序/UI host，以 `-ui -script` 直接开 `hostManaged:true` 的合成 AppKit 夹具 | `live-focus.lHqSlVB0` 脚本 `a6bd7b7a7ff7…`，147 个独立 WindowServer 样本保持栏的身份、位置和层级，一次合成正文恰好追加；最大采样间隔约 27.4 ms。`live-host.7Flr1LyS` 记录离开隐藏、切回恢复与分窗截图。早期 `UqoD9Hob` 直接键入仍为 `READBACK_MISMATCH / unknown`，`d1QwgkQX` 停在光标检查。离线 657 通过、4 跳过，另有全量跨功能三项失败。真实 Claude 场景、真实缩放、ZIP 和实际旧菜单未跑。 | [单击证据](../../../.runtime/tests/prompt-shortcuts-focus/live-focus.lHqSlVB0/) · [离开与返回](../../../.runtime/tests/prompt-shortcuts-focus/live-host.7Flr1LyS/) · [早期键入失败](../../../.runtime/tests/prompt-shortcuts-focus/live-focus.UqoD9Hob/) |

### OpenCode 空稿与单次真实按钮样本

2026-11-26 的 `opencode-menu-draft.lXl4v4fo` 使用 OpenCode 2.4.2 和 `dist/OpenDesk.app` 2.0.1 本地签名内置菜单，主程序、UI host、内置脚本指纹前后核对。菜单首击只显示一条原生栏，输入框仍是 U+200B 占位。再实点「验稿」一次，记录一对鼠标事件、两组 Unicode 键事件、零 Return，独立读回 34 个 UTF-16 码元逐个相等，草稿未发送；剪贴板计数连续为 178，只能支持未观察到写入。单屏原图同时显示栏和编辑器。本试次覆盖空稿、单次 ASCII；另一次已读回正文但被临时反馈窗挡住截图。 [候选指纹](../../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/candidate-before.json) · [菜单同屏](../../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/02-after-menu.png) · [实点同屏](../../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/03-after-button.png) · [事件与判据](../../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/checks.json)

### 早期内置正式发行目标

2026-11-26 的内置菜单 M1–M6 仅找到无 Team ID 的 Local Development 2.0.1 开发包，缺匹配签名发行件、安装前版和独占离线工作区。OpenCode 2.2.7 有派发后空读回，真实接收与 AX 投影未分开；另有前台身份或遮挡守卫停在首击前。正式矩阵未运行，冷开 19/30 与切回 0/30 开发有效样本两组 p95 均未达原门槛，未开始专家评分。旧四类草稿的失焦或选区按保留旧稿、移末尾再追加的合同判断，现行 20 项基线另有自己的选区替换判据。 [冻结包与诊断](../../../.runtime/tests/configurable-tool-menu/native-goal-20261126.w1n3lPPC/) · [四类旧夹具](../../../tests/app-lifecycle/tools/configurable-tool-menu/draft-scenarios.json) · [平台菜单历史](../../../docs/quality/opendesk-configurable-tool-menu.md)

## 浏览器管理器与本地展示联调

- **2026-11-27 · browser v4 设计。** 以 `ada827ed` 的旧内置菜单出发，首发设计是 IPv4 回环同源编辑器，未来 HTTPS 编辑站另行评估。两位独立评审各需 ≥95/100 且 G1–G4 全过；v2 各 98、v3 各 99 仍各有一份 G4 未通过，v4 得 99/100 与 100/100，门槛全过。无库探针只能证明预计的服务行为。 [设计探针](../../../.runtime/tests/prompt-manager-browser-design/probe.9N0clXaR/) · [终评 Ampere](../../../.runtime/tests/prompt-manager-browser-design/review-v4-Ampere.md) · [终评 Kepler](../../../.runtime/tests/prompt-manager-browser-design/review-v4-Kepler.md)
- **2026-11-27 · 签名 v13 实施候选。** P0 要证明实际选库与禁用访问，补测的合成父子进程有已知 I/O，但 Instruments 等待 16 秒超时，独立记录未导出。候选未启动，P0 与 A–D 均 blocked，无实施终评分。补测特别区分 B2 原生首帧及按钮的正文绑定、D4 手输拒绝与重新绑定、D6 同轮双页及撤销与提交的先后、旧轮迟到回执。 [冻结证据清单](../../../.runtime/tests/prompt-manager-browser/candidate.qqQHqJkf/revision-v13.eKbrAfBl/review/v13-evidence-manifest.json) · [观察器结果](../../../.runtime/tests/prompt-manager-browser/acceptance-followup/observer.umfk5fmF/result.json)
- **2026-11-29 · 原生管理器联调记录入 Git。** HTML 摘要、受限桥接与回环展示 fixture 仍可用于维护，见[维护指南](../MAINTAINERS.zh-CN.md#管理器数据与本地预览)。独立签名 Browser host 与当前菜单 App Mode 的入口按[代码地图](../MAINTAINERS.zh-CN.md#入口与代码地图)识别。常用浏览器的实际分派、批准和撤销、独立磁盘读回与首帧需要绑定其实际加载候选单独验证。

## 外置试用与独立发行方案

- **2026-11-28 · 外置 ZIP 和主包拆分开发候选。** 基线 `ada827ed + dirty`，macOS arm64 主包 2.0.1 通过严格签名检查，staging 没有快捷栏资源、保留 Recorder，旧共享 Runtime ZIP 完整性通过。598 项 Node 通过、3 跳过；发布 staging、App Shell 和 CLI 的 Go 测试通过。未安装正式发行候选、未测三款真实按钮、未采这一候选新视觉和延迟数据。随后使用 0.1.1-dev 的手测说明与回执属管理器唤回语义，ZIP SHA-256 `bb60223a1a00efeaf102b8f685f12ac37cabcc2bceb15868bf07e7206b8ef272`，移走原 ZIP 后仍能启动，试次未断网；Finder 冷启因同标识旧进程未通过。坏包和回退手测细表见 Git 的 `MANUAL-TEST.zh-CN.md`。 [0.1.1-dev 验收](../../../.runtime/tests/link-apps/installed-delivery/ACCEPTANCE.zh-CN.md) · [平台开发架构](../../../docs/architecture/opendesk-configurable-tool-menu.md)
- **独立 Finder 发行计划（延期）。** 计划的交付是独立身份及随包固定 Runtime/UI host 的签名、公证 DMG，与主 OpenDesk 配对冻结；启动管理器后才按需授权，数据迁移以锁及格式兼容性为前提，未知输入安全日志跨重启、更新和换库。保留 U01–U09 的原始门槛：主包洁净、安装授权、退出和重开、升级及恢复、三款目标端逐字及零发送、失焦和锁止、实窗键盘/VoiceOver、跟随性能、签名及离线准入。冷开和切回至少各 30 个原始样本，p95 ≤2 秒和 ≤500 ms；正式门槛全部通过后两位独立评审各 ≥96/100、每维 ≥18/20。2026-11-28 Gauss 和 Lorentz 的 97 分是设计评审，U01–U09 均未运行；本地 Finder 开发包只验签名和载荷，未作实际加载。历史六条评审补充覆盖整包替换、权限恢复仍暂停、按住 Return 时换真实编辑器、恢复确认后异常重启、清槽后重复请求和 VoiceOver 听读未知锁止。详细探针预校准、故障注入、不同 UID 回退和冷准入条件可从 Git 的 `opendesk-prompt-shortcuts-external-{ui-acceptance,runbook,release}.md` 恢复。 [执行模板及夹具目录](../../../tests/prompt-shortcuts-release/) · [Finder 开发验包报告](../../../.runtime/tests/prompt-shortcuts-release/20261128-dev-candidate/development-result.md)
- **2026-11-29–30 · 0.1.8-dev 菜单安装及安装载荷直启。** 已有隔离菜单升级、原生悬停和 OpenCode 单击；直启加载同版本安装副本，另有 OpenCode 同窗三连击、中间光标与选区的五次实际点击，逐击核对 AX、SQLite、剪贴板恢复及零 Return。其后管理器预检附近出现未经探针派发的额外回调，未执行管理器动作；来源未知。当前候选按[发布验收](continuous-write-release.zh-CN.md)另验。 [候选与详细矩阵](../../../.omx/plans/prompt-shortcuts-desktop-ui-acceptance-20261129.md#018-dev-接续验收矩阵) · [原始试次](../../../.runtime/tests/prompt-shortcuts-desktop/resume-0.1.8.BQghZq0Q/)
- **2026-11-30 · 0.1.11-dev。** 候选、实际加载与复算按[版本记录](../VERSIONS.zh-CN.md)定位。

## 连续写入基线沿革

- **2026-11-30 · R1／R1.1。** R1 固定 5 组 20 个验收编号，R1.1 按历史回调时间、绑定 profile、PID 和原生窗口 ID 更正归因。前两次回调在 OpenCode，唯一未发送草稿等于两次正文拼接。第三次已在 Codex，键入记录后读回未确认；同一 Execution 后续有五次 `INPUT_BLOCKED`。第三次回调的目标接收、独立中间草稿、回切后的结果和 OpenCode 同窗第三击都没有足够证据。预检与复核中的 18 项包比较和离线回归归属 `0.1.11-dev` 及当时固定提交。 [预检](../../../.runtime/tests/prompt-shortcuts-desktop/continuous-write-20261130.Y54Ebyxk/RESULTS.zh-CN.md) · [归因复核](../../../.runtime/tests/prompt-shortcuts-desktop/continuous-write-r1-20261130.ll6OoWdK/RESULTS.zh-CN.md)
- **2026-12-01 · 文档基线。** 明确 macOS 和 Windows，按 `0.2.8-dev` 起的复制语义更新判据。拆分后的 20 个历史用例 ID 保留，需求编号与新增用例独立统计。 [当前矩阵](continuous-write-tests.zh-CN.md)
- **2026-12-01 · 本机只读快照。** 首次核对时，工作树清单为 `0.2.11-dev`，本机正在运行的菜单 helper 指向登记的 `0.2.8-dev` 安装副本。复查时工作树已变为 `0.2.12-dev`，菜单 helper 仍指向 `0.2.8-dev`。两版入口与输入模块相同，清单、设置、管理器、主工具及管理器资源这五项载荷不同。本机 12 个同名 `0.2.11-dev` ZIP 有 5 种 SHA-256。其中下方这一份的 19 个成员与当时的 `0.2.11-dev` 工作树逐一匹配。既有 `0.2.8-dev` 日志记录一次键入派发、`READBACK_MISMATCH / unknown` 和同一 Execution 后续四次 `INPUT_BLOCKED`。该日志可定位锁止点。目标接收、原样草稿和零发送缺独立观察。`0.2.11-dev` 和 `0.2.12-dev` 均无本轮实际加载、功能和视觉结果。Windows 当前候选启动受阻，真实桌面未运行。 [匹配工作树的 ZIP](../../../.runtime/packages/prompt-shortcuts-macos.JvbZ2V7Q/OpenDesk-Prompt-Shortcuts-0.2.11-dev.zip) · [只读指纹与日志行号](../../../.runtime/tests/prompt-shortcuts-desktop/docs-review.mHh3satA/installed-observation.json) · [Windows 技术缺口](continuous-write-design.zh-CN.md#平台实现及缺口)
