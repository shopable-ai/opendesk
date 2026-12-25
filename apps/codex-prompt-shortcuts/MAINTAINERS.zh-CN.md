# 提示词快捷栏维护指南

macOS 和 Windows 使用共同的产品判据，分别按平台和用例编号记录结果。 [需求](docs/requirements.zh-CN.md) · [技术方案](docs/continuous-write-design.zh-CN.md) · [测试矩阵](docs/continuous-write-tests.zh-CN.md) · [发布验收](docs/continuous-write-release.zh-CN.md)

用户入口、候选恢复、以往的运行结论及发行方案可从各文档查阅。 [模块 README](README.zh-CN.md) · [版本记录](VERSIONS.zh-CN.md) · [历史证据](docs/HISTORY.zh-CN.md)

## 入口与代码地图

| 入口 | 实际调用与维护边界 |
| --- | --- |
| 已安装 App Mode | 「小应用 → 安装小应用…」安装版本化 ZIP，一级菜单由配套 helper 执行 `-app <安装目录>`。1.0.4 清单声明 `singleInstance`、主窗口 `promptToolbar`、关闭行为 `quit` 和独立托盘默认关闭。App Mode 要求支持 `guardQuit` 的 Runtime。 [菜单启动](../../cmd/opendesk/app_link_apps.go) · [清单](opendesk.app.json) · [运行入口](app-mode.js) |
| 仓库 App Mode | 用[固定开发命令](#在仓库中开发)加载源码目录。[app-mode.js](app-mode.js)与[app-settings.js](app-settings.js)管理退出保护、权限和唤回。macOS 获授权时启动跟随，未授权时可在管理器复制并查看授权步骤。两种 App Mode 都使用开发标识的数据目录，隔离测试各用自己的 HOME。可配置独立托盘，参照通用 [Script App 清单](../../docs/api/script-app-packaging.md)里的 `tray` 字段及本包图标 `assets/prompt-shortcuts-template.png`、`assets/tray.ico`。 |
| 兼容 CLI / 解压 ZIP | [main.js](main.js)直接创建会话。从仓库根可执行下方命令。[launch.sh](launch.sh)先取得同库启动器锁，再用兼容 Runtime 执行 [external.js](external.js)，ZIP 先开管理器。[旧试用 ZIP](docs/LEGACY-TRIAL.zh-CN.md) · [数据目录](#数据目录迁移和恢复) |
| 历史内置菜单、Browser 管理器 | 旧状态菜单曾在主产品 Execution 中使用 `createSession({hostManaged:true})` 与 `MENU_FOLLOW`。旧菜单 ID 仅读兼容，产品现在可通过主动安装登记入口。Browser 管理器使用[独立签名宿主入口](../../cmd/opendesk/app_prompt_manager_darwin.go)、受信桥接与固定数据目录。栏顶图标可请求在默认浏览器打开回环页面，读写配对须经原生界面确认，可在原生控制面撤销或返回原生管理器。两条历史线见[候选记录](docs/HISTORY.zh-CN.md)。 |

兼容 CLI 从仓库根目录运行。根启动器转到 `dist/opendesk`，复现时要核对该构建及配套 UI host。`OPENDESK_CODEX_SHORTCUTS_MODE=copy` 启用只管理与复制的对照模式。

~~~sh
./opendesk -ui -script apps/codex-prompt-shortcuts/main.js -console-mode script -log-dir .runtime/apps/codex-prompt-shortcuts
~~~

### 在仓库中开发

使用 2.6.0 或更新版本的 macOS Runtime 及配套 UI host。更早的 Runtime 可继续使用已核验兼容的历史快捷栏 ZIP。以下命令从仓库根目录执行，应用直接加载工作区目录。

~~~sh
./dist/development/opendesk -app ./apps/codex-prompt-shortcuts -console-mode script
~~~

从同一入口和桌面会话检查权限时，可运行 `./dist/development/opendesk permissions status --json --feature ui-automation`。只测管理和复制可使用界面状态。跟随、输入和截图按发布验收步骤预检。修改脚本或资源后，从管理器正常退出本次实例，再重跑启动命令。菜单安装、更新与 Finder 的正式验收各用对应入口，并核对加载路径、版本和 PID。独立 Finder 开发验证包与源码入口共用开发身份和库，切换前先退出已运行副本。 [无输入预检](docs/continuous-write-release.zh-CN.md#平台入口与无输入预检)

在 macOS 上从源码仓库之外开发时，在脚本包的上一级目录运行 `opendesk -app ./codex-prompt-shortcuts -console-mode script`。

Windows 仍按共同判据在兼容候选与实际桌面上单独验收。 [Windows 验收](docs/continuous-write-release.zh-CN.md#windows-验收)

### Finder 独立包与 Dock

签名 Finder 候选的 Dock 入口唤出手动复制栏，点「隐藏」后留驻，点栏顶图标打开原生管理器并可从底部「恢复自动跟随」。菜单入口按自身跟随行为运行。两种入口共用开发身份和词库，切换前正常退出原实例。受信 Finder 包按实际登录用户定位库，不能仅用 HOME 隔离；原生实点使用独立测试账户或测试机。 [行为及构建](docs/FINDER-PACKAGE.zh-CN.md#dock-手动显示候选110-dock1) · [验证与待验清单](../../docs/quality/prompt-shortcuts-dock-2026-12-15.md)

### WorkBuddy 使用方法

在 macOS WorkBuddy 的「助理 BETA」或「新建任务」中，单击草稿输入框，将光标放在要插入的位置或选中文字，再点浮栏词条。满足填写条件时，快捷栏粘贴一次并核对草稿。草稿失焦或暂时无法识别时，仍可点词条。看到「已复制，可手动粘贴」后，可在所需输入框按 ⌘V。拖动浮栏顶部可为 WorkBuddy 单独保存相对位置。 [版本记录](VERSIONS.zh-CN.md#108--2026-12-07)

### 数据目录、迁移和恢复

| 运行入口 | macOS 默认数据目录 |
| --- | --- |
| 开发版菜单安装、仓库 App Mode、同开发身份的 Finder 副本 | `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/` |
| 旧 `main.js` CLI 与解压试用 ZIP | `~/Library/Application Support/OpenDesk/codex-prompt-shortcuts/` |

备份整个目录，包含 `library.json`、`draft-recovery/` 和已有恢复记录。回退到兼容性未经确认的旧版时，先用升级前备份的副本验证。保全新版新增的记录和草稿。移除副本可在退出之后删除已复制的程序或脚本目录，并保留数据目录。

App Mode 有独立库，切换时可在旧管理器导出正式 v2 备份，再到新管理器预览并导入。导入追加已保存的词条，尚未保存的草稿留在原目录或备份中。应用不会自动将旧库并入开发版。

若库只留在旧仓库的 `.runtime/examples/custom-ui/codex-prompt-shortcuts/`，先完整备份数据并退出占用该库的进程。由该仓库的旧 CLI 发现并处理单一来源；持久库已有资料、草稿或多个来源时会停止。两边都要保留。若只取已存词条，可复制旧 `library.json` 到空的隔离目录，在旧 CLI 启动前以绝对路径设置 `OPENDESK_SHORTCUTS_LIBRARY_DIR`，导出备份后用目标库预览并导入。库核对提示出现时，先核对磁盘版本。

### 当前 macOS 的选窗、显示与输入

1. [tool.js](tool.js)通过 `targetWindow` 核对前台应用、PID 和路径，再由 Runtime 的 [AX 精确窗口查询](../../automation/window_app_scoped_darwin.go)读取实际焦点窗并复核 PID。默认跟随中，延迟或合并的失活提示使在途观察过期，并唤醒新的前台核对。进程终止、身份失效或窗体销毁仍撤销旧绑定。浮栏宿主的层叠窗口可触发对已呈现外部目标的独立前台核对。输入需要独立复核外部目标，宽查询若返回宿主浮层，只允许屏上当前浮栏的宿主 PID 和原生窗 ID 精确吻合时复查输入目标。
2. [targets.js](targets.js)定义应用身份、编辑器策略和 Claude Code 场景。Claude 需要同一文档中的唯一 Prompt 及 Code 结构，支持主 pane 模式和现有的 Code 专用控件组。`tool.js` 用确认的窗口身份和几何管理绑定。点同窗及单纯平移保持栏可见；确认换窗、失焦、尺寸变化或打开管理器时撤下旧位置并作废旧输入绑定。迟到的查询不可恢复旧绑定。窗口查验和位置写入经过 [UI bridge](../../automation/custom_ui.go) 与 [进程驱动](../../pkg/customui/process_driver.go)，非激活浮栏及层级由 [AppKit UI host](../../pkg/customui/machost/native_darwin.m)负责。
3. 桌面 App Mode 的填写按钮通过 `currentInserter` 查验原来绑定的前台、窗口、场景、编辑器、草稿及 UTF-16 选区。WorkBuddy 的「新建任务」使用一次受控粘贴。Codex 的短单行词条直接键入，多行、含 Tab 或超过单次原生 Unicode 键入上限的词条使用一次受控粘贴。macOS OpenCode 跟窗填写按正文选择输入方式。普通单行用 `keyboard.type`，含内部 LF 的普通多行用 `clipboard.stageText` 暂存全文，只发一次 `keyboard.combination('Shift', 'Insert')`，并在 `finally` 中释放 Shift。派发前复核前台原窗、编辑器、正文、选区和暂存版本。读回全文和 UTF-16 光标后才恢复仍属本次的剪贴板。若另一进程的 Codex 菜单粘贴仍待核对，剪贴板受保护，此时只允许原有的直接键入。旧 CLI 可通过 `OPENDESK_SHORTCUTS_INPUT_METHOD` 选择传输方式。`auto` 为 OpenCode 和多行正文优先使用粘贴。粘贴前用[临时剪贴板接口](../../docs/api/clipboard.md#clipboardstagetexttext)暂存正文，派发前再核对版本，恢复时保留外部较新的复制。
4. `VERIFIED_TEXT` 表示完成精确读回。Codex 普通词条原稿已精确拼接但原光标未证实时，记 `TEXT_OBSERVED`，不引导重复粘贴。`not_started` 在原点击有效时先核对复制，再撤销过期编辑器。粘贴可能在途时保留剪贴板，逐字核验已有正文。换窗点击或「设置 → 重新检查」使用原窗口和原引用只读核对；前台新点击单独查验，结算时可复制当前词条，不再填写。保护期间异词保留在设置页供选取。若进程已自然结束，重新检查也可结算。解除保护前保留已承诺的复制，避免 `restore()` 将其覆盖。严格的编辑器事务、可证明的 IME inactive 和跨重启未知结果日志仍待资格验证。 [输入接口](../../docs/api/accessibility.md)
5. macOS Codex 的编辑器可能在完整搜索中缺失。快捷栏为已绑定的原窗口请求渲染器无障碍树，Runtime 按应用身份使用 AXEnhancedUserInterface，等待树异步发布。这条发现路径需要包含该修复的 Runtime（2.8.1）。Codex 26.1123.92249 的原生读回显示，ProseMirror 文本区的名称为「随心输入」或「和 Codex 一起工作」时，空稿都可投影为单个 LF、UTF-16 选区 [0,0]。快捷栏在同一个已绑定的输入区按完整词条和精确末尾光标识别该投影，同时保留真实 LF 参与拼接等正常验证路径。 [Accessibility.find](../../docs/api/accessibility.md#accessibilityfindselector-options)
6. Codex 与 OpenCode 已绑定的直接键入若结果未知，下次手势先读同一个编辑器，以先前的完整期望正文和光标对账。达到原期望后才按当次手势填写新词条。未达到时继续限制键入。OpenCode 的派发结果不明时保留剪贴板，避免把部分稿误当成待粘贴的空稿。Codex 仍按前台窗口和剪贴板版本检查决定能否复制。仍有在途粘贴时保留其剪贴板。Codex 原生菜单已确认派发但未确认粘贴结果时，只有另一个进程和应用路径下已重新绑定的 OpenCode 或 Claude Code 能接受新的直接键入。原应用、复制、暂存和粘贴仍受保护。 [填写与复制回归排查](docs/continuous-write-release.zh-CN.md#填写与复制回归排查)
7. macOS Antigravity（`com.google.antigravity`）使用 `targets.js` 的 `inspectAntigravityLayout` 识别 `Sidebar` 与深度 64 以内的唯一 `Message input`、`Record voice memo`、`Send message`/`Start Voice mode` 锚点（传入 `{ readDraft: true }` 时须兼容 `readElectronTree` 返回数组节点）。由于 Antigravity Chromium 从第二次粘贴起会冻结 `AXTextArea.Value` 且 Lexical 空行 `<p><br></p>` 不产生 `AXStaticText` 节点，`insert.js` 在 `antigravity` 模型中通过同窗口 `Accessibility.snapshot` 的 `AXStaticText` 投影（`_agExact` / `_agLines` / `_agJoined`、`allowCollapsedLines`、`expectedLines`）与 `SELECTION_UNREADABLE` 聚焦重读完成连击、选区替换及多行空段读回校对；离线全套测试命令追加运行 `node --test tests/custom-ui/codex-prompt-*.test.cjs tests/custom-ui/prompt-*.test.cjs`。

### 目标配置

macOS 默认按前台应用发现内置目标。应用身份以 Bundle ID 匹配，选窗时复核进程、可执行路径和实际前台窗口的原生 ID。标题只用于显示。同一个应用可有多个窗口，当前绑定以复核过的窗口为准。库内已保存的非空 Bundle ID 限制目标，显式 `scope` / `scopes` 优先。手动填写的有效 Bundle ID 若无对应内置适配，可使用默认布局跟窗并复制全文。 [目标描述与解析](targets.js) · [国产候选与实测范围](TARGET-CANDIDATES.zh-CN.md)

| 职责 | 适配器提供的规则与共享行为 |
| --- | --- |
| 窗口身份 | 适配器提供稳定的应用身份。共享逻辑核对当前前台窗口的进程和原生窗口 ID，复用同一套跟随与失效检查。 |
| 浮栏位置 | 适配器可提供窗口内的相对布局。共享逻辑按屏幕逻辑点计算停靠，处理拖动与屏幕边界，并按应用保存偏移。WorkBuddy 的默认左缘距窗口左边 292 pt，栏中心在窗口高度的 5/12 处。定位避开无障碍树中测得的草稿和发送控件边界。 |
| 输入能力 | 仅复制目标在原窗口和按钮绑定仍有效时复用完整复制。填写目标还须在该窗口和当前任务内唯一定位可访问性元素，验证焦点并能读回全文和 UTF-16 选区。输入区缺失或有歧义时，已确认的仅复制目标仍可跟窗和复制。 |

未来的网页适配可复用这三个职责。站点范围独立配置，实际页面身份根据当前标签页和文档核对，页面切换或导航后重新确认。输入区优先用稳定语义定位，例如可访问性角色与名称，也可使用经过验证的 CSS 选择器。确认同一页面内的唯一输入区、焦点和可读回的输入状态后，才具备填写资格。

macOS WorkBuddy 的「新建任务」按钮复用跟窗保留的编辑器引用。受控粘贴要求同一窗口、同一草稿、聚焦编辑器与可读的 UTF-16 选区。派发后核对全文及词尾光标，再按版本恢复剪贴板。 [WorkBuddy 验收条件](docs/requirements.zh-CN.md#workbuddy-跟窗与受控粘贴) · [候选接入方式](TARGET-CANDIDATES.zh-CN.md)

测试或维护时可在仓库根目录创建 `.runtime/apps/codex-prompt-shortcuts/targets.json`，使用已核对的路径和 PID 替换示例值。

~~~json
{
  "schemaVersion": 1,
  "scope": {
    "pid": 12345,
    "exePath": "/Applications/OpenCode.app/Contents/MacOS/OpenCode",
    "profile": "opencode"
  }
}
~~~

从仓库根目录运行：

~~~sh
OPENDESK_SHORTCUTS_TARGET_CONFIG=.runtime/apps/codex-prompt-shortcuts/targets.json ./opendesk -ui -script apps/codex-prompt-shortcuts/main.js -console-mode script -log-dir .runtime/apps/codex-prompt-shortcuts
~~~

- `scope` 与 `scopes` 互斥，多范围最多 16 个。路径必须指向运行的可执行文件。同一进程的多个窗口只写一项。重启目标应用后更新 PID，重载跟随。显式范围只观察指定进程。内置 profile ID 为 `codex`、`claude-code`、`opencode`、`workbuddy`、`antigravity`。WorkBuddy 与 Antigravity 的 Bundle ID 分别为 `com.tencent.workbuddy.mac` 和 `com.google.antigravity`。 [WorkBuddy 输入预检](VERSIONS.zh-CN.md#039-dev--2026-12-04) · [Antigravity 支持](VERSIONS.zh-CN.md#1013--2026-12-10)
- 配置文件使用 `schemaVersion: 1`，可提供 1–16 个 `profiles`。未限定进程范围时，显式 `profiles` 替换内置列表。限定进程范围时，引用但未覆盖的内置 profile 自动补齐。自定义 profile 需要唯一 ID、名称和稳定身份（Bundle ID 或绝对可执行路径）。仅复制配置可省略 `layout`，使用默认的 16 pt 内边距。显式布局须包含 `sidebarWidth`、`gap`、`top`、`bottom` 和 `right`。WorkBuddy 与 Antigravity 使用 `standardWindow: true`，仅跟随原生 AX 根为 `AXStandardWindow` 的窗。
- `inputMode: 'copy'` 启用跟窗后复制，编辑器选择器、发现策略和场景字段须省略。填写目标的 `editorSelector` 使用 `textField` 角色，配合实测的 `identifier` 或 `name`。`inputMode: 'paste'` 是允许常规输入的历史配置名，实际传输方式由 `inputMethod` 选择。自定义 profile 默认 `strict`，严格事务不可用时拒绝写入。无效配置会被拒绝。 [目标规则](targets.js) · [配置文件解析](tool.js)

### 拖动后的相对位置需求

- WorkBuddy 与 Antigravity 配置 `shareStandaloneDrag: false`，跟窗拖动仅保存应用偏移。未知的手动 Bundle ID 也使用独立偏移。自定义 profile 可设置该布尔值，省略时保留附着栏拖动同步更新独立栏位置的既有行为。
- Codex 以内容区左端和垂直居中为基准，默认左边缘 +316 pt（300 pt 侧栏 + 16 pt 间距），上下各 16 pt。有效的 composer 测量可将区域下缘限制到编辑器上方 12 pt。WorkBuddy 与 Antigravity 使用各自实窗动态锚点（Antigravity 另随 `Sidebar` 展开或折叠收缩内容区左缘），叠加该应用的拖动偏移后避开输入控件并限制在可见区域内。过期测量不得借给新窗口。原生几何统一使用屏幕逻辑点。
- 用户拖动结束后，以核实过的原生栏位置减去未裁切且偏移为零的基准，保存差值。目标平移、缩放和栏高变化后重新求基准并叠加旧偏移。同应用的不同窗口共用偏移，不同应用以 profile 与稳定身份隔离，重启后仍可恢复。既有单 Bundle ID 的兼容模式保留旧 `offsetX/offsetY`，其他场景可用 `settings.positions`。
- 选择能容纳整栏且可用面积最大的单屏区域，保留负坐标，所有屏都放不下就隐藏。裁切、显隐及程序移动不会落盘成用户拖动。移动结束约 160 ms 后复核实际帧、目标及拖动版本。换窗、打开管理器、关闭跟随、退出或重置时清理迟到回调；重置只影响当前应用。回归覆盖两次真实拖动、拖回原点、换窗回切、裁切恢复、缩放及跨进程恢复。

### 设置入口与当前能力

- App Mode 的入口为快捷栏顶部 OpenDesk 图标 →「提示词管理」→「设置」。跟随栏因空间不足隐藏时，先放大目标窗，再从「OpenDesk → 提示词快捷栏」重新检查前台。仅需复制时可选独立菜单的「显示快捷栏」。设置卡显示当前 Runtime 读到的权限或插入状态，授权不足时仍可从管理器主动复制。`app-settings.js` 处理设置页、显式重查、轮询及退出反馈。`app-mode.js` 从实际宿主读取 Accessibility 能力。权限后台变更可先于按钮响应。 [设置目标和保存规则](docs/requirements.zh-CN.md#设置目标与保存规则) · [设置代码](app-settings.js) · [运行入口](app-mode.js)
- App Mode 隐藏「目标应用与写入」和「展示配置」，消息桥也拦截这些旧动作。旧「重置位置」处理器按原跟随目标或最近的位置归属归零，缺少可确认目标时可能进入兼容偏移。App Mode 待提供只重置已确认应用的可见入口。既有单应用偏移位于 `settings.offsetX/offsetY`，其他应用位于 `settings.positions`，独立屏幕位置位于 `settings.standalonePosition`。核对三类值及对应实窗位置。 [可信管理器](assets/manager.html) · [消息桥](manager-window.js) · [位置和设置持久化](tool.js)
- 「高级 → 核对词库版本」负责核对恢复草稿、磁盘变化和待确认提交。「词库备份」的导入和导出独立操作已保存词条。管理器「退出提示词快捷栏」与主浮栏关闭走 App Mode 的退出保护。应对管理器关窗、子应用退出和 OpenDesk 正常退出分别观察恢复值与实际进程。 [连续写入测试矩阵](docs/continuous-write-tests.zh-CN.md#设置与关键-ui-实窗验收)

### 管理器、数据与本地预览

- [manager-window.js](manager-window.js)与[本地 HTML](assets/manager.html)提供管理器和事件桥接。[storage.js](storage.js)、[lock.js](lock.js)、[recovery.js](recovery.js)管理库、会话锁、恢复记录及核对流程。`library.json` 使用 `schemaVersion:1`、revision、prompts 与 settings，最多 80 条。持久内核锁不可用时应明确失败；保存检查原版本、原子替换后读回，冲突先核对磁盘。未知旧锁保留并核对其 owner，稳定锁文件禁止删除或替换。
- 异常退出恢复最近读回确认的 checkpoint。核对提交意图后保留历史备份；确认磁盘仍为原版或预期版才解锁下一次保存。其他写者已更新时，以恢复条目保留草稿。未确认的最后一次编辑可能丢失。用户数据目录和迁移操作见[数据目录、迁移和恢复](#数据目录迁移和恢复)。
- [正式备份格式](../../tests/custom-ui/codex-prompt-browser-compat.test.cjs)接受 v1/v2，导入上限 256 KiB，预览后追加，采用 NFC、CRLF 归一及 trim 构造去重键，保留存储正文原文。图片项降级为文字须确认。导出 v2，Browser 导入仍受其 8 KiB 库限额。用 `OPENDESK_BROWSER_MODEL` 指向 Browser 仓库 `projects/prompt-shortcuts/trusted/model.js` 可启用独立格式对照。
- 从仓库根运行 `node tests/custom-ui/tools/prompt-manager/serve.mjs 57869`，用[合成预览](http://127.0.0.1:57869/manager.html)检查界面（`?preview=empty` 为无数据）。非 App Mode 的 [presentation.js](presentation.js)可通过 `OPENDESK_PROMPT_MANAGER_CONFIG_URL=http://127.0.0.1:57869/presentation.json` 联调展示配置，使用隔离库运行 CLI。fixture 状态文件 `.runtime/tests/prompt-manager/fixture-mode` 可写入 `v2`、`invalid`、`timeout`、`untrusted` 或 `v1`，打开「预览选项 → 展示配置 → 检查更新」观察成功、缓存与拒绝回退。配置仅限允许的回环路径、带版本的展示数据；`notice:null` 可撤下公告。HTML 固定随包，更新需重打并核查资源摘要。测试工具与历史验收入口见[工具手册](../../tests/custom-ui/tools/prompt-manager/README.md)。
- [preview.js](preview.js)保留空操作组件演示。旧 CLI 的本地广告演示在 [message-demo.json](message-demo.json) 中默认关闭，手动开启时使用右下角和同包图片。普通操作提示使用右上角，退出时清理通知。

## 回归与取证

打包前从仓库根目录用 `git status --short -- apps/codex-prompt-shortcuts tests/custom-ui tests/app-package` 和 `git diff HEAD -- apps/codex-prompt-shortcuts` 核对候选。若修复或测试仅在工作区，单独从 HEAD 构建可能漏掉这些文件。逐项核对实际 ZIP 中的 `app-mode.js`、`tool.js` 和清单，版本号无法证明它们包含了修复。

每次交付快捷栏时，从**实际打包的源码根目录**运行 `node --test tests/custom-ui/prompt-shortcuts-menubar.test.cjs tests/app-package/prompt-shortcuts-menubar.test.cjs`。普通菜单用例在有无 Dock 重开能力两种情况下，从启动起记录显示请求，再触发第二实例的 `opendesk.open`，检查管理器、浮栏数量、可用按钮和前台变化。包测试检查入口、单实例和主窗口。兼容分支也要验证普通菜单，缺少独立菜单只影响对应专项。不要用主线绿灯放行另一个目录的 ZIP。

打包后、替换前，对可信本地 ZIP 运行 `/bin/bash tests/prompt-shortcuts-release/tools/menu/check-linked-zip.sh "$ZIP"`。[检查脚本](../../tests/prompt-shortcuts-release/tools/menu/check-linked-zip.sh)从归档中读取实际入口和脚本，使用当前仓库的用例，也能检查旧 Runtime 兼容包。核对输出的 SHA-256 和准备导入的文件，命令失败时保留现有安装。

包含本次 Codex 修复的主线与兼容包须在命令末尾加 `--codex`。它从 ZIP 提取 `insert.js`，同包运行填写、复制、保护和设置恢复回归，输出 `menu.tap` 与 `codex.tap`。本机验收另录 `click → target-start → paste-start/type-start → verified/input-settled`。常规 Codex 点击应使用刚核实的前台应用与精确窗口，避免每个阶段都用 `App.get` 遍历全部应用。定位慢时区分目标查验、AX 读回、剪贴板及提示延迟。异常时按[填写与复制回归排查](docs/continuous-write-release.zh-CN.md#填写与复制回归排查)确认真实结果。

[根目录约束](AGENTS.md#macos-菜单唤回)用于指导维护。测试失败时停止交付，核对实际分支和 ZIP 后修复重测。导入后按[安装后冒烟](INSTALL.zh-CN.md#安装后冒烟)验证注册、运行副本及两个菜单入口，尤其检查旧版兼容修复是否带回旧唤回逻辑。

快捷栏出现已填却报错、后续按钮失效或草稿与剪贴板均无变化时，按应用逐项定位首次失败，并在同一安装版本上复跑受影响应用及已通过的应用。 [排查顺序](docs/continuous-write-release.zh-CN.md#填写与复制回归排查) · [macOS 实窗回归](docs/continuous-write-tests.zh-CN.md#macos-实窗回归)

设置阶段先核对 Mac96 真实菜单加载，再进隔离 Codex 实点吸附栏词条。先做空稿、已有内容的追加或选区替换、真实失焦三例，再改变授权、跟随目标和浮栏位置重验可用点击及失效保护。管理器的窄短窗、恢复退出和备份随后执行。Mac4g 先核对该机新版和权限，再进入同一顺序。菜单 M、源码 D、受控替身和单屏、多屏均各用适用证据。 [实点步骤与反馈](docs/continuous-write-tests.zh-CN.md#实点词条与结果) · [版本、现场和已复验项](docs/continuous-write-tests.zh-CN.md#本阶段证据与待验项)

每次实点保存同次前后同框截图和连续窗口录屏，录制仅包含独立目标窗、快捷栏及其实际反馈。把点击时间对应到独立的窗口、编辑器、全文与 UTF-16 选区读回，核对事件归属及零发送。先检查历史素材是否覆盖同一动作的这段连续时序。旧试次可逐窗看草稿、浮栏和反馈，若缺同框和连续证据则登记缺项。用户看图和录像后判定视觉完成。 [画面范围与原图](docs/continuous-write-tests.zh-CN.md#本阶段证据与待验项)

共享 Mac 上的屏幕共享输入也会送达新建的测试窗口。正式点击前启用独立输入监听，把测试点击和 Runtime 键入与各自的事件来源关联。发现外部输入或目标稿变化时结束该试次，保留窗口，待桌面交接后新建空稿。 [桌面预检](docs/continuous-write-release.zh-CN.md#平台入口与无输入预检)

下表命令从仓库根目录执行。依据实际改动追加相应原生验证。文档改动可核对命令、链接、源码与 `git diff --check`。

| 改动 | 定向离线命令与现场验证 |
| --- | --- |
| 窗口识别、布局、拖动 | `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-targets.test.cjs`；变化涉及真实焦点、缩放或层级时补原生 runner。 |
| AX 查询、UI bridge 或 AppKit 层级 | `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/opendesk-window-layering.test.js`；真实焦点、层级和首击投递须有独立原生证据。 |
| 输入、编辑器引用、回读 | `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-insert.test.cjs`；真实输入及应用专属适配按基线复跑受影响的编号。 |
| 管理器、库、权限或生命周期 | `node --test tests/custom-ui/codex-prompt-shortcuts.test.cjs tests/custom-ui/codex-prompt-storage.test.cjs tests/custom-ui/prompt-manager-presentation.test.cjs`；再用对应入口查看实际窗口、退出保护与显式复制。 |
| 菜单兼容与包内容 | `node --test tests/app-lifecycle/product-app-controller.test.js tests/app-lifecycle/examples-menu-action.test.js`；Go 菜单兼容另跑 `go test ./pkg/appshell`，旧 ZIP 白名单/启动器另跑 `node --test tests/custom-ui/codex-prompt-external-package.test.cjs`。安装和更新使用实际菜单，再单列不同入口的加载身份。 |

原生焦点 runner 的 `--prepare` 与 `--live` 用法见[原生 runner 手册](../../tests/app-lifecycle/tools/configurable-tool-menu/README.md#prompt-toolbar-focus-and-window-order)。它在签名开发 Runtime 内直接创建 `hostManaged:true` 会话，由独立探针采集合成 AppKit 目标的原生 ID、位置、层级、焦点和全文。实际菜单安装、真实应用和连续写入用当前基线单独取证。使用合成草稿和独占桌面，先核对实际身份及权限；动作可能已发而结果未知时保留证据并停止。

跟随性能用同一单调时钟域的 App/JS 与独立窗口证据关联，参照[性能取证手册](../../tests/prompt-shortcuts-release/tools/window-follow/README.md)。候选、原始回执、实窗截图和脱敏结果归档到 `.runtime/`。报告分别登记代码、实际加载、功能及视觉。

### macOS 置顶闪烁验收

目标来自用户反馈：启动或激活 ChatGPT（Codex）桌面应用时，快捷栏稳定跟随实际前台窗口。复用当前栏的样式、位置规则和点击用途。实窗使用隔离词库和合成草稿，按原生窗口 ID、宿主 PID、屏上状态、层级、坐标和动作时间记录。截图检查图标、按钮和边界，连续采样核对显隐及层级。

| 独立评审项 | 分值 | 通过条件 |
| --- | ---: | --- |
| 窗口身份与焦点 | 30 | 自身 Runtime、当前浮栏及同宿主管理窗、通知均无法成为跟随或输入目标。前台证据来自目标 PID、可执行路径和 AX focused window。延迟或合并的提示须触发新读回。 |
| 启动、激活和连续可见性 | 30 | 真实 Codex 冷启动或首次打开窗口，以及至少 10 次离开后回到 Codex。每次确认显示后观察至少 2 秒，覆盖至少 10 秒的稳定前台和同窗点击。采样按目标窗口与浮栏的原生 ID 判断，最大间隔 50 ms。每次返回只显示一次，保持应有位置、透明度和层级。 |
| 切换及交互 | 20 | 离开目标、换同应用窗口或打开管理器时撤下旧帧。未重查的窗口不能收到输入。合成编辑器试次确认单击快捷词只写一次完整草稿，并保持浮栏可见；另有明确复制行为的实窗检查。 |
| 并发及回归 | 15 | 修前用确定性的时序用例复现显隐，修后通过。覆盖迟到查询、重复或合并提示、真实失活、窗口销毁和快捷栏遮挡。 |
| 可复现与可维护性 | 5 | 记录源码版本与哈希、已加载路径、Runtime 与 UI host 身份及签名；代码和维护说明明确哪些证据可以改变窗口绑定。 |

各项按可核验证据独立计分，公开扣分依据。错误窗口收到输入、稳定目标期间发生显隐循环、真实失焦后留下旧栏，或关键实窗用例缺证时均不能验收。最终评分须高于 95/100。

默认 macOS 跟随的原生失活或窗口销毁通知只要求重新读取焦点。窗口销毁通知没有原生窗口 ID，因此立即作废在途输入授权，保留当前帧直到精确读回判断它是否仍属于前台。进程失效、已确认失焦或换窗时撤下旧帧。对已经确认且未移动的帧，展示复核暂时超时交由前台守卫继续确认。只有实际发出的守卫查询可以计入超时，等待查询槽位释放不计入。

#### macOS 实窗取证步骤

1. **冻结候选并登记身份。** 从仓库根用 `shasum -a 256 "$zip"` 和 `unzip -tq "$zip"` 记录整包摘要与 CRC。逐个比较 ZIP 成员、展开载荷及实际 `-app` 目录的 SHA-256。从实际 OpenDesk 数据根解析 `linked-apps/entries.json` 里的当前安装记录。用 `ps -ww -axo pid,ppid,lstart,command` 核对主进程、helper 的 `-app` 参数和 UI host。用 `codesign --verify --strict "$bundleOrBinary"` 验证实际二进制，另记签名身份、Runtime 版本、Execution ID 和应用版本。隔离试用与正式菜单分别登记。 [安装、加载与资源核对](docs/continuous-write-release.zh-CN.md#先证明实际加载了哪个版本)
2. **核对原生窗口身份。** 在获准的独占桌面和空白测试窗中，由独立观察端记录 NSWorkspace 前台 Bundle ID、PID、启动时间和实际可执行路径。在读取 WindowServer 屏幕列表前后重读前台与 AX focused window。以 AX 窗口的 PID、原生 ID 或唯一匹配的坐标和大小绑定 WindowServer 记录。一对多、焦点变化或枚举失败记为不确定。为同应用两窗分别登记原生 ID。快捷栏以实际 UI host PID、启动时间及浮栏 CGWindowID 识别，记录层级、alpha、屏上状态、完整边界和同宿主其他可见栏。栏被重建时保留旧 ID 并记录新 ID，才可判断重复与残留。 [AX、WindowServer 核对示例](../../tests/app-lifecycle/tools/configurable-tool-menu/open-code-follow-samples.swift)
3. **截取同框实际画面。** 在 Antigravity 空白新会话打开侧栏，将窗口调到约 865 × 665 pt。在截图前后各读一条稳定窗口快照。获准屏幕录制后，从仓库根运行 `screencapture -x -R "$rect" "$run/antigravity-compact.png"`，其中 `rect` 是覆盖目标窗和整栏的屏幕矩形 `x,y,width,height`，`run` 是本轮在 `.runtime/tests/prompt-shortcuts-foreground/` 下的目录。使用屏幕区域截图，把实际层叠画面、首条建议、空输入区和常用按钮一起保留。先目视确认区域只包含无私人信息的目标测试窗和候选栏。其他应用、通知或私人内容进入区域时停止截图，记录阻塞。仅保留通过复核的图像作为可交付证据。另存窗口及浮栏的点坐标、屏幕缩放、截图区域和动作前后快照。先预检点击坐标归属，再物理点击「关闭建议」或另一安全控件。保留实际投递、焦点和空草稿的独立读回。 [桌面预检](docs/continuous-write-release.zh-CN.md#平台入口与无输入预检)
4. **连续记录切换和恢复。** 用单调主机 uptime 为动作发出和独立采样区间 `[t0,t1]` 打戳。采样覆盖动作前、动作期间和稳定之后，使用低于 50 ms 的名义间隔，并实际检查最长区间及相邻 `t0` 间隔。间隔超限、身份未定、采样器丢行或外部输入打断的试次保留原始记录并注明原因。首次正确帧是动作后第一次完整、稳定且坐标符合预期的观察区间。从该正确帧 `t1` 到最后一条连续正确样本 `t0` 计算稳定时长。验证每次返回至少 2 秒，另有连续至少 10 秒覆盖同窗点击的记录。换窗首个可见帧须与新 AX 窗口一致。失焦若仍采到旧栏则逐条登记，计时精度以采样区间为限。现有探针限定 OpenCode。测 Antigravity 与 Codex 前准备遵循同一证据格式、限定目标身份的采集入口。 [同域时间和离线归因](../../tests/prompt-shortcuts-release/tools/window-follow/README.md)
5. **分别验交互。** Finder、计算器、编辑器各自稳定前台时，先确认旧栏消失，再物理点击原坐标处的安全控件并查验当前应用确实收到事件。实测同应用双窗、移动、缩放、手动拖栏，保存拖动前后及正常退出重开后的坐标和隔离库偏移。真实 Codex 要覆盖冷启动或空白首窗和至少十次回切。合成草稿里实点一次词条，独立验证完整草稿只写一次、光标正确、零提交。另对显式复制保存剪贴板内容摘要和版本、草稿未变化及反馈的独立证据。无法使用授权入口或观察到外部输入时停在当前动作，记录受影响试次与未验项。 [实点、复制与写入读回](docs/continuous-write-release.zh-CN.md#填写与复制回归排查)

### 管理器浏览器预览验收

从仓库根运行 `node tests/custom-ui/tools/prompt-manager/serve.mjs 57869`，打开[有样例预览](http://127.0.0.1:57869/manager.html)或[空库预览](http://127.0.0.1:57869/manager.html?preview=empty)。展示配置位于「预览选项 → 展示配置」。用 `.runtime/tests/prompt-manager/fixture-mode` 的 `v1`、`v2`、`invalid`、`timeout` 和 `untrusted` 状态检验更新与失败回退。预览只使用合成数据。原生窗口单独验收。

验收目标为独立 UI 评审至少 **95/100**，并通过以下关键检查。

| 评分项 | 分值 | 关键检查 |
| --- | ---: | --- |
| 信息架构 | 25 | 首屏能创建和编辑词条。浏览器只展示预览相关设置，原生 App Mode 的自动化、备份与窗口动作从「设置」可达。 |
| 视觉与布局 | 25 | 检查 820×660、600×540、390×740、320×500 和短窗。常规尺寸分栏，窄窗上下排列。同组图标横排，底栏不挡操作。 |
| 操作与反馈 | 25 | 底栏只有「取消」和「保存」。新建、翻页、排序与删除后状态更新，切换带草稿的词条先确认，保存失败保留当前内容。 |
| 可访问性 | 15 | 图标有明确名称，关键控件至少 36px。检查键盘焦点、Tab、Shift+Tab、Escape 和浅色、深色下的文本对比度。 |
| 状态表达 | 10 | 覆盖有数据、空库、停用、未保存、保存错误、有多页和预览选项。 |

草稿静默丢失、原有设置入口缺失、键盘无法脱离弹窗，以及窄窗无法完成编辑均判为未通过。使用桥接替身验证原生界面状态时单独记录结果。


## 打包与发行

以下是 macOS 的打包入口。从仓库根目录运行脚本，产物落在 `.runtime/packages/prompt-shortcuts-macos.*/`。 [打包脚本](../../scripts/package_prompt_shortcuts_macos.sh)

| 用途 | 命令和包内容 |
| --- | --- |
| App Mode 菜单安装 | `/bin/bash scripts/package_prompt_shortcuts_macos.sh --linked-app`，得到版本化 ZIP，清单、脚本和资源按打包脚本白名单纳入并逐项核对。说明在仓库或交付消息提供。 |
| 共享 Runtime 的旧试用 | `/bin/bash scripts/package_prompt_shortcuts_macos.sh`，得到无版本后缀 ZIP，含 `launch.sh`。将[旧试用说明](docs/LEGACY-TRIAL.zh-CN.md)放在 ZIP 根目录的 `INSTALL.zh-CN.md`。 |

升级或发包前，记录源码与实际安装载荷的 SHA-256、Runtime/helper/UI host 路径和签名，核对匹配的安装入口。签名并公证的独立 Finder 方案另有冻结双候选、离线准入及前版回退要求，见[历史发行方案与状态](docs/HISTORY.zh-CN.md#外置试用与独立发行方案)。

需要复用本机 Finder 候选或评估独立发行时，见 [macOS Finder 独立包的启动、归档和验证](docs/FINDER-PACKAGE.zh-CN.md)。


### 小应用 Dock 入口（1.1.0-dock.4）

正式候选仍使用 `package_prompt_shortcuts_macos.sh --linked-app`。Runtime 2.22.0 的官方包内有受管 `Helpers/提示词快捷栏.app`，只由对应已安装 entry 的 menu parent + release lease 启动；其他小应用仍使用通用 helper。`automation.app.getCapabilities().dockReopen` 只表示该实际宿主能力，不由 Manifest 请求。原生冷启动不发手动意图，实际 Dock 重开以 `dock-reopen` 交给同一 Execution。菜单二次启动保持前台并恢复自动跟随。UI host 从外层产品查找，保持 agent 身份。

原生栏上限 82 个按钮。自动模式使用管理入口、80 词条和语音入口；手动模式把语音工具位换为隐藏按钮，并根据最小显示器高度分页，预留窗口装饰、菜单栏与 Dock 空间。分页只改变本次投影，不截断 80 条词库；前后页边界按钮禁用，重建按钮仍校验原投影绑定。组替换须通过既有原生投影，不能修改已挂载声明。安装与 A–I 验收记录见[本轮报告](../../docs/quality/prompt-shortcuts-linked-dock-2026-12-16.md)。
