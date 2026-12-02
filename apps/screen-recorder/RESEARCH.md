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
