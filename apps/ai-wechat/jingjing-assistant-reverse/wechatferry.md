# WeChatFerry 桥接归因

## 包内证据与发行物

安装包的 `python/Lib/site-packages/wcferry/` 及 `wcferry-39.6.0.0.dist-info/` 来自 ZIP。PyPI 发布于 2026 年 7 月 9 日的 `wcferry-39.6.0.0-py3-none-any.whl` 的 SHA-256 为 `0964e9b9d203d6e6b6686a84642958b429fa29f057cff60cdbcb6366c4c9d7cf`。对比其全部 13 个文件，12 个与对应 ZIP 条目逐字节相同。唯一差异为安装后的 `RECORD`。样本另有安装元数据与 Python 字节码。PyPI 元数据声明 MIT。这里保留从样本提取的四个 Python 文件与原免责声明，另附公开仓库的 MIT 许可证。 [PyPI 发行物](https://pypi.org/project/wcferry/39.6.0.0/#files) · [包内 Python 与许可](third-party/wechatferry/) · [哈希与比对工具](tests/verify_archive.py)

| 包内文件 | SHA-256，与 PyPI wheel 对应文件一致 | PE 可观察证据 |
| --- | --- | --- |
| `sdk.dll` | `103251b0f8913cec75b9a3483a2fdd4529741baf72ac380baff7526cfd69df9d` | x86。导出 `WxInitSDK`、`WxDestroySDK`。 |
| `spy.dll` | `7b4ebe0c061397643a65aaf2117ed483431ce766c7205e59f8271f2e3e396639` | x86。导出 `InitSpy`、`CleanupSpy`。 |
| `spy_debug.dll` | `042c641ce1dd213d2bfd0a7752a791c488ec4d62627aef163bdd1e86dbdc8f63` | x86。与 release DLL 同名导出。字符串中有查询、发文本、启用监听的三个函数枚举名。 |
| `wcf.exe` | `109ae56720d36d6d608b9379770a946650d74e9f8ea3704d40c61c6862aa85a2` | x86。调试目录记录 release `wcf.pdb` 路径，样本中无对应 PDB。 |

公开仓库固定参考提交 `0f5c60a034fcac234cabd000b49c9200defa7f7d`，提交日期为 2026 年 3 月 21 日。其 Python 文件的本地启动用 `ctypes` 加载 `sdk.dll`，样本用单独的 `wcf.exe`。公开 GitHub `v39.5.2` 资产的三份 DLL SHA-256 均不同。当前能归因到 PyPI 分发物，未找到将 39.6.0.0 原生字节绑定到此 C++ 提交的构建证明。导出及 RPC 名称只支持接口对应，release DLL 内具体实现、目标偏移和运行时 Hook 状态仍未知。 [固定提交](https://github.com/lich0821/WeChatFerry/commit/0f5c60a034fcac234cabd000b49c9200defa7f7d) · [公开客户端启动](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/clients/python/wcferry/client.py#L127) · [GitHub 资产元数据](https://api.github.com/repos/lich0821/WeChatFerry/releases/tags/v39.5.2) · [样本客户端启动](third-party/wechatferry/client.py#L123)

## 三条 RPC 的边界

1. `WeChatBot._run` 传 `debug=False, block=True`。随包客户端本地启动时把原生工作交给 x86 `wcf.exe`，x64 Python 侧通过 NNG `Pair1` 与桥通信，之后使用阻塞登录检查。命令经 `_send_request` 序列化 Protobuf `Request`，解析 `Response`。构造消息 socket 不会订阅。消息 socket 的 dial 和消费线程在显式启用监听后才发生。 [业务构造](source/bot_core.py#L119) · [随包构造](third-party/wechatferry/client.py#L66) · [子进程](third-party/wechatferry/client.py#L123) · [命令收发](third-party/wechatferry/client.py#L160) · [监听启动](third-party/wechatferry/client.py#L546)
2. **接收。** 应用轮询 `MSG0.db`，`Wcf.query_sql` 用 `FUNC_EXEC_DB_QUERY=0x50` 携带 `query.db`、`query.sql`，把 `Response.rows` 的字段解为 Python 值。公开 C++ 参考将该路由交给 `db::rpc_exec_db_query` 并编码行结果。 [业务轮询](source/bot_core.py#L163) · [随包客户端](third-party/wechatferry/client.py#L627) · [上游分派](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/rpc_server.cpp#L258) · [上游查库](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/database_executor.cpp#L266)
3. **发送。** `Wcf.send_text` 用 `FUNC_SEND_TXT=0x20` 携带 `txt.msg`、`txt.receiver`、可选 `txt.aters`，返回 `Response.status`，包内注释将 0 定义为成功。公开 C++ 参考在空正文或空目标时报 -1，其他路径在调用文本发送后设置 0。返回 0 最多是该参考 RPC 的状态，缺少收件方送达证据。`_retry` 在 NNG 超时后再执行一次整个 RPC。第二次异常时可返回空 `Response`，其未设置的标量状态读作 0。因而在响应不确定时可能重复提交，也可能出现无有效响应的 0。这个边界来自包内代码和协议，J02 的发送计数统计应用对替身的调用。 [业务发送](source/bot_core.py#L300) · [随包发送](third-party/wechatferry/client.py#L312) · [随包重试](third-party/wechatferry/client.py#L28) · [上游发送 RPC](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/message_sender.cpp#L251)
4. **可选实时监听。** `enable_receiving_msg` 发送 `FUNC_ENABLE_RECV_TXT=0x30`，成功后消费 `Response.wxmsg`。公开 C++ 参考单独分派到 `start_message_listener`，由 `Handler::ListenMsg` 用 MinHook 启用可选回调，和查库、发文本各走各的处理器。归档的京京助手业务模块没有启用该入口。原生模块加载和消息回调订阅是两项证据。 [随包订阅](third-party/wechatferry/client.py#L546) · [上游监听分派](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/rpc_server.cpp#L212) · [上游 MinHook 监听](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/spy/message_handler.cpp#L212)

三项枚举值从 [包内生成描述符](third-party/wechatferry/wcf_pb2.py#L17) 静态提取，并与固定提交的 [`wcf.proto`](https://github.com/lich0821/WeChatFerry/blob/0f5c60a034fcac234cabd000b49c9200defa7f7d/WeChatFerry/rpc/proto/wcf.proto#L6) 对照。DLL 或 EXE 均未加载。可用本地 wheel 和样本重跑字节比对，见 [复查命令](README.md#本地复查)。

另核对 PyPI `wcferry-39.6.0.0.tar.gz`，SHA-256 为 `8d7e985ea275def07026b7dd6c06a345bbf36191501ba4ce74a25cef40d8a0dc`。其中有 Python 包、打包元数据及同名的四个原生文件，没有 C++ 或 PDB。它可辅助核验 Python 发布来源，仍缺原生代码对应关系。 [PyPI 源码分发物](https://pypi.org/project/wcferry/39.6.0.0/#files)
