# 普通微信消息链路

| 步骤 | 归档代码中的行为 | 原始位置 |
| --- | --- | --- |
| 启动 | 等待 `WeChat.exe` 存在，构造 `Wcf(debug=False, block=True)`。取得登录账号 wxid 和昵称。昵称优先用用户信息，其次查 `MicroMsg.db.Contact`。 | [`_run`](source/bot_core.py#L119) · [`_self_nick_of`](source/bot_core.py#L226) |
| 首次与续读 | 载入 `state.json.last_id`。无非零游标时查询 `MAX(localId)` 并写回，从当前高水位开始。之后约每 2 秒查询 `MSG0.db.MSG`，条件 `localId > last_id`，按 `localId ASC LIMIT 100`。 | [`_load_state` 与 `_save_state`](source/bot_core.py#L56) · [`_run`](source/bot_core.py#L139) |
| 归类 | 输入是 `localId, IsSender, Type, StrTalker, StrContent`。跳过自己的消息、非 `Type=1`、空正文/会话及 `gh_` 公众号。`@chatroom` 后缀进入群聊分支，其余进入私聊。 | [`_handle`](source/bot_core.py#L264) |
| 群过滤与身份 | 群默认关闭。白名单是对群备注/昵称及群 ID 的不区分大小写子串检查，空白名单允许所有群。正文可用 `发送人ID:\n正文` 拆出发言人。默认 @ 条件为正文子串，匹配 `@昵称`、`@所有人` 或不区分大小写的 `@all`。清理提及后空正文返回。 | [`_name_of`](source/bot_core.py#L205) · [`_split_group`、`_group_allowed`、`_at_me`](source/bot_core.py#L238) · [`_handle` 群分支](source/bot_core.py#L274) |
| 历史与模型 | 查询同一 `StrTalker`、早于当前 `localId` 的最近 40 条文本，逆序转为时间正序。历史中 `IsSender=1` 记作 `assistant`，包括人工发言。模型键均用 `StrTalker`，群成员信息拼入当前提示词。 | [`_get_history`](source/bot_core.py#L182) · [群提示词](source/bot_core.py#L293) · [私聊提示词](source/bot_core.py#L312) |
| 发送 | 私聊 `send_text(reply, talker, "")`。群聊目标仍是群 ID，可同时传发言人的 ID 和带 `@昵称` 的正文。业务层忽略整数结果，抛出的普通异常被捕获记日志。 | [群发送](source/bot_core.py#L300) · [私聊发送与异常](source/bot_core.py#L318) · [随包 `Wcf.send_text`](third-party/wechatferry/client.py#L312) |
| 落盘 | 循环先把内存游标推进至该行 ID，再处理该行，批末写 JSON。过滤、模型失败及被捕获的发送失败都消耗该行。写文件异常被吞掉。批中退出或写失败可能让重启按旧游标重读。游标文件只有一个 `last_id`，缺少账号和数据库世代维度。 | [循环](source/bot_core.py#L163) · [写状态](source/bot_core.py#L63) |

首次最大 ID 读取异常时，原程序记日志后仍可能从 0 轮询。它的首次跳过历史需要成功建立高水位。历史查询异常时用空列表继续调用模型。[初始化异常](source/bot_core.py#L139) · [历史异常](source/bot_core.py#L200)

## J02 合成验收

以归档 `WeChatBot._run` 执行实际控制流。`query_sql` 替身把业务 SQL 交给内存 SQLite，设置与游标用磁盘临时 JSON，模型、桥构造、发送和时钟均为替身。查询次数包含轮询、联系人与历史查询。发送次数为应用调用边界。以下计数均由断言校验。[用例](tests/test_normal_wechat.py)

| 合成场景 | 查询 / 模型 / 发送 | 落盘与结果 |
| --- | --- | --- |
| 首启有两条存量历史 | 2 / 0 / 0 | 游标为 2，查询包含取最大值及一次空轮询。 |
| 读取首启写出的游标并新增六条记录 | 2 / 1 / 1 | 游标 8。仅 ID 3 的好友新文本回复，ID 4–8 分别覆盖自己、非文本、公众号、空正文、空目标。模型历史为 ID 1–2，发送目标为该好友。 |
| 群白名单和 @ 规则 | 7 / 3 / 3 | 游标 6。拒绝白名单外及未 @ 消息。`@Bot`、`@ALL`、`@所有人` 分别通过。两条有发言人 ID 的发送带 `aters`，缺发言人 ID 时只发到群。 |
| 群开关关闭 | 1 / 0 / 0 | 游标 2，无联系人查询。 |
| 模型抛异常 | 3 / 1 / 0 | 两轮结束后游标 2，记录处理错误，无重放。 |
| 发送抛异常 | 3 / 1 / 1 | 两轮结束后游标 2，记录处理错误，无重放。 |
| 原生发送替身返回非零 | 3 / 1 / 1 | 两轮结束后游标 2，仍记录“回复”。 |
| 模型返回空字符串 | 3 / 1 / 1 | 游标 2，业务原样提交空正文。 |

业务消息接收路径是数据库查询。随包客户端把查询和发送编码为不同 RPC。它还包含独立的消息订阅入口，普通通道的代码没有调用该入口。[桥接证据](wechatferry.md)
