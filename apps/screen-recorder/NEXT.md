# 唯一接续入口 · Screen Recorder R1.1 本地运行与验收

原始目标：用 OpenDesk App Mode 做人可用、AI 可调用、脚本可组合的跨平台录屏应用；优先复用 OpenScreen，不重做视频引擎。当前只交付定时录制和导出、共用 core、只读状态 API 和 mock 测试；并未真实运行。读取最新 master，不重复创建本目录。

## 依序执行
- 核对 HEAD、工作区改动、真实 Runtime 及权限、AGENTS.md、build-script-app Skill；检查 app-mode.mjs 是否被当前 App Mode loader 支持，Command capability 是否在本地 App Mode 可用，UI HTML 控件真实可见/可读。若有缺口先以现有正式契约最小修复，不虚构 API。
- 仅通过官方发行版安装/选择 OpenScreen；用户明确批准安装及录屏范围后执行，核对版本/架构、CLI help/sources、权限。固定版本与回归样本。macOS Intel/Apple Silicon 与 Windows x64 分开记录。
- 运行 README 的 validate/doctor/真实 -app 命令，保存 UI 截图、入口路径、PID。先检查 sources，再录制用户明确选定的非敏感屏幕 10 秒。分别以 UI 和 ai run 执行，不能并行。检查输出 MP4，ffprobe 核对实际轨道/时长，ffmpeg 全程解码，真实播放器检查首尾。音频使用受控样本且先征得同意。若没有目标 OS，仅报告 not run。
- 测试 5/10/60 秒、缺少 executable、拒绝权限、设备变化、导出失败、重复点击、退出/强退、文件存在但为空、缺少成功回执；测 CPU/RSS/启动耗时/导出耗时/丢帧。检查任务结束没有孤儿进程。
- 若 Command.run 无安全手动停止，优先研究 OpenScreen 自带 MCP 或独立受控 helper（交互式 stdin、显式 stop、finalize、lease），不以强杀作为正常停止；先核对现有 App Automation 的授权 scope 和同步 commit 约束；有显式采集授权机制后才开放 start/stop 给 MCP。
- 若 OpenScreen 失败，基于失败证据对照 Cap 和 OBS，不直接重建 Runtime。
- 通过后才升级产品版本、写实际运行证据，给出下一轮提示词；没有验收不得声称发布质量。单独进行仓库级引擎复用机会研究，见 docs/research/engine-first-app-factory-r1.md；不要把市场研究混入本轮功能修复。
