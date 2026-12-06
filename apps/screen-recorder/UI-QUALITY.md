# macOS 录屏界面设计与验收

## 目标与范围

R1.5 使用 [正式预览](prototype/index.html) 作为视觉基准，录屏窗口来源按本页的桌面点选交互验收。[交互规格](prototype/UI-SPEC.md)、[预览审阅](prototype/UI-AUDIT.md)、[续接记录](prototype/NEXT-UI.md) 和 [预览验证脚本](prototype/verify-preview.py) 补充验收细节。每轮记录远端 master 和实际预览文件的 SHA-256。历史录制栏只用于正式预览允许的局部参考。

生产入口为本目录的 `native-app.js`。优先对齐待命控制台、八项内联工具箱和单行录制栏。本轮核心 UI 仍需通过专用测试画面上的真实录制、保存与退出回路。完整设备、媒体、录制引擎、故障注入和 Windows 回归在 UI 交付后开展。

## 界面与交互

- 待命控制台保留大红圆形开始键、录制来源与选区、声音、摄像头、自动停止、内联工具箱和视频列表。声音菜单按系统声音和麦克风、系统声音、麦克风、不录制声音排列，分隔线后进入声音设置。可用模式立即生效并显示对勾。
- 录制栏覆盖倒计时、取消、启动、录制、暂停、继续、停止和保存。暂停／继续及停止位置固定。成片发布后显示结果并提供打开视频与目录入口。失败时显示实际错误和可用恢复路径。
- 从正式窗口进入全屏、桌面点选窗口、无可录窗口状态、选区、声音、摄像头、自动停止、录制／保存／快捷键设置、八项工具和视频列表。逐页检查适用的默认、编辑、禁用、成功、失败、取消与关闭。宿主尚未提供的能力显示实际的不可用原因。
- 比较同显示条件、内容宽度和缩放下的预览与实窗截图，按内容区对齐并换算为逻辑坐标。关键间距和对齐差目标 ≤2 pt，主要控件和内容窗口几何差目标 ≤4 pt。单列系统标题栏、系统控件和字体抗锯齿差异。检查常规与窄尺寸、Retina、中文长文案、菜单边缘、正向和反向焦点及 AX 名称。

## 100 分专家评分表

每位评审独立逐行记录得分、扣分和证据文件。满分需满足该行全部条件，实证部分按已验证的子项给分。未测子项记 `NOT RUN`，其分值保留在 100 分分母内。至少两份评分分别达到 **96/100**，且所有硬门槛通过，才可声明达标。评审工作表需绑定同一候选源码 SHA-256、Runtime/UI host、实际 PID／窗口编号和屏幕条件。评审先各自提交评分，再合并结论。

| 项目 | 分值与可检验条件 | 证据 |
| --- | --- | --- |
| 操作层级 | 8 主操作文字直读且唯一强调；6 来源和格式常显；6 二级控制分组、首次使用可找到 | 就绪截图、原生控件清单 |
| 原生视觉与布局 | 7 单行、对齐与间距；7 常见和最长文案完整、窗口始终落在可视区；6 主控件点按区域符合预览、浅深桌面背景均易辨认 | 实窗截图、边界、两种显示条件 |
| 状态与交互 | 5 开始即时反馈；5 录制计时与停止；5 保存状态及实际防重复；5 发布后状态与成片时长 | 状态截图、动作回执和时间线 |
| 可访问性 | 6 动作名称、启用与状态语义正确；6 正反键盘导航、清晰焦点及核心动作可操作；3 状态不只靠颜色 | AX 树、键盘实测、焦点截图 |
| 异常与恢复 | 5 权限拒绝、复查及恢复；4 选区取消、来源丢失有明确提示及继续路径；3 保存失败不报成功；3 状态不明锁定并可退出 | 真实工具栏及隔离故障注入证据，分别标注来源 |
| 成片与生命周期 | 5 正式应用真实全屏录制、停止、MP4 可播放且录屏指示器不入画；3 实际打开正确文件和目录；2 同一实例唤回、关闭保存及无残留 | 成片校验、窗口与进程证据 |
| **总分** | **100** | |

## 关键 UI 测试条件

### 当前源码的功能回归目标

用户应能在开录前确认来源和格式，在录制或暂停时找到停止入口，并从保存结果打开这一次的成片。以当前 `native-app.js`、[正式预览](prototype/index.html)和本页各工具的交互规格为依据。日常回归使用兼容的签名 Runtime、配套 UI Host、独立配置和合成 A/B 窗口。每次记录实际脚本、宿主、窗口及输出路径。覆盖下列场景后，仍按[发布验收矩阵](#发布验收矩阵)核对发布条件。

| 场景 | 关键 UI 条件 | 通过证据 |
| --- | --- | --- |
| 初次打开与二级窗口 | 常规和窄布局下来源、格式、开始、关闭等关键动作可辨认。设置和工具页可从正确入口打开，Tab／Shift+Tab 焦点可见，取消或 Esc 后回到入口。 | 实窗截图、窗口尺寸和 AX 焦点，核对无遮挡、裁切或重复弹窗。 |
| 录制来源 | 从待命界面选专用窗口 A。重选时按 Esc，应保留之前的来源和格式。另从 A 生成可编辑区域，移动和缩放后确认。 | 记录选中窗口 ID，或显示器 ID 与选区四项坐标。成片取样对应确认的来源。取消分支零成片。 |
| 录制控制与自动停止 | 手停和自动停止各测一次。录制与暂停保持按钮位置，计时分别递增和冻结；收起后菜单栏可唤回同一浮窗。10 秒自动停止跨过一次超过 10 秒的暂停，继续后按有效录制时长保存。 | 状态截图、同一窗口 ID、计时时间线及唯一保存回执。自动停止在开录成功后用掉，保存后回到关闭。 |
| 保存、播放与视频列表 | 保存成功后显示时长及打开视频、打开目录动作。通过视频列表搜索本次成片，打开并播完所选文件。详情页的「返回视频列表」可通过 AX 操作，返回后保留搜索条件，隐藏页的控件退出 AX 树。保存失败时留出可见的恢复入口。 | 回执与文件路径一致，媒体探测和全量解码通过，AX 快照对应当前页。失败分支无伪成功回执，原有文件保留。 |
| 设置、截图与工具 | 设置覆盖应用、取消及重开读回。截图核对实际取景且不改录制来源。排除窗口、聚光灯、涂鸦、水印、提词器、按键显示逐个从正式入口进入并验证对应操作。 | 设置读回、生成物或工具状态与界面反馈一致。涉及录制合成的功能需要实际帧证据。权限或设备缺失时对照界面禁用原因及恢复路径。 |
| 授权与设备 | 在各自具备条件时补测整屏干净布景、多屏、系统声音、麦克风、摄像头画中画、定时录制和权限恢复。 | 按本页对应规格记录实际设备、权限、时间线和媒体证据。缺少真机条件的用例标记未运行。 |

离线回归记录命令、时区及构建路径。实窗和媒体结果分别记录通过、失败或未运行。同一版本的开发态结果和 Finder 启动结果各自绑定实际加载的载荷。

### 按改动触发的增量用例

纯文档改动核对实际实现、正式原型及文档差异。控件或行为有改动时，只选下表中命中的用例和直接回归路径，每条只操作受影响的入口、状态和值。同一构建、入口和条件已有对应证据时可复用。需要实窗时按改动选择开发 CLI 或签名 Finder。每条记录入口、改动、结果和最小证据，阻塞项标记未运行并注明原因。[实窗入口与取证](#实窗入口与取证)

| 改动触发条件 | 入口与操作 | 通过条件 | 最小证据 |
| --- | --- | --- | --- |
| 设置文案、默认值或选项 | 待命控制台 → 录制设置 → 受影响页。查看目标控件。默认值改动用空白配置，选项改动展开该控件。 | 文案、默认值、选项顺序及适用的 AX 名称符合原生字段表。若改的是错误文案，仅触发对应错误。 | 目标控件实窗截图，涉及 AX 名称时附对应摘要。纯文档核对引用源码。 |
| 控件或设置窗几何 | 打开受影响页。修改切页尺寸时在受影响的两页之间切换。修改长文案或错误布局时只构造对应状态。 | 控件和标签对齐，内容可读，无裁切或遮挡。正文需要滚动时可达，错误提示与页脚操作可见。影响控制台入口时按预览核对其几何。 | 目标窗截图和逻辑坐标。仅在改动涉及较窄窗口或长文案时加一张对应截图。 |
| 键盘、关闭动作或返回焦点 | 从「录制设置」打开面板，经过受影响控件及其相邻项。用改动涉及的按键或关闭方式退出，回到控制台后按一次 Tab 或 Shift+Tab 检查相应方向。 | 焦点可见，动作落到预期控件，禁用项不可触发。正常关窗后焦点回到「录制设置」，可从这里继续导航。 | 对应输入与关闭前后的 AX 焦点。若改动涉及焦点样式，保留目标截图。 |
| 输入边界、能力禁用或快捷键注册 | 打开受影响页。用一组命中的有效值／无效值，或在报告对应能力缺失的宿主／夹具中打开该控件。注册改动使用隔离配置，按受影响路径启用、关闭或模拟冲突。 | 有效值通过。无效值或注册失败时留窗、可见提示、已应用值保留。能力缺失时目标控件禁用并有说明，应用其他字段时保留该字段。 | 输入和提示，或能力／注册结果。只有涉及提交与回滚时附配置前后差异。 |
| 草稿、应用或持久化 | 从设置页改一个值再走受影响的应用、取消或关闭路径，重开面板读回。只有跨页草稿受影响时才改两页，只有启动读写或恢复逻辑受影响时才正常退出并用同一配置重启。 | 应用成功后读回新值，取消或关闭后读回已应用值。无改动的应用关窗且无写入。改到跨页提交时两页草稿一次应用。 | 对应动作、字段读回及相关配置键的前后值。无写入用文件是否存在或哈希核对。 |
| 倒计时或录制期间的设置互斥 | 录制设置 → 录制 → 倒计时。仅改计时时默认用受控录制夹具核对启动时点，或实际进入倒计时后在开录前取消。互斥改动在夹具中进入受影响的忙状态再尝试设置。 | 手动入口按所选时间等待，关闭倒计时直接进入启动，取消后无启动回执或文件。忙状态隐藏或禁用设置，若仍收到提交，原配置不变。 | 倒计时／忙状态时间线和启动回执，取消时附空输出清单。 |
| 格式与来源接线，或开始／停止、暂停／继续的快捷键路由 | 格式改动从保存页应用，观察当前来源及格式，只有来源切换受影响时才执行相应选择。快捷键路由改动从快捷键页启用，将焦点移到测试窗，再在受控录制夹具中触发受影响的组合键。 | 控制台来源和格式符合字段表，重开仍显示已保存偏好。获准启动且可暂停时，按键只触发对应状态变化，禁用或注销后无动作。 | 控制台摘要或按键时间线，加引擎／录制状态回执。 |
| 改动实际影响媒体输出 | 从对应设置页只改受影响的字段。核对获准来源后录一段约 10 秒的非敏感夹具。 | 成片满足该字段的断言。有可比的既有证据时可用其对照；只有需区分两种输出且缺少可比证据时才补录对照。 | 来源核对、保存回执与该字段需要的探测结果或取样帧。[涉及成片时的字段断言](#涉及成片时的字段断言) |

### 发布验收矩阵

签名候选发布按下表和 100 分专家评分表验收。完整打包、整套实窗与录制回归、第二种实际显示条件和重新评分均在发布验收执行。Windows 真机另行验收。

按 [真机录屏测试时长](NEXT.md#真机录屏测试时长) 执行。常规单段约 10 秒，同一批自动化验收占用桌面的总时间最多 5 分钟。

| 场景 | 通过条件 |
| --- | --- |
| 正式入口和初始布局 | 从仓库根目录运行 `./dist/opendesk -app apps/screen-recorder -console-mode script`。核验源码路径、Runtime/宿主的路径与哈希、PID 和窗口 ID。首次进入不自动申请权限或开始采集。就绪、禁用、录制、保存、成功及失败截图无裁切、大片空白或错位。 |
| 显示与来源 | 检查两种分辨率或显示缩放、浅深背景与多屏编号。验证拖动、置顶、切屏，以及停用或断开显示器后的恢复。独立检查最长时间、来源与错误提示；记录实际屏幕条件。 |
| 键盘及辅助功能 | 在当前产品窗口由键盘完成正向／反向导航，检查焦点可见、AX 名称唯一且对应操作、禁用项不可触发。录制期间的计时和停止都能识别，保存阶段不能重复提交。 |
| 工具和设置 | 从待命控制台逐一打开八项工具、视频列表、声音设置和三张设置页。核对预览控件顺序与状态、取消和草稿回退、返回入口焦点。截图、排除窗口、提词器和视频列表使用真实对象。宿主未提供的动作，确认控件禁用并说明原因。 |
| 签名候选和对照材料 | 通过 Launch Services 不带参数启动独立签名应用。核对包内实际载入源码、主程序、UI Host、Bridge 和 Helper 的路径、哈希、进程和窗口 ID。候选逐页证据包括预览截图、真实窗口截图、实际输入记录、差异和复测结论。 |
| 主路径及生命周期 | 在明确获准的专用非敏感画面上实测开始、录制约 10 秒、停止并保存。核对开始／停止/保存状态与时长，成片能从第一帧播放到最后一帧，抽查工具栏未入画。通过界面打开该成片和目录，检查已停止的录屏进程。再次启动唤回同一实例。另测录制中关闭，完成保存后退出。 |
| 故障与恢复 | 用隔离的实窗夹具覆盖拒绝权限、授权后复查、取消选区、断开显示器、保存失败、停止结果不明及视频被移走。保留 AX 和操作结果，只对真实验证过的系统行为给分。 |

硬门槛包括当前签名候选实窗通过，预览入口全量对应，零误录和假成功，录制中有可达停止入口，无导致关键操作不可读的裁切，权限拒绝可恢复，正式全屏应用的实际成片闭环和关闭保存均通过。录制仅在已获准的非敏感场景执行。真实窗口截图只截取目标窗口。证据索引、逐页截图、评审 JSON 和未通过原因写入 `.runtime/tests/screen-recorder/r15/ui-parity/`。

## macOS 摄像头画中画交付目标与验收

用户从现有录屏控制台选择全屏、区域或指定窗口，手动录制 MP4。启用摄像头后，所选设备的实时画面按设置出现在成片四角之一。停止后，用户可从保存结果打开一份包含屏幕和摄像头的可播放原片。默认关闭摄像头，首次开启预设为右下角 24% 圆形，可切换 4:3 矩形，宽度可选 15–45%。系统 MOV 和定时录制沿用现有的能力提示与行为。

复用固定版本 OpenScreen v2.4.0 及现有 Swift Helper。ScreenCaptureKit 采集屏幕来源，AVFoundation 的 AVCaptureSession 采集相机，Core Image 合成两路画面，AVAssetWriter 写入同一条 H.264 视频轨道。交互沿用主流录制器的屏幕和摄像头来源模型，OpenDesk 控制台负责启用、选设备、设置位置和开始／停止。现有摄像头页提供取景布局示意，录制开始时才开启相机采集。 [现有桥接协议](openscreen-bridge/README.md#camera-pip-v1) · [原生面板](native-camera.html) · [ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit) · [AVCaptureSession](https://developer.apple.com/documentation/avfoundation/avcapturesession) · [AVAssetWriter](https://developer.apple.com/documentation/avfoundation/avassetwriter) · [OBS 摄像头来源](https://obsproject.com/kb/video-capture-sources)

### 关键 UI 测试条件

| 场景 | 操作与通过条件 | 最小证据 |
| --- | --- | --- |
| 初始状态与显式授权 | 用干净设置和权限状态启动签名应用。控制台显示「摄像头 · 关闭」。打开面板、查看布局和重新检测时，相机采集保持停止。用尚未决定权限的测试身份启用功能并点击「授权摄像头」，确认系统请求由该操作触发。返回后授权状态、设备列表和适用控件与系统状态一致。 | 待命、授权前后实窗及系统权限观察。 |
| 设置、退出与窄窗 | 选择真实设备，切换圆形和 4:3 矩形，逐一切换四角，将宽度调到 15%、24% 和 45%。示意按当前来源比例随草稿更新。应用后控制台显示「已开启」，同一会话重开读回设置。更改后分别用取消或 Esc 退出，读回已应用值。常规与窄窗下选项、错误提示和页脚操作可读可达，Tab／Shift+Tab 焦点清晰，关窗后回到摄像头入口。 | 常规和窄窗截图、调整前后状态及 AX 焦点。 |
| 权限、设备或格式不可用 | 分别验证拒绝授权、开录前已选设备失效，以及启用摄像头后切换到系统 MOV。界面给出对应原因和恢复步骤，阻止当前组合开始，输出目录无新增。授权后重新检测、改选可用设备，或切回 MP4 后可录。关闭摄像头后，系统 MOV 可走原有开录路径。 | 错误与恢复实窗、启动回执和输出目录差异。 |
| 录制与保存 | 从控制台开录，确认进入录制状态后计时递增。至少一段实测暂停／继续，暂停时计时冻结且停止仍可达。手停后等待保存，经「打开视频」打开本次唯一的成片并自然播到片尾。保存后相机和录制 Helper 释放，同一设备可再次录制。 | 录制、暂停和结果实窗，停止回执、原片路径、播放与释放证据。 |

### 成片通过条件

- 在明确获准的非敏感布景上，经签名应用实际操作。使用有边界标记的屏幕夹具和镜头前可移动的实体夹具。按 [真机录屏时长约定](NEXT.md#真机录屏测试时长) 录制短样本。成片覆盖全屏、区域、指定窗口和四角，首批可组合为全屏右下 28%、区域左上 15%、指定窗口右上 45%、区域左下 28%。关闭摄像头的纯录屏作为对照，可复用同候选、同条件的证据。
- 核对成片尺寸和来源边界。全屏显示获准的测试桌面，区域只显示选框内标记，指定窗口只显示所选窗口的标记。抽取首、中、尾及暂停恢复后的帧，核对角落、按成片宽度计算的尺寸和短边 3% 的内边距。圆形从摄像头画面居中裁成正方形，抗锯齿圆边外保留屏幕画面，矩形沿用 4:3 居中裁切。宽度受可用高度限制，坐标按合成器规则向下取整。录屏控件全程排除，选区外或目标窗口外的测试标记也应排除。
- 让屏幕标记及镜头前的夹具在不同时间变化，至少保留一段静止屏幕、镜头内持续运动的画面。对照取样帧与动作时间线，确认两路画面均实际更新，没有黑块、意外冻结或重复的画中画。暂停期间的专用标记从成片中排除。关闭摄像头的对照片只出现屏幕来源。
- 成功回执含 `cameraPiPVersion: 1` 和此次选定的 `cameraShape`。用 ffprobe 核对 MP4 只有一条 H.264 视频轨道、尺寸与时长，并全量解码。以本次保存路径和文件指纹核对播放器打开的原片，确认自然播放至片尾。相机在录制中断流或形状回执不符时显示实际失败，发布目录无误报为成功的新成片。

### 离线回归（2026-12-04）

录屏 Node 回归 238 项通过，一项依赖纽约时区的定时录制用例在指定时区补跑通过。隔离构建的 Swift 回归 17 项通过，覆盖四角及合成媒体中的相机画面变化。使用该批 Bridge 和模拟 Helper 的 45 项协议回归通过，覆盖权限、设备、首帧确认和相机断流后的发布保护。 [Node](../../.runtime/tests/screen-recorder/camera-pip-goal.RuEdNNwh/node-test.log) · [纽约时区补跑](../../.runtime/tests/screen-recorder/camera-pip-goal.RuEdNNwh/node-schedule-ny.log) · [Swift](../../.runtime/tests/screen-recorder/camera-pip-goal.RuEdNNwh/build.log) · [Bridge](../../.runtime/tests/screen-recorder/camera-pip-goal.RuEdNNwh/bridge-test.log)

### 真机证据缺口

历史签名候选只确认摄像头设置能识别设备。当前签名候选仍待补齐授权及拒绝后恢复、实窗交互、三类屏幕来源与真实相机的合成、精确原片播放及相机释放。离线回归以模拟设备、合成帧或合成媒体检查相关逻辑。 [历史验收记录](NEXT.md)

使用 Launch Services 无应用参数启动当前签名候选，记录候选身份与摄像头权限、载入脚本、Runtime／UI Host／Bridge／Helper 哈希、PID、窗口 ID 和来源。将截图、操作时间线、回执、媒体探测及失败记录写入 `.runtime/tests/screen-recorder/` 下本批目录。每个用例标记通过、失败或未运行，现场缺少可用设备、权限或获准布景时记录具体原因。

## macOS 录制浮窗优化目标与验收

覆盖主控制台的顶部菜单、点击「开始录制」后的倒计时浮窗，以及录制中和暂停共用的控制栏。顶部菜单集中提供定时录制、排除窗口和视频列表。录制浮窗保持计时与主要操作的位置，通过右端的收起图标收起后，可用菜单栏的「打开」唤回同一窗口。

### 视觉与操作目标

- 采用傲软录屏的深色单行浮栏和控件顺序。左侧依次为暂停／继续、红色停止方块，中间为状态与等宽计时，右侧放截图。沿用六点拖动手柄分隔计时区与辅助操作。统一按钮圆角和上下间距，红色停止键保持最醒目的操作。 [傲软录屏录制中截图](prototype/references/apowerrec/recording-toolbar.png) · [参考图归档](prototype/references/apowerrec/README.md) · [傲软录屏用户手册 §5.4](https://www.apowersoft.cn/faq/how-to-use-apowerrec.html)
- 倒计时与录制栏共用背景、圆角、文字尺寸层级和对齐方式。倒计时一行显示「即将开始」、剩余秒数和「取消」。录制中用绿色圆点和已录时长表示状态。暂停时用琥珀色暂停标记、冻结计时和原位的继续图标提示。辅助技术仍可读到「录制中」或「已暂停」。自动停止开关共用 304 × 54 pt 录制栏。
- 最右侧沿用傲软参考图的右侧辅助操作分组。图形保留 macOS 最小化的黄色减号，并以短转向箭头指向上方菜单栏的状态项。按钮固定为 36 × 34 pt，无障碍名称为「收起录制浮窗」，悬停提示为「收起录制浮窗，可从菜单栏的录屏菜单重新打开」。两段文案均在布局之外，翻译长度不影响按钮及邻近控件的位置。
- 主控制台在录制设置与 × 之间放置三横线按钮。菜单使用现有的 macOS 原生锚定能力，选择后进入应用已有的对应界面。 [傲软录屏顶部菜单参考](prototype/references/apowerrec/tools.jpeg)

### 关键 UI 测试条件

| 场景 | 通过条件 | 最小证据 |
| --- | --- | --- |
| 主窗口顶部菜单 | 点击或聚焦后按方向键打开，菜单出现在三横线按钮旁。三项打开对应界面。按 Esc 收起菜单后焦点留在按钮，Tab／Shift+Tab 与相邻的收起和设置顺序一致。 | 主窗口、原生菜单、目标界面截图及焦点记录。 |
| 开始前倒计时及取消 | 默认直接进入启动。启用 3、5 或 10 秒倒计时后，点击「取消」或按 Esc 返回待命，均无采集启动回执、无输出文件。倒计时到期只启动一次，准备阶段只显示适用控件。 | 倒计时实窗截图、状态时间线和输出清单。 |
| 自动停止 | 默认关闭。在待命控制台设置下一次手动录制的时长。仅在开录成功后消耗，取消倒计时保留已选时长。定时录制使用任务自己的时长。 | 对照开关两种浮窗的尺寸和控件位置，核对按有效录制时长到时保存，以及待命和再录时恢复关闭。 |
| 录制、暂停、继续 | 录制时为绿色圆点，暂停时为琥珀色标记和继续图标。「录制中」与「已暂停」仅供辅助技术读取。已录计时和主按钮坐标稳定。暂停时已录计时冻结，继续后按有效录制时间变化。 | 录制、暂停、继续实窗截图、控件坐标和计时读数。 |
| 收起与唤回 | 在录制中和暂停时分别点击最右侧收起图标，然后从 macOS 菜单栏选择「打开」。窗口 ID 与录制会话相同。录制时计时继续，暂停时仍冻结。收起时的保存回执数为零，菜单栏仍提供暂停／继续和停止并保存。 | 收起前后窗口 ID、菜单动作、计时和保存回执。 |
| 停止与保存 | 在获准的非敏感测试画面上，用红色方块停止并保存。保存期显示反馈并防止重复提交；成功后生成一份可播放的成片，抽查浮窗未入画。保存失败时保留明确错误和可用恢复入口。 | 保存状态和结果截图、保存回执、成片播放和抽样帧。 |
| 视觉与键盘 | 用 Retina 和第二种实际显示条件检查浅、深背景与屏幕边缘。覆盖自动停止开／关和小时级计时，保持单行且无裁切、重叠或跳位。浮窗可移动时六点手柄可拖动，MOV 区域录制时浮窗固定在选区外。检查 Tab／Shift+Tab、焦点环、悬停提示，以及 Enter／Space 和 AX 名称与实际动作一致。 | 当前候选的实窗截图、浮窗与控件坐标、焦点和 AX 记录。 |

先在当前候选实窗对照傲软截图确认视觉，再执行上述录制路径。取证时核对实际加载的脚本、Runtime、UI Host、PID 和窗口 ID。[实窗入口与取证](#实窗入口与取证)

2026-12-04，签名 Runtime 2.13.0 加载录屏 0.13.1-dev 仓库源码。Retina 2× 下，截图确认暂停无可见文字，计时和主按钮坐标一致，AX 仍读到「已暂停」。定向实测通过鼠标和键盘打开顶部菜单、Esc 返回焦点、选择定时录制、倒计时取消、暂停冻结、录中与暂停时收起后从菜单栏唤回、键盘停止和测试窗 MP4 全量解码。 [主窗](../../.runtime/tests/screen-recorder/console-menu-20261204/live-uwj0x4n6/ready.png) · [顶部菜单](../../.runtime/tests/screen-recorder/console-menu-20261204/live-uwj0x4n6/recorder-menu.png) · [暂停](../../.runtime/tests/screen-recorder/console-menu-20261204/live-uwj0x4n6/paused.png) · [功能结果](../../.runtime/tests/screen-recorder/console-menu-20261204/live-uwj0x4n6/results.json)

0.13.1-dev 开启 15 秒自动停止，录制和暂停时两个计时位置分别一致。暂停时两者均冻结，继续后到时保存，成片全量解码。 [录制](../../.runtime/tests/screen-recorder/console-menu-20261204/live-zyz0jrso/recording.png) · [暂停](../../.runtime/tests/screen-recorder/console-menu-20261204/live-zyz0jrso/paused.png) · [剩余时间与坐标](../../.runtime/tests/screen-recorder/console-menu-20261204/live-zyz0jrso/remaining.json) · [功能结果](../../.runtime/tests/screen-recorder/console-menu-20261204/live-zyz0jrso/results.json)

0.13.2-dev 加载当前仓库源码，鼠标打开顶部菜单后按 Esc 收起并回到入口。定向探针焦点已到入口时，方向键打开未稳定复现。排除窗口、视频列表、第二种显示条件、小时级计时和保存故障仍待实窗核验。 [主窗口](../../.runtime/tests/screen-recorder/console-menu-20261204/live-gj8rzukr/ready.png) · [顶部菜单](../../.runtime/tests/screen-recorder/console-menu-20261204/live-gj8rzukr/recorder-menu.png) · [方向键探针](../../.runtime/tests/screen-recorder/console-menu-20261204/live-t0jlcs_2/interaction.jsonl)

2026-12-04，签名 Runtime 2.13.0 从仓库源码加载 0.13.3-dev。Retina 2× 下，自动停止开关两组的录制和暂停浮窗均为 336 × 54 pt，已录计时和四个按钮的相对坐标一致。暂停只显示冻结的时长、琥珀色标记和继续图标，AX 可读到「已暂停」。顶部菜单经鼠标打开并用 Esc 收起。录制中和暂停时，从菜单栏「打开」均唤回原窗口 ID。 [关闭时录制](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/manual-recording.png) · [关闭时暂停](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/manual-paused.png) · [开启时录制](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/automatic-recording.png) · [开启时暂停](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/automatic-paused.png) · [坐标与计时](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/results.json) · [加载来源](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/provenance.json)

专用测试窗口的手动停止与 10 秒自动停止各生成一份可完整解码的 MP4。自动停止录制暂停约 13 秒，继续后按有效录制时长触发保存，回执为 10.248 秒。成片通过「打开视频」在 QuickTime Player 打开，控制台已恢复「自动停止：关」。另以保存的 5 秒倒计时偏好启动，首次取消无视频输出，第二次正常开录，浮窗截图与测试窗口一致。 [手动保存](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/manual-receipt.json) · [自动保存](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/automatic-receipt.json) · [成片打开](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-73y9lab_/playback.json) · [开录倒计时](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-kpvzp91k/countdown.png) · [截图回执](../../.runtime/tests/screen-recorder/transport-compact-20261204/live-kpvzp91k/screenshot-receipt.json)

0.13.0-dev 的手动停止样本首、中、尾帧仅见测试窗口。 [手动停止](../../.runtime/tests/screen-recorder/transport-layout-20261204/live-p5xzg7h7/results.json) · [自动停止](../../.runtime/tests/screen-recorder/transport-layout-20261204/live-i5lbwb2a/results.json)

2026-12-04，固定签名 Runtime 2.13.0 以 `-app` 加载 0.13.5-dev 仓库源码。Retina 2× 下，录制和暂停的横线图标清晰，悬停显示完整提示，Tab 和 Shift+Tab 验证了焦点环及与截图按钮之间的焦点顺序。AX 同时返回按钮名称及菜单栏唤回提示。自动停止开关两种状态的浮窗均为 304 × 54 pt，计时和四个按钮的相对坐标一致。 [录制](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/manual-recording.png) · [暂停](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/manual-paused.png) · [视觉记录](../../.runtime/tests/screen-recorder/minimize-transport-20261204/visual-verdict.json) · [加载来源](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/provenance.json)

鼠标在录制和暂停时均成功收起浮窗。经 macOS 菜单栏状态项唤回窗口 ID 26420，录制计时前进，暂停计时冻结，两次收起期间均无保存回执。鼠标手停保存一份测试窗口 MP4。自动停止用原生 AX 操作设置 10 秒并执行暂停、继续，达到有效录制时长后保存，控制台恢复「自动停止：关」。两份 MP4 均完整解码。 [录制时收起](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/manual-recording-hide-reopen.json) · [暂停时收起](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/manual-paused-hide-reopen.json) · [手停回执](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-b8vx_e3i/manual-receipt.json) · [布局与自动停止](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-7b6_hz75/results.json) · [自动保存回执](../../.runtime/tests/screen-recorder/minimize-transport-20261204/live-7b6_hz75/automatic-receipt.json)

2026-12-04，固定签名 Runtime 2.13.0 以 `-app` 加载 0.13.6-dev 仓库源码。Retina 2× 下，录制和暂停的「收起浮窗」常显，原生悬停提示完整。Tab 和 Shift+Tab 验证了焦点环及与截图按钮之间的焦点顺序。AX 按钮名称与可见文案一致。自动停止开关两组均为 332 × 54 pt，计时与四个按钮坐标一致。 [录制](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-k5bhv4ar/manual-recording.png) · [暂停](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-3uw42nwi/automatic-paused.png) · [视觉记录](../../.runtime/tests/screen-recorder/labeled-transport-20261204/visual-verdict.json) · [加载来源](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-k5bhv4ar/provenance.json)

两种状态均用鼠标收起，由原生菜单栏「打开」唤回窗口 27042。录制计时继续，暂停计时冻结，收起期间零保存回执。鼠标手停保存 19.757 秒 MP4。隔离会话用 AX 设置 10 秒自动停止并暂停、继续，暂停 13.8 秒后按有效录制时长保存 10.143 秒 MP4，控制台恢复自动停止关闭。两份文件完整解码。 [录制时收起](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-k5bhv4ar/manual-recording-hide-reopen.json) · [暂停时收起](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-k5bhv4ar/manual-paused-hide-reopen.json) · [手停回执](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-k5bhv4ar/manual-receipt.json) · [自动保存与布局](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-3uw42nwi/results.json) · [自动保存回执](../../.runtime/tests/screen-recorder/labeled-transport-20261204/live-3uw42nwi/automatic-receipt.json)

两位独立 AI 评审分别给出 99/100 与 98/100，均达到浮窗专项的 96 分门槛。两位均因提示写「打开」而实测菜单显示「Open / Show」扣分。完整发布评分待单独验收。 [专项表与独立评分](../../.runtime/tests/screen-recorder/labeled-transport-20261204/independent-reviews.md)

2026-12-04，固定签名 Runtime 2.13.0 以 `-app` 加载 0.13.7-dev 仓库源码。Retina 2× 下，最右侧是固定 36 × 34 pt 图标按钮，录制和暂停实窗均保留完整的点击区、悬停提示及焦点环。原型用长德语名称和帮助文案确认按钮、计时和相邻控件均无位移。 [录制](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-recording.png) · [暂停](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-nqhzexe9/automatic-paused.png) · [悬停提示](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-recording-tooltip.png) · [焦点](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-recording-focus.png) · [原型检查](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/prototype.log)

在录制和暂停时用鼠标收起，经原生菜单栏唤回同一窗口 27193，两次收起期间均无保存回执。鼠标手动停止保存 19.320 秒 MP4。独立会话通过原生无障碍操作设置 10 秒自动停止并暂停、继续，暂停约 13.5 秒后按有效录制时长保存 10.227 秒 MP4，自动停止恢复关闭。两份媒体均完整解码，自动停止开关两组的计时及按钮坐标一致。 [录制时收起](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-recording-hide-reopen.json) · [暂停时收起](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-paused-hide-reopen.json) · [手动保存](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-hd_0y9n9/manual-receipt.json) · [自动保存](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-nqhzexe9/automatic-receipt.json) · [坐标](../../.runtime/tests/screen-recorder/menu-bar-icon-20261204/live-nqhzexe9/results.json)

0.13.8-dev 的斜杠窗口图标通过实窗布局、双向 Tab、鼠标收起、同窗唤回以及手动和自动保存检查。两位独立 AI 评审均给出 92/100。第一眼能辨认是窗口，斜杠仍可能表示关闭或停用，暂时收起和菜单栏唤回需要通过提示理解。 [原生证据](../../.runtime/tests/screen-recorder/hide-window-icon-20261204/visual-verdict.json) · [独立评分](../../.runtime/tests/screen-recorder/hide-window-icon-20261204/independent-reviews.md)

2026-12-04，固定签名 Runtime 2.13.0 以 App Mode 直接加载 0.13.9-dev 仓库源码。Retina 2× 实窗的黄色圆形减号清晰，两态均有完整的原生悬停提示、Tab 焦点环和 Shift+Tab 返回截图证据。自动停止开关两组均为 304 × 54 pt，计时与按钮位置一致，收起按钮固定 36 × 34 pt。长德语提示及无障碍名称通过原型压力测试。 [录制](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-94tblqtq/manual-recording.png) · [暂停](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-94tblqtq/manual-paused.png) · [视觉记录](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/visual-verdict.json)

录制与暂停时均用鼠标收起，由 macOS 原生菜单栏通过无障碍操作唤回窗口 27416。录制计时由 00:09 走到 00:15，暂停保持 00:17，两次收起均无保存回执。鼠标手停保存 20.930 秒 MP4。另一会话通过无障碍操作设置 10 秒自动停止，跨 13.6 秒暂停后按有效录制时长保存 10.170 秒 MP4，控制台恢复自动停止关闭。两份媒体均完整解码，两轮均清理专用进程。 [录制收起](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-94tblqtq/manual-recording-hide-reopen.json) · [暂停收起](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-94tblqtq/manual-paused-hide-reopen.json) · [手停回执](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-94tblqtq/manual-receipt.json) · [自动停止回执](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/live-swvv54vn/automatic-receipt.json)

两位独立 AI 评审都将 0.13.9-dev 的圆形减号识别为可恢复的最小化操作，但都预期从 Dock 找回。两份评分均为 94/100，低于浮窗专项 96 分门槛。 [独立评分](../../.runtime/tests/screen-recorder/macos-minimize-icon-20261204/independent-reviews.md)

2026-12-04，固定签名 Runtime 2.13.0 直接加载 0.13.10-dev 仓库源码。Retina 2× 实窗中，黄色减号、弯箭头及菜单栏状态点可见。录制和暂停均验证悬停提示、无障碍名称和双向 Tab。自动停止开关两组浮窗保持 304 × 54 pt，四个按钮和计时坐标一致，收起点击区保持 36 × 34 pt。长德语提示和无障碍名称由原型注入验证。 [录制](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/manual-recording.png) · [暂停](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/manual-paused.png) · [视觉](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/visual-verdict.json) · [实际加载](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/provenance.json)

两态均用鼠标收起，再经原生菜单栏的无障碍操作唤回同一窗口 27486。录制计时由 00:09 走到 00:16，暂停保持 00:18，收起期间零保存回执。鼠标手停保存 23.068 秒 MP4。用无障碍操作设置 10 秒自动停止，跨 13.5 秒暂停后按有效录制时长保存 10.130 秒 MP4，自动停止恢复关闭。两份 MP4 均完整解码，两轮专用进程均清理。 [录制收起](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/manual-recording-hide-reopen.json) · [暂停收起](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/manual-paused-hide-reopen.json) · [手停回执](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-ft0q8vmf/manual-receipt.json) · [自动停止回执](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/live-nti_51sk/automatic-receipt.json)

两份独立 AI 评审均为 98/100，达到专项 96 分门槛。两位都从无文案图形识别出暂时收起并预期从 macOS 菜单栏唤回。两份评审都保留一项意见，上方窄条仍可能被读成应用内工具栏。 [独立评分](../../.runtime/tests/screen-recorder/recall-destination-icon-20261204/independent-reviews.md)

## 录制设置目标与验收

从 macOS 待命控制台右上角「录制设置」打开独立窗口。每次打开先显示「录制」，其后可切换「保存」「快捷键」。原生窗口外框标称宽 540 pt，初始页高依次为 462、391、460 pt（含系统标题栏；正文、截图像素与外框尺寸分别记录）。切页保留当前宽度，正文可滚动，错误提示位于页脚上方。

正式预览用于对照入口与三页结构。当前原生候选按本节核对字段、默认值和校验。两边字段或行为冲突时，按 D1–D4 保留决策，独立验收三页结构、操作可达性和已明确的原生行为。[预览设置规格](prototype/UI-SPEC.md#14-录制设置) · [原生设置面板](native-preferences-ui.js)

### 字段顺序、默认值与生效时机

以下默认值以独立空白配置首次启动的 macOS 控制台为准。可编辑条件在打开设置窗时取自当时的引擎或宿主能力。禁用项仍显示已应用值，其他字段的提交保留该值。

| 页面与字段 | 默认值与输入边界 | 启用条件与生效时机 |
| --- | --- | --- |
| 录制 → 帧率 | 30 帧/秒。可选 24、30、60。 | 当前引擎报告支持视频参数时可编辑。应用后用于下一次支持该参数的录制。系统 MOV 路径禁用此项。 |
| 录制 → 画质 | 固定显示「由录制引擎控制」，只读说明。 | 由当前引擎决定。 |
| 录制 → 分辨率上限（保持比例） | 1080p。可选 720p、1080p、2160p。 | 与帧率使用同一能力条件。应用后按下一次录制的源尺寸等比约束在该档的 16∶9 像素框内，允许编码偶数像素取整。 |
| 录制 → 显示鼠标指针 | 开启。开关两态。 | 待命可编辑。应用后传给下一次录制。 |
| 录制 → 开始前倒计时 | 默认关闭。可选关闭、3、5、10 秒。 | 待命可编辑。应用后用于手动开始，包括全局开始快捷键。定时任务按到期直接进入启动。 |
| 保存 → 默认录制格式 | MP4。可选 MP4、MOV。 | 当前能力报告区域录制可用时允许切换；禁用时显示该原因。改值并应用会切换 MP4／OpenScreen 或 MOV／macOS 系统引擎，同时回到主显示器来源并刷新权限。确认窗口或显式选择显示器均切到 MP4，确认选区沿用当时引擎。重开显示已保存的格式偏好，当前录制格式看控制台来源摘要。用同一配置重启时，区域能力可用才恢复 MOV 引擎。偏好已是 MOV、当前为 MP4 时，原值应用是无改动提交。 |
| 保存 → 保存目录 | 空白，使用 `~/Movies/OpenDesk Screen Recorder/`。输入最多 1024 字符，新输入去除首尾空白。未编辑的已存目录按原值保留。自定义路径须为已存在的目录，使用规范绝对路径（其真实路径等于输入路径）。 | 待命可编辑。应用时校验路径。下一次产出的文件使用新目录，清空后恢复默认目录。不可写等实际写入错误由录制流程报告。 |
| 保存 → 文件名前缀 | `recording`。输入最多 40 字符，去除首尾空白后须为 1–40 个英文字母、数字、下划线、连字符或 `U+3400–U+9FFF` 内汉字。空值、内部空格和斜杠均无效。 | 待命可编辑。应用后下一份文件以该值加连字符开头，已有文件名保留。 |
| 快捷键 → 启用系统全局快捷键 | 关闭。开关两态。其下固定显示 ⌘⇧⌥R「开始 / 停止」、⌘⇧⌥P「暂停 / 继续」，然后是窗口内 Tab 与回车提示。 | Runtime 提供全局注册接口时可编辑。应用时注册或注销，已启用的配置在启动时重新尝试注册。注册成功才可在其他窗口有焦点时使用。R 仍受开录条件约束，倒计时中再次按 R 可取消。P 仅在引擎支持且处于录制／暂停时有效。 |

### 应用、取消与重开

- 编辑保留在三页共用的草稿中，切页可继续编辑。「应用」只提交改过的可编辑字段，成功后关窗。提交期间显示「应用中…」并阻止重复提交。没有改动时直接关窗且无配置写入。
- 目录不合规、前缀不合法或全局快捷键注册失败时，设置窗保留草稿，页脚上方显示对应提示。提交前失败时保留已应用值并恢复已暂改的目录或注册状态。进入倒计时、启动或录制时，控制台切到录制栏并关闭设置窗。忙状态下若仍收到提交，显示录制结束后可应用的提示并拒绝写入。
- 应用开始前，「取消」、页内 ×、Esc 和系统红色关闭按钮分别放弃未应用的草稿。应用成功或正常关闭后，待命控制台恢复「录制设置」焦点，Tab／Shift+Tab 从该入口继续。录制切换导致的自动关窗随录制控件更新焦点。应用期间的系统红色关闭按 D4 验证。
- 重开设置读取已应用值。macOS 有配置存储时，正常退出后使用同一配置启动，从 `~/Library/Application Support/com.opendesk.screen-recorder/settings.json` 读回。没有可用的配置存储时，应用值只在本次会话有效。启动时若快捷键重新注册失败，控制台提示检查权限或冲突，已保存的开关值保留。[控制台接线](native-app.js) · [配置存储](native-runtime.js)

### 实窗入口与取证

- 开发 CLI 从仓库根目录运行 `./dist/opendesk -app apps/screen-recorder -console-mode script`。空白配置、权限拒绝和故障注入使用独立测试账户或已有且已验证的隔离启动器，先记录其实际配置路径，不改当前用户配置或全局权限。签名 Finder 从 Finder 双击候选，或执行 `open "<签名候选的绝对路径>/OpenDesk Screen Recorder.app"` 无应用参数启动，在实际启动身份下确认测试配置与输出目录。两个入口均先核对实际加载源码、Runtime/UI host 及目标 PID／窗口 ID。涉及捕获时核对 Bridge/Helper 与所需权限。
- 桌面输入前检查并持有 `.runtime/tests/screen-recorder/macos-desktop-active.lock`。使用独立配置与输出目录，只截图目标窗口。采集限获准的非敏感取景。区域用例在确认选区前和开录前各核对一次显示器 ID 与 X、Y、宽、高，任一不符即停止该批。证据写入 `.runtime/tests/screen-recorder/` 的本批目录，确认本批进程退出后释放锁。单段约 10 秒，每批桌面占用最多 5 分钟。[真机录屏测试时长](NEXT.md#真机录屏测试时长)

### 涉及成片时的字段断言

固定其他字段，只检查本次改动影响的输出。许可或取景条件不足时记为未运行。

- 帧率或分辨率上限。帧率可用持续变化的测试窗，应用 24 帧/秒后核对 `ffprobe` 流信息与帧时间戳。分辨率选 720p 时，用源高度大于 720 像素的测试窗，核对成片 ≤1280×720，画面保持源比例，允许偶数像素取整。取受影响的流信息，分辨率用例同时记源像素尺寸。
- 鼠标指针。在获准测试窗的标尺内沿计划路径移动指针，取样对应时刻的帧，按应用值检查系统指针显示或隐藏。
- 格式。打开保存页记录默认格式，回到控制台记录实际来源与格式。分别在 OpenScreen 和系统引擎路径对照回执中的引擎、扩展名及容器，用 `ffprobe` 检查容器与视频流并全量解码。OpenScreen 对应 `.mp4` / `video/mp4`，系统引擎对应 `.mov` / `video/quicktime`。
- 保存目录或前缀。只改路径计算时用夹具核对录制入口收到的输出路径。涉及实际成片发布时，应用独立目录或 `A-test_1`，核对回执指向的实际成片位于该目录或名称以 `A-test_1-` 开头。若改到清空目录，核对隔离身份的默认目录。仅当「打开目录」接线受改动时，再核对 Finder 打开的确切目录。

已有实测按各自的加载身份和构建保留。[本页开发 CLI 记录](#最小实窗检查记录2026-12-03) · [无效路径提示复测](#无效保存路径) · [签名候选 06 记录](../../.runtime/tests/screen-recorder/macos-menu-window-01a239c5/INDEX.md#候选-06)

### 设置验收的固定断言（2026-12-04 增量）

目标是让用户在开录前辨认下一次录制的参数、保存位置和快捷键状态，能安全放弃草稿，并能从错误回到可用状态。以上字段表是当前原生行为基线；正式预览提供视觉结构依据。下面的 `S` 编号与[本批逐项测试及证据](../../.runtime/tests/screen-recorder/manual-acceptance-20261204/TEST-MATRIX.md#设置增量矩阵)对应。通过必须有实际观察，源码或夹具结论单独标记。

| ID | 可执行条件与判定 |
| --- | --- |
| S00–S02 入口、初值与布局 | 待命入口为 90×36 pt 的可聚焦文字按钮；一次打开一张设置窗，从录制页开始。首次空白配置按字段表；已有配置只判断读回，不当作默认值证明。三页字段顺序、文案、可编辑性正确，应用与取消始终可达。常规宽 540 pt、窄宽 390 pt 分别检查；系统限制尺寸时记实际值，不缩放截图充数。 |
| S03–S05 录制参数 | 帧率枚举 24/30/60，分辨率上限 720/1080/2160，倒计时 0/3/5/10。逐项选择并切页，草稿不丢且尚未影响控制台；应用后重开读回。显示指针两态。非法枚举用现有离线夹具验证，不靠手输 select。倒计时取消与到期启动分子项：取消只证明零输出；受控夹具分别验证0/3/5/10秒阈值前不启动、到期只启动一次，实窗必要到期分支合并主路径。输出效果另按成片断言，不用设置读回证明。 |
| S06–S08 保存边界 | 目录新输入去首尾空白；空值恢复默认。已有规范目录末尾含空格时，无改动应用或仅修改其他字段，目录应逐字符保留。已有规范绝对目录有效；相对路径、`~` 字面量、不存在目录、普通文件、符号链接路径无效。目录长度 1024/1025 的控件限制与路径存在性分别判定，不把任意长字符串当作有效目录。前缀 1/40 字符有效；空值、内部空格、斜杠、点、emoji 无效；41 字符输入应被控件限制在 40，越界 profile 由离线校验拒绝。允许的汉字范围和 trim 规则按字段表。 |
| S09–S12 草稿与提交 | 改录制和保存两页再切回，两页草稿均保留；取消、页内 ×、Esc、系统红色关闭分别重开，读回旧值且无写入。有效应用一次提交两页，显示应用中并防重复，成功关窗。无改动应用不写文件。校验或注册失败留窗保留草稿，已应用值及提交前暂改副作用回滚；写入后的引擎/权限刷新失败另记提交阶段，不推断原子回滚。 |
| S13–S15 持久化与快捷键 | 正常退出、同一候选和同一配置重启后读回已应用值；只关闭重开不等于持久化通过。快捷键默认关闭、组合键固定不可编辑。启用成功后在非敏感测试窗中验证 R/P 路由；关闭后按键不产生录制动作。部分注册冲突与权限错误保留窗、显示具体原因、撤销本次部分注册；启动重注册失败保留已存开关但提示失败，不能暗示已可用。 |
| S16–S18 键盘与禁用 | 常规和窄窗逐页从实际初焦点遍历，核对每个可见启用的设置控件恰好到达一次，再用 Shift+Tab 反向核对。入口、页签、字段、页内关闭和页脚均须有可辨焦点；记录宿主标题栏或键盘是否离开设置窗。分别用 Return 和 Space 操作已聚焦的对应按钮，核对实际切页或关闭结果。正常应用及四种关闭各自核对入口焦点、Tab 相邻控件及 Shift+Tab 相邻控件。MOV 禁用帧率/分辨率并说明原因；格式或全局注册能力缺失各验说明。应用其他字段后，对照配置并恢复能力核对旧值。 |
| S19–S21 错误与忙状态 | 前缀、目录、快捷键冲突/权限错误逐一命中具体提示；在 540/390 pt 和真实第二显示条件确认提示不遮页脚、可读且可恢复。倒计时取消无启动/文件；启动、录制、暂停、保存不允许改设置，遗留提交拒绝写入。屏幕权限拒绝时设置仍可查看，开始禁用；复查后仅在真实获准时恢复，复查不自动开录。系统权限和保存不可写故障在隔离环境操作。 |
| S22 第二显示条件 | 使用第二真实显示器，或第二真实系统显示模式/缩放，记录显示 ID、逻辑桌面、backing scale、原始截图像素和三页外框尺寸。按 S02/S16/S19 验证布局、完整双向键盘和错误；Esc 关闭首个控制台样本与稍后焦点要在第二条件仍有效时取得，并验证正反继续导航。末尾另验显示和控制台几何恢复。 |
| S23 格式接线 | MP4改MOV取消不切引擎；应用MOV切系统引擎、回主显示器并刷新权限；重开读MOV偏好。显式选显示器/窗口后当前为MP4但偏好仍MOV；同配置正常重启仅在能力可用时恢复MOV；再应用MP4恢复对应引擎。确认区域时核对沿用当前引擎。偏好 MOV、当前 MP4 时直接应用未改值，无配置写入且保持 MP4；禁用格式时提交其他字段，保留原偏好。每个分支分别读取偏好与控制台格式，成片按上节独立取证。 |

对已复现的写入后权限复查异常，应用完成后关窗，控制台提示「默认格式已保存，请重新检查屏幕录制权限」，开始录制暂时禁用。重开读回已应用值。D4 继续记录关闭竞态与更一般的提交后故障处理。 [设置接线夹具记录](../../.runtime/tests/screen-recorder/settings-contract-20261204/settings-app-fixture.log)

错误显示以 `native-preferences-ui.js` 的 `applyError()` 为可追溯基线：非法前缀、目录不可用、忙状态、快捷键占用及注册权限失败必须区分；未知失败显示通用提示并保留错误日志。应用已完成但关窗失败时应显示「设置已应用，关闭窗口失败。」；不能称作未保存。实际目录不可写属于录制发布失败，不等于目录输入校验失败。

### 原型差异与待决项

这些差异不以重写 UI 或降低门槛解决。本批按现有原生字段表定义手测，涉及产品取舍的项保持 `待决`；专家验收不能宣称全部预览对应已通过。

| 待决项 | 两种可判定的产品选项 | 决策前的测试范围 |
| --- | --- | --- |
| D1 画质和分辨率 | A 预览采用引擎控制和 720/1080/2160 三档上限，按实际引擎呈现可用性。B 将标准/高清/无损和原始尺寸纳入产品，先定义逐引擎配置映射、不可用状态及原尺寸的成片判据。 | S03/S18 继续核验当前三档与能力禁用。两侧对应性、预设和原始尺寸的取舍待决。 |
| D2 目录和前缀 | A 预览支持空目录回落默认、1024 字符及文件名前缀。B 采用预览的必填目录、120 字符且界面无前缀，先定义现有空路径、长路径和自定义前缀的读回及迁移规则。 | S06–S08 继续核验现实现的允许值、错误和恢复。产品字段及兼容契约待决。 |
| D3 快捷键和枚举 | 快捷键选项 A 固定 ⌘⇧⌥R/P 加启用开关，或 B 可编辑并逐条验证冲突、注销和重启注册。枚举另选 A 24/30/60 帧及 0/3/5/10 秒，或 B 原型 30/60 帧及 0/3/5 秒，后者须定义历史 24 帧与 10 秒配置如何读回。 | S03/S05/S14–S16 按当前能力和现场按键检查，分别记录两项产品选择。 |
| D4 提交与关闭竞态 | A 应用期间令系统关闭等候结算，明确成功关窗或留窗恢复。B 允许系统关窗，明确提交前或提交中的关闭是否继续提交，以及重开如何告知真实状态。两项都须明确配置写入后引擎/权限刷新报错时，是保留偏好并提供重试，还是补偿写回并验证副作用恢复。 | S11 正常、无改动和提交前失败继续验。按读草稿、提交前失败、写入后刷新失败、已应用但关闭失败记录证据。只在断点可控时验证系统关闭竞态，结果按写入次数、读回值、控制台摘要和焦点判定。 |

### 当前安装候选的观察范围

2026-12-04：Finder 安装版 0.12.0-dev / Runtime 2.12.0，入口 SHA-256 `77bef79f…`，PID 86662 / UI Host 86679。录制设置窗 22634 的三页在 540 和 390 pt 宽均保留截图；高度分别 462/391/460 pt。当前屏幕 1728×1117 pt、backing scale 2，入口为 90×36 pt。两种真实显示条件共12张布局截图未见关键内容裁切或页脚遮挡；第二条件为临时1920×1200 pt、backing scale1，使用既有forAppOnly工具，退出后已恢复1728×1117 pt @2×。仅验证局部 Tab/Shift+Tab 的帧率↔分辨率焦点、Esc 关闭且焦点恢复、取消关闭、重开首显录制页。自绘设置 AX peers 未报告字段焦点，以对应焦点截图为证；控制台 AX 可读回恢复焦点。配置文件观察前后均不存在，没有应用设置或启动录制。第二条件Tab焦点可见，Shift+Tab帧未辨清焦点，反向焦点证据未通过；完整键盘遍历、错误、编辑/持久化和成片均未运行。详见[观察索引](../../.runtime/tests/screen-recorder/manual-acceptance-20261204/settings-20261204/OBSERVATIONS.md)。

## 桌面点选与窗口生命周期验收

### macOS 来源浮层与相邻入口

来源使用独立可信浮窗，定位参考控制台和所在显示器工作区。短页随内容收紧。显示器列表独立滚动，标题、类型和底部操作保持可见。权限不足时，相应页说明原因并显示「打开系统设置」。取消、页内 × 和 Esc 放弃草稿并把焦点交回来源入口。确认显示器和点选窗口只更新来源。进入桌面点选或区域选择后，单独验证选取结果与取消回退。

来源页在窗口入口就近显示「仅录制选中的窗口，其他窗口遮挡时仍可录制」。点击「窗口」直接进入高亮点选。当前为窗口来源时，可从「选择窗口」重选。窗口摘要分别显示实际格式和选中的标题，长标题省略，悬停提示与辅助功能名称保留完整标签。区域页说明「录制框内的桌面画面，其他窗口移入框内也会入镜」，同时显示本次格式。MOV 区域在选区外留出可见的停止栏位置，录制栏固定在安全位置。没有可用位置时提示缩小选区并停止启动。

预检使用兼容的签名 Runtime、独立配置与合成 A/B 窗口。控制台验 860／580 pt、展开与收起、工作区边缘及另一真实显示条件。取同批待命、各页、滚动前后、关闭、重开的外框与 AX 记录，核对控制台窗口 ID、位置、宽度、高度和折叠状态。另留一轮完整前后向 Tab 证据，核对焦点进入显示器列表时可滚到焦点行，关闭后入口继续导航。来源操作全程核对零录制启动和零视频输出。

同批核对自动停止的时长预设、截图的取景和结果、排除窗口的搜索／计数／移除与列表滚动。定时录制验空列表和编辑页，录制设置复用 S02/S16/S17/S19/S22，声音分别验原生菜单及独立设置窗。按各自机制记录几何、关闭与返回焦点。[本批逐项矩阵](../../.runtime/tests/screen-recorder/manual-acceptance-20261204/TEST-MATRIX.md#来源浮层增量矩阵)

### 窗口与录制生命周期

点击「录制来源 → 窗口」直接进入桌面点选。移动鼠标高亮光标所在的可录窗口，单击选定后返回控制台，由用户显式开始录制。

以 A/B 两扇非敏感测试窗口为同一布景。A 显示动态计数和四角标记，B 使用明显不同的图案，录屏控制台和录制栏以文字及停止图标识别。记录应用 PID、窗口 ID 与边界、显示器 ID、逻辑选区及取点。每段保留操作时间线、引擎与回执，完整解码并检查动作前后和末帧。最小化、隐藏、关闭分别取证，记录动作后是继续更新、保留最后有效帧还是产生其他行为。

| 对照场景 | 通过条件 |
| --- | --- |
| 窗口 MP4 · 遮挡 | B 和录屏控件先后覆盖 A。成片中 A 的计数持续变化，B 的图案、桌面与录屏控件均不入镜。 |
| 窗口 MP4 · 移动和缩放 | 同一窗口 ID/PID 随 A 移动继续录制。缩放后检查四角、源内容比例及等比留边，拒绝拉伸和切换来源。 |
| 窗口 MP4 · 弹层和独立窗口 | 分别打开 A 内绘制的弹层、具备独立 ID 的对话框、浮窗或菜单。内绘弹层随 A 入镜，按实际窗口归属记录其余结果。需要同时录入独立窗口时，在区域页录两者可见画面。 |
| 区域 MP4／MOV · 桌面对照 | B 移入及移出固定矩形时分别入镜与消失。A 移走后，成片保留同一显示器坐标，露出原位的桌面布景。逐引擎验证控件、选区边框和倒计时排除。开启的叠加效果按各自配置单独验证。 |
| 区域 MOV · 控件位置 | 开录前能读到栏位限制，正常录制时栏在选区外且停止可达。尝试拖动时维持栏位，无可用栏位时显示缩小选区提示且无产物。 |

OpenScreen 窗口使用 ScreenCaptureKit 的 desktopIndependentWindow 过滤器。区域 MP4 使用显示器过滤器，排除录制栏窗口 ID 后裁剪固定区域。区域 MOV 使用系统录制，控制台事先收起，选区工具先关闭，录制栏放在区域外。录制期间使用默认效果配置做遮挡对照。[Apple WWDC22](https://developer.apple.com/videos/play/wwdc2022/10155/) · [OBS macOS Screen Capture Source](https://obsproject.com/kb/macos-screen-capture-source)

| 场景与运行入口 | 前置条件与动作 | 通过条件 | 证据与状态 |
| --- | --- | --- | --- |
| 窗口来源入口，开发 CLI 与签名 Finder | 在待命控制台打开「录制来源」并选「窗口」 | 直接打开桌面选择器。单击选中真实窗口。取消时保留当前来源并恢复焦点 | 实窗、AX、动作、目标窗口 ID 和 PID、确认与取消后的来源 |
| 高亮、单击 A，开发 CLI 与签名 Finder | 屏幕录制已授权，A/B 可见。打开「录制来源 → 窗口」，移过 B 与 A 再单击 A。返回后开始并手动停止 | 只高亮命中的窗口，一次点击后退出点选。控制台的来源栏可读并显示 A，回执中的窗口 ID/PID 与布景一致，保存仅含 A 的一条可播放 MP4 | 目标窗口及遮罩截图、动作、回执、ffprobe、解码与首中末帧。CLI 单击 A 与手停成片通过，来源标题被裁切，双向悬停及 Finder 待测 |
| Esc 取消，开发 CLI 与签名 Finder | 已选 A 或已有显示器来源。再次进入点选，悬停 B 后按 Esc | 返回控制台并提示取消，原来源和格式仍在，选窗遮罩关闭，无新增成片 | 取消前后的来源和焦点、遮罩与文件清单。CLI 以显示器为原来源通过，A 为原来源及 Finder 待测 |
| 开录前关闭 A，开发 CLI 与签名 Finder | 点选 A，记录输出目录清单，用夹具关闭 A，点击开始或观察来源即时失效 | 提示来源变化并要求重选，清除失效来源，其他窗口不会替代 A。无新录制回执或输出文件 | 关窗时间、提示实窗、窗口 ID 和目录前后对比。当前载荷完整实窗待测 |
| 录中关闭 A，开发 CLI 与签名 Finder | 开录并确认计时，测试身份具备检测所需权限。保留 B，几秒后关闭 A | 无需手停即及时结束并报告已保存或保存失败。记录从关窗至提示的用时；本轮不设无依据的硬阈值。成功时只产出一条成片，界面、回执、ffprobe 和播放器时长一致，末尾无关闭动画造成的黑帧。失效来源清除，再录必须重选 | 动作时间线、`window-closed` 回执、提示、重选状态、全量解码、首中尾帧与播放器回执。历史 CLI 与当前 Finder 状态见实测记录 |
| 录中最小化 A，开发 CLI 与签名 Finder | 选 A 开录，确认计时后用系统黄钮最小化 A，等待并手停 | 继续录制，计时持续，等手停才保存。成片动作后的画面仍只来自 A，可保留 A 的最后有效画面 | 操作与持续计时、停录回执、全量解码、动作后帧。历史 CLI 组合场景已观察继续，独立成片及 Finder 待测 |
| 录中隐藏 A 的应用，开发 CLI 与签名 Finder | 选 A 开录，从其所属 App 执行系统隐藏动作，等待并手停。使用另一应用或布景能力保持 B 可见，记录窗口归属 | 继续录制，计时持续，等手停才保存。成片动作后的画面仍只来自 A，可保留 A 的最后有效画面 | 操作与持续计时、停录回执、全量解码、动作后帧。历史 CLI 组合场景已观察继续，独立成片及 Finder 待测 |

## 定向实窗复测（2026-12-03）

### 并行更新后的固定入口（10:48）

**启动受阻，实窗未测。** 并行更新将 Recorder 升至 0.10.1-dev，并改动了自动关窗后的控制台恢复。固定入口实际载入 `native-app.js` 的 `0031cb902c26d53366c770d91cd8237d5acb1537d08b96c7e5032d53e5bc684b`，与本批启动前后快照一致。Runtime 2.8.0 在 `createTrustedWindow` 拒绝了 `chrome` 字段，UI host 未启动，因此点选、录中关窗与保存路径均未能在 0.10.1-dev 上实测。退出后复核了本批进程和共享锁。以下实窗结果适用于并行更新前的 0.10.0-dev 载荷。 [失败日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-oqa2uskw/app.log) · [载荷核对](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-oqa2uskw/load-check.json) · [退出](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-oqa2uskw/cleanup.json)

### 0.10.0-dev 源码与实际加载

master 与本地 origin/master 均为 `066f379b5bd39471572aea7c874f4eebee325d7a`。共享工作区有并行改动，本轮只更新质量文档。固定入口从仓库根目录运行 `./dist/opendesk -app apps/screen-recorder -console-mode script`，使用 Runtime 2.8.0／Recorder 0.10.0-dev。入口 `apps/screen-recorder/native-app.js` 与 Runtime 快照的 SHA-256 一致（`6be5bdcc0e68f099c2156a98c612d0f67e253ab7e9d490b8d49e694889350538`）。Runtime／UI host 的签名标识分别为 `com.opendesk.cli`／`com.opendesk.cli.ui-host`，同入口预检的辅助功能与屏幕录制均已授权。固定批次 Runtime／UI host 为 53194／53203，桥接与采集 helper 来自工作区 `bin/macos`，产物早于相关 Swift 源码。 [进程与路径](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/active.json) · [入口哈希](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/load-check.json) · [载荷哈希](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/payload-before.json) · [实际桥接进程](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/recording-processes.json) · [权限](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/permissions-cli.json)

另在本轮证据目录执行 `build.sh --build-only`，把当前源码构建的桥接与 helper 放入隔离 App Mode 副本。副本沿用同一 Runtime／UI host 与同一 JS 入口哈希，Runtime／UI host 为 55416／55437，桥接上报辅助功能可用。两批 manifest 均启用单实例，各自只观测到一对录屏 Runtime／UI host。第二次启动唤回未测。已核对本轮 Runtime、UI host、夹具和录制进程退出，桌面锁已释放。 [构建日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-bridge-build.log) · [helper 回执](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-bridge/helper-receipt.json) · [隔离载荷](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-app-payload.json) · [实际启动](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/active.json) · [固定入口退出](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/desktop-exit-check.json) · [隔离批次退出](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/desktop-exit-check.json)

### 桌面点选

**功能通过，标题完整性未通过。** 「录制来源 → 窗口 → 桌面点选…」直接进入桌面遮罩。「窗口」页同时显示搜索、列表和「确认来源」。点选路径无需选择列表行或再次确认。悬停 B、A 分别出现蓝色高亮。Esc 关闭遮罩，提示「选窗已取消 · 保留当前来源」，且保持「全屏 · 屏幕 1 · MP4」，实窗单击 A 一次即应用并返回控制台。860 pt 控制台能读到「窗口 · MP4」，选中标题显示为 `fixture — OpenDesk Tes...`，AX 读到了完整 A 标题。 [窗口页](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/02-source-window-controls.png) · [悬停 B](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/03-hover-b.png) · [悬停 A](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/05-hover-a.png) · [取消后](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/04-picker-cancel.png) · [标题实窗](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/06-selected-a.png) · [AX](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/06-selected-a.ax.json) · [动作日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/actions.jsonl)

### 录中关窗与成片

**固定入口未通过。** 计时约 00:09 时关闭 A，B 保持打开。观察 12 秒仍在录制（00:22），未出现自动停止、保存提示或回执，来源清除未能在此状态核验。退出时产出一条 MP4，回执无 `stopReason`，回执 24.065 秒，文件 10.330 秒。完整解码 298 帧，首帧和中帧仅有 A；末段变暗，10.285 秒处最终帧为黑画面。 [动作日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/actions.jsonl) · [关窗后仍在计时](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/10-after-close.png) · [B 仍开着](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/11-fixture-b-after-close.png) · [退出回执](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/result.json) · [媒体检查](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/media-check.json) · [黑色末帧](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-8bwr4znb/final-decoded-frame.png)

**当前 Swift 隔离构建通过本轮定向检查。** 发出关闭 A 后约 1.36 秒显示「目标窗口已关闭 · 已保存」，距观察到 A 消失约 0.70 秒。B 保持打开，来源变为「未选来源」，开始键禁用。只生成一条 920×594 H.264 MP4，回执为 `window-closed` 且目标 ID／PID 匹配 A。界面显示 00:10，回执 10.218 秒，ffprobe 为 10.218333 秒。完整解码 294 帧，首、中、最终帧均只见 A 和两处标记，未见 B、桌面或录制栏。最终帧在 10.185 秒，亮度扫描未发现黑帧。默认 FFmpeg 空输出报重复 DTS，两份成片的视频包 DTS 均严格递增，按源时间基完整解码无诊断。播放器自然播放到末尾待测。 [动作日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/actions.jsonl) · [关窗耗时](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/close-timing.json) · [保存实窗](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/10-after-close.png) · [回执](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/result.json) · [媒体检查](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/media-check.json) · [首帧](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/first-decoded-frame.png) · [中帧](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/middle-decoded-frame.png) · [最终帧](../../.runtime/tests/screen-recorder/window-close-retest-20261203/fresh-cli-su8enb30/final-decoded-frame.png)

### 无效保存路径

**固定入口通过首屏视觉检查。** 单独启动后在「录制设置 → 保存」应用无效相对路径，约 1.1 秒后的首屏截图在页脚上方看到完整红字「保存目录不可用，请输入一个已存在的绝对路径，或留空使用默认目录」。设置保持打开，测试配置未写入，取消后正常退出。本次 AX 快照未取得这条错误文本。 [首屏实窗](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-s9blg21h/12-invalid-path-immediate.png) · [配置与实测结果](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-s9blg21h/checks.json) · [动作日志](../../.runtime/tests/screen-recorder/window-close-retest-20261203/cli-s9blg21h/actions.jsonl)

## 最小实窗检查记录（2026-12-03）

设置批次与窗口手停批次各自记录实际载荷。两批之后，工作区出现并行加入的窗口搜索、列表确认和「桌面点选…」按钮。当时的载荷与桌面占用记录附后。并行矩阵中将搜索列为选窗条件的 R7、P3 也需按原始点选要求收口。[当前窗口入口源码](native-console.html#L124) · [新版载荷记录](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-czuv5svd/payload-before.json) · [桌面占用记录](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-czuv5svd/desktop-lock-owner.json) · [并行矩阵](../../.runtime/tests/screen-recorder/r15/closure-066f379b/goal-01a237fa/MATRIX.md)

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 代码已核对 | 工作区 master 基线 066f379b，仍包含并行未提交改动。检查了控制台设置入口、三页控件和设置保存、点选接线。录屏质量文档记录现有设置值，尚无依据的产品改动列为待确认 | [控制台](native-console.html) · [设置面板](native-preferences-ui.js) · [入口与应用设置](native-app.js) |
| 开发 CLI 实际加载 | 从根目录执行上面的 CLI 命令。Runtime 2.8.0，Recorder 0.10.0-dev，辅助功能与屏幕录制预检已授权。应用报告的入口哈希与采集前后工作区文件一致。点选批次实际 Runtime PID 95894、UI host PID 95929、控制台 ID 2310。manifest 启用单实例，启动前无已知竞争录屏进程，本批只观测一对 Runtime/UI host。重复启动唤回单独待测 | [设置批次身份](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/active.json) · [权限](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/permissions-cli.json) · [点选批次身份](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/active.json) · [载荷哈希](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/payload-before.json) · [退出](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/cleanup.json) |
| 设置实窗视觉 | Retina 2×，设置三页宽 540 pt，页高分别为 462、391、460 pt。默认页主要标签、控件和页脚按钮完整，对齐一致，页底有留白但没有大面积空白。无效目录应用后出现滚动条，错误首屏无可读提示。来源栏在 860 pt 下裁掉已选 A 标题第二行的下半截，来源的 AX 名称可读。 | [录制](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/01-recording-default.png) · [保存](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/02-storage-default.png) · [快捷键](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/03-shortcuts-default.png) · [无效目录首屏](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-haquu_af/08-invalid-folder.png) · [选 A 后来源栏](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/13-selected-a.png) |
| 设置功能 | 关闭指针并应用后，重开仍为关闭，测试配置确已写入。取消临时修改后重开仍为开启，应用与取消两次都取到设置入口有焦点。相对路径提交后，设置留窗并保留旧配置。录制 A 时设置入口隐藏 | [设置结果](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/checks.json) · [取消焦点](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/04-cancel-focus.ax.json) · [应用后重开](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-f34l4swp/07-apply-reopened.png) · [录制栏](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/14-recording.png) |
| 点选与成片 | Esc 保留显示器来源和 MP4。悬停 A 高亮，单击退出遮罩并选 A。手停只产生这一条 5.178 秒的 920×594 MP4，默认路径和前缀相符，完整解码通过，首、中、最后一帧均含 A 的名称和两处标记，没有 B、桌面或录制栏。播放器自然播完待测。 | [A 高亮](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/12-picker-a-crop.png) · [Esc](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/11-picker-cancel.png) · [回执](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/result.json) · [ffprobe](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/ffprobe.json) · [最后一帧](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/final-decoded-frame.png) |
| 历史 CLI 关窗成片复核 | 同一历史片依次记录最小化、隐藏和关闭。先前两个动作后保持录制。最终关闭至「目标窗口已关闭 · 已保存」约 1.17 秒，来源被清除。只输出一条 5.937 秒 MP4，界面按整秒显示为 00:05。全量解码完成，FFmpeg 空输出报告重复 DTS。末段随关闭变暗，5.903 秒处的最终解码帧为黑画面，关窗成片条件未通过，播放器自然播放也未验证。后续分段验证最小化和隐藏。 | [历史身份](../../.runtime/tests/screen-recorder/close-active/live-eyfeuv0b/provenance.json) · [保存实窗](../../.runtime/tests/screen-recorder/close-active/live-eyfeuv0b/saved.png) · [回执](../../.runtime/tests/screen-recorder/close-active/live-eyfeuv0b/result.json) · [完整解码及 ffprobe](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/historical-close-check.json) · [全帧亮度时间线](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/historical-close-frame-luma.txt) |
| 签名 Finder | 集成候选 01 为 Runtime 2.9.0／Recorder 0.10.0-dev，历史无参数启动核对过实际加载和屏幕录制授权，当时辅助功能拒绝。本轮直接执行候选内二进制的只读预检返回屏幕录制、辅助功能已授权。Finder 无参数运行的辅助功能与设置、窗口生命周期仍待同身份取证。并行 Finder 整屏成片通过保存和解码，取景范围未通过，见并行结论。 | [候选身份](../../.runtime/tests/screen-recorder/macos-user-journey-20261203/candidate-integrated-01/candidate-provenance.json) · [本轮直接调用预检](../../.runtime/tests/screen-recorder/first-use-key-ui-20261203/cli-8cgg4nmg/permissions-finderCliInvocation.json) · [并行结论](../../.runtime/tests/screen-recorder/macos-user-journey-20261203/FINAL-RESULTS.md) |
