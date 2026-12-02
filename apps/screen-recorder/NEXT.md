# 唯一接续入口 · Screen Recorder R1.3 — 开源原生录屏引擎独立验证、直接复用既有 UI 与薄适配集成

更新：2026-12-02。本合同替代 R1.2-A 的系统 screencapture 优先路线；保留其 UI 直接复用要求、真实验收与原生备用实现。此前合同见 Git 提交 3734ee1c5a8bf71361abf55904ffafcacc26d619；已有证据见 [R1.2-VERIFICATION.md](R1.2-VERIFICATION.md)，研究见 [RESEARCH.md](RESEARCH.md)。此次只调整执行合同，不代表引擎已编译、集成或运行。

## 原始产品目标（不得漂移）

在 apps/screen-recorder/ 研发轻量、可商用评估的 macOS/Windows 独立录屏小应用。以成熟开源录屏引擎承担采集、音视频编码、复用与文件结束写入；OpenDesk 复用既有小应用宿主、原生 FloatingWindow 控件、区域选择和自动化能力，仅编写必要的产品业务及薄适配层。人、AI、脚本共享业务接口，不默认安装完整 OpenScreen / Electron / Chromium，不自研完整采集编码框架，不混入自动化操作 Recorder 业务。

## 固定基线与已完成成果（不要重复）

- 先查最新 master、AGENTS.md、workflows/script-app-packaging/skills/build-script-app/SKILL.md、本 NEXT.md 和现有目录；保护本地未提交和远端并行改动。
- R1 的完整 OpenScreen CLI 适配代码保留（app-mode.mjs/core.mjs/runtime.mjs/record.mjs），R1.2 的 macOS 系统 screencapture 适配保留（native-core.mjs/native-runtime.mjs 等）。旧版 5 项、原生版 20 项逻辑测试在独立 JS 环境通过，并非本机 node --test 或真实录屏验证。
- 现有 native-app.mjs 是 HTML/CSS 工具栏，尚未改为 FloatingWindow；原生录屏和 UI 真机未验收。64,573 bytes 仅是 87e3b18c2 快照的增量源码 ZIP STORE，不包括引擎、宿主和媒体。
- 上一轮已审计 OpenScreen v2.4.0 的 Swift / C++ native helper、MIT 根许可证、构建和 stdin 控制协议，不重新做市场搜索或复制 Electron UI。固定上游：https://github.com/getopenscreen/openscreen ，tag v2.4.0，commit eb36b98b205b0b28e69935570f72267fd05b689c（GitHub tag ref 已核实）。正式使用时核查 tag/commit、子模块及具体依赖许可证；不得把源码可编译路径说成实际构建通过。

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

源码基线 87e3b18c2 已核对 automation/floating_window.go:813–883 的 show() 调用 appWindowSpec/session.Create/Show/mainWindowReady，automation/custom_ui.go:669–678 按 window.mainId 设置 AppOwned/AppCloseBehavior。先以最小 native toolbar 真机证明 App Mode mainId=screenRecorder、显示/关闭/唤回/退出生命周期，再替换正式 native-app.mjs 的 HTML 入口。保留已有业务逻辑，必要时仅修真正的宿主缺陷。不用源码支持替代实窗验收。

## Gate 4：真实产品验收与量化（不提前扩功能）

- 同一实际 Runtime/host 进行权限预检、app validate/doctor、-app、node --test；原例与新应用截图对照，明确复用控件及视觉验收。只有明确授权的非敏感录制场景才运行。
- 分平台实际 10 秒、60 秒与 P0 通过后的 30 分钟测试；验证全屏/区域、手动停止、计时、保存、打开视频/目录、退出、重复录制、权限拒绝、异常、磁盘错误、工具栏入画、音视频完整性、进程残留。未支持能力禁用说明，不伪造。
- 同等条件比较原生备用引擎与 OpenScreen helper，记录包体积（源码 ZIP、helper ZIP、完整独立包分开）、真实安装磁盘、空闲/录制进程树 RSS、CPU/GPU、启动/停止耗时、真实帧率、码率、文件时长和完整性。小应用源码 ZIP <=1 MB、每平台 helper 增量 ZIP <=20 MB 是研究目标，不是硬凑结论；完整宿主另计。
- 分别核对 macOS/Windows 真实运行、许可/SBOM/签名/分发。先确保 macOS 当前机最小闭环，Windows 使用可用真机独立推进，不把 cross-build 当 live。
- 真机证据保留 .runtime/（不将用户录屏、隐私截图放进 Git）；正式源码、测试、研究更新、脱敏证据索引、构建复现说明写入 apps/screen-recorder/ 和既有测试目录。外部引擎源码放置/固定版本、构建方式与许可证根据实际集成决策在本应用内明确，不创建第二个正式应用目录。未通过 gate 时更新本 NEXT.md 记录精确恢复点，不添加平行入口。

## 最终验收及交付

报告每个平台实际引擎名称、上游 commit、构建命令、二进制路径/哈希、进程树、真实成片路径/哈希/播放结果、原例和新 UI 证据、代码修改及提交 SHA、性能表、许可、实际 PASS/FAIL/BLOCKED/NOT RUN。分别说明哪些是自研薄适配、哪些是已有 OpenDesk、哪些是复用开源代码。独立分项100分制（引擎可用性、复用程度、生命周期、UI、跨平台、性能、AI授权、分发），综合算术平均，95+ 为证据化目标，非预先承诺。没有真机证据不得计为通过。当前外部执行曾因 Mac96 SSE 429、CodexPro 连接失败而未运行，下一轮先重新确认可用环境。
