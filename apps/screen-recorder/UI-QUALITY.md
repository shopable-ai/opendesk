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

## 录制设置目标与验收

从 macOS 待命控制台右上角「录制设置」打开独立窗口。每次打开先显示「录制」，其后可切换「保存」「快捷键」。原生窗口外框标称宽 540 pt，初始页高依次为 462、391、460 pt（含系统标题栏；正文、截图像素与外框尺寸分别记录）。切页保留当前宽度，正文可滚动，错误提示位于页脚上方。

正式预览用于对照入口与三页结构。预览的画质档位、目录输入和可编辑快捷键是浏览器模拟。原生控件顺序、默认值和校验以本节为准。[预览设置规格](prototype/UI-SPEC.md#14-录制设置) · [原生设置面板](native-preferences-ui.js)

### 字段顺序、默认值与生效时机

以下默认值以独立空白配置首次启动的 macOS 控制台为准。可编辑条件在打开设置窗时取自当时的引擎或宿主能力。禁用项仍显示已应用值，其他字段的提交保留该值。

| 页面与字段 | 默认值与输入边界 | 启用条件与生效时机 |
| --- | --- | --- |
| 录制 → 帧率 | 30 帧/秒。可选 24、30、60。 | 当前引擎报告支持视频参数时可编辑。应用后用于下一次支持该参数的录制。系统 MOV 路径禁用此项。 |
| 录制 → 画质 | 固定显示「由录制引擎控制」，只读说明。 | 由当前引擎决定。 |
| 录制 → 分辨率上限（保持比例） | 1080p。可选 720p、1080p、2160p。 | 与帧率使用同一能力条件。应用后按下一次录制的源尺寸等比约束在该档的 16∶9 像素框内，允许编码偶数像素取整。 |
| 录制 → 显示鼠标指针 | 开启。开关两态。 | 待命可编辑。应用后传给下一次录制。 |
| 录制 → 倒计时 | 3 秒。可选关闭、3、5、10 秒。 | 待命可编辑。应用后用于下次手动开始，包括全局开始快捷键。定时任务按到期直接进入启动。 |
| 保存 → 格式 | MP4。可选 MP4、MOV。 | 当前能力报告区域录制可用时可编辑。改值并应用会切换 MP4／OpenScreen 或 MOV／macOS 系统引擎，同时回到主显示器来源并刷新权限。重新点选或确认窗口、显式选择显示器均切到 MP4，确认选区沿用当时引擎。重开显示已保存的格式偏好，当前录制格式看控制台摘要。用同一配置重启时，区域能力可用才恢复 MOV 引擎。 |
| 保存 → 保存目录 | 空白，使用 `~/Movies/OpenDesk Screen Recorder/`。输入最多 1024 字符，去除首尾空白。自定义路径须为已存在的目录，使用规范绝对路径（其真实路径等于输入路径）。 | 待命可编辑。应用时校验路径。下一次产出的文件使用新目录，清空后恢复默认目录。不可写等实际写入错误由录制流程报告。 |
| 保存 → 文件名前缀 | `recording`。输入最多 40 字符，去除首尾空白后须为 1–40 个英文字母、数字、下划线、连字符或 `U+3400–U+9FFF` 内汉字。空值、内部空格和斜杠均无效。 | 待命可编辑。应用后下一份文件以该值加连字符开头，已有文件名保留。 |
| 快捷键 → 启用系统全局快捷键 | 关闭。开关两态。其下固定显示 ⌘⇧⌥R「开始 / 停止」、⌘⇧⌥P「暂停 / 继续」，然后是窗口内 Tab 与回车提示。 | Runtime 提供全局注册接口时可编辑。应用时注册或注销，已启用的配置在启动时重新尝试注册。注册成功才可在其他窗口有焦点时使用。R 仍受开录条件约束，倒计时中再次按 R 可取消。P 仅在引擎支持且处于录制／暂停时有效。 |

### 应用、取消与重开

- 编辑保留在三页共用的草稿中，切页可继续编辑。「应用」只提交改过的可编辑字段，成功后关窗。提交期间显示「应用中…」并阻止重复提交。没有改动时直接关窗且无配置写入。
- 目录不合规、前缀不合法或全局快捷键注册失败时，设置窗保留草稿，页脚上方显示对应提示。提交前失败时保留已应用值并恢复已暂改的目录或注册状态。进入倒计时、启动或录制时，控制台切到录制栏并关闭设置窗。忙状态下若仍收到提交，显示录制结束后可应用的提示并拒绝写入。
- 「取消」、页内 ×、Esc 和系统红色关闭按钮在编辑时都放弃未应用的草稿。应用成功或正常关闭后，待命控制台恢复「录制设置」焦点，Tab／Shift+Tab 从该入口继续。录制切换导致的自动关窗随录制控件更新焦点。
- 重开设置读取已应用值。macOS 有配置存储时，正常退出后使用同一配置启动，从 `~/Library/Application Support/com.opendesk.screen-recorder/settings.json` 读回。没有可用的配置存储时，应用值只在本次会话有效。启动时若快捷键重新注册失败，控制台提示检查权限或冲突，已保存的开关值保留。[控制台接线](native-app.js) · [配置存储](native-runtime.js)

### 实窗入口与取证

- 开发 CLI 从仓库根目录运行 `./dist/opendesk -app apps/screen-recorder -console-mode script`。空白配置、权限拒绝和故障注入使用独立测试账户或已有且已验证的隔离启动器，先记录其实际配置路径，不改当前用户配置或全局权限。签名 Finder 从 Finder 双击候选，或执行 `open "<签名候选的绝对路径>/OpenDesk Screen Recorder.app"` 无应用参数启动，在实际启动身份下确认测试配置与输出目录。两个入口均先核对实际加载源码、Runtime/UI host 及目标 PID／窗口 ID。涉及捕获时核对 Bridge/Helper 与所需权限。
- 桌面输入前检查并持有 `.runtime/tests/screen-recorder/macos-desktop-active.lock`。使用独立配置与输出目录，只截图目标窗口。采集限获准的非敏感取景。区域用例在确认选区前和开录前各核对一次显示器 ID 与 X、Y、宽、高，任一不符即停止该批。证据写入 `.runtime/tests/screen-recorder/` 的本批目录，确认本批进程退出后释放锁。单段约 10 秒，每批桌面占用最多 5 分钟。[真机录屏测试时长](NEXT.md#真机录屏测试时长)

### 涉及成片时的字段断言

固定其他字段，只检查本次改动影响的输出。许可或取景条件不足时记为未运行。

- 帧率或分辨率上限。帧率可用持续变化的测试窗，应用 24 帧/秒后核对 `ffprobe` 流信息与帧时间戳。分辨率选 720p 时，用源高度大于 720 像素的测试窗，核对成片 ≤1280×720，画面保持源比例，允许偶数像素取整。取受影响的流信息，分辨率用例同时记源像素尺寸。
- 鼠标指针。在获准测试窗的标尺内沿计划路径移动指针，取样对应时刻的帧，按应用值检查系统指针显示或隐藏。
- 格式。从控制台确认受影响的来源与当前格式，录制后核对引擎回执、文件扩展名和 `ffprobe` 容器信息。
- 保存目录或前缀。只改路径计算时用夹具核对录制入口收到的输出路径。涉及实际成片发布时，应用独立目录或 `A-test_1`，核对回执指向的实际成片位于该目录或名称以 `A-test_1-` 开头。若改到清空目录，核对隔离身份的默认目录。仅当「打开目录」接线受改动时，再核对 Finder 打开的确切目录。

已有实测按各自的加载身份和构建保留。[本页开发 CLI 记录](#最小实窗检查记录2026-12-03) · [无效路径提示复测](#无效保存路径) · [签名候选 06 记录](../../.runtime/tests/screen-recorder/macos-menu-window-01a239c5/INDEX.md#候选-06)

### 设置验收的固定断言（2026-12-04 增量）

目标是让用户在开录前辨认下一次录制的参数、保存位置和快捷键状态，能安全放弃草稿，并能从错误回到可用状态。以上字段表是当前原生行为基线；正式预览提供视觉结构依据。下面的 `S` 编号与[本批逐项测试及证据](../../.runtime/tests/screen-recorder/manual-acceptance-20261204/TEST-MATRIX.md#设置增量矩阵)对应。通过必须有实际观察，源码或夹具结论单独标记。

| ID | 可执行条件与判定 |
| --- | --- |
| S00–S02 入口、初值与布局 | 待命入口为 90×36 pt 的可聚焦文字按钮；一次打开一张设置窗，从录制页开始。首次空白配置按字段表；已有配置只判断读回，不当作默认值证明。三页字段顺序、文案、可编辑性正确，应用与取消始终可达。常规宽 540 pt、窄宽 390 pt 分别检查；系统限制尺寸时记实际值，不缩放截图充数。 |
| S03–S05 录制参数 | 帧率枚举 24/30/60，分辨率上限 720/1080/2160，倒计时 0/3/5/10。逐项选择并切页，草稿不丢且尚未影响控制台；应用后重开读回。显示指针两态。非法枚举用现有离线夹具验证，不靠手输 select。输出效果另按成片断言，不用设置读回证明。 |
| S06–S08 保存边界 | 目录输入去首尾空白；空值恢复默认。已有规范绝对目录有效；相对路径、`~` 字面量、不存在目录、普通文件、符号链接路径无效。目录长度 1024/1025 的控件限制与路径存在性分别判定，不把任意长字符串当作有效目录。前缀 1/40 字符有效；空值、内部空格、斜杠、点、emoji 无效；41 字符输入应被控件限制在 40，越界 profile 由离线校验拒绝。允许的汉字范围和 trim 规则按字段表。 |
| S09–S12 草稿与提交 | 改录制和保存两页再切回，两页草稿均保留；取消、页内 ×、Esc、系统红色关闭分别重开，读回旧值且无写入。有效应用一次提交两页，显示应用中并防重复，成功关窗。无改动应用不写文件。校验或注册失败留窗保留草稿，已应用值及提交前暂改副作用回滚；写入后的引擎/权限刷新失败另记提交阶段，不推断原子回滚。 |
| S13–S15 持久化与快捷键 | 正常退出、同一候选和同一配置重启后读回已应用值；只关闭重开不等于持久化通过。快捷键默认关闭、组合键固定不可编辑。启用成功后在非敏感测试窗中验证 R/P 路由；关闭后按键不产生录制动作。部分注册冲突与权限错误保留窗、显示具体原因、撤销本次部分注册；启动重注册失败保留已存开关但提示失败，不能暗示已可用。 |
| S16–S18 键盘与禁用 | 从实际初始焦点用 Tab 遍历可见且启用的按钮/输入/select，再用 Shift+Tab 反向遍历；每步焦点可见，隐藏页和禁用项不进入顺序，无键盘陷阱。三页页签目前是按钮组，不要求不存在的方向键 tablist 行为。Esc 正常退出后聚焦控制台「录制设置」，再各走一步正反导航。MOV 禁用帧率/分辨率并解释，缺少格式或全局注册能力也有对应原因；提交其他字段保留禁用值。 |
| S19–S21 错误与忙状态 | 前缀、目录、快捷键冲突/权限错误逐一命中具体提示；在 540/390 pt 和真实第二显示条件确认提示不遮页脚、可读且可恢复。倒计时取消无启动/文件；启动、录制、暂停、保存不允许改设置，遗留提交拒绝写入。屏幕权限拒绝时设置仍可查看，开始禁用；复查后仅在真实获准时恢复，复查不自动开录。系统权限和保存不可写故障在隔离环境操作。 |
| S22 第二显示条件 | 使用第二真实显示器，或由用户设置的第二系统显示缩放，记录显示 ID、逻辑桌面、backing scale、原始截图像素和三页外框尺寸，重复 S02/S16/错误可达性。只缩设置窗、浏览器 zoom、缩放图片均不算第二显示条件。 |

错误显示以 `native-preferences-ui.js` 的 `applyError()` 为可追溯基线：非法前缀、目录不可用、忙状态、快捷键占用及注册权限失败必须区分；未知失败显示通用提示并保留错误日志。应用已完成但关窗失败时应显示「设置已应用，关闭窗口失败。」；不能称作未保存。实际目录不可写属于录制发布失败，不等于目录输入校验失败。

### 原型差异与待决项

这些差异不以重写 UI 或降低门槛解决。本批按现有原生字段表定义手测，涉及产品取舍的项保持 `待决`；专家验收不能宣称全部预览对应已通过。

| 待决项 | 原型 / 当前原生 | 当前测试处理 |
| --- | --- | --- |
| D1 画质和分辨率 | 原型有标准/高清/无损、原始尺寸，原生为引擎控制及三档分辨率上限 | 不向用户承诺原生不存在的画质参数；对照时登记差异，是否改预览或扩能力待决。 |
| D2 目录和前缀 | 原型模拟目录必填且限 120，没有前缀；原生空目录合法、限 1024、有前缀 | 使用 S06–S08 判断原生；不把原型必填行为引入产品。 |
| D3 快捷键和枚举 | 原型支持编辑快捷键，帧率/倒计时选项也较少；原生固定 R/P、有启用开关 | 原生按字段表；可编辑快捷键、额外选项和快捷键 tablist 箭头行为不自动加入实现。 |
| D4 提交与关闭竞态 | 页面按钮应用中禁用，系统关闭仍属宿主行为；配置写入后还会刷新引擎和权限 | 用已有夹具核对可观察阶段；实窗未测时留缺口，不承诺系统关闭能撤销已提交写入。 |

### 当前安装候选的观察范围

2026-12-04：Finder 安装版 0.12.0-dev / Runtime 2.12.0，入口 SHA-256 `77bef79f…`，PID 86662 / UI Host 86679。录制设置窗 22634 的三页在 540 和 390 pt 宽均保留截图；高度分别 462/391/460 pt。当前屏幕 1728×1117 pt、backing scale 2，入口为 90×36 pt。六张截图未见关键内容裁切或页脚遮挡。仅验证局部 Tab/Shift+Tab 的帧率↔分辨率焦点、Esc 关闭且焦点恢复、取消关闭、重开首显录制页。自绘设置 AX peers 未报告字段焦点，以对应焦点截图为证；控制台 AX 可读回恢复焦点。配置文件观察前后均不存在，没有应用设置或启动录制。第二真实显示条件、完整键盘遍历、编辑/错误/持久化和成片均未运行。详见[观察索引](../../.runtime/tests/screen-recorder/manual-acceptance-20261204/settings-20261204/OBSERVATIONS.md)。

## 桌面点选与窗口生命周期验收

「录制来源」的窗口页提供桌面点选和按名称搜索。桌面点选时，移动鼠标高亮光标所在的可录窗口，单击选定后返回控制台。搜索时筛选窗口名称，选中目标后用「确认来源」应用。两条路径均在返回控制台后，由用户显式开始录制。

以 A/B 两扇非敏感测试窗口为同一布景。A 用两处可见标记和可变状态识别，B 用明显不同的标记，保留无重叠的取点并记录 PID、窗口 ID、边界与点坐标。最小化、隐藏、关闭分别启动独立录制取证，避免一个动作影响下一项的初始状态。每条成片完整解码，抽看动作前后和末帧，核对 A 入画且 B、桌面和录制控件均未入画。需要播放验证时从界面打开回执对应的原文件，从起点自然播放到末尾，记录播放器位置和实际时长。

| 场景与运行入口 | 前置条件与动作 | 通过条件 | 证据与状态 |
| --- | --- | --- | --- |
| 窗口来源入口，开发 CLI 与签名 Finder | 在待命控制台打开「录制来源」并选「窗口」，分别进入桌面点选和按名称搜索 | 两条路径均可选中真实窗口。搜索结果只显示匹配项，只有确认后才应用。取消时保留当前来源并恢复焦点 | 实窗、AX、动作、目标窗口 ID 和 PID、确认与取消后的来源 |
| 高亮、单击 A，开发 CLI 与签名 Finder | 屏幕录制已授权，A/B 可见。打开「录制来源 → 窗口 → 点选窗口」，移过 B 与 A 再单击 A。返回后开始并手动停止 | 只高亮命中的窗口，一次点击后退出点选。控制台的来源栏可读并显示 A，回执中的窗口 ID/PID 与布景一致，保存仅含 A 的一条可播放 MP4 | 目标窗口及遮罩截图、动作、回执、ffprobe、解码与首中末帧。CLI 单击 A 与手停成片通过，来源标题被裁切，双向悬停及 Finder 待测 |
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
