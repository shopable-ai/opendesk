# Screen Recorder UI R1.3-A · 定向修复复验（2026-12-02）

基线 master `ce1c8386539895368ad00f54e0e2dc9cc3387e50`。用户反馈：旧区域虽有八个小方块，但实线矩形+小预览弹窗不能表达专业桌面选区；录制控制栏下方重复状态/剩余时长。主控制台、工具箱及声音不重设。

**本轮 146/146 浏览器断言通过（原115项 +31项）；44 张截图，0 JS pageerror。** 被测 HTML SHA-256 `f7c051bfd5a580270fd74c09e8aa26a5ce528d76b3ffa25a78fadeedee280b32`，Chromium 144.0.7559.96。仅浏览器合成桌面，不采集任何真实屏幕/麦克风/摄像头。原生覆盖层、平台权限、真实音视频及实际 200% 浏览器缩放未执行。截图 `.runtime/tests/screen-recorder-ui/`，不入 Git。

### 设计对比与实际证据
|页面|旧问题|本轮决策及复验|截图|
|---|---|---|---|
|录制区域|小对话框、实线矩形、方形手柄、外部遮罩不明显|全视口合成桌面，透明孔、67%遮罩，L角/四边短线，整边可拖、八方向逐一实测，宽高徽标框外，键盘移动/缩放、误点击不破坏草稿、取消恢复；底部控制区不遮挡合成显示器|04-region.png / 04a-region-cutout.png / 04c-region-fullscreen.png / 21-region-320.png|
|录制中|两行剩余/重复状态说明，宽度浪费|计时与剩余同一行，普通重复说明只保留无障碍语义；暂停继续位置不变；320/390/480px 实测单行无溢出|18-recording.png / 18c-paused.png / 22-live-320.png|

### 本轮八维专项自审（非独立真人专家）
|区域|视觉|信息架构|效率|完整性|反馈|一致性|无障碍/防误操作|原生可行性|八维均值|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|录制区域|96|96|96|96|96|95|93|88|94.500|
|录制控制栏|96|96|97|95|96|96|93|91|95.000|

前六项设计子均值分别95.833、96.000，仅用于分析已改进的视觉交互，不替代正式八维门槛。选区读屏、真实桌面覆盖/坐标、录制工具栏原生焦点、入画防护、真实 200% 缩放均未验收，单维≥95门槛仍 FAIL。其余16区域本轮仅回归，**不重评分，不声称全产品达到95**。视觉回看发现窄宽数字被原生 number spinner 裁切，隐藏 spinner、保留键盘及文本数字调整后重跑全部146项；实际窄屏使用等比例16:9合成桌面而非拉伸。原先评分为旧版本历史证据。

### 参考依据
- https://www.bandicam.com/guide/record-selected-area/ 与 https://www.bandicam.com/guide/hotkeys/ ：边角及键盘尺寸。
- https://support.techsmith.com/hc/en-us/articles/39968968889101 ：手柄与宽高。
- https://support.apple.com/en-ie/102618 ：直接在桌面拖边。
- https://www.apowersoft.com/faq/how-to-use-apowerrec.html ：自定义/固定区域、浮栏与工具；不复制品牌素材。
- https://www.bandicam.com/guide/user-interface/ ：紧凑录制控制。

## 历史 R1.3（以下为 ce1c838 提交旧证据，不是本轮现状）

# Screen Recorder UI R1.3 · 逐项验收与评分

任务 OD-SCREEN-RECORDER-UI-R1.3-FULL-INTERACTION，2026-12-02。
基线：master `e6865d985ec9d4280b9438b457a733f3892c2a24`（参考 d175f5261 后 4 个提交）；原型原 blob `f7b4b89a93b2103a13e3aa6e616847e7c629c42f`；历史 R1.1 审计 [原版](https://github.com/shopable-ai/opendesk/blob/e6865d985ec9d4280b9438b457a733f3892c2a24/apps/screen-recorder/prototype/UI-AUDIT.md)，旧分 92.875（维度与证据不同，不作同口径涨跌）。保留 baseline.html / baseline-workbench.html。

**结论：18 个区域均有浏览器模拟交互和截图；115 项断言通过，36 张截图，0 pageerror；95 门槛未通过。** 评分为同一模型六视角自审估计，不是六名独立真人专家，不将模拟等同真实能力。原型 SHA-256 `e142b68aed7ce8ebcd4f78676672a956433664ceaa52d63d064dcc8c125bb6a1`，Chromium 144.0.7559.96，以 Playwright `page.set_content` 加载精确 HTML（隔离环境 file:// 被拦截），虚拟时钟模拟倒计时/录制/保存，不接触真实设备。1000×760 基准、480/390/320 CSS px；480 为 960 宽在 200% 下的等效重排测试，不是 Chrome 实际 200% 缩放。证据目录 `.runtime/tests/screen-recorder-ui/`，环境变量 OD_UI_EVIDENCE 可覆盖；执行后打开其中 index.html，36 个原始 PNG 和 test-results.json。运行截图不入 Git。

## 验收矩阵
入口缩写 spot 等为 `[data-tool="..."]`。实际通过指列出的浏览器断言，不是全量穷举。

|区域|入口|当前窗口类型|操作/预期|实际|截图（文件名）|缺陷、修复与剩余|复验自评分|
|---|---|---|---|---|---|---|---:|
|录制来源|`#source`|宽对话框|选择显示器/窗口、搜索、取消、确认|搜索空态禁止确认；选择取消保持，确认更新来源|[03-source.png](../../../.runtime/tests/screen-recorder-ui/03-source.png), [03b-source-empty.png](../../../.runtime/tests/screen-recorder-ui/03b-source-empty.png)|即时提交→草稿确认；合成缩略图，不读取真实窗口|92.250|
|区域选择|`#region`|宽对话框|创建拖框、整体移动、右下手柄、预设、非法尺寸|八手柄存在；拖动、移动、单手柄缩放和坐标校验通过|[04-region.png](../../../.runtime/tests/screen-recorder-ui/04-region.png), [04b-region-invalid.png](../../../.runtime/tests/screen-recorder-ui/04b-region-invalid.png)|矩形背景增强；八个方向逐一边界复验仍待做|93.000|
|声音|`#audio`|宽对话框|关系统音、USB 麦克风、调音量、选择不可用设备|独立开关、保持配置、拒绝不可用设备|[05-audio.png](../../../.runtime/tests/screen-recorder-ui/05-audio.png), [05b-audio-unavailable.png](../../../.runtime/tests/screen-recorder-ui/05b-audio-unavailable.png)|原两复选框→设备/音量/模拟电平；真机尚无证据|91.875|
|摄像头|`#camera`|宽对话框|启用、换位置和大小、不可用、取消|PiP 预览实时变化、保存与异常恢复通过|[06-camera.png](../../../.runtime/tests/screen-recorder-ui/06-camera.png)|原单开关→PiP 模拟；设备与合成待接入|91.125|
|自动停止|`#auto`|紧凑对话框|选择10秒、暂停越过阈值、继续到达时长|暂停不计时，自动结束模拟保存|[07-auto.png](../../../.runtime/tests/screen-recorder-ui/07-auto.png), [18c-paused.png](../../../.runtime/tests/screen-recorder-ui/18c-paused.png)|时长明确、剩余量显示；原生计时一致性待证|94.375|
|截图|`#capture / #liveCapture / shot`|紧凑对话框|切来源、模拟截图、再次打开|明确无真实文件；录制中入口可用|[08-capture.png](../../../.runtime/tests/screen-recorder-ui/08-capture.png)|原 toast→合成效果预览；未导出真实图片|91.125|
|聚光灯|`spot`|宽对话框|启用、调整半径与遮罩、重开|效果渲染，配置恢复|[09-spotlight.png](../../../.runtime/tests/screen-recorder-ui/09-spotlight.png)|表单→实时遮罩；真实叠加与鼠标跟随实窗未验|90.500|
|屏幕涂鸦|`pen`|宽工作区对话框|拖画笔、示例箭头/矩形/文字、撤销清除|标记数量与重开恢复通过|[10-drawing.png](../../../.runtime/tests/screen-recorder-ui/10-drawing.png)|真实 canvas 绘制；键盘只能添加示例，其他工具逐一拖动待测|90.125|
|排除窗口|`exclude`|宽对话框|多选、搜索、清除取消|搜索保留已选，重开与取消通过|[11-exclusion.png](../../../.runtime/tests/screen-recorder-ui/11-exclusion.png)|列表草稿→多选和计数；真实排除合同未证|91.375|
|水印|`water`|宽对话框|文字、透明度、位置、本地 PNG、缺图错误|实时文字/图片，缺图拒绝，重开恢复|[12-watermark.png](../../../.runtime/tests/screen-recorder-ui/12-watermark.png), [12b-watermark-image.png](../../../.runtime/tests/screen-recorder-ui/12b-watermark-image.png)|合成预览；图片仅本地内存，跨平台合成待证|90.750|
|提词器|`text`|宽对话框|填写多行文本、滚动、暂停、重开|滚动与暂停实测，关闭清理计时器|[13-teleprompter.png](../../../.runtime/tests/screen-recorder-ui/13-teleprompter.png)|表单→实际滚动；未独立原生浮层|91.375|
|按键显示|`keys`|宽对话框|点击示例按键、换样式、启用|示例内容显示，配置应用|[14-keys.png](../../../.runtime/tests/screen-recorder-ui/14-keys.png)|禁止采集真实按键；隐私/独立叠层待原生设计验收|91.625|
|定时录制|`timer`|管理对话框＋子页|空态、新建每日任务、冲突、Esc返回、启停取消|草稿保存与冲突拒绝通过|[15-scheduler.png](../../../.runtime/tests/screen-recorder-ui/15-scheduler.png), [15b-scheduler-empty.png](../../../.runtime/tests/screen-recorder-ui/15b-scheduler-empty.png), [15c-scheduler-edit.png](../../../.runtime/tests/screen-recorder-ui/15c-scheduler-edit.png), [15d-scheduler-conflict.png](../../../.runtime/tests/screen-recorder-ui/15d-scheduler-conflict.png)|列表/编辑替代空壳；不创建真实任务，DST/休眠/跨日待验证|90.125|
|录制设置|`#settings / #fps / #quality`|宽对话框＋内联|修改帧率格式倒计时、重开|帧率同步、格式保持|[16-settings.png](../../../.runtime/tests/screen-recorder-ui/16-settings.png), [20b-narrow-settings.png](../../../.runtime/tests/screen-recorder-ui/20b-narrow-settings.png)|基础/高级分组；真实能力枚举与快捷键冲突待核对|91.500|
|视频列表|`#library / #resultAction`|管理对话框＋子页|空态、列表/缩略图、搜索、重命名、预览播放暂停拖动、删除取消/确认|模拟列表操作通过，失败不入列表，打开目录只提示|[17-library.png](../../../.runtime/tests/screen-recorder-ui/17-library.png), [17b-library-empty.png](../../../.runtime/tests/screen-recorder-ui/17b-library-empty.png), [17c-library-tiles.png](../../../.runtime/tests/screen-recorder-ui/17c-library-tiles.png), [17d-library-preview.png](../../../.runtime/tests/screen-recorder-ui/17d-library-preview.png), [17e-library-delete.png](../../../.runtime/tests/screen-recorder-ui/17e-library-delete.png)|静态预览→动画播放；真实媒体、磁盘索引未接入|91.375|
|录制控制栏|`#start / #pause / #stop`|独立布局（同一DOM）|倒计时取消、开始、暂停/继续、停止|紧凑宽度、按钮坐标不变、计时冻结|[18-recording.png](../../../.runtime/tests/screen-recorder-ui/18-recording.png), [18b-countdown.png](../../../.runtime/tests/screen-recorder-ui/18b-countdown.png), [18c-paused.png](../../../.runtime/tests/screen-recorder-ui/18c-paused.png)|短文案、固定按钮位置；原生浮动窗尚未验证|94.000|
|保存结果|`#result / #resultAction / #dismiss`|内联反馈|保存中/成功/失败、查看列表、关闭|成功仅生成内存记录，失败不生成；无假文件|[19-save-success.png](../../../.runtime/tests/screen-recorder-ui/19-save-success.png), [19b-saving.png](../../../.runtime/tests/screen-recorder-ui/19b-saving.png), [19c-save-failure.png](../../../.runtime/tests/screen-recorder-ui/19c-save-failure.png)|重新录制不是恢复；真实部分文件恢复沿用原生合同|93.000|
|主控制台/通用|`#expand / #closeDialog / #cancelDialog`|控制台＋内联工具箱|展开8工具、Esc、焦点返回、320/390/480宽及15弹窗480宽|无横向溢出；无JS异常；焦点恢复|[01-main.png](../../../.runtime/tests/screen-recorder-ui/01-main.png), [02-toolbox.png](../../../.runtime/tests/screen-recorder-ui/02-toolbox.png), [20-narrow.png](../../../.runtime/tests/screen-recorder-ui/20-narrow.png), [20b-narrow-settings.png](../../../.runtime/tests/screen-recorder-ui/20b-narrow-settings.png)|沿用历史布局；真实200%浏览器缩放、读屏、原生焦点未验|93.500|

## 八维评分（每项100分，等权算术平均）

|区域|视觉|信息架构|效率|完整性|反馈|一致性|无障碍/防误操作|原生可行性估计|均值|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|录制来源|91|94|94|92|95|94|90|88|92.250|
|区域选择|94|95|94|95|95|94|89|88|93.000|
|声音|93|94|93|92|94|94|90|85|91.875|
|摄像头|92|93|93|90|93|94|90|84|91.125|
|自动停止|94|95|95|95|96|95|93|92|94.375|
|截图|91|92|91|88|94|94|90|89|91.125|
|聚光灯|92|93|92|92|94|94|87|80|90.500|
|屏幕涂鸦|91|93|92|93|94|92|85|81|90.125|
|排除窗口|91|94|93|92|94|94|91|82|91.375|
|水印|92|93|91|93|93|94|89|81|90.750|
|提词器|92|93|93|92|94|94|89|84|91.375|
|按键显示|92|94|94|92|95|94|91|81|91.625|
|定时录制|91|93|91|90|93|93|89|81|90.125|
|录制设置|92|94|93|91|93|94|89|86|91.500|
|视频列表|92|94|93|90|94|93|89|86|91.375|
|录制控制栏|95|95|95|94|95|95|92|91|94.000|
|保存结果|93|94|94|91|96|95|92|89|93.000|
|主控制台/通用|94|95|94|94|94|95|91|91|93.500|
|全产品|92.333|93.778|93.056|92.000|94.222|94.000|89.778|85.500|91.833|


### 六视角与反方审计
- 产品：核心布局与高频开始/暂停/停止优先；工具箱不扩展为视频编辑/直播。视频列表媒体、截图与系统设备均有明确模拟边界。
- 视觉：首轮缩略图和选区背景缺乏层次，视频预览静态；第二轮重做合成缩略图、桌面示意和播放动画，修复窄 textarea、目录状态被遮挡；截图重新生成。源选择缩略图仍非真实内容、部分宽弹窗留白。
- 交互：草稿确认/取消、嵌套 Esc 返回、固定暂停位置；简单开关仍通过弹窗，锚定浮层与独立工作台需原生适配，不把 HTML dialog 称为原生窗口。
- 可用性：键盘 Esc 与焦点回归、无溢出已测；真实 200% 缩放、屏幕阅读器、键盘完整操控绘制和所有手柄、颜色对比量化未完成。
- 桌面架构：当前原型无外部依赖，仍单 HTML，既有 OpenDesk 原生入口/引擎/manifest 不动。窗口宿主能力、摄像头和叠加层、排除窗口、快捷键、调度、媒体文件需真实能力核验；不能伪造支持。
- 测试：首轮95项断言通过，第二轮115项全通过。浏览器模拟只覆盖已声明的场景，未做长时运行、真实设备拔插、并发会话或异常进程。定时每日冲突仅模拟，复杂跨时区/DST/休眠需原生策略。

原生独立验收：本轮 N/A；并行 NEXT.md 记录旧候选 macOS arm64 核心全屏 MP4、系统备用区域 MOV、正常停止/关窗、播放及目录、EACCES 恢复证据；最新 Runtime 2.7.0 与正式应用仍须按照其 NEXT.md 复验。Windows、真实音视频及高级工具不得声称通过。历史 baseline 文件保留，未进行本轮逐像素对照。

### 实测按钮与事件入口
静态 DOM：source、region、audio、camera、start、auto、capture、expand、library、settings、fps、quality、pause、stop、liveCapture、resultAction、dismiss、closeDialog、outcome。toolGrid 动态生成 shot、spot、pen、exclude、water、text、keys、timer，均有处理函数；对话框动态生成 applyDialog/cancelDialog 及各面板内操作，见上矩阵及 test-results.json。原型实现设置存在内存，刷新不保留，不写正式偏好、媒体、系统定时任务；无真实采集或键盘监听。未测试全部动态控件组合，不声明全路径通过。

### 95 分门槛与接续
当前每区域八项平均、每独立维度均要求 ≥95；现有证据不足，门槛 FAIL，不能升级正式入口。先补剩余 UI 缺陷和证据，再进入原生集成。参见 NEXT-UI.md。真实原生评分单列。
## R1.2 增量验收（2026-12-02）

历史来源仍为 ca4b3d04ad1d148687499d031f259da56c15b602。本轮只打开两个安全基线页和正式模拟原型。当前主应用的原生界面沿用两个 FloatingWindow，主栏负责录制、停止、计时与状态，待命面板按需显示来源、设置和输出。真实采集仍走原有控制器。高级功能以实际应用支持情况说明，完整模拟交互继续留在原型中。

| 验收 | 实际结果与证据（路径从仓库根目录起算） |
|---|---|
| 历史精确浏览 | PASS。Ego Chromium 以 895×272 和 895×450 打开待命及高级工具。25 处图片全部解码为 128×128，解码前的 PNG 字节逐项匹配历史图标档案。工作台以 860px 宽打开并实拍，含安全提示的截图高 643px。证据为 `.runtime/tests/screen-recorder-ui/r12/historical-895-default.png`、`historical-895-expanded.png`、`historical-860-workbench.png`。 |
| 浏览器模拟 | PASS。仓库根目录运行 `python3 apps/screen-recorder/prototype/verify-preview.py`，共 47 项。摄像头开关的可访问名称在启停时保持稳定。区域提交失败时聚焦首个无效字段并标记错误，修正后清除。320 CSS px（640px 在 200% 下的等效布局）内，错误字段、焦点环、提示与确认按钮同屏可见。倒计时结束保留停止焦点，保存过渡拥有焦点目标。录制键白字对比度为默认 4.82:1、悬停 5.43:1。证据见 `.runtime/tests/screen-recorder-ui/r12/keyboard-gate/` 和上级 `contrast.json`。 |
| macOS 原生待命 | PASS。Runtime 2.7.0 与现有 arm64 开发 UI host 使用 App Mode 加载隔离候选，实际脚本 SHA-256 为 `c01b191facee7d8fb79425e6f17d017bdb725dd89a2b808d73cc22facbc1738c`。主栏 289×88 pt，待命面板 348×136 pt，两窗相距 12 pt。实测收起、重开、关闭待命面板后重开、关闭主栏后进程正常退出。证据为同目录 `native-isolated/`。录制中隐藏待命面板及停止后恢复通过 JS 回归。 |
| 录屏引擎 | 既有获准的 OpenScreen v2.4.0 arm64 独立引擎通过，当前阶段复用并重新核对历史 MP4 完整解码。1114×720 H.264，10.125 秒，297 帧，231,089 字节。历史播放器首尾与退出证据见 `.runtime/screen-recorder/record-tdt8_5qw/`。历史真实集成的 MP4、区域 MOV、关闭与重复录制另见 [NEXT.md](../NEXT.md)。其中 61 秒实录的 Bridge／Helper CPU 中位数为 0.1%／1.8%，峰值 RSS 为 8,688／41,744 KiB。旧候选签名包占磁盘 63,796 KiB。当前 UI 的新录制待显示器及无隐私画面授权。 |
| 跨平台 | Windows 的能力禁用通过 JS 测试替身。Runtime 2.7.1 修复了 browserbridge 的 Windows 平台桩，测试包交叉编译为 amd64 和 arm64 PE，macOS 上两个相关 Go 包的测试通过。随后从 `2bfae898` 的归档用 Go 1.25.13、LLVM-MinGW 和启用的 CGO 交叉编译出 Windows x64 Runtime 的控制台和桌面 PE。用 .NET 8.0.428 交叉发布 x64 UI host，核对 GUI 子系统及 WebView2 程序集和 loader。已从校验过 SHA-256 的 OpenScreen v2.4.0 官方 x64 发布包提取 WGC Helper（607,232 字节），核对 x64 控制台 PE、SHA-256、MIT 许可证和直接导入表。证据见 `.runtime/tests/screen-recorder-ui/r12/windows-followup/`，WGC 回执位于 `wgc-upstream/`。Windows WGC 实录、业务适配、正式便携包与实机 UI 待验。既有 macOS Intel 有构建和签名包证据。 |

### R1.2 八项自审

评分对象为浏览器原型与当前原生候选的整体交付。旧版分数对应原型自审，保留作为历史。以下每项满分 100，真机未跑的条目不计为通过。

| 维度 | 分数 | 证据与扣分 |
|---|---:|---|
| 历史优秀设计继承 | 93 | 原始图标、展开和工作台均精确记录。原生待命面板沿用内容结构，图文及历史主键外观未完全复刻。 |
| 产品视觉品质 | 94 | 当前 macOS 两窗截图无裁切与重叠，浏览器窄布局通过。尚缺多缩放实窗对照。 |
| 信息架构 | 96 | 待命来源设置、录制控制与高级说明在三处有明确入口。高级功能在原生应用中仅可查看支持情况。 |
| 操作效率 | 95 | 实窗收起、重开、关闭后重开可用，开始与停止共用直达主键。当前版本的停止到成片操作耗时待实测。 |
| 高级功能收纳 | 90 | 八项均保留在原型，高级说明入口可见。原生应用只提供支持状态说明。 |
| 状态与交互完整性 | 91 | 47 项 Chromium 和 54 项 JS 串演均通过，含切换、停止与结果状态。新 UI 停止、保存和关窗录像待实测。 |
| 可访问性及误操作防护 | 92 | Chromium 验证开关的稳定名称与按下状态、窄窗口内错误提示和焦点环。原生 AX 读到操控名称及启用状态，原生键盘全流程和读屏待验。 |
| 原生及跨平台可行性 | 70 | macOS arm64 实窗已运行，同平台既有引擎成片可用。Windows 已核对能力禁用路径、x64 Runtime 与 UI host 交叉构建产物及 WGC 发布构件。WGC 适配、便携分发和实机仍待验证。 |
| 算术平均 | **90.125** | 每项及平均 95 分门槛尚未达到。 |

## R1.3 合并验收（2026-12-02）

远端原型 ce1c8386 的 HTML 按原 SHA 重新运行，115 项断言、36 张截图、0 次页面异常。历史静态基线及 25 处图标的字节核对沿用 R1.2 记录。

| 核查 | 结果与证据（路径从仓库根目录起算） |
|---|---|
| 正式原型 | Chromium 156.0.8078.4 通过 150 项断言、生成 39 张截图、0 次页面异常。HTML SHA-256 为 7d9921e7b71e861b8bc6ccfab521cc66aa348448bd42c78615859514c8446f87。保留全部 115 项远端检查，新增八方向边界、键盘焦点、搜索 Esc、窄选区错误和设置可见性检查。证据见 .runtime/tests/screen-recorder-ui/r13-integration/chromium/。 |
| 浏览器缩放与可访问性 | 用 Chromium 的标签缩放 API 设为 200%。相同 960×760 视口变为 480×380 CSS px，DPR 从 1 变为 2。设置中曾有两个焦点控件被操作栏遮挡，修复后 Tab 经过八个设置项时完全可见。验证来源空态、区域错误与焦点返回、无横向溢出、reduced-motion 音量条。ego 记录待命、工具箱、来源、选区和设置的截图，区域错误另有浏览器 AX 树。开始按钮文字、选区错误文字和焦点环对比分别为 6.16:1、8.48:1、10.28:1。证据见上级目录的 browser-zoom.json、ego-receipt.json、ego-region-ax.json 和 PNG。另待 VoiceOver 实际播报核查。 |
| macOS 实窗 | 18a12657 的原生入口 c01b191f… 在开发 Runtime 与 UI host 上通过 Tab、Shift-Tab、跳过禁用项、Space 收起、Return 展开和正常退出。证据见 .runtime/tests/screen-recorder-ui/r12/native-keyboard/run-1796197267759187000/ 的 evidence.jsonl、01-disclosure-focused.png、02-advanced-focused.png。同一已提交原生源码的 54 项 Node 测试通过，见 .runtime/tests/screen-recorder-ui/r13-integration/node-committed.log。原生读屏和窗口缩放待验。 |
| 录屏引擎 | 并行开发候选 f339bd26… 的整屏 MP4（1670×1080，10.858 秒）和区域 MOV（1120×740，11.183 秒）来自获准的合成布景。两段均复核哈希和全量解码，QuickTime 播完，正常退出。录像中及保存后的实窗截图随媒体归档。待验 A/B 桌面全屏元素、区域内外、选窗及失效、录制中关闭、Finder 路径和当前资源指标。详见原生 [NEXT.md](../NEXT.md) 和 .runtime/screen-recorder/capture-scopes-20261202/parallel-playback/。 |
| Windows | 已核实 x64 Runtime 与 UI host 交叉构建、OpenScreen v2.4.0 x64 WGC Helper 的官方发布来源、校验和与许可。证据见 .runtime/tests/screen-recorder-ui/r12/windows-followup/。程序当前禁用 Windows 采集。Windows 实机 Helper 短录、业务适配和正式便携包待验。 |

### 合并验收八项自审

沿用 R1.2 原型与原生候选合并口径。状态完整性和可访问性各增加 1 分，依据为上述复现和修复。91.833 为本页首节的远端原型历史分数。

| 历史继承 | 视觉品质 | 信息架构 | 操作效率 | 高级功能收纳 | 状态完整性 | 可访问性 | 跨平台可行性 | 算术平均 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 93 | 94 | 96 | 95 | 90 | 92 | 93 | 70 | **90.375** |

每项及平均的目标为 95。待补原型及真机证据见 [NEXT-UI.md](NEXT-UI.md)。

### R1.3-A 桌面选区合并复验

远端 4217e6b0 带来全屏镂空、八手柄和整边拖动、箭头键移动及缩放、窄窗口录制单行布局。合并时保留打开选区后聚焦选区本身的操作。校验失败聚焦具体字段，并将含提示和确认按钮的操作区滚入视口。320×420 CSS px 的小窗在修复前遮住确认按钮末端，修复后无效字段、提示与完整按钮同屏。保存时保留可见焦点，倒计时结束保留停止键焦点。

Chromium 156.0.8078.4 通过 181 项断言、47 张截图，0 次页面异常。HTML SHA-256 为 55fb958319ef915c30e7fc822eb56020083b340cc0eb29dcbdbbe32f3865ad99。仓库根目录的 .runtime/tests/screen-recorder-ui/r13-integration/ 下，r13a-chromium/ 为断言及截图索引，r13a-browser/ 为实际 200% 标签缩放、ego 全屏选区、录制中单行工具栏、区域错误 AX 树和截图。保留上述两次原型基线的独立结果。当前合并自审沿用 90.375，尚缺 VoiceOver 与当前原生实录及 Windows 证据。

签名开发候选的实窗已补拖动、置顶和待命面板收放，证据见 .runtime/tests/screen-recorder/installed-desktop-FmacPA/placement-tdwz17hs/。独立签名候选的 Launch Services 无参数启动、实际脚本匹配及退出已通过。系统将独立应用身份的屏幕录制权限判为拒绝，同包 CLI 的授权归属为 Codex。Finder 入口的授权恢复及实录仍待验，详见 [NEXT.md](../NEXT.md#r13-合流验收2026-12-02)。

## R1.4 声音菜单定向增量（2026-12-02）
用户纠正：声音入口不应默认出现大型双栏设置，应像傲软录屏的简单下拉选项；二级窗口间距仍需逐页精修。基线 `24129cdc0e303267461a55fb025a42d8577a76ca`。决策：四模式直接选择 + 分隔线 + 独立声音设置；保留原双音源、默认值、设备音量、草稿确认、异常限制。只改 prototype，不触碰正式原生入口与引擎。代码与回归脚本已更新，旧 181 项 / 47 图属于基线而非此次实测。新增菜单模式、ARIA、键盘、外点、异常与窄窗断言待运行，未运行浏览器或原生测试；不对新版本宣告 95 分或通过。后续按 NEXT-UI.md 逐页对标，完成真实截图及评分。

旧整屏成片的首、中、尾帧可见橙色系统指示点，浮动录制栏未入片。合成布景遮住了普通菜单栏与桌面边沿，状态图标、Dock 和其他应用窗口要在无遮挡 A/B 桌面上逐项核对。旧媒体全量解码复核、入口与权限归属见 [macOS 整屏漏画面核查](../NEXT.md#macos-整屏漏画面核查)。

## R1.4 · 第一批：声音、自动停止、录制来源（2026-12-02）

只改模拟原型。基线 HTML 来自 master 24129cdc；基线截图见 r13-integration/r13a-chromium，合流候选见仓库根目录的 .runtime/tests/screen-recorder-ui/r14-batch1/merged-repeat/。同一测试保留旧交互断言，另验证真实锚点、即时切换、外点/键盘消失、焦点恢复、设置入口、320×420 时菜单边界、来源行高和短表单按钮可达。

| 页面 | 基线问题与取舍 | 实际复核 | 主要截图 |
| --- | --- | --- | --- |
| 声音 | 双栏大对话框让高频模式多一步。与增加主界面开关、保留大设置对比，采用用户指定的四选一菜单；设置移到末项，不删设备、音量、模拟检测 | 224px 锚定；默认双音源、四个可用模式立即应用；上下键、Enter、Escape、双向 Tab、外点、设置取消/失效及拒绝可疑设备通过；320×420 未出界 | 05a-audio-menu.png、24-audio-menu-narrow.png、05-audio.png、05b-audio-unavailable.png |
| 自动停止 | 旧通用弹窗比内容宽。选 360px 表单而非即时菜单，避免随手误设；保留开关、时长、快捷预设和显式应用 | 320×420 下四预设和应用可达；暂停不累计、自动停和保存逻辑回归；不宣称产品原生定时 | 07-auto.png、26-auto-narrow.png |
| 录制来源 | 合成大缩略图无法帮助识别真实目标；与指令菜单相比列表保留搜索、分辨率和独立确认 | 320×420 下来源按钮 2×2，行高不超过 54px；搜索空态拒绝确认、取消保留、显示器与窗口可切换；自定义区域仍走既有镂空 | 03-source.png、03b-source-empty.png、25-source-narrow.png |

**复验：** shopme 隔离 Chromium 156.0.8078.4，203 项通过、51 张截图、0 次 pageerror。原型 SHA-256 6b7aceb410cba984f04b4c5e643efc75ed65d336903199adfc671ac23d01a79d。已目检声音默认、窄宽来源和窄宽自动停止。合流保留远端的不可用音源保护。第一次合流跑到既有区域焦点检查失败，带诊断复跑及未改断言的正式复跑均通过；若复现须保留焦点快照而非删断言。Mac 标准多进程浏览器的后台执行遭 MachPort 启动拒绝；本轮仅将现成 headless Chromium 以独立单进程启动，不接管个人浏览器。320/480 CSS px 是重排验证，不是本版的实际 200% 标签缩放；VoiceOver、原生锚定与正式录屏均待验证。运行本页不访问桌面、麦克风或摄像头。

**八维自审（没有独立专家成绩，不构成验收）：**

| 页面 | 视觉 | 架构 | 效率 | 完整 | 反馈 | 一致 | 可访问性 | 原生可行 | 均分 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 声音 | 95 | 96 | 97 | 95 | 95 | 95 | 93 | 89 | 94.375 |
| 自动停止 | 94 | 95 | 95 | 95 | 95 | 95 | 94 | 89 | 94.000 |
| 录制来源 | 94 | 95 | 95 | 95 | 95 | 94 | 94 | 88 | 93.750 |

反方：合并设备进菜单会再塞回低频控件；套用菜单到自定义时长会造成误设；移除缩略图只对无区分度的模拟资源成立，原生真缩略图应按窗口标题歧义另评。尚未达到逐维 ≥95。其余二级窗口本轮仅跑回归，不将截图数量冒充完成深度设计审查。


## R1.4B · 用户点名缺陷及全部二级页视觉筛查

对 1000×760 的 15 个二级入口逐个打开并截图，声音菜单和设置分别截图；已有脚本另保留重命名、删除、预览、找不到、保存成功与失败等状态。浏览器真实运行 246 项全过、73 张图、0 页面异常，Chromium 156.0.8078.4；HTML SHA-256 `d791a302ce68acd5563fcb536ceb6c047c5c575f6af3ab680dab1df6591b675a`。证据 `.runtime/tests/screen-recorder-ui/r14-batch2/review/` 中 `audit-*.png` 与测试索引。320×550 复验提词正文占满可用区，提词预览与涂鸦按钮可以滚动到完全可见，底部应用常可达。本版不声称新做 200% 真缩放、VoiceOver 或原生验证。

- 涂鸦：工具、颜色/粗细、撤销/清除分组；文字输入只在文字工具时出现，画布上下留白统一，计数与添加示例单独一行。
- 提词器：从短窄默认 textarea 改为满宽、可纵向调整；正文、字号/速度、阅读预览属于三个层级，移除重复模拟字样。
- 列表：三个可检索的示例条目含时长、来源、MP4/MOV、分辨率和大小，可预览与切换空态，不可删除示例；真实产品不得预填示例。试录产生的内存记录可独立重命名/删除。页面级模拟提示保留；截图不生成文件、定时不触发系统任务等真实约束不删。
- 竞品取舍：[ApowerREC 官方手册](https://www.apowersoft.com/faq/how-to-use-apowerrec.html)支持独立涂鸦工具与视频列表；[Snagit](https://www.techsmith.com/snagit/features/)支持工具属性与预览分离。本轮解决编辑工作台的版式，并不声称已经交付原生直播涂鸦、提词或文件数据库。

以下评分是对真实截图与脚本行为的**自审**，整数是设计判断，不是独立真人专家认证；总分为八维算术平均。只有实现并验收才重新提高原生/无障碍维度。保留项已有证据，但不是所有页面设计收口。

| 页面 | 视觉 | 信息 | 效率 | 完整 | 反馈 | 一致 | 无障碍 | 原生可行 | 平均 | 判断 / 剩余 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 录制来源 | 95 | 95 | 96 | 95 | 95 | 95 | 94 | 88 | 94.12 | 列表可扫读；原生同名窗口仍需用真缩略图或所属程序消歧。 |
| 区域选择 | 95 | 96 | 96 | 95 | 95 | 95 | 93 | 88 | 94.12 | 镂空与八向手柄在；多显示器实际边界未覆盖。 |
| 声音菜单及设置 | 95 | 96 | 97 | 95 | 95 | 95 | 94 | 89 | 94.50 | 高频菜单可用；双路设备真实信号待验。 |
| 摄像头 | 92 | 93 | 94 | 92 | 93 | 93 | 92 | 87 | 92.00 | 右预览下空白明显；窄屏输入密度和画中画共存待改。 |
| 自动停止 | 95 | 95 | 95 | 95 | 95 | 95 | 94 | 89 | 94.12 | 预设和秒数可达；真实后端停止回执待验。 |
| 截图 | 93 | 94 | 94 | 93 | 94 | 94 | 92 | 87 | 92.62 | 预览和确认靠近；真实输出路径、失败状态无原生证据。 |
| 聚光灯 | 92 | 93 | 94 | 92 | 93 | 93 | 92 | 86 | 91.88 | 启用行紧贴预览首行；需继续区分固定位置和追随鼠标。 |
| 屏幕涂鸦 | 95 | 95 | 95 | 95 | 94 | 95 | 94 | 86 | 93.62 | 工具、画布和状态分组；全工具直接键盘绘制、原生叠层待验。 |
| 排除窗口 | 92 | 93 | 94 | 92 | 94 | 94 | 93 | 87 | 92.38 | 筛选、计数和移除动作相近；真实窗口归属和关闭失效待验。 |
| 添加水印 | 92 | 92 | 93 | 92 | 93 | 93 | 91 | 86 | 91.50 | 图片模式仍混着文字行；文件行拥挤，模式切换和合成待改。 |
| 提词器 | 96 | 96 | 95 | 95 | 94 | 95 | 94 | 87 | 94.00 | 正文占满内容宽，阅读预览区独立；窄屏可滚，原生滚动/外部窗口待验。 |
| 按键显示 | 92 | 93 | 93 | 93 | 93 | 93 | 92 | 86 | 91.88 | 控件和预览两栏基础成立；示例与权限说明分组待精修。 |
| 定时录制 | 92 | 93 | 93 | 93 | 93 | 93 | 92 | 84 | 91.62 | 新建和冲突已有；需精修列表对齐和休眠、时区原生语义。 |
| 录制设置 | 91 | 92 | 92 | 93 | 92 | 92 | 92 | 88 | 91.50 | 两栏长短明显；过多分隔，平台无能力项需可读。 |
| 视频列表 | 95 | 95 | 95 | 95 | 94 | 95 | 94 | 88 | 93.88 | 示例/空态/本次记录分离；真实文件和缩略图需原生接入。 |
| 保存结果 | 93 | 94 | 94 | 94 | 95 | 94 | 93 | 87 | 93.00 | 成功失败各有状态；真实磁盘错误与恢复点击仍待验。 |


## R1.4C · 录制设置与快捷键

将高低不齐的两栏改为「录制」「保存」「快捷键」三个可键盘切换的标签页。录制保留原控件；保存目录满宽，空值把焦点送回对应页。三路快捷键（开始/停止、暂停/继续、截图）在页面内实际可用，可捕获组合键、清除、恢复默认；切页保留草稿，取消不提交。阻止当前配置重复与已列出的常用浏览器组合，未声称枚举系统冲突。输入框、其他弹窗、音频菜单和保存阶段不会触发快捷操作。修复对话框稍晚到达的 close 事件覆盖用户已移出的焦点。预览不访问目录、不注册系统热键、刷新不保留设置；AppKit 的系统键盘能力单列。

shopme 的 Chromium 156.0.8078.4：264 项通过、76 张图、0 页面异常。HTML SHA-256 `27e9b378774b3ff6464194718309fe647f426ef1abcf3bd2a98e5c53522aab9d`。复核设置三页、320 CSS px、冲突、应用和取消、录制阶段；可在 `.runtime/tests/screen-recorder-ui/r14-settings/final/` 查看 `16-settings.png`、`16b-storage.png`、`16c-shortcuts-narrow.png`、`16d-shortcut-conflict.png`。原生支持状态以 [正式 NEXT](../NEXT.md) 为准；实际 200% 页面缩放、VoiceOver、原生可编辑键位都不能由此认定通过。

### R1.4D 单页：聚光灯定位与预览
- 原证据：R1.4C `09-spotlight.png`。原型在切「固定区域」时会沿用最后一个鼠标点，既不能有意选点，也不保存位置；参数与预览平分宽度，百分比出现在模糊的字段名里。
- 参考：[ApowerREC §5.3](https://www.apowersoft.com/faq/how-to-use-apowerrec.html) 将聚光灯作为录制中工具并注明 Windows 限制；[Bandicam 鼠标效果](https://www.bandicam.com/guide/overlay-cursor/) 调整指针高亮尺寸和透明度，效果写入成片，不能当作同类实时遮罩能力。比较继续用共享静态表单（短，但无法定点）、独立全屏覆盖模式（接近原生，但超出本轮且易让人误解正在采集）、配置与较大可操作预览并置。采用第三种。窄窗口改为单列且保留底部操作。
- shopme 隔离 Chromium 156.0.8078.4：273 项通过、78 张浏览器截图、0 页面异常；`09-spotlight.png` 跟随、`09b-spotlight-fixed.png` 固定并键盘微调、`09c-spotlight-narrow.png` 390×640。另断言应用后重开、放弃草稿、模式隔离与关闭时不占键盘焦点；证据目录 `.runtime/tests/screen-recorder-ui/r14-spot-U5DvEl/evidence/`；HTML SHA-256 `0c3ba1481f5c1c469d7ebd6a0bf1fdcb6cf3760a4b4fd7dd3adb05f3798c9ec5`。
- 浏览器自审（视觉 / 架构 / 效率 / 完整性 / 反馈 / 一致性 / 无障碍 / 原生可行性）：95 / 96 / 97 / 95 / 94 / 96 / 90 / 89；均值 94.00。固定中心对屏幕阅读器无位置播报，真实 200%/VoiceOver、系统级覆盖层和成片路径仍未验证，不计独立专家验收。此轮无 ScreenCaptureKit、摄像头或音频接入。

### R1.4E 摄像头、截图
- **摄像头**：旧 `06-camera.png` 中开关状态、设备可用性未限制位置和宽度，预览也与表单等宽。参考 [Camtasia Recorder](https://support.techsmith.com/hc/en-us/articles/39968968889101-How-to-Record-Audio-and-Video-with-Camtasia-Editor) 的独立相机输入开关。比较只保留开关的轻量弹层 vs. 有状态、侧边较大画布的设置对话框；保留设置对话框，关时禁用不适用字段、不可用时支持换设备并拒绝应用，窄窗纵排。试改后复查默认关、开、不可用及窄窗，减少不可用提示重复。
- **截图**：旧 `08-capture.png` 更换来源只变结果文案，取景画面不变，旧结果会留在画面下。参考 [macOS Screenshot](https://support.apple.com/en-euro/guide/mac-help/mh26782/mac) 把整屏、窗口、区域区分。比较四个直接命令 vs. 紧凑的有取景对话框：直接命令更短，但模拟器需要可核对范围；保留单个对话框，继承来源，按选择显示不同遮罩，条件显示示例窗口；改来源即撤销旧结果。复查全屏、窗口、区域、重新打开与窄窗；完成后用一个明确的模拟结果取代来源摘要。
- shopme 隔离 Chromium 156.0.8078.4：280 项通过、84 张浏览器截图、0 页面异常。前证据为 R1.4D；后证据 `.runtime/tests/screen-recorder-ui/r14-cam-shot-ZNUEIm/final/` 的 `06*.png`、`08*.png` 和 `test-results.json`。HTML SHA-256 `6b96cec799fe7efec0b77507dfa3a8a7f7de58228dbe018e9b97487a7c23839d`。
- 八维自审顺序：视觉、架构、效率、完整性、反馈、一致性、无障碍、原生可行性。摄像头 95/95/96/94/96/95/92/88，均值 93.88；截图 95/96/95/94/96/95/92/88，均值 93.88。VoiceOver、实际 200% 及原生权限、设备断连、画中画合成、真实图片写入未验；不计独立评审、不宣称全维 ≥95。
