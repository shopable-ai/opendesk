# 京京助手安装器与控制台静态说明

J01 的安装器和控制台部分已完成静态核对。安装时设定的默认调用链为 `JJSetup.Program.Main` → `启动京京助手.vbs` → `启动服务.bat` → 随包 `python\python.exe` 执行 `app.py`。VBS 探测到 8000 端口已有监听时跳过启动服务，直接请求打开控制台页面。[安装器启动点](installer/outer.raw.il#L1835) · [VBS L23](source/启动京京助手.vbs#L23) · [BAT L2](source/启动服务.bat#L2) · [Flask 入口 L313](source/app.py#L313)

## 证据与行号

- 样本 SHA-256 采用既有记录 `e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0`。本次只读比较确认 `outer.pe` 的 13,312 字节与样本同长前缀逐字节一致。外层为 PE32 / .NET WinForms，程序集 `stub` 的版本为 `0.0.0.0`，业务版本仍未知。[样本与初查](README.md) · [外层 PE 元数据](../../../.runtime/analysis/jingjing-setup-check/outer-pe-metadata.txt) · [程序集 IL L41](installer/outer.raw.il#L41)
- [外层 IL](installer/outer.raw.il) 的引用沿用[已有反汇编](../../../.runtime/analysis/jingjing-setup-check/outer.raw.il)的文本行号。原件共 1,865 行，SHA-256 为 `26652f8a63300df72018d47ec335fc9b29127a8a053d3eb81b5890f69901dc01`。`IL_XXXX` 是各托管方法内的偏移。已检查 38 处 `ldstr` 常量及资源声明，未发现配置密钥或个人数据。应用脚本以 `source/` 中的原始文件为准，VBS 按带 BOM 的 UTF-16 读取，`启动服务.bat` 按 GB18030 读取。[业务源码清单](source-manifest.json)

## 安装器入口与解包

| 原始方法 | 静态行为与证据 |
| --- | --- |
| `JJSetup.Program.Main(string[] args)` | `.entrypoint` 带 `STAThread`。`IL_0000–IL_003b` 读取第一个参数作为目标目录，缺省为 `%LOCALAPPDATA%\Programs\京京助手`。第二个参数转小写后等于 `/test` 时开启测试模式。`IL_003c–IL_0050` 构造 `Form1` 并进入 WinForms 消息循环。`/test` 跳过快捷方式和安装后启动，仍会停止匹配的进程并执行备份、删除、解包及恢复。[Main L1776](installer/outer.raw.il#L1776) · [测试模式分支 L865](installer/outer.raw.il#L865) |
| `Form1.OnShown(EventArgs)`、`Form1.KillRunning()` | `OnShown` 在 `IL_0008–IL_0021` 启动后台线程执行 `DoInstall`。`DoInstall` 首先调用 `KillRunning`，枚举 `python` 和 `pythonw`，以 `MainModule.FileName.StartsWith(target, OrdinalIgnoreCase)` 的字符串前缀匹配决定是否调用 `Kill()`。枚举、读取路径或终止异常会被捕获，流程继续，代码未等待被终止进程退出。[OnShown L461](installer/outer.raw.il#L461) · [DoInstall L611](installer/outer.raw.il#L611) · [KillRunning L1208](installer/outer.raw.il#L1208) · [匹配和终止 L1259](installer/outer.raw.il#L1259) |
| `Form1.DoInstall()`，打开封装 | `IL_006e–IL_00ea` 打开当前程序集文件，`Seek(-8, End)` 后读取 8 字节，以 `BitConverter.ToInt64` 解为 ZIP 长度。计算 `start = fileLength - 8 - zipLength`，长度和起点均须大于 0，再以 `SliceStream(file, start, zipLength)` 构造只读 `ZipArchive`。外壳忽略尾部 `Read` 的返回字节数。`SliceStream.Read` 限制读取量，`Seek` 将相对位置限制在切片范围内。既有封装记录为 ZIP 起点 `13,312`、长度 `335,361,681`。[打开封装 L648](installer/outer.raw.il#L648) · [切片构造 L66](installer/outer.raw.il#L66) · [Read L161](installer/outer.raw.il#L161) · [Seek L220](installer/outer.raw.il#L220) · [既有封装记录](../../../.runtime/analysis/jingjing-2026-12-07/verification.txt) |
| `Form1.DoInstall()`，写入目标 | `IL_0044–IL_006d` 尝试递归删除旧目标目录，然后创建目标。`IL_0115–IL_0176` 遍历条目，将 `FullName` 的斜杠替换为 Windows 分隔符，再与目标路径拼接。`Name` 为空时建目录，其余条目建好父目录后以 `ExtractToFile(entry, path, true)` 覆盖写入。外壳未单独校验写入路径是否仍在目标目录内，也未在写入前检查整包。解包异常进入主异常分支，已写入的条目可能留在原地。[删除与重建 L626](installer/outer.raw.il#L626) · [条目写入 L726](installer/outer.raw.il#L726) · [主异常分支 L907](installer/outer.raw.il#L907) |

### 配置保留及失败边界

1. `Form1..cctor` 在 `IL_0009–IL_0030` 固定 `PreserveItems` 的顺序为 `settings.json`、`state.json`、`wecom_cursors.json`、`knowledge`、`memory`。`DoInstall` 在删除旧目录前生成 `Path.GetTempPath()\jj_backup_<GUID N 格式>` 并调用 `BackupExisting`。它按顺序复制已有项目，文件允许覆盖，目录由 `CopyDir` 递归复制。恢复会以旧文件覆盖新包中的同名文件，目录按文件合并，JSON 内容整体复制。[保留名单 L1579](installer/outer.raw.il#L1579) · [备份调用 L612](installer/outer.raw.il#L612) · [BackupExisting L949](installer/outer.raw.il#L949) · [CopyDir L1133](installer/outer.raw.il#L1133)
2. `BackupExisting` 在复制完任一项目后才将返回标志置真。异常会提前中断整个备份循环，并返回当时的标志。`DoInstall` 无论标志如何都会尝试删除旧目标，删除失败也继续创建目录和解包。只有解包正常结束且备份标志为真，`IL_020e–IL_0213` 才调用 `RestoreBackup`。部分备份可能用于恢复，解包失败可能留下临时备份和不完整的安装目录。[备份异常 L1028](installer/outer.raw.il#L1028) · [删除异常 L638](installer/outer.raw.il#L638) · [恢复条件 L849](installer/outer.raw.il#L849)
3. `RestoreBackup` 的复制异常会中断恢复循环，但它仍在 `finally` 中尝试递归删除整个临时备份目录，复制和清理错误都会被捕获。若未进入恢复分支，`DoInstall` 中没有其他清理临时备份的调用。恢复不完整时仍可能显示成功。主安装异常分支设置 `ok=false` 并安排错误弹窗，未实现回滚。[RestoreBackup L1043](installer/outer.raw.il#L1043) · [异常与清理 L1105](installer/outer.raw.il#L1105) · [成功标志 L871](installer/outer.raw.il#L871) · [主异常分支 L907](installer/outer.raw.il#L907)

### 快捷方式、安装结果与自动启动

- `MakeShortcut()` 用 `WScript.Shell.CreateShortcut` 在当前用户桌面创建 `京京助手.lnk`，目标是安装目录中的 `启动京京助手.vbs`，工作目录为安装目录，图标位置为 `icon.ico,0`，最后调用 `Save`。COM 类型查找返回空值时直接返回，主流程仍可成功。创建、设置属性或保存时抛出的异常进入 `DoInstall` 主异常分支，此时解包已结束。[MakeShortcut L1316](installer/outer.raw.il#L1316) · [快捷方式目标 L1413](installer/outer.raw.il#L1413) · [工作目录 L1452](installer/outer.raw.il#L1452) · [保存 L1539](installer/outer.raw.il#L1539)
- `DoInstall` 在 `IL_024e` 设置 `ok=true`，等待 700 毫秒后经 `BeginInvoke` 安排 `<DoInstall>b__8` 关闭窗口。失败时在 `IL_029e` 写入 `ok=false`，`<DoInstall>b__9` 显示异常消息并关窗。安排这两个回调的 `BeginInvoke` 异常各自被捕获。WinForms 消息循环结束后，`Main` 只在 `ok=true` 且非测试模式时调用 `Process.Start(<目标目录>\启动京京助手.vbs)`。返回的进程对象被丢弃，启动异常被捕获，因此安装结果无法证明页面就绪。[成功分支 L871](installer/outer.raw.il#L871) · [关闭回调 L1565](installer/outer.raw.il#L1565) · [弹窗回调 L1716](installer/outer.raw.il#L1716) · [启动门控及异常处理 L1835](installer/outer.raw.il#L1835)

## 控制台入口与服务生命周期

| 原始入口 | 静态行为与证据 |
| --- | --- |
| `启动京京助手.vbs` | 从脚本位置确定工作目录，先检查随包 Python，缺失时弹窗并退出码 1。`PortListening(8000)` 读取 `netstat -ano -p tcp` 输出，仅匹配 `LISTENING` 和端口文本，未核对进程归属、绑定地址或 HTTP 响应。探测未监听时用 `shell.Run(..., 0, False)` 隐藏且异步启动 BAT，再最多轮询 60 次、每次先等 500 毫秒。缺 BAT 或最终仍未检测到监听时弹窗并退出码 1。探测成功后按 Edge、Chrome、系统默认浏览器的顺序选入口，前两个以 `--app` 打开。[Python 检查 L14](source/启动京京助手.vbs#L14) · [探测与启动 L23](source/启动京京助手.vbs#L23) · [浏览器选择 L44](source/启动京京助手.vbs#L44) · [PortListening L55](source/启动京京助手.vbs#L55) |
| `启动服务.bat` → `app.py` | BAT 切到自身目录，调用随包 `python.exe app.py`，将 stdout 和 stderr 追加到 `启动日志.txt`。`app.py` 的 `__main__` 从 `PORT` 取端口，缺省 8000，Flask 绑定 `127.0.0.1`，`debug=False`。同一入口约 2 秒后尝试 `qq_bot.start()`，约 1.5 秒后请求默认浏览器打开服务地址。QQ 自动启动日志仅区分抛异常和未抛异常，未检查 `start()` 返回值。VBS 也请求开窗，最终窗口表现需要现场确认。若 `PORT` 改变，VBS 仍固定探测并打开 8000。[BAT L2](source/启动服务.bat#L2) · [Flask 主程序 L313](source/app.py#L313) |
| `start.bat` 与 `desktop_app.py` | `start.bat` 是 VBS 提示中的手动诊断入口。它设置 UTF-8 相关环境，检查随包解释器，前台执行 `app.py` 并暂停。包内 README 写到首次安装依赖，该 BAT 只有检查和运行逻辑。独立的 `desktop_app.main()` 使用 Werkzeug `make_server`，在 daemon 线程中绑定 `127.0.0.1`（`PORT` 缺省 8765），等待 1.5 秒后创建 pywebview 窗口。`from app import app` 只导入 Flask 对象，因此跳过 `app.py` 中的浏览器定时器和 QQ 自动启动。pywebview 创建窗口前也未做 HTTP 就绪探测。[start.bat L2](source/start.bat#L2) · [包内 README L5](source/README.md#L5) · [桌面入口 L9](source/desktop_app.py#L9) |

`app.py:index()` 从应用目录提供 `index.html`。VBS、BAT、页面脚本和 Flask 路由中未见关闭浏览器窗口时停止 Flask 的联动，渠道停止只分发给所选 bot。`2-启动微信-兼容版.bat` 只尝试启动已安装的微信。ZIP 清单另列独立微信安装程序，`DoInstall` 解包完直接进入恢复、快捷方式和 VBS 启动路径。[页面路由 L88](source/app.py#L88) · [停止路由 L121](source/app.py#L121) · [兼容版 BAT L1](source/2-启动微信-兼容版.bat#L1) · [ZIP 清单](../../../.runtime/analysis/jingjing-2026-12-07/zip-inventory.tsv) · [解包后流程 L841](installer/outer.raw.il#L841)

## 控制台渠道启停与状态

- `app.py` 导入时构造四个 bot。`index.html:loadChannels()` 用 `GET /api/channels` 获取 `key`、`label`、`running`，以及渠道提供的 `connected`、`configured` 或 `wxid`。页面据 `running` 启用相应按钮，按 `connected` 显示已连接或等待连接，渠道和日志每 3 秒刷新。按钮向 `/api/channel/<key>/start`、`/api/channel/<key>/stop` 发 POST，收到可解析的 JSON 后刷新卡片，未检查响应中的 `ok` 或错误。未知渠道返回 404。启动响应带 bot 的 `start()` 布尔值和当时状态，停止则在 `stop()` 返回后固定给出 `ok:true` 和状态。路由没有等待工作线程结束。[bot 注册 L65](source/app.py#L65) · [渠道 API L99](source/app.py#L99) · [页面按钮 L223](source/index.html#L223) · [周期刷新 L367](source/index.html#L367)
- 旧 `POST /api/start`、`POST /api/stop` 仅控制普通微信。`GET /api/status` 以 Flask 进程内 `LOGS` 的最近 200 条替换普通微信状态中的 `logs`。普通微信的 `_log` 写自己的列表并打印，因此其内部日志不会通过这条赋值进入页面。`POST /api/repair` 会停止正在运行的普通微信、QQ、企业微信，等 1 秒后对这三个渠道都调用 `start()`，用返回真的渠道生成 `restarted`。页面随后调用自检，后者在有选中模型密钥时会发送外部模型请求。[旧接口 L130](source/app.py#L130) · [服务日志 L25](source/app.py#L25) · [普通微信日志 L40](source/bot_core.py#L40) · [修复 L299](source/app.py#L299) · [页面修复 L271](source/index.html#L271) · [自检 L250](source/app.py#L250)

| 渠道 | 启停与状态证据 |
| --- | --- |
| `wechat` 普通微信 | `WeChatBot.start()` 创建 daemon 线程，线程进入 `_run()` 才置 `running=true`，随后等待微信进程并尝试连接。`stop()` 清运行标志，`status()` 返回 `running`、`wxid` 和内部日志。启动响应可能早于连接，停止响应可能早于线程退出。[启停 L99](source/bot_core.py#L99) · [线程入口 L119](source/bot_core.py#L119) · [退出 L176](source/bot_core.py#L176) · [状态 L325](source/bot_core.py#L325) |
| `screen` 屏幕模式 | `ScreenBot.start()` 在已运行或缺少 RapidOCR 时返回假，否则先置 `running=true` 再起线程。`connected` 反映单轮检查能否找到微信窗口，能够找到时早于前台校验置真。`stop()` 只清运行标志，未同步清连接状态或等待线程退出。[启停及状态 L565](source/screen_bot.py#L565) · [窗口状态 L528](source/screen_bot.py#L528) |
| `qq` QQ | `QQBot.start()` 在已运行或缺少 WebSocket 库时返回假，否则先设运行标志再起连接线程。`connected` 随 WebSocket 打开、出错、关闭或连接循环结束更新。`stop()` 清运行标志并尝试关闭 WebSocket，关闭错误被捕获。[启停及连接状态 L36](source/qq_bot.py#L36) · [状态 L118](source/qq_bot.py#L118) |
| `wecom` 企业微信 | `WeComBot.start()` 检查配置并构造客户端，成功后置运行标志等待回调。`configured` 反映必填配置字段是否有值。`stop()` 清运行标志并保留客户端，后续 POST 回调在已停时直接返回 `success`。已派发的任务没有在 `stop()` 中取消，GET 回调验证仍可使用保留的客户端。[启停与回调 L42](source/wecom_bot.py#L42) · [状态 L155](source/wecom_bot.py#L155) · [回调入口 L224](source/app.py#L224) |

## 证据缺口

- 当前证据集没有安装器原始 C# 工程或调试符号。安装器方法仅能定位到 IL 和反汇编文本行号。ZIP 起点、CRC、源码逐字节核对及 Python 和页面语法属于 J01 的独立复验，本文引用既有封装记录解释安装算法。
- Windows 实际安装与失败恢复、快捷方式生成、进程和端口归属、两处开窗请求的最终表现及关闭窗口后的进程存续均缺现场证据。本次没有执行安装器、样本脚本或主程序，也未登录账号或连接外部模型。
