# UI R1.1 · 历史复用与审计

审计基线 master 3e83b1e6415b4b16e26396d7362033e5b7c4db57；历史 ca4b3d04ad1d148687499d031f259da56c15b602。交付范围仅 prototype/。索引 HTML 是已测 blob f7b4b89a93b2103a13e3aa6e616847e7c629c42f，SHA-256 cae94125e74a81ee7b2b0e4cc83e59e997ee4d7d4aaf26b5af10bb46a1b54cb9。

## 结论与反方审计
原历史不是当前自动化 Recorder。深灰横向控制台、四个大图标、右侧红色录制键、底部工具与八项展开区是高价值结构。旧版 895 宽、主要工具 128 高、record 104×104，暂停停止各 30 宽会换行；自动停止为 span；系统声与麦克风绑定；旧 previewBridge 把 traySourceFull/Region/Window 当来源（实际是截图、聚光、涂鸦），把高级工具当音频选项，导致点击改错字；旧 CSP img-src self 未允许 data PNG；工作台仍含 MCP/Raw Trace 意图，未连接视频采集。保留源码，安全 baseline 仅修复预览 bridge 和 data CSP，不混入自动化业务。
新方案保持历史四工具 + 红色圆形主按钮 + 底栏 + 八工具，缩小不必要留白，明确音源、区域尺寸、摄像头状态。录制中换为 550px 上限的独立紧凑栏；开始前倒计时、取消；单调计时暂停不计时；保存成功/失败分离，失败不生成列表项。3 秒准备、30 FPS 默认、无实际文件的内存列表、模拟故障选择器属于本轮设计决定，可后续调整。高级工具不删除；配置仅模拟，不能声称聚光/涂鸦/水印/提词等已经叠加到视频。时间配置不等于调度。
比较：A 全程 40pt 单行（录制中优秀，配置及高级收纳不足）；B 保留历史全程大控制台（待命优秀，录制期间遮挡）；C 可展开控制台 + 录制中紧凑栏（推荐，已做 HTML 模拟）。须验证窗口切换时坐标、焦点、遮挡、录制窗口入画和窗口关闭安全；禁止为图标替换引入 Electron。

## 四层功能矩阵
D=历史设计；P=本轮模拟交互；E=引擎/宿主源码或构建证据；V=真实目标成片/功能验收。历史 D 不表示 P/E/V。
| 功能 | D | P | E（现有证据，非真机） | V |
|---|---|---|---|---|
| 全屏、窗口 | 有 | 选择模拟来源 | OpenScreen macOS helper display/window 源码；Windows WGC 方案 | 未验收 |
| 区域 | 有 | 拖选、数字校验、取消 | OpenDesk Screen.selectRegion macOS Experimental；OpenScreen helper region 合同尚未证实 | 未验收 |
| 系统声、麦克风 | 有 | 独立开关 | OpenScreen 源码有音频路径/版本限制；OpenDesk fallback audio=false | 未验收 |
| 摄像头 | 有 | 开关模拟 | 合成路径、输入和跨平台能力未核实 | 未验收 |
| 开始/暂停/继续/停止 | 有 | 倒计时、取消、暂停计时、正常停止 | OpenScreen helper stdin pause/resume/stop 源码；产品交互进程适配待核实；fallback 无暂停 | 未验收 |
| 自动停止 | 有 | 模拟有效录制时长触发 | 产品计时策略待接入 | 未验收 |
| 截图 | 有 | 请求反馈，零真实文件 | OpenDesk Screen.screenshot API | 未验收 |
| 视频列表 | 有 | 内存模拟记录、空态、失败隔离 | 现有业务 result receipt；真实媒体索引、播放待接入 | 未验收 |
| 展开/收起 | 有 | 实际浏览器交互 | ui.createWindow / FloatingWindow，宿主尺寸/位置待测试 | 未验收 |
| 聚光灯、涂鸦 | 有 | 配置，未渲染覆盖层 | 需要独立 overlay/合成验证 | 未验收 |
| 排除窗口、水印 | 有 | 配置模拟对象/内容 | 引擎/合成能力待查，不能承诺支持 | 未验收 |
| 提词器、按键显示 | 有 | 内容/位置配置 | 独立 UI/键盘授权、隐私和合成待验证 | 未验收 |
| 定时录制 | 有 | 未来日期配置，未调度 | 业务 scheduler 未验证 | 未验收 |
| 帧率、画质、鼠标指针 | 有 | 同步设置 | fallback 只支持 30fps，OpenScreen 组合需实测；无损仅候选 | 未验收 |

## 现有原生能力复用
已读当前 master 的 five-button-toolbar.js、toolbar-horizontal-actions.js（startPause/stop 与 updateButton）、floating-toolbar-primitives.js（drag/separator）、floating-toolbar-status-label.js（updateLabel）、floating-toolbar-controls.js（控件与 badge）、native-ui-components.js（busy/error/disabled）、custom-image-icons.js（path descriptor）、toolbar-wrap/main.js（换行）、icon-browser/main.js（161 内置语义图标）、examples/desktop/screen-record-region.js（现有选区及 Screen.startRecording），apps/opendesk/recorder/controller-core.js（借鉴状态、图标，不复制脚本录制）。
docs/api/ui.md：macOS AppKit，受限 HTML 用 WKWebView；Windows FloatingWindow/Toast native WinForms/Win32，不需要 WebView2，而 ui.createWindow HTML 需要 WebView2；replaceButtons 原地更新仅文档明确 macOS。docs/api/ui-icons.md：语义图标映射 SF Symbols / Segoe Fluent。选择待命可展开控制台和录制中 FloatingWindow，具体 host 能力与平台回退须运行后决定。HTML browser 脚本不能直接当成 constrained native UI。正式接入按 ../NEXT.md 的 Gate 顺序。
当前 NEXT.md 记录 macOS arm64 OpenScreen v2.4.0 helper 630896 bytes 独立构建 PASS（其他对话已记录，非本轮实测）；真实录制、完整解码、首尾播放未执行，Windows 未验收。不得以构建替代录制验收。

## 本轮浏览器检查（32/32）
实际 Chromium + Playwright：default、expanded、independent audio、camera toggle、window source、reject invalid area、confirm area、cancel area preserves previous、drag region、advanced spot、pen、exclude、water、text、keys、timer、no fake screenshot、settings sync、countdown cancel、compact active width、active screenshot is mock、paused clock frozen、resume、success only mock、library mock entry、failure path、failure not listed、auto starts、auto stop、no JS errors、no horizontal overflow（390px）、escape and focus restoration。自动停止用浏览器虚拟时钟。首轮 Playwright 字符串 wait_for_function 被 CSP 拒绝；改用 DOM locator 等待，不放松 CSP。反审后缩小活动栏、调整红色对比、增加活动中截图模拟、区域恢复有效后清除错误、定时必须未来；重跑 32 项通过。截图在当前会话提供，不把运行截图提交为产品源码。
未测：实际历史原始 PNG 像素对比及历史工作台视觉，系统窗口拖动、屏幕 DPI、语音设备/录屏权限、真实录制、macOS 与 Windows native 交互、屏幕阅读器与人类盲测。UI 原型测过不等于正式 App 已加载。

## 自审评分（100 分，非外部独立专家）
| 维度 | 历史（源码+近似浏览） | 新版（浏览器模拟） |
|---|---:|---:|
| 历史优秀设计继承 | 100 | 94 |
| 产品视觉品质 | 76 | 93 |
| 信息架构 | 78 | 96 |
| 操作效率 | 72 | 95 |
| 高级功能收纳 | 83 | 95 |
| 状态与交互完整性 | 56 | 92 |
| 可访问性及误操作防护 | 61 | 92 |
| 原生及跨平台可行性 | 67 | 86 |
| 算术平均 | 74.125 | 92.875 |
评分是本轮证据下的审阅估计，非外部评审，不为达到目标补造分数。95+ 每项及平均 Gate 未通过；真机评分 N/A（尚未执行，不能给 PASS）。继续做精确历史浏览截图、人机试用、对比度/读屏/DPI、覆盖层与原生窗口证据，合格再更新评分。

## 下一阶段本地 Codex Gate
1. 读取 master、AGENTS、../NEXT.md、当前文档，保留并行引擎成果；启动 index.html 与 baseline.html、baseline-workbench.html，精确原图标、展开/工作台截图。保持旧控制器未执行。
2. 复测模拟矩阵、边界状态、键盘/读屏、不同尺寸、对比度与 200% 缩放，复核评分。用户确认视觉后再接入产品。原型模拟数据不作为 engine receipt。
3. 按 ../NEXT.md 完成 OpenScreen 原生 helper 授权安全显示器真实 MP4 的 Gate 1（10 秒、stop、ffprobe、全解码、首尾播放、资源/进程）；未经安全显示器确认不录制。通过后再验证 pause/resume、window/region、音频，Windows 独立 WGC helper。仅将真实能力映射到正式 UI，未知功能标注未支持；不改自动化 Recorder。
4. 原生实窗用语义图标、禁用/忙碌、计时、窗口位置、关闭 guard、权限变化、失败保存和无残留进程；双系统实际截图；人/AI/脚本共用既有业务合同。UI 与真实引擎验收分开，每项及平均 >=95、有证据才宣告完成。 

复验脚本：`python3 apps/screen-recorder/prototype/verify-preview.py`（32 项；默认 .runtime 证据目录；历史精确基线、原生实窗与引擎需独立验收）。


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
