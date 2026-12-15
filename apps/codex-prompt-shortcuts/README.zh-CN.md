# OpenDesk 提示词快捷栏

提示词快捷栏是独立安装的 OpenDesk Script App，产品要求支持 **macOS 和 Windows**。菜单启动加载已安装的脚本副本，仓库开发命令加载源码目录。应用版本和最低 Runtime 版本以对应载荷清单为准。 [源码清单](opendesk.app.json) · [版本记录与恢复](VERSIONS.zh-CN.md)

| 要做什么 | 从哪里开始 |
| --- | --- |
| 安装、运行与更新，查找或恢复自己的提示词和草稿 | [安装与数据说明](INSTALL.zh-CN.md) |
| 通过 CLI 或 MCP 批量编辑已打开的小应用 | [AI 批量编辑](AUTOMATION.zh-CN.md) |
| 核对 macOS 和 Windows 的共同产品行为 | [产品需求](docs/requirements.zh-CN.md) |
| 实现和排查安装、跟窗、复制与输入 | [技术方案](docs/continuous-write-design.zh-CN.md) |
| 执行用例、核对升级生效、判断能否发布 | [测试矩阵](docs/continuous-write-tests.zh-CN.md) · [发布验收](docs/continuous-write-release.zh-CN.md) |
| 维护入口、选窗、写入、布局、数据或打包，选择回归命令 | [维护指南](MAINTAINERS.zh-CN.md) |
| 恢复历史版本、定位 ZIP 与脚本哈希 | [版本记录与恢复](VERSIONS.zh-CN.md) |
| 查找国产代码或任务 Agent 的接入方式和实测状态 | [国产候选](TARGET-CANDIDATES.zh-CN.md) |
| 判断旧菜单、旧 ZIP、旧输入或浏览器方案的结论能用在哪个候选 | [历史候选与证据](docs/HISTORY.zh-CN.md) |

## 功能要求

- macOS 授权后，一次只跟随当前符合条件的原生窗口。Codex、Claude 桌面 Code 工作区与 OpenCode 提供草稿填写路径。当前 WorkBuddy 候选在「新建任务」草稿和剪贴板版本均符合条件时提供全文复制。用户可拖动浮栏，位置按应用保存。 [WorkBuddy 使用方法](MAINTAINERS.zh-CN.md#workbuddy-使用方法)
- 浮栏顶端的 OpenDesk 图标打开「提示词管理」。新建开发版库有「总结」「润色」「下一步」三条示例。在管理器中可以编辑、排序、启停和复制词条。macOS 默认开启窗口跟随与插入，系统辅助功能授权后即可使用。「设置」显示当前状态和授权操作，并可导入或导出词库备份。磁盘核对位于「设置 → 高级」。
- 已核验输入区的目标可填写当前草稿，成功时系统剪贴板保持原样。无法开始填写且满足回退条件时，快捷栏复制所选词条。仅复制目标的按钮显示「复制全文」。确认复制成功后显示「已复制，可手动粘贴」。 [核心功能](docs/requirements.zh-CN.md#本期核心功能)
- macOS 独立小应用在原提示词区域下方显示一条原生横线和一个麦克风按钮。数字是接收器内存中的缓存段数。完成一次本机授权后，点击麦克风即可复制全部原文，缓存仍可再次复制。由用户自行粘贴。接收器未连接、授权无效或缓存为空时按钮禁用。该布局需要 OpenDesk Runtime 2.6.0 或更新版本。[产品布局要求](docs/requirements.zh-CN.md#独立语音恢复工具) · [本机授权](../voice-input-receiver/CROSS-APP-VOICE-BUFFER-R2.zh-CN.md#一次性授权从仓库根macos)
- 在客服工作台或其他编辑器里，可以从管理器主动复制常用话术或提示词，再粘贴到当前回复框或文档。 [复制话术或提示词](docs/requirements.zh-CN.md#复制话术或提示词)
- 仓库另有旧 CLI 和试用 ZIP 供维护复现。`preview.js` 是无业务动作的组件外观演示。Browser 管理器有独立桥接入口，菜单安装包与仓库 App Mode 使用本地管理器。签名、公证的独立 Finder 发行仍是历史方案中的待验路线。 [维护入口](MAINTAINERS.zh-CN.md#入口与代码地图)

## 当前证据边界

macOS WorkBuddy 5.11.3 使用已安装的 OpenDesk Runtime 2.12.0 核验。各项实窗验收状态按版本记录。Windows 现有入口仍有启动阻塞。 [WorkBuddy 实窗记录](VERSIONS.zh-CN.md#0311-dev--2026-12-04) · [历史候选与证据](docs/HISTORY.zh-CN.md) · [平台实现及缺口](docs/continuous-write-design.zh-CN.md#平台实现及缺口)
