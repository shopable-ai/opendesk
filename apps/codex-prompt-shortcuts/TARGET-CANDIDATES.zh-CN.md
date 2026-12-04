# 提示词快捷栏国产候选

2026-12-04 核对官方产品页、使用文档和版本公告。候选覆盖可接收自然语言指令并执行多步编码或办公任务的 Agent。网页列区分厂商在线入口和由 CLI 启动的浏览器界面。

| 候选 | 网页 | 桌面 | IDE / 终端 | 本轮快捷栏状态 | 官方来源 |
| --- | --- | --- | --- | --- | --- |
| 腾讯 WorkBuddy | 腾讯云产品页提供「在线体验」入口，网页端任务能力本轮未核验。 | 办公任务工作台，提供 macOS Apple 芯片、Intel 和 Windows 安装包。 | 腾讯的编码入口见下一行。 | macOS Apple 芯片版 5.11.3 已支持窗口跟随。直接填写路径限定在「新建任务」草稿，实窗验收按版本记录。 | [实窗记录](VERSIONS.zh-CN.md#0311-dev--2026-12-04) · [腾讯云产品页](https://cloud.tencent.com/product/workbuddy) · [Mac 安装指南](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Installation-Mac-Guide) · [更新日志](https://www.codebuddy.cn/docs/workbuddy/Changelog) |
| 腾讯 CodeBuddy / WorkBuddy Code | 编码 CLI 提供 Web UI，例如以 `codebuddy --serve` 启动。 | 独立编码 IDE，标题栏可打开多任务工作台。 | VS Code、JetBrains 插件及 `codebuddy` 命令行。当前编码概述使用 WorkBuddy Code 名称。 | 未安装、未实测。 | [编码 IDE 概述](https://www.codebuddy.cn/docs/ide/User-guide/Overview) · [CLI Web UI](https://www.codebuddy.cn/docs/cli/web-ui) |
| 阿里云 Qoder CN（原通义灵码） | Qoder 网页版可在云端运行任务，也可连接已授权的桌面端。 | Qoder CN 独立桌面端用于委派任务，Qoder CN IDE 用于编辑和调试。 | Qoder CN IDE、JetBrains 插件、Qoder CN CLI。产品文档标明原 VS Code 插件已停止维护。 | 未安装、未实测。 | [桌面端概述](https://docs.qoder.cn/qoder/overview) · [IDE 概述](https://docs.qoder.cn/user-guide/what-is-qoder-cn) · [网页版云端任务](https://docs.qoder.cn/mobile/web/cloud-tasks) · [网页版远程控制](https://docs.qoder.cn/mobile/web/remote-control) · [CLI 云端模式](https://docs.qoder.cn/cli/cloud-mode) |
| TRAE 中国版 | `work.trae.cn` 提供云端任务环境。 | 当前 TRAE 桌面端提供 Agent 窗口和 IDE 窗口。 | 有 VS Code、JetBrains 插件。中国版文档所述 TRAE CLI 2.0 为本地终端 Agent，仅企业旗舰版套餐可用。 | 未安装、未实测。 | [TRAE 概览](https://docs.trae.cn/ide_what-is-trae-code) · [桌面与网页联动](https://docs.trae.cn/ide_trae-across-desktop-web-and-mobile) · [插件入门](https://docs.trae.cn/plugin_get-started-with-trae-plugin) · [CLI 2.0 概述](https://docs.trae.cn/cli_about-trae-code-cli-2) |
| 千问 Qwen Code | Web Shell 由 `qwen serve --open` 启动，官方示例使用本机回环地址。 | 独立 Qwen Code Desktop 提供 macOS、Windows 和 Linux 安装包。 | `qwen` 终端 Agent，VS Code 扩展标为 Beta，JetBrains 可通过 ACP 接入。 | 未安装、未实测。 | [Qwen Code 概述](https://qwenlm.github.io/qwen-code-docs/zh/users/overview/) · [桌面端和 Web Shell](https://qwenlm.github.io/qwen-code-docs/zh/blog/quickstart/web-shell-and-desktop/) · [JetBrains 集成](https://qwenlm.github.io/qwen-code-docs/zh/users/integration-jetbrains/) |

Qoder CN IDE 的旧 Quest 窗口已下线，相关桌面任务入口为独立 Qoder CN。官方公告称 QoderWork CN 将于 2027-09-05 停止运营。TRAE 以 TraeCode 与 TraeWork 融合后的中国版文档为准。 [Qoder Quest 公告](https://docs.qoder.cn/product-overview/quest-retirement-notice) · [Qoder CN 下载公告](https://qoder.com.cn/download?product=new-qoder) · [TRAE 融合公告](https://docs.trae.cn/ide_traework-to-traecode-data-migration)

官方资料仅用于确认产品入口。窗口身份、页面范围、输入定位、焦点与结果读回均需在对应目标上实测后才能填写适配结论。
