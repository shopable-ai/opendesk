# 京京助手静态逆向与离线验收

普通模式用随包 WeChatFerry 桥轮询 `MSG0.db`，并用独立的文本 RPC 回发。京京助手业务代码没有调用可选实时消息订阅。屏幕模式通过 Win32 寻窗、截图、OCR 和会话列表红点收集消息，再用剪贴板、粘贴及 Enter 发送。常见的“已回复”日志只表明程序走到了对应分支，送达需要独立证据。[普通微信](normal-mode.md) · [WeChatFerry 桥](wechatferry.md) · [屏幕模式](screen-mode.md)

## J01–J06 验收

| 项目 | 结果 | 实际证据与边界 |
| --- | --- | --- |
| J01 样本与源码 | 通过 | 样本 SHA-256 一致，ZIP 从 13,312 开始，7,317 条 CRC 通过。15 份第一方业务文件逐字节一致，8 个 Python 文件通过 3.12 语法 AST 检查，1 段内嵌 JavaScript 通过 Node 语法检查。安装器的只读反汇编可重复生成同一 IL，入口、解包、配置保留及启动见源码行。Windows 实际安装与恢复未运行。 [清单](source-manifest.json) · [静态说明](installer-and-console.md) · [归档核验日志](../../../.runtime/analysis/jingjing-2026-12-07/archive-reverification.txt) |
| J02 普通微信 | 7 项通过 | 内存 SQLite 执行业务 SQL，替身核对首次高水位、重启续读、过滤、群提及、回发目标及失败游标。真实微信数据库和 RPC 传输未运行。 [调用顺序、逐例计数](normal-mode.md) · [用例](tests/test_normal_wechat.py) |
| J03 屏幕模式 | 15 项通过 | 合成 OCR、时钟和输入替身验证未读优先、巡检、失败分支、冷却和媒体上下文。同类别错会话仍可能触发发送。图片区域检测、真实 OCR 和微信窗口行为仅做静态核对。 [调用顺序、逐例计数](screen-mode.md) · [用例](tests/test_screen.py) |
| J04 模型与记忆 | 4 项通过 | 临时知识文件及 HTTP 替身验证提示词、历史顺序、会话隔离、异常与空回复。外部模型及图片 API 的兼容性未连线验证。 [模型语义、逐例计数](adapter-contract.md#j04-模型与记忆) · [用例](tests/test_model.py) |
| J05 其他渠道 | 15 项通过 | OneBot 私聊分流和重复投递、企业微信回调核验和游标、失败及发送次数。AES 解密、WebSocket 建连和实网请求未运行。 [调用顺序、逐例计数](other-channels.md) · [用例](tests/test_other_channels.py) |
| J06 复核与交接 | 通过 | 汇总源码和 IL 位置、替身调用数和未测边界。四个原生文件与 PyPI wheel 字节一致，C++ 构建提交和运行时 Hook 状态仍未知。 [桥接归因](wechatferry.md) · [自研适配接口与防误发](adapter-contract.md) · [41 项离线测试日志](../../../.runtime/analysis/jingjing-2026-12-07/offline-tests.txt) |

验收以 [GOAL.md](GOAL.md) 的静态及合成范围为准。本轮未执行安装器、真实桌面、账号登录、实网消息或外部模型。合成测试直接复用归档业务逻辑；所有发送记录均来自替身。

Windows x64 离线控制台使用原始 `app.py` 和页面、固定版本的运行环境、原始界面资源及空白设置。归档和离线验收证据已复核。现场待核对实际加载路径、控制台访问和退出；真实渠道、模型和安装包按需单独验收。 [运行目录与启动命令](windows-acceptance.md#控制台现场起点)

## 归档来源

- 样本位于本目录的 `京京助手安装程序.exe`，SHA-256 为 `e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0`，大小 335,375,001 字节。外层 WinForms 仅能确认程序集版本 `0.0.0.0`。 [安装器原始反汇编](installer/outer.raw.il) · [解包与启动说明](installer-and-console.md)
- [source/](source/) 的 15 份为 ZIP 原始字节，含 8 个业务模块、控制台页面、启动脚本、依赖清单与随包 README。重新扫过 Python 运行环境目录外的 ZIP 条目，剩余文件为配置、图标、Logo 或微信安装程序，没有遗漏的业务脚本。样本未提供明确的第一方再分发许可。保留本地分析归档，配置值和二进制留在原样本，未另存到交付目录。 [第一方哈希清单](source-manifest.json) · [ZIP 文件清单](../../../.runtime/analysis/jingjing-2026-12-07/zip-inventory.tsv)
- [third-party/wechatferry/](third-party/wechatferry/) 保存随包 WeChatFerry 的 4 个原始 Python 文件和随包免责声明，并附 [公开 MIT 许可证](third-party/wechatferry/LICENSE)。公开 C++ 位于固定提交，只用于接口对照。官方微信安装程序未拆包。 [分发物和原生边界](wechatferry.md)

## 本地复查

从 `apps/ai-wechat/jingjing-assistant-reverse` 运行。Python 需要 3.11 或更高，归档核验另需 Node.js。测试日志可放在仓库的 `.runtime/analysis/jingjing-2026-12-07/`。

~~~sh
python3 -B -m unittest discover -s tests -v
python3 -B tests/verify_archive.py "./京京助手安装程序.exe"
python3 -B tests/verify_archive.py "./京京助手安装程序.exe" --wheel ../../../.runtime/analysis/jingjing-2026-12-07/upstream/wcferry-39.6.0.0-py3-none-any.whl
~~~

前两条只需本地文件。第三条使用通过固定 SHA-256 核验的本地 PyPI wheel，额外对比桥接组件及 PE 位数。反汇编复现可从样本复制前 13,312 字节到 `.runtime/` 的 PE 文件，以 `monodis` 读取，再与 `installer/outer.raw.il` 比较 SHA-256。测试不以原包的启动脚本为入口。
