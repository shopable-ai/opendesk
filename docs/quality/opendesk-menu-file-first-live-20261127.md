# OpenDesk macOS 菜单配置文件优先：原生验收（2026-11-27）

日常从 [菜单配置文件指南](../maintenance/opendesk-personal-menu-local.md) 开始。直接编辑 `~/.opendesk/apps/com.opendesk.desktop/menu.json`，原生菜单选「退出」后重开 OpenDesk 即生效。指南包含可复制的完整 v2 文件、默认顺序、ID、不可用项目、v1 兼容和回退方法；[仓库快速开始](../../README.md) 链接该指南，[架构说明](../architecture/opendesk-configurable-tool-menu.md) 记录同一优先级。当前运行时已经支持所需行为，本轮未改动原生菜单、配置解析或图形面板实现。

`{"schemaVersion":2,"hiddenBuiltinItems":["open-examples"],"builtinItemOrder":["open-ai-assistant","opendesk.recorder","opendesk.prompt-shortcuts"]}` 只隐藏「示例代码」，并将工具组排为「AI 助手 → 录制自动化 → 提示词快捷栏」。从隐藏数组删掉单项 ID，再重开可恢复该项；将文件移到别处保存或改成 `{"schemaVersion":2}` 再重开，恢复全部默认。无文件也用默认，启动不生成文件。「菜单配置…」保留为辅助编辑和恢复入口；保存共用该文件，坏文件未被主动保存或移动前原件保留。

可隐藏的 14 个根项：安装 Flow、录制自动化、提示词快捷栏、AI 助手、计划中心、新建计划、系统权限、运行日志、示例代码、API 文档、开发者、浏览器连接、帮助与服务、关于 OpenDesk。仅工具、计划、权限与日志、资源四组支持组内排序，未列项保留默认槽位；子项顺序固定。显示主窗口、语言、菜单配置、退出固定，恢复推广仍由产品状态决定。隐藏不会撤权；如需排障或撤权，从隐藏列表删掉相应 ID 后重开，浏览器授权仍可由「浏览器连接 → 撤销浏览器文件授权…」管理。

| 验收层 | 本轮证据 |
| --- | --- |
| 代码与文档 | 文档引导直接编辑；复用通过签名核对的现有运行时。`git diff --check`、`go vet` 通过。`pkg/appdata`、`pkg/appshell`、`cmd/opendesk` 首轮有本地化勾选时序和 Marketplace 临时路径测试失败，定向重跑通过，使用本轮隔离 TMPDIR 的完整三包重跑通过。 |
| 实际加载 | 固定开发包 `menu-panel-dev/dist/OpenDesk.app` 2.0.1，Bundle ID `com.opendesk.cli`；主程序 CDHash `317ff68796993f247adec713c6762c603e749df2`，UI host CDHash `cca475cb655ccd2702cf9517f073451ee164b802`。前后包指纹相同，均匹配上次冻结的同签名包；记录逐场景 PID、host 父进程、二进制路径、包内脚本及隔离配置根。 |
| 视觉 | 使用真实窗口截图确认中文常见诊断、英文编辑草稿和恢复后的快捷栏；未知 ID 的长提示在面板中有裁切。补验直接截取隐藏与单项恢复后的两个原生弹出菜单；图像完整、分隔线无多余空组、固定恢复入口可见，且与同一次 AX 行顺序一致。仅确认当前显示环境。 |
| 功能 | 20 个中文场景的原生根菜单顺序和分隔线逐项匹配，其中 19 个有原生退出回执。无文件和明确默认、原样示例、跨组输入、缺省槽位、单项恢复、空组、条件项、v1 和 8 类异常文件均覆盖。异常配置回退到默认，原件保留，菜单配置与退出仍可达。恢复快捷栏后实际调用一次，在隔离 OpenCode 窗口上打开；未提交提示词或草稿，剪贴板计数不变。首轮快捷栏后的 Quit 无成功回执；另一次同签名包补验重走隐藏、原生退出、编辑文件恢复、重开、原生单击快捷栏和同次原生退出，取得主进程与 UI host 退出回执。英文补验两次原生 Quit，第一次存在未保存的菜单布局草稿；重开后菜单和文件均与原样示例一致。 |
| 次要图形流程 | 另一次运行的相同签名包有图形保存与重开、v1 迁移、坏文件修复及备份、写入失败保留原文件和草稿、检测外部改写后拒绝覆盖的凭据；该凭据与本轮直接文件实测分开归档。 |

实测只用隔离的 HOME、配置和快捷栏库。没有修改正常用户文件、现有安装或无关进程，也未创建或切换分支、提交或推送；`master`、`HEAD` 和本地 `origin/master` 均为 `ada827ed7ad538968f6971570ce7f2c1a571d477`。本轮拥有的桌面锁和短路径链接均已释放。

两位独立解决方案专家校验了同一份第二轮候选。首轮 96 / 95 未达双评门槛；补齐两张原生菜单图和同次运行的退出回执后，两位复评均达标。两轮评分分别归档，第二轮没有变更原生包或配置指南。

| 独立复评 | 配置能力 | 操作与可达性 | 兼容与持久化 | 恢复与容错 | 实窗证据 | 总分 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Bernoulli](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/reviews/03-bernoulli-r2.md) | 20 | 19 | 20 | 18 | 20 | 97 |
| [Lovelace](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/reviews/04-lovelace-r2.md) | 20 | 19 | 20 | 18 | 19 | 96 |

首轮：[Bernoulli 96](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/reviews/01-bernoulli.md)、[Lovelace 95](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/reviews/02-lovelace.md)。

证据索引：

- [第二轮冻结说明](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/REVIEW.md)；[720 项 SHA-256 清单](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2.sha256)，清单 SHA-256：`1b2e1705bcc4aaa47e8cee73ecdb3ccc2fd0b81e916ded8afa9c77dbac928888`。
- [直接编辑和容错矩阵](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/PRIMARY.md)；[英文草稿实窗](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/evidence/english-unsaved/draft.png)；[原生菜单截图与退出补验](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/supplement/SUPPLEMENT.md)。
- [同一签名包的图形保存与失败处理](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/prior-same-bundle/EVIDENCE.md)；[隔离 TMPDIR 的 Go 重跑](../../.runtime/tests/configurable-tool-menu/menu-file-first.Hzp8Rdpy/frozen-r2/checks/go-isolated-tmp.log)。

未验证：Finder 和默认文本编辑器的实际交接、其他显示尺寸和缩放、最后一次文件比对到发布之间的进程间竞争。配置面板可读的常见错误已实测，长白名单会裁切，完整列表在日志和文件指南。正式发行、安装升级以及快捷栏独立跨目标矩阵延期。
