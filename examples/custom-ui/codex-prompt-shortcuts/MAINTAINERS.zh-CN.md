# 提示词快捷栏：代码地图与回归护栏

从[模块 README](README.zh-CN.md)进入本页。这里记录重构必须维持的行为和验证入口；该跑什么由改动的边界决定。历史结论分别留在[焦点回归](../../../docs/quality/opendesk-prompt-shortcuts-focus-regression.md)和[外置发行](../../../docs/quality/opendesk-prompt-shortcuts-external-release.md)，不能跨版本或跨入口继承。

## 三种入口

| 入口 | 代码路径 | 能力与边界 |
| --- | --- | --- |
| 旧宿主管理菜单 | 历史状态菜单「工具 → 提示词快捷栏」→ 宿主加载工具资源 → [tool.js](tool.js) 的 `createSession({hostManaged:true})` → `run/reveal`（`MENU_FOLLOW`）。历史路由见[菜单架构](../../../docs/architecture/opendesk-configurable-tool-menu.md)与[旧菜单实窗记录](../../../docs/quality/opendesk-prompt-shortcuts-menu-live-20261127.md)。 | 跟随、管理、按目标策略输入；复用宿主 Execution，只关闭工具自有窗口。可由菜单显式显示未绑定目标的栏，空库从栏图标打开管理器。当前产品的[菜单配置](../../../pkg/appshell/product_menu_config.go)只读取旧 ID 作兼容，[控制器](../../../apps/opendesk/app-controller.js)不分发旧动作；当前官方包按设计不内置该工具。 |
| 外部脚本与旧 ZIP | 开发入口 [main.js](main.js) 直接创建会话；ZIP 从解压目录运行 [launch.sh](launch.sh)，锁住同库启动器后用已安装 Runtime 执行 [external.js](external.js)，以 `external:true` 创建独立会话。 | 两者都走共用跟随逻辑；ZIP 首开管理器，管理器打开时遮断跟随浮栏，关闭后才恢复跟随。CLI 的启动选项、独立退出及用户库详见[模块 README](README.zh-CN.md)和[试用说明](INSTALL.zh-CN.md)。ZIP 需要兼容 Runtime，不能取得主程序菜单入口。 |
| 独立 App Mode | `opendesk -app` 加载 [opendesk.app.json](opendesk.app.json) → [app-mode.js](app-mode.js) → [app-settings.js](app-settings.js) 与 `createSession({external:true,appMode:…})`（`APP_MANAGER_COPY`）。 | 使用独立开发标识、库目录及 App 生命周期；管理、草稿退出保护和显式复制。`prepareDisplay` 在打开管理器后提前返回，`rebuild` 不建栏。设置页的权限检查不会开启跟随或输入；正式发行方案也不能当作当前能力。 |

## 跟随与写入的责任链

```mermaid
flowchart TD
    A["当前应用与进程身份"] --> B["实际 AX 焦点窗与窗口身份"]
    B --> C["目标资格与当前场景"]
    C -->|"合格"| D["定位与显隐；原生宿主保持层级"]
    C -->|"不合格或旧绑定失效"| H["撤下旧浮栏"]
    D -->|"点击提示词"| E["复核已展示的目标与编辑区"]
    E -->|"复核通过"| F["输入一次并读回"]
    E -->|"复核失败"| G["不输入"]
    F -->|"结果不明"| I["停止自动输入，不重放"]
```

1. **当前应用 → 实际 AX 焦点窗。** [tool.js](tool.js) 的 `targetWindow` 先识别应用身份，排除 Runtime PID 和当前浮栏宿主 PID。macOS 精确路径通过 `window.getAppWindow({pid,exePath})` 读焦点窗；宽泛的 `getActiveWindow` 可以用来先识别进程。Runtime 的 [window_app_query.go](../../../automation/window_app_query.go) 把查询接入 Execution，[window_app_scoped_darwin.go](../../../automation/window_app_scoped_darwin.go) 核对前台 PID、`kAXFocusedWindowAttribute`、窗口所属进程、原生 ID 与几何，并在读后再查前台。显式 scope 还要核对 PID、可执行路径与监听生命周期；不能静默退回广域选择。
2. **目标资格。** [targets.js](targets.js) 的 registry 管应用身份与 profile，`editorPolicy` 管输入策略，`inspectClaudeCode` 用 AX 结构识别 Code 场景并测量内容与编辑区。[tool.js](tool.js) 的 `qualifyTarget/acceptTarget` 保存当前资格与测量。`setFollowing` 接收 [Execution 的 watchAppWindow](../../../automation/window_app_watch.go) 和 [macOS AX 通知](../../../automation/window_app_watch_darwin.m)；提示唤醒复核，不能单凭普通焦点提示判定已换窗。默认发现路径对 Claude 的同窗场景有焦点控件/布局提示与约一秒场景兜底。
3. **显隐、定位与层级。** [tool.js](tool.js) 的 `observeDefaultWindow/observeScopedWindow`、`invalidateFollowTarget/hideInvalidatedFollow`、`queueFollowTranslation` 与 `synchronize` 管绑定失效、移动、前后复核和原生状态读回。`refreshBar` 创建原生竖排、非普通页、置顶的浮栏；[Runtime UI 绑定](../../../automation/custom_ui.go)及[进程驱动](../../../pkg/customui/process_driver.go)转发显示、隐藏、定位及状态操作。[macOS UI host](../../../pkg/customui/machost/native_darwin.m)负责非激活面板、按钮命中、原生窗口身份和 AppKit 层级；普通管理器仍是普通窗口。JS 的状态收据不能替代独立 WindowServer 层级观测。
4. **插入前复核 → 回读。** [tool.js](tool.js) 的 `currentInserter` 将点击绑定到 `presentedTarget`，重新选中同一身份、几何与标题，再按适配器核对场景或已固定的编辑器；不能借点击改写另一扇新前台窗。[insert.js](insert.js) 的 `guardTarget/createPasteInserter/createInserter` 执行目标和编辑器检查、输入与目标端回读。`insertPrompt` 校验回执：`VERIFIED_TEXT` 类的逐字确认与仅观测到变化的 `TEXT_OBSERVED` 不等价；`unknown` 阻断该会话后续自动输入。
5. **与跟随分工。** [storage.js](storage.js) 管库路径、会话锁和恢复数据目录；[manager-window.js](manager-window.js)、[assets/manager.html](assets/manager.html) 管管理窗口与事件桥接，[presentation.js](presentation.js) 管非 App Mode 的可选展示配置。`tool.js` 的 `openManager/hideForManager` 与退出逻辑负责让管理器和跟随互斥。

## 必须保留的行为

下表的用例名可在[会话回归文件](../../../tests/custom-ui/codex-prompt-shortcuts.test.cjs)内搜索；编辑器读写的独立断言在[输入回归文件](../../../tests/custom-ui/codex-prompt-insert.test.cjs)中。执行命令见下一节。

| 行为约定 | 存量离线回归与责任点 |
| --- | --- |
| Runtime 和当前浮栏 UI host 不能成为外部目标。只有当前栏的状态仍可见且在屏上、宿主 PID 和正的原生窗口 ID 都精确吻合时，才可把该浮层从观察中排除并复核上一外部目标。它本身不能证明外部窗仍有焦点。同宿主管理器、通知或其他窗口不能借用这条路。 | `ownProcess/targetWindow`；`target resolution accepts exact visible toolbar Host PID/nativeWindowId`、`the macOS prompt button keeps the pinned target when the toolbar leads the window list`（另验真正失焦和两个自有进程反例）。 |
| 同一目标内的点按，包括按提示词按钮，不使浮栏隐藏或重建；窗口 ID、位置不变，且仍在目标之上。身份、位置和层级都要保留。 | `setFollowing/synchronize` 与 UI host；`the macOS status-menu toolbar stays visible when the same target window is clicked again`、上述 `pinned target` 用例、`focus and layout hints during a prompt click keep the bar visible and defer deep reads`；实际层级由原生 runner 取证。 |
| 确认失焦、换窗、打开管理器或确认尺寸变化后，撤下旧位置并作废旧输入绑定，等新位置核实后再显示。尺寸改变的旧位置不能在慢场景读取期间残留；同一已合格窗口的纯平移要可见地跟随。 | `observeDefaultWindow` 与 `sameTargetIdentity` 比较尺寸而不比较 x/y；`hideForManager` 串行显隐。`the macOS status-menu toolbar hides a stale frame while confirming a resize, then resumes following` 同时验证平移不隐藏和缩放先撤下；另见 `a focus hint hides an actual replacement before its slow scene read`、`manager cannot become visible ahead of an outstanding toolbar show`。 |
| Claude Code → Cowork 即便原生 ID 不变也会失去 Code 资格；切回 Code 才恢复。普通同窗点击不闪。 | `inspectClaudeCode` + `setFollowing` 的场景提示/兜底及 `synchronize` 的最终场景复核；`the macOS status-menu toolbar rechecks Claude scenes in the same window` 的控件焦点、布局与守卫三例；`a scene switch during show is rejected by the final complete structure check`。 |
| 同一目标应用的浮窗在 WindowServer 列表靠前时，宿主管理和外部跟随都应选择真正 AX 焦点窗。 | `targetWindow` + Runtime 的 AX getter；`the macOS status-menu toolbar follows the AX focused window rather than a frontmost same-app surface` 和 `macOS external follow also selects AX focus over a layer in the target app`。后者单测的是目标选择，不覆盖 ZIP 从启动到实窗的完整链。 |
| 点击只写已展示且重新核实的目标草稿，不发送；旧窗口、旧引用或未知回执不能获得下一次写入。结果 `unknown` 后不重放、不自动转成复制；明确未开始与可能已输入必须分别处理。 | `currentInserter/insertPrompt` 与 `insert.js`；`a stale OpenCode toolbar click rejects a changed` 参数组、`three simultaneous apps and two windows each route real insertion independently`（夹具）、`real main latches uncertain Codex paste globally and never copies over pending input`；输入单测覆盖 `READBACK_MISMATCH`、UTF-16 选区和全文。宿主管理 OpenCode 的 editor pin 失效时要求从菜单重新打开，不能自动改绑。 |

可重构内部模块划分、观察器合并方式、缓存和计时实现、几何计算组织以及日志格式。它们的外部后果仍受上表约束：失焦不能被慢 AX 读取拖住，迟到的场景/位移结果不能复活已撤下的窗口，用户拖动偏移按应用隔离且不应被裁切或重排覆盖。栏因提示词数量变化而重建是现有实现；同窗点按保持身份的约定不禁止有意重建或终端关闭后的恢复。约一秒场景兜底是现有实现线索，用户可感知的时延另按发行标准验证。

## 改动点 → 验证矩阵

命令从仓库根目录 `/Users/shopme/Documents/workspace/opendesk` 执行。L1、L2 按行必跑；同一个改动跨行时合并执行。仅编辑本文时核对链接、图与命令，并执行 `git diff --check`。

| 改动点 | 必跑条件与命令 |
| --- | --- |
| 默认/显式选窗、应用身份、Claude 场景、跟随与拖动调度 | **L1 离线：** `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-targets.test.cjs`。若改了选窗依据、提示处理、失效时序或可见行为，加跑 **L2**。若改变 Claude 场景、真实缩放或面积/遮挡判断，再按 **L3** 验对应场景。 |
| Runtime AX getter/watch、UI bridge 或 macOS host 的位置、鼠标焦点和窗口层级 | **L1 离线：** `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/opendesk-window-layering.test.js`。**L2 必跑**：离线断言不能证明系统层级、实际焦点或首击投递。触及共用普通窗口语义时也看层级静态断言，分别归因。 |
| 输入策略、编辑器引用、剪贴板/按键或回读 | **L1 离线：** `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-insert.test.cjs`。涉及真实投递或桥接时加跑 **L2**；改应用专属 selector、文本模型或宣称支持该应用输入时跑该应用 **L3**。 |
| 管理器、库、App Mode 权限或退出边界 | **L1 离线：** `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-storage.test.cjs tests/custom-ui/prompt-manager-presentation.test.cjs`。改原生设置窗或 App 生命周期，用 [App Mode 试用步骤](INSTALL.zh-CN.md) 验对应窗口、退出与显式复制；不以跟随 runner 代替。 |
| 官方产品菜单、ZIP 入口或包内容 | **L1 离线：** `node --test tests/app-lifecycle/product-app-controller.test.js tests/app-lifecycle/examples-menu-action.test.js`；改 Go 菜单兼容加跑 `go test ./pkg/appshell`；改 ZIP 打包或启动加跑 `node --test tests/custom-ui/codex-prompt-external-package.test.cjs`（macOS，生成夹具 ZIP，以替身 Runtime 验证，不启动真实 UI）。变更安装或发行合同时，按 [L3 发行方案](../../../docs/quality/opendesk-prompt-shortcuts-external-release.md)冻结两份候选再验；只有维护旧菜单兼容时才用旧候选复测旧菜单。 |

**L2 · 签名合成原生 UI。** 准备与改动匹配的签名 macOS 开发候选，核对 Runtime、UI host、实际加载的脚本及哈希。下列路径来自[原生 runner 手册](../../../tests/app-lifecycle/tools/configurable-tool-menu/README.md#prompt-toolbar-focus-and-window-order)；使用其他候选时换成仓库 `.runtime/` 下的实际 `.app`。`--prepare` 只校验、暂存及编译探针；`--live` 需 AX 权限和独占活动桌面时段。只对合成草稿执行；动作已发而结果不明时保留证据并停止。

```sh
zsh tests/app-lifecycle/tools/configurable-tool-menu/run-prompt-focus.zsh .runtime/tests/prompt-shortcuts-focus/dist/OpenDesk.app --prepare
zsh tests/app-lifecycle/tools/configurable-tool-menu/run-prompt-focus.zsh .runtime/tests/prompt-shortcuts-focus/dist/OpenDesk.app --live
```

runner 直接创建 `hostManaged:true` 会话。在已核对的目标与宿主 PID 下，真实点击编辑器和提示词各一次，独立采样焦点、两窗 ID、几何与顺序，并从目标端读完整草稿。保留 `.runtime/tests/prompt-shortcuts-focus/live-focus.*/` 里的收据与视觉截图。它不验证旧系统菜单动作、外部 ZIP 或真实支持应用，也没有覆盖同窗场景切换及真实缩放。

**L3 · 真实支持应用 / 安装。** 会影响用户现场的改动，按[真实窗口验收条件](../../../docs/quality/opendesk-prompt-shortcuts-external-ui-acceptance.md)和[隔离实窗探针手册](../../../tests/app-lifecycle/tools/configurable-tool-menu/README.md)选入口，在独占桌面用合成库和隔离目标验证。手册有从仓库根目录编译和运行 placement、OpenCode 动作/采样与草稿探针的命令；CLI 走[模块 README 的根目录一行命令](README.zh-CN.md)，ZIP 走[试用说明](INSTALL.zh-CN.md)的解压目录命令，旧菜单走手册的 `menu-ax` 与已核对 PID。对 Codex、Claude Code/Cowork、OpenCode 分别记录视窗身份、实际位置/层级、切换和尺寸动作；如改输入，再取目标端逐字回读、选区及未发送证据。安装/发行另验签名、干净安装及升级。没有匹配产物或受控现场就记录未验证，不能用 L1、L2 折抵。

## 既有证据与缺口

- **已证实并有离线防线。** [2026-11-28 焦点回归记录](../../../docs/quality/opendesk-prompt-shortcuts-focus-regression.md)保留修前/修后证据：同窗提示导致隐藏重显、同进程浮层误选、Claude 同窗场景漏验、缩放期间残留旧位置。上轮定向 Node 657 通过、4 跳过。更大范围有三项独立失败：普通窗口静态断言仍匹配 `NSWindow.class`，而宿主已用 `CDHostWindow`；另两项是 Flow Runner 资产快照和 Recorder 历史测试。这些失败不证明本链路的实际层级有错。
- **已取合成实窗样本，仍有未覆盖条件。** 签名候选成功试次的 147 个样本保持前台、浮栏身份、原位、层级，独立 AX 读回正文恰好追加一次；另一次成功试次有离开隐藏和返回恢复的证据。样本无法排除短于采样间隔的瞬变。一次早期直接键入返回 `READBACK_MISMATCH / unknown`，未重试且根因未确认。若维护输入或层级，建议分别保留直接键入与粘贴试次、核对光标和回读，并密采样对比，避免把后续成功当作早期问题已解释。
- **相邻实窗缺口。** 同窗 Claude Code/Cowork、确认缩放后旧位置及时消失、外部 ZIP 在真实同应用浮层下仍跟随 AX 窗，已有对应离线用例，缺对当前候选的实窗证据。真实管理器遮断跟随、旧已安装菜单及官方发布也未在该轮实测。建议固定候选和原生 ID 分别取切换/缩放时间线、外部路径启动回执以及同宿主其他浮层的反例。更早 [OpenCode 实窗记录](../../../docs/quality/opendesk-prompt-shortcuts-macos-window-followup.md)观察过切窗间歇旧位置；不能据其历史结果判定新源码现场已通过。
- **设计边界。** 当前 App Mode 按设计只有管理和显式复制，当前官方主包按设计省去脚本和旧入口；两者都不是待修跟随回归。发行记录要求的跨重启未知输入恢复及持久安全日志，不能从目前会话内 `insertionBlocked` 和合成草稿读回推断为已实现。要声明窗口切换延迟达标，另按[离线证据关联手册](../../../tests/prompt-shortcuts-release/tools/window-follow/README.md)采集同一时钟域的 JS 与独立窗口证据；当前跟随日志的墙钟不能直接与 Swift uptime 相减。

本页按 `master`、基线 `ada827ed` 的工作副本核对；它包含未提交的上轮修复与并行发行改动。上述运行数值均为历史记录。本次文档核对未运行桌面验收。跨 JS、Go、AppKit 的接缝可直接沿显式 API 和进程驱动追踪，暂无需要用 CodeGraph 才能解决的定位问题。
