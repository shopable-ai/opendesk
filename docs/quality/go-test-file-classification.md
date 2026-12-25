---
title: Go 测试逐文件分类清单
description: OpenDesk 测试架构审查中 151 个已登记 *_test.go 资产的逐文件结论、实际处置与验收入口。
order: 21
---

# Go 测试逐文件分类清单

本清单以 2026-09-02 基线并纳入 Audio pattern watcher 增量：共登记 151 个 `*_test.go` 资产；3 个伪测试工具迁移后，当前应有 148 个。每个文件只取一个主处置标签，避免同一文件在评分时重复计数。

## 决策依据

| 依据 | 判定问题 | 主处置 |
| --- | --- | --- |
| P | 是否需要同包私有函数、状态、fake backend、并发/EventLoop 或 Go package 白盒断言 | `KEEP_PACKAGE` |
| B | 是否只通过 exported Go API 观察确定性领域、服务或模型行为，且不依赖同包 fixture/helper | `MOVE_GO_BLACKBOX` |
| J | 文件是否仍含必要 Go seam，但公开可观察行为必须另由 `tests/runtime-api/unit/*.test.js` 负责 | `SPLIT_JS_CONTRACT` |
| T | 是否以生成图片、可视化或手工分析为主而不提供 package 断言 | `MOVE_TOOL` |
| L | 是否直接读取真实设备、剪贴板、窗口或桌面状态 | `OPT_IN_LIVE` |
| V | 是否属于嵌套第三方模块且不进入根模块 gate | `VENDOR_ONLY` |
| A | 是否只是 `.archive/` 历史副本 | `ARCHIVE_ONLY` |

逐文件审查还核对 `externalInput`、写入路径与断言价值。`KEEP_PACKAGE` 不表示它可以替代 JS contract；`SPLIT_JS_CONTRACT` 表示 Go seam 与 JS 公共契约同时保留、分别计证据。`automation/window_manager_darwin_test.go` 的绝大部分是私有确定性 seam，文件内两个真实窗口 case 已有环境变量 gate，因此主标签仍为 P，而不是把整个文件误归为 live。

## 数量闭合

| 标签 | 文件数 |
| --- | ---: |
| `KEEP_PACKAGE` | 90 |
| `MOVE_GO_BLACKBOX` | 29 |
| `SPLIT_JS_CONTRACT` | 15 |
| `MOVE_TOOL` | 3 |
| `OPT_IN_LIVE` | 2 |
| `VENDOR_ONLY` | 4 |
| `ARCHIVE_ONLY` | 8 |
| 合计 | 151 |

## 执行账本：标签就是逐文件操作码

下面不是将来要做的建议，而是完整逐文件表中“处置”列的**已执行操作**。因此，某个
`*_test.go` 还在原 package 目录不等于遗漏：只有 `E-T` 应从旧路径消失；`E-K`、`E-J`、
`E-L` 和 `E-V` 都有意保留原文件以保持它们的 package、平台或上游边界。每个文件只有一个
处置标签，故也只有一个下面的执行码；15 个 `E-J` 的具体 JS 文件仍逐行写在它自己的“结论与
证据”列，不能由本表的汇总命令取代。

| 执行码 / 对应标签 | 已完成的文件调整 | 当前状态与保留位置 | 如何验收 |
| --- | --- | --- | --- |
| `E-K` / `KEEP_PACKAGE`（90） | 不移动；保留需要 private helper、fake backend、Goja EventLoop、并发/EventLoop 状态机或 native seam 的白盒测试。 | **已完成**。测试继续与实现同包；原路径就是正确位置。 | `go test ./... -count=1`；某行明确标有 build tag 时按该行限定命令运行。 |
| `E-B` / `MOVE_GO_BLACKBOX`（29） | 将只调用 exported Go API、没有同包 fixture/helper 依赖的领域或模型测试移至顶层 `tests/<domain>/`，并改为外部 `package <owner>_test`。 | **已完成**。测试不再与 `automation/` 或 `pkg/` 实现混放；每行记录迁移前路径。 | `go test ./tests/automation ./tests/container ./tests/custom-ui ./tests/custom-ui/core ./tests/desktopvision ./tests/execution ./tests/recorder ./tests/runtime ./tests/runtimeconfig ./tests/scheduler ./tests/semantic-exec -count=1`。 |
| `E-J` / `SPLIT_JS_CONTRACT`（15） | 保留 Go native/private seam，同时把可由用户观察的 Runtime 行为拆到该行引用的 `tests/runtime-api/**/*.js`。 | **已完成**。Go 文件不移动，JS 契约已在逐行证据列存在。 | `go test ./... -count=1` 加正式 Runtime API unit gate；每行列出的 JS 文件是公共行为的直接来源。 |
| `E-T` / `MOVE_TOOL`（3） | 删除旧的输出型 `*_test.go`，改为可执行工具；不再把生成图片或人工可视化计作 unit test。 | **已完成**。旧路径不存在；两个 layout 职责在 `tests/automation/tools/image-layout-lab/main.go`，WeChat 职责在 `tests/wechat/tools/visualize-layout/main.go`。 | `go run ./tests/automation/tools/image-layout-lab all .runtime/tests/test-architecture/tools/image-layout`；WeChat 工具仅在已有截图时以 `go run ./tests/wechat/tools/visualize-layout --image <input> --output .runtime/tests/wechat/visualize-layout` 运行。 |
| `E-L` / `OPT_IN_LIVE`（2） | 不移动真实主机读取代码；默认 skip，并把读取权限收紧为显式 opt-in。 | **已完成**。仍在 `automation/`，因为 platform backend 的 private seam 不能搬出 package。 | 音频：`OPENDESK_LIVE_AUDIO_TEST=1 go test ./automation -run '^TestDarwinAudioDeviceEnumerationMetadataDecodes$' -count=1`；剪贴板：`OPENDESK_LIVE_CLIPBOARD_TEST=1 go test ./automation -run '^TestDarwinRichClipboardMetadataCanBeReadWithoutContent$' -count=1`。 |
| `E-V` / `VENDOR_ONLY`（4） | 不移动或改写上游测试；从根模块成功率隔离，并为嵌套 module 建立单独 compile/live 边界。 | **已完成**。仍在 `third_party/kbinani-screenshot/` 与 `third_party/robotgo/`；RobotGo 的 compile 通过 nested `go.mod` local replace 使用兼容 screenshot 实现。 | compile-only：`(cd third_party/kbinani-screenshot && go test -run '^$' ./...)` 和 `(cd third_party/robotgo && go test -run '^$' ./...)`；不运行输入设备/剪贴板 live 用例。 |
| `E-A` / `ARCHIVE_ONLY`（8） | 不恢复历史同步副本，也不删除考古资料。 | **已完成**。只留在 `.archive/batch1-sync-blockers-20260608-191116/`，不进入当前 gate 或文件数。 | `node scripts/audit_test_architecture.js` 必须确认它们仍在 archive，且当前同名事实源另有对应测试。 |

执行顺序也固定为：先以 `E-A` / `E-V` 排除非根模块数量噪音，优先执行 `E-B` 外部黑盒迁移，
再保留 `E-K` 私有边界，随后以 `E-J` 补 JS 公共契约，最后把无断言输出职责改为 `E-T` 工具、把
真实主机读取收紧为 `E-L`。禁止
因为文件名带 `_test.go` 就移动所有文件；那会破坏 Go 同包白盒和 Runtime 的 JS-first 分工。

## 先看处置结论

- **继续与源码同包的 90 个文件**不是按路径批量保留。表中必须逐项列出直接访问的未导出实现、
  同包 test fixture、native seam 或 EventLoop/状态机边界；“只是 Go contract”不再是保留理由。
- **拆分公共契约的 15 个文件**继续保留必要的 native/private seam，同时在“结论与证据”列给出
  对应的 `tests/runtime-api/unit/*.test.js`。Go 断言不能替代这些 JS 文件，JS 文件也不能证明
  backend、取消、资源计数或 Goja owner EventLoop。
- **迁至顶层 tests 的 29 个文件**只依赖 exported Go API；已改为外部 test package，因此不能重新
  接触实现私有符号。它们是减少源码目录测试混放的物理迁移，而不是把 Runtime API 测试从 JS 改回 Go。
- **其余 17 个文件**已按实际职责处理：3 个输出型伪测试迁为 `tests/<domain>/tools/` 命令，
  2 个真实系统读取默认 skip 并显式 opt-in，4 个嵌套上游测试只进 vendor gate，8 个历史副本只
  留在 `.archive/`。

代表性判断如下；它们展示保留依据的差异，不拿一个理由套全部文件：

| 代表性文件 | 为什么不是机械保留 |
| --- | --- |
| `automation/image_layout_test.go` | 直接断言 cell/grid/flood-fill/boundary 私有算法；移出包会丢掉故障定位边界。 |
| `pkg/customui/process_driver_test.go` | 需要 helper subprocess、私有 protocol frame、global lease 和 cleanup；真实窗口视觉另验。 |
| `tests/runtimeconfig/config_test.go` | 只调用 exported config API，并在 `tests/runtimeconfig/` 以外部包运行；不再借同包位置测试配置策略。 |
| `automation/app_test.go` | Go 文件只保留 fake backend、分组、取消和 EventLoop seam；用户能观察的 `App` 调用另由 `tests/runtime-api/unit/app.test.js` 断言。 |
| `automation/image_layout_validation_test.go` | 只有 fixture/ground-truth 生成职责，没有产品行为 expected comparison，因此已迁成命令。 |
| `automation/audio_backend_darwin_test.go` | 读取当前 CoreAudio 设备，结果依赖机器且可能含敏感 metadata，所以必须默认 skip。 |
| `third_party/robotgo/robotgo_test.go` | 是嵌套上游的真实输入设备 smoke，既不由根模块收集，也不能拿来提高根模块成功率。 |

下表中的“外部依赖”描述默认 gate 实际会接触的资源；`t.TempDir()` 和仓库自带 fixture 也明确
写出，但不把它们误称为真实桌面 Evidence。“断言价值”写测试能稳定阻止哪类回归，而不只写
“有断言”。

## 完整逐文件审查

“处置”列是上面执行账本的逐文件操作码，最后一列记录了该文件的专属理由、JS 路径、工具目标
或 opt-in 条件。`MOVE_TOOL` 行保留的是迁移前源路径，用于证明已经处理：审计要求这些旧文件
不存在；其余标签行列出的路径则必须继续存在，审计同样会失败关闭。

| 文件 | 处置 | privateAccess | 测试边界 | 外部依赖 | 断言价值 | 结论与证据 |
| --- | --- | --- | --- | --- | --- | --- |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/container/container_test.go` | `ARCHIVE_ONLY` | 历史：旧副本曾访问 container 生命周期 | 旧同步批次的 runtime 借还与并发 | 历史 fake、clock | 只可解释旧实现预期，不证明当前包 | 保持 `.archive/` 隔离；当前证据是 `tests/container/container_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/execution/runner_test.go` | `ARCHIVE_ONLY` | 历史：旧副本调用 execution 内部装配 | 旧 stack 与 summary 写入 | 临时文件 | 只用于追溯旧字段 | 不恢复进当前 gate；当前 runner 断言在 `pkg/execution/runner_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/mcpserver/runtime_test.go` | `ARCHIVE_ONLY` | 历史：旧副本访问 normalize、guard helper | MCP 参数适配与错误 envelope | fake runtime | 只用于对比旧 adapter 语义 | 归档保留；当前实现由 `pkg/mcpserver/runtime_test.go` 覆盖。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/mcpserver/server_test.go` | `ARCHIVE_ONLY` | 历史：旧副本访问 server handler/helper | 旧 MCP tool/schema/stdio 行为 | 内存流与 fake runtime | 断言规模大但已被当前版本取代 | 不计当前通过率；使用 `pkg/mcpserver/server_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/runtime/pool_test.go` | `ARCHIVE_ONLY` | 历史：旧 runtime pool 实现已退役 | Goja pool 借还、关闭、benchmark | goroutine、clock | 可供历史性能对照，不能证明现行 gate | 只作考古资料；当前 execution gate 黑盒在 `tests/runtime/execution_gate_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/semanticexec/mock_runtime_test.go` | `ARCHIVE_ONLY` | 历史：旧副本使用同包 scenario helper | semantic scenario 状态流 | 固定 fixture | 旧 happy/block/partial 预期 | 归档隔离；当前黑盒测试在 `tests/semantic-exec/mock_runtime_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/semanticexec/status_test.go` | `ARCHIVE_ONLY` | 历史：旧副本验证状态派生 | terminal status 与 human gate | 无 | 旧状态优先级参考 | 归档隔离；当前黑盒测试在 `tests/semantic-exec/status_test.go`。 |
| `.archive/batch1-sync-blockers-20260608-191116/pkg/semanticexec/verify_test.go` | `ARCHIVE_ONLY` | 历史：旧副本验证 verifier helper | false-success 与 degraded/partial | 固定 fixture | 旧 verifier 规则参考 | 归档隔离；当前黑盒测试在 `tests/semantic-exec/verify_test.go`。 |
| `automation/appStorage_test.go` | `KEEP_PACKAGE` | 是：`normalizeAppStorageName`、`migrateLegacyStorage` | AppStorage 历史品牌名与迁移优先级 | `t.TempDir()` 文件树 | 防止迁移选错目录或覆盖现有数据 | 私有迁移算法只能同包白盒；不是 Runtime public contract。 |
| `automation/app_test.go` | `SPLIT_JS_CONTRACT` | 是：`parseAppTarget`、`registerApp`、wait owner | App target 投影、fake backend、取消与多进程分组 | fake backend、clock、Goja EventLoop | 防止结构化错误、取消后 worker 泄漏和分组丢 PID | Go seam 留同包；公共 `App` 契约由 `tests/runtime-api/unit/app.test.js`。 |
| `automation/audio_backend_darwin_test.go` | `OPT_IN_LIVE` | 是：`darwinAudioBackend` | CoreAudio 真实设备枚举与 metadata 解码 | 当前 macOS 音频设备，可能含私有名称/UID | 只证明本机 backend 能解码当前设备 | 默认 skip；仅 `OPENDESK_LIVE_AUDIO_TEST=1` 显式运行。 |
| `automation/audio_pattern_matcher_test.go` | `KEEP_PACKAGE` | 是：`audioPatternFeatureExtractor`、template feature 与 matcher 内部状态 | 固定声音的 FFT 特征、静音裁剪、cooldown、discontinuity 和 offset | 合成 PCM、clock、context | 防止低能量噪声误命中、短 burst 伪装 reference 或断流后跨段匹配 | DSP 私有 seam 留同包；它不替代 JavaScript watcher 契约。 |
| `automation/audio_pattern_reference_open_unix_test.go` | `KEEP_PACKAGE` | 是：`openAudioPatternReference` Unix 文件打开 helper | symlink 指向 FIFO 时的非阻塞文件类型防护 | `t.TempDir()`、Unix FIFO 与 symlink | 防止 reference 检查在恶意命名管道上永久阻塞 | build-tagged filesystem 安全 seam 必须贴近 Unix 私有 opener。 |
| `automation/audio_pattern_reference_test.go` | `KEEP_PACKAGE` | 是：WAV/MP3 frame validator、reference loader 与 decoder recovery | reference 格式、大小、时长、context 优先级和 malformed input | `t.TempDir()`、合成 WAV/MP3、仓库 ding fixture | 防止畸形 chunk/frame、decoder panic、静音 reference 和取消错误映射回归 | parser/decoder 防御边界是 Go 私有 seam；公共输入错误另由 Audio JS 测试覆盖。 |
| `automation/audio_pattern_runtime_internal_test.go` | `SPLIT_JS_CONTRACT` | 是：`AudioPatternRuntime` 私有 watch map、queued loop、fake backend 与资源计数 | PCM backpressure、first-signal、Promise single-flight、Stop/Wait 和 Close teardown | Goja、合成 WAV、goroutine、fake capture backend | 防止 capture 扩域、孤儿 session 无界累积、回调竞态及 cleanup 假归零 | Go 生命周期 seam 留同包；公共形状由 `tests/runtime-api/unit/audio.test.js` 与 `tests/runtime-api/seams/audio-pattern-positive.js`。 |
| `automation/audio_test.go` | `SPLIT_JS_CONTRACT` | 是：`newAudioWithBackend`、`registerAudio`、错误转换 | Audio fake backend、校验、readback、Goja shape | fake backend、Goja | 防止范围校验、lowerCamel 投影和稳定错误码回归 | native seam 留同包；公共 `Audio` 由 `tests/runtime-api/unit/audio.test.js`。 |
| `automation/browser_compat_test.go` | `KEEP_PACKAGE` | 是：同包 Browser/Context 容器状态并注入 raw handles | 非公开 legacy/upgraded/playwright facade 路由与容器生命周期 | Goja，全部 fake page | 防止旧脚本兼容层意外崩溃，但不证明 browser capability | 兼容层已退出公共 catalog/types/examples；只保留同包私有回归。 |
| `tests/automation/browser_lifecycle_test.go` | `MOVE_GO_BLACKBOX` | 否：只调用 exported Browser/Context 方法 | 默认 context 所有权、closed guard、幂等 close | 无，纯内存 | 防止关闭后复活或 page 跨 context 泄漏 | 已从 `automation/browser_lifecycle_test.go` 迁至外部 package；仍不是用户 JS 参数/返回契约。 |
| `automation/cgwindow_darwin_test.go` | `KEEP_PACKAGE` | 是：`cStringBytes` | Darwin C string 解码 helper | 无真实窗口 | 防止 NUL 截断 | 确定性 Darwin 私有解析 seam，保留同包；2026-10-27 前台 PID 改用 Process Manager 后删除退役的 lsappinfo 正则用例，公开窗口行为改由 `tests/runtime-api/window-current-owned-macos.js` 实测。 |
| `automation/clipboard_rich_darwin_test.go` | `OPT_IN_LIVE` | 是：`darwinClipboardBackend` | NSPasteboard 真实 metadata 读取 | 当前系统剪贴板，可能含私有格式标识 | 只验证本机读取且不抓正文 | 默认 skip；仅 `OPENDESK_LIVE_CLIPBOARD_TEST=1` 显式运行。 |
| `automation/clipboard_rich_test.go` | `SPLIT_JS_CONTRACT` | 是：`newClipboardWithBackend`、format 分类、重试与 watcher seam | 富剪贴板 canonicalization、churn retry、写后验证、Goja shape | fake pasteboard、临时文件、Goja | 防止正文泄漏、格式误分类、snapshot churn 假成功和重复 watcher | Go backend seam 保留；公共 `clipboard` 由 `tests/runtime-api/unit/clipboard.test.js`。 |
| `automation/desktop_events_test.go` | `SPLIT_JS_CONTRACT` | 是：polling state、subscription、coalescing 和 `registerDesktopEvents` | watcher diff、single-flight callback、once timeout、cleanup | fake snapshots、clock、Goja EventLoop | 防止无界队列、重复事件和取消后 worker 残留 | Go owner seam 保留；公共 `Events` 由 `tests/runtime-api/unit/events.test.js`。 |
| `automation/desktop_vision_test.go` | `KEEP_PACKAGE` | 是：`desktopVisionInvocation` 与 provider call seam | 截图 SHA 绑定、artifact JSON 与 provider 前置校验 | 生成 PNG、`t.TempDir()`、fake provider | 防止 screenshot provenance 不匹配仍调用模型 | 属于 native artifact/security seam，保留同包。 |
| `automation/dialog_test.go` | `SPLIT_JS_CONTRACT` | 是：`parseDialogOptions`、`buildDialogWindowSpec`、`dialogCSS` | Dialog 严格输入和 host 布局声明 | Goja values、无真实窗口 | 防止未知字段、敏感长度和 compact height 回归 | Go parser/layout seam 留同包；公共 `Dialog` Promise 由 `tests/runtime-api/unit/dialog.test.js`。 |
| `automation/display_control_test.go` | `KEEP_PACKAGE` | 是：`normalizeDisplayModes`、`sameDisplayMode`、capability/error helper | display mode 去重、write-readback 和 unsupported 顺序 | fake display backend | 防止 mode 写入未 readback 或错误能力宣称 | 平台 backend 决策 seam；真实显示器变更另属 live。 |
| `automation/drawing_test.go` | `KEEP_PACKAGE` | 是：直接检查 Drawer 像素缓冲与 fluent state | 纯 Go 绘图 primitive 和 benchmark | 内存 image | 对线、形状、裁切、线型做像素级回归断言 | 算法 package 测试，不是 Runtime API contract。 |
| `automation/floating_window_test.go` | `KEEP_PACKAGE` | 是：`floatingWindow`、button/layout declaration helper | FloatingWindow 到 Custom UI toolbar spec 的转换 | fake driver，无真实窗口 | 防止顺序、vertical 上限、wrap columns 和 tooltip fallback 回归 | 保留 native composition 白盒；真实 UI/JS 另由 Custom UI gate。 |
| `automation/global_shortcut_backend_darwin_test.go` | `KEEP_PACKAGE` | 是：`platformGlobalShortcutAccelerator`、Darwin keycode 常量 | accelerator 到 macOS flags/keycode 映射 | 无真实全局监听 | 防止 modifier/F-key 平台映射错误 | 确定性平台 backend seam，同包保留。 |
| `automation/global_shortcut_backend_windows_test.go` | `KEEP_PACKAGE` | 是：`platformGlobalShortcutAccelerator` | accelerator 到 Windows modifier/keycode 映射 | cross-platform build only | 防止 Windows VK 映射错误 | build-tag 平台 seam；不宣称 Windows live。 |
| `automation/global_shortcut_test.go` | `SPLIT_JS_CONTRACT` | 是：registry、native trigger、single-flight 与 callback cleanup | accelerator normalization、EventLoop callback、并发 close | fake backend、goroutine、Goja EventLoop | 防止外部冲突误判、callback 重入和 close 后 pending event | Go owner seam 留同包；公共 `globalShortcut` 由 `tests/runtime-api/unit/global-shortcut.test.js`。 |
| `automation/image_color_opencv_integration_test.go` | `KEEP_PACKAGE` | 是：`findTemplateMatchOpenCV`、`templateMatchBackend` | OpenCV backend identity 与匹配坐标 | 本机 CGO/OpenCV，生成内存 PNG | 防止 tagged build 偷换非 OpenCV backend 或坐标错误 | tagged native backend seam；JS 只断言公开结果，不能证明 backend identity。 |
| `automation/image_layout_progressive_test.go` | `KEEP_PACKAGE` | 是：`analyzeLayoutImage`、separator helper | 七级合成布局、span filter 与 benchmark | 确定性生成图片；失败输出进 `.runtime` | 对 separator 数量、位置和局部文本抑制有稳定断言 | 虽生成图片但不是输出型工具；算法断言留同包。 |
| `automation/image_layout_test.go` | `KEEP_PACKAGE` | 是：cell/grid/flood-fill/boundary 私有函数 | layout 核心纯函数和 option validation | 无，内存 image | 防止 median、span、threshold、越界和 uniform image 回归 | 典型私有算法白盒，不能搬到外部工具。 |
| `automation/image_layout_validation_test.go` | `MOVE_TOOL` | 是：旧文件借用同包 `fillRect`、`saveImage` helper | 只生成四组 PNG 与 ground truth JSON | 文件输出 | 除写入成功外没有产品行为断言 | 已移为 `tests/automation/tools/image-layout-lab/main.go` 的 `generate`；不再进入 `go test`。 |
| `automation/image_layout_visualize_test.go` | `MOVE_TOOL` | 是：旧文件借用 ImageColor 和同包绘图 helper | 读取 fixture 并生成 median/mean 标注图 | 文件输入输出 | 主要供人工看图，未比较 expected separator | 已并入 `tests/automation/tools/image-layout-lab/main.go` 的 `visualize`。 |
| `automation/js_binary_roundtrip_test.go` | `KEEP_PACKAGE` | 是：`createJSMethodWrapper` | `[]byte` 到 Goja ArrayBuffer 再落盘解码 | Goja、`t.TempDir()` | 防止 binary 被投影成错误 JS shape 或 PNG bytes 改变 | 反射 wrapper 私有 seam，留同包。 |
| `automation/layout_test_helpers_test.go` | `KEEP_PACKAGE` | 是：共享 `layoutSeparator`、region parse、断言与 `fillRect` fixture helper | 仅 test build 的 package-private fixture/helper | 无 | 自身无 Test，但被 layout progressive tests 调用并 fail-fast | helper 不能变成独立工具；保留 `_test.go` 且不单独计 pass。 |
| `automation/mouse_pid_click_test.go` | `KEEP_PACKAGE` | 是：`validatePIDClickArgs` | PID scoped click 参数验证 | 无 | 防止 NaN、负 PID、越界坐标和空参数穿透 backend | 私有输入门禁 seam；真实点击另属 live JS。 |
| `automation/mouse_state_test.go` | `KEEP_PACKAGE` | 是：`setButtonPressed`、`pressedButton`、`dragButtonForMove` | Darwin drag button state machine | 无真实鼠标 | 防止按键状态丢失导致 drag move 用错 button | 纯内存状态白盒，保留同包。 |
| `automation/native_extension_test.go` | `KEEP_PACKAGE` | 是：`optionsFromCall`、`nativeExtensionEvidenceMap` | 低层 Native Process V0 option 路由与 Evidence 脱敏 | `t.TempDir()`、Goja values | 防止 executable selector 歧义和 params/result 泄露 | 非 V1 公共 registry；同包保留安全 seam。 |
| `automation/native_extensions_test.go` | `SPLIT_JS_CONTRACT` | 是：`registerNativeExtensions`、artifact snapshot、deadline 和 helper process | V1 immutable binding、manifest route、replacement 检测、超时 | 临时 bundle、helper subprocess、Goja EventLoop | 防止 discovery 后换包、动态写 binding 或超时失效 | Go host/security seam 留同包；公共 `NativeExtensions` 由 `tests/runtime-api/unit/native-extension.test.js`。 |
| `automation/notification_icon_test.go` | `KEEP_PACKAGE` | 是：`repositoryNotificationIcon`、`findNotificationIcon` | packaged/repository icon resolution | `t.TempDir()` 文件树 | 防止发版资源优先级和缺图 fallback 回归 | 私有资源查找 seam，不是通知公共契约。 |
| `automation/notifications_test.go` | `SPLIT_JS_CONTRACT` | 是：poller、wait/dismiss parser、worker cleanup | own-app notification redaction、wait timeout、dismiss readback | fake backend、clock、Goja EventLoop | 防止默认暴露正文、取消泄漏和 unsupported 伪成功 | Go owner seam 留同包；公共 `Notifications` 由 `tests/runtime-api/unit/notifications.test.js`。 |
| `automation/notify_backend_darwin_test.go` | `KEEP_PACKAGE` | 是：helper request decoder、app-helper path、Darwin error mapping | macOS notification helper 私有 JSON stdin/protocol | `t.TempDir()` fake executable，无真实通知中心 | 防止 helper 参数泄露、stderr 污染和 malformed success | native helper protocol 白盒；可见横幅必须另验。 |
| `automation/notify_runtime_test.go` | `SPLIT_JS_CONTRACT` | 是：`notificationBackend` 注入和 `notify____Inject` 注册顺序 | notify option normalization、backend forwarding、bridge strictness | fake backend、Goja | 防止 caller map 被改、NUL/type 绕过和 polyfill 早于 bridge | Go bridge seam 留同包；公共 `notify()` 由 `tests/runtime-api/unit/notify.test.js`。 |
| `automation/page_permissions_test.go` | `KEEP_PACKAGE` | 是：permission section normalization/reservation 与 command timeout helper | macOS privacy status 聚合、缺项选择和设置页去重 | fake probe；一个可用性 skip | 防止 unknown 被当 granted、已满足权限重复打开设置 | 私有权限策略 seam；真实 TCC 不由本文件证明。 |
| `automation/page_screenshot_test.go` | `KEEP_PACKAGE` | 是：`parseScreenshotOptions`、`buildScreenshotResponse` | screenshot 参数和 path/object/bytes/none 投影 | `t.TempDir()`，不截真实屏 | 防止 clip/displayIndex/returnType 校验和临时路径错误 | native parser/response builder 白盒；真实截图在 live。 |
| `automation/runtime_hardening_test.go` | `KEEP_PACKAGE` | 是：`jsMethodAllowlist`、static bundle cache、HTTP limit、resource counts | Go→Goja 暴露白名单、资源缓存并发与 cleanup 计数 | fake FS/HTTP、goroutine、Goja | 防止隐式导出 diagnostics、并发重复读 polyfill 和 Notifications 漏计数 | 核心 private hardening seam；JS surface 另由 Runtime catalog。 |
| `automation/runtime_stack_test.go` | `KEEP_PACKAGE` | 是：`normalizeRuntimeStack`、`applyRuntimeStackMode` alias seam | 非公开 legacy/upgraded/playwright global alias 选择 | Goja，无桌面 | 防止旧请求在删除兼容实现前发生无意破坏 | 只保留内部 alias seam；新脚本省略 `-stack`，没有公共 stack contract。 |
| `automation/screen_capture_darwin_test.go` | `KEEP_PACKAGE` | 是：`boundedCaptureBuffer`、helper flag、error mapping | Darwin selector/helper 协议和有界诊断 | 无真实屏幕；合成 helper input | 防止 stdout/stderr 无界、路由串线和错误码漂移 | 平台 helper 私有 seam，保留同包。 |
| `automation/screen_capture_test.go` | `SPLIT_JS_CONTRACT` | 是：option parser、`registerScreenCapture`、session stop/finalize | selector/recording fake backend、handle 投影、teardown | fake displays/recorder、Goja EventLoop、`t.TempDir()` | 防止 invalid target 触发 backend、stop 非幂等和 teardown 不 finalize | Go session seam 留同包；公共 `Screen` 由 `tests/runtime-api/unit/screen.test.js`，真实捕获由 `tests/runtime-api/live/capture-screen.test.js`。 |
| `automation/screen_test.go` | `KEEP_PACKAGE` | 是：`computeVirtualBounds` | 多显示器虚拟坐标纯函数 | 无 | 防止负坐标、多屏 union 和空列表回归 | 纯算法白盒，不需要真实显示器。 |
| `automation/system_session_test.go` | `KEEP_PACKAGE` | 是：session action parser/backend 与 confirmation gate | lock/logout/restart/shutdown 的能力与确认策略 | fake backend；Darwin capability case 可 skip | 防止危险动作未确认、unsupported 仍执行 | 安全策略 seam 同包保留；默认不做真实 session mutation。 |
| `automation/test_output_test.go` | `KEEP_PACKAGE` | 是：为同包测试提供 `testOutputDir` 等 helper | test artifact 路径约束 | 环境变量、`.runtime` 文件路径 | 自身无 Test；调用时拒绝源码目录外持久输出 | 仅 test build helper，不是伪测试工具。 |
| `automation/utils_test.go` | `KEEP_PACKAGE` | 是：`createJSMethodWrapper` | Go method `[]byte` 返回的 ArrayBuffer projection | Goja | 防止通用 wrapper 把 bytes 暴露为普通 slice | 极小但必要的 private reflection seam。 |
| `automation/vision_js_integration_test.go` | `SPLIT_JS_CONTRACT` | 是：直接构造 `Vision{defaultProvider, defaultLang, providers}` 并注入 private provider state | typed array 输入穿过真实 Goja binding 的 integration seam | Goja、fake OCR provider | 防止 JS TypedArray 到 native bytes 的转换断裂 | 保留 bridge integration；公共 Vision 由 `tests/runtime-api/unit/vision.test.js`。 |
| `tests/automation/vision_layout_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported Vision layout/annotation API，并按返回的公开 map shape 断言 | generic hints 到 layout algorithm 的 Go integration | 合成 PNG、`t.TempDir()` | 防止 hints 解析和 separator/region shape 丢失 | 已从 `automation/vision_layout_test.go` 迁至外部 package；不再借用 `layoutSeparator`/`visionParse*` 私有 helper。 |
| `automation/vision_test.go` | `SPLIT_JS_CONTRACT` | 是：`parseOCRResponse`、provider registry/fake 与 image extraction | OCR provider 选择、输入变体、capability 和 detectUI filter | fake provider、临时图片、Goja ArrayBuffer | 防止 provider/lang/profile 覆盖和 bbox/clickPoint 过滤回归 | Go provider seam 留同包；公共 `Vision` 由 `tests/runtime-api/unit/vision.test.js`。 |
| `automation/wechat_visualization_test.go` | `MOVE_TOOL` | 是：旧文件借用同包 ImageColor 与绘图 helper | 读取真实 WeChat 截图并输出 median/mean 标注和 JSON | 外部截图、文件输出；缺图即 skip | 只有格式检查和日志，没有业务 expected comparison | 已迁为 `tests/wechat/tools/visualize-layout/main.go`；显式命令、输入和 `.runtime` 输出。 |
| `automation/window_manager_core_test.go` | `KEEP_PACKAGE` | 是：window target identity、capability matrix 与 error helper | 跨平台 window facade 解析和 fail-closed 顺序 | fake backend | 防止 stale target/错误 PID 和未支持能力伪成功 | native window policy 白盒；真实窗口动作在 live JS。 |
| `automation/window_manager_darwin_test.go` | `KEEP_PACKAGE` | 是：`runJXAWithOptions`、fallback resolver、exact PID matcher | JXA timeout/error classification、fallback 与 titleless identity | helper subprocess、fake resolver；2 个 case 需 live env | 防止超时不 kill、权限错误误分类和同名窗口误操作 | 主体为确定性私有 seam；两个真实 CGWindow case 已各自 env gate，故文件仍 `KEEP_PACKAGE`。 |
| `cmd/opencv-healthcheck/main_test.go` | `KEEP_PACKAGE` | 是：`checkTemplateMatching` | healthcheck 命令的 OpenCV 探测 | tagged CGO/OpenCV，合成图 | 防止命令在 backend 不可用时仍报告健康 | `package main` 私有命令 seam；不等于 JS Runtime contract。 |
| `cmd/opendesk-visual-runner/main_test.go` | `KEEP_PACKAGE` | 是：`sameApp`、`matchingElements`、`requiredSuccesses`、artifact finalizer | visual runner 选择、95% 门槛和 provenance | `t.TempDir()`、合成 window/model records | 防止错误目标被算成功、截图 provenance 丢失 | CLI 内部决策与报告白盒，保留 `package main`。 |
| `cmd/opendesk/runtime_endpoint_test.go` | `KEEP_PACKAGE` | 是：Runtime endpoint owner、auto/explicit resolver 与 listener lifecycle 私有 seam | loopback auto allocation、explicit port exactness/conflict、port zero rejection、close cleanup、production startup mode selection | TCP listeners on loopback, no desktop or external service | 防止默认 Runtime 回退固定端口、显式 HTTP 静默换端口、listener 泄漏或生产启动路径绕过 allocator | 内部 Go transport seam；公开 HTTP 行为由 CLI/live smoke 证明。 |
| `cmd/opendesk/execution_signals_test.go` | `KEEP_PACKAGE` | 是：`newExecutionSignalController` | 首次信号取消、再次信号强退的状态机 | fake channel/clock | 防止 Ctrl-C 无法清理或外部取消误触发 force | 进程生命周期白盒，只能在 `package main` 精确测试。 |
| `cmd/opendesk/main_custom_ui_config_test.go` | `KEEP_PACKAGE` | 是：`resolveCustomUIActivation` | CLI flag 与项目 config 的 UI capability 优先级 | `t.TempDir()` config | 防止 project config 注入 host path 或覆盖 `-no-ui` | CLI 安全配置 parser seam。 |
| `cmd/opendesk/main_http_test.go` | `KEEP_PACKAGE` | 是：`parseVisionRequestPayload` | JSON/multipart/form/binary Vision HTTP payload 解析 | `httptest`、临时 multipart 文件 | 防止 body 类型误判和 cleanup 泄漏 | HTTP transport parser 属于命令内部，不是 Runtime JS API。 |
| `cmd/opendesk/main_native_extension_test.go` | `KEEP_PACKAGE` | 是：CLI request detection、param decode 与 execution envelope | Native Extension CLI one-shot transport | fake host，无子进程 | 防止非 object params 调 host、错误/证据 envelope 串线 | `package main` transport seam；V1 JS contract另测。 |
| `cmd/opendesk/main_notify_helper_test.go` | `KEEP_PACKAGE` | 是：私有 helper-mode 参数判定 | macOS 通知 helper 的不可公开入口 | 无 | 防止普通 CLI 参数意外进入 helper mode | 小型但高价值的 privilege-boundary 断言。 |
| `cmd/opendesk/main_script_source_test.go` | `KEEP_PACKAGE` | 是：source resolution、snapshot/hash、artifact/summary helper | file/text/stdin 互斥和 execution artifact | `t.TempDir()`、stdin | 防止多 source 静默覆盖、hash 不稳定和 summary 路径错误 | CLI execution 装配白盒。 |
| `cmd/opendesk/main_workdir_test.go` | `KEEP_PACKAGE` | 是：`applyWorkingDirectory` | CLI 工作目录切换和错误 | `t.TempDir()`；测试恢复 cwd | 防止缺失目录仍运行或污染后续测试 cwd | 进程级 helper 需同包且有 cleanup。 |
| `cmd/opendesk/script_instance_test.go` | `KEEP_PACKAGE` | 是：`acquireScriptInstance` | 同一 canonical script takeover 与不同脚本隔离 | Unix socket/临时目录、goroutine、clock | 防止误杀其他脚本或旧实例未释放 | CLI 单实例私有状态机。 |
| `internal/aicli/commands_test.go` | `KEEP_PACKAGE` | 是：route registry、envelope、recipe normalizer 和 rect parser | `opendesk ai` command/schema/JSON 边界 | 固定 JSON，无桌面动作 | 防止 registry 无 handler、输出多于一条 JSON 或 recipe 未 await | internal CLI contract，不是 Goja Runtime global。 |
| `tests/semantic-exec/benchmark_smoke_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported `benchmark.RunSemanticSmokeSuite` | 语义 smoke 覆盖矩阵与报告稳定性 | 仓库 `tests/semantic-exec/fixtures` | 防止缺少 outcome 类别或 false-success case 仍通过 | 已从 `pkg/benchmark/semantic_smoke_test.go` 迁至外部 package；fixture 随顶层语义测试域放置。 |
| `tests/container/container_test.go` | `MOVE_GO_BLACKBOX` | 否：主要调用 exported Container API | container owner、close 与禁止 runtime borrowing | fake config/service | 防止重新暴露 raw Runtime 或 close 后资源仍可用 | 已从 `pkg/container/container_test.go` 迁至外部 package；Go container ownership contract，与 JS 用户 API 无关。 |
| `tests/custom-ui/core/icons_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported icon registry/token API | SF Symbol allowlist 的完整性与 presentation metadata | 仓库受审图标表 | 防止重复、无 label 或未审核图标进入 toolbar | 已从 `pkg/customui/icons_test.go` 迁至外部 package；图标 policy 不再与 Custom UI 源码混放。 |
| `pkg/customui/process_driver_test.go` | `KEEP_PACKAGE` | 是：host candidate、protocol frame、event validator、lease | UI host subprocess handshake、stdout purity、global lease、cleanup | helper subprocess、临时 executable、clock | 防止 host 污染协议、早退卡死或多 session 抢占 | process driver 私有协议 seam；不声称真实窗口视觉。 |
| `tests/custom-ui/core/queue_test.go` | `MOVE_GO_BLACKBOX` | 否：仅通过 exported EventQueue/Event/Error API | UI event 顺序、允许的 coalescing、overflow/close | 纯内存 | 防止高频事件乱序或 overflow 静默丢失 | 已从 `pkg/customui/queue_test.go` 迁至外部 package；仍是 Go 并发 contract，但不留在源码目录。 |
| `tests/custom-ui/core/session_concurrency_test.go` | `MOVE_GO_BLACKBOX` | 否：仅用 exported Session/Driver/Window interfaces 和本地 fake | create/close 竞态、retryable host failure、terminal close | goroutine、fake driver | 防止 duplicate ID race、close 后复活和 host failure 半关闭 | 已从 `pkg/customui/session_concurrency_test.go` 迁至外部 package；test WindowSpec 已随外置 fake 内聚。 |
| `pkg/customui/session_test.go` | `KEEP_PACKAGE` | 是：测试内 fake driver 观察 `control` 状态和 calls | Window state machine、control updates、duplicate/unknown guards | fake driver | 防止非法 bounds 到达 driver、close 非幂等 | native model 白盒；JS public handle另测。 |
| `tests/custom-ui/toolbar_model_test.go` | `MOVE_GO_BLACKBOX` | 否：调用 toolbar model API | 生成 icon registry、orientation 与 wrapping policy | 无 | 防止 registry 非有序完整、vertical 超限、horizontal 计算溢出 | 已从 `pkg/customui/toolbar/model_test.go` 迁至外部 package；纯 Go policy 不再与源码混放。 |
| `pkg/customui/validate_test.go` | `KEEP_PACKAGE` | 是：通过同包 mutation/control state 检查 normalize 结果 | HTML/CSS/resource path、control order 与 image source 校验 | `t.TempDir()` fixture | 防止路径逃逸、derived 字段注入和不可信 icon | native declaration 安全边界白盒。 |
| `tests/desktopvision/annotate_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported annotation API | bbox/center 绘制和 PNG artifact | 内存 image、`t.TempDir()` | 防止标注坐标和文件编码回归 | 已从 `pkg/desktopvision/annotate_test.go` 迁至外部 package；受控图像数据不构成同包保留理由。 |
| `tests/desktopvision/coordinates_test.go` | `MOVE_GO_BLACKBOX` | 否：调用 exported coordinate resolvers | normalized/image/window/screen 坐标转换 | 固定 geometry | 防止零尺寸、越界 bbox 和 scale 转换错误 | 已从 `pkg/desktopvision/coordinates_test.go` 迁至外部 package；纯 Go geometry contract。 |
| `tests/desktopvision/gates_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported action gate/types | 唯一目标、风险、置信度与 stale fail-closed | 固定 target records | 防止 ambiguous/stale target 被执行 | 已从 `pkg/desktopvision/gates_test.go` 迁至外部 package；安全决策可由公开模型完整表达。 |
| `pkg/desktopvision/provider_test.go` | `KEEP_PACKAGE` | 是：`perceptionSchema` 私有 schema builder | provider JSON schema、provenance、timeout 与 coordinate resolve | fake model、clock、`t.TempDir()` | 防止 unknown fields、截图 SHA 不符或超时仍接受感知 | provider/security seam 保留包内；sample fixture 已内聚到此私有测试文件。 |
| `tests/desktopvision/script_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported replay-script generator/types | deterministic replay script generation | 固定 Flow IR | 防止缺目标 action、遗漏 post-verification 或 dry-run 丢失 | 已从 `pkg/desktopvision/script_test.go` 迁至外部 package；生成字符串断言不需要实现目录访问。 |
| `tests/desktopvision/trace_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported TraceRecorder/normalize API | NDJSON trace 与坐标 copy | `t.TempDir()` | 防止 trace 非结构化或 target pointer alias | 已从 `pkg/desktopvision/trace_test.go` 迁至外部 package；artifact writer 不再以同包位置作为默认。 |
| `tests/desktopvision/types_test.go` | `MOVE_GO_BLACKBOX` | 否：marshal exported domain types | perception JSON schema 与 Risk 排序 | 无 | 防止协议字段和安全等级顺序漂移 | 已从 `pkg/desktopvision/types_test.go` 迁至外部 package；Go domain schema contract。 |
| `tests/execution/desktop_events_test.go` | `MOVE_GO_BLACKBOX` | 否：仅用 exported Request/Run/artifact API 注入 public fake backend | Events 让 execution 存活、回调和结束 cleanup | fake desktop backend、goroutine、clock | 防止 runner 过早退出或 teardown 后 subscription 残留 | 已从 `pkg/execution/desktop_events_test.go` 迁至外部 package；公开 Event shape 仍由 `tests/runtime-api/unit/events.test.js`。 |
| `tests/execution/global_shortcut_test.go` | `MOVE_GO_BLACKBOX` | 否：仅用 exported Request/Run/artifact API 注入 public fake backend | shortcut callback、keepalive、failure cleanup | fake backend、goroutine、clock | 防止 callback failure 后注册残留或 execution 不结束 | 已从 `pkg/execution/global_shortcut_test.go` 迁至外部 package；公开 globalShortcut 语义仍由 `tests/runtime-api/unit/global-shortcut.test.js`。 |
| `tests/execution/manager_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported Manager/ExecutionResult/AgentSummary | 并发 execution registry、CancelAll/WaitAll、shutdown admission | goroutine | 防止 shutdown 后仍接收任务或 WaitAll 提前返回 | 已从 `pkg/execution/manager_test.go` 迁至外部 package；manager 不再以同包测试为默认位置。 |
| `pkg/execution/audio_pattern_runtime_api_test.go` | `SPLIT_JS_CONTRACT` | 否：只用 exported execution Request/Run 和 Audio capture backend interfaces | 注入确定性 PCM 后运行真实 watchSound、waitForSound、3s/12s 双 order cue + payment/confuser 与 cleanup-failure JavaScript | Goja execution、合成 WAV、memory capture backend、临时 Evidence | 防止公开 match envelope、cooldown/干扰误触发、cached wait Promise、stop 幂等、cleanup failure 误 resolve 和资源计数断裂 | Go 仅提供 backend/harness；用户行为事实源是 `tests/runtime-api/seams/audio-pattern-positive.js`、`audio-pattern-market.js` 与 `audio-pattern-cleanup-failure.js`。 |
| `pkg/execution/native_extension_privacy_unix_test.go` | `KEEP_PACKAGE` | 是：helper-process 模式与 persistent artifact 检查 | extension remote error 的日志/summary 脱敏 | helper subprocess、`t.TempDir()` | 防止 extension stderr/secret 进入持久 Evidence | Unix execution privacy integration。 |
| `pkg/execution/runner_teardown_test.go` | `SPLIT_JS_CONTRACT` | 否：只用 exported execution Request/Run、artifact、App Shell 和 backend interfaces | 取消时多个 hostile Promise rejection handler、音频 session teardown，以及 App Shell 顶层完成后的事件驱动存活 / same-Execution action / unified quit | Goja execution、goroutine、合成 WAV、memory audio/UI backend | 防止单次 Interrupt 被消耗后第二个无限 handler 卡住 cleanup，或 App Shell 过早结束、另开 Runtime、退出后残留窗口 | Go 负责 runner/watchdog/native-owner seam；用户脚本分别在 `tests/runtime-api/seams/audio-pattern-teardown.js` 与 `tests/runtime-api/seams/app-shell-lifecycle.js`，公开 App Mode 行为仍由正式 Runtime fixture/live gate 验收。 |
| `tests/execution/runner_lifecycle_test.go` | `MOVE_GO_BLACKBOX` | 否：仅经 exported Request/Run/artifact API 驱动 lifecycle | async HTTP、Abort、unhandled rejection、deadline 与 goroutine drain | loopback HTTP、clock、goroutine、临时 artifacts | 防止 Promise/cancel 后 worker 或 goroutine 累积 | 已从 `pkg/execution/runner_lifecycle_test.go` 迁至外部 package；用户 surface 仍由 Runtime JS catalog 负责。 |
| `tests/execution/runner_test.go` | `MOVE_GO_BLACKBOX` | 否：仅经 exported Request/Run/artifact API 与公开 Custom UI interfaces 注入 fake | Custom UI、Dialog、stack、Execution、Native Extension opt-in 与 timeout cleanup | fake UI、loopback、clock、`t.TempDir()` | 防止 capability 越权、unawaited resource 泄漏和 busy loop 不可中断 | 已从 `pkg/execution/runner_test.go` 迁至外部 package；Go integration 不替代 Runtime JS public contract。 |
| `tests/runtime/runtime_ownership_test.go` | `MOVE_GO_BLACKBOX` | 否：静态读取受审源码而不访问 execution 私有符号 | EventLoop ownership 和禁止跨 goroutine 直接触碰 Goja 的静态约束 | 仓库源码文件 | 防止关键 `RunOnLoop`/`Interrupt` 约束被移除 | 已从 `pkg/execution/runtime_ownership_test.go` 迁至外部 package；静态规则属于仓库级 runtime test，而非 execution 源码同包测试。 |
| `pkg/http/handler_test.go` | `KEEP_PACKAGE` | 是：读取 `Handler.manager` 及 `Server.handler`/`Server.server` 私有字段以检查取消、idle 和 listener state | HTTP routes、capability、cancel/shutdown、并发和 status | `httptest` loopback、fake UI、clock | 防止远程 UI 越权、shutdown 留资源和 stack 默认漂移 | transport/server 白盒必须同包；HTTP 用户入口仍可另行做黑盒 request smoke。 |
| `pkg/http/scheduler_handler_test.go` | `KEEP_PACKAGE` | 是：`schedulerRequestBodyLimit` | Scheduler HTTP CRUD、inline source privacy、origin/host gate | loopback HTTP、SQLite temp DB、clock | 防止超限正文泄露、跨域/远程请求和删除语义错误 | service transport 白盒，非 JavaScript Runtime global。 |
| `pkg/mcpserver/contract_adapter_test.go` | `KEEP_PACKAGE` | 是：tool registry、guard 和 revalidation helper | Runtime result 到 MCP schema、geometry 与 atomic focus guard | fake runtime/window | 防止 preview 执行动作、focus 后目标变化或 guard 缺 `executed:false` | MCP adapter/security seam。 |
| `pkg/mcpserver/recorder_test.go` | `KEEP_PACKAGE` | 是：复用同包 `fakeRuntime` 与 `callToolPayload` helper，检查内部 click call record | action trace、distill/compile 与 wrong-window stop | `t.TempDir()`、fake runtime | 防止记录越过 guard 或 deterministic compile 含 AI call | MCP Recorder adapter 白盒必须同包；它不是 Runtime JS API。 |
| `pkg/mcpserver/runtime_test.go` | `KEEP_PACKAGE` | 是：normalize、ack、guard、revalidation、error wrapper | MCP 参数/错误/active-window adapter | 固定 maps、fake errors | 防止 external field 丢失、错误前缀和 ambiguity remediation 漂移 | 私有 adapter 白盒。 |
| `pkg/mcpserver/server_test.go` | `KEEP_PACKAGE` | 是：tool handlers、strategy 和 action helper | JSON-RPC protocol、schemas、tool chaining、fail-closed action | in-memory streams、fake runtime、少量 `t.TempDir()` | 防止 notification 被响应、无效参数到达 runtime、ambiguous/stale target 被执行 | MCP server contract 应留服务包；不是 Goja surface。 |
| `pkg/nativeextension/discovery_fifo_unix_test.go` | `KEEP_PACKAGE` | 是：为同包提供 Unix FIFO fixture hook | build-tagged discovery file-type seam | 无运行 case | 让 `discovery_test.go` 在 Unix 断言 FIFO 被拒 | 仅 test build helper，有调用价值，不是伪工具。 |
| `pkg/nativeextension/discovery_fifo_windows_test.go` | `KEEP_PACKAGE` | 是：为同包提供 Windows 无 FIFO hook | Windows build compatibility seam | 无运行 case | 保证共享 discovery test 在 Windows 可编译且语义明确 | build-tag helper，保留同包。 |
| `pkg/nativeextension/discovery_test.go` | `KEEP_PACKAGE` | 是：manifest parser、publisher/user root helper 与 artifact snapshot | strict manifest、root/ACL/symlink/collision、inert discovery | `t.TempDir()` 文件树；平台 path branch | 防止 cwd/HOME 偷偷参与 discovery、包替换和可写祖先被接受 | Native Extension security 核心白盒。 |
| `pkg/nativeextension/host_test.go` | `KEEP_PACKAGE` | 是：`protocolRequest` 和 helper-process entry | one-shot process protocol、deadline、bounds、Evidence redaction | helper subprocess、clock、`t.TempDir()` | 防止 stdout/stderr 污染、超时不杀进程和 params/result 入 Evidence | native host process seam，保留同包。 |
| `pkg/nativeextension/path_acl_darwin_nocgo_test.go` | `KEEP_PACKAGE` | 是：`validatePlatformACL` | Darwin non-CGO 必须 fail closed | 无 | 防止缺 ACL backend 时默认为安全 | build-tag 安全 invariant。 |
| `pkg/nativeextension/path_acl_darwin_test.go` | `KEEP_PACKAGE` | 是：`validatePlatformACL` 与 discovery snapshot | Darwin extended ACL allow/deny 与 replacement | 本机 `chmod`/ACL subprocess、`t.TempDir()` | 防止 allow ACL 或后加 ACL 绕过信任检查 | 平台 filesystem security seam；不是普通 live UI。 |
| `pkg/nativeextension/process_unix_test.go` | `KEEP_PACKAGE` | 是：调用同包 `callHelperContext`、`requireCallError`、`assertFailureEvidence` 与 `TestMain` helper-process mode | timeout/cancel 杀整个 Unix extension process group | helper shell process、clock、`t.TempDir()` | 防止只杀父进程留下 child | Unix helper-process seam 必须留同包，不能由外置测试复用 private `TestMain` protocol。 |
| `pkg/nativeextension/resolver_test.go` | `KEEP_PACKAGE` | 是：`defaultExecutableDirectory` | program-relative executable 解析与 basename 安全 | 临时 executable path | 防止 cwd、`..`、NUL 或绝对 override 污染默认 discovery | 私有 resolver 安全 seam。 |
| `pkg/nativeextension/user_data_dir_darwin_test.go` | `KEEP_PACKAGE` | 是：`currentUserDiscoveryRoot` | Darwin user root path contract | fake HOME path | 防止相对/空 home 生成不安全 root | 平台路径 helper 白盒；默认 discovery 当前不扫描此 root。 |
| `pkg/nativeextension/user_data_dir_linux_test.go` | `KEEP_PACKAGE` | 是：`currentUserDiscoveryRoot` | Linux absolute XDG path contract | 注入环境值，无目标机 live | 防止绝对 XDG_DATA_HOME 被错误依赖 HOME | build-tag 路径纯函数；仅 compile/package evidence。 |
| `pkg/nativeextension/user_data_dir_windows_test.go` | `KEEP_PACKAGE` | 是：`currentUserDiscoveryRoot`、`localAppDataKnownFolder` hook | Windows Known Folder 成功/失败/非法路径 | fake system hook，无 Windows live | 防止失败 fallback 到不可信路径 | build-tag 安全白盒；不表述为目标机验证。 |
| `tests/semantic-exec/operator_maintenance_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported `operator.AuditSemanticFixtures` | operator semantic fixtures 的维护约束 | 仓库 `tests/semantic-exec/fixtures` | 防止 fixture 缺关键 outcome 或 schema 漂移 | 已从 `pkg/operator/semantic_maintenance_test.go` 迁至外部 package；维护审计不再与 operator 源码混放。 |
| `tests/recorder/recorder_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported Store/Manager/Flow/Replay APIs 与本地 replay fake | session 隔离、tail recovery、redaction、Flow IR、deterministic replay | `t.TempDir()`、goroutine | 防止 secret 泄漏、damaged tail 破坏恢复和 ambiguous target 被执行 | 已从 `pkg/recorder/recorder_test.go` 迁至外部 package；MCP wire 另测。 |
| `pkg/recorder/schema_test.go` | `KEEP_PACKAGE` | 是：包内 schema/fixture resolution | Recorder JSON schemas 可解析且接受 model-required fields | 仓库 schema 文件 | 防止 schema 不合法或与 model required 字段断裂 | schema package invariant。 |
| `tests/runtime/execution_gate_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported ExecutionGate API | 并发容量、release 与 close admission | context/clock | 防止容量泄漏和 close 后新 acquire | 已从 `pkg/runtime/pool_test.go` 迁至外部 package；当前不是旧 Goja pool，且没有私有依赖可作为保留理由。 |
| `tests/runtimeconfig/config_test.go` | `MOVE_GO_BLACKBOX` | 否：仅通过 exported Load/ResolveUI/types/errors | strict config、UI 优先级、legacy fallback | `t.TempDir()` config 文件 | 防止未知字段、显式缺失被静默 fallback | 已从 `pkg/runtimeconfig/config_test.go` 迁至外部 package；本地 `writeConfig` 只是测试辅助，不需要同包访问。 |
| `pkg/scheduler/executor_test.go` | `KEEP_PACKAGE` | 是：`execute` hook 与 script path normalizer | file/inline JS 交给现有 execution 并写标准 Evidence | `t.TempDir()`、真实内嵌 Runtime 但无桌面 | 防止另造 JS executor、路径逃逸和 artifact 缺失 | Scheduler native service seam；不是新 Runtime global。 |
| `tests/scheduler/schedule_test.go` | `MOVE_GO_BLACKBOX` | 否：调用 schedule parser | every/cron next-run 与非法表达式 | 固定 clock | 防止接受非标准 cron 或负 interval | 已从 `pkg/scheduler/schedule_test.go` 迁至外部 package；纯 Go 时间算法 contract。 |
| `tests/scheduler/service_test.go` | `MOVE_GO_BLACKBOX` | 否：仅用 exported Service/Store/Job/Executor APIs 与本地 executor fake | file/inline CRUD、restart recovery、misfire、fixed delay、serialization | temp DB/files、fake clock、goroutine | 防止 restart 丢任务、misfire 重放多次和并发 RunNow | 已从 `pkg/scheduler/service_test.go` 迁至外部 package；test Job fixture 已随外置 fake 内聚。 |
| `pkg/scheduler/store_test.go` | `KEEP_PACKAGE` | 是：`formatTime` 和内部 schema migration fixture | SQLite lifecycle、inline source、history 与 legacy migration | temp SQLite DB | 防止删除任务误删 history、正文不持久或 migration 非幂等 | persistence 白盒留 store 包。 |
| `tests/semantic-exec/mock_runtime_test.go` | `MOVE_GO_BLACKBOX` | 否：通过 exported scenario runner/fakes | happy、permission blocked、partial、false-success、budget exhaustion | 固定内存 fixture | 防止 outcome 覆盖不闭合 | 已从 `pkg/semanticexec/mock_runtime_test.go` 迁至外部 package；domain state-machine contract。 |
| `tests/semantic-exec/status_test.go` | `MOVE_GO_BLACKBOX` | 否：调用 exported status helpers | status precedence、terminal 和 human gate | 无 | 防止 blocked/false-success 优先级回归 | 已从 `pkg/semanticexec/status_test.go` 迁至外部 package；纯 Go domain rule。 |
| `tests/semantic-exec/verify_test.go` | `MOVE_GO_BLACKBOX` | 否：调用 exported verifier helpers | business verifier、degraded/partial 与 false-success | 固定 fixture | 防止 action success 掩盖业务验证失败 | 已从 `pkg/semanticexec/verify_test.go` 迁至外部 package；纯 Go verification policy。 |
| `pkg/visionrun/atomic_step_plan_test.go` | `KEEP_PACKAGE` | 是：report map helper `schemaVersion`、`arrayOfMaps` | atomic step plan 与 bundle artifact | `t.TempDir()` | 防止多动作被错误合并或 schema/status 缺失 | visionrun pipeline artifact 白盒。 |
| `pkg/visionrun/bundle_test.go` | `KEEP_PACKAGE` | 是：report schema helper | run bundle skeleton 与 preflight blocker | `t.TempDir()` | 防止 preflight fail 后仍继续或缺 artifact 骨架 | package pipeline contract。 |
| `pkg/visionrun/capture_contract_test.go` | `KEEP_PACKAGE` | 是：report map/number helper | precise/coarse capture region contract | `t.TempDir()`、固定 window geometry | 防止区域粒度与 schema 漂移 | offline artifact assertion，不触碰真实屏幕。 |
| `pkg/visionrun/capture_template_audit_test.go` | `KEEP_PACKAGE` | 是：schema helper | 存储的 region template 与 capture contract 对照 | 仓库 fixture、`t.TempDir()` | 防止 template 过期或区域命名不一致 | fixture audit 有明确 fail，不是输出工具。 |
| `pkg/visionrun/compare_test.go` | `KEEP_PACKAGE` | 是：`decodeCompareReport` | screenshot compare report 与 diff image | 合成 PNG、`t.TempDir()` | 防止 score/report/diff 不一致 | 确定性图像算法/Artifact test。 |
| `pkg/visionrun/detect_test.go` | `KEEP_PACKAGE` | 是：`artifactPath`、schema helper | detect regions contract 与 slash-normalized path | 合成 PNG、`t.TempDir()` | 防止 artifact path 平台漂移和 region schema 缺失 | pipeline package 白盒。 |
| `pkg/visionrun/diagnose_repair_test.go` | `KEEP_PACKAGE` | 是：report map helper | validate failure 后 diagnose、repair、rerun 顺序 | `t.TempDir()`、固定 screenshot metadata | 防止失败后跳过诊断或错误标成功 | offline state pipeline test。 |
| `pkg/visionrun/infer_test.go` | `KEEP_PACKAGE` | 是：`zoneByID`、report map helper | structure-first infer artifacts 与 actionability | `t.TempDir()`、固定 detect input | 防止 zone/action target/OCR map 缺档 | pipeline artifact assertions。 |
| `pkg/visionrun/mirror_test.go` | `KEEP_PACKAGE` | 是：report map helper | HTML/CSS/meta mirror 与 auxiliary non-authority | `t.TempDir()` | 防止辅助模型覆盖主决定或缺 provenance | deterministic artifact test。 |
| `pkg/visionrun/probe_plan_capture_test.go` | `KEEP_PACKAGE` | 是：report map helper | probe plan capture preferences 与 candidates | `t.TempDir()` | 防止 probe 丢 allowed actions/capture 参数 | package planner contract。 |
| `pkg/visionrun/real_validation_test.go` | `KEEP_PACKAGE` | 是：`readJSONMap`、report helper | validate mode 消费一张 fixture screenshot 并产 report | 测试自建 screenshot、`t.TempDir()` | 防止 real-mode 代码路径缺 validation report | 名称含 real 但输入为受控 fixture，不是当前桌面 live。 |
| `pkg/visionrun/run_default_source_test.go` | `KEEP_PACKAGE` | 是：report helper | parse mode 默认 golden source 选择 | `t.TempDir()` fixture | 防止默认 source 解析回旧路径 | package orchestration 白盒。 |
| `pkg/visionrun/run_real_defaults_test.go` | `KEEP_PACKAGE` | 是：report helper | validate auto 选择 latest real report | `t.TempDir()` 内自建 report/screenshot | 防止按时间选择错误或读旧 `temp/` | 受控 filesystem test，不是实机 Evidence。 |
| `pkg/visionrun/run_test.go` | `KEEP_PACKAGE` | 是：report helper | parse mode unified run report | `t.TempDir()` | 防止 stage summary/status 不闭合 | package runner artifact test。 |
| `pkg/visionrun/runtime_preflight_test.go` | `KEEP_PACKAGE` | 是：`newRuntimePage`、`newRuntimeWindowManager`、`newRuntimeVision` hooks | offline warning 与 target-window/OCR readiness | injected fake Runtime owners、`t.TempDir()` | 防止 offline 模式硬失败或缺窗口仍 pass | private dependency injection seam，保留同包。 |
| `pkg/visionrun/send_mode_test.go` | `KEEP_PACKAGE` | 是：report helper | send mode 到 execute-send stage 的受控路径 | `t.TempDir()` 自建 screenshot/report | 防止允许发送时仍跳 stage，且不做真实发送 | 测试只到计划/记录边界，无外部消息副作用。 |
| `pkg/visionrun/send_safety_test.go` | `KEEP_PACKAGE` | 是：`candidateMatchScore`、report helpers | draft evidence gate 与 candidate matching | `t.TempDir()`、固定 candidates | 防止无 draft Evidence 仍发送或匹配错误联系人 | 保留为发送前 fail-closed 的高价值安全白盒。 |
| `pkg/visionrun/similarity_audit_test.go` | `KEEP_PACKAGE` | 是：`zoneDiff`、weighted/average score helper | golden/current 环境相似度和 zone 信号 | 主 case 缺当前 fixture时显式 skip；纯函数 case 无外部依赖 | 防止颜色/尺寸信号或权重计算失真 | 保留算法断言；skip 明确表示未提供 live-like fixture。 |
| `pkg/visionrun/worker_bridge_test.go` | `KEEP_PACKAGE` | 是：schema helper | Agent probe report 到 run bundle 的 bridge | `t.TempDir()`、固定 report | 防止 timestamp/window/screenshot fields 丢失 | package artifact integration。 |
| `tests/mcp/tools/stdio-smoke/main_test.go` | `KEEP_PACKAGE` | 是：`startChild`、`finish`、`validateTrailingOutput` | stdio-smoke 工具自身的 drain 与污染判定 | helper process、clock、`t.TempDir()` | 防止 Wait 前丢尾部 stdout 或尾随非 JSON 被忽略 | 位于工具 package 的真正单元测试，不是被测产品伪测试。 |
| `third_party/kbinani-screenshot/screenshot_test.go` | `VENDOR_ONLY` | 否：上游外部 package API | 第三方真实屏幕 capture 与 benchmark | 当前桌面和 Screen Recording | 上游 smoke 不证明 OpenDesk 根模块 | 留在嵌套 module；仅在 `third_party/kbinani-screenshot` 单独运行并标 compile/live 等级。 |
| `third_party/robotgo/clipboard/clipboard_test.go` | `VENDOR_ONLY` | 否：`clipboard_test` 外部包 | 上游系统剪贴板 copy/paste 与 benchmark | 当前系统剪贴板 | 会改用户剪贴板，不能进根 gate | 留在 RobotGo 嵌套 module；仅显式 vendor/live 运行。 |
| `third_party/robotgo/robot_info_test.go` | `VENDOR_ONLY` | 否：上游 RobotGo public API | version、screen size、scale、active title | 当前桌面；多处只打印无断言 | 断言价值弱且平台相关 | 不修改上游测试；单列 vendor 状态，不计根模块通过率。 |
| `third_party/robotgo/robotgo_test.go` | `VENDOR_ONLY` | 是：上游同包 mouse/key/image helpers | RobotGo 鼠标键盘剪贴板图像/进程 live smoke | 真实桌面与输入设备；多处只打印 | 可能产生系统副作用，稳定断言不足 | 保持嵌套上游位置；其 module 显式 replace 到本仓库 macOS 13 兼容 screenshot 实现，`go test -run '^$' ./...` 当前通过；live 仍单列。 |

## 迁移与 live 入口

3 个 T 类文件已分别迁移到：

- `tests/automation/tools/image-layout-lab/main.go`（合并两个 image layout 生成/可视化伪测试）；
- `tests/wechat/tools/visualize-layout/main.go`（WeChat 离线可视化工具）。

两个 L 类 Darwin 测试默认 skip，只有显式设置下列环境变量才会读取真实系统状态：

```bash
OPENDESK_LIVE_AUDIO_TEST=1 go test ./automation -run '^TestDarwinAudioDeviceEnumerationMetadataDecodes$' -count=1
OPENDESK_LIVE_CLIPBOARD_TEST=1 go test ./automation -run '^TestDarwinRichClipboardMetadataCanBeReadWithoutContent$' -count=1
```

这些命令只证明对应设备/系统状态；它们不会替代 `tests/runtime-api/` 的 JavaScript 公共契约，也不自动计入普通 `go test ./...` 的 live 通过率。

## 增量登记

本节只追加基线之后新增的 Go 测试资产，不回写上方历史数量或迁移基线。

| 文件 | 主处置 | 私有依赖 | 主要职责 | 外部依赖 | 断言价值 | 结论与证据 |
| --- | --- | --- | --- | --- | --- | --- |
| `automation/accessibility_runtime_limits_test.go` | `SPLIT_JS_CONTRACT` | 是：`AccessibilityRuntime` 的 ref reservation、bounded queue、固定 native worker、resource counters 与 backend factory seam | 真实 Goja/EventLoop 下的 256 active refs、32 queued requests、Close 取消、迟到 handle 释放、未 await Promise teardown、release/stale 状态机 | 纯内存 fake App/Accessibility backend、goroutine 与 clock；不读取或操作真实桌面 | 防止超限请求进入 native backend、queued/in-flight teardown 泄漏、backend 跨 owner 调用、重复 release 或 stale ref 复活 | Go 文件只证明无法由公开 JS 稳定注入的 native owner/资源 seam；公开 Promise、错误 envelope 与默认生命周期继续由 `tests/runtime-api/accessibility.js`、`tests/runtime-api/accessibility-lifecycle.js` 负责。 |
| `automation/app_name_test.go` | `KEEP_PACKAGE` | 是：应用 target 的未导出 kind、macOS 规范化、匹配和 projection helper | macOS 本地化 Calculator 别名与进程观测身份的一致转换 | 纯内存 app target/state | 防止别名误匹配任意应用或 bundle ID、PID、观测名称投影漂移 | native App target 解析白盒；公开 `App` 结果由 `tests/runtime-api/acceptance/app-launch-name.js` 覆盖。 |
| `automation/console_routing_test.go` | `KEEP_PACKAGE` | 是：`initEventSink`、`consoleRoutingCapture` 与未导出 event 分类字段 | bootstrap console 事件降级及业务 console 方法保真 | 内存 sink | 防止框架 bootstrap 被伪装成业务日志或 console method 丢失 | Runtime 初始化日志路由 seam，不能由公开脚本构造相同的 bootstrap sink。 |
| `automation/file_json_test.go` | `SPLIT_JS_CONTRACT` | 是：文件提交状态机、写入 hooks、worker 生命周期与 RuntimeLifecycle | JSON 文件原子替换、取消时序、资源计数和无 EventLoop 拒绝 | 临时文件、符号链接、Goja EventLoop 和受控 worker | 防止失败覆盖旧文件、临时文件泄漏或 teardown 遗留异步 worker | native File JSON owner seam；公开 `File.readJSON()` / `File.writeJSON()` 契约由 `tests/runtime-api/unit/file-json.test.js`、`tests/runtime-api/acceptance/file-json.js` 覆盖。 |
| `automation/image_diff_test.go` | `KEEP_PACKAGE` | 是：image diff 解码、像素比较、忽略区域和 PNG 输出私有 helper | 合成图像下的阈值、alpha、裁剪、路径/data URL 输入与确定性差异图 | 合成 PNG、临时文件 | 防止像素边界、误差统计、忽略区域并集或输出编码发生漂移 | 图像算法白盒；用户层 `Image` API 的请求形状仍由 `tests/runtime-api/unit/image-color.test.js` 覆盖。 |
| `automation/image_template_benchmark_test.go` | `KEEP_PACKAGE` | 是：canonical matcher、template scene、region 和候选选择私有实现 | 典型桌面尺寸与模板尺寸下的纯 Go matcher 基准 | 合成内存图像 | 防止 benchmark 失去有效匹配而把无意义成本当性能数据 | package-local 性能回归基线，直接依赖未导出 matcher；不作为 Runtime 公共契约。 |
| `automation/image_template_opencv_benchmark_test.go` | `KEEP_PACKAGE` | 是：build-tagged experimental OpenCV primitive 与 canonical matcher 私有函数 | `opencv` tag 下 canonical 与实验性 TM_CCOEFF_NORMED 对照基准 | build-tagged OpenCV 依赖、合成图像 | 防止实验路径无匹配却被错误比较，且保持其非默认边界 | 可选 native 性能 seam，不能移为普通 JS Runtime 测试或默认目标系统验证。 |
| `automation/image_template_test.go` | `KEEP_PACKAGE` | 是：模板匹配私有 candidate、scale、region 与解码 helper | 单/多结果、阈值、缩放、区域、输入格式和结果去重 | 合成 PNG/JPEG/base64、临时文件 | 防止候选排序、阈值和 legacy `FindPos` 结果形状回归 | 图像匹配算法白盒；公开 Image capability 由 `tests/runtime-api/unit/image-color.test.js` 单独约束。 |
| `automation/sqlite_internal_test.go` | `SPLIT_JS_CONTRACT` | 是：SQLite DSN、SQL lexical guard、canonical path key 等 native helper | URI escaping、Windows/UNC fidelity、SQL 安全词法判断与 symlink parent identity | 临时文件、符号链接、注入 OS 名称 | 防止 native I/O 之前的路径混淆或 lexical guard 绕过 | native SQLite owner seam；脚本可观察的 API 由 `tests/runtime-api/unit/sqlite.test.js`、`tests/runtime-api/sqlite-contract.js` 覆盖。 |
| `cmd/opendesk/console_config_test.go` | `KEEP_PACKAGE` | 是：main package 的 flag 访问、console resolver 和 test-only environment helper | 文件、进程环境和命令行的 console 配置优先级 | 临时 `.env` 文件、in-memory environment | 防止 `--console-mode`、颜色策略、agent 输出和 invalid value 解析回归 | CLI 装配白盒，需直接调用未导出的 main resolver。 |
| `cmd/opendesk/launchservices_args_test.go` | `KEEP_PACKAGE` | 是：main package 的 `stripLeadingMacOSLaunchServicesPSN` helper | Finder/LaunchServices 注入的首个 PSN 参数移除边界 | 固定 argv vectors | 防止脚本参数或 `--` 后数据被错误删除 | macOS launch argument sanitizer 的私有 CLI seam。 |
| `cmd/opendesk/app_mode_test.go` | `KEEP_PACKAGE` | 是：main package 的 App Mode argv 检测与 startup-mode 互斥 validator | `-app` detection、`--` 数据边界及 Script/HTTP/Vision/Native/helper/UI-disable 冲突 | 固定 Config/argv vectors | 防止 App Mode 越过既有 startup 分支或普通脚本参数被误判为 manifest | CLI 装配白盒；业务 Runtime 行为由 `tests/runtime-api/` 的 JavaScript App Mode fixture 验收。 |
| `pkg/customui/placement_test.go` | `KEEP_PACKAGE` | 是：memory window、placement resolver 和 work-area overflow helper | 九宫格锚点、初始约束、动态 placement 与负坐标 work area | 内存 window、固定 display geometry | 防止无效 placement 触达 host 或窗口落到不可见/overflow 坐标 | Custom UI driver 白盒；真实窗口视觉由独立 native UI 验收负责。 |
| `pkg/customui/toolbar_image_test.go` | `KEEP_PACKAGE` | 是：toolbar image validator、wire payload normalizer 与私有 image loader | 图标 metadata、输入路径、尺寸/编码限制和 source-path 隔离 | 受控 PNG/JPEG、临时文件 | 防止伪造 raster metadata、危险输入或本地 source path 泄露到 UI payload | Custom UI serialization/security seam，需同包 helper 与 toolbar model。 |
| `pkg/execution/audio_pattern_fixtures_runtime_api_test.go` | `SPLIT_JS_CONTRACT` | 是：execution `Run`、artifact lifecycle、注入 audio capture backend 与 cleanup parser | 真实 Goja execution 的 fixture audio start/stop、callback 与 artifact cleanup | 内存 PCM backend、临时 fixtures、goroutine 与 clock | 防止 native audio session 遗留、fixture timing 或 runtime cleanup 失真 | execution/native owner seam；脚本 API 行为由 `tests/runtime-api/sound-cancel.js`、`tests/runtime-api/sound-cancel-validation.js` 覆盖。 |
| `pkg/execution/emitter_test.go` | `KEEP_PACKAGE` | 是：Emitter writers、event finalization 和 agent summary 私有状态 | terminal ANSI 仅写终端、事件格式、finalize 去重和 status level | 内存 buffers、临时 artifact files | 防止 ANSI 污染日志、重复 execution error 或 terminal summary 级别漂移 | execution emitter 白盒，外部脚本不应直接控制其 writer/summary state。 |
| `pkg/execution/file_json_test.go` | `SPLIT_JS_CONTRACT` | 是：execution `Run`、artifact construction与未 await Promise drain | 每 execution workdir 隔离及 JSON 异步写入 teardown | 临时 workdir/artifacts、Goja Runtime | 防止相对路径跨 execution 或未 await 写入被遗弃 | execution lifecycle seam；公开 File JSON 语义由 `tests/runtime-api/unit/file-json.test.js` 覆盖。 |
| `pkg/execution/source_context_test.go` | `KEEP_PACKAGE` | 是：execution context 注册和 script path normalizer 私有 trust-boundary helper | SourceLabel 不能伪造 script path，relative script 只能解析到 immutable workdir | Goja Runtime、临时 workdir | 防止不可信 label 注入 path metadata 或脚本越出 workdir | execution provenance security seam，JS 无法构造受信 host Request。 |
| `pkg/terminalstyle/style_test.go` | `KEEP_PACKAGE` | 是：color policy、TTY detector、tag colorizer 与 summary parser 内部 helper | auto/always/never 颜色策略、prefix 着色、redirected stream 和 event-level priority | 内存 writers、注入 environment/TTY probe | 防止 ANSI 写入重定向流、颜色优先级错乱或 summary 从路径猜测失败 | terminal rendering package 白盒，非 Runtime public global。 |
| `tests/runtimeenv/environment_test.go` | `MOVE_GO_BLACKBOX` | 否：仅调用 exported `runtimeenv` Options、Resolve、Parse、Clone 与 Lookup | 项目 env 文件、显式文件、继承环境及平台名称规则 | 临时 `.env` 文件、固定 inherited environment | 防止 precedence、解析歧义、snapshot aliasing 或 Windows 名称规则漂移 | 外部 `runtimeenv_test` 包的黑盒测试，已位于顶层 `tests/runtimeenv/`，不依赖实现私有符号。 |
| `automation/recorder_internal_test.go` | `SPLIT_JS_CONTRACT` | 是：`recorderSession`、bounded queue、writer fault seam 与唯一动作归组函数 | 就绪后 stop 截止、积压排空、晚回调、重复 stop、取消、writer Write/Flush/Sync/Close/manifest 失败及动作边界 | 内存 backend、临时录制目录和脱敏事件 | 防止已接收事件在 stop 丢失、故障被伪装为 saved、drag/control-click/composition 被降级或键盘双重消费 | Go 文件只覆盖 JS 无法安全注入的 native owner/writer seam；公开 Recorder Promise、文件制作和 non-overwrite 契约由 `tests/runtime-api/recorder.js` 与 `tests/human-to-recipe/coordinate-recipe.js` 覆盖。 |
| `automation/recorder_uiohook_internal_test.go` | `KEEP_PACKAGE` | 是：libuiohook adapter 的进程级 atomic lease helper | dispatcher 独占、错误 owner 不可释放及 clean stop 后复用 | 纯内存 backend 指针；不启动系统监听 | 防止并发 execution 同时占用进程级 libuiohook dispatcher | build-tagged native 适配白盒，不产生真人输入副作用，也不替代 macOS/Windows live Runtime。 |
| `pkg/execution/recorder_runtime_api_test.go` | `SPLIT_JS_CONTRACT` | 是：execution `Run`、可信 capture capability、私有 Recorder backend/window/display seams 与 teardown | 真实 Goja execution 的 start/status/并发 stop/build 链及最终资源释放 | 内存输入 backend、固定窗口/显示器、临时录制目录 | 防止生产 JS 注入事件的同时验证 session handle、幂等 stop 和 execution cleanup | Go 仅提供 JS 无法安全公开的宿主 seam；公共调用断言保留在正式 `tests/runtime-api/seams/recorder-session.js` 中。 |
| `automation/accessibility_backend_darwin_test.go` | `SPLIT_JS_CONTRACT` | 是：Darwin `requireDarwinSetValueNotDisabled` 与原生 inspection 状态 | 缺失 `AXEnabled`、显式 enabled 和显式 disabled 三种 setValue 前置状态 | Darwin/cgo build tag；纯内存属性，不操作真实桌面 | 防止标准可写 `AXTextArea` 因省略 `AXEnabled` 被误拒绝，同时保持显式 disabled fail-closed | Go 只验证平台私有门禁；公开 `Accessibility.perform(..., { action: "setValue" })` 仍由 `tests/runtime-api/accessibility.js`、`tests/runtime-api/accessibility-native-macos.js` 与独立 Recorder 重放验证。 |
| `automation/keyboard_test.go` | `SPLIT_JS_CONTRACT` | 是：`normalizeKeyName` 到 robotgo modifier flag 的私有适配 | 公开 `Meta` 名称映射到 backend 接受的 `cmd` flag | 纯内存字符串映射，无真实键盘输入 | 防止生成脚本中的 `Meta+A` 被降级成普通 `a` 输入 | Go 只锁定 backend adapter seam；公开 keyboard 行为由 `tests/runtime-api/unit/keyboard.test.js`、live 输入 gate 与 Recorder 显式重放验证。 |
| `automation/window_manager_windows_test.go` | `KEEP_PACKAGE` | 是：Windows 私有 observation/expected-state、Win32 error 分类和 PID normalizer helper | Window Manager state readback predicates、Win32 errno 映射与无损 PID 输入转换 | Windows build tag、纯内存状态与 `syscall.Errno`；不操作真实桌面 | 防止 hidden/maximized/stale 状态误判成功、权限/超时/失效句柄误分类和 PID 有损转换 | 平台 adapter 白盒；真实窗口仍由 `tests/windows/window-manager/run-live.ps1` 验证，不把 hosted fixture 冒充 interactive desktop。 |
| `pkg/customui/notification_test.go` | `KEEP_PACKAGE` | 是：notification normalizer、session quota、capture visibility 与 ownership seam | 默认值、非法补丁、九宫格、跟随降级、终态与资源边界 | 内存 driver 与固定窗口几何 | 防止跨 execution 引用、迟到更新复活和截图污染 | 公开契约由 JS 用例负责；此文件只验证内部 seam。 |
| `pkg/http/inspector_test.go` | `KEEP_PACKAGE` | 是：Inspector service、API-only unit mux、配对/session token、TTL、并发、迟到提交与 artifact helper | 只读 route isolation、真 runner 形状投影、review/import/handoff、撤销、TTL 和 shutdown | `httptest`、内存 fake runner、`t.TempDir()` | 防止 execution/value/perform 旁路、跨 session、凭据重放、导入资格伪造、敏感树导出和迟到响应串窗 | HTTP/native controller 私有 seam；产品同源网络策略由 `pkg/http/inspector_control_test.go` 验证，真实 Runtime/AX 链由 JS live gate 验证。 |
| `pkg/http/inspector_control_test.go` | `KEEP_PACKAGE` | 是：owner-provided listener 上的 generation、timer、页面 allowlist、local-only/trusted-LAN policy 与 helper token seam | 当前 Runtime origin 的 launch/pair、默认 LAN 拒绝、显式启停/重启默认、私网允许、错误 Host/Origin/公网 remote/forwarded 拒绝、内部 endpoint loopback+token、重复启动、pair TTL 和撤销 | `httptest`、伪造 socket/Host/Origin、内存 fake runner、短时 timer、`t.TempDir()` | 防止 LAN 默认开放、DNS/Host/Origin 冒用、CORS/随机端口回归、任意静态文件暴露或 helper 外部控制 | 真实跨进程同源合同由 `tests/accessibility-workbench/control-launch.js` 验证；Browser Skill 单独负责页面视觉。 |
| `pkg/inspector/runtime_test.go` | `KEEP_PACKAGE` | 是：固定内置程序、private result transport、validation status 与 window policy input helper | source-controlled runner 的只读能力摘要、无源码拼接/perform 和错误状态映射 | 当前平台 capability 初始化，不扫描窗口或读取树 | 防止内部程序扩展成任意脚本/动作入口，或遗漏 owner-level read-only/value policy | 只验证内部 runner 边界；真实目标 snapshot/validate 仍须当前 OpenDesk build 与平台 fixture。 |
| `pkg/inspector/visual_test.go` | `KEEP_PACKAGE` | 是：视觉捕获前后窗口重解析、package-private window identity/bounds comparator 与 capture hook | 绑定 native handle/PID/title/application/bounds 的截图新鲜度，及捕获期间身份或几何变化时 fail closed | 纯内存窗口序列与合成 PNG；不读取真实屏幕 | 防止截图与 Accessibility observation 串窗、窗口移动后仍返回旧像素或错误降级为可信结果 | Inspector 私有安全 seam；HTTP 鉴权/载荷边界由 `pkg/http/inspector_test.go` 覆盖，真实窗口与 `<img>`/DOM overlay 由 Workbench live gate 和 in-app Browser 验收。 |
| `pkg/appshell/manifest_test.go` | `KEEP_PACKAGE` | 是：同包 `validManifestJSON` fixture 被 `shell_test.go` 直接复用 | strict manifest decode、defaults、safe/realpath resource、action namespace、menu 与 reopen policy | 纯内存 JSON、临时 package tree 和 package-local fixture | 防止 unknown fields、多 JSON、路径／symlink 逃逸、reserved action、无稳定 identity 或 hide 无 reopen path 被接受 | Parser 与 loader 虽 exported，但同一受审 fixture 服务 shell 白盒；保留同包避免复制产生两套 App Shell contract。 |
| `pkg/appshell/shell_test.go` | `KEEP_PACKAGE` | 是：`pendingEventCapacity`、Start/RunMain/Wait、terminal error、native host adapter 与 fake native | 并发 Start、Start/shutdown 对撞只 teardown 一次、quit/teardown、pre-bind queue、并发 dispatch、overflow、menu gate 与 activation | 纯内存 fake native、goroutine、mutex | 防止 native 初始化／销毁重叠、teardown 重复、overflow 静默、shutdown 后 callback 或 single-instance activation 脱离同一 execution | App Shell 状态机白盒，公开脚本不应暴露这些 native lifecycle 内部状态；系统 tray/窗口另做 live。 |
| `pkg/appshell/instance_darwin_test.go` | `KEEP_PACKAGE` | 是：Darwin flock lease、私有 authenticated Unix socket owner 与 QUITTING 门禁 | primary acquire、secondary activation ACK、QUITTING 拒绝及 shutdown 后 identity 释放 | 当前用户 cache 下 0600 lock/socket、loopback Unix domain socket、goroutine | 防止 secondary 在 primary ACK 前创建 Execution、退出中重新激活或 shutdown 后遗留 identity | macOS single-instance IPC 私有 seam；Windows 仅 cross-build，真机 IPC 证据单列。 |
| `pkg/entitlementservice/service_test.go` | `KEEP_PACKAGE` | 是：MemoryRegistry 的私有原子 device-slot/sequence state 与 Handler 状态映射 seam | TLS-only activate/refresh/deactivate、认证、设备上限、签名 cache sequence、revoke 与并发最后槽位原子性 | `httptest.NewTLSServer`、内存身份/registry、标准库密码学与 goroutine | 防止未授权签发、device limit 竞态、sequence replay 或明文 HTTP 降级 | service registry/issuer 组合白盒；只使用本地 TLS test server，不联系生产授权服务。 |
| `pkg/entitlement/client_test.go` | `KEEP_PACKAGE` | 是：HTTPClient 私有 request builder/transport guard、bounded response reader 与 status sanitizer seam | TLS 1.2 下限、系统/私有 CA、Bearer 请求、禁止 redirect/credential forwarding、响应上限/content type、状态映射与 activation id 安全 | 本地 `httptest` TLS/plain servers、内存请求 | 防止关闭证书校验、明文传输、token 转发、响应放大、服务端错误正文泄漏或路径注入 | authenticated transport 安全白盒；不依赖生产 endpoint。 |
| `pkg/licensing/online_entitlement_test.go` | `KEEP_PACKAGE` | 是：复用同包私有 device/license fixture、`memoryIssuerKeys` 与受控 secure replay store seam | signed online cache 严格解析/签名/nonce、offline grace、device binding、anti-replay watermark、revocation 与 authoritative cache 删除 | 标准库密码学、纯内存 secure store/repository | 防止 cache tamper、rollback/sequence reuse、revoked resurrection、错误 offline fallback 或 secure state 失败后放行 | Online License 内部密码学与 replay composition 白盒；HTTP transport 与 service lifecycle 由 entitlement/service 测试分层覆盖。 |
| `pkg/scriptpackage/scriptpackage_test.go` | `KEEP_PACKAGE` | 是：package-private `signatureDomain` 与原始 ZIP mutation fixture | `.odpkg` AES-GCM、Ed25519 domain、随机 key/nonce、raw manifest AAD、资源上限和篡改拒绝 | 标准库 crypto/rand、内存 ZIP；总大小 case 分配有界测试 buffer | 防止固定 nonce、错误签名消息、未知 entry、traversal、oversize 或 tamper 被接受 | 密码学与容器 parser 的同包安全白盒；不创建第二套 Runtime 或 production key。 |
| `pkg/scriptpackage/strict_json_test.go` | `KEEP_PACKAGE` | 是：package-private `rejectDuplicateObjectKeys` scanner 与共享 raw-package fixture | nested duplicate key、必填字段和严格 SemVer manifest 语法 | 内存 JSON/ZIP | 防止 duplicate shadowing、缺失 `license.required` 或模糊 runtime version 进入可信 manifest | strict decoder 私有门禁需同包验证，公开 package reader 结果同时覆盖。 |
| `pkg/scriptloader/scriptloader_test.go` | `KEEP_PACKAGE` | 是：同包 fake providers、delegate loader 与 caller-owned buffer 清零观测 | `.js` / `.odpkg` mode 绑定、验签授权解密顺序、UTF-8 payload、production fail-closed 和 key ownership | 临时 package 文件、标准库随机 key | 防止 mislabeled `.odpkg` 进入 plain snapshot、provider error key 残留或授权前解密 | loader composition/security seam 白盒；fake provider 只在测试内注入。 |
| `internal/protectedcli/protected_test.go` | `KEEP_PACKAGE` | 是：internal composition、package-private plaintext clearing 与 injected execute counter | protected Request 构造、package digest、snapshot 禁止、零执行门禁和 disclosure sentinel | 临时 artifacts、真实现有 Goja execution、测试 provider | 防止验签/License/key/decrypt 失败后启动 JS，或 sentinel/plaintext hash 落盘 | Host composition 安全白盒；成功链路仍调用唯一 `pkg/execution.Run()`。 |
| `internal/packagecli/packagecli_test.go` | `KEEP_PACKAGE` | 是：unexported `writeSecretFile`、publisher command parser 与 secret-file helper | protect/inspect/verify、0600 exclusive key output 和非敏感 JSON 输出 | 临时 Ed25519 文件与 `.odpkg` | 防止自动 DEK 无输出、secret file 覆盖或 inspect/verify 泄露 source/key | publisher-side CLI 私有装配测试，不把测试 key 注册为 Runtime default。 |
| `pkg/deviceidentity/identity_test.go` | `KEEP_PACKAGE` | 是：同包 secure-store fake、私有 device ID derivation 与持久化 item seam | 首次随机生成、重复读取稳定、损坏 secure-store fail closed、严格 public identity parsing | 纯内存 secure-store fake、标准库 P-256 与随机源 | 防止设备私钥被静默替换、损坏 key 被重生掩盖或伪造 DeviceID 被接受 | 设备身份安全白盒；public CLI 只导出公钥身份，不暴露私钥。 |
| `pkg/licensing/offline_license_test.go` | `KEEP_PACKAGE` | 是：license signature domain、strict nested JSON scanner、verified claims capability 与摘要化安装路径 seam | P-256/HKDF/AES-GCM envelope、Ed25519 License、时间/设备/包绑定、pin 冲突和 bounded file discovery | 标准库密码学、内存设备 store、`t.TempDir()` | 防止 wrong-device unwrap、metadata/tamper、duplicate JSON、伪造 Entitlement 或 key pin 替换绕过授权 | P1 license/crypto composition 白盒；不实现在线 entitlement 或 P3 key lifecycle。 |
| `internal/licensecli/licensecli_test.go` | `KEEP_PACKAGE` | 是：unexported command parser、bounded file reader、safe result projector 与 dependency injection seam | device/issue/inspect/verify/install 命令闭环及错误 JSON | 临时 package/key/license 文件、内存设备 identity | 防止 CLI 输出 DEK/private material、错误 key 发证、wrong-device 或篡改 License 被安装 | publisher/customer CLI 装配测试；production Keychain live 与 Runtime binary smoke 独立验收。 |
| `internal/protectedcli/device_license_test.go` | `KEEP_PACKAGE` | 是：同包 protected execution composition、已有 private test providers 与 injected execute counter | device-bound 授权进入唯一 Goja、no-license/wrong-device/expired/tamper 零执行和 disclosure sentinel | 临时 artifacts、真实现有 Goja、内存 secure-store/provider | 防止 P1 provider 绕过 P0 artifact policy、授权失败后启动 JavaScript 或 plaintext marker 落盘 | Host 安全集成白盒；普通 `.js` 与用户 CLI 另由既有 direct/AI regression 覆盖。 |
| `internal/licensecli/online_test.go` | `KEEP_PACKAGE` | 是：online command parser、可注入 client/replay guard、安装顺序与安全结果投影私有 seam | activate/status/refresh/deactivate 全链路、CA file 转交、nonce/sequence、cache 删除、commit 故障、wrong device/package/DEK 与秘密脱敏 | 临时 package/pin/cache/CA、内存 device/secure store、fake authenticated client | 防止未验证响应安装、部分提交后 fallback、旧 sequence 更新或 token/DEK/envelope 出现在 CLI JSON | 客户端在线授权装配白盒；真实 TLS transport 与服务 policy 分别由 `pkg/entitlement/client_test.go`、`pkg/entitlementservice/service_test.go` 覆盖。 |
| `internal/protectedcli/online_entitlement_test.go` | `KEEP_PACKAGE` | 是：同包 protected loader composition、P1 fixture 与 injected execution counter | active online entitlement 进入唯一 Goja；revoked、grace expiry、signature tamper、replay、wrong device 均在执行前失败 | 临时 `.odpkg`/artifact、内存 device/repository、真实现有 Goja | 防止 Online License 绕过 P0/P1 loader、失败后启动 JavaScript 或另建执行路径 | Host 安全集成白盒；复用 `DeviceBoundContentKeyProvider`，plain/disclosure 回归由既有 protected/plain gates 继续覆盖。 |
| `pkg/appshell/native_windows_test.go` | `KEEP_PACKAGE` | 是：Windows Notification Area backend 的 version-4 callback 解包、primary item 映射与私有 menu state | `LOWORD(lParam)` 通知解析、keyboard/primary activation 兼容、reusable action 到 native item id 映射 | Windows build tag；纯内存 manifest/host，不创建真实状态栏图标 | 防止 `NOTIFYICON_VERSION_4` 的高位 icon id 使 primary click 被静默丢弃，或业务 action 被误当 native item id | Windows 私有 backend contract；交叉测试编译不等于 Windows GUI 真机通过，真机入口由 App Shell API 文档单列。 |
| `pkg/appshell/instance_windows_test.go` | `KEEP_PACKAGE` | 是：Windows per-user named mutex、current-user ACL named pipe、active-pipe ownership 与 QUITTING 状态机 | primary acquire、secondary activation ACK、stale handle 不清除 replacement、single close ownership、退出中拒绝及 callback 不创建第二 Execution owner | Windows build tag；当前用户 Local namespace mutex/named pipe，无 GUI | 防止 secondary 在 ACK 前继续、activePipe stale/double-close、QUITTING 期间复活或 IPC owner 语义漂移 | Windows IPC owner 真机/CI 可执行测试；macOS 仅做 PE 测试编译并明确不宣称 Windows Runtime PASS。 |
| `cmd/opendesk/app_paths_test.go` | `KEEP_PACKAGE` | 是：`appModeDataRoot`、`appRecorderWorkDirForPackage` 与应用数据根目录解析 helper | App Mode 产品包的可写数据目录、显式覆盖和开发目录保留策略 | `t.TempDir()`、受控环境 map 和临时目录树 | 防止打包资源目录被写入、显式数据根被忽略或开发态路径被错误重定位 | CLI App Mode 路径装配依赖同包 helper；不触发真实 App 启动。 |
| `cmd/opendesk/app_recorder_test.go` | `KEEP_PACKAGE` | 是：`newAppRecorder`、Recorder session state 与 shell lifecycle seam | Recorder 菜单重复打开、退出重置、取消传播和与普通脚本冲突的启动门禁 | 内存 App Shell/Custom UI driver、goroutine、context 与 fake execution | 防止重复菜单动作创建多个窗口、退出后状态残留或录制与普通脚本并发运行 | 产品 CLI 的 Recorder 生命周期白盒；真实 Recorder UI 与桌面输入另由 Runtime/视觉验收覆盖。 |
| `cmd/opendesk/product_app_test.go` | `KEEP_PACKAGE` | 是：`package main` 的产品 App Mode manifest/action 组合与 canonical implementation probe | 产品包 runner action、框架 Recorder action 注入、App-owned 独立 Execution 约束及旧入口清理 | `t.TempDir()`、应用包文件树与静态源码读取 | 防止产品 manifest 越权声明保留 action、Recipe 回退到丢失 macOS TCC identity 的 CLI child 或旧实现重新回流 | 产品入口集成白盒，断言的是仓库内 canonical App Mode/Script Runner 资产，不是公共 Runtime API。 |
| `internal/recorderbundle/bundle_test.go` | `KEEP_PACKAGE` | 是：`assets` embed FS、`EntryScript` 与 bundle materialization seam | 发布包内 Recorder UI 资源自包含、输出权限和 child OpenDesk executable 路径 | `t.TempDir()`、内嵌 PNG/JavaScript 资源与文件系统 | 防止发布包回退到已迁出的 examples/workflows 源路径、漏打包资源或重放使用错误 executable | internal release bundling 的同包白盒；不把嵌入资产误列为 public Example。 |
| `cmd/opendesk/app_scheduler_test.go` | `KEEP_PACKAGE` | 是：`resolveAppSchedulerScriptRoot`、`startAppScheduler` 与私有 token/environment bridge | 产品 App Scheduler 的 recipe root、loopback bridge 鉴权、状态投影与主 execution 环境注入 | 本地 HTTP listener、临时 SQLite/recipe 目录与受控环境 map；不联系外部服务 | 防止 App Mode Scheduler 绕过 token、读取错误 recipe 根目录或主 execution 缺失 endpoint/token | 产品 CLI 的 Scheduler 组合白盒；脚本层调度 API 与 smoke 由 `tests/scheduler/` 分层覆盖。 |
| `internal/appcli/appcli_test.go` | `KEEP_PACKAGE` | 是：App CLI parser、human/JSON renderer 与 private envelope shape | `app validate` / `app doctor` dispatch、0/1/2 exit status、PackageError fields、Doctor stage state、schema-v1 parity 和零 entry execution | 临时 package tree、仓库正式 manifests；test-only Draft 2020-12 validator 与 ECMAScript regexp engine | 防止 CLI 重写 Runtime 语义、JSON 污染、失败后假 PASS、Schema/Runtime strictness 漂移或 protected-package namespace 混用 | CLI composition 复用 `pkg/appshell.ValidatePackage()`；测试期 schema dependency 不进入 Runtime binary，真实 binary smoke 由 `make test-app-package-contract` 和 CI 执行。 |
| `internal/appbuilder/appbuilder_test.go` | `KEEP_PACKAGE` | 是：App Builder 的 private template locator、Info.plist mutation、atomic staging、checksum/provenance 与 typed build error seam | 已安装 macOS bundle / Windows portable template 到用户 App Mode payload 的无执行组装 | `t.TempDir()`、受控 Runtime template、文件权限与移动后的 artifact | 防止 Builder 执行业务 entry、复用陈旧 AppMode、覆盖已有输出、泄漏失效签名或把未校验 payload 标为可发布 | Builder 内部发布装配必须同包验证；公开 CLI/Runtime validator 行为继续由 `internal/appcli`、`make test-app-package-contract` 与 installed-Runtime CI smoke 覆盖。 |
| `automation/command_windows_test.go` | `KEEP_PACKAGE` | 是：Windows `configureCommand` 与 `windowsCreateNoWindow` 私有进程创建 seam | 默认命令保留 Console 继承；产品显式隐藏时同时设置 `HideWindow` 与 `CREATE_NO_WINDOW` | Windows build tag、内存 `exec.Cmd`；不启动进程或桌面 | 防止所有 CLI child 被无条件隐藏，或产品 child 只传上层参数而未落实到 Win32 creation flags | Console 创建是 JS 无法直接观察的 Windows native seam；公开 options/输出/取消由 `tests/runtime-api/command.js` 覆盖，真机无 Console 仍需 Windows 桌面验收。 |
| `automation/system_product_test.go` | `KEEP_PACKAGE` | 是：System product metadata 与 Runtime 注入的私有组合 | 官网及正式产品 metadata 的稳定投影 | 纯内存 Runtime 初始化 | 防止官方入口读取的产品官网或名称漂移 | Host product metadata 白盒；外部 URL 打开由产品桌面验收单列。 |
| `internal/appmodepayload/stage_test.go` | `KEEP_PACKAGE` | 是：App Mode release payload allowlist、路径与 staging 私有实现 | 官方 package 精确闭包、旧文件清理、symlink/source 泄漏拒绝 | `t.TempDir()` 与仓库内 release manifest | 防止开发文件、符号链接或陈旧 payload 进入桌面发布包 | 发布 staging 白盒；实际 macOS/Windows bundle layout 由平台 builder gate 验证。 |
| `internal/configcli/configcli_test.go` | `KEEP_PACKAGE` | 是：Config CLI 私有参数装配、默认 output 推导和输出投影 | `compile` / `inspect` / `verify` 的 input/output 参数、缺参错误、相对/绝对路径和结构化结果 | 临时配置文件 | 防止配置命令重新引入产品默认路径、旧参数名或输出契约漂移 | CLI 组合白盒，不运行真实桌面。 |
| `pkg/officialconfig/config_test.go` | `KEEP_PACKAGE` | 是：官方配置 strict parser、保护格式、路径保护和原子发布 failure seam | 官方 URL/action 配置完整性、确定性输出、扩展名、同文件拒绝与失败保留已有 output | 内存/临时配置 payload | 防止篡改、无效配置、非原子半成品或 input 覆盖被当作可信产品入口 | 产品配置安全白盒；真实官网/帮助/定制打开由桌面验收负责。 |
| `cmd/opendesk/official_product_config_test.go` | `KEEP_PACKAGE` | 是：`package main` 仓库路径解析与官方产品编译组合 | Runtime 官网单一来源、运营 source/generated freshness、发行 allowlist 明文排除 | 只读仓库源码与生成资源，不启动桌面或外部网络 | 防止 Script Runner/Recorder 重复硬编码官网、修改 source 后漏编译 `.odcfg`，或明文配置进入发行 payload | 产品配置仓库级门禁；真实 Runtime 属性、点击行为和平台发行布局仍由 JavaScript Runtime/UI 与 builder 验收分层证明。 |
| `automation/permissions_test.go` | `KEEP_PACKAGE` | 是：`aggregatePermissionOverall`、`permissionRequirements`、`parsePermissionID` 与 provider probe 私有 seam | 平台权限状态聚合、feature requirement 映射、Automation target 解析和 provider 投影 | 纯内存 fake permission provider | 防止 required/optional/on-demand 权限被错误聚合、未知 target 绕过解析或 provider 状态丢失 | native permission domain 白盒；公开 CLI、产品权限中心与真实系统授权分别由命令测试和 macOS live 验收覆盖。 |
| `cmd/opendesk/permissions_command_test.go` | `KEEP_PACKAGE` | 是：`executePermissionsCLI`、可注入 report/settings opener 与文本 renderer 私有 seam | `permissions status/doctor/open` 的 human/JSON 输出、exit code、feature 和错误参数 | 纯内存权限 report 与 fake settings opener，不打开系统设置 | 防止 UNKNOWN required 状态被误报成功、无效 permission id 打开设置或 stdout/stderr/exit contract 漂移 | CLI 组合白盒；真实签名 identity 与系统设置交互仍需当前 macOS 构建和实窗证据。 |
| `automation/command_env_mode_test.go` | `SPLIT_JS_CONTRACT` | 是：`commandSpec`、`parseCommandOptions` 与环境条目归一化私有 seam | `envMode: replace` 丢弃 inherited environment、默认 inherit 保持覆盖语义及非法模式启动前拒绝 | 纯内存 Goja options 与受控环境条目，不启动子进程 | 防止 Agent 的 replace 模式泄漏 `BUSINESS_SECRET`，同时避免改变既有 Command 默认环境行为 | Go 只验证 native 参数归一化 seam；公开子进程实际环境与平台行为由 `tests/runtime-api/command.js` 验证。 |
| `pkg/scriptloader/module_test.go` | `KEEP_PACKAGE` | 是：`moduleEntryGlobal` 私有 bootstrap 标记与 production loader 组合 | `.mjs` 相对 import bundle、导出 `main()` bootstrap、build error、async generator 降级及 production file loader 接入 | `t.TempDir()` 模块图与 esbuild，不执行桌面或网络 | 防止静态 import 未链接、Goja 不支持语法残留、模块错误丢失上下文或 `.mjs` 绕过 production loader | ESM loader composition 使用包内私有 bootstrap invariant；公开直接命令另由 `tests/javascript-modules/` 与文档示例验证。 |
| `automation/internal/commandresolver/resolver_test.go` | `KEEP_PACKAGE` | 是：Execution-owned 环境查找、PATHEXT 规范化与 Unix resolver 私有 helper | 受控 PATH 优先级、忽略空/相对目录、普通文件和 Unix execute bit；并在当前主机运行 Windows 环境名/PATHEXT 纯语义 | `t.TempDir()`、受控环境与测试文件权限；不启动子进程 | 防止 Agent discovery 回退宿主 PATH、任务 cwd、目录或 Unix 不可执行文件，同时冻结 Windows 大小写/扩展名规则 | resolver 位于 Command native owner 的 internal package；公开启动、env replace 和取消仍由 `tests/runtime-api/*.js` 验证。 |
| `automation/internal/commandresolver/resolver_windows_test.go` | `KEEP_PACKAGE` | 是：Windows build-tagged PATH/PATHEXT resolver 与真实 `os.Stat` seam | 环境名大小写、PATH/PATHEXT 顺序、`.CMD`/`.EXE`、目录、缺失与相对 candidate | Windows 测试临时目录；不启动子进程、模型或 shell | 防止 Windows shim/扩展名选择漂移或目录/相对路径被误判为固定 backend executable | 当前 macOS 只交叉编译该测试二进制，不记作 Windows live；目标 Windows 必须另行运行。 |
| `cmd/opendesk/app_inspector_test.go` | `KEEP_PACKAGE` | 是：`startAppScheduler`、产品 Inspector 路由装配及私有环境 bridge | 官方产品复用 Scheduler loopback listener 挂载 Inspector，只向主 execution 注入同源 endpoint/token，第三方 App 不获得 Inspector | 本地 HTTP listener、临时 recipe/data 目录与受控环境；不连接外部网络或真实桌面 | 防止产品启动第二个 Inspector server、向任意 App 暴露控制 route，或回流通用 `/SCRIPT_RUN` 执行入口 | 产品 CLI 私有组合白盒；真实 Developer 点击、页面可见性和退出 endpoint 释放由 macOS live 验收证明。 |
| `cmd/opendesk/main_scheduler_test.go` | `KEEP_PACKAGE` | 是：`httpSchedulerExecutorOptions` 私有装配 helper | HTTP Scheduler 的 Custom UI capability、activation source、host/driver 转交与默认关闭策略 | `t.TempDir()` host path、内存 Custom UI driver 与受控 container config；不启动 listener 或桌面 | 防止 HTTP Scheduler 丢失服务器已授权的 Custom UI 配置，或默认配置意外开启桌面 UI | `package main` 的服务器装配白盒；Scheduler 公共协议与产品实窗行为继续由各自 JS/API 与 live gate 分层验证。 |
| `internal/inspectorwebpayload/stage_test.go` | `KEEP_PACKAGE` | 是：`RuntimeFiles` 与 `Stage` 的 Inspector 前端 release-closure 私有实现 | 精确复制四项运行资源，排除 README/旧入口，并对缺失文件和符号链接 fail closed | `t.TempDir()`、仓库 `apps/inspector_web` 只读资源与受控符号链接 | 防止开发文件、旧页面或链接逃逸进入 macOS/Windows 产品 payload，或两平台前端闭包漂移 | 内部 staging 白盒；最终 bundle/portable 布局及 Inspector 页面可见性仍由平台 distribution gate 与真实桌面验收证明。 |
| `pkg/customui/process_driver_lifecycle_test.go` | `KEEP_PACKAGE` | 是：ProcessDriver、私有 protocol frame、fatal driver state 与 resource counter | host 正常关闭幂等性、helper crash 后的 terminal failure 与禁止隐式重启 | 测试 subprocess、临时 session、受控 pipe protocol；不创建原生窗口 | 防止 host crash 遗留进程/stream、失败请求触发重生或重复 Close 泄漏资源 | Custom UI driver 的同包生命周期白盒；公开 UI handle 行为由 Runtime API 契约和目标系统桌面验收分层覆盖。 |
| `pkg/customui/host_process_windows_test.go` | `KEEP_PACKAGE` | 是：Windows Job-owned host process、私有 parent-death harness 与 PID lifecycle | Runtime 异常退出时 native UI helper 的 Job ownership、Kill/Wait 幂等清理 | Windows build tag、测试子进程和 Win32 process handle；不创建 GUI | 防止 Task Manager/父进程退出后 host 成为孤儿，或 forced termination 破坏后续 cleanup | Windows native ownership 白盒；macOS 仅能交叉编译，Windows live GUI 仍需在目标系统单独验收。 |
| `cmd/opendesk/app_measurement_test.go` | `KEEP_PACKAGE` | 是：产品 Measurement capture adapter 的私有 window/display 选择 helper | 活动目标优先、指定目标刷新、负坐标显示器与最大交叠显示器选择 | 纯内存窗口和显示器几何；不读取真实桌面 | 防止默认回退主屏、负坐标丢失或跨屏目标绑定到错误 capture | 产品 CLI 的平台 adapter 装配白盒；真实截图、窗口选择和像素映射由 macOS/Windows live 验收单列。 |
| `pkg/measurement/model_test.go` | `KEEP_PACKAGE` | 是：Measurement canonical geometry/result model 与 package-private validation helper | 负坐标、HiDPI 双向映射、原始像素 RGB/Hex、参照外边距、零维区域、相邻/重叠/反向间距和单一结果输出 | 合成图像与固定时间/几何；不读取真实桌面 | 防止隐式裁切、预览像素取色、比例/间距符号漂移或 Human/JSON 各自重算 | 平台无关 Measurement Contract 白盒；平台 capture/input 证据独立报告。 |
| `pkg/measurement/session_test.go` | `KEEP_PACKAGE` | 是：Measurement Service 唯一 session、内部事件队列、Custom UI memory driver 与 clipboard/capture seams | 重复入口合并、OpenAndWait、Esc 无副作用、刷新新快照、原始取色、复制/Enter 退出、listener 清理和小显示器窗口边界 | 内存 UI driver、合成 PNG、临时 snapshot/result 目录与 fake clipboard | 防止重复 overlay/listener、Recorder 等待后误恢复、取消污染剪贴板、跨帧结果混用或窗口溢出 | Session 生命周期和 canonical result 装配白盒；真实产品/Recorder 入口、快捷键和视觉布局由当前平台实窗验收。 |
| `automation/webhook_test.go` | `SPLIT_JS_CONTRACT` | 是：`webhookHostFor`、listener queue、RuntimeLifecycle、Goja EventLoop 与 HTTP worker owner | loopback protocol rejection、single-flight、dedupe、bounded queue/response、cancellation signal 和 teardown resource counts | 本机 `127.0.0.1` HTTP、Goja EventLoop、goroutine、context；不接触远程服务 | 防止 HTTP goroutine 直接调用 Goja、未授权入口、队列／去重超限静默丢失、关闭后泄漏或取消后迟到 callback | Go 文件验证 native owner、队列和 lifecycle seam；公开 API shape、handle close 由 `tests/runtime-api/unit/webhook.test.js` 覆盖。 |
| `pkg/execution/webhook_external_integration_test.go` | `SPLIT_JS_CONTRACT` | 是：execution `Run`、trusted host Request capability 和 artifact lifecycle | 内部 `tests/webhook/external-http-integration.js` 通过真实子 `go run` client、stdin connection config 与 HTTP 交付完成后 clean exit | 本机 Go client 子进程、loopback HTTP、Goja execution、临时 execution artifacts | 防止内部互操作证据被误改成同 EventLoop JS 自调用、凭据进入 argv、工作目录解析错误或 execution teardown 失败 | execution-to-external-process integration seam；Go client 归 `tests/webhook/tools/external-http-client/`，不是 public Example 或用户依赖；公开 API contract 由 `tests/runtime-api/unit/webhook.test.js` 覆盖。 |
| `pkg/execution/webhook_lifecycle_test.go` | `SPLIT_JS_CONTRACT` | 是：execution `Run`、InternalResultSink、execution-owned RuntimeLifecycle 和 cancellation/teardown owner | 顶层完成后的 listener keepalive、handler 内 close 自收口、独立 Execution credential/URL 隔离与旧入口撤销 | 本机 loopback HTTP、Goja execution、goroutine、context deadline、临时 workdir | 防止 listener 不保活、最后 close 后不退出、重启复用 token/route 或旧 URL 进入新 execution | execution lifecycle seam；脚本可见 `Webhook.listen`、request headers 与幂等 close 由 `tests/runtime-api/unit/webhook.test.js` 覆盖。 |
| `automation/mouse_permission_test.go` | `KEEP_PACKAGE` | 是：`Mouse.inputPermissionCheck` 的 platform preflight seam | 全局鼠标 mutation 在 OS 输入前 fail closed、参数校验优先及零滚动不误报权限 | 纯内存错误注入，不发送真实桌面输入 | 防止 macOS 拒绝 Accessibility 后 robotgo 静默 no-op 却向 JavaScript 返回成功 | Go 只验证无法从普通脚本注入的 permission/backend 边界；公开 mouse 参数与 live 输入分别由 `tests/runtime-api/unit/mouse.test.js`、`tests/runtime-api/live/mouse.test.js` 覆盖。 |
| `cmd/opendesk/app_recipe_runner_test.go` | `KEEP_PACKAGE` | 是：`appRecipeRunner` 请求装配、运行状态、取消与 Recorder conflict seam | App-owned Recipe 创建独立 Execution/artifacts、取消传播和互斥 | 临时 JavaScript/workdir/artifacts、真实 Goja execution；不操作桌面 | 防止产品修复 TCC identity 时丢失 Execution 隔离、日志、Stop 或 Recorder 冲突门禁 | 产品 CLI 组合白盒；产品 adapter 通知由 `tests/custom-ui/product-script-runner.test.js` 覆盖，真实权限 identity/桌面结果由 macOS live 验收。 |
| `pkg/execution/app_owned_recipe_bridge_test.go` | `KEEP_PACKAGE` | 是：private `__opendeskRecipeExecution` 注册、AppShell pending worker、AbortSignal 与 structured error projection | source-controlled App entry 到 host callback 的 plain input/result、取消和普通 execution 不泄漏 | Goja/EventLoop、内存 App Shell、JavaScript seam `tests/runtime-api/seams/app-owned-recipe-execution.js` | 防止私有 bridge 泄漏到普通脚本、跨 goroutine传递 Goja 值或 Stop 丢失 `CANCELED` 结果 | 这是产品内部 host transport，不是公共 Runtime API；JavaScript seam 只作为真实 Goja 调用方，公开 `automation.app` contract 未扩展。 |
| `automation/global_shortcut_product_test.go` | `KEEP_PACKAGE` | 是：`newMemoryGlobalShortcutBackend`、`registerGlobalShortcutWithBackend` 与 lease 私有生命周期 | 两个独立 shortcut registration 的 close 范围与重复 Close 幂等性 | 纯内存 shortcut backend；不注册系统级快捷键 | 防止关闭一个 lease 时误释放另一个注册，或重复释放后遗留 native registration | 进程级 native registration ownership 只能通过同包 backend seam 验证；公开 `globalShortcut` 调用由 `tests/runtime-api/unit/global-shortcut.test.js` 覆盖。 |
| `cmd/opendesk/app_measurement_shortcut_test.go` | `KEEP_PACKAGE` | 是：`registerMeasurementGlobalShortcut`、可替换的注册/open callback 与 `package main` composition | 产品 Measurement 快捷键把共享 Service/context 交给异步 open callback，且保持注册错误 | 内存 lease、受控 callback、mutex 与短时等待；不注册真实全局快捷键或打开窗口 | 防止快捷键创建脱离共享服务的新 Measurement session，或吞没 Input Monitoring 注册错误 | CLI 产品装配白盒依赖未导出 callback seam；真实 macOS shortcut/Measurement 窗口属于独立 live 验收。 |
| `pkg/measurement/model_additional_test.go` | `KEEP_PACKAGE` | 是：同包 `testContext` fixture、canonical result model 与 format helper | two-point 相对逻辑坐标/距离，以及 concise、human、JSON 三种输出均引用同一参照与空间合同 | 固定负坐标 mapping、合成几何；不读取真实截图或窗口 | 防止不同输出层各自重算导致距离、space 标签或参照描述漂移 | Measurement model 的 package fixture/format 白盒；真实 capture 与 UI 读回继续由平台 live gate 负责。 |
| `pkg/measurement/session_layout_test.go` | `KEEP_PACKAGE` | 是：`measurementWindowSpec`、`hudPlacement`、`overlayRectStyle` 私有布局 helper | display-sized compact surface、HUD 对侧放置/大目标约束以及跨 display overlay 裁剪 | 固定 capture mapping 和内存 HTML/style string；不创建原生窗口 | 防止 Measurement 覆盖层超出可见区域、详细信息默认展开或 HUD 与目标重叠 | Session layout 为 package-private geometry/HTML composition；实际窗口视觉由 Measurement 实窗验收另行证明。 |
| `pkg/localization/localization_test.go` | `KEEP_PACKAGE` | 是：`preferenceDocument`、catalog cache、diagnostic fingerprint 与 `Manager` 内存状态 | L0 locale resolver、持久化恢复、catalog fail-soft、fallback、interpolation、OS-locale failure 与重复诊断收敛 | `t.TempDir()` preference/catalog fixtures、目录型 catalog read error 和 injected system locale | 防止 `zh-TW`/`zh-HK` 被误映射为 `zh-CN`、无效偏好阻断启动、catalog 异常返回空文本或相同诊断无界重复 | Locale Core 的缓存、持久化文件格式和 diagnostic dedupe 是 package-private seam；App Shell presentation 与 Runtime package contract 另由 `pkg/appshell/localization_test.go` 和 `make test-app-package-contract` 覆盖。 |
| `pkg/appshell/localization_test.go` | `KEEP_PACKAGE` | 是：`MenuItem` validation、`nativeMenuItem` composition 与 official manifest package loader seam | `labelKey` additive schema-v1 behavior、current/fallback/legacy labels、safe key、official catalog key parity 和 machine action preservation | 临时 catalog fixtures、仓库官方 Manifest/catalog 只读资源；不创建原生 tray/menu | 防止 labelKey 放宽 legacy Manifest/strict validation、catalog key set 漂移或翻译改变稳定 `id`/`action` | App Shell 的 native menu composition与官方 package asset contract需要同包私有结构；目标平台 native rendering 与 language live refresh 仍属独立桌面验收。 |
| `automation/desktop_vision_observe_test.go` | `KEEP_PACKAGE` | 是：`DesktopVision` 的私有 parser 注入、临时 capture 路径与上传 policy/configuration seam | P0 自动视觉观察的默认拒绝、既有 provider 装配及临时截图清理 | 合成 1×1 PNG、fake parser、临时目录；不上传图像或操作真实桌面 | 防止缺少 shared multimodal transport 时默认上传、未配置 provider 误启用，或自动 capture 残留在磁盘 | native credential/policy owner 的同包白盒；公开 Resolver 行为由 `tests/runtime-api/ui-perception-resolver.js`，实际 Calculator 输入由 `tests/runtime-api/ui-perception-resolver-calculator-macos.js` 分层验证。 |
| `automation/accessibility_point_observe_test.go` | `KEEP_PACKAGE` | 是：Accessibility observation 的可选语义字段投影 helper | nil 和实际 AX/UIA 字符串属性在点位观察 evidence 中的保真映射 | 纯内存指针值；不初始化 native Accessibility backend 或读取桌面 | 防止可选名称、标识符或 subrole 被 nil 解引用，或被错误替换成伪造文本 | native observation projection 白盒；真实 AX/UIA tree、窗口 scope 与坐标映射仍由平台验收单列。 |
| `pkg/customui/memory_driver_source_test.go` | `KEEP_PACKAGE` | 是：MemoryDriver 的 package-local control-source parser、memoryWindow state 与 diagnostics seam | 图片 control 的初始 source、更新 source 和 MemoryDriver readback 一致性 | 临时 fixture 文件与内存 driver；不创建 native UI host | 防止测试/产品 surface 在 source patch 后仍读到旧资源，掩盖 overlay 或 preview 更新回归 | CustomUI deterministic driver 白盒；真实 WebView/host 图像重绘由目标平台 UI 验收负责。 |
| `automation/pointer_selection_test.go` | `KEEP_PACKAGE` | 是：Recorder pointer-selection backend、事件投影与未导出的 physical-window helper | 指针 move/press/release 投影、Escape 取消和物理像素窗口定位 | 内存 Recorder backend 与固定窗口坐标；不读取或输入真实桌面 | 防止录制选择把键盘内容混入、丢失 release 或在逻辑/物理坐标间错选窗口 | Recorder native 输入/坐标适配白盒；真实 macOS pointer capture 需独立 live evidence。 |
| `automation/pointer_selection_window_list_darwin_test.go` | `KEEP_PACKAGE` | 是：Darwin pointer selection 的 direct native snapshot hook | window-list snapshot 必须走 native owner 而非旧的间接枚举路径 | Darwin build-tag 下的 package-private test seam；不触发桌面输入 | 防止选择器回退到过时/失真的窗口列表而误投影候选 | 平台 native owner wiring 白盒；非 Darwin 平台不据此推断 live 行为。 |
| `cmd/opendesk/app_measurement_selection_test.go` | `KEEP_PACKAGE` | 是：main package 的 Measurement window/reference selection helpers | z-order、OpenDesk 排除、同窗口/移动阈值和取消语义 | 内存窗口快照与固定 point vectors；不创建原生 measurement surface | 防止产品入口选中自身、跨窗口参考或在窗口 bounds 变化后继续采样 | CLI product composition 依赖未导出 selector；实窗 Measurement 另行 qualification。 |
| `pkg/appdata/root_test.go` | `KEEP_PACKAGE` | 是：appdata root resolver 的 package-private environment/namespace policy | 显式 root override 与 OpenDesk package namespace resolution | 临时环境和路径；不写真实用户数据根 | 防止测试/产品在不同启动入口使用错误 app-data namespace 或忽略显式 override | Persistence root policy 白盒；Flow Catalog restart coverage 由 Flow install Runtime gate 单列。 |
| `pkg/appshell/flow_trust_prompt_contract_test.go` | `KEEP_PACKAGE` | 是：Darwin Flow trust prompt 的 native source contract 与 private AppShell composition | 未知 Publisher prompt 的文本、action identity 与 fail-closed binding | 读取 package-local Darwin source；不显示原生 prompt | 防止 UI 文案/动作漂移导致 trust 被默认接受或绑定错误 publisher | Native prompt composition seam；真实用户确认仍只在完成交互后记录 live PASS。 |
| `pkg/appshell/product_about_localization_test.go` | `KEEP_PACKAGE` | 是：official product About menu 的 private localization/composition helpers | About action 使用官方 locale keys 与当前产品 metadata | 受控 catalog/source read；不创建 AppKit menu | 防止官方 About 回退成裸字符串、错语言或与产品清单脱节 | AppShell menu assembly 白盒；原生菜单渲染须由平台视觉验收补证。 |
| `pkg/customui/about_markup_contract_test.go` | `KEEP_PACKAGE` | 是：Custom UI v1 markup validator 与 package-private About renderer | About markup 必须落在支持词表，且拒绝已知不合法 heading | 内存 markup 与 validator；不启动 UI host | 防止 About 页面在 native host 静默降级或失去语义结构 | Custom UI validation seam；实际窗口布局由 native UI qualification 覆盖。 |
| `pkg/flowmarketplace/marketplace_test.go` | `KEEP_PACKAGE` | 是：Marketplace service、release verification、local trust 和 installer composition | verified Publisher 不绕过本地 trust、paid entitlement 先于下载、digest mismatch 零安装及 vertical slice uninstall | 临时 Flow package/HTTP fixture/isolated app data；不调用外部 marketplace | 防止商业目录把候选签名或 marketplace metadata误当作客户 trust/授权，或遗留 sealed Content | Marketplace-to-FlowInstall 私有组合白盒；B0/B1 Runtime gate 覆盖用户可见 install/run 边界。 |
| `pkg/measurement/candidate_suppression_test.go` | `KEEP_PACKAGE` | 是：Measurement candidate provider cancellation、suppression state 和 private work scheduler | suppression 时取消 in-flight provider 并拒绝后续 provider work | 内存 provider、context 和 deterministic synchronization；不读取屏幕 | 防止候选被禁止后迟到结果复活、后台任务继续占用或误写新 snapshot | Measurement lifecycle white-box；真实 desktop candidate selection 单列 platform evidence。 |
| `pkg/measurement/session_records_test.go` | `KEEP_PACKAGE` | 是：Measurement session journal、snapshot generation 与 authoring input builders | 同 snapshot 多记录、跨 generation 历史保留、drift 拒绝与 acknowledgement atomicity | 临时 journal/evidence fixture；不创建原生窗口或写用户数据 | 防止 session evidence 串线、snapshot 漂移被接受或保存半提交 | Measurement persistence protocol depends on package-private record constructors and journal state. |
| `pkg/runtimeversion/version_test.go` | `KEEP_PACKAGE` | 是：runtime version source list 与 package-private alignment checker | VERSION、product manifests 和 build-facing version sources 保持一致 | 只读仓库 version/manifest files | 防止 release binary、App bundle 与 product metadata 宣称不同兼容版本 | Release provenance invariant；目标平台 launch evidence 仍由 bundle qualification 单列。 |
| `internal/flowcli/flowcli_test.go` | `KEEP_PACKAGE` | 是：Flow CLI command parser、JSON envelope 与 product service seam | pack/inspect/verify/install/list/run/uninstall 参数和错误投影 | 临时 `.odflow`、隔离 App data、测试签名材料 | 防止 CLI 恢复旧 owner、泄露秘密或绕过显式 trust/run | Flow CLI 装配白盒；正式公共 Runtime 行为由 `tests/runtime-api/flow-package.js` 与 `flow-distribution.js` 覆盖。 |
| `pkg/execution/flow_context_test.go` | `SPLIT_JS_CONTRACT` | 是：installed Flow execution context 与 private resource-root registration | `Flow.root`、`Flow.resolve`、`Flow.dataDir` 和 cwd 隔离 | 临时 installed Flow tree、Goja execution | 防止资源根伪造、越界 resolve 或不同 cwd 读取错误 Flow | execution owner seam；公开对象行为由 `tests/runtime-api/flow-distribution.js` 覆盖。 |
| `pkg/flowinstall/installer_test.go` | `KEEP_PACKAGE` | 是：事务 journal、staging、Catalog 和 trust callback 私有实现 | 签名 Flow 安装、更新、恢复、幂等和未知 publisher 决策 | 临时文件树、测试签名 key、内存/隔离 app data | 防止半安装 ready、越界包、错误 trust scope 或 rollback 丢失旧版本 | 唯一 FlowInstallService 白盒；公共安装闭环由 `tests/runtime-api/flow-distribution.js` 覆盖。 |
| `pkg/flowinstall/local_test.go` | `KEEP_PACKAGE` | 是：local Flow journal、digest 和 data cleanup 私有实现 | 普通 `.js/.mjs` 导入、幂等、运行绑定和卸载 | 临时 source/data roots | 防止裸脚本被伪装成 publisher-signed Flow 或卸载影响其他 owner | 安装 owner 白盒；CLI/Runtime 结果由 Flow distribution gate 覆盖。 |
| `pkg/flowinstall/protected_test.go` | `SPLIT_JS_CONTRACT` | 是：protected preflight/authorization seam 与 execution gate | protected Flow 的授权状态、零执行安装门禁和失败清理 | 隔离 `.odpkg` fixtures、test-only providers、临时 roots | 防止授权失败启动业务 JavaScript或留下明文快照 | P1/P2 无真实授权仍不得写 live PASS；公共状态由 `tests/runtime-api/flow-package.js` 覆盖。 |
| `pkg/flowpackage/flowpackage_test.go` | `KEEP_PACKAGE` | 是：canonical ZIP reader/writer、strict manifest 与 path security helpers | `.odflow` explicit file list、bounds、symlink/reserved path、digest 和 archive integrity | 临时 source tree、合成 ZIP、测试 key | 防止 writer 扫描 source、容器炸弹、路径逃逸或声明/实际内容不一致 | canonical package owner 白盒；CLI and Runtime public contract separately gated. |
| `pkg/flowpackage/signature_test.go` | `KEEP_PACKAGE` | 是：Flow signature domain 与 fixed Ed25519 vector | raw `flow.json` bytes、domain separation、candidate key/fingerprint verification | 固定向量与标准库密码学 | 防止复用 `.odpkg`/License domain、重序列化改变签名或错误 key 被接受 | canonical cryptographic owner white-box; public verify behavior is covered by Flow CLI/B gate. |
| `cmd/opendesk/scheduler_test_batch_test.go` | `KEEP_PACKAGE` | 是：`package main` 的 scheduler batch lifecycle、current-App bridge discovery 和私有 JSON batch store | current-App Scheduler 上的幂等重试、创建响应落盘前的部分恢复，以及仅按保存 job ID 清理 | `httptest` loopback bridge、临时产品数据目录/脚本根；不启动真实 Scheduler 或操作桌面 | 防止重试重复创建任务、部分创建遗留重复 job，或清理按名称误删用户任务 | CLI Scheduler 测试编排依赖私有 bridge/batch helper；真实到期自动执行和 Native toast 仍必须连接当前 Desktop App 做独立闭环验收。 |
| `pkg/productanalytics/analytics_test.go` | `KEEP_PACKAGE` | 是：`fakeProvider`、`testService`、Debug Ring 和 consent persistence 等同包测试 seam | install_id 稳定性、schema 拒绝、session timeout、withdraw 与 bounded debug 行为 | `t.TempDir()`、可控时钟、纯内存 Provider；不访问真实 PostHog | 防止同意前采集、后台 run 延长前台 session、撤回后继续 capture 或 debug 无界增长 | Product Analytics Core 的 package-private 状态机白盒；真实 PostHog wire 与第三方 Runtime 隔离由同域独立测试分层覆盖。 |
| `pkg/productanalytics/bridge_test.go` | `KEEP_PACKAGE` | 是：`validLocalEndpoint`、`validBridgeToken`、私有 bridge queue 与环境清理 helper | loopback endpoint/token validation、bounded enqueue 和 private environment stripping | 本机 `httptest` / 固定环境 map；不联系 PostHog Cloud | 防止非 loopback bridge、弱 token、队列阻塞业务或 Analytics 私有变量进入第三方 Runtime | first-party process bridge 安全白盒；公共脚本不可直接获得此内部 bridge。 |
| `pkg/productanalytics/execution_test.go` | `KEEP_PACKAGE` | 是：同包 `RunObserved` observer 与 panic-safe lifecycle callback seam 需要精确绑定 Emitter 事件 | true-start、startup reject、failure、real cancel 以及 Analytics callback fail-open | 真实现有 Goja execution、临时 artifacts、context cancellation | 防止 Run request 被误记为 started、未知终态伪造 finished 或统计 callback 破坏业务执行 | Execution lifecycle owner 白盒；脚本可观察的第三方隔离由 `tests/runtime-api/product-analytics-isolation.js` 验证。 |
| `pkg/productanalytics/posthog_wire_test.go` | `KEEP_PACKAGE` | 是：`writeConsent`、`persistedConsent`、`randomID` 与 SDK test transport 组合 seam | Core 到 PostHog Go SDK 再到真实 wire batch 的六事件字段和禁传内容 | 受控 `http.RoundTripper`、内存 JSON batch、无真实云端请求 | 防止只测 SDK 前 map 而遗漏实际 wire 追加字段、身份漂移或隐私字段泄漏 | PostHog Provider wire 白盒读取真实 SDK 请求；Cloud ingestion 仍需真实 capture token 与查询权限单独验收。 |
| `pkg/productanalytics/provider_bounds_test.go` | `KEEP_PACKAGE` | 是：`newPostHogProvider`、`gateTransport` 与 provider factory 的私有资源控制 seam | blocked network、queue bound、bounded shutdown 和 provider failure fail-open | 受控 blocking/failing RoundTripper、context deadline | 防止网络阻塞导致无界队列、退出长阻塞或 Provider 错误传播到 OpenDesk 主业务 | Provider 资源与故障隔离白盒，不把 synthetic transport 当真实 PostHog Cloud PASS。 |
| `cmd/opendesk/app_product_analytics_test.go` | `KEEP_PACKAGE` | 是：`runAppRecipeWithProductAnalytics`、`newAppRecipeRunner` 与 private environment owner seam | App-owned Recipe success/failure/startup reject/cancel 的真实 lifecycle 与 token 清理 | 临时 JavaScript/artifacts、真实 Goja execution、Debug Provider | 防止 Recipe 在 preflight 失败时产生 started、Stop 点击直接变 cancelled 或私有 token 进入 Recipe | 产品 App Native Recipe 组合白盒；真实菜单/窗口和 Cloud 接收另行验收。 |
| `cmd/opendesk/app_product_analytics_http_test.go` | `KEEP_PACKAGE` | 是：`appProductAnalyticsRuntime.authorize` 与独立 Analytics token route seam | shared local-services listener 上的 loopback 限制、缺失 token 和正确 token | `httptest` request/recorder、Debug Analytics Core | 防止复用 Scheduler token、非 loopback 请求或无凭据请求调用 Analytics 内部 API | App local-services 鉴权白盒；不创建第二 listener，也不向第三方 Runtime公开 route authority。 |
| `internal/flowcli/product_analytics_test.go` | `KEEP_PACKAGE` | 是：`runInstalledFlowExecution`、LocalBridge 和 Flow CLI 私有执行装配 seam | installed Flow success/failure/startup reject/cancel、真实 Runtime 环境隔离与 start/finish 顺序 | 本机 `httptest` bridge、真实 Goja execution、临时 artifacts | 防止 `.odflow` 在 lease/preflight 失败时上报 started、真实 cancel 丢失或 Analytics token 泄露给 Flow JavaScript | Flow CLI lifecycle 白盒；`.odflow` 公共运行与第三方隔离继续由正式 Runtime JS gate 证明。 |
| `pkg/mcpserver/browser_test.go` | `KEEP_PACKAGE` | 是：existing MCP tool schema/structured-result adapter 的 package-private seam | 六类 Core structured error 原样保留、isError marker 和 host-owned/arbitrary 参数在调用前拒绝 | 内存 MCP Runtime adapter；不控制浏览器、不作 Live 结论 | 防止 Core 错误压成普通 JSON-RPC error 或未声明输入穿透 MCP schema | 仅 MCP protocol/adapter 白盒；公共 BrowserDOM contract 使用 `tests/runtime-api/browser_dom.js` 与 `browser_dom_live.js`，真实 Agent/Fresh Run 由独立 Browser Integration Evidence 证明。 |
| `internal/browserai/manager_test.go` | `KEEP_PACKAGE` | 是：owner/session ledger、事件游标、turn 与审批私有状态 | 持续规划、scope/replay、预算、撤销、受限恢复、只读回执及取消终态 | 内存 App Server fake、可控 context、临时工作区；不执行网页 | 防止跨 owner、迟到 open、重复工具授权、未批准观察和未知副作用重放 | Native Agent 管理白盒；真实 Codex 和 Browser RunHost 各自单列证据。 |
| `internal/browserai/process_test.go` | `KEEP_PACKAGE` | 是：App Server stdio framing、受控进程、版本/配置与环境 helper | 真实管道关联、凭据/注入清理、启动前门禁及 opt-in 官方 CLI | 合成 child/临时配置；实际 CLI 只读 probe 与明确 opt-in 合成推理，输出在 `.runtime/tests/browserai/` | 防止未来未审版本、环境注册启动、任意 RPC、账号泄漏或 ACK 假成功 | 私有 adapter 白盒；actual CLI subtests 不冒充 macOS/Chrome；安全冷恢复不支持明确 SKIP。 |
| `internal/browserbridge/host_ai_unix_test.go` | `KEEP_PACKAGE` | 是：既有 authenticated Host 的 AI dispatch、welcome 和预算字段 | 原 Native 通道增加版本化 AI 子协议且保留十个 RPC及独立控制槽 | 内存 frame writer 与 Manager seam；不启动 Chrome/Unix Socket | 防止未认证 caller、local RPC 冒充 AI owner 或清理被普通请求饥饿 | Native transport seam；真实 Go/Node/Chrome 互通仍由现有端到端回归验收。 |
| `internal/browserbridge/files_unix_test.go` | `KEEP_PACKAGE` | 是：Native 文件子协议、目录授权、os.Root、回执和跨连接锁私有 seam | 真实临时文件读写/独占创建、hash 冲突、目录逃逸拒绝、撤销、会话与帧预算 | 真实临时文件与内存 Native frame，不启动 Chrome 或修改用户项目 | 防止未授权目录、未知写入重放、错误保存回执或与原十个 RPC 混用 | Go Native 文件服务白盒；实际安装包和 Chrome/ChatGPT UI 单独验收。 |
| `internal/browsercli/workspace_test.go` | `KEEP_PACKAGE` | 是：可信 workspace CLI 参数和本机授权存储装配 | 显式 read-write、列表、撤销及不泄漏绝对路径 | 隔离 HOME/临时目录，实际 CLI dispatcher | 防止省略 access 暗中授予写权限或撤销只改变显示 | 本机授权 CLI seam；不替代原生目录选择 UI。 |

| `internal/browserbridge/dev_workspace_unix_test.go` | `KEEP_PACKAGE` | 是：`nativeFiles.temporary`、read-only grant、OS workspace root 与 session 生命周期 | 同名不同目录的真实文件快照、只读写入拒绝、重复来源复用、A 退出不影响 B、长期 read-write 授权保留 | 私有临时目录、真实 `os.Root` 和已认证安装 fixture；不启动实际 Chrome | 防止 CLI 临时授权越权写盘、按 basename 混目录或关闭其他会话 | R17 私有 Native 文件服务测试；macOS/Ubuntu CI 为原生模拟/真实文件证据，不是用户 Chrome UI。 |
| `internal/browserbridge/host_dev_multi_unix_test.go` | `KEEP_PACKAGE` | 是：`Host.devPending`、`modern` 来源表、epoch 和用户私有 Socket 生命周期 | 真实 Unix Socket 认证、双 Node-like Provider 的反向项目解析、同目录重复租约拒绝、跨来源伪造 ACK 拒绝、A 退出 B 保持连接 | 实际临时文件、真实 Unix Socket 和模拟 Chrome Native 帧；不涉及真实网页登录 | 防止源码路由错误、重复 Provider 抢占、旧身份与迟到响应混淆 | R17 Go Host 协议/进程 seam；实际 Chrome 加载、Page/Controller 运行须独立验收。 |
| `internal/browserbridge/source_transport_unix_test.go` | `KEEP_PACKAGE` | 是：冻结源码字段、Provider/lease/epoch、私有 Unix Socket 路由 | 482238 字节分块重建与最终复验、modern/legacy/混合来源、旧 peer、严格字段/边界、撤权/断线/迟到回包、inline 兼容 | `go test ./internal/browserbridge`；真实临时 Socket 与模拟 Chrome 帧 | 防止虚报分块能力、跨来源读取、超帧及撤权后返回源码 | 本机协议组件证据；不替代真实 Chrome 的运行/Stop 与安装验收。 |
| `internal/browsercli/dev_unix_test.go` | `KEEP_PACKAGE` | 是：Go Browser CLI 的私有命令分派、可信 Node 入口查找 | 裸 browser/dev 等价、help/version 不接入目录、未知子命令报错和缺组件安全诊断 | 临时 HOME 和 in-memory 输出；不启动 Node/Chrome | 防止未知参数成为授权、help 产生安装副作用或裸入口错误路由 | R17 命令合同定向测试；真实打包二进制及 Mac 安装路径另行验收。 |


### Desktop Reset Clock R1（独立 Go module 增量登记）

| 路径 | 处置 | 是否需要私有 seam | 主要测试职责 | 验收命令 | 回归保护点 | 证据边界 |
| --- | --- | --- | --- | --- | --- | --- |
| `examples/desktop-reset-clock/internal/app/app_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 app 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/clock/clock_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 clock 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/events/events_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 events 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/feed/client_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 feed 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/health/health_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 health 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/reminder/reminder_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 reminder 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |
| `examples/desktop-reset-clock/internal/settings/settings_test.go` | `KEEP_PACKAGE`（独立模块） | 是：HTTP/时间/协议/提醒或持久化领域实现的确定性 seam | 覆盖 settings 层的正向与错误恢复场景 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止历史公告误报、版本倒退、过期提醒、缓存损坏及 HTTP 语义混淆 | 不替代 macOS/Windows 真实窗口、系统通知、休眠或发行资格测试。 |

| `examples/desktop-reset-clock/internal/app/display_test.go` | `KEEP_PACKAGE`（独立 Go module） | 是：Go 展示数据与事件状态的私有 seam | V1→V2→V3 / 来源过期/无公告/模拟标记/安全摘要/原始链接语义 | `(cd examples/desktop-reset-clock && go test ./... -count=1)` | 防止 V3 旧倒计时、来源过期误报和 UI 平台各自判断业务真相 | 仅逻辑白盒；无法代替 Mac/Windows 实窗、辅助功能、通知与 DPI 验收。 |


### Desktop Reset Clock R2（独立 Go module；2026-10-12）

| 路径 | 主处置 | 需要内部 seam | 覆盖目标 | 边界 |
| --- | --- | --- | --- | --- |
| `examples/desktop-reset-clock/internal/history/history_test.go` | `KEEP_PACKAGE` | 是（内部归档/窗口模型） | 65 天覆盖、修订撤回、30 天与自然月、夏令时、不完整源拒绝 | 不证明官方来源真实 |
| `examples/desktop-reset-clock/internal/news/news_test.go` | `KEEP_PACKAGE` | 是（内部新闻修订） | HTTPS 证据、三条排序、更正和撤回 | 不进行外网爬取 |
| `examples/desktop-reset-clock/internal/feed/archive_test.go` | `KEEP_PACKAGE` | 是（HTTP 客户端 seam） | 同源分页、版本匹配、禁止跨源读取 | 仅 `httptest` |
| `examples/desktop-reset-clock/internal/membership/membership_test.go` | `KEEP_PACKAGE` | 是（Mock 生命周期） | 两次试用、时钟回拨、跨重启持久化、取消/退款/重放/恢复 | 不能伪造真实 Pro |
| `examples/desktop-reset-clock/internal/app/membership_test.go` | `KEEP_PACKAGE` | 是（私有 app/reminder seam） | 高级到期消费、基本提醒不禁用、受众隔离 | 不代替 OS 通知 |
| `examples/desktop-reset-clock/internal/app/r2_demo_test.go` | `KEEP_PACKAGE` | 是（本地 HTTP Mock） | R2 历史+三新闻+V2/V3+Mock 付费撤回在统一应用视图闭环 | 不代替原生窗口 |
| `examples/desktop-reset-clock/internal/catalog/catalog_test.go` | `KEEP_PACKAGE` | 是（安全目录模型） | HTTPS 拒绝危险 URL、推广声明必填 | 不审核真实商家授权 |

统一模块命令为 `(cd examples/desktop-reset-clock && go test ./... -count=1)`；跨平台 CI 文件 `.github/workflows/reset-clock-ci.yml`。这是**独立 Go module 内部白盒测试**，不为 Runtime JS API 建立第二套接口测试体系。


### Desktop Reset Clock R2.4-B（Go 原生采集与 Bridge）

| 路径 | 处置 | 是否需要私有 seam | 主要测试职责 | 证据边界 |
| --- | --- | --- | --- | --- |
| `examples/desktop-reset-clock/internal/provider/codexreset/provider_test.go` | `KEEP_PACKAGE`（独立模块） | 是：私有 GET 限流与缓存时钟 | httptest 四端点、429/503/304、全域 60 秒限流、分资源 Cache-Control、来源失效与 SSRF 拒绝 | Mock，不证明公网四接口可访问 |
| `examples/desktop-reset-clock/internal/bridge/bridge_test.go` | `KEEP_PACKAGE`（独立模块） | 是：归档持久化与 Go Feed 协议闭环 | Collector→Bridge→现有 Feed Client、修订/撤回、重启、分页 200+、矛盾证据拒绝 | 不证明上游原文确为 OpenAI 官方 |
| `examples/desktop-reset-clock/internal/bridge/freshness_enrichment_test.go` | `KEEP_PACKAGE`（独立模块） | 是：Bridge 发布健康计算、证据增补 seam | 来源 30 分钟过期立即改为 stale、Feed ETag 失效、健康 503、首次缺失的帖子时间有证据补录一次 | fake clock + loopback HTTP；不证明外网来源真实性 |
| `examples/desktop-reset-clock/internal/history/third_party_enrichment_test.go` | `KEEP_PACKAGE`（独立模块） | 是：History 累积修订一致性 | 未知原帖时间后续补充、禁止已确认源时间改写或再次删除 | 内存数据，绝非官方时钟认证 |
| `examples/desktop-reset-clock/cmd/reset-clock-bridge/main_test.go` | `KEEP_PACKAGE`（独立模块） | 是：probe 判定逻辑 | 条件缓存命中不得伪装成四个真实 HTTP GET 成功 | 逻辑校验，不代替真实 DNS/HTTP GET |

统一定向命令：`(cd examples/desktop-reset-clock && go test ./internal/bridge ./internal/provider/codexreset ./internal/history ./cmd/reset-clock-bridge -count=1)`；全量模块测试使用 `go test ./... -count=1`。不要恢复或另建普通 Runtime JavaScript API 的 Go 公共接口测试。

### Reset Clock C3 原生图像增量

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `examples/desktop-reset-clock/internal/desktop/hero_art_test.go` | `KEEP_PACKAGE` | 是：内嵌 WebP 解码、平台图像字节与私有卡片高度函数 | PNG 尺寸、BGRA 透明边缘及 0/1/2/3 条动态高度 | 纯内存内嵌图像，不启动桌面窗口 | 防止图像全透明、尺寸变化和紧凑卡片高度倒退 | 独立模块图像/布局内部白盒，不替代 AppKit/Win32 实窗、DPI 或物理输入验收。 |

### OpenDesk MCP Secure Tunnel R1 协议增量

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/mcpserver/protocol_policy_test.go` | `KEEP_PACKAGE` | 是：协议解析、私有工具注册与只读 policy | MCP 版本协商、合法 ID、通知无副作用、工具错误、annotations 与只读发现/调用拒绝 | 内存流、同包 fake Runtime；不连接桌面或云端 | 防止遗漏 ID 执行输入、只过滤发现而漏掉调用、截图路径绕过只读模式 | MCP adapter 白盒，不替代 `tests/mcp/tools/desktop-control/main.js` 的真实 AppKit 输入和独立状态验证。 |

### OpenDesk MCP 受限网页文件测试 adapter

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/mcpserver/web_file_test.go` | `KEEP_PACKAGE` | 是：独立 MCP adapter、工具注册/派发、os.Root 与持有文件身份 | 仅三个工具、nonce 独占创建/读取、严格参数与通知拒绝、目录/链接/内容替换、并发与跨实例隔离、关闭生命周期 | 仓库 `.runtime/tests/mcp-chatgpt-web/adapter-development/` 专用临时目录，无桌面/Browser | 防止受限模式越权、覆盖文件、读取替换内容或跨实例泄漏；保留 full/read-only 原契约 | Go 私有 adapter seam；不替代公共 Runtime JavaScript API、云端 Tunnel 或 ChatGPT 网页验收。 |

### AI 客服 R2.3 可信容器

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/customui/trusted_test.go` | `KEEP_PACKAGE` | 是：固定字节加载器、路径 containment、内部 Trusted transport 与 Normalize seam | 文件摘要、符号链接逃逸、混合声明和 JSON 资源上限 | 临时本地 HTML 与内存值；不启动 UI | 防止信任边界被路径或内部声明绕过 | 公共 API 另由 `tests/runtime-api/trusted-app-window.js` 在实际宿主验证；此处只覆盖内部 seam。 |

### 官方文件 MCP Bridge 独立协议层（2026-11-02）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/mcpserver/files_bridge_test.go` | `KEEP_PACKAGE` | 是：独立工具集合、严格 wire/schema、IPC adapter 与实际输出 observer | 四工具、一般工具拒绝、身份字段/通知、整帧/UTF-8/SHA、稳定操作 ID、UNKNOWN 对账、历史回执和输出失败 | 内存 IPC 边界 fake 与受控流 writer；不操作真实用户磁盘 | 防止普通 MCP 能力混入、元数据授权、超预算及未知结果伪成功/自动重放 | MCP 私有 adapter seam；生产文件安全由 Native 定向测试覆盖，真实 Tunnel 独立验收。 |

2026-11-02 独立协议层只增加 `pkg/mcpserver/files_bridge_test.go`。2026-11-03 补齐 Native 专用认证后，定向 Go 测试已在当前工作区执行，执行证据见本轮 core run；单测仍不替代真实部署或网页验收。

### Browser managed-services 内部 wire/schema

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/browserbridge/managed_services_test.go` | `KEEP_PACKAGE` | 是：未导出的 managed-services wire/schema decoder、owner/descriptor/error 严格解析和 read 分类 | 固定内部协议的 JS 合同相容向量、精确字段、重复/null/未知字段、60 KiB、UUID/安全整数、规范 localhost origin 与 opaque 业务 object | 纯 Go 内存 JSON fixture；不启动 Runtime、Node、Chrome、Socket 或真实服务 | 防止 envelope/身份歧义、跨语言字符串边界漂移、非法来源和错误结果形状进入 Host；业务字段及内部 null 保持不解释 | 仅 Native 私有 schema 白盒，不替代 Host 路由、身份认证或真实 Go/Node/Chrome 集成验收。 |

### Managed services Host 内部转发

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/browserbridge/host_services_unix_test.go` | `KEEP_PACKAGE` | 是：私有 Native/socket Host、registry/pending/timeout | 原认证、版本、精确 owner/epoch、并发与单调编号、断连未知和退出清理 | 临时 Unix socket 与内存 Chrome 流；显式 process fixture 可被 Browser 的 Node 测试消费 | 防止越权登记、序号复用、迟到回包与断连重放 | 不新增公开 Runtime API，不替代真实 Chrome/安装/Native 授权；业务仍在 Node。 |

| `automation/custom_ui_app_ownership_internal_test.go` | `KEEP_PACKAGE` | 是：私有 AppOwned 注入、native appQuit queue 与 App Shell owner | 附属窗口退出路由、公开 listener 隔离及主窗口独占关闭策略 | 纯内存 Goja、事件队列与 Shell，无 native host | 防止共享 UI Host 退出误杀父进程或泄漏内部退出事件 | 内部 transport/lifecycle seam，不重复 Runtime 公共 API 测试。 |

### 文件 MCP 专用 Native 认证接线（2026-11-03）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/browserbridge/files_mcp_unix_test.go` | `KEEP_PACKAGE` | 是：同一 nativeFiles 的 capability、lease/fence、receipt 与 Unix 认证分支 | 精确授权、SHA 幂等、撤权/ABA/过期、私有凭据和 UNKNOWN 不重放 | 私有临时文件、Unix Socket、内存 Chrome 流；不接真实浏览器 | 防止专用认证越权及撤权后历史回执泄漏 | Native 内部安全 seam；真实安装和 ChatGPT 链路另验。 |
| `cmd/opendesk-mcp/main_test.go` | `KEEP_PACKAGE` | 是：main 子进程入口及 nativeFilesBackend 错误转换 | 模式隔离、失败关闭、秘密清理和单次发送 | 自身测试子进程、内存失败后端；不创建桌面 Runtime | 防止混合模式激活桌面及未知写自动重放 | MCP CLI 内部接线 seam；不代替 Native IPC 或 Tunnel 实测。 |
| `internal/browserbridge/files_mcp_acl_darwin_test.go` | `KEEP_PACKAGE` | 是：专用私有文件 opener 与创建前隐私检查 | macOS ACL 在0600/0700下的读取、目录遍历和继承风险 | 临时文件/目录及合成 chmod ACL；不访问真实凭据 | 防止 capability 或可信approval因扩展ACL泄漏或被改写 | Darwin 内部文件隐私 seam；不替代安装或网页验收。 |

### Native 多连接隔离（2026-11-04）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/browserbridge/host_connections_unix_test.go` | `KEEP_PACKAGE` | 是：Host pending/fence、连接 publication 与私有安装快照 | 同安装多个 Native Port、同 requestId 路由、断连及未知回包 | 私有临时安装、真实 Unix Socket 与 Native pipes | 防止连接互抢、超时重放、迟到响应结算新请求 | Native transport/lifecycle seam；不替代真实 Chrome。 |
| `internal/browserbridge/host_connection_security_unix_test.go` | `KEEP_PACKAGE` | 是：安装锁、scope store、精确 Origin 与永久退役 marker | 批准/撤销、快速恢复、授权隔离、共享文件操作锁及安全退役 | 真实私有文件、Unix Socket 与 Native pipes | 防止短暂锁竞争误断其他 Port、旧授权复活或身份切换 | 内部安全 seam；真实 Profile 与签名候选证据独立记录。 |
| `internal/browserbridge/files_mcp_connection_unix_test.go` | `KEEP_PACKAGE` | 是：专用 grant/revoke 控制连接的 selector、认证帧及身份固定 seam | 显式连接路由、不回退 legacy、实际认证版本/就绪/连接与扩展身份验证 | 临时私有配置和 Unix Socket；不接真实浏览器 | 防止探测与实际连接身份漂移后授权到错误 Native owner | 30 个定向临时 Socket 场景 RED→GREEN；真实 Native 与网页调用另验。 |

### MCP 应用启动接线（2026-11-18）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/mcpserver/app_open_test.go` | `KEEP_PACKAGE` | 是：MCP 私有 dispatch、schema、可选 launcher seam 和 read-only allowlist | 应用启动恰好转发一次、非法参数先拒绝、错误不重试、只读模式不开放 | 纯内存 Runtime fake；不启动应用、不发送输入 | 防止 Shell/额外参数混入、缺能力伪成功和只读越权 | MCP 内部 adapter seam；已有 page.openApp 公共 API 未改变，真实启动与聚焦由独立 WEB 验收。 |

### MCP 精确窗口接线（2026-11-18）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `pkg/mcpserver/window_test.go` | `KEEP_PACKAGE` | 是：私有 schema、dispatch、窗口和 Vision adapter seam | 精确身份、激活后置条件、观察前后校验、局部 OCR 映射与返回预算、只读拒绝 | 内存 fake 和 PNG；无桌面输入 | 防止歧义输入、失效结果、图像泄漏和未知动作重试 | 不替代原生窗口正文 JS 测试、真实桌面或 ChatGPT Web 验收。 |
| `pkg/mcpserver/build_identity_test.go` | `KEEP_PACKAGE` | 是：进程构建身份采集与 Status 缓存私有 seam | VCS 缺失/modified 三态、磁盘 SHA256 观测、失败降级及敏感信息白名单 | 内存 BuildInfo、流及失败注入；无桌面或服务 | 防止重复探测、部分摘要伪成功、路径/原始错误泄漏及诊断破坏 status | 内部诊断 seam；不证明内存映像、部署加载或真实 Tunnel/Web 链路。 |

### 下载提交取消临界区（2026-11-18）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `automation/http_download_commit_test.go` | `KEEP_PACKAGE` | 是：私有 commit fence 与 context 传播之间的临界区 | 已收到取消但 context 尚未更新时禁止伪成功或发布 | 纯 Go 内存 state 与回调；无文件、网络或桌面 | 确定性证明取消必须返回 CANCELED 而非 false/nil | JS 无法调度进入该锁内的两步间隙；公开下载契约仍由正式 Runtime JS gate 验证。 |
| `pkg/mcpserver/script_lifecycle_test.go` | `KEEP_PACKAGE` | 是：ScriptService 初始化依赖、受理计数、Manager barrier 与 closing 状态 | artifact/snapshot/emitter 失败、关闭等待与十秒超时、重复取消和自然完成竞态 | 自有临时目录、私有 Manager/Emitter；正常 JS Runtime 由正式 stdio gate 验证 | 防止未受理配额消耗、phantom running、清理尚未完成却释放执行槽和取消覆写终态 | JS 无法安全确定性控制的内部生命周期 seam；不证明 native 硬中断或真实资源 teardown 延迟。 |
| `pkg/appshell/product_menu_config_test.go` | `KEEP_PACKAGE` | 是：个人菜单解析、布局合成、持久化、原生分发和语言刷新等私有 seam | 缺省与故障回退、v1 兼容、v2 隐藏及组内排序、同窗连续保存、单项与默认恢复、写入失败、外部改写冲突、迟到回调和官方动作隔离 | 临时用户配置、官方目录只读载入、内存原生菜单；不启动桌面 | 防止错误配置改写用户文件或隐藏系统入口；确保未启用功能或已隐藏项目无法由旧的菜单回调启动 | 配置与原生菜单的 Go 合成白盒；系统菜单、安装包与视觉验收另做。 |

### 链接应用菜单（2026-11-29）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/linkapp/archive_test.go` | `KEEP_PACKAGE` | 是：私有归档提取及来源策略 | HTTPS 下载和 ZIP 提取边界 | 本地 TLS fixture、临时目录、内存 ZIP | 拒绝异常路径、符号链接和不安全重定向 | 私有提取行为不属于 Runtime JavaScript API。 |
| `internal/linkapp/store_test.go` | `KEEP_PACKAGE` | 是：暂存目录和注册表故障注入 | 预览不发布、确认原始下载、坏更新、离线解析、回退与移除 | 本地 TLS fixture、临时目录 | 防止确认前发布、旧版本丢失及业务数据被删 | 私有持久化契约；桌面行为另验。 |
| `pkg/appshell/product_link_apps_test.go` | `KEEP_PACKAGE` | 是：原生菜单投影及私有派发 ID | 仅处理当前的菜单动作，刷新保留平台差异 | 内存宿主及语言目录 | 防止陈旧动作打开新版本或暴露不支持的布局编辑 | 原生适配器私有契约。 |
| `cmd/opendesk/app_link_apps_test.go` | `KEEP_PACKAGE` | 是：私有子进程构造和来源展示 | 直接 Runtime 启动参数、工作目录和继承环境 | 临时路径及合成环境 | 防止 shell 解释、下载密钥展示或产品环境覆盖 | 不启动子进程；真实桌面启动另验。 |

### Voice Input Receiver 独立 LAN 入站候选（2026-12-01）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `internal/voiceinputingress/ingress_test.go` | `KEEP_PACKAGE` | 是：未注册 native TLS listener、路由和身份 seam | TLS 1.3、严格 JSON、拒绝未授权、epoch、路由与资源关闭 | 临时 loopback TLS socket、内存 securestore fake/owner | 防止任意动作路由、重复 key、旧 epoch、未验证证书和不释放端口 | 私有 transport seam，未暴露公开 Runtime API；不替代正式真实 LAN、OS securestore 或桌面测试。 |
| `internal/voiceinputingress/pairing_store_darwin_test.go` | `KEEP_PACKAGE` | 是：macOS 配对信任存储的内部初始化和文件约束 | 成对迁移、访问拒绝后的隔离、文件安全边界和初始化恢复 | 临时目录及旧存储替身 | 防止继承未授权配对、恢复已撤销授权或加载不安全的文件 | 私有存储行为；系统钥匙串和跨设备配对仍由实窗验收覆盖。 |

### 本机 Script App 自动化（2026-12-01）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
| --- | --- | --- | --- | --- | --- | --- |
| `automation/app_shell_automation_darwin_test.go` | `KEEP_PACKAGE` | 是：私有 Goja 所有者循环及提交 fence | 先验证来源与同步提交回调，再允许一次替换 | 隔离目录、本机 socket 和 Goja 事件循环 | 验证异步回调被拒绝、成功回调只写一次 | JS 公开入口无法单独调用私有所有者循环。 |
| `internal/appautomation/host_darwin_test.go` | `KEEP_PACKAGE` | 是：实例发现、授权和提交 fence | 实例发现、授权和提交 fence | 真实本机 socket 与隔离目录 | 验证实例、权限、撤权顺序、断连和请求预算 | 保留本机 host 的生命周期和并发白盒测试。 |
| `internal/appautomation/identity_test.go` | `KEEP_PACKAGE` | 是：包资源指纹与注册身份 | 包资源指纹与注册身份 | 隔离文件树与合成资源 | 验证无效或超限资源拒绝注册 | 保留私有包资源指纹测试。 |
| `internal/appautomation/protocol_test.go` | `KEEP_PACKAGE` | 是：类型化信封解码与派发 | 类型化信封解码与派发 | 内存帧与隔离本机 socket | 拒绝重复、大小写别名字段并保留 raw operation payload | 保留 native 消息解码白盒测试。 |
| `internal/appautomation/storage_darwin_test.go` | `KEEP_PACKAGE` | 是：授权凭据轮换及发布顺序 | 授权凭据轮换及发布顺序 | 隔离文件和写入、同步与关闭故障注入 | 失败后原授权仍可用 | 保留私有凭据持久化白盒测试。 |
| `pkg/mcpserver/app_automation_test.go` | `KEEP_PACKAGE` | 是：stdio 注册工具和结果编码 | stdio 注册工具和结果编码 | 内存 stdio 与合成应用回执 | 验证结果边界、信封及无 ID 请求零派发 | 保留 stdio adapter 白盒，实际二进制另验。 |
| `cmd/opendesk/app_mini_marketplace_test.go` | `KEEP_PACKAGE` | 是：私有 URL 分发、目录解码和核对候选 | 验证安装意图、来源约束、ZIP 快照、身份、同版本和并发替换 | 测试 HTTPS 服务器、临时 ZIP 与本地安装记录 | 拒绝越界请求和错误包，确认时不重取 ZIP，过期核对不能覆盖记录 | Go 白盒验证，浏览器与原生窗口另行验收。 |

### Screen Recorder MOV 保存验证（2026-12-03）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `automation/mov_metadata_darwin_test.go` | `KEEP_PACKAGE` | 是：私有 AVFoundation 媒体读取 | 暂存 MOV 的格式、时长和首帧验证 | AVFoundation、合成视频 | 拒绝伪成片及样本数据截断，读取实际像素尺寸和时长 | 私有存储边界。真实录制和完整媒体播放另验。 |

### ESP32 USB HID 扩展（2026-12-03）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
|---|---|---|---|---|---|---|
| `extensions/esp32-usb-hid/windows/ledger_darwin_test.go` | `KEEP_PACKAGE` | 是：macOS 维护命令的账本文件操作 | 合成账本的原位推进 | 临时目录、文件身份及文件锁 | 往返维护后保留 inode 和单调高水位 | 私有文件操作无法直接由公开 JS 观察。 |
| `extensions/esp32-usb-hid/windows/ledger_native_windows_test.go` | `KEEP_PACKAGE` | 是：Windows 本机账本实现 | 合成账本的文件身份、锁和原位更新 | Windows 文件 API、临时目录 | 验证维护流程使用同一目的文件 | 私有持久化测试，真机 USB 另验。 |
| `extensions/esp32-usb-hid/windows/ledger_review_test.go` | `KEEP_PACKAGE` | 是：私有审阅与账本状态迁移 | 证据摘要、未决结案与双向高水位交接 | 合成证据和账本快照 | 拒绝失效审阅、回退、重放与未决交接 | 覆盖独立于公开 JS 的维护决策。 |
| `extensions/esp32-usb-hid/windows/wire_test.go` | `KEEP_PACKAGE` | 是：私有封包及命令参数 | WinUSB 扩展响应与账本维护命令解析 | 合成请求及原始响应数据 | 拒绝越界输入，保留诊断及状态字段 | 私有解析测试，公开契约另由 Runtime JS 验证。 |
| `internal/voiceinputingress/pairing_auto_test.go` | `KEEP_PACKAGE` | Private receiver state and local approval | TLS 1.3 exporter, authorization and cancellation | Isolated loopback TLS and in-memory trust store | Covers approval, expiration, rate limits and preservation of existing bindings | Private transport and host behavior. Real desktop and browser integration are tested separately. |

### TimeReview 合成业务核心（2026-12-03）

| 文件 | 分类 | 私有访问 | 业务边界 | 依赖 | 断言价值 | 保留理由 |
| --- | --- | --- | --- | --- | --- | --- |
| `internal/timereview/owner_test.go` | `KEEP_PACKAGE` | 是：进程租约、SQLite 故障和迟到响应屏障 | 合成采样、耐久 FIFO、分区和会话代数 | 共享固定时钟夹具、私有 SQLite、回环接收端 | 用独立读回核对原载荷及写盘失败后的停发 | 内部 Go 业务 owner，App Mode 另行验证。 |
| `internal/timereview/transport_test.go` | `KEEP_PACKAGE` | 是：私有上传及 HTTP 客户端 | 回环及配置的 HTTPS、原样认证、拒绝重定向及严格 ACK | 回环服务、内存 transport | 失败保持未确认，检测隐式重发和回执上限 | 内部 Go 传输合同。 |
| `apps/timereview/native/autostart/controller_test.go` | `KEEP_PACKAGE` | 是：隔离注册与启动脚本边界 | 登录启动意图、参数和失败恢复 | 私有目录、合成 executable | 复核 plist、命令参数、持久配置及拒绝符号链接 | 不注册实际系统登录项。 |
| `apps/timereview/native/autostart/system_darwin_test.go` | `KEEP_PACKAGE` | 是：私有 launchctl 注入 | 注册、批准及系统禁用的映射 | 合成 launchctl 回执 | 复核状态与系统动作序列 | Darwin 私有映射白盒测试。 |
| `apps/timereview/native/bridge/bridge_test.go` | `KEEP_PACKAGE` | 是：helper 进程租约和夹具构建 | 单 owner、父退出和 SQLite 重启补传 | 子进程、固定时钟、独立读库与回环 | 复核退出后锁释放及原记录重放 | 不启动桌面，签名 App Mode 另验。 |
| `apps/timereview/native/session/fixture_store_test.go` | `KEEP_PACKAGE` | 是：隔离 build tag 下的凭据替身 | 跨进程重启、目录绑定 | 独立 profile 和合成账号 | 防止夹具凭据指向真实环境 | 核对仅夹具构建可用的私有凭据存储与隔离路径合同。 |
| `apps/timereview/native/session/lifecycle_test.go` | `KEEP_PACKAGE` | 是：会话提交及后台恢复生命周期 | 手动登出、等待回调、显式登录、退出 | 内存凭据、回环、阻塞替身 | 核对注销标记、回调代数及异常恢复 | 私有 Go 状态迁移。 |
| `apps/timereview/native/session/session_test.go` | `KEEP_PACKAGE` | 是：私有凭据读写和浏览器 seam | 恢复、会话归属、回调和报表 URL | 回环、合成账号、内存凭据 | 错误回调不消费事务、重启及不同后端隔离 | 签名入口与 Keychain 另验。 |
| `pkg/customui/process_driver_trusted_windows_contract_test.go` | `KEEP_PACKAGE` | 是：Windows hello、NDJSON 与 session 路由 | 协商新旧宿主、完整可信帧、拒绝普通窗消息 | 假协议宿主 | 约束 Windows host 能力和隔离 | macOS Go 白盒测试，Windows 行为另由可信窗口 JS gate 验收。 |
| `pkg/nativeextension/app_dependencies_test.go` | `KEEP_PACKAGE` | 是：PE fixture 与 registry 内部来源 | 验证 ID、目标、摘要、链接、布局、冲突和调用前重验 | 合成文件，无设备 | 约束 App scope 与表结构 | macOS 本机测试。 |
| `pkg/nativeextension/app_artifact_windows_test.go` | `KEEP_PACKAGE` | 是：Windows 目录重解析点和句柄 | 拒绝 junction | Windows 文件系统 | 防止越过 App 根目录 | macOS 上交叉编译，Windows 运行另记。 |
| `pkg/nativeextension/app_launch_windows_test.go` | `KEEP_PACKAGE` | 是：Win32 进程句柄、Job、ACL、备用数据流 | 验证单一进程、超时、取消、崩溃和启动镜像锁 | Windows 文件系统和子进程 | 防止未校验镜像或残留进程 | macOS 上交叉编译，Windows 运行另记。 |
| `pkg/nativeextension/app_macho_test.go` | `KEEP_PACKAGE` | 是：Mach-O 结构和目标验证 | 允许本机布局，拒绝越界、错误架构和无效入口 | 合成 Mach-O 字节 | 核对验证结果 | 真实 Go Mach-O 由 Demo 验收。 |
| `pkg/nativeextension/app_launch_darwin_test.go` | `KEEP_PACKAGE` | 是：快照、quarantine 与进程组 | 校验快照、保留 quarantine、清理工作目录和子进程 | 临时文件、xattr 与测试子进程 | 核对生命周期清理 | macOS 白盒测试，公开入口由 Demo 验收。 |

| `internal/macosbundle/linked_app_test.go` | `KEEP_PACKAGE` | 是：私有路径布局 | 精确 helper 与 owner 映射 | 合成路径 | 防止普通小应用误用专属 helper | 核对内部身份边界，不证明实际安装或原生 UI。 |
| `internal/macosbundle/signing_test.go` | `KEEP_PACKAGE` | 是：签名遍历内部 seam | 内部 helper 标识与签名顺序 | 临时目录与命令替身 | 验证内部 executable 与嵌套包先于外层封装 | 核对签名脚本遍历顺序，不替代真实包的严格验签。 |
| `pkg/appshell/prompt_menu_internal_test.go` | `KEEP_PACKAGE` | 是：受管菜单宿主与 Shell 内部路由 | 版本门槛、ready、退出守卫及失效宿主 | 内存 native host 替身 | 禁用过早动作并保留旧 Dock 合同 | 纯 Go 白盒证据；真实 AppKit、安装和菜单交互另验。 |
| `pkg/customui/show_intent_internal_test.go` | `KEEP_PACKAGE` | 是：窗口 operation gate 与内部 Show 代数 | 撤销绕过在途 Show 锁，未知结果不重放 | 假驱动与并发控制 | 验证撤销不死锁且保留提交结果 | 内部协议回归，真实 AppKit 与焦点另验。 |
| `pkg/customui/machost/show_intent_darwin_test.go` | `KEEP_PACKAGE` | 是：原生 Show commit gate 与 ingress 回执 | 撤销前提交、提交前撤销及窗口 scope | Darwin cgo、合成 NDJSON 和受控并发 | 直接验证原生 gate 阻止过期显示副作用 | 默认无窗口；最终签名宿主真机竞态另验。 |
