# 唯一接续入口 · Screen Recorder R1.2-A — 真机最小闭环、修复与验收

更新：2026-12-02。本轮原生源码已接入正式目录，纯 JS 会话测试 20/20（独立 JS 执行环境；旧版 5/5）；小应用目录已生成并校验内存 ZIP STORE 体积；真实桌面、目标 Runtime、Windows、运行资源占用尚未验收。详细证据 [R1.2-VERIFICATION.md](R1.2-VERIFICATION.md)。原始 R1.2 执行合同保留 [R1.2-PLAN.md](R1.2-PLAN.md)。

## 原始目标（不得漂移）
在 apps/screen-recorder/ 中使用 OpenDesk 现有小应用 UI、原生 Screen API，做轻量独立录屏软件。人/AI/脚本共用业务语义，优先 macOS/Windows，不默认引入 Electron/Chromium，不修改自动化操作 Recorder。先让用户真实录制、停止、播放；未验收前不开发深层功能。

## 已完成（避免重复）
默认 manifest entry native-app.mjs、版本 0.2.0-dev；native-core.mjs/native-runtime.mjs 与 native-record.mjs，App Mode 横向工具条、区域/全屏、权限、计时、手动停止、输出路径、打开成片/目录；同核 controller、租约、只读 App Automation 代码与 tests/screen-recorder/native-core.test.mjs。以上均是代码状态，不是目标 Runtime 已运行。旧 OpenScreen 适配器保留且不作为默认入口。固定 v2.4.0 helper 构建定义/Windows stdin 协议已经源码核查，不重新做相同市场研究。

## P0：本地 Codex macOS 真机（未完成）
1. 最新 master + AGENTS.md + build-script-app Skill；核对本机分支、HEAD、未提交改动，安全同步本轮源码，不覆盖并行成果。按 README 命令 validate/doctor；确认实际 executable/host provenance、同一 execution 权限检查，记录身份。运行已有 screen-record-region 与 recording-console-simple、floating-toolbar-controls 示例并截图，已有 UI 不改。与历史 screenshot 对照。
2. 运行 node --test tests/screen-recorder/core.test.mjs tests/screen-recorder/native-core.test.mjs，检查 manifest/ESM、WindowSpec、ControlPatch 和实际 UI 加载。用 ./dist/opendesk -app apps/screen-recorder -console-mode script 或已有已授权兼容入口，先确认真实窗口，修复紧凑布局、主窗口关闭与 guardQuit、按钮事件、无裁切及原生 selector；不是重新设计。使用专用无敏感内容测试屏幕/窗口，用户明确授权，选区创建/拖动/8向调整/Esc/Retina；全屏明确授权后再测试。
3. 区域 10 秒、全屏 60 秒分别实际手动停止；再测退出时正常 finalize、连续第二次、取消、权限拒绝、同用户并发租约、输出错误、重复停止。成片 QuickTime 实际首尾可播放，ffprobe 轨道、时长、尺寸、帧率、SHA-256、ffmpeg 全程解码；实际工具栏是否入画。区分 Runtime metadata 与实测。
4. 仅 P0 通过后进行 30 分钟（持续记录进程树 RSS/CPU/GPU）及包体/磁盘/启动停止耗时；ZIP 只含 app 源码，不包含宿主/用户数据，目标 <=1 MB，helper 增量 <=20 MB 仅目标。记录命令、机器、时间、进程树、样本、文件 hash、截图。证据放 .runtime/，不将含敏感内容截图/视频提交 Git；只提交源码、脱敏证据索引与测试数据。
5. 启动 native-record.mjs 的可见本地脚本，核实 UI 和脚本在同一业务契约下、租约生效；实测 App Automation list/grant/call 与 MCP 只读 status/result，metadata.read 不得读结果路径，content.read 可读本次 receipt。当前无 capture scope，不实现远程 start/stop，不伪造同一跨 execution session；记录必要的最小后续授权设计。

## P1：Windows 独立 helper（P0 后）
使用固定 OpenScreen v2.4.0 source：Windows x64/ARM64 原生 WGC helper 独立编译/依赖审计，验证 stdin JSON argv、NDJSON、显式 stop/EOF、正常退出、真实 MP4、音频、系统版本、硬件编码、体积、签名与许可。不要通过一次性 Command.run 直接接入，也不要 kill 冒充 stop。macOS 13+ Swift helper 只在原生不足时做独立对照。没有 Windows 真机则明确 NOT RUN，不用 cross-build 冒充。不要先开发通用 Runtime。

## 退出条件
在实际可运行源代码上修复 P0 缺陷，验证当前 macOS 真实 UI 与视频；补完性能、跨平台和授权后才可整体 95+。独立维度100分、综合算术平均；未验证不得计通过。记录实际 PASS/FAIL/BLOCKED/NOT RUN、交付物路径、提交 SHA；更新本 NEXT.md，不再创建平行执行入口。
