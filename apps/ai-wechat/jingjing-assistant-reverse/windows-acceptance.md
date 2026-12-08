# 京京助手 Windows 运行与交付验收

**目标状态为离线交付已准备，Windows 待实测。** 本轮核对固定样本中的第一方归档，并准备可拷到 Windows x64 的离线控制台。现场验收核对实际加载的 Python 和 `app.py`、控制台访问及正常退出。真实渠道按需选测，安装包和模型另行验收。 [静态目标](GOAL.md) · [J01–J06 结果](README.md#j01j06-验收)

## 源码覆盖与直跑交付

- 固定样本 SHA-256 为 `e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0`，7,317 条 ZIP 记录通过 CRC 验证。运行时目录以外的 19 份文件含 15 份归档原始文件、Logo 和图标、原配置、独立微信安装程序。15 份归档逐字节一致，包含 8 个 Python 模块、控制台页面及内嵌 JS、启动脚本、README 和依赖清单。样本的原配置仅记录哈希，交付使用全新空白配置。 [归档核验](../../../.runtime/analysis/jingjing-windows/evidence/archive.txt) · [样本和资源清单](../../../.runtime/analysis/jingjing-windows/console/archive-input.json)
- 原安装器沿用 WinForms 托管 IL 和已有静态结论。WeChatFerry 归因沿用已核验的 39.6.0.0 wheel；原生组件和封闭客户端的源码状态沿用既有记录。 [安装器静态说明](installer-and-console.md) · [WeChatFerry 证据](wechatferry.md)
- 离线运行目录使用原始 `app.py`、`index.html`、样本 Logo 和图标，配套 Python.org CPython 3.12.10 x64 嵌入发行版及 8 个带 SHA-256 的固定 wheel。入口适配器只加载 Flask 应用，以本地停用适配器提供渠道状态。四个真实渠道、模型、回调及自动启动均停用。用于样本分析的业务归档保持原样。 [依赖锁定](windows-console/dependencies.json) · [入口适配](windows-console/launch.py) · [输出清单](../../../.runtime/analysis/jingjing-windows/console/console-manifest.json)
- macOS CPython 3.12.12 再次通过全部 41 项合成用例。交付目录的 macOS 冒烟核对了实际加载的应用哈希、页面、Logo、空白配置、四个停用渠道、知识库重启保留、正常退出和端口释放。 [离线用例日志](../../../.runtime/analysis/jingjing-windows/evidence/offline-tests.txt) · [控制台冒烟](../../../.runtime/analysis/jingjing-windows/evidence/console-macos.txt)

## 接续检查点

- Windows x64 从[控制台现场起点](#控制台现场起点)接续。先核对运行目录与启动证据，再验证控制台访问和退出。W02 的完整运行时依赖、W03 的 WebView 及 W04–W08 留待相应专项。 [验收矩阵](#windows-验收矩阵)
- 以[样本记录](README.md#归档来源)和[源码哈希清单](source-manifest.json)识别输入。样本及归档哈希一致时，直接沿用 J01–J06、原始 IL 和原生桥归因。W02 仍须在 Windows 上执行目标平台回归。只有样本、代码或依赖发生变化时，才重新核对受影响的结论。 [原始 IL](installer/outer.raw.il) · [原生桥归因](wechatferry.md)
- 自研实现直接使用已归档的会话身份、游标、去重和发送结果契约。防误发修复优先复核目标会话身份、统一去重文本口径，并对结果未知的发送先核对回显。对照既有合成用例做回归，再做 Windows 实测。 [自研接口与状态](adapter-contract.md#自研适配器建议) · [屏幕模式反例](screen-mode.md#单文件运行结果)
- 本次交接基线为 `e95a42addaebca7d95b405655fedd870c443caa0`。成果目录当前保存在本地工作区，未提交或推送。持久结论和复查命令保存在本目录，`.runtime/` 内日志是可清理的本机证据。

## 现有归档能做什么

- `source/` 是业务 Python、页面和启动脚本。8 个模块已在 macOS 的 CPython 3.12.12 完成字节码编译，41 项离线测试再次通过。Windows 源码运行方式是由 Python 启动 `app.py`。启动脚本要求同目录的 `python\python.exe`；控制台完整显示还用到 `logo.png`，设置接口需要可读取的 `settings.json`。这些文件没有包含在第一方源码归档中。 [编译与测试证据](../../../.runtime/analysis/jingjing-2026-12-07/windows-goal-macos-python312.txt) · [BAT](source/start.bat#L7) · [资源路由](source/app.py#L88) · [设置读取](source/app.py#L36)
- 已核对的原安装包携带 x64 CPython 3.12.14、x86 WeChatFerry 39.6.0.0 原生桥和 Windows 依赖。这是原样本渠道分析的版本基线。普通模式所需的客户端版本和桥的实际兼容性仍需实测。`requirements.txt` 多项未锁版本，单独安装该文件无法证明复现了随包环境。 [依赖清单](source/requirements.txt) · [桥接与位数](wechatferry.md)
- 现有 Windows `.exe` 是原安装样本。在归档与原始 ZIP 中没有找到外层安装器的 C# 工程或构建配置，现有产物是托管 IL。若需要交付自有 `.exe`，须先明确构建入口并产生新包，再用 W08 验收。 [安装与启动链](installer-and-console.md) · [外层 IL](installer/outer.raw.il)

## Windows 验收矩阵

本轮控制台运行验收使用 W01 与 W03 中的实际入口、访问及退出证据。下表同时保留原样本和完整运行环境的后续专项条件。

| 编号 | 测试 | 必须满足的通过条件 | 当前状态 |
| --- | --- | --- | --- |
| W01 | 产物与环境 | 核对当前源码哈希和选用样本或构建产物的 SHA-256。记录 Windows 版本和架构、Python 版本和位数、加载路径、关键依赖版本、微信客户端版本、WCF 原生文件哈希。运行目录使用独立的空白测试配置和状态。 | 样本、运行目录、PE x64 和输出哈希已在 macOS 核对。Windows 待实测。 |
| W02 | 编译、依赖与回归 | 在同一 Windows 环境编译 8 个 Python 文件，页面 JS 语法通过，41 项离线用例全部通过。以实际启动解释器导入四个渠道所需模块，验证 Win32 Python 扩展加载及 RapidOCR 初始化。WCF 原生进程由 W04 验证。记录缺失 DLL、模块与退出状态。 | macOS 预检及 41 项合成用例通过。Windows 待实测。 |
| W03 | 控制台与实际入口 | 先探测测试进程的监听地址和 PID。用选定入口启动，控制台、Logo、渠道状态、配置和知识库路由符合预期，临时知识条目可写入、重启读取、删除。真实窗口截图显示页签和四张渠道卡可用。分别记录浏览器主入口与 `desktop_app.py` 的 WebView 结果，关闭后核对进程和端口。 | macOS HTTP 冒烟通过。Windows 待实测。 |
| W04 | 普通微信 | 仅用测试账号与指定测试联系人。新建游标时 0 次历史发送，投递唯一新文本后对方仅收到 1 条且目标正确。重启从保存游标续读，自己发言、非文本和不满足群条件各 0 次发送。模拟模型或发送失败，核对日志、游标和独立的对话记录；失败不得统计为送达。 | 待测。J02 已复现发送状态码被忽略。 |
| W05 | 屏幕模式 | 用测试账号验证未读优先、目标会话、300 秒巡检、60 秒冷却、重复文本及语音和图片的上下文来源。保留实际聊天窗口证据，校对每次目标和对端回显。缺窗口、无法置前、页眉身份不符、同名歧义及结果未知时须按防误发要求处理，错误会话与自动补发各 0 次。 | 待测。原样源码已复现同类别错会话仍尝试发送和带 @ 群消息可重发；现有版本无需现场重现即可列为防误发未通过。 |
| W06 | QQ 与企业微信 | QQ 在已记录版本的测试 OneBot 上私聊一次成功、群消息和无效事件 0 次发送，并记录重复投递与接口拒绝的实际结果。企业微信在测试租户核验签名和解密，首拉 0 次历史发送，之后一条新文本向正确客服账号和联系人发送一次。拉取失败保留游标，发送失败需留有独立的结果记录。 | 待测。J05 只覆盖合成事件、签名和替身接口。 |
| W07 | 模型与异常 | 先用合成请求复核历史顺序、会话隔离、空回复、超时和错误响应。真实兼容性单独使用测试凭据、测试文本及合成图片，记录实际配置的文本和视觉模型及结果。空回复、模型异常或视觉不支持时，记录实际降级及发送次数。 | 待测。真实模型兼容性尚未知。 |
| W08 | 安装包 | 选择原安装样本或自有新包，分别记录包哈希。用测试账户完成全新安装及带合成 `settings.json`、游标、知识和记忆数据的覆盖安装。核对数据保留、快捷方式指向、实际启动文件及失败路径的现场结果。自有新包还需记录构建命令和可复现输入。 | 有安装包交付时必测。当前未做 Windows 安装，也没有自有构建产物。 |

W01–W03 全部有 Windows 实测证据后，可声明归档源码在该环境可以启动。W04–W07 各自签收后，才可声明对应功能已完成 Windows 验收。W08 单独决定指定安装程序是否可交付。对端消息记录、以及测试过程中触发的每次发送调用，均应写明渠道、会话和次数。仅看到应用日志、界面提示或发送返回码时，结果登记为尝试或渠道响应。

## 控制台现场起点

运行目录位于仓库 `.runtime/analysis/jingjing-windows/console/`。从仓库根目录可用 Python 3.11 或更新版本复现，首次准备使用 Python.org 和 PyPI 下载依赖，后续复用经 SHA-256 核验的本地下载缓存。需要重做时可加 `--output-name console-recheck` 生成独立副本。

~~~sh
python3 -B apps/ai-wechat/jingjing-assistant-reverse/windows-console/prepare.py
~~~

将整个 `console` 目录复制到 Windows x64。用 PowerShell 进入该目录，执行一条命令。

~~~powershell
.\start-console.cmd
~~~

用浏览器打开终端打印的 `http://127.0.0.1:<端口>`。留存启动 JSON 和控制台截图。核对 Python 路径指向此次目录的 `python\python.exe`，`app.py` 路径指向同一目录中的归档副本，SHA-256 为 `1f8f256bfa61d4e9ee23a49a5375999e7236e7f2181e2b11d38f5aaa4b477b5d`。按 Ctrl+C。如终端询问是否终止批处理，确认终止。核对记录的 PID 已退出且端口已释放。渠道卡应保持未启动。如需验收具体真实渠道，在独立测试环境用受控账号核对一条消息，并以指定对端的会话记录确认送达。
