# 录屏引擎技术选型 R1（2026-12-02）

目标：Mac/Windows，UI 与引擎解耦，人/AI/脚本共用业务操作，先独立小应用后抽象。基线 OpenDesk master df7271780cfe52eadc070f65c08ec936cbc5681b。

| 项目 | 决策 | 理由 / 风险 |
|---|---|---|
| [OpenScreen](https://github.com/getopenscreen/openscreen) | R1 唯一外部候选 | MIT 主项目；Mac/Windows/Linux；无主窗口 CLI、NDJSON、MCP、录制项目和 MP4 导出；需要 Electron 和真实 desktop；CLI/项目格式不稳定，必须固定实测版本。 |
| [Cap](https://github.com/CapSoftware/Cap) | 第二候选 | Mac/Windows；面向 Agent 的 JSON CLI/MCP；主体 AGPLv3，camera/scap 部分 MIT，分模块审查。 |
| [OBS](https://github.com/obsproject/obs-studio) | 成熟替代 | Mac/Windows/Linux，obs-websocket；GPL、安装及场景配置成本。 |
| [Scap](https://github.com/CapSoftware/scap) | 捕获 SDK 参考 | Rust 跨平台屏幕帧捕获，不等于完整录制/音频/编辑。 |
| OpenDesk Screen API | 原有 macOS fallback 参考 | Screen.startRecording 仅实验性 30fps/H264/MOV；当前系统/麦克风音频与帧流不支持；Windows 未支持。保留现有实现，R1 不改 Runtime。 |
| Isocast / Aperture / Recordly / Clipy / Screenpipe / Microsoft Skill Recorder | 研究清单 | 本轮不引入。分别核验真实平台、当前许可、热度、版本、录屏/编辑/AI操作还原能力，不依赖上轮未验收评分。 |

证据入口：
- https://github.com/getopenscreen/openscreen/blob/main/website/docs/cli.md
- https://github.com/getopenscreen/openscreen/blob/main/ROADMAP.md
- https://github.com/CapSoftware/Cap/blob/main/apps/cli/README.md
- https://github.com/CapSoftware/Cap/blob/main/LICENSE
- https://github.com/CapSoftware/scap
- https://github.com/shopable-ai/opendesk/blob/df7271780cfe52eadc070f65c08ec936cbc5681b/docs/api/screen.md
- https://github.com/shopable-ai/opendesk/blob/df7271780cfe52eadc070f65c08ec936cbc5681b/docs/api/command.md

许可：仅调用用户独立安装的外部 executable，本轮不复制、打包或分发任何第三方二进制/源码；正式分发前核对固定版本 SPDX、NOTICE、依赖/SBOM、编解码器和专利义务。候选文档来自可变 main，尚未锁定发行版。

方案自评（非独立专家/真机）：OpenScreen 在 UI 解耦和双平台适配优先，但接口稳定性/内存/长期进程控制未验收。不得声称达到 95 分可发布质量。采用相同输入输出契约完成双平台对照后再选择最终生产引擎。


## R1.2 决策修订：轻量原生优先（2026-12-02）
本节覆盖上方 R1 默认引擎推荐，不表示运行代码已修改。OpenScreen v2.4.0 官方 GitHub release（2026-11-23T22:04:21Z）资产 API 实测元数据：Apple Silicon DMG 141308945 bytes，Intel DMG 142698685 bytes，Windows x64 EXE 179442222 bytes，Windows ARM64 EXE 157802309 bytes。这是下载体积，不是安装占用或内存；未实际安装测量。来源 https://api.github.com/repos/getopenscreen/openscreen/releases/tags/v2.4.0 与 https://github.com/getopenscreen/openscreen/releases/tag/v2.4.0 。官网下载页的 v2.2.2 不是最新版本。
OpenScreen CLI 启动 Electron/Chromium；不适合作为轻量基础录屏的默认强依赖。但其独立编译的 Swift ScreenCaptureKit / C++ WGC helper 可能可脱离 Electron：见 https://github.com/getopenscreen/openscreen/blob/v2.4.0/package.json 、https://github.com/getopenscreen/openscreen/tree/v2.4.0/electron/native 。独立运行、构建体积、许可证/依赖、控制协议及双平台真机仍待核验，不能把整个应用大小归给 helper，也不能宣称 helper 一定可用。
优先级：现有 OpenDesk Screen macOS 原生能力 → 针对实际缺口评估独立 helper（Windows WGC 优先）→ 完整 OpenScreen 仅作为可选高级引擎/对照。现有 UI 参考 examples/desktop/screen-record-region.js（原生选区和录屏）、examples/custom-ui/recording-console-simple.js 与 apps/opendesk/recorder/（操作录制工具栏布局，不是视频业务）。TASK-006 历史验证支持选择此起点，但当前运行需重验。
