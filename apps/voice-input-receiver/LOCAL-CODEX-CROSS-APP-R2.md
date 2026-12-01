# GOAL：Cross-App Voice Buffer R2.1 — 底部语音工具分组与本机验收

任务 ID：OD-CROSS-APP-VOICE-BUFFER-R2.1-GROUPED-LIVE。仓库 shopable-ai/opendesk，唯一 master，本地 /Users/shopme/Documents/workspace/opendesk。已实现 R2 源码基线 aa94dc0b50c0e98df470ea763f4718567fc46f4a；执行前读取最新 master（包括本合同）和本地状态。此合同替换上一版 LOCAL-CODEX-CROSS-APP-R2.md，不再并行执行旧提示词。

## 原始目标与本轮唯一新增需求

手机定稿明确未输入编辑器时，接收器仅在内存保留原文。用户不打开接收器，只点击日常使用的提示词快捷栏麦克风按钮，即可复制全部当前缓存，自行粘贴。复制不清空，不自动粘贴/发送，不共享语音正文、不新增数据库。

用户确认顺序：OpenDesk 管理入口 → 原提示词区（含原空库占位）→ 一条原生横向分隔线 → 唯一麦克风按钮和数量 badge。保持尺寸、对齐、跟窗和原词条顺序；不加文字标题、弹窗、列表、第二业务按钮。正式要求 PS-VOICE-01/02/03 见 ../codex-prompt-shortcuts/docs/requirements.zh-CN.md。

## 接续状态

DONE（已有源码成果，不重做）：App Automation 能力核对；R2 接收器 0.4.0、快捷栏 0.3.0-dev 候选；内存缓存、授权、状态/复制合同、状态轮询、revision、native badge 回执、82 项容量调整及 18/18 网页 V8 逻辑测试。

TODO：原生分隔线与按钮底部排列；兼容原动态原子替换；补齐版本与旧 Runtime 兼容合同。

NOT_RUN：完整 Node 快捷栏/接收器、Go/Runtime/native 构建、真实双应用/实际剪贴板/实窗/安装入口以及性能实测。不要把原 R1.2 历史 TextEdit 或 R2 V8 证据当作这些门禁已完成。

## T1：只修新增布局及必要 Runtime 兼容

先读 AGENTS.md、CROSS-APP-VOICE-BUFFER-R2.zh-CN.md、上述 PS-VOICE 要求、docs/api/ui.md、docs/api/.rules.md、types/FloatingWindow.d.ts。核对最新 master、并行 R1.3 与本地未提交改动，禁止覆盖。

已知阻塞：addSeparator 只可在首次 show 前声明；replaceButtons 拒绝任何非按钮项，限制跨 automation/floating_window_replace.go、pkg/customui/toolbar_replace.go、pkg/customui/machost/native_darwin.m。优先在原 toolbar item model + 原生 separator renderer + 原子替换链上做最小兼容扩展，沿用现有纯按钮行为和对不支持项的拒绝。具体 API 由真实实现和测试确定，不预设已存在新 API。必要时对首次 show 前的结构调整也提供受限路径。不能假横线、占按钮配额、丢弃回调栅栏或反复销毁面板规避。

修改 apps/codex-prompt-shortcuts/tool.js 的初始声明及所有重建/轮换路径。原提示词 ID 顺序、原生回执与 guard 不可偏移；语音 ID 从实际返回映射取得，分隔线没有业务回调；保留语音投影、已有授权及复制逻辑。计数变化不触发结构替换。80 条词条+管理+语音=82 内容项，另一个结构项，不再扩大容量。

按版本 Skill 对齐主产品版本源、小应用版本及最低兼容版本或能力检查；用当前签名构建重建 Runtime/native host。旧 CLI/Browser/Windows 的语音集成不在本轮，但既有纯按钮及基础工具栏跨平台合同不能回归。先执行定向测试与真实 UI 布局检查，再进入剩余门禁；发现失败修复复测。

## T2：仅补齐 R2 未运行的本地门禁

复用已有测试与独立 simulator.py，从仓库根运行 node --test tests/voice-input-receiver/*.test.js；node --test --test-name-pattern='R2 ' tests/custom-ui/codex-prompt-shortcuts.test.cjs；完整快捷栏相关回归；linked ZIP 依赖测试；原工具栏 Go 模型、公开 JS Runtime replacement/vertical/negative 用例和版本对齐测试。为真实分隔线初始/重建增加稳定用例：0/1/80 条启用词条，删除/排序/启停、首次 show 前变化、隐藏更新/再显示、换窗、失效回调、原纯按钮及原错误合同。确认原生主窗不意外重建、无闪烁和焦点抢夺、几何/拖动偏移不回归。80 条实窗受屏幕尺寸约束时用结构/几何证明容量，不伪造屏幕可见结果。

在同一真实 macOS 会话用兼容 Runtime 启动两独立 App Mode，核对实际路径/版本/PID/签名/权限，按 R2 合同完成一次明确授权。使用合成文本和独立协议客户端；真实鼠标点底部语音按钮，独立 pbpaste 逐字验证原文。覆盖 0/1/9/99/100 数量、空与未授权禁用、复制不消耗、剪贴板覆盖后重复制、失败保留、APPLIED/UNKNOWN 不入缓存、同范围与去重、任意启动顺序、隐藏、退出/重启、撤权、过期状态与故障恢复。确认不自动输入、粘贴或发送，不干扰在途提示词输入。记录 native 截图（真正一条横线+一个按钮，尺寸对齐）与独立 Oracle。测实际状态更新时间、子进程耗时和 CPU；仅有实际性能缺陷才调整轮询，不重做通信。

按现有小应用安装说明生成版本化 ZIP、核对用户实际使用的菜单安装副本；如果明确授权更新该本机安装版，则用正式菜单更新并验证加载新版，不覆盖未保存草稿、不强制关闭未知进程；未获授权或环境不足按 BLOCKED/NOT_RUN 记录。

## T3：证据、修复与交付

仅针对失败项修复，复用成功证据（同源码/构建及环境才有效）。证据放 .runtime/tests/voice-input-receiver/ 专属目录，用户正文、凭据不进入 Git/日志。更新已有 R2 合同和 README/版本说明，按 DONE/PARTIAL/TODO/BLOCKED/NOT_RUN 记录每项的源码/测试/实际证据。提交并核验 master，保留并行成果。

按产品、UI/UX、架构、安全、性能、测试六维各 100 分评审；综合为算术平均，设计/源码/真实运行分开。提示词和设计评分不能替代产品验收；未运行不打虚拟分。成功判据：在日常真实快捷栏原提示词下方，一条原生分隔线之后，用户直接点击唯一语音按钮即可取回明确未输入的累计原文，同时原提示词行为正常。最终回答能否实际使用、哪些门禁通过、剩余阻塞及 Git SHA。不重复架构研究，不提前宣布完成。
