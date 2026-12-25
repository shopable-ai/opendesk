# 提示词快捷栏：小应用 ZIP、受管 Dock 与原生 UI 验收

日期：2026-12-16。源码仓库 `/Users/shopme/Documents/workspace/opendesk`，基线 HEAD `48045545455c94f2569a13e5d60e6cd543368965`。在原有脏工作区继续；未创建分支、worktree 或提交。本文取代将独立 Finder 应用作为交付物的旧结论。

交付实现和最终 ZIP 已完成，A–F、I 已通过下述原生场景；G、H 为部分通过，**不能宣称 A–I 全部通过**。Goal 已标为 blocked；目标尚未完成。G 已补测原生打开过渡期 Dock、type 派发后未知结果与退出 checkpoint 故障；完整 G 仍保留派发方式和临界点观测范围的限制。H 的权限撤销/恢复及 Browser 实际管理器仍未通过。

## 交付物与 Runtime

- 小应用：`com.opendesk.prompt-shortcuts.dev`，版本 `1.1.0-dock.4`，`singleInstance: true`，最低 Runtime `2.22.0`。
- ZIP：[OpenDesk-Prompt-Shortcuts-1.1.0-dock.4.zip](/Users/shopme/Documents/workspace/opendesk/.runtime/packages/prompt-shortcuts-macos.tBky1DUq/OpenDesk-Prompt-Shortcuts-1.1.0-dock.4.zip)。由 `scripts/package_prompt_shortcuts_macos.sh --linked-app` 生成。
- SHA-256：`211b61ab377ae52886ebbe8af2697277b98d2696aa124c6eb200fcbafdaf5a06`。
- 兼容 Runtime 候选：[OpenDesk.app](/Users/shopme/Documents/workspace/opendesk/.runtime/build/prompt-shortcuts-linked-runtime/OpenDesk.app)，版本 `2.22.0`。使用既有稳定开发签名；外层、受管提示词 helper 和 UI host 严格验签通过。它是本地候选，未作发布公证，也未替换日常 `/Applications/OpenDesk.app`。
- 用户入口为 OpenDesk 菜单「小应用 → 安装小应用」，核对 ZIP 预览后安装或替换。用户无需另装提示词快捷栏 Finder `.app`。Runtime 内部的 helper 容器由 OpenDesk 构建和运行链路管理。

## 源码结果

`cmd/opendesk/app_link_apps.go` 只为受核对的提示词小应用选择专用受管 helper，沿用受管租约和单实例转发；其他小应用仍用通用 helper。`app_mode.go`、`main.go`、`internal/macosbundle/linked_app.go` 验证受管启动身份。没有伪造 Finder 桥接，也未关闭签名检查。

`pkg/appshell` 注册专用 helper 的 Dock reopen；`shell.go` 同时接收 `dock-reopen` 和原有 `finder-reopen`，保留 ready 前后路由。冷菜单启动和菜单再次唤回保持自动模式；实际 Dock reopen 进入手动复制。`automation/app_shell.go` 暴露实际 `dockReopen` 能力并抑制错误主窗显示，`pkg/customui/process_driver.go` 将嵌套 helper 的 UI 路由到外层 UI host。

`app-mode.js` 使用实际能力启用小应用 Dock 模式。`tool.js` 保留 auto/manual/hidden、独立手动位置、整栏隐藏、重新核对前台后恢复自动、完整正文复制，以及管理器草稿和输入结算保护。`app-settings.js`、`manager-window.js`、`assets/manager.html` 提供恢复自动入口；权限轮询不会把手动模式改回自动。

原生容量测试发现 dock.2 会把 80 个手动按钮放入约 4000pt 高的窗口，导致 `INVALID_SPEC` 和实例终止。最终 dock.4 将手动模式按显示器可用高度分页，词库仍保存最多 80 条；自动模式保留 80 词条及既有原生按钮容量合同，无法容纳时撤栏。再次点 Dock 会重新核对容量，修复缩屏后同模式重显问题。此问题已修复并从最终 ZIP 安装副本重测；dock.2 的失败材料仍保留。

构建冻结记录核对了 1,407 项 Go/Objective-C/头文件、构建脚本及版本输入，结束时均未变化。最终 ZIP 的 20 个运行载荷与当前快捷栏源码逐项相同。JS 通过 ZIP 加载，未依赖 Runtime 内另藏的工作区脚本。

## 隔离与加载身份

证据目录：[linked-live-lljw95fk](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk)，下文证据名均相对此目录。可直接查看[最终安装预览](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk/a4-final-preview.png)、[Dock 手动栏](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk/c4-final-manual.png)、[80 条末页](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk/h4-80-last-native.png)、[窄窗管理器](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk/h4-layout-narrow.png)及[替换后恢复草稿](/Users/shopme/Documents/workspace/opendesk/.runtime/tests/prompt-shortcuts-dock/linked-live-lljw95fk/i4-after-update-draft-native.png)。

测试候选产品 PID `1989`，产品 UI host `2020`；隔离 HOME 为 `/tmp/odps.lljw95fk/h`。个人词库、日常 OpenDesk 和其他任务的浏览器、watcher、扩展身份均未替换。真实 OpenCode 2.5.1 的 PID 为 `40224`，以隔离用户数据、内存服务数据和 loopback 网络运行；普通编辑器及安全控件均为本轮原生合成应用。

最终 ZIP 第一轮安装根目录为：

```
/tmp/odps.lljw95fk/h/.opendesk/apps/com.opendesk.desktop/linked-apps/app-3GGLSDPXB3Z7SZQZHW4QJ7TW7Y
```

80 条容量阶段 helper/UI host 为 `93383/93410`，Execution `app-20261216-022814-620000`；正常重开为 `98500/98562`。A–G 单词条合成场景为 `1066/1132`，Execution `app-20261216-023208-530000`，原生快捷栏窗口始终为 `3882`，管理器为 `3883`。两阶段之间在正常退出后归档了隔离测试词库并换入单条合成数据；安装载荷没有改动。

I 项最后一次正常替换后，加载根目录为：

```
/tmp/odps.lljw95fk/h/.opendesk/apps/com.opendesk.desktop/linked-apps/app-WXJGYLDNAZNP7Z36WLLB46DMHW
```

helper/UI host 为 `44491/44524`，Execution `app-20261216-025459-441000`，仍加载同一最终 ZIP 的全部 20 个文件。`i4-final-update-business-result.json` 记录每个载荷摘要、最终加载身份、保存词库和恢复草稿；`delivery-identity.json` 另记录 Runtime、helper、UI host 二进制摘要。

第二轮补测继续使用同一最终 ZIP 的替换安装副本 `app-WXJGYLDNAZNP7Z36WLLB46DMHW`，未改安装载荷。产品/UI host 为 `63327/63338`；退出故障测试初始 helper/UI host 为 `64664/64686`，重试退出后重开为 `821/863`；管理器打开和未知输入竞态最终为 `4225/4264`，Execution `app-20261216-032421-360000`，原生栏/管理器为 `6430/6431`。隔离 OpenCode 为 `64641`，真实窗口 `5418`。身份回执为 `g13-loaded-identity.json`、`g17-post-dispatch-result.json`；最终载荷复核见 `round2-final-payload-receipt.json`。

受管 helper 路径：

```
<Runtime>/Contents/Helpers/提示词快捷栏.app/Contents/MacOS/opendesk-prompt-shortcuts
```

bundle ID 为 `com.opendesk.prompt-shortcuts.linked`，原生 activation policy 为 regular（0）；Dock 项的 AXURL 指向这一受管容器。UI host 路径为 `<Runtime>/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host`，保持 accessory。

原生操作使用 Swift AX API 和实际 CG 鼠标/键盘事件。菜单和系统确认采用 AXPress；A–F 的 Dock、词条、工具栏、保存及安装信任按钮采用实际鼠标点击。第二轮故障和临界点试验对真实 Dock 项与退出失败操作使用原生 AXPress，以预加载探针降低进程启动延迟；没有调用产品内部 JS 回调。每次操作前校验本轮桌面租约、PID、可执行路径；物理点击还校验命中对象。无 HTML 预览或合成桥接结果冒充原生通过。

## A–I 逐项结果

| 项目 | 结论 | 前置、实际操作与业务读回 | 主要证据 |
| --- | --- | --- | --- |
| A 安装与加载 | 通过 | 从真实安装窗口输入最终 ZIP，核对名称、dock.4 版本与来源，实点「信任并替换」，从受管入口打开。安装副本 20 文件全部与 ZIP 一致，实际进程 `-app` 指向安装目录。 | `a4-final-preview.png`、`a4-installed-receipt.json`、`b4-loaded-identity.json`、`final-installed-payload-receipt.json` |
| B 菜单自动模式 | 通过 | 隔离 OpenCode 前台，菜单冷启动并重复唤回两次；唯一窗口 3882 绑定当前目标，管理器隐藏，helper/Execution 不变。切普通编辑器撤栏，回目标重绑；最小化目标撤栏。 | `b4-cold-menu.json`、`b4-repeat-menu1.json`、`b4-repeat-menu2.json`、`b4-auto-state.json`、`b4-ordinary-hidden.json`、`b4-rebind-visible.json`、`b4-minimized-readback.json` |
| C Dock 手动显示 | 通过 | 目标刚最小化时实际点击小应用 Dock 项；普通编辑器前台再次点击，切软件后保持同一手动栏。Dock AXURL、受管 helper 和窗口身份一致，没有第二主实例。 | `c4-minimized-dock.json`、`c4-ordinary-repeat-dock.json`、`c4-manual-state.json`、`c4-final-manual.png` |
| D 精确复制 | 通过 | 合成正文为 `中文第一行 😀\n第二行\n\n尾行\n`。实点手动词条后剪贴板逐字匹配，普通编辑器原草稿未变；显式发起一次粘贴后恰好追加一次全文。编辑器没有发送能力。 | `d4-business-result.json`、`d4-before.json`、`d4-after-copy.json`、`d4-after-paste.json` |
| E 隐藏与恢复 | 通过 | 实点隐藏，切软件后仍隐藏。在原栏下方安全按钮位置（1674,550）实际点击，计数 0→1，证明无透明层拦截；再点 Dock 恢复唯一窗口及手动位置。 | `e4-no-interception-result.json`、`e4-hidden.json`、`e4-still-hidden.json`、`e4-safe-click.json`、`e4-restored.json` |
| F 恢复自动 | 通过 | 从栏顶进入管理器，实际保存单行合成正文并点「恢复自动跟随」。普通编辑器前台撤栏；OpenCode 前台重新吸附。实点填写一次，原稿从 `已有合成草稿：自动填写合成正文` 变为该原稿加 `最终合成自动正文`，Runtime 为 `VERIFIED_TEXT`。最小化撤栏、恢复重绑；点 Dock 回同一手动栏。 | `f4-ordinary-hidden.json`、`f4-auto-rebound.json`、`f4-fill-business-result.json`、`f4-fill-once.json`、`f4-minimized-hidden.json`、`f4-rebind-final.json`、`f4-manual-state.json` |
| G 草稿与竞态 | 部分通过；已测原生场景通过 | 未保存草稿经 Dock 往返逐字保留；取消/继续、取消/放弃、保存和正常退出恢复已有原生读回。第二轮真实 checkpoint 写入故障下，取消保留草稿、修复后重试退出并重开恢复、明确放弃不绕过故障均通过。管理器打开过渡期的真实 Dock 动作结算为同一手动栏，未保存草稿不变。type 已派发后读回未知的试验，实际 Dock 动作后显示唯一手动栏、正文只追加一次、剪贴板不变。限制：未原生覆盖 paste 未知分支；打开中的内部标志和宿主收到 Dock 的严格瞬时状态由原生过渡/日志及源码等待链共同推断，未直接打点。 | `g4-draft-restored.json`、`g4-kept-draft.json`、`g4-discard-readback.json`、`g4-save-business-result.json`、`g9-checkpoint-cancel-result.json`、`g11-retry-business-result.json`、`g12-discard-business-result.json`、`g16-opening-business-result.json`、`g17-input-race-business-result.json` |
| H 权限与兼容 | 部分通过 | 80 启用词条在实际 1117pt 显示器上分 6 页；每页最多 14 词条及 4 工具按钮，904pt 高，同一 native window。实点 5 次下一页遍历 80 条，末条全文复制准确。820×660 默认及 620×500 窄窗原生管理器截图和 AX 边界通过。真实安装并打开内置 Native Probe 4.0.0，通用 helper 31704、UI host 31715 正常运行，UI host accessory，Dock 无新增 Native Probe 项；提示词图标仍唯一。缺少安全独立 TCC 用户环境，未撤销日常 OpenDesk 共用的辅助功能授权；故权限缺失/恢复未通过原生验收。Browser 管理器只有 8 项可选兼容模型测试通过，未完成其实际浏览器 UI 验收。 | `h4-pagination-result.json`、`h4-80-first-native.png`、`h4-80-last-native.png`、`h4-last-page-settled.json`、`h4-layout-default.png`、`h4-layout-narrow.png`、`h4-other-app-compat-result.json`；外层日志 `linked-browser-model.log` |
| I 生命周期与更新 | 通过（本地候选范围） | 管理器正常退出后相关 helper/UI host 结束；菜单重开读回 80 条已保存合成词库。dock.3→dock.4 正常替换保留 7 个数据文件摘要。另在正常退出 checkpoint 后经真实安装窗口以最终 ZIP 同版本替换，全部数据文件摘要不变，新 helper 44491 从新安装根目录加载，管理器逐字读回 `最终退出保护合成草稿 😀\n保留尾行\n`，已保存词库仍是 `最终合成自动正文`。 | `i4-normal-quit-result.json`、`i4-reopen-library-preserved.json`、`a4-installed-receipt.json`、`i4-preview.json`、`i4-trust-replace.json`、`i4-update-data-preserved.json`、`i4-final-update-business-result.json`、`i4-after-update-draft-native.png` |

F/G 全程未发 Enter 或发送按钮操作。隔离 OpenCode 服务日志的 HTTP POST 响应数为 0，发送端点 POST 数为 0；读回见 `opencode-zero-send-readback.json`。这是当前记录范围内的业务佐证，不把网络隔离本身当作正确填写或零发送的证明。

共享桌面上其他任务的 CFT 会短暂抢前台，部分自动化读取因窗口尚未 ready、窗口未激活或物理命中不符被探针拒绝，未发出对应点击/键盘。相关失败回执保留；通过项引用的是后续核对前台、真实操作和业务读回结果。没有终止这些外部任务。

## G 项第二轮原生故障与竞态补测

- **退出失败的取消、重试和放弃。** 仅将隔离 HOME 中持锁的恢复 JSON 暂存并用空目录占位，让实际 `File.writeJSON` 拒绝替换，得到原生管理器的 `UNSUPPORTED_FILE_TYPE` 和「草稿尚未确认保存」。有精确路径/摘要保护的恢复 watchdog，测试后全部占位路径均已还原。实点「取消退出」后完整草稿仍在；修复后原生「重试保存」使 helper/UI host 正常结束，菜单重开逐字恢复草稿。另测「明确丢弃草稿后退出」：故障仍在时继续保留窗口；修复后再次明确放弃才退出，checkpoint 变为 clean，已保存词库摘要不变。证据：`g9-quit-checkpoint-failed.png`、`g9-checkpoint-cancel-result.json`、`g11-retry-business-result.json`、`g12-reopen-business-result.json`、`g12-discard-business-result.json`。
- **管理器正在打开时的 Dock。** 先准备未保存正文 `G16 管理器竞态草稿 😀\n保留尾行\n`。实际点击栏顶图标后，预加载的原生探针在快捷栏由可见转为隐藏、管理器尚未出现的窗口阶段，对身份匹配的 Dock 项执行 AXPress。该阶段对应 `openManager` 已进入 `hideForManager`、尚未完成 render/create/show 的等待链。结算后同一 helper/Execution 仅有手动窗口 `6430`，管理器隐藏；再实际点击打开，未保存正文逐字相同。证据：`g16-opening-ready.json`、`g16-opening-dock-result.json`、`g16-opening-business-result.json`、`g16-after-race-draft.png`。
- **输入已派发、读回未知时的 Dock。** 原生点按一次词条，观察真实 Runtime `type-dispatched` 后只暂停本轮隔离 OpenCode 的确切进程，具有 10 秒进程身份保护的 SIGCONT watchdog，并在 finally 恢复。预加载探针对真实 Dock 项执行 AXPress；动作前读取的本轮日志中尚无输入结算记录。随后 Runtime 返回 `BACKEND_FAILED / actionState: unknown / phase: readback / clipboardIndependent: true`。恢复后独立原生读回确认：光标原在 8 字正文末尾、无选区，目标恰好追加一次 8 字正文；记录中仅一次 type 派发，无自动重放；剪贴板摘要未变。结算后同一窗口 `6430` 为「复制全文」手动栏，管理器隐藏。证据：`g17-native-dock-trigger.json`、`g17-post-dispatch-result.json`、`g17-fault-runtime.log`、`g17-input-race-business-result.json`、`g17-after-unknown-manual.png`、`g17-target-after-unknown.png`。

独立 verifier 重新核对了原始 AX 文本、窗口、单次派发日志和安装载荷，结论为「已测原生场景通过，完整 G 仍为部分通过」。它指出两项时间证据限制：G17 父脚本的 `dock-click-start` 实际是等待 worker 的阶段，比真实 AXPress 晚约 3 秒，时刻必须以 `g17-native-dock-trigger.json` 为准；`settlementLoggedBeforeAction: false` 证明动作前尚无结算日志，不能单独证明宿主收到请求时仍未结算。因此不将日志观察扩大为内部队列临界点的直接证明。G16 则通过原生过渡和源码等待链定位打开期，没有直接记录内部 `openingManager` 标志。

上述未知结果专项使用最终小应用的 OpenCode 原生 `type` 路径，不能扩大成「粘贴派发后未知」分支的原生通过；后者仍只有相应模型回归证据。全程无 Enter/发送控件动作；第二轮隔离服务读回仍为 POST 0、发送端点 POST 0（`opencode-round2-zero-send-readback.json`）。

早期第二轮探针发现合成事件状态中带有 Command 标志。现已让探针使用私有 event source、显式事件标志并在合成按键抬起时清除本次修饰标志。G5 的物理 Dock 动作未作为排队通过证据；G6/G8/G14 因前台不稳定被输入前保护拒绝，G7 未观察到派发，均未计通过。正式竞态结论使用后续 G16/G17 的原生状态、动作和业务读回；没有据此改动产品或 ZIP。

H 项的隔离边界已另行核对：最终 ZIP 的 linked 模式使用原生 WK 管理器；旧受信 Browser 管理器绑定独立包身份，并以 `user.Current().HomeDir` 定位库（`cmd/opendesk/app_prompt_manager_darwin.go`），更改 HOME 不能隔离真实用户词库。相邻 Browser 扩展的侧栏工具和可选模型测试也不能代替该受信管理器的实际 UI 验收。本轮没有为填补 H 而启动浏览器、改共享 `dist/development`、扩展身份或 Native 配对。

第三轮只读复核确认：候选 Runtime 与日常 `/Applications/OpenDesk.app` 均为 `com.opendesk.cli`，designated requirement 均使用证书叶摘要 `6a3487d1d884ca77ab04b380e0186e23f8e1ee39`。因此撤销当前身份的辅助功能授权会影响日常实例，不能用于安全隔离验收。尚未取得独立用户/会话访问方式；同一外部条件缺失已连续出现三个 goal 回合，goal 工具实际返回 `blocked`，没有标为完成。第三轮审计见 `.runtime/tests/prompt-shortcuts-dock/linked-blocked-audit-round3.json`；未撤销权限、创建账户或修改真实用户词库。

## 回归与已知问题

最终定向 JS：893 项，889 通过、4 跳过、0 失败，日志 `.runtime/tests/prompt-shortcuts-dock/linked-dock4-js-final.log`。其中包括缩屏后同模式 Dock 重开、分页回调与完整复制等回归。独立测试作者完成新增测试，独立审阅者确认缩屏容量问题已修复；这些结论不替代上述原生场景。

以下定向 Go 检查通过：`internal/macosbundle`、`pkg/appshell`、`pkg/runtimeversion`、`pkg/customui`；`cmd/opendesk` 受管 helper、租约、单实例及启动合同；automation 小应用能力/菜单策略；UI host 路由及 shell reopen。证据为外层 `linked-go-final.log`、`linked-command-final.log`、`linked-automation-targeted.log`、`linked-ui-host.log`、`linked-shell-route.log`。受影响包 `go vet`、修改 Go 文件 `gofmt -l`、`git diff --check` 均通过。API 文档检查及能力合同通过（`linked-api-docs-final.log`、`linked-api-contract-final.log`）。

未宣称全仓通过。保留此前已识别的失败：

- `TestCustomUIInternalAppWindowHiddenDispatchesPublicHide`：`unsupported custom UI event type hide`。
- `opendesk-window-layering.test.js`：旧源码正则仍要求直接构造 NSPanel/NSWindow，与现有 `panelClass` 构窗实现不符。
- 架构广检仍有既有 Go 测试分类统计、旧 malformed 行及缺少 `window-app-watch.js` 等问题；本轮新增分类行已修正，不代表广检通过。

## 清理和剩余工作

测试候选产品、提示词 helper/UI host 和 Native Probe 均经正常退出或原生窗口关闭结束。仅本轮的普通编辑器、安全控件、隔离 OpenCode 及其专用 service 使用核对 PID/可执行路径后的 SIGTERM 清理；60137 端口已关闭。桌面租约已释放；合成词库、恢复记录和全部回执保留。日常 OpenDesk `36665/36670`、原有快捷栏 `24394/24408` 在结束时仍运行，未触碰其安装目录和数据。证据：`cleanup-result.json`。第二轮同样通过管理器正常退出提示词 helper，再从产品原生菜单退出候选 Runtime；仅精确匹配本轮隔离 OpenCode 和 service 后 SIGTERM，60137 端口关闭，桌面租约释放，所有 checkpoint 故障占位还原。结束时日常四个 PID 仍在；新的合成 G16 草稿保留在隔离恢复记录中。证据：`cleanup-round2-result.json`。

继续验收所需外部条件：可独立撤销/恢复辅助功能授权的 macOS 用户或等价真实 TCC 环境；可隔离真实登录用户词库的受支持 Browser 管理器会话。本轮已请求这些环境的可用信息，尚未获得。G 的可观察竞态及 checkpoint 故障已补测；paste 未知分支和严格内部接收/结算临界点仍只可保留为未原生验证。当前代码和 ZIP 保留相关保护，模型回归不能填补这些原生缺口。完成所要求项目之前不将 goal 标为 complete。

未修改或暂存无关 `.gitignore`、微信客服文档/示例/测试改动；相邻 Browser 仓库未写入。快捷栏已有并行菜单入口修复保留在当前联合差异中。本文的源码说明表示本任务范围最终行为，不将工作区全部脏文件归为本轮独立创作。
