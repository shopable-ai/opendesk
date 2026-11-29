# OpenCode 系统菜单与草稿：真实 UI 验收

2026-11-26（Asia/Shanghai）。**签名开发包在真实 OpenCode 2.4.2 中通过了系统菜单首击和实点「验稿」两项验收。** 用一次性工作区、独立应用数据和合成提示词库；未使用真实会话。两项动作在同一试次中依序完成，分别判断。

| 场景 | 通过条件和实测结果 | 证据 |
| --- | --- | --- |
| A. 启动 | **通过**。真实 OpenCode 桌面窗口可见、可操作，启动的是隔离实例。实窗出现后才启动测试宿主。 | [实际进程](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/live-processes.txt) · [首击前原图](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/01-before-menu.png) |
| B. 首击 OpenDesk 一级系统菜单「提示词快捷栏」 | **通过**。一次菜单选择只显示一条原生竖栏，其中「验稿」可见；同一输入框显示原占位文字，没弹编辑器或搜索。事件轨迹在按钮点击前无键盘输入，剪贴板计数没变。 | [菜单后同屏原图](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/02-after-menu.png) · [原生菜单动作](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/menu-action.json) |
| C. 用鼠标实点「验稿」一次 | **通过**。同一 OpenCode 输入框出现完整的预声明文字，左侧浮栏仍在。无回车或发送动作，画面没有已发送消息，正文未出现在输入框外，剪贴板计数没变。 | [点按钮后同屏原图](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/03-after-button.png) · [原生点击](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/button-action.json) · [独立读回](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/TRIAL.json) |

预声明正文：`OpenDesk UI check: draft only 7642`。

## 实窗、坐标和输入记录

OpenCode PID 97378，实际程序 `/Applications/OpenCode.app/Contents/MacOS/OpenCode`，原生窗口 3724，坐标 `(224,95,1280,800)` pt。OpenDesk 2.0.1 主程序 PID 97410，实际路径为 `dist/OpenDesk.app/Contents/MacOS/opendesk`；同包的 `Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host` PID 97440 持有唯一栏窗口 3738。包内置脚本为 `Contents/Resources/AppMode/tools/prompt-shortcuts/tool.js`。[启动与运行日志](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/opendesk-default/opendesk.log#L10)确认 `MENU_FOLLOW`、选择的目标窗口与独立探针一致，合成库来自本试次的 `fixture-library/library.json`。

- 输入框在两次动作前后均为 `(424,464,872,45)` pt，同一 PID、窗口 ID 和 AX 输入框。菜单显示后立即读到栏 `(268,450,60,136)` pt，稳定后为 `(268,446,60,136)` pt；点按钮后仍在该稳定位置，相对窗口左上角 `(+44,+351)` pt。[菜单后位置](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/placement-after-menu.json) · [按钮后位置](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/placement-after-button.json)。
- 按钮框 `(277,533,42,42)` pt；实际点击中心 `(298,554)` pt。独立监听只记录一组发往 UI host 的鼠标按下和松开，随后是 OpenDesk 主程序发往 OpenCode 的两组 Unicode 键事件，负载长度为 20 和 14 个 UTF-16 码元，无回车且无事件丢失。[事件流](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/input-events.json) · [输入检查](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/checks.json)。
- 前四次草稿采样均呈空稿占位，AX 原始值为单个零宽空格 U+200B。点按钮后不裁剪或规范化读回值，34 个 UTF-16 码元逐个相等；输入框以外未见该合成文字。五次剪贴板变更计数均为 178，证明没有观察到剪贴板写入；计数无法审计是否读取。没有读取剪贴板内容。[逐字校验](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/draft-verification.json)。
- 三张原图均来自 ScreenCaptureKit 的单个真实屏幕区域。菜单后与按钮后截取同一矩形 `(224,95,1280,800)` pt。截图前后核对实际窗体与草稿，再人工看图确认浮栏、按钮与输入框同屏。原图无拼接。[菜单后采集回执](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/02-after-menu-screen.json) · [按钮后采集回执](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/03-after-button-screen.json)。

[签名包前](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/candidate-before.json)与[退出后](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/candidate-after.json)的指纹一致；主程序和 UI host CDHash 分别为 `800cc4da0f302c84d0a7051a15f15b6fc6573ece` 与 `6238a999863472413cfbdf2f731b580e7ad8f89d`，内置脚本 SHA-256 为 `e31dcf8c08676b7e65d6aa8e03596900ee4bd3cac192e40b50782c39087a22fb`。合成库哈希前后一致。单操作者执行；本轮自建进程退出，释放桌面锁，日常 Codex 及既有进程保留。[清理回执](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.lXl4v4fo/cleanup.txt)。

## 中间失败与适用范围

早期试次遇到初始草稿非空或画面遮挡，停在动作前。后续有两轮误沿用上轮合成库锁，已改用全新目录并只复制库文件。另一次[实际点击](../../.runtime/tests/configurable-tool-menu/opencode-menu-draft.HXDjS8gs/draft-verification.json)已逐字读回，但临时反馈窗拦住截图采集；这一轮保留为输入成功、截图不完整。最终试次先看实窗起点和菜单后截图，再各执行一次动作，未重放。

签名开发包在本轮 OpenCode 2.4.2 的空稿场景没有复现此前 2.2.7 的空稿问题，[历史实测](opendesk-configurable-tool-menu.md#2026-11-26旧粘贴路径与当前-unicode-键入对照)仍保留。当前结论不覆盖非空草稿、选区、失焦或其他应用。移动缩放、顶部拖动/保存/重启恢复、双窗口切换的间歇错位，以及 Codex、Claude Code 未测原因见[实窗跟随与拖动记录](opendesk-prompt-shortcuts-macos-window-followup.md)。本轮仅更新独立测试工具、质量记录和本地运行证据。
