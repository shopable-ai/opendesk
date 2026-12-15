# 在 OpenDesk 中打开本地脚本或应用目录

本页第一节的命令使用已有 Runtime 入口。**「本地启动」菜单是拟议功能，当前版本还没有**；第二节描述菜单交付后的操作。各平台已验证到哪一步，见[验收记录](../quality/opendesk-local-script-launch-ui-acceptance.md)。

## 现在就能用的入口：从终端指定文件或目录

在自己选的位置放置脚本，例如「文稿」下的「OpenDesk 脚本」。单个脚本按作者说明放好 `.js` 或 `.mjs` 及它依赖的相邻文件。应用应解压到一个完整目录，打开该目录就能看到 `opendesk.app.json`；保留作者提供的 JavaScript 和资源，不要只取入口 JS 或把 ZIP 当应用目录。只运行来源可信且支持你所用平台的版本。

**macOS。** 使用已安装且和脚本兼容的 OpenDesk。以下示例假定 OpenDesk 位于「应用程序」，示例文件位于 `~/Documents/OpenDesk 脚本/示例.js`。终端可在任意目录；放在其他位置时替换对应路径，保留引号：

```bash
/Applications/OpenDesk.app/Contents/MacOS/opendesk -script "$HOME/Documents/OpenDesk 脚本/示例.js" -console-mode script
```

普通 App Mode 应用用 `-app`。例如将整个 [App Mode 最小示例](../../examples/app-mode/README.md)的 `basic` 目录复制为 `~/Documents/OpenDesk 脚本/示例应用/`，从任意终端目录运行：

```bash
/Applications/OpenDesk.app/Contents/MacOS/opendesk -app "$HOME/Documents/OpenDesk 脚本/示例应用" -console-mode script
```

**macOS 提示词快捷栏（开发候选，未完成实窗验收）。** 快捷栏还要求可信窗口与 `guardQuit`，当前日用安装未确认具备这些能力，不按上面的普通示例用它开快捷栏。维护者可按[快捷栏试用说明](../../apps/codex-prompt-shortcuts/MAINTAINERS.zh-CN.md#在仓库中开发)使用仓库现有 arm64 开发 Runtime 和配套 UI host，不需要替换日用安装。把快捷栏的完整目录放到 `~/Documents/OpenDesk 脚本/提示词快捷栏/`；在已有候选的仓库根目录运行下面的命令。候选只完成了构建和包校验，未确认当前外置目录能在隔离桌面启动：

```bash
./.runtime/tests/prompt-shortcuts-release/20261128-dev-candidate/dist/opendesk -app "$HOME/Documents/OpenDesk 脚本/提示词快捷栏" -console-mode script
```

外置入口的试用范围是管理提示词、显式复制和手动粘贴。若已启动，关闭管理器后从快捷栏自己的菜单重新打开；更新前从该菜单选择「退出提示词快捷栏」。

**Windows。** 保留 OpenDesk 便携发行目录及配套文件。例如把发行目录放在 `C:\OpenDesk`，在任意目录的 PowerShell 运行下行。按实际位置修改引号中的路径：

```powershell
& 'C:\OpenDesk\opendesk.exe' -script "$env:USERPROFILE\Documents\OpenDesk 脚本\示例.js" -console-mode script
```

测试应用启动可用随仓库提供的 [App Mode 最小示例](../../examples/app-mode/README.md)：把整个 `examples/app-mode/basic` 目录复制为 `OpenDesk 脚本\示例应用`，保持目录内的 Manifest 和资源完整，再运行：

```powershell
& 'C:\OpenDesk\opendesk.exe' -app "$env:USERPROFILE\Documents\OpenDesk 脚本\示例应用" -console-mode script
```

上面的绝对路径允许从任意终端目录发命令。用相对路径时，目标相对于执行命令时的终端当前目录。对依赖当前目录的第三方脚本，先按作者说明进入其工作目录。

提示词快捷栏要求支持 Windows。已知可信窗口依赖与后续能力工作见[平台实现及缺口](../../apps/codex-prompt-shortcuts/docs/continuous-write-design.zh-CN.md#平台实现及缺口)。 [Windows 快捷栏验收](../../apps/codex-prompt-shortcuts/docs/continuous-write-release.zh-CN.md#windows-验收)

## 交付菜单后：添加一次，以后点击运行

菜单随第一方产品发行。macOS 从 Finder 打开正式 `OpenDesk.app`；Windows 从完整便携发行目录双击 `opendesk-desktop.exe`，该目录还应带第一方默认 `app-mode` 产品包和配套 `ui-host`。只有同名 EXE 的通用 Runtime 可以使用上面的终端命令，但不会提供这个菜单。

1. **找到菜单。** macOS 在系统菜单栏点 OpenDesk 图标；Windows 从便携目录打开 `opendesk-desktop.exe`，再点通知区域的 OpenDesk 图标（若图标隐藏，先展开「显示隐藏的图标」）。选择 **本地启动 → 管理本地启动…**。
2. **添加或改指。** 新增时填写名称（例如「提示词快捷栏」）；改指时在列表选中原项目。选「脚本文件」或「应用目录」，点 **选取…**。脚本选文件；应用选包含 Manifest 的整个目录。核对显示的实际路径，点 **保存**。选取和保存不运行目标；取消选取保留原来的选择，取消编辑丢弃未保存更改。菜单不接受命令或相对路径。若后续版本提供拖放，它只相当于选取目标，仍需保存。
3. **运行。** 再次打开 **本地启动**，点刚保存的名称。重启主 OpenDesk 后入口仍在。目标移动、暂不可用或提示不兼容时，从管理窗口重新选取或移除该条。若提示「已保存，菜单未更新」，正常退出并重开主 OpenDesk。Windows 若提示「已保存，本地启动菜单暂不可用」，收起再展开托盘菜单重试；子菜单暂不可用时，**管理本地启动…** 在托盘菜单顶层。
4. **移除。** 在管理窗口选中条目，点 **移除** 后保存。只去掉菜单项，源文件、业务数据和已打开的窗口都保留。若还想删除源文件，先正常退出脚本应用，再用 Finder 或文件资源管理器自行移走它；把数据备份和脚本目录分开。

## 更新、回退和业务数据

1. **更新前先退出。** 保存工作，从目标应用自己的菜单退出；关闭窗口可能只是隐藏。普通脚本也应先确认本次运行已结束。在原路径之外分别保留旧文件或完整应用目录、业务数据备份。
2. **同路径替换。** 把新文件或完整新目录放回旧路径，目录内应仍直接有 `opendesk.app.json`。应用更新要保留作者声明的应用 ID；不要把新目录套在旧目录里面或把新资源零散覆盖到旧版。保持路径就不用重新添加菜单；若改变位置，按上节改指。打开后核对新版与现有数据。
3. **手动回退。** 先退出新版，再把新版写入的数据和草稿另存，然后将旧文件或旧目录放回原路径。旧版无法确认可读新版数据时，用升级前备份的副本试旧版，保留新版库，避免直接覆盖或合并。只有确认要恢复哪个数据快照后才替换业务数据；还原代码并不会还原业务数据。

| 数据 | 位置和保留规则 |
| --- | --- |
| 主 OpenDesk 的菜单入口 | 与脚本数据分开。拟议功能把引用保存在主 OpenDesk 用户数据中，默认在用户主目录 `.opendesk/apps/com.opendesk.desktop/` 下；改指或移除只改引用。 |
| macOS 提示词快捷栏外置开发版 | `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/`，含 `library.json` 和恢复草稿等。备份整个目录；Finder 开发验证包与外置脚本入口使用同一身份及数据目录，不要同时开。保留此数据目录即可保留该版本的本地数据；开发版不会自动导入旧菜单版或 ZIP 的库。旧 ZIP 在 `~/Library/Application Support/OpenDesk/codex-prompt-shortcuts/`，勿混用。 |
| Windows 最小 App Mode 示例 | 没有提示词库。快捷栏在 Windows 还未确定最终数据位置或迁移路径。 |
| 其他脚本和应用 | 以作者说明为准。菜单不会复制、迁移或删除业务数据；若作者把数据放在代码旁，整目录替换或手动删除会一并移走，请先单独备份。 |
