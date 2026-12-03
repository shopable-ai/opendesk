# Screen Recorder 接续入口

## R1.5 macOS 功能收口（2026-12-03）

最新签名候选 candidate-r15-integrated-17 已通过无应用参数的 Launch Services 启动、签名、载荷检查、app validate 和 app doctor。常规区域实测有效数字写回、无效数字拒绝、Tab／Shift+Tab、方向键移动左边手柄、720p 预设及 Esc 回焦。区域自动停止和指定窗口 A 手停分别保存唯一原片，两份均完整解码并从结果界面打开自然播完。修复已以最小补丁合入当前 master 工作树。干净整屏、第二种显示条件、关 A 自动保存、全部正式功能和最终独立验收仍待通过。[候选 17 证据](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-17-的-launch-services-回归)

候选 17 后续补验了固定聚光灯、红色画笔和提词器覆盖选区时的原生排除，以及视频列表的真实搜索和精确原片播放。关闭指定 A 后等待 25 秒，画面仍显示录制中。单窗 ScreenCaptureKit 对照显示最小化和保留式关闭均可产生相同状态，候选的辅助功能权限仍需复查。双宽待命设置入口比预览宽 54／62 pt，两位独立 UI 暂评各 60/100。[实际批次和复审](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-17-的-launch-services-回归) · [UI 索引](../../.runtime/tests/screen-recorder/r15/ui-parity/INDEX.md)

候选 candidate-r15-integrated-15 修复提词器「从头播放」。候选 14 独立像素复审发现动作后仍显示第 04 行。候选 15 切换滚动动画名称，通过同一无应用参数 Launch Services 实窗确认第 01 行重新出现及随后继续滚动，重新跑过物理编辑、运行、暂停、继续、关闭和重开。严格签名、载荷及 221 项 Node 测试通过。候选 15 仍需整套同签名验收。[实窗及动作矩阵](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-15-的-launch-services-回归)

候选 15 另有提词浮层实际盖住 290×132 pt 专用选区的排除录制。同包原生回执确认控制台和浮层 ID，隔离配置中的十秒自动停后仅保存一份 580×264 H.264，287 帧全解码，物理点击「打开视频」后 QuickTime 播完精确原片。媒体与反方独立复审通过。浮层字号和速度，以及不支持排除的模式边界仍待实测。[排除、成片和播放](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-15-的-launch-services-回归)

同候选 15 的桌面点选 A 两次独立批次均验证手停、唯一成片全解码和精确原片自然播放。其中普通停止点击的批次在停止前只读确认控制台焦点，原片为 1070×824、9.498 秒、274 帧。较早的手停超时批保留为失败，退出控制台后才保存。仓库文档的开发直跑在 dist Runtime 2.8.0 核对了实际脚本快照和待命实窗。[指定窗口、开发入口及保留失败](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-15-的-launch-services-回归)

候选 15 同包区域复跑从界面配置十秒自动停，真实取消倒计时后重新录制，暂停标志在 294 帧均未出现。常规区域固定聚光及涂鸦合成取得新的实录。两份独立 UI 评分均为 58/100。双宽设置入口超差 54／62 pt，区域数字键未改变字段值。文字水印在物理点位核实焦点后重新发出 HID 键码，区域原片可见水印、286 帧全解码并从 UI 自然播完。图片水印仍待实测。完整资格待干净整屏、第二显示器、辅助功能与输入监控相关路径、实际设备及剩余正式功能。 [同候选资格和复审](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-15-的-launch-services-回归)

此前签名候选 candidate-r15-integrated-14 修复了提词器创建窗口失败。正式宿主要求拖动区域使用容器，旧浮层在正文提交后返回 INVALID_SPEC。真实 Runtime 对照证实修正后可以创建。无应用参数 Launch Services 实测 14 行物理输入、鼠标显示浮层、同一窗口 AX 暂停和继续、滚动像素、关闭和重开恢复。签名、完整载荷、app validate、app doctor 和 221 项 Node 测试通过。字号、速度、鼠标暂停点击及录制排除仍待验。候选 14 需重新取得整套同候选验收证据。[实际窗口和输入](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-14-的-launch-services-回归)

候选 12 单次定时区域录制已通过独立媒体和反方子场景复审。08:17 按计划开录，物理点击停止后只有一份 580×264 H.264，253 帧完整解码，QuickTime 打开精确原片并自然播至 9.065 秒。另一批在 08:29 到期前停用，跨过到期时刻未启动捕获或生成文件，随即从任务列表移除并退出。同签名候选另有一分钟时长物理键盘输入、到时开录并自动停止闭环。唯一 580×264 H.264 成片完整解码 1,692 帧，QuickTime 自然播完，媒体与反方独立复审通过。每天重复及跨系统状态恢复仍待实测。[定时及停用矩阵](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-12-的-launch-services-回归)

此前签名实测 candidate-r15-integrated-12。严格签名、载荷、app validate、app doctor 和 221 项录屏 Node 测试通过。无应用参数的 Launch Services 实窗在 860／580 pt 均显示「窗口 · MP4」，长中文标题完整保留于 AX。同包复跑选窗取消、A 被 B 遮挡、常规区域取消和重选、手停唯一成片、全量解码及精确原片自然播放。独立 UI 初评均为 56/100。整屏的获准干净布景、第二显示器、设置入口的正式对照、区域键盘及其余资格仍待验证。[候选、运行身份与批次](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-12-的-launch-services-回归)

候选 12 的桌面点选 A、物理手停、唯一成片全解码和精确原片自然播放已通过独立媒体复审。另一批点选后、开始前关闭 A，已确认提示重选且零媒体。双宽声音菜单已实测四种模式切换、顺序及唯一勾选。按键显示在输入监控未授权时禁用实际录制并可切换示例。独立 UI 补审 A 为 66/100，B 为 61/100。提词器编辑入口和 14 行物理键盘输入已实测。提交正文后编辑器仍然打开，原生窗口创建返回 INVALID_SPEC。实际音轨、按键叠层及提词器浮层仍待验证。[新增证据矩阵](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md#候选-12-的-launch-services-回归)

历史签名候选 candidate-r15-integrated-11，已通过签名、载荷、app validate、app doctor 和 220 项录屏 Node 测试。修复启动状态隐藏倒计时秒数的问题。无应用参数的 Launch Services 实窗已见「5 秒」，物理取消回待命且零文件。第二次录制物理暂停和继续，按十秒有效时长自动停止，唯一 580×264 成片，285 帧完整解码，暂停标记逐帧零命中，QuickTime 精确原片自然播放。批次、身份及其余硬门槛见 R1.5 主矩阵。

候选 11 另有指定 A 窗在 B 遮挡下手停、最小化后同一 A 恢复、录中关闭控制台、保存失败后再次录制、区域截图与单次定时录制，均保留真实批次证据。目标 A 关闭后未自动停，Finder 同一身份实读辅助功能未授权。独立 UI 研判为 55/100 与 63/100，双宽「录制设置」宽度超差，声音菜单 Escape 未通过。干净整屏、第二屏与混合缩放、正式规格剩余闭环和完整独立复审仍待验。现有 master 保留未提交进度。

历史签名候选 candidate-r15-integrated-10，已通过签名、载荷、app validate、app doctor 和 219 项录屏 Node 测试。修复了新建定时任务的空 ID 导致界面等待的问题。无应用参数的 Launch Services 实测三次到点启动区域录制。06:25 批通过物理手停保存唯一 580×264 H.264，ffprobe 9.808 秒、271 帧完整解码，点击「打开视频」后 QuickTime 从精确原片自然播到 9.862 秒。任务已消费，应用已正常退出。配置时长到达后自动停、取消和复启仍待验证。[签名候选与分批证据](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md)

历史候选 09 的 860 和 580 pt 待命实窗主要控件几何与预览差值在 1 pt 内，文字版「录制设置」单列。常规区域有鼠标手停、键盘手停、暂停排除、倒计时取消、自动停止、保存失败恢复及录制中关闭控制台保存证据。指定 A 窗在 B 遮挡下手停保存 1070×824 H.264 并完整解码和自然播放。另一批关闭 A 后 25 秒未自动保存，同入口 Bridge 读得辅助功能未授权。画笔、固定聚光灯、文字水印有实际合成原件。精确 Finder 目录、干净布景整屏、选窗生命周期、第二显示条件和两份正式 UI 评分仍待通过。

较早实测候选 `candidate-r15-integrated-06` 基于 master `066f379b`，包含 Runtime 2.9.0、Script App 0.10.0-dev 和固定 OpenScreen v2.4.0。严格签名、全载荷、无应用参数的 Launch Services 启动及同实例唤回已核验。常规区域手停、倒计时取消、暂停排除、自动停止、原片自然播放与独立媒体复审已通过。真实保存失败会显示可恢复的暂存片，恢复目录权限后可再次录制和保存。指定窗口截图已通过原始 PNG 打开验证。选窗搜索、取消和遮挡已实测，但目标关闭后未自动停止，退出时生成的成片完整解码且无黑尾。该次实际启动身份获准屏幕录制，辅助功能未授权。干净布景整屏、选窗生命周期、第二显示条件及完整同候选复审待验。[候选矩阵及原始证据](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md)

候选 06 的区域截图已核验 Retina 选区和 Preview 精确原件。文字水印已用物理开始和停录得到唯一 580×264 H.264，实际文字入片且全量解码。部分运输栏的 AXChildren 快照缺少 WebArea 子项，同窗点位命中仍返回命名停止按钮。区域键盘测试两批均未取得停止焦点。图片水印和文字水印片原片播放待验。固定聚光灯已在同一签名包完成设置、实际遮罩、手停和全量解码。摄像头设置识别到真实设备，授权和画中画待验。

候选 06 已验证视频列表搜索和精确原片播放、改名与删除的取消及确认。区域画笔已通过实窗绘制、撤销、清除、实际入片、全量解码和原片自然播放，独立媒体复审覆盖真末帧。该候选也验证了定时任务空态和区域任务草稿。

最终签名候选需在获准的非敏感场景重跑三种来源，检查首中尾、完整解码、原片播放和正常退出。区域 MP4 走 OpenScreen 裁切并核对控制窗排除。区域 MOV 使用系统备用路径，需给控制栏留出可见位置。Windows 另行真机验收。[三源取证步骤](../../.runtime/tests/screen-recorder/r15/closure-066f379b/finder-three-source.md)

## R1.3 引擎与早期验收记录

更新：2026-12-02。本合同采用 OpenScreen 原生引擎优先路线，保留 UI 直接复用要求、真实验收与系统录屏备用实现。此前合同见 Git 提交 3734ee1c5a8bf71361abf55904ffafcacc26d619，已有证据见 [R1.2-VERIFICATION.md](R1.2-VERIFICATION.md)，研究见 [RESEARCH.md](RESEARCH.md)。

当前控制台的三页设置和桌面点选验收见 [UI-QUALITY.md](UI-QUALITY.md#录制设置目标与验收)。以下 2026-12-02 记录中的菜单、下拉选窗和 AppKit 选择器描述对应当时版本。

## macOS 整屏、区域、选窗验收（2026-12-02）

### 接手续跑核对

现场验收因缺少可录制和展示的非敏感桌面时段而阻塞。并行录屏进程已退出，最后复查仍有其他可见窗口，见 `desktop-coordination.txt`。本轮 A/B 布景没有启动，待补的截图和成片见下表。接手时本地 `master` 为 `a37c695b`，远端 `master` 为 `cbbabe3b`。并行原型改动后，本地 HEAD 为 `18a12657`，远端最新实查为 `ce1c8386`，本地跟踪引用仍为 `cbbabe3b`，暂存区为空。本轮未编辑 `automation/region_selector_darwin.m` 或 `UI-QUALITY.md`。签名包使用的原生区域选择器源码与现场工作树一致。

| 检查 | 通过条件 | 本轮实测 | 证据 |
| --- | --- | --- | --- |
| 整屏 | 冻结基线和候选各录约 10 秒。参考图和成片前后帧均可确认菜单栏、状态图标、Dock、桌面图标、两扇非最大化窗口及 A 的计时变化。核对录制指示器排除 | 未验证 | 待存桌面参考图、Helper 请求和前后抽帧 |
| 区域 | 原生框选的 MOV 只有 A IN。逻辑选框按 `scene.json` 核对，建议的 290×132 点在 2× 时为 580×264 像素。取消后保留来源 | 未验证 | 待存选区、取消、录制状态截图及 MOV 抽帧 |
| 选窗 | AppKit 菜单可以辨认 A、B。MP4 仅含 WINDOW A 及两处 A 标记，取消保留来源。关闭 A 后再录提示重选且无新增成片 | 未验证 | 待存选择器、取消、失效提示和 MP4 抽帧 |
| 保存、播放与退出 | 三种模式均从应用开始、可见计时、正常停止、保存及播放。额外短录关闭窗口后仍保存，应用可打开视频和目录 | 未验证 | 待存停止回执、全量解码、播放与目录证据、进程退出记录 |
| 开发 CLI | 冻结基线、候选和已签名兼容宿主可启动并实录 | 签名、`app validate`、`app doctor`、辅助功能与屏幕录制只读预检通过。现场启动及录制未验证 | `current-cli-identity.txt`、`current-cli-permissions.json`、`baseline-*.json`、`candidate-*.json` |
| Finder / Launch Services | 当前独立签名包无参数加载正确的脚本，并从该身份保存及播放 | 候选包已签名。包内 CLI 的辅助功能、屏幕录制预检及 Helper 预检通过。Launch Services 实际身份、权限和实录未验证 | `finder/verify-signature.log`、`finder/frozen-payload-compare.txt`、`finder/cli-permissions.json`、`finder/cli-helper-permissions.json` |

签名包位于 `.runtime/screen-recorder/capture-scopes-20261202/finder/OpenDesk Screen Recorder.app`，Bundle ID 为 `com.opendesk.screen-recorder`，Runtime 2.7.1。首次构建从工作树带入了旧 Bridge，载荷核验发现后，从源码归档和冻结候选重建。最终包的 JavaScript 与冻结候选逐字节一致，重签后的 Bridge 和 Helper 保留冻结版 Mach-O UUID。58 项 JavaScript、16 项 Bridge 和 Python smoke 均通过，日志为 `current-node.log`、`current-bridge-tests.log`、`current-python-smoke.log`。

### 并行实测补证

已从 `.runtime/tests/screen-recorder/installed-desktop-FmacPA/` 对照两段真实 CLI 录制。两段日志使用的开发 Runtime 和 UI host 的 SHA-256 与本轮一致，JavaScript、Manifest、Bridge 和 Helper 逐字节匹配冻结候选。重新执行 SHA-256、ffprobe 和 FFmpeg 完整解码，检查 QuickTime 精确打开成片并播完的回执及 Runtime 正常退出。复查输出见本轮 `parallel-playback/`。

| 并行实测 | 已复查证据 | 本轮仍需验证 |
| --- | --- | --- |
| 整屏 MP4 | OpenScreen，显示器 ID 1，1670×1080，10.86 秒。正式工具栏完成录制与保存，并在 QuickTime 播完。原始证据在 `full-lr1ox6mp/` | 测试图案覆盖了桌面。仍需在带真实菜单栏、Dock、桌面图标及两扇测试窗口的同一桌面完成基线与候选前后帧比对，并核对录屏控件排除 |
| 区域 MOV | AppKit 选区回执为原点 (554, 349)、560×370 点。系统录制输出 1120×740 像素、11.18 秒。正式工具栏完成保存并在 QuickTime 播完。原始证据在 `record-tzvuf95e/` | 该场景使用合成色带。仍需从相同 A/B 桌面验证 `A IN` 入画以及 `A OUT`、`B OUT` 出画，复验取消保留已选区域 |

从仓库根目录运行下列命令。上一应用退出后再启动下一项。截图、成片和运行回执保存到本轮证据目录的各段子目录。

```bash
scope_root="$PWD/.runtime/screen-recorder/capture-scopes-20261202"
scope_scene="$(mktemp -d "$scope_root/live.XXXXXX")"
"$scope_root/scope-fixture" "$scope_scene" &
./dist/development/opendesk -app .runtime/screen-recorder/capture-scopes-20261202/baseline -console-mode script
./dist/development/opendesk -app .runtime/screen-recorder/capture-scopes-20261202/candidate -console-mode script
open "$PWD/.runtime/screen-recorder/capture-scopes-20261202/finder/OpenDesk Screen Recorder.app"
```

布景写出 `$scope_scene/scene.json`，窗口 A 在创建 `$scope_scene/close-a` 后关闭，创建 `$scope_scene/end-scene` 后整个布景退出。每次 CLI 正式取证可在启动命令末尾附加 `-log-dir "$scope_scene/candidate-runtime"`，基线用独立日志目录。每段保存后用 `python3 "$scope_root/collect-capture.py" "$scope_scene/candidate-runtime/stdout.log" 1 "$scope_scene/candidate-full"` 收集第一次停止回执、复制成片、计算 SHA-256、运行 ffprobe 和完整解码，并抽取 1、4、7 秒帧。后续各段按对应回执序号和证据目录执行。`verify-media.sh` 可直接接收已归档的 MP4 或 MOV。留证时记录后端进程参数和退出结果，关闭目标时比较录像目录前后的文件清单。

本轮证据目录为 `.runtime/screen-recorder/capture-scopes-20261202/`。开发态冻结了交接提交 `e6865d98` 的基线 JS，以及包含选窗实现的 `0.5.0-dev` 候选 JS 和 Bridge。两个源码包都通过 `app validate`、`app doctor`。实际拟用 Runtime 是 `dist/development/OpenDesk.app/Contents/MacOS/opendesk`（Runtime 2.7.0），配套 UI host 随包。Runtime、UI host、Bridge、Helper 签名校验通过，开发 CLI 预检的辅助功能、屏幕录制均已授权，Helper 的 `--screen-access-status` 返回 `granted:true`。显示器只读预检为 ID 1、1728×1117 点、3456×2234 模式像素、Retina 2×。路径、签名、SHA-256 和只读权限回执均在证据目录。并行任务期间更新了开发宿主，本目录另存首轮哈希并记录最新宿主；接续仍须核对。

| 模式 | 本轮状态 | 取证要点 |
| --- | --- | --- |
| 整屏 MP4 | 成片未验证 | 旧布景是覆盖整个显示器的置顶窗口，旧 MP4 的 4 秒抽帧见 `historical-full-4s.png`。基线请求使用真实 displayId，指定排除项只有录制指示器，OpenScreen 的 1920×1080 是等比输出上限。固定上游还会过滤 Notification Center 所属窗口，源码同时保留 Finder 桌面图标并使用包含菜单栏和 Dock 的 ScreenCaptureKit 显示器过滤器。需从无遮挡实际成片逐项核对。 |
| 区域 MOV | 成片未验证 | 继续使用 AppKit 选区和 macOS 系统录制。需在同一桌面对照边界内外标记、逻辑坐标和实际输出像素，实测取消后保留来源及正常停录。 |
| 选窗 MP4 | 实现及离线检查通过，真实窗口和成片未验证 | AppKit 提供原生下拉选窗，Bridge 开录前核对窗口 ID 与所属 PID，OpenScreen 使用 `desktopIndependentWindow` 采集。模拟验证取消保留来源和格式、失效后要求重选。Swift 测试验证不存在的窗口不会启动录制。 |

目前桌面仍有日常窗口，同机也有并行录屏验收，尚未取得可安全截图和录制的桌面时段。本轮未启动录屏小应用、抓取任何桌面画面或生成成片。Finder／Launch Services 实录权限未验证。并行打包任务对独立基线包取得无参数启动、载入和退出证据，见 `.runtime/screen-recorder/macos-delivery/launch-verified.txt`。这份回执对应基线包。离线日志包括 58 项 JS 用例、Swift Bridge 构建及 16 项协议用例、Python smoke，公开主 `dist` 及已安装主应用由其原任务保留。

### 当时候选的接续实录步骤

1. 等待空闲且无敏感内容的 macOS 桌面。退出应用全屏模式，菜单栏、状态图标和 Dock 保持可见，保留一个无敏感名称的真实桌面图标。从仓库根目录启动 `.runtime/screen-recorder/capture-scopes-20261202/scope-fixture`，唯一参数为本批次证据目录。它创建两扇非最大化测试窗口并更新时间标记，输出窗口 ID、Retina 参数和建议选区到 `scene.json`。设置整批 5 分钟单调时钟截止，预留正常停止和退出时间。
2. 在仓库根目录执行 `./dist/development/opendesk -app .runtime/screen-recorder/capture-scopes-20261202/baseline -console-mode script`，先验证基线整屏。开录前保存真实桌面参考图，录约 10 秒后用工具栏停止。保存请求中的 source 和排除 ID、实际加载脚本与 UI host PID。出现画面缺失才用同桌面做短系统录屏对照。
3. 正常退出。用同一开发 CLI 将 `-app` 指向同目录的 `candidate`，先核对 `payload.sha256` 和预检。三种模式各录约 10 秒。区域使用 `scene.json` 指定的逻辑选区，检查 A IN 入画，A OUT、B OUT 不入画，并从成片像素尺寸核对 Retina 比例。选窗通过 AppKit 选择 WINDOW A，检查两处 A 标记均可见，WINDOW B 和系统桌面元素均不入画。分别测试取消保留来源。创建证据目录中的 `close-a` 让布景程序关闭 A，再按录制，检查提示重选及无新增成片。
4. 用一次短重录覆盖录制中关闭保存，完成打开视频、播放和打开目录。每段保留停止回执和进程退出证据，复制成片到对应子目录，用 `verify-media.sh` 记录常规短录的 SHA-256、ffprobe、全量解码和抽帧。离开桌面前正常关闭本轮进程。若还要验收 Finder，使用当前源码的签名独立包，重新检查该 Launch Services 身份的屏幕录制权限、实际载入及操作行为。


## R1.3-A macOS 独立应用交付（2026-12-02）

以下命令从仓库根目录运行。需要完整 Xcode、Go 和仓库配置的 macOS 开发签名。首次构建时先克隆 OpenScreen。

```bash
git clone --branch v2.4.0 --single-branch https://github.com/getopenscreen/openscreen.git .runtime/screen-recorder/openscreen
```

构建 Bridge 与 Helper，再生成签名应用。Bridge 构建脚本会核对 v2.4.0 的固定提交及许可证。Go 未在 PATH 时，通过 `GO_BIN` 指定本机 Go 的绝对路径。

```bash
apps/screen-recorder/openscreen-bridge/build.sh
APP_MODE_PACKAGE="$PWD/apps/screen-recorder" MACOS_SIGNING_MODE=development ./scripts/build_macos_app.sh
```

本机产物为 `/Users/shopme/Documents/workspace/opendesk/.runtime/screen-recorder/macos-dist/OpenDesk Screen Recorder.app`。显示名为 **OpenDesk Screen Recorder**，Bundle ID 为 `com.opendesk.screen-recorder`，成片保存在 `~/Movies/OpenDesk Screen Recorder/`。

- **直接打开**。在仓库根目录运行 `open "$PWD/.runtime/screen-recorder/macos-dist/OpenDesk Screen Recorder.app"`，或者在 Finder 双击该包。
- **安装**。在 Finder 将整个 `OpenDesk Screen Recorder.app` 复制到个人的 `~/Applications/`（没有该目录时可先创建），然后双击该副本，或执行 `open "$HOME/Applications/OpenDesk Screen Recorder.app"`。更新前先关闭旧录屏窗口。
- **移除**。关闭录屏窗口后，在 Finder 将 `~/Applications/OpenDesk Screen Recorder.app` 移到废纸篓。录屏成片仍在自己的 Movies 目录里。
- **正式 OpenDesk**。默认构建仍产出 `dist/OpenDesk.app`，`dist/opendesk` 指向其中的 Runtime。`scripts/install_macos_app.sh` 继续安装 `/Applications/OpenDesk.app`，录屏包使用自己的安装方式。

### 本轮验收

- **包体和签名**。macOS 26.5.1 arm64、Go 1.25.13、Xcode 26.6。为避开并行修改，最终产物从基线 `e6865d985ec9d4280b9438b457a733f3892c2a24` 的源码归档构建，只带入本轮构建器改动。Runtime 2.7.0，录屏 Manifest 0.4.0-dev。AppMode 的八个文件与打包清单一致，包含固定 OpenScreen v2.4.0 Helper、Swift Bridge 和 MIT 许可证。核对了显示名、两个 Bundle ID、arm64、最低系统声明 13.0。严格签名验证以及包内 `app validate`、`app doctor` 通过，签名指定要求与旧候选相同。
- **安装、启动和移除**。用 `ditto` 复制到 `~/Applications` 并复验签名。无参数启动显示原生工具栏，执行快照与包内入口一致。按钮探针沿用了旧文案并超时。运行日志确认窗口可见，AX 关闭回执确认同一窗口正常关闭，执行结果为 `succeeded`。验收副本已移出 `~/Applications`，应用进程已退出。
- **正式产品隔离**。录屏构建拒绝 `dist/.`，官方安装器在隔离目标目录中拒绝录屏包。录屏包没有注册 `opendesk:` 或 `.odflow`；官方构建及已安装副本的身份、关键文件哈希和默认 CLI 链接前后一致。
- **未验项目**。本轮只做一次安装启动冒烟，未复验录屏授权、全屏或区域实录、长录、评分、Windows、Intel、最低 macOS 真机、Developer ID 或公证。旧候选的实录记录见下一节。构建及验收证据保存在 `.runtime/screen-recorder/macos-delivery/`。

## R1.3-A macOS arm64 核心闭环（旧候选，2026-12-02）

候选包为 Screen Recorder 0.3.1-dev、OpenDesk Runtime 2.6.1。真机使用已获准的内置 Color LCD（CGDisplayID 1）和专用合成动画。全屏用 OpenScreen v2.4.0，区域由现有 AppKit 选区和 macOS 系统录屏保存为 MOV。系统音频、麦克风和摄像头关闭。远程 App Automation 只读状态和结果。

### 停止修复和复验入口

- `/usr/sbin/screencapture` 收到管道 `q` 后 11 秒仍运行且无成片。向该进程发 SIGINT 后正常退出 0 并生成 MOV。单独发 SIGINT 的区域对照约 0.20 秒退出，`-V3` 定时和 SIGINT 全屏对照也正常退出并完整解码。记录见 `.runtime/screen-recorder/native-stop-cewisoxl/`。Runtime 现在向本次会话的子进程发 SIGINT，等待退出 0 后才验证输出。非零退出和残缺文件不会拿到 `finalized:true`。
- 实测包位于 `.runtime/screen-recorder/r13a/source/dist/OpenDesk.app`，由源码归档 `492fe28bde0b5ff1c3b6a2099eb445435d2406a1` 加本次停止修复、版本和打包清单构建。macOS 26.5.1 arm64、Go 1.25.13、Xcode 26.6。四个原生文件均为 arm64，Mach-O 最低目标和 App Info.plist 均为 13.0。严格开发签名、包内 `app validate` 和 `app doctor`、命令行启动身份的权限预检通过。包占用 63,796 KiB，AppMode 为 972 KiB，包含 8 个运行文件。构建、路径、架构、哈希、签名和权限检查记录在 `.runtime/screen-recorder/r13a/`。

  | 包内文件 | SHA-256 |
  |---|---|
  | Runtime | `4ce9faeeade53ed3ee3cc5c8bb02e0357dcb64104e792d18074aec6dc3583baa` |
  | UI host | `7fb7baac92d427b28ee6a30d6c78434774d966cd6609e104181bd4fa77d6fc1d` |
  | Swift Bridge | `3189e503e031a913e89a55d10caba69a5437995a4fac005ec921642dd40673c8` |
  | OpenScreen Helper（重签后） | `d3aa846cd3fbff9302870fa5138d7eb82595506d7b314438f1c628d039417c73` |
  | `native-app.js` | `562824f28acb29736f7f0547b641397c77e7d86b9175d923db1f8e2620c7516d` |

- 公开区域命令在隔离的候选源码根目录 `.runtime/screen-recorder/r13a/source/` 原样通过。主工作区 `dist/` 当前由其他任务使用。示例收据、选择坐标、进程和媒体记录在 `.runtime/screen-recorder/public-region-dgll096g/`。

  ```bash
  ./dist/opendesk -script examples/desktop/screen-record-region.js -console-mode script
  ```

### 成片与真机操作

路径从仓库根目录起算。各段均为单轨 H.264，FFmpeg `-xerror` 完整解码通过。应用保存均收到 `finalized:true`，录制中关闭时 Runtime 返回 0，各轮录制进程均已退出。

| 操作 | 探测时长和尺寸 | 成片路径 | SHA-256 |
|---|---|---|---|
| 公开示例区域停止 | 1.808 秒，1130×800 | `.runtime/screen-recorder/public-region-dgll096g/capture.mov` | `8a842785b049e63b778984bee92ff5157e85f4976d5410ad1c6b6accc8daef3f` |
| 全屏工具栏停止 | 10.325 秒，1670×1080 | `.runtime/screen-recorder/r13a/app-full-__a569mr/full/capture.mp4` | `eca1cb2ab318fa8186d2f9eb640209f6d98a12a53d5538d366abf690e7583b5e` |
| 同一实例全屏再录 | 9.800 秒，1670×1080 | `.runtime/screen-recorder/r13a/app-full-__a569mr/repeat/capture.mp4` | `861a787376ed8c6cb2efcf57fa5375e99024858fb7cadff996fe0c2f94920fba` |
| 独立调用同一 Helper | 9.700 秒，1670×1080 | `.runtime/screen-recorder/r13a/app-full-__a569mr/direct-helper/capture.mp4` | `8c3453535e4dc51e7d52d5b8ae09352e96e7b8738d9071258e5d6a588aebc300` |
| 全屏录制中关闭 | 9.928 秒，1670×1080 | `.runtime/screen-recorder/r13a/app-close-wcikegdd/full-close/capture.mp4` | `f2c76491d9f082b6b3e7206c9bd8ee576fb0b7f497ce0e6c9f775849989adc00` |
| 区域工具栏停止 | 9.363 秒，1130×800 | `.runtime/screen-recorder/r13a/app-region-fr30608u/region/capture.mov` | `03c045bddab31b6d93e2775f66a021207030fcb597439ad10451727939925ac5` |
| 同一实例区域再录并关闭 | 9.700 秒，1130×800 | `.runtime/screen-recorder/r13a/app-region-fr30608u/region-close/capture.mov` | `04b470916268719da7fbf6e58760697c9ffd34061dc937014657e11e67bf1dd7` |

- `report.json`、实际加载身份、命令、停止回执和进程采样与成片同目录或上一级。全屏两次共用 Runtime PID 18176，区域两次共用 PID 20802。全屏按钮停止至回执约 0.37 秒，关窗约 0.41 秒。区域两者约 0.18 和 0.27 秒。原生工具栏截图确认录制状态、计时和保存反馈可见，行内标签及按钮无裁切。
- 使用同一签名 Helper、同一输出尺寸和约 60 Hz 的合成动画，`ffprobe` 实测全屏 App 28.77 fps（297 帧），独立 Helper 28.66 fps（278 帧），同实例再录 28.98 fps（284 帧）。30 fps 是请求值。
- 工具栏打开了第二次全屏录制的原始 Movies 路径。QuickTime 首、中、尾采样实际播放，最后自然停在 9.91 秒。工具栏打开保存目录，经 Finder AX URL 确认。区域原始 MOV 在 QuickTime 播放首、中、尾并自然停在 9.363 秒。播放日志和截图在对应目录。
- Launch Services 以 `open -n` 无参数启动签名包，实际脚本快照与包内哈希一致。该启动身份提示需要屏幕录制权限，开始按钮禁用，窗口可正常关闭。证据 `.runtime/screen-recorder/r13a/desktop-launch/`。上述实录使用签名包内 Runtime 的命令行入口。无参数启动身份授权后的实录待验。
- 离线通过 29 项 JS、15 项 Swift Bridge、Python 协议和媒体验证，以及 Go 的录屏、AppMode payload 和版本源测试。权限拒绝和 Helper 异常退出用模拟协议及无桌面子进程验证。发布时用受限目录触发真实文件系统 EACCES，确认无成片误报、暂存文件仍在，并能原样恢复。物理磁盘写满尚未注入。记录见 `.runtime/screen-recorder/r13a/disk-fault.log`。
- 30 分钟耐久另排空闲时段。Windows、Intel、最低系统真机、Developer ID、公证、其他音视频能力和完整八项评分保留为后续验收。

## 历史恢复点

macOS arm64 Gate 1、2、3 的早期证据使用小应用 0.3.0-dev 的 `native-app.js`。以下保留历史现场和后续平台合同。

### 真机录屏测试时长

- 常规实录约 10 秒。开始、停止、关闭保存、合并、完整解码和播放器首尾检查使用短样本；合并优先复用已有测试视频。稳定性或性能需要观察趋势时，先采样 30–60 秒。
- 核心验收先覆盖全屏和区域录制、录制状态、正常停止与关闭保存、打开成片与目录、连续录制。如需超过 5 分钟验证资源增长、持续掉帧或长文件封装，另行安排空闲机时并明确时长和停止条件。核心验收完成后再考虑这类测试。
- 同一批自动化验收占用交互桌面的时间上限为 5 分钟，包含重试和媒体播放。确需连续观察时也必须在这 5 分钟内安排，并为保存和退出留出时间。启动前在测试驱动配置单调时钟截止时间；到时或收到中断，走正常停止和保存，核对录制进程退出并归还桌面。后续解码、日志分析和故障注入尽量脱离交互桌面执行。

### 原生 Helper 构建与独立录制

- 从正式仓库根目录执行 `python3 apps/screen-recorder/openscreen-smoke.py prepare`，使用干净的 OpenScreen v2.4.0 checkout，tag 与 HEAD 均为 `eb36b98b205b0b28e69935570f72267fd05b689c`，无子模块。实测环境为 macOS 26.5.1 arm64、Xcode 26.6 (17F113)、Swift 6.3.3、macOS SDK 26.5。
- Helper 为 `.runtime/screen-recorder/openscreen/electron/native/screencapturekit/.build/arm64-apple-macosx/release/openscreen-screencapturekit-helper`，630,896 字节，SHA-256 `ab399130f1f79ded30452c75390a0273925c3ef5a70a9aebf5294230494ad051`。Mach-O 最低部署 macOS 13.0，链接器 ad hoc 签名。31 条直接动态依赖均为系统或 Swift 库，包含 ScreenCaptureKit 和 AVFoundation。上游 MIT 许可证随应用内 Helper 暂存。
- 在用户明确授权的单台 Color LCD（CGDisplayID 1）上使用全屏合成动画，关闭系统音频、麦克风和摄像头，实跑 `python3 apps/screen-recorder/openscreen-smoke.py record --display-id 1 --confirm-safe-display`。收到首帧事件后发送 stdin `stop`，收到匹配路径的 `recording-stopped`，Helper 自然退出 0。录制时采样为 Python → 原生 Helper（PID 80292），退出后无录制子进程。首次试录中，进程检查曾把路径片段 `electron/native` 当成 Electron 进程，已改为检查可执行文件名并增加回归测试。
- `.runtime/screen-recorder/record-tdt8_5qw/capture.mp4` 为 231,089 字节、1114×720、H.264 单视频轨、10.125 秒、297 帧，平均 29.33 fps，Helper 报告 0 掉帧。SHA-256 `fb7d0537496cdc0d02931bf85a749561554987e366cc45932a9997ab7c8d1484`。FFmpeg `-xerror` 完整解码通过。QuickTime Player 10.5 对同一文件从 0 连续播放至 10.2216666667/10.2216666667，自然停在片尾。首、中、尾窗口截图均显示正确测试画面。原始 `report.json` 记录到媒体验证阶段，后续播放见同目录 `quicktime-playback.log` 和 `quicktime-verification.json`。
- 构建环境、日志、依赖与签名证据在 `.runtime/screen-recorder/prepare-nwte8kla/`。引擎收据在 `.runtime/screen-recorder/openscreen-prepared.json`。第一段成片目录还保留 `events.json`、`process-tree.json`、`post-exit.json`、`ffprobe.json` 和 QuickTime 截图。重跑时仍需核对实际显示器、准备非敏感画面并取得该显示器授权。

### 正式工具栏与停止保存

- 使用准备收据构建并暂存 app 内 Swift Bridge 与同哈希 Helper，命令见 [README.md](README.md)。通过 `./dist/opendesk -app apps/screen-recorder -console-mode script` 加载仓库脚本；实际 Runtime 2.7.0。AppKit 工具栏复用单行、40pt、暗色置顶、拖动、系统图标和分隔线。`mainId=screenRecorder` 真机探针验证展示、关闭、退出和第二次启动唤回同一窗口。原始例与探针窗口截图在 `.runtime/screen-recorder/fixture-Ldeu2y70/`，正式应用开始、记录、保存窗口在对应成片目录。
- UI 与本地脚本连接同一控制器源码。App Mode 加载包内模块，Swift Bridge 持有原生 Helper 的 stdin 和会话状态，匹配停止事件并验证 AVFoundation 轨道后再原子发布文件。若发布响应丢失，Bridge 根据文件身份核验重复请求；发布失败时，尚未移动的 MP4 留在私有暂存目录。App Automation 范围限当前实例的 metadata.read/content.read。开始和停止由本地可见且获得授权的入口触发。
- 正常按工具栏停止得到 322,888 字节、1670×1080 单轨 H.264，AVFoundation 10.887 秒，SHA-256 `5a1208eebf125aa703f329779f1765eac6a11170d33139653def0ad88099cbdd`。完整解码通过，QuickTime 打开用户 Movies 中的实际文件，自然播至 10.8866666667/10.8866666667，首、中、尾为正确合成画面，抽看画面中未出现录制工具栏。证据 `.runtime/screen-recorder/product-stop-av1t8d4x/`。
- 录制中关闭主窗口经退出守卫完成停止和保存，应用正常退出。成片 1,834,316 字节、1670×1080 单轨 H.264，AVFoundation 61.280 秒，SHA-256 `409fd6527a6e58fc2e36d9ca43662748dd2ade56483a08a93b95764344649f30`，FFmpeg 完整解码通过，结束后无 Bridge 或 Helper 残留。证据 `.runtime/screen-recorder/product-close-k02e1sjf/`、`.runtime/screen-recorder/product-close-v2-log/`。
- 61 秒的 91 次录制采样中，Bridge/Helper 的峰值 RSS 分别为 8,688/41,744 KiB，`ps` 的 CPU% 中位数分别为 0.1%/1.8%。该合成画面的 MP4 平均 11.21 fps，约 240 kbps，Helper 报告 0 掉帧。30 fps 为请求配置，实际帧率以各输出的 `ffprobe.json` 为准。
- 逻辑测试 29 项、Swift Bridge 离线测试 15 项、Python 录制驱动协议与媒体测试均通过，`app validate` 和 `app doctor` 通过。覆盖停止或发布响应丢失、目标文件冲突以及发布后目标被替换。公开的 `floating-toolbar-controls.js` 和 `recording-console-simple.js` 已打开真实窗口并正常关闭。
- 原主窗口的宿主退出策略可能取消慢速成片，应用改为识别原生按钮隐藏窗口，由录屏控制器完成停止和保存后主动退出。将本轮 Helper 暂停调度 3.107 秒模拟慢速结束，恢复后收到正常停止的 7.897 秒成片并完整解码，无录屏进程残留。证据 `.runtime/screen-recorder/product-delay-close-dzld493_/`。
- 首次长录的测试驱动在约 18 分钟时收到中断，经工具栏正常停止得到 1097.808 秒的 MP4，FFmpeg 完整解码通过。证据 `.runtime/screen-recorder/product-close-yneh4aq7/`。
- 另一次用户暂停得到 90.260 秒的 MP4。接续后首次预检拦截了输入法浮窗，采集尚未开始。随后一轮在第 335.572 秒因测试校验器拦截工具栏自己的提示窗，经正常停止保存。分别见 `product-close-l90qr2r0/`、`product-endurance-x0JtRv/`、`product-endurance-ffH0q6/`。这些运行保留为历史证据，后续按本节上方的真机录屏测试时长执行。
- 最后一轮长录因测试驱动检测到控制中心窗口而收尾。应用回执为 `finalized:true`，脚本正常退出，驱动、Runtime、UI host 和 Bridge 采样 PID 已退出，Helper 无残留，输入法已恢复。成片 `.runtime/screen-recorder/product-endurance-3PpoKW/capture.mp4` 为 1,181.068 秒、1670×1080、36,027,045 字节，SHA-256 `21f09d987899bf5be9a062d4bdb765b87c5375b57d9fe3fe5330370b56e76422`。本轮补验 FFmpeg 完整解码和 AVPlayer 从末尾前 2 秒自然播放到 1,181.181667 秒，见 `.runtime/screen-recorder/r13a/previous-endurance-decode.exit` 和 `.runtime/screen-recorder/r13a/historical-playback/avplayer-tail.log`。

### macOS 独立包开发签名验收

- 从源码提交 `5c039b47b13a41907a25cd4800c026f30587a4d6` 的归档构建。宿主、UI host、Bridge 和 Helper 均为 arm64。Runtime 2.6.0，Script App 0.3.0-dev，应用身份 `com.opendesk.screen-recorder`。产物为 `.runtime/screen-recorder/macos-stage-r13a/dist/OpenDesk.app`，磁盘占用 63,988 KiB，其中 AppMode payload 为 1,132 KiB，Bridge、Helper 和 MIT 许可证共 936 KiB。
- 沿用仓库稳定开发证书，完整签名校验、打包后的 App Mode validate/doctor 及 CLI 权限预检通过。产物与签名后的哈希见同目录 `build.log`、`signature.log`、`architecture.txt` 和 `payload.sha256`。Finder 启动、Developer ID、公证、最低系统和 Intel 均有独立验收项。
- 同一源码在 Apple Silicon 主机交叉构建了 x86_64 Bridge 和上游 Helper，随后与 x86_64 Runtime/UI host 一起构建为开发签名包，严格签名校验通过。证据在 `.runtime/screen-recorder/macos-intel-compile/`。SDK 构建记录声明 Bridge/Helper 最低目标为 macOS 13.0，Intel 真机和最低系统真机仍待验。
- 该次取证使用隔离源码归档、Go 1.25.13、arm64 和该归档的 Runtime 版本。构建时会重签包内 Mach-O，签名后的文件哈希独立于原始 Helper 收据。当前构建命令见顶部独立应用交付。

### 仍需独立验收

- 修复前公开示例的区域停止 `TIMEOUT` 证据在 `.runtime/runs/direct-20261202-131140-898000/`，本轮结果见顶部核心闭环。上游窗口、系统声音、麦克风、摄像头和暂停尚无产品证据。
- Windows 的当前交叉构建见下方 R1.2 差异接续。正式签名分发包、最低系统真机、其他架构、GPU 与备用实现对照性能、真机拒绝权限及磁盘故障分别验收。
- 初次 Windows 构建探测见 `.runtime/screen-recorder/windows-runtime-cross/build.log`。后续在 Runtime 2.7.1 修复了 browserbridge 返回值，使用启用 CGO 的 LLVM-MinGW 完成 x64 Runtime 交叉编译。OpenScreen WGC 的上游构建依赖 MSVC、Windows SDK、C++/WinRT、CMake 和 Ninja。本机未提供该构建环境。

## 原始产品目标（不得漂移）

在 apps/screen-recorder/ 研发轻量、可商用评估的 macOS/Windows 独立录屏小应用。以成熟开源录屏引擎承担采集、音视频编码、复用与文件结束写入；OpenDesk 复用既有小应用宿主、原生 FloatingWindow 控件、区域选择和自动化能力，仅编写必要的产品业务及薄适配层。人、AI、脚本共享业务接口，不默认安装完整 OpenScreen / Electron / Chromium，不自研完整采集编码框架，不混入自动化操作 Recorder 业务。

## 固定基线与已完成成果（不要重复）

- 先查最新 master、AGENTS.md、workflows/script-app-packaging/skills/build-script-app/SKILL.md、本 NEXT.md 和现有目录；保护本地未提交和远端并行改动。
- R1 的完整 OpenScreen CLI 适配代码保留（app-mode.mjs/core.mjs/runtime.mjs/record.mjs），R1.2 的 macOS 系统 screencapture 适配保留（native-core.mjs/native-runtime.mjs 等）。旧版 5 项、原生版 20 项逻辑测试在独立 JS 环境通过，并非本机 node --test 或真实录屏验证。
- 原基线的 native-app.mjs 使用 HTML/CSS 工具栏；本轮已经以原生工具栏替换；以下历史数据仅为基线。64,573 bytes 仅是 87e3b18c2 快照的增量源码 ZIP STORE，不包括引擎、宿主和媒体。
- 上一轮已审计 OpenScreen v2.4.0 的 Swift / C++ native helper、MIT 根许可证、构建和 stdin 控制协议，不重新做市场搜索或复制 Electron UI。固定上游：https://github.com/getopenscreen/openscreen ，tag v2.4.0，commit eb36b98b205b0b28e69935570f72267fd05b689c（GitHub tag ref 已核实）。正式使用时核查 tag/commit、子模块及具体依赖许可证；不得把源码可编译路径说成实际构建通过。

## 首次执行：安装、编译、直接使用（先做这件事）

**引擎。** OpenScreen v2.4.0 独立原生录屏 Helper。macOS 使用 Swift + Apple ScreenCaptureKit + AVAssetWriter（H.264/MP4）；Windows 使用 C++20 + WGC/DXGI + Media Foundation。macOS arm64 的独立录制已验证。Windows 待构建和真机验证。

**macOS 最短路径：** macOS 13+，准备 Git、完整 Xcode 和满足源码要求的当前 SDK/Swift 工具链；ScreenCaptureKit/AVFoundation 已随 Apple SDK 提供，不单独安装第三方框架，不运行 npm install。先执行 sw_vers、uname -m、xcodebuild -version、swift --version、xcrun --sdk macosx --show-sdk-version；工具或权限缺失时按实际原因安装/引导授权，不擅自 sudo 或接受系统许可。

从 OpenDesk 仓库根目录执行以下候选命令；若 checkout 已存在，核对其 commit 并复用，不覆盖文件：

```bash
mkdir -p .runtime/screen-recorder
git clone --branch v2.4.0 --single-branch https://github.com/getopenscreen/openscreen.git .runtime/screen-recorder/openscreen
git -C .runtime/screen-recorder/openscreen rev-parse HEAD
```

确认输出为 eb36b98b205b0b28e69935570f72267fd05b689c，再执行：

```bash
PKG="$PWD/.runtime/screen-recorder/openscreen/electron/native/screencapturekit"
swift build --package-path "$PKG" -c release --product openscreen-screencapturekit-helper
HELPER="$(swift build --package-path "$PKG" -c release --show-bin-path)/openscreen-screencapturekit-helper"
"$HELPER" --screen-access-status
```

上述手动命令与 `prepare` 使用同一 SwiftPM product 和屏幕权限 flag；本轮证据由 `prepare` 生成。权限不足时由用户在实际 macOS 执行身份下授权并重启探测。

**第一次实际调用：** helper 只接收一个 JSON argv；从 ScreenCaptureRecorder.swift 的 RecordingRequest 构建配置，包括 source.type=display、source.sourceId、实际 UInt32 displayId、video.fps/width/height/hideSystemCursor、audio.system.enabled、audio.microphone.enabled/gain、webcam.enabled/width/height/fps、cursor.mode、outputs.screenPath。sourceId/cursor.mode 等取实际上游调用契约，勿猜测；可通过 swift -e 'import CoreGraphics; print(CGMainDisplayID())' 发现当前主屏 ID，但仍须确认目标授权。第一次只录屏、禁用所有音源/摄像头，使用专用非敏感画面与新建唯一输出路径（上游会尝试删除已有目标文件）。

编写并真正执行一个最小 Python subprocess.Popen 或等价测试驱动，直接以参数数组启动 helper，stdin/stdout/stderr 使用 pipe，持续消费输出并保留 stdin。收到 recording-started 后录制约10秒，再发送 stop 加换行并 flush；等待 recording-stopped 且路径匹配、无 error/writer-failed、进程退出、MP4 实际解码及首尾播放通过。禁止一启动就关闭 stdin：Mac helper 的 EOF 路径不等价于显式 stop/finalize。仅有 exit 0 也不能证明成片成功。Python/FFmpeg 仅用于开发验收，非最终运行依赖。把最小驱动与复现命令放入本应用目录；先解决这一个真实 Demo，才进入下面的 Gate 2–4。

**Windows 准备：** Visual Studio Build Tools（Desktop development with C++、Windows SDK）、CMake >=3.20、Ninja，固定 checkout 同上。在对应目标架构的 MSVC Developer Command Prompt 内，优先直接 CMake 构建 wgc-capture target：

```powershell
cmake -S electron/native/wgc-capture -B build/wgc -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build/wgc --target wgc-capture
```

以上从上游源码根目录执行；如实际 SDK/架构环境需要上游构建脚本，使用 node scripts/build-windows-wgc-helper.mjs（Node 仅构建时使用）。实际配置依据 src/main.cpp parseConfig；保持 stdin，等待 started，再发送 stop。无 Windows 真机记 NOT RUN，不阻塞 macOS 首次 Demo。

**首次完成标准：** 取得一个独立可执行录屏 helper、真实录屏视频、正常停止和播放证据、依赖/进程树检查。没有这些证据，不继续 UI 美化或深度功能研发，不宣称引擎可用。

## Gate 1（P0）：只验证开源引擎，不先开发 UI

1. 在 .runtime/screen-recorder/ 下隔离临时上游 checkout/build/test；不改原项目，不下载来源不明的二进制。使用固定提交的实际源码与原生构建入口：
   - macOS: electron/native/screencapturekit/Package.swift、Sources/OpenScreenScreenCaptureKitHelper/、Sources/OpenScreenCaptureCore/、scripts/build-macos-screencapturekit-helper.mjs。
   - Windows: electron/native/wgc-capture/CMakeLists.txt、src/main.cpp、wgc_session/mf_encoder/WASAPI 等源码及 scripts/build-windows-wgc-helper.mjs。
   - 优先 SwiftPM/Xcode、CMake/MSVC/Ninja 独立原生构建；脚本中的 Node 仅允许作为构建/测试工具，不成为最终录屏运行依赖。保留实际需要的最小源码、依赖、许可和 NOTICE；不要盲目复制两个目录或整个 Electron 仓库。
2. 读实际配置 JSON、argv、stdout/stderr、ready/started/error/stopped 事件及 stdin pause/resume/stop/EOF 协议；编写可重复、可停止、有超时和清理的本地测试驱动，保持 stdin 打开直至显式停止；不猜测 flags/schema，不以 kill 冒充成功停止。
3. 先在当前 macOS 真机，专用非敏感画面和明确授权下，分别验证独立引擎启动、10 秒录制、手动停止、真实 MP4（或实际输出的媒体容器）。实际用系统播放器检查首尾，ffprobe 核对时长/轨道/尺寸/帧率/编码，FFmpeg 全程解码，SHA-256，核查无 Electron 进程、动态链接依赖和录制结束无残留。FFmpeg 仅作验收工具。若引擎输出多个独立音视频文件，按上游真实契约验证，不伪造已合成 MP4。
4. 验证全屏、区域能力（包括是否需裁剪/上游后处理）、窗口、系统音频、麦克风、暂停、硬件编码、权限归属、不同架构与最低系统版本，以能力表区分 supported/verified/unsupported。MVP 以屏幕视频正常开始/停止/保存为硬门槛，不因附加能力未实现重写引擎；没有 Windows 真机时 Windows 标 NOT RUN。
5. 记录独立 helper 实际字节数、依赖和分发许可。只有实际无 Electron 运行及完整成片通过后才判定该平台引擎 GO。构建失败、缺 Xcode/Windows/权限、协议不兼容分别记录；优先修复可解决的构建问题。不能解决时停止集成，给出具体 blocker；系统 screencapture 只作对照/备用，不能算开源引擎成功。若确证 OpenScreen helper 不适合，才对 OBS libobs 等候选做针对性证据评估，审查商业分发许可证；不默认全盘转自研。

## Gate 2：现有 OpenDesk 接入能力（仅 Gate 1 对应平台通过后）

- 保持 native-core.mjs 统一 start/status/stop/result 会话、授权、可见状态、互斥、失败隔离与输出验证。用产品适配器包装真实引擎协议，尽量保持调用方兼容；现有原生 MOV 后端保留为显式备用，不静默回退。
- 已知 Command.run() 不支持持续交互 stdin/长驻进程 handle，必须先读 docs/api/command.md、docs/api/native-extension.md 及实际相关实现，验证已有能力是否能安全管理同一子进程会话。测试驱动成功不代表 App Mode 接入成功。不猜测 detached、stdin streaming、远程接口，不用杀进程当正常 stop。
- 若现有能力不足，先证明缺口，再选择最小应用内原生适配（例如受控本地 IPC broker 或现有 native extension 机制，经实证后选择）；严格关联 session/进程、限制本机授权、处理 EOF/超时/崩溃/quit 与成片 finalize，不提前创造通用 Runtime 或公共协议。只有独立适配无法满足生命周期时才提出最小宿主改动并测试。
- 本地脚本/人工 UI 共享业务实现；远程 MCP 仅在正式采集授权与同一 session 路径存在后开放 start/stop，现有 metadata.read/content.read/config.write 不得冒充采集授权。保持可见录制状态，不能隐蔽采集。

## Gate 3：直接复用原生 UI（引擎通过后）

先运行 examples/desktop/screen-record-region.js、examples/custom-ui/recording-console-simple.js、examples/custom-ui/floating-toolbar-controls.js；查看 apps/opendesk/recorder/controller.js、controller-core.js、docs/assets/readme/recording-console-toolbar.png，并搜索已有其他视频录屏例子。前者的 AppKit 选区可复用（须核对引擎坐标/显示器 ID）；后者是真正的原生 FloatingWindow 图标、布局、状态逻辑来源，不是视频录制业务来源。

优先直接复用 FloatingWindow 的单行、40pt、dark、置顶、拖动、间距、分隔线、addButton/addLabel/updateButton；play.fill、stop.fill、viewfinder、folder.fill 等从实际注册表选取，只增加必要的全屏/区域、计时、设置、输出按钮。禁止 HTML/CSS 重画原生工具栏、emoji 模拟图标、添加大控制台、修改原示例或移植自动化 Recorder 的 action/replay/generation 业务。

源码基线 87e3b18c2 已核对 automation/floating_window.go:813–883 的 show() 调用 appWindowSpec/session.Create/Show/mainWindowReady，automation/custom_ui.go:669–678 按 window.mainId 设置 AppOwned/AppCloseBehavior。先以最小 native toolbar 真机证明 App Mode mainId=screenRecorder、显示/关闭/唤回/退出生命周期，再用正式 native-app.js 替换原 HTML 入口。保留已有业务逻辑，必要时仅修真正的宿主缺陷。不用源码支持替代实窗验收。

## Gate 4：真实产品验收与量化（不提前扩功能）

- 同一实际 Runtime/host 进行权限预检、app validate/doctor、-app、node --test；原例与新应用截图对照，明确复用控件及视觉验收。只有明确授权的非敏感录制场景才运行。
- 分平台用约 10 秒的实际录制验证全屏/区域、手动停止、计时、保存、打开视频/目录、退出、重复录制、权限拒绝、异常、磁盘错误、工具栏入画、音视频完整性、进程残留。未支持能力禁用说明，不伪造。
- 同等条件比较原生备用引擎与 OpenScreen helper，记录包体积（源码 ZIP、helper ZIP、完整独立包分开）、真实安装磁盘、空闲/录制进程树 RSS、CPU/GPU、启动/停止耗时、真实帧率、码率、文件时长和完整性。小应用源码 ZIP <=1 MB、每平台 helper 增量 ZIP <=20 MB 是研究目标，不是硬凑结论；完整宿主另计。
- 分别核对 macOS/Windows 真实运行、许可/SBOM/签名/分发。先确保 macOS 当前机最小闭环，Windows 使用可用真机独立推进，不把 cross-build 当 live。
- 真机证据保留 .runtime/（不将用户录屏、隐私截图放进 Git）；正式源码、测试、研究更新、脱敏证据索引、构建复现说明写入 apps/screen-recorder/ 和既有测试目录。外部引擎源码放置/固定版本、构建方式与许可证根据实际集成决策在本应用内明确，不创建第二个正式应用目录。未通过 gate 时更新本 NEXT.md 记录精确恢复点，不添加平行入口。

## 最终验收及交付

报告每个平台实际引擎名称、上游 commit、构建命令、二进制路径/哈希、进程树、真实成片路径/哈希/播放结果、原例和新 UI 证据、代码修改及提交 SHA、性能表、许可、实际 PASS/FAIL/BLOCKED/NOT RUN。分别说明哪些是自研薄适配、哪些是已有 OpenDesk、哪些是复用开源代码。独立分项100分制（引擎可用性、复用程度、生命周期、UI、跨平台、性能、AI授权、分发），综合算术平均，95+ 为证据化目标，非预先承诺。没有真机证据不得计为通过。当前外部执行曾因 Mac96 SSE 429、CodexPro 连接失败而未运行，下一轮先重新确认可用环境。


## R1.2 UI 差异接续（2026-12-02）

- 历史托盘默认、展开和工作台已实拍，原始 PNG 匹配。正式交互原型的 47 项浏览器检查、原生 UI 的 54 项 JS 回归及 macOS arm64 待命实窗通过。窄窗口的区域错误提示及字段焦点、摄像头开关的稳定无障碍名称已复验。正式 App 使用可收起的待命面板与紧凑的原生录制栏。评分、样本和证据路径见 [UI-AUDIT.md](prototype/UI-AUDIT.md#r12-增量验收2026-12-02)。
- 接下来用待验的实际候选、明确获准的目标屏幕和无隐私合成画面短录全屏 MP4 及区域 MOV。实测录制开始后只保留紧凑栏、正常停止、保存后待命面板恢复、录制中退出、同实例再录。核对各段完整解码与首尾播放、录制进程退出、CPU、RSS、磁盘占用，记录实际 Runtime、UI host、脚本和 Helper 哈希。保留已完成的旧候选引擎与成片证据。
- Windows x64 已从 `2bfae898` 归档产出 Runtime 控制台与桌面 PE，并用 .NET 8.0.428 单独交叉发布 UI host。哈希、PE 子系统和 WebView2 依赖核对见 `.runtime/tests/screen-recorder-ui/r12/windows-followup/`。`wgc-upstream/helpers/` 含从 OpenScreen v2.4.0 官方 x64 发布包提取的 WGC Helper、cursor sampler 和 MIT 许可证。首次在 x64 Windows 使用前核对 `wgc-upstream/helpers-provenance.txt`；获得明确录屏授权并核对无隐私画面后，验证独立 Helper 的启动、正常停止、成片和完整解码。本地从源码构建另见上面的 Windows 准备。独立引擎通过后接入 Windows 业务适配，运行仓库正式便携包构建与预检，再验收原生界面和真实录屏。补齐原生键盘、多缩放和读屏证据后重评八项分数及算术均分。


## R1.3 合流验收（2026-12-02）

- 正式原型已合入 R1.3-A 全屏镂空选区和单行录制栏。181 项 Chromium 断言、47 张截图、实际 200% 标签缩放及当前载荷的 ego 复验通过。证据索引、评分与后续缺口见 [UI-AUDIT.md](prototype/UI-AUDIT.md#r13-a-桌面选区合并复验) 和 [NEXT-UI.md](prototype/NEXT-UI.md)。
- Runtime 2.7.1 的独立签名候选已用 Launch Services 无参数启动并核对实际脚本。该应用的录屏权限在实窗被禁用，TCC 将拒绝归到 com.opendesk.screen-recorder。同包 CLI 的通过回执归到 com.openai.codex。启动、权限归属和退出证据见 .runtime/tests/screen-recorder/installed-desktop-FmacPA/finder-entry-diwdfqhk/。需要在 Finder 启动身份取得权限后复查，再做 A/B 取景和保存播放验收。
- 签名开发候选的原生录制栏实窗已复核拖动、置顶和控制台收起再展开，证据见 .runtime/tests/screen-recorder/installed-desktop-FmacPA/placement-tdwz17hs/。下一次实录仍需明确授权并确认可采集且无敏感内容的 A/B 桌面。Windows 继续按上文的独立 WGC Helper、业务适配及可携带包顺序验收。

### macOS 整屏漏画面核查

用户报告的原成片、启动入口、构建、录制模式和具体系统窗口尚未取得。已有录制验证了签名开发 CLI 的显示器 ID 1 和正常停录。录前参考图与 MP4 的首、中、尾帧显示，置顶测试窗及边缘遮挡层占据整个画面，普通菜单栏、状态图标、Dock、桌面图标和其他窗口均无可比样本。橙色系统指示点在参考图和 MP4 中可见，OpenDesk 浮动录制栏未入片。区域 MOV 来自另一布景和采集模式。

| 旧成片 | 离线复核 | 历史桌面回执 |
| --- | --- | --- |
| 整屏 MP4 | 1670×1080、10.858 秒、296 帧，SHA-256 与归档一致，全量解码通过 | 保存回执目标为显示器 ID 1。QuickTime 打开相同文件并播完，录制子进程与 Runtime 正常退出 |
| 区域 MOV | 1120×740、11.183 秒、623 帧，SHA-256 与归档一致，全量解码通过 | 保存回执目标为 560×370 点的区域。QuickTime 打开相同文件并播完，录制子进程与 Runtime 正常退出 |

复核证据在 `.runtime/tests/screen-recorder/macos-display-audit-kjcj54jn/`，含探测结果、媒体哈希、首中尾帧和旧参考图对照。原成片、停止回执、QuickTime 日志和运行身份见 `.runtime/tests/screen-recorder/installed-desktop-FmacPA/` 下的 `full-lr1ox6mp/`、`record-tzvuf95e/` 和 `finder-entry-diwdfqhk/`。开发实录载入的是 Runtime 2.7.0、配套 UI host 及冻结候选的 `native-app.js`、Bridge 和 OpenScreen v2.4.0 Helper。冻结基线与候选使用同一 Helper，SHA-256 为 `25420953b246c03a1b9e2dad916b088795bc662d2a1156e4b3bc1fad3c618f6a`。独立签名包的 Finder 启动与运行身份已经核验，录屏权限仍由 TCC 对 `com.opendesk.screen-recorder` 判为拒绝。同包 CLI 的通过回执归到 `com.openai.codex`。

整屏入口按 Core Graphics 的显示器 ID 发出 `type: 'display'`，只请求排除 OpenDesk 浮动录制栏的原生窗口 ID。专业控制台在开录前隐藏。Swift Bridge 将原请求转发给 Helper。固定的 OpenScreen v2.4.0 使用 `SCContentFilter(display:excludingWindows:)`，额外排除 ScreenCaptureKit 枚举中所有归属 `com.apple.notificationcenterui` 的窗口，录制中刷新列表。`hideDesktopIcons: false` 保留 Finder 桌面图标。Helper 发出初始排除窗口 ID 列表，当前 Bridge 不把该事件写入录制回执。现有回执只证实请求排除的 ID。[OpenScreen v2.4.0 源码](https://github.com/getopenscreen/openscreen/tree/eb36b98b205b0b28e69935570f72267fd05b689c/electron/native/screencapturekit/Sources)

macOS 26.5 SDK 说明显示器排除式过滤器包含桌面和 Dock，自 macOS 14.2 起此类过滤器的 `includeMenuBar` 默认开启。Helper 未设置 `sourceRect`，1920×1080 是等比输出上限。1728×1117 点的显示器按此计算得到 1670×1080，与旧成片一致。状态图标、弹出菜单、通知和系统覆盖层需要按实帧核对，同属菜单栏区域不足以确定窗口归属或漏录原因。[Apple 菜单栏属性](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/includemenubar) · [Apple 采样区域](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration/sourcerect)

本机只读复核：冻结 baseline 与 candidate 的 ScreenCaptureKit Helper SHA-256 一致，Bridge 不同。两份脚本对整屏均发送同一类显示器来源与录制栏排除；candidate 显式设置的 `hideDesktopIcons: false` 等同固定 Helper 对旧版缺省值的处理。此 A/B 验证集成回归，不能单独隔离 Notification Center 的归属排除；先做同屏系统录屏对照，再按实帧决定是否准备仅改过滤规则的单变量诊断包。旧归档 MP4 与 MOV 已在无界面操作下重新完整解码，通过；本机 59 项 Node 回归通过。复跑哈希、媒体探测及日志在 `.runtime/tests/screen-recorder/full-display-readonly-mDGqpa/`；这些结果不证明无遮挡的整屏取景。

取得目标显示器和非敏感布景授权后，按上面的接续步骤先做整屏。参考图逐项记录菜单栏文字、右侧常驻状态图标、Dock、测试桌面图标、A/B 两扇普通窗口和一扇获准的系统应用窗口。用同一个显示器、分辨率和布景比较冻结基线与候选，另记录临时菜单和系统覆盖层开合时刻。若元素在参考图可见但在成片缺失，先用 macOS「录制整个屏幕」取得同屏对照。若窗口归属证据指向 Notification Center，再用同版本 Helper 做只改变该归属排除规则的对照，保留录制栏排除、显示器与输出几何。取得前后成片后再确定功能改动。新的桌面截图、录屏与取景修复待完成。


## 系统关闭按钮：框架、录屏和实窗验收

- **框架所有权**：这是 OpenDesk 的 Custom UI host，不是 OpenCodex。macOS `pkg/customui/machost/native_darwin.m` 已创建 AppKit 原生关闭按钮；Windows `pkg/customui/winhost/Host.cs` 使用窗体系统按钮。主窗 `closeBehavior: "quit"` 的系统关闭现在先发退出请求，保留窗口和录制指示；`hide`、辅助窗关闭及程序化回收不改变。
- **生命周期**：`automation/custom_ui.go` 认领主窗意图，`automation/app_shell.go` 将旧宿主的终态回退也送入守卫。`opendesk.app.json` 选择 quit，`native-app.js` 复用 stop/save/quit，不从轮询推断新版系统关闭；旧 hide 清单仍兼容。
- **验收顺序**：先测主窗边界及录制状态机，再构建匹配 Runtime 与 UI host。获准桌面时，用已核对身份的同一签名候选验证待命红钮、辅助窗口红钮、录制中红钮后完成回执/解码/播放、连续关闭只保存一次、失败有可见提示。单测不是实窗；Windows 同样先构建后实机。

本轮本机结果：63 项录屏 Node 回归通过（包含待命关闭、辅助窗隔离、录制中等待回执、连续关闭、失败不报成功）；Go 守卫路由、主窗归属、隐藏兼容和版本一致性通过。使用本机 Go 1.26.7 构建 Runtime 2.7.2 与 UI host（均为 arm64），`app validate apps/screen-recorder --json` 通过。日志、二进制及哈希在仓库根目录 `.runtime/tests/screen-recorder/window-close-guard/`。未签名安装、未复用任何测试以外的录屏权限、未进行新截图/新实录；Windows 源码已对应，待 Windows UI host 构建和实机。与并行 App Shell、Bridge 和签名工作保持分离，本轮修改留在 shopme 工作区。

## R1.4 原生业务接线：自动停止

- Script App 0.7.0-dev，Runtime 兼容下限仍为 2.7.2。在原生待命控制台使用「计时」输入 0（默认关闭）或 1–86400 整数秒；取消和非法输入不覆盖设置。仅当前应用会话生效。现阶段采用宿主原生输入对话框，不把原型的四个快捷预设或暂停当成已交付。
- 原生录屏控制器只在引擎报告启动成功后调用宿主的相对时长计时器，不使用系统日期或 UI 刷新判断期限；到时、手动停止、退出共用同一停止、落盘及收据校验。失败不伪造结果；计时器无法建立时立即尝试正常停止并报告；引擎退出或手动停止清理计时器，遗留回调不能停止别的会话。
- shopme：71 项 Node 回归通过；现有 macOS arm64 Runtime 2.7.2 对该源码包 app validate 通过；同一 Runtime 的无桌面 Goja 探针使用真实宿主计时器与合成录屏后端，1 秒配置实测 1001 毫秒并只执行一次停止及释放。证据目录为 .runtime/tests/screen-recorder/native-auto-stop/。这不是实录。未启动新桌面窗口、未改已安装包、未采集音视频。
- 真机续跑：获准操作无敏感内容的指定显示器后，遵循上面的权限和并行占用检查，依次做 10 秒定时 MP4、开始后提早手停、到时附近关闭保存三条路径；另用系统 MOV 复验时限。每次核对开始回执、保存回执仅一条、真实文件、FFprobe 时长和 FFmpeg 完整解码。此前旧候选不算此版本证据。

## 原生设置与键盘帮助

- Script App 0.8.0-dev，兼容下限仍为 Runtime 2.7.2。在 macOS 展开「录屏控制台」，使用「指针」即时保存光标偏好，或用「计时」设置 0（关闭）/1–86400 秒。应用只保存这两项，不保存录制来源、显示器、权限、引擎选择或快捷键。配置缺失使用默认设置；损坏、别名或无法读取时不采用内容，默认值可用。写失败保留先前设置；在录制中不修改配置。
- 「键盘」展示真实的窗口聚焦后 Tab、Shift+Tab 与 Return/空格操作，不注册全局热键，也不提供自定义绑定。Windows 不声明此工具栏键盘导航或设置落盘；不得以浏览器原型替代原生验收。
- shopme：79 项 Node 回归通过，源码包通过 app validate。已在实际 macOS arm64 Runtime 2.7.2 无桌面执行中，用隔离目录验证真实 File JSON 持久化、重读和无效修改不覆盖旧值。证据在 .runtime/tests/screen-recorder/native-settings/。未启动已安装程序、未采集桌面或音视频。实窗验收仍需核对「键盘」可达并可退出、Tab 焦点在窗口内循环、重开应用恢复两项设置；另按既有权限约束验收真实录制。
