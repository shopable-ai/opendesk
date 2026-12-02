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
