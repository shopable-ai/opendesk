# OpenDesk 本地脚本启动：菜单最小方案

2026-11-29 · 设计交付，未实现、未运行桌面。范围为 macOS 和 Windows，首例为外置「提示词快捷栏」。参见[中文操作说明](../maintenance/opendesk-local-script-launch.zh-CN.md)和[双平台验收与评审](../quality/opendesk-local-script-launch-ui-acceptance.md)。

## 现有入口能做什么

只读核对时为 `master` / `ada827ed`，工作区包含并行未提交修改；以下源码结论针对当前工作区。构建产物与实窗证据分别核对。

| 入口 | 当前源码或接口合同 | 是否满足原位置点击启动 |
| --- | --- | --- |
| [菜单配置](opendesk-menu-settings-module.md) | [布局和配置](../../pkg/appshell/product_menu_config.go)保存内置项目的可见性和顺序；[正式编辑入口](../../cmd/opendesk/app_personal_menu.go)只在符合条件的 macOS 产品构建启用。JS 面板候选仍未接管正式入口。 | 不接受可执行目标；不可通过编辑 `menu.json` 登记脚本或应用目录。 |
| [Flow Runner](../../apps/opendesk/flow-runner/README.md) | 扫描一个 [Runnable Root](../../apps/opendesk/flow-runner.js) 和安装目录。产品菜单「安装 Flow…」和文件拖放走 [Flow 安装服务](../api/app-shell.md#opendesk-flow-文件入口)；[裸 JS 导入](../../pkg/flowinstall/local.go)按内容摘要安装副本，随后从 Runner 运行。归档的 `script-runner-v1` 没有接入产品。 | 适合 Runner 自有目录或已安装 Flow。没有任意原路径菜单收藏，且不支持以 App Mode 打开一个相邻资源完整的目录。 |
| [Runtime 命令](../api/app-shell.md) | [CLI 分派](../../cmd/opendesk/main.go)支持 `-script <文件>`；[App Mode](../../cmd/opendesk/app_mode.go)通过 `-app <目录>` 校验 Manifest，然后按应用身份处理单实例并执行入口。显式参数不触发默认产品包的无参数启动。 | 两种执行都已具备，缺少保存引用和菜单派发。 |

[快捷栏用法](../../examples/custom-ui/codex-prompt-shortcuts/INSTALL.zh-CN.md)描述的是整个外置目录。当前源码的 [Manifest](../../examples/custom-ui/codex-prompt-shortcuts/opendesk.app.json)与[入口](../../examples/custom-ui/codex-prompt-shortcuts/app-mode.js)明确声明开发身份、单实例和 `guardQuit` 要求；其他 JS 与界面资源由目录携带。macOS 既有 arm64 候选有构建、包结构及静态检查记录；旧内置菜单的实窗记录不覆盖外置目录。Windows 最小 App Mode 启动只有前次观察，未找到原始回执；可追溯的 Windows CI 窗口运行记录走的是普通脚本。当前快捷栏依赖的可信窗口仍限 macOS，详见验收表。

## 要改的只有本地引用和菜单派发

在第一方 OpenDesk 原生菜单增加固定的 **本地启动** 子菜单，包含已保存项目和 **管理本地启动…**。管理窗口只需列表、名称、类型、只读路径、**选取…**、**保存**、**移除**和**取消**；可新增或修改同一条。类型为「脚本文件」（普通 `.js` / `.mjs`）或「应用目录」（根目录中有 `opendesk.app.json`）。点原生菜单叶子才会启动；选取、改名称/路径、保存、重启和可选拖放均不启动。首版不设「试运行」按钮。拖放可以晚做，仅在管理窗口代填路径，走同一校验和保存流程；原有 Flow 拖放不变。

- **宿主入口。** 在 [App Mode 初始化](../../cmd/opendesk/app_mode.go)核实第一方条件后，给当前原生 Shell 注册本地管理和启动处理器。它在 [Shell 原生菜单分发](../../pkg/appshell/shell.go)中先于内置动作和 Manifest 动作查找，按本次渲染带回的宿主令牌处理一次；没有相应原生菜单实例或失效的令牌即丢弃，不转成 JS 事件。公共 `automation.app`、Manifest、网页桥和 Flow 没有这条启动入口。两平台共用保存、校验和动作；macOS 复用 [NSOpenPanel](../../pkg/appshell/native_darwin.m) 模式，Windows 补文件和文件夹原生选择器（如 `IFileOpenDialog`）。现有菜单配置窗口及 JS 候选不迁移。
- **持久化。** 复用[产品数据根](../../pkg/appdata/root.go)，独立记录一份内部 `local-launches.json`，每条为 `id/name/kind/path`；ID 在重命名、改指时保持。默认位于用户主目录的 `.opendesk/apps/com.opendesk.desktop/`，随产品实际生效的 `OPENDESK_APP_DATA_DIR` 隔离。首版只由管理窗口写，不对外承诺手改格式。串行保存，使用同目录临时文件和平台替换，成功后交给原生菜单更新。配置无法读取时保留原文件并提示，固定管理入口与其他已有项照常工作；磁盘没写入就保留草稿和原菜单。移除只删配置记录，不动源文件、数据或正在运行的目标。
- **刷新和派发。** 复用 [Go 菜单投影](../../pkg/appshell/product_menu.go)和原生回调。每次渲染从同一份不可变记录生成标签和动作映射；原生令牌在该次渲染内指向具体记录，不能再用稳定 ID 去查正在变化的列表。旧菜单若仍在显示，选中它只会按旧快照派发；等该菜单退出使用且回调结束，再释放映射。刷新与语言、内置布局、运行时菜单状态串行合成；固定子菜单不参加内置项排序。macOS 用 [AppKit 整菜单替换](../../pkg/appshell/native_darwin.go)，替换失败保留旧菜单及旧映射，提示「已保存，菜单未更新」，退出重开从磁盘恢复。Windows 保存后只发布快照，下次从 [Win32 托盘](../../pkg/appshell/native_windows.go)打开时，把同一份映射留到 `TrackPopupMenu` 返回。若快照发布失败，保持已发布版本并提示退出重开；若快照已发布但下次本地子菜单创建失败，舍弃未完整创建的子菜单与令牌，保留既有产品菜单，把 **管理本地启动…** 临时放在托盘菜单顶层，提示「已保存，本地启动菜单暂不可用」，收起再展开可重建。在任一平台都不重试启动目标。

## 第一方产品与 Runtime 核验

只为无用户参数时自动发现的第一方默认 App Mode 启用，显式 `-app`（即使 ID 相同）、纯 Runtime、衍生 App Builder 包及不匹配的构件均不启用。要求进程的规范化可执行路径和实际 App Mode 根对应[正式布局](app-mode-desktop-launch.md)，且产品身份为 `com.opendesk.desktop`。布局与 ID 都只是必要条件，还要通过平台核验：

- **macOS：** 复用 [第一方菜单门槛和构建标记](../../cmd/opendesk/app_personal_menu.go)，包括对内置根与衍生构建回执的检查。Runtime 必须是该 bundle 的 `Contents/MacOS/opendesk`；用现有[签名身份的指定要求](../../scripts/macos_signing.sh)核验该 bundle 与受签名保护的 `Resources/AppMode`。内部验收若用开发签名，使用对应的明确开发签名要求；通用或仅同名签名不启用。
- **Windows：** [正式便携构建](../../scripts/build_windows_distribution.ps1)在从仓库 `apps/opendesk` 路径 staging 第一方应用时，在 GUI 入口 `opendesk-desktop.exe` 内写入正式构建标记与该次已 staging 的 `app-mode` 内容摘要。现有 [Windows Core 构建](../../.github/workflows/windows-core.yml)的 `-AppModePackage apps/opendesk` 属于这条路径；没有默认包、传入其他包，或构建控制台入口时均不写入标记。摘要覆盖完整资源闭包，以固定顺序对相对路径和文件字节作确定性计算；校验时拒绝链接或目录重定向，内容缺失、增加或不符均不启用。[App Builder](../../internal/appbuilder/appbuilder.go)会复制模板 EXE，即使它继承了标记且产品资源逐字节相同，只要 EXE 所在目录有 `app-build-provenance.json`，菜单也不启用；检查回执失败时同样不启用，只有明确不存在才继续。回执只用于排除派生包，普通 Manifest ID、文件名和可编辑 provenance 都不能证明第一方身份。进程从自己的 GUI 入口解析出同一路径供启动，并在启动前确认磁盘上仍是当次已核实的映像（文件身份和摘要）；若发行被移动、替换或路径改指，提示从正确发行重新打开。该门槛区分正常发行与衍生流程，面向公众的 Windows 发行签名资格按既有发布流程单独判断。

## 路径与启动规则

1. 选择器交给宿主本机完整绝对路径：macOS 从 `/` 开始，Windows 从盘符和根目录开始（如 `D:\脚本\示例.js`）。首版菜单不接受相对路径、Windows 盘符相对路径（如 `D:示例.js`）或当前盘的根相对路径、URL 或网络路径；不解析 `~`、环境变量、快捷方式或附加参数。Windows 需同时排除设备名空间和映射网络驱动器。保留路径中的空格和中文，不做命令转义或自动猜测。保存时解析文件系统链接到实际本机绝对路径，在管理窗口明确显示并保存实际路径；随后如果原位置被改成链接或被重定向到不同位置，点击时提示重新选取。记录路径，不固定文件 ID 或内容摘要，所以同路径的真实文件或目录可整体更新。
2. 保存和每次点击分别验证：文件为可读普通 JS 文件；应用为可读目录，复用 [App Package 静态校验](../../pkg/appshell/validation.go)校验根目录、入口、已声明资源和 Runtime 版本，并拒绝把第一方产品身份登记为外置应用。保存只读目标；点击发现不符时给出「找不到目标」「无法读取」「应用目录无效或 Runtime 不兼容」等反馈，提供回到管理窗口改指或移除的办法。没有缓存副本或自动搜索，保留失效记录直到用户处理。静态校验不保证脚本能运行，也不代表已授予系统权限。
3. 由产品取得并核实自身的 Runtime 绝对可执行路径：macOS 使用当前第一方产品 bundle 的 `Contents/MacOS/opendesk`，Windows 使用同一已核实发行目录的 `opendesk-desktop.exe`（GUI 入口）。解析失败即提示，禁止退到 PATH 或使用目标目录的同名二进制。以原生进程接口直接传入参数数组 `["-script", absoluteFile, "-console-mode", "script"]` 或 `["-app", absoluteDirectory, "-console-mode", "script"]`；不经过 shell、打开文件关联或执行系统命令。子进程工作目录固定为脚本父目录或应用根目录；以绝对路径定位目标，不随 GUI 启动目录变化。子进程保留必要的登录用户环境和 Runtime 自己的目标目录配置加载；不把产品专用的数据根覆盖、Runner 目录覆盖、宿主或调试参数、桥接凭据或产品 JS 运行环境传给目标。外置应用按作者声明的数据目录工作。
4. 一次原生菜单选中只投递一次 `Start`；取消、重复回调或启动错误均不自动重试。已受理的启动交给现有 Runtime，不绑定到管理窗或菜单打开会话。App Mode 是否唤回已有实例由 Manifest 管理（快捷栏为单实例）；普通脚本再次主动点按遵循[同文件执行替换语义](../../cmd/opendesk/script_instance.go)。按进程结果区分「已请求启动」与实际运行；异步回收子进程，非零退出或无法创建进程有可见反馈，保留有限诊断，不把启动系统调用成功、进程短时存在或单实例转交后的退出误称为窗口就绪。退出码为零的短脚本可能无窗口，按该脚本的预期结果判断。

命令行仍可使用相对目标：基准是执行命令时的终端当前目录，见[启动合同](app-mode-desktop-launch.md)。需要从任意目录发命令时给绝对目标。应用资源由 Manifest 相对于应用根的位置解析；第三方脚本可用 `Execution.scriptDir` 查找同发资源。菜单不保存命令行，也不继承调用者的当前目录来定位目标。

第三方维护自己的 JS、Manifest 和资源，只需说明支持平台、最低 Runtime 和实际能力、数据位置、升级回退兼容性；保留应用 ID 和单实例设置以便同路径升级。无新包格式、自动安装目录、自动或托管更新、市场或 Linux；旧 `.odapp` 安装器只作历史参考。通用系统命令若以后有明确场景（如运行一份不由 OpenDesk 提供的 Windows 备份程序），单独设计可执行文件、参数和权限边界，不复用本地启动类型，也不将它做成通用 shell 字段。
