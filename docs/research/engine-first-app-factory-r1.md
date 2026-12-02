# Engine-first App Factory R1 · 跨产品复用研究（2026-12-02）

状态：研发决策草案，不是新框架或已实现 Runtime API。实例：apps/screen-recorder。已有 OpenDesk App Mode、Custom UI、Command、JS 模块、CLI/MCP 与 App Automation；优先使用正式契约，而不是建设第二套宿主。

## 原始目标
从成熟开源引擎（CLI/SDK/API/MCP，无需原有 UI）发现低成本、高用户价值的桌面产品机会。自己拥有 UI、工作流、结果管理与产品定位；普通用户、AI Agent、脚本共享版本化业务能力。Mac/Windows 优先；是否分发独立应用由实际用户与商业需求决定。

## 归档边界
- apps/<app>：产品 PRD、引擎选型与固定版本、私有 adapter、业务 contract、UI、验收、NEXT。
- docs/research/：跨产品机会、选型方法、竞品与证据索引；本文件是待验证假设。
- docs/architecture/ 与公共 Runtime：只有至少两个真实应用复用、原生 owner 明确、共同输入输出及错误/权限/资源/取消语义稳定、有跨平台实测和回归后，才提出正式公共 API。不要把业务引擎代码提前塞入 Runtime。
- 现有 jslibs/polyfills/automation 按 AGENTS.md owner 规则选择；不新增并行 runtime、固定服务端口或全局 shell 代理。

## 机会种子（未完成市场/许可证/版本核验，不是排名）
| 应用方向 | 候选引擎/仓库 | 人 / AI 共享操作 | 商业假设 |
|---|---|---|---|
| 录屏、产品 Demo | getopenscreen/openscreen, CapSoftware/Cap | record, export | 教程、开发者、产品运营 |
| 音视频批处理 | FFmpeg/FFmpeg | transcode, trim, extract | 内容创作者、运营 |
| 本地转写/字幕 | ggml-org/whisper.cpp, SYSTRAN/faster-whisper | transcribe, subtitle | 语音、会议、字幕 |
| 文档扫描/PDF OCR | tesseract-ocr/tesseract, PaddlePaddle/PaddleOCR, ocrmypdf/OCRmyPDF | recognize, searchable PDF | 办公、档案 |
| 本地文件搜索 | BurntSushi/ripgrep, sharkdp/fd | find, filter | 开发与知识管理 |
| 文件同步/备份 | rclone/rclone, restic/restic | plan, sync, verify | 企业与个人数据 |
| 图片处理/压缩 | ImageMagick/ImageMagick, libvips/libvips | batch resize, convert | 创作者、电商 |
| 本地文档转换 | jgm/pandoc | convert, export | 写作、办公 |
| 浏览器测试/流程 | microsoft/playwright | inspect, execute, verify | AI 自动化、测试 |
| 本地文本/模型服务 | ggml-org/llama.cpp, ollama/ollama | infer, embed | 隐私及 AI 应用 |
| 本地媒体资料管理 | exiftool/exiftool | read metadata, rename plan | 摄影、资料管理 |
| 下载/传输管理 | aria2/aria2 | queue, pause, verify | 合法授权文件传输 |

## 下一轮独立研究提示词
GOAL: OpenDesk Engine-first App Opportunity & Factory R1 — 跨平台开源引擎发现、用户规模与商业机会、Human + AI + Automation 同核产品组合。
仓库 shopable-ai/opendesk master，读取最新 AGENTS.md 和本文件，不重复录屏研发。先核查此前 app-factory、生态研究及已存在应用，避免重复研究。搜索过去 90 天新增/流行和长期成熟项目，至少覆盖 12 个领域、30 个合格候选；对每个列 GitHub URL、准确采集日期、stars/近期发布/维护、license/SPDX/依赖、Mac Intel/ARM 和 Windows x64、真实 CLI/SDK/MCP 及接口稳定性、可集成方式、对已有 OpenDesk 能力缺口。对低星无维护项目默认排除（例外需证据）。用户规模用可核实下载/活跃/评价/市场需求，不用 Stars 冒充用户；商业评估包括竞争、付费、SEO/自然流量、获客渠道、差异化和维护成本，区分观察与估计。
按市场、用户需求、技术可复用、跨平台、AI自动化、许可、成本/安全评分（100分等权平均），用明确证据、反方审计和风险 veto 生成排序。至少选 3 个最小闭环方案，每个明确前置验证、业务接口、独立 UI、真实结果验收、重复/冲突检查。优先能通过轻量 app 实现的产品，不强制每个上 MCP，不为商业价值未证实产品改 Runtime。将可验证研究与机会清单写入 docs/research/；仅对明确通过 gate 的候选再创建 apps/<name>；不在研究任务中批量写假 Demo。分别交付研究结论、下一阶段研发入口、未完成项及真实评分，不伪造 95+。


## 来自录屏案例的新增选型规则（R1.2，2026-12-02）
优先拆解候选完整产品的 UI、宿主、原生引擎、编码/模型、可选资源，再核查引擎是否可单独运行；有原生能力的 OpenDesk 应先验证增量复用。不因为软件有 CLI/MCP 就默认其轻量，检查 CLI 是否仍启动 Electron/Chromium。分别记录增量安装包、解压后磁盘、进程树内存/CPU、构建依赖、缓存/用户数据；共享宿主只算一次，禁止把未测估计写成实测。产品依赖、optional advanced engine 与独立 helper 分开评分；先读取既有 UI 示例与正式 owner，避免重做界面。实际案例见 apps/screen-recorder/RESEARCH.md 与 NEXT.md。


## R1 实际研究交付（2026-12-02）
原有上文保留作为历史假设与录屏选择规则；新一轮正式结果以 [研究索引](engine-first-app-factory-r1/README.md) 为准。44条元数据、40条初筛保留（含条件/参考），重点PDF、图片、AI文档三个独立应用；候补DuckDB数据清洗。技术和商业验证未全部完成，禁止声称95+或创建未过gate的apps。后续分别按三份NEXT执行，避免重做全量研究；录屏按自身NEXT推进。本轮仅研究文档，不修改产品版本/Runtime或应用代码。
