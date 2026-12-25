# macOS 提示词快捷栏菜单栏唤回：2026-12-17 验收记录

当前状态：**交付验收完成。Bohr 独立产品实测评分 96/100，本轮受控范围内核心 UI 硬门槛全部 PASS；最终清理与桌面恢复 PASS**。最终结论见 [独立评分回执](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-final-96-independent-score.json)。方案评审 97/100、C3 历史暂定产品分 70/100 分别保留；普通应用补测前的 C4 [95/100 原回执](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-final-independent-score.json) 未改写。

原生 Goal：交付并真机验收 OpenDesk macOS 提示词快捷栏菜单栏唤回，核心 UI 用例全部通过、独立专家产品实测评分大于 95/100。

## 当前候选与证据归属

源码根 `/Users/shopme/Documents/workspace/opendesk`，基线 HEAD `48045545455c94f2569a13e5d60e6cd543368965`。保留共享脏树及其他并行改动；未提交、未生产安装、未发布，未覆盖 `dist/development`。本轮使用隔离 HOME、合成词库、可丢弃普通编辑器及隔离数据的真实 OpenCode；不改个人词库、TCC、日常应用、浏览器或 watcher。最终 [c4-cleanup-final.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-cleanup-final.json) 记录原有五个受保护日常进程身份未变、本轮 owned 可执行进程全部退出、测试租约已释放；此前 [protected-processes-late.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/protected-processes-late.json) 保留为过程记录。该核对不代表其他未观察资源已全面审计。

下文证据文件均相对 `.runtime/tests/prompt-shortcuts-menubar/20261217/`。当前权威身份是 **[candidate4-identity.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/candidate4-identity.json) 与 [final-loaded-identity.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/final-loaded-identity.json)**：

- 开发签名 arm64 Runtime **2.23.0**；快捷栏包 **1.2.0-menubar.1**，minVersion **2.23.0**，公开 Manifest tray 合同不变。
- C4 ZIP SHA-256：`47406f9eaf3c073ea6c95f9856f1c1f2aa0c7235794174bf6fc48c3e8edb2835`。
- 外层产品、嵌套 helper/UI host 严格签名验证成功，三个二进制摘要匹配；构建时 1504 项源码输入前后未变。
- 经真实 OpenDesk 安装入口替换，20 项安装载荷与 ZIP 摘要核对；初轮验收 Execution 为 `app-20261217-024718-383000`，后续重开身份分别记录于下表；容量冷启动 Execution 为 `app-20261217-030659-519000`，提示词链路最后验收 Execution 为 **`app-20261217-034030-332000`**（其 helper/host 此后已正常退出，见清理账本）。安装 key 为 `SSZN3RO76LYFGD5NRMDMBNZLIX`。替换未改变合成词库。

候选路径：Runtime 为 `/Users/shopme/Documents/workspace/opendesk/.runtime/build/prompt-shortcuts-menubar-2.23.0-candidate4/OpenDesk.app`；ZIP 为 [OpenDesk-Prompt-Shortcuts-1.2.0-menubar.1.zip](/Users/shopme/Documents/workspace/opendesk/.runtime/packages/prompt-shortcuts-macos.p093OUr1/OpenDesk-Prompt-Shortcuts-1.2.0-menubar.1.zip)。[c4-final-freeze-verification.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-final-freeze-verification.json) 核对冻结的 **18 项生产文件摘要全部一致**，HEAD 未变，未为后续 harness 竞态试验更改 C4 生产源码。

原 C3 的 `final-*` 记录归档于 **`candidate3-final-prefix/`**；其他 C3 及失败诊断文件继续保留。不得把当前 [final-loaded-identity.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/final-loaded-identity.json) 当作 C3 身份，也不得将旧候选结果直接升级为 C4 通过。

## 实现触及路径与所有权边界

以下按本轮已审实现归组，不把基线 HEAD 之后的整个共享 git diff 归为本任务。生产文件由实现人持有，本测试分工只新增定向测试、RUN harness 与本记录；18 项冻结清单见 [heis-workarea-debug-freeze.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/heis-workarea-debug-freeze.json)，最终摘要一致性见上面的 C4 freeze 回执。版本与文档是相关交付项，未冒称均属于这 18 项生产清单。

- **原生宿主与 ready guard**：`pkg/appshell/native.go`、`native_darwin.{go,h,m}`、`shell.go` 及 `automation/app_shell.go`，在同一 regular AppKit delegate/世代/事件循环保留 Dock、添加模板状态项和三个菜单动作；宿主与 JS 准备完成才开放，状态项创建失败保留 Dock。
- **串行手动/自动与退出**：`apps/codex-prompt-shortcuts/{app-mode.js,tool.js}` 对 Show/Dock、auto、pending 输入结算、退出审阅与 checkpoint 使用既有串行状态；`cmd/opendesk/app_link_apps.go` 关联受管入口。旧冷/热入口和普通小应用合同按原约定保留，不重放 unknown 输入。
- **内部显示撤销与工作区**：`automation/{custom_ui.go,custom_ui_trusted.go}`、`pkg/customui/{session.go,process_driver.go,protocol.go,model.go}` 及 `machost/{native_darwin.h,native_darwin.m,show_intent_darwin.go}`，以内部 revocableShow scope/generation 撤销未提交的管理器显示；floatingToolbarView 状态提供 optional workArea，位置不适用时走既有 placement 恢复。内部协议未变成公开 Manifest 能力。
- **版本、类型与文档**：Runtime 2.23.0、包 `opendesk.app.json` 的 1.2.0-menubar.1/minVersion 2.23.0；`docs/api/ui.md` 声明 optional workArea，`docs/architecture/app-shell-tray-menu.md` 说明内部撤销协议，安装/版本说明写明先升级后导入。未修改生产输入 primitive，未归入其他并行微信、构建签名等改动。

## C4 已取证结果

| 用例 | 结果与证据 |
| --- | --- |
| 实际最小化、系统菜单 Show | **通过**。实际 CmdM 后 AI 仍最小化；聚焦普通编辑器，物理点击状态项与「显示快捷栏」，同一独立浮栏出现，管理器不显示。编辑器前台、key window、非空选区及草稿保持。[q4-ab-core-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-ab-core-result.json)，原始动作见 `q4v2-a01`–`q4v2-a11`。 |
| 精确复制、一次显式粘贴 | **通过**。唤回不改剪贴板；点击后中文、emoji、空行及末尾换行逐字相同，目标草稿不变；随后通过**全局 HID CmdV**明确粘贴一次，普通编辑器 `pasteCount` 从 0 到 1，替换选区后的全文与预期一致。[q4-ab-core-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-ab-core-result.json)。普通编辑器本身无发送能力；本项不是 OpenCode 服务零发送的替代证明。 |
| 恢复自动跟随与实际填写 | **通过**。普通软件中收栏，回 AI 后重新附着；一次词条输入使实际草稿精确追加一次，Runtime 返回 `VERIFIED_TEXT`。[q4-auto-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-auto-result.json)、[q4-auto-runtime.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-auto-runtime.log)、[q4-auto-verified-target.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-auto-verified-target.json)。初始 harness 标签在动作前未命中；其后只修正断言的 `input-type-dispatched` 阶段名并只读核对，真实输入点击仅一次，未重放。未执行发送手势。 |
| P1：Show IPC 已派发、原生尚未提交 | **通过本次受控竞态**。[p1q4r3-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/p1q4r3-result.json) 记录原生 gate 已进入，菜单 Show 的撤销回执及对应新 action 在释放 gate 前确认；188 个样本中前台不变、无管理器可见，编辑器选区/正文及管理器未保存草稿保留。关联证据为 [p1q4r3-barrier-baseline.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/p1q4r3-barrier-baseline.json)、[p1q4r3-release-evidence.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/p1q4r3-release-evidence.json)、[p1q4r3-front-watch.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/p1q4r3-front-watch.json)、[p1q4r3-runtime.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/p1q4r3-runtime.log)。r3 修正 r2 barrier 误匹配较早准备动作的问题；r2 闪现记录保留，不把其诊断误判当作 C4 已确认生产缺陷。采样证明不扩展为任意时刻的连续观测。 |
| 缩屏可用工作区恢复 | **通过**。[q4-workarea-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-workarea-result.json)：1280×800 下实际 workArea 为 `(0,30,1280,700)`，恢复栏 bounds 为 `(1196,264,60,232)`，完全位于 workArea 内。不是仅以物理显示器矩形判定。 |
| checkpoint 失败、退出守卫与取消 | **通过已执行链路**。空目录故障触发 checkpoint 失败；守卫期间菜单 Show 未消除失败审阅；恢复原数据后取消退出，helper/管理器保留，实际 AX 正文逐字一致、仍有未保存标记，正式词库不变。[q4-cancel2-reconciled.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-cancel2-reconciled.json)、[q4-cancel2-actual-dirty.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-cancel2-actual-dirty.json)。首次 harness 因 Runtime 日志后缀解析失败，finally 已恢复故障路径；续接仅完成剩余守卫/取消动作各一次，未重放输入或故障退出。 |
| 已派发输入期间菜单 Quit | **通过**。[final-native-q4-race.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/final-native-q4-race.json)：仅一次 input-start，观察 type-dispatched 后真实点击菜单 Quit，等待 input-settled 才进入 quit-input-settled 与 checkpoint-complete；实际目标全文与 oracle 一致，剪贴板和词库保持，cleanupErrors 为空。leader 随后核对 helper/UI host 均已退出。该回执不单独证明重开恢复或服务端零发送。 |
| 退出后原草稿重开恢复 | **通过**。[q4-reopen-after-race-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-reopen-after-race-result.json)：新 Execution `app-20261217-030534-636000`，原未保存草稿正文精确恢复且仍为 dirty，词库摘要保持；20 项安装载荷再次核对。 |
| checkpoint 修复后明确重试退出 | **通过**。[final-native-q4-retry.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/final-native-q4-retry.json)：故障期间 Show 不解除退出守卫，恢复原 checkpoint 后明确点击「重试保存」，checkpoint 完成，helper/UI host 退出；原草稿保留，剪贴板保持，cleanupErrors 为空，未自动重放。 |
| 32 条容量、第二页位置与隐藏后点穿 | **已取证通过**。[bohr-c4-capacity-reconciled.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-capacity-reconciled.json) 确认第二页恢复及原位置 `(522,320,60,904)`，隐藏后下方安全控件计数增加 1。[bohr-c4-capacity-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-capacity-result.json) 的即时读取曾为无窗口/page2=false，原始失败保留；后续稳定读回不是第二次输入。[q4-capacity-restored.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-capacity-restored.json) 确认容量 helper/host 退出后恢复原两条合成词库，摘要 `ffdac0b083d6721df3f70f1a76d0b63d8557f9fd840ec7c39d98825eb90aac2b`；容量后数据保留为 [q4-library-after-capacity.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-library-after-capacity.json)。 |
| 菜单/Dock 交替与单实例 | **已取证通过，保留 Dock 焦点边界**。[bohr-c4-alternation-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-alternation-result.json)：3 轮、6 次交替始终同一浮栏 window 14158、同一 Execution；状态项 1、helper 1。两个同二进制 UI host 计数包含管理器，不能写成两个浮栏。Dock 路由前台变为 helper，菜单路由为普通编辑器，不把两种路由均写为保焦点。 |
| 20 次稳定桌面热唤回 | **达到测量目标**。[bohr-c4-perf.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-perf.json)：20 次，p95 **423.023458ms**，max 427.672208ms。计时从原生菜单 AXPress 提交到独立 WindowServer 首次观测浮栏 onScreen 且 alpha>0；不含先前打开菜单的时间，也不是用户端到端点击耗时。 |
| 菜单 AX、键盘与深浅色 | [bohr-c4-keyboard-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-keyboard-result.json) 确认下方向键+Enter 唤回；Escape 的派发及实际菜单关闭分别见 [bohr-c4-esc-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-esc-result.json)、[bohr-c4-esc-proof.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-esc-proof.json)、[bohr-c4-esc-closed.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-esc-closed.json)。AX 菜单可读不等同于完整 VoiceOver 实测。[bohr-c4-theme-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-theme-result.json)、[bohr-c4-theme-True.png](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-theme-True.png)、[bohr-c4-light-stable.png](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-light-stable.png) 保留深浅色稳定图；即时浅色空帧 [bohr-c4-theme-False.png](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-theme-False.png) 不删除。 |
| 全屏、Spaces 与 Dock 回退边界 | [bohr-c4-fullscreen-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-fullscreen-result.json) 保留未 hover 时状态项/Dock 无法命中的原始记录，未绕过命中保护。后续真实 hover 显示 Dock，再点击精确 helper，可切回桌面/Space 并显示一个浮栏，见 [bohr-c4-fallback-hover.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-fallback-hover.json)、[bohr-c4-fallback-click.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-fallback-click.json)、[bohr-c4-fallback-visible.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-fallback-visible.json)、[bohr-c4-space-return-fullscreen-off.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-space-return-fullscreen-off.json)。**未证明浮栏能附着在原全屏 Space 内**。原分辨率状态项被遮挡/无法物理命中见 [bohr-c4-final-shrink-menu.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-final-shrink-menu.json)，不是状态项创建失败注入测试。 |
| 原版 2.22 拒装 C4、旧注册保持 | **通过**。[legacy222c-real-installed-reconciled.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/legacy222c-real-installed-reconciled.json) 证明真实安装 dock.4、entry 版本 `1.1.0-dock.4` 及 20 项载荷；[c4-original-222-rejection.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-original-222-rejection.json) 使用最终 C4 ZIP，原注册/载荷摘要保持，原版显示通用错误「无法读取这个 ZIP。请核对来源或换一个安装包。」先升级 Runtime 再导入。实际 HOME 为 `/tmp/odpm.2160844t/m`（canonical `/private/tmp/.../m`）；早期较长/canonical HOME 因旧 Unix socket 路径限制在安装手势前失败并关闭。安装菜单 AXPress unknown 后仅从已观察子菜单继续物理点击，没有重放首次动作或伪造注册。 |
| C4 Runtime 对旧 dock.4 | **通过已执行兼容路径**。[c4-dock4-compatibility.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-dock4-compatibility.json)：regular AppKit/Dock 保留，statusExtras=0，载荷 20 项匹配，词库和旧注册保持。[c4-dock4-owned-closed.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-dock4-owned-closed.json)：首次 Quit 早于 WK AX 就绪，管理器保留；显式激活 own manager 并精确读回正文后，第二次正常 OS Quit 全部退出，无 SIGTERM/强杀。此兼容测试的两次 Quit 不与单次输入竞态混为一例。 |
| 同一次 Quit：输入→checkpoint 故障→Show→Cancel | **Bohr 已裁定同次 UI 组合 PASS**。[combined-fast-v4-q4-combined-fast-v4.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/combined-fast-v4-q4-combined-fast-v4.json) 记录目标持有期间单次原生 Quit AXPress success=0，52.800ms 返回；resume 后 input-settled→quit-input-settled→checkpoint-failed，实际失败对话框出现。原脚本关于 JS ACTION 先于 input-settled 的断言仍为 failed-or-unknown，未改写。[q4-v4-continuation-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/q4-v4-continuation-result.json) 仅续接同一现有对话框：实际目标全文精确、Show 不解除守卫、Cancel 后实际 AX dirty 正文精确、词库/剪贴板保持；**没有新输入或新 Quit**。[bohr-c4-final-independent-score.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-final-independent-score.json) 接受原生 Quit 在输入 pending 时成功、随后同一 Execution 单次退出/故障/取消链路成立，无需 v5。JS ACTION 是下游记录时间，不是 native selection/callback 时间；不声称已证明 JS handler 在结算前等待。 |

### 焦点与同次退出时序的保留证据

[bohr-c4-core-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-core-result.json) 的原始 `recallPreserved:false`（即时 keyWindow=false）保留；点击词条后复制保持，随后全局 HID 粘贴精确且仅一次。更早的未确认浮栏可见即发键路线 [bohr-c4-direct-route-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-direct-route-result.json) 为 **pasteCountDelta=0、exact=false**；按键工具返回约在菜单返回后 136.938ms。它只记录该事件序列失败，未独立发送完整 modifier flagsChanged，不能据此断言真实键盘丢键或锁定生产根因。

独立新意图 [bohr-c4-visible-route-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/bohr-c4-visible-route-result.json) 在实际浮栏可见后、不额外 refocus/点击编辑器、不添加任意稳定等待，执行全局 HID CmdV，正文精确且 pasteCountDelta=1；这是新显式粘贴意图，不是失败动作重放。可见路线通过不能删除早期路线失败；Bohr 已接受核心用例通过，未将此前不完整 modifier 序列另扣焦点分；事件序列失败及未证明真实硬件丢键的边界继续保留。

v4 原生 uptime 与 runner monotonic 对照：Quit AXPress 返回 `112036.651802`，resume 完成后的 runner 事件 `112036.660790`，前者早约 8.99ms。runner 成对 wall/monotonic 样本推算原生返回 wallMs 约 `1797450088882.947–1797450088883.117`（样本偏移离散约 0.17ms，非原生 callback 时间戳）；Runtime input-settled=`1797450088962`，JS app.quit-requested=`1797450089226`，quit-input-settled=`1797450089227`，checkpoint-failed=`1797450092642`。因此支持**原生手势返回早于输入结算**，不支持 **JS ACTION 日志早于输入结算**；RequestUserQuit 没有 ObservedAtMS，不补造时间戳。原回执、失败断言及续接各保留，不能合并重写成脚本全绿。

## 普通小应用最终 C4 原生兼容补测

真实安装使用隔离 HOME `/tmp/odpm.2160844t/n`、TMP `/tmp/odpm.2160844t/ordinary/tmp`，C4 产品 PID 91044 的已核对签名二进制；未改主提示词注册。OFF 的 ID 为 `com.opendesk.acceptance.ordinary.off`、名称 OrdOff、版本 **1.0.1**，真实安装及载荷核对见 [ordinary-c4-off-install-v5.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-off-install-v5.json)；ON 的 ID 为 `com.opendesk.acceptance.ordinary.on`、名称 OrdOn、版本 **1.0.2**，见 [ordinary-c4-on-install-v6.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-on-install-v6.json)。

| 配置 | 首开与正常退出后重开 | 原生行为及读回 |
| --- | --- | --- |
| OFF：tray.enabled=false | [ordinary-c4-off-open-v3-exercise-v5.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-off-open-v3-exercise-v5.json)；[ordinary-c4-off-reopen-v2-exercise-v5.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-off-reopen-v2-exercise-v5.json)，均 PASS | helper/host 状态项计数为 0，计数初值 0；**原生 AXPress UI 按钮**一次后 count=1。helper 是 console 进程、无 NSRunningApplication，保留 AX -25204 等错误及无注册/窗口观察，不写成成功取得空 AX 树。 |
| ON：tray.enabled=true | [ordinary-c4-on-open-v4-exercise-v5.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-on-open-v4-exercise-v5.json)；[ordinary-c4-on-reopen-exercise-v5.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-on-reopen-exercise-v5.json)，均 PASS | 自有状态项 1、host 状态项 0、无提示词专属菜单。**物理点击状态项及安全菜单动作**后 count=1，再**原生 AXPress UI 按钮**后 count=2；同次计数均来自同一 Execution。 |

四次均核对 Runtime counter 日志、实际窗口 PNG 与 OCR 渲染读回、剪贴板不变；正常公开 Quit 后 helper/host 退出、owned windows 消失，无强杀，重开为新 Execution/计数重新从 0 开始。例证 [ordinary-c4-off-open-v3-counter-1.png](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-off-open-v3-counter-1.png)、[ordinary-c4-off-open-v3-counter-1-ocr.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-off-open-v3-counter-1-ocr.json)、[ordinary-c4-on-open-v4-counter-2.png](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-on-open-v4-counter-2.png)、[ordinary-c4-on-open-v4-counter-2-ocr.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/ordinary-c4-on-open-v4-counter-2-ocr.json)。不把 AXPress UI 按钮写成物理点击，也不把 Runtime 日志单独当作屏幕渲染证明。

测试夹具与探针失败原件保留：1.0.0 使用 Custom UI v1 不支持的 `<h1>`，在 UI 前 INVALID_SPEC；ON 1.0.1 缺少要求的 Windows ico，安装校验拒绝。后续只修 RUN 夹具，未改 C4 生产源码。原生代理 AX 标签与 WK 物理命中身份不同解释了探针命中保护失败，不能断言为 WebKit AX 尚未 ready。原测试 guard false 与夹具解析/资源错误不计为产品缺陷。最初准备的旧 ZIP 均不替代实际安装的上述版本。

## 退出与清理账本

- [c4-hot-entry-result.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-hot-entry-result.json)：真实 OpenDesk 热入口恢复 auto，保持同一 Execution，普通软件收栏/回 AI 重附着，未派发输入，词库与剪贴板不变，PASS。
- [c4-final-owned-helper-exit.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-final-owned-helper-exit.json)：提示词 helper/host 经正常菜单 Quit 退出，checkpoint 完成，无 owned windows，词库保持。此清理 Quit 是续接取消之后的独立意图，不计入同次组合的“一次 Quit”。
- [c4-failed-legacy-fixtures-closed.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-failed-legacy-fixtures-closed.json)：失败准备的 legacy PID 58523/59302 先前正常 Quit 未退出，随后仅对精确 owned 实例发送 graceful SIGTERM，均消失；不写成正常菜单退出。
- [c4-opencode-owned-closed.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-opencode-owned-closed.json)：隔离 OpenCode PID 35951/36046 的 native Quit 未退出，随后仅对 owned 实例 graceful SIGTERM；无 SIGKILL，不涉及个人服务。

**最终统一清理与交还 PASS**，见 [c4-cleanup-final.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-cleanup-final.json)：本轮 owned Runtime/fixture 可执行进程全部退出，fault/stop guards 全部 disarm，原两条合成词库与精确 dirty 草稿保留，五个受保护进程身份未变，桌面租约已释放，冻结 18 项生产文件摘要仍一致。局部正常退出与明确记录的 owned graceful TERM 保留各自原因，未混写为全部原生 Quit。

[c4-desktop-final-restored.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-desktop-final-restored.json) 确认初始显示模式 **54 / 1728×1117**（像素 3456×2234）、darkMode=false（浅色）及**全部原始剪贴板类型和字节完全一致**，未输出剪贴板内容。Runtime Execution 日志已按 [c4-runtime-log-archive-index.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/c4-runtime-log-archive-index.json) 归档 **22 个文件**至 RUN 的 `c4-runtime-log-archive/`，逐项大小与 SHA-256 已复核，不依赖临时 HOME 日志继续存在。无生产安装或发布。

## 零发送业务证据与限制

最新 [owned-opencode-c4-final-after-combined.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/owned-opencode-c4-final-after-combined.json)（历史对照 [owned-opencode-q4-after-input-exit.json](../../.runtime/tests/prompt-shortcuts-menubar/20261217/owned-opencode-q4-after-input-exit.json)）通过本轮归属核验的 OpenCode 服务读取已有数据：目标 PID 35951、CLI PID 36046、端口 57219。GET 查询返回 **0 session、0 message、0 user message**；相对先前基线无新增记录，保留日志中 POST response 为 0、增量为 0。

该回执明确为 **`zeroSendsProven: false`**，已作为 Bohr 最终 96 分评分中的 1 分证据范围扣分/限制，未观察到发送故障：只能证明查询时点、查询范围及已记录的完成响应，不能排除已删除会话、未持久化或未完成请求、日志遗漏，HTTP 日志完整覆盖仍未证明（httpLogCoverage 为 recorded completed responses only）。loopback/sandbox 是隔离证据，不是零发送业务证明。未查询个人 OpenCode 服务或用户数据路径。

## 最终独立评分与验收边界

C3 的自动输入失败、缩屏越过工作区及独立评分原记录保留。C3 焦点诊断中，probe 的 AXRaise 抢走 key window，不能把其干扰归因于产品输入原语；**本轮未修改生产输入 primitive**。C4 已用全局 HID 粘贴及真实产品单次输入重新取证，未用 probe 直接写入代替产品填写。

Bohr 复核四次普通小应用原生兼容补测后，仅补足此前缺失的 1 分，其余扣分不变。最终评分为 **30 + 24 + 20 + 14 + 8 = 96/100**。独立专家实际操作过 C4 核心原生 UI，并只读核对后续兼容、运行身份和清理证据；没有把方案分作为产品分。

| 维度 | 得分 |
| --- | ---: |
| 最小化与普通软件可用 | 30/30 |
| 焦点、选区与业务副作用 | 24/25 |
| 单实例、隐藏、草稿与退出 | 20/20 |
| 原生体验、工作区与响应 | 14/15 |
| 安装、兼容与证据 | 8/10 |

其余 4 分扣分为：发送业务观测覆盖 1 分，拥挤菜单／全屏可达性 1 分，无隔离 TCC 实测 2 分。最终回执保留原始失败断言、早发合成键事件及其解释，不宣称任意环境或完整网络事件覆盖均已证明。

零发送覆盖、多屏、独立无 AX/TCC 等未覆盖范围按评分扣分与产品边界如实保留，不自动扩展为强制追加桌面测试。

当前仅一块物理屏幕，**多屏未实测**。无独立 TCC 会话，**未验证无 AX 许可路径**，未重置共享许可。完整 VoiceOver、任意 Spaces 和拥挤菜单全覆盖仍未取证；现有全屏及 Dock 回退仅按上表边界成立。上述限制进入独立评分，不使用 C3 结果补作 C4 通过。

## 定向自动化验证

最后一次 C4 源码冻结后，四个指定 suite（menu、show-code、workarea、package）的新鲜定向 JS 运行 **34/34 通过，0 失败、0 跳过**，见 [final-targeted-js.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/final-targeted-js.log)；以此精确数量替代先前 36 项汇总。C4 定向 Go 验证通过，相关原生 workArea/所有权记录见 [heis-workarea-go.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/heis-workarea-go.log)、[heis-workarea-ownership-final.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/heis-workarea-ownership-final.log)，其他定向 Go 日志保留在 `.runtime/tests/prompt-shortcuts-menubar-executor/`。这不代表整个仓库全绿，较早 27/30 项日志也不替代最新汇总。

C4 API 合同与文档最终检查见 [api-contract-c4-final.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/api-contract-c4-final.log)（`API_DOC_CONTRACT_OK`）及 [api-docs-c4-final.log](../../.runtime/tests/prompt-shortcuts-menubar/20261217/api-docs-c4-final.log)（无 sourceContractGaps/errors，未执行桌面）。公开 workArea 声明与内部可撤销显示协议文档已同步。广泛 automation/vet 的原有问题不计为已修复。

核心 UI 硬门槛已通过，独立产品实测 **96/100 > 95/100**，资源交还已有最终回执，Goal 完成条件全部满足。本轮未生产安装、未发布。
