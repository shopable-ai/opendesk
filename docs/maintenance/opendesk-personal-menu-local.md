# macOS OpenDesk 个人菜单：配置、使用与回退

「设置 → 菜单配置…」入口暂时隐藏。在 macOS 上，可直接编辑 `~/.opendesk/apps/com.opendesk.desktop/menu.json` 来隐藏、排序和恢复菜单项。应用会在下次启动时读取配置。

## 菜单配置

1. 先启动一次支持个人菜单的 OpenDesk，让它建立数据目录。启动时没有 `menu.json` 会使用默认菜单，不会自动生成该文件。
2. 在 Finder 按 **⇧⌘G**（前往文件夹），粘贴 `~/.opendesk/apps/com.opendesk.desktop/`。用纯文本编辑器打开该目录中的 `menu.json`；首次配置时把下面整段存到这里，文件名必须是 `menu.json`（避免尾部附加 `.txt`）。用文本编辑保存为 UTF-8 纯文本。如果已有配置，先复制一份备份，再按需改两个列表。
3. 保存文件，从 OpenDesk 菜单选择「退出」，然后从「应用程序」重新打开 **OpenDesk**。关主窗口或再次点击应用图标不会重读菜单。

以下是可直接保存的完整文件。重开后「示例代码」隐藏；在「工具」组中依次是 **AI 助手 → 录制自动化**。

```json
{
  "schemaVersion": 2,
  "hiddenBuiltinItems": ["open-examples"],
  "builtinItemOrder": ["open-ai-assistant", "opendesk.recorder"]
}
```

- **隐藏或恢复一项：** 在 `hiddenBuiltinItems` 加入或移除该 ID。恢复示例代码时，把示例中的 `["open-examples"]` 改成 `[]`；已有的排序保持不变。
- **调整或恢复组内顺序：** 在 `builtinItemOrder` 列出同组 ID 的目标顺序。每组独立处理；只有列入的项目互换默认位置，没列入的项目留在原位。单项组列入排序也不会移动。暂不可用的项目不显示，仍可保留其 ID 供以后使用。排序先于隐藏，恢复一项会按保存的顺序显示。
- **恢复整个默认菜单：** 把原文件移出此目录作为备份，或把内容改成 `{"schemaVersion":2}`，再完整退出并重开。两个列表是可选的；省略或设为 `[]` 时，分别表示不隐藏或不改默认顺序。

v2 只接受 `schemaVersion` 和上述两个列表。字段名和 ID 区分大小写；列表必须是字符串数组，不能是 `null`。每个列表内不能有重复 ID，不接受未知 ID、固定项、条件项或子项 ID。文件必须是一个不超过 16 KiB 的 UTF-8 JSON 对象；不使用注释、尾逗号、重复字段或符号链接。隐藏只改显示，不会删除功能、权限、提示词或草稿。

### 文件有误或来自其他版本

- 启动提示会指出配置问题。此时整份配置不应用，菜单回到默认，原件保留。可根据提示修正 ID、字段或 JSON 语法，也可把原文件移走并重开。出现未来版本提示时，保留原件，使用支持该版本的 OpenDesk；路径是目录或符号链接时，移走该目录或链接本身，再重开。
- v1 的 shortcuts 和旧 v2 列表中的 opendesk.prompt-shortcuts 仍可读取。新版忽略这些退役偏好，继续应用其他项目，不会在启动时改写文件。主动保存后写入当前 v2 项。

### 默认顺序与合法 ID

| 默认显示位置 | 项目 | 稳定 ID | 可配置 |
| --- | --- | --- | --- |
| 固定入口 | 显示主窗口 | `opendesk.open` | 固定，永远在首项 |
| 安装 | 安装 Flow… | `opendesk.flow.install` | 隐藏 |
| 工具 1 | 录制自动化 | `opendesk.recorder` | 隐藏、组内排序 |
| 工具 2 | 提示词快捷栏 | `opendesk.prompt-shortcuts` | 隐藏、组内排序；仅限本机工具可用时 |
| 工具 2 | AI 助手 | `open-ai-assistant` | 隐藏、组内排序 |
| 计划 1 | 计划中心 | `open-scheduler-center` | 隐藏、组内排序 |
| 计划 2 | 新建计划 | `new-schedule` | 隐藏、组内排序 |
| 权限 | 系统权限 | `open-permissions` | 隐藏 |
| 开发者 | 开发者 | `opendesk.menu.developer` | 隐藏整个子菜单 |
| 开发者 › 运行 | 运行日志 | `open-runtime-log` | 单独隐藏 |
| 开发者 › 编写参考 1 | API 文档 | `open-api-docs` | 隐藏、组内排序 |
| 开发者 › 编写参考 2 | 示例代码 | `open-examples` | 隐藏、组内排序 |
| 设置 | [浏览器连接](../integrations/browser/desktop-browser-connection.zh-CN.md) | `opendesk.menu.browser` | 单独隐藏 |
| 设置 | 语言 | `opendesk.menu.language` | 固定，始终能从「设置」切换语言 |
| 帮助与服务 | 帮助与服务 | `opendesk.menu.help` | 隐藏整个子菜单 |
| 关于 | 关于 OpenDesk | `opendesk.about` | 隐藏 |
| 固定入口 | 退出 | `opendesk.quit` | 固定，永远在末项 |

「开发者」下的「API 文档」和「示例代码」可以互换位置。隐藏「开发者」时，菜单配置仍保留各子项的独立显隐与排序偏好。旧 v2 文件里的「系统权限」和「运行日志」顺序可以继续读取，两项分别显示在各自的菜单层级。空组不会留下多余的分隔线。

建议保留「系统权限」「运行日志」，以及管理文件授权时的「浏览器连接」。隐藏它们不会撤销既有授权，也不会停止产生日志。如需诊断或撤权，先从隐藏列表删除对应 ID 并重开；撤权入口位于「设置 → 浏览器连接」的文件授权列表。保留「开发者」时也能打开日志目录。无论如何配置，都能从 Finder 恢复文件，并从原生菜单退出。

| 子菜单 | 固定次序（显示名称与稳定 ID） |
| --- | --- |
| 设置 → 浏览器连接 | 打开连接状态与文件授权窗口 `opendesk.menu.browser`（macOS） |
| 开发者 | 运行日志、运行状态 `opendesk.status`、打开运行日志根目录 `opendesk.logs.open`、桌面测量 `opendesk.measurement`、打开 Inspector `opendesk.inspector.open`、API 文档、示例代码 |
| 设置 → 语言 | 自动匹配 `opendesk.locale.auto`、简体中文 `opendesk.locale.zh-CN`、English `opendesk.locale.en-US` |
| 帮助与服务 | OpenDesk 官网 `opendesk.home`；帮助 `opendesk.help`；定制 `opendesk.customize` |

### 在仍提供「菜单配置…」入口的版本中操作

从菜单栏打开「设置 → 菜单配置…」，可勾选项目、用 ↑／↓ 在组内调序或选择「恢复默认」。点「保存」写入同一个 `menu.json`（v1 会写成 v2），并立即刷新菜单。如果提示文件已保存但菜单未刷新，下次启动时会应用该布局。「配置文件…」可选择在默认文本编辑器中打开（没有文件时先创建默认模板），或在 Finder 中定位。损坏但可修复的普通文件，明确点「保存」才会被替换，原始内容另存为同目录的 `menu.json.invalid-*.backup`。对于未来版本或异常路径，请按上面的文件恢复步骤操作。

外部编辑后，请关闭并重新打开「菜单配置…」读取新文件。图形保存会检查打开窗口以来的文件变化；检测到冲突时会保留草稿并提示重开。请避免用两处编辑器同时保存。直接退出应用前，请先保存要保留的菜单布局。

## 日常使用

在 Finder 的「应用程序」双击 **OpenDesk**。安装提示词快捷栏 ZIP 后，从菜单栏的 **OpenDesk 图标 → 提示词快捷栏** 打开或唤回快捷栏。固定后入口在「录制自动化」下方。安装、更新和移除步骤见[快捷栏使用说明](../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md)。

## 升级和回退

macOS 官方 OpenDesk 桌面产品的构建产物为 `dist/OpenDesk.app`，固定安装在 `/Applications/OpenDesk.app`。包内显示名称仍为 **OpenDesk**，macOS Bundle ID 仍为 `com.opendesk.cli`，App Mode Manifest ID 仍为 `com.opendesk.desktop`。用 Finder 中的文件名或「显示简介」核对路径。

升级前，保存编辑并从菜单退出 OpenDesk。备份 `~/.opendesk/apps/com.opendesk.desktop/menu.json`（如果存在）以及[快捷栏安装说明列出的对应数据目录](../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md#已有提示词和草稿)。

从仓库根目录安装刚构建的官方包与每用户 CLI：

```bash
bash scripts/install_macos_app.sh
```

命令检查签名、应用身份和运行状态，将旧包和 CLI 的回退副本写入输出所指的 `.runtime/install/macos/upgrade.*/`，再将已验证的新包安装到 `/Applications/OpenDesk.app`。如果原先使用 `/Applications/OpenDesk Personal Menu.app`，核对它确属同一官方产品后会将它移出「应用程序」，并更新原有受管理的 CLI。对于活跃实例、签名不符的包或不受管理的同名 CLI，命令会停止。用户菜单配置、提示词、草稿和浏览器 Native Messaging 配对独立于应用包，安装命令不会修改它们。

如果使用 `DIST_DIR` 在单独目录构建了完整产品，从仓库根目录运行 `bash scripts/install_macos_app.sh --source "$PWD/.runtime/tests/macos-native-probe-system/product/OpenDesk.app"`，将示例路径替换成实际构建位置。安装后运行 `open /Applications/OpenDesk.app`，从系统路径启动。OpenDesk 2.18.0 起，「小应用 → 安装小应用」支持与 Runtime 同架构、声明了私有扩展的 ZIP。OpenDesk 2.19.0 起，在安装或替换的核对页选择「信任并安装」或「信任并替换」即可。经过核对的小应用可从菜单直接打开。升级前已安装、还没有信任记录的私有扩展包，请用可信 ZIP 核对并替换一次。 [离线 Demo 与安装验收](../../examples/app-mode/macos-native-probe/README.md#system-opendesk-menu)

没有源码仓库时，可在确认签名与身份后手动移动整个包。将同一身份的旧包移到「应用程序」之外作为备份，再把新包放到 `/Applications/OpenDesk.app`。双击新包，确认菜单和配置。已安装的本地应用登记独立保存在 `~/.opendesk/apps/com.opendesk.desktop/linked-apps/`，无需随产品更新重新添加。旧内置快捷栏的安装记录和数据不会自动移入新的脚本包。

要回退，保存工作并退出 OpenDesk，移出当前包，再将选定的上一版恢复到它原来的安装路径。若备份里有两个版本，只恢复一个。需要让 CLI 一起回退时，将同一备份中的 `opendesk-launcher` 恢复至原 `bin` 目录。应用包和用户数据分开保存。换包不需要删除配置、提示词或草稿，也无需重置 macOS 权限。若还要回退数据，先退出 OpenDesk 并备份当前数据，再按需恢复升级前的备份，避免覆盖升级后新写入的内容。

如果曾在旧仓库运行快捷栏，且库仍留在仓库的 `.runtime/`，安装版不会扫描仓库。备份并退出快捷栏后，按[快捷栏数据恢复说明](../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md#已有提示词和草稿)处理旧库及草稿。旧库和已使用的固定库同时存在时，应保留两边，避免手工覆盖。

## 早期本机开发版观察

以下观察记录的是此前的开发候选，不构成现行官方包的安装或发布验收：

> 个人菜单版经过本机开发签名，无需从源码目录或终端启动；它尚未通过正式发布验收。
>
> 本次安装没有修改权限；在本机当前权限下，菜单可用，已观察到跟随被系统拒绝。
