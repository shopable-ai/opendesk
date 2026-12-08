# J05 QQ 与企业微信

[GOAL.md 的 J05](GOAL.md#关键测试条件)通过离线合成验收，单文件运行 15 项 unittest 全部通过。下表的发送次数是各场景实际记录的发送 HTTP 替身调用数，包含请求抛异常或接口拒绝的调用。实网送达未经验证。

## 复查方法

从 `apps/ai-wechat/jingjing-assistant-reverse` 运行以下命令。

```sh
python3 -B tests/test_other_channels.py -v
```

测试从归档文件读取 `QQBot`、`WeComBot` 和 `WeComClient` 的原始类定义，保留归档行号。只编译这些类定义，显式注入 HTTP、模型、回调解密和线程替身。企业微信运行原样的签名、回调解析及请求构造逻辑，工作线程替身同步运行。合成设置与游标文件在仓库 `.runtime/` 的临时目录中，测试结束后清理。[单文件测试](tests/test_other_channels.py)

## QQ 私聊链路

`QQBot._run` 将 OneBot WebSocket 的 `on_message` 绑定到 `_on_msg`。后者只接受 `post_type=message` 且 `message_type=private` 的事件，按原序拼接 `message[].data.text` 中的文本段，再去除首尾空白。模型收到 `(str(user_id), text)`。`_send_private` 向配置的 OneBot HTTP 地址 POST `/send_private_msg`，发送 JSON `{user_id, message}`，其中 `user_id` 保留事件类型，超时 15 秒。[`_run` L55–75](source/qq_bot.py#L55-L75) · [`_on_msg` L88–111](source/qq_bot.py#L88-L111) · [`_send_private` L113–116](source/qq_bot.py#L113-L116)

| 合成场景 | 发送次数 | 实测结果及证据 |
| --- | ---: | --- |
| 私聊包含两段文本和一段图片 | 1 | 模型收到 `("10001", "第一段第二段")`。发送目标为整数 `10001`。[用例](tests/test_other_channels.py#L123) · [`_on_msg` L97–109](source/qq_bot.py#L97-L109) |
| 群消息、通知、只有图片、只有空白文本、不可解析 JSON | 每项 0 | 分别返回，模型调用均为 0。[用例](tests/test_other_channels.py#L131) · [`_on_msg` L88–104](source/qq_bot.py#L88-L104) |
| 合法 JSON 但顶层是数组，或私聊的消息段是 `null` | 每项 0 | 两例均在提取字段时向调用方抛出 `AttributeError`，模型调用均为 0。[用例](tests/test_other_channels.py#L145) · [`_on_msg` L89–101](source/qq_bot.py#L89-L101) |
| 同一私聊事件及 `message_id` 到达两次 | 2 | 模型及 HTTP 各被调用两次，目标相同。[用例](tests/test_other_channels.py#L153) · [`_on_msg` L93–109](source/qq_bot.py#L93-L109) |
| 模型抛出异常 | 0 | 模型调用一次，记录「QQ 回复失败」。[用例](tests/test_other_channels.py#L160) · [`_on_msg` L106–111](source/qq_bot.py#L106-L111) |
| 发送 POST 抛出超时 | 1 | 记录「QQ 回复失败」，本次处理无重试。[用例](tests/test_other_channels.py#L167) · [`_on_msg` L106–111](source/qq_bot.py#L106-L111) · [`_send_private` L113–116](source/qq_bot.py#L113-L116) |
| POST 返回 HTTP 500 与失败的 OneBot `retcode` | 1 | 未检查 HTTP 状态或响应 JSON，仍记「QQ 回复」。[用例](tests/test_other_channels.py#L173) · [`_on_msg` L108–111](source/qq_bot.py#L108-L111) · [`_send_private` L113–116](source/qq_bot.py#L113-L116) |

## 企业微信客服链路

1. `GET /wecom/callback` 传入 `echostr`、`msg_signature`、`timestamp` 和 `nonce`，核验签名并回显解密明文，路由捕获异常并返回 403。`POST /wecom/callback` 转发请求体和签名参数。运行中的渠道校验封套 XML 的 `Encrypt`，再从解密 XML 接受 `MsgType=event`、`Event=kf_msg_or_event` 及非空的 `Token`、`OpenKfId`。有效事件启动后台拉取，回调返回 `success`。签名以配置令牌、时间戳、nonce 和密文排序拼接做 SHA-1。解密返回的 `receiveid` 在这两个调用点均被丢弃。[`wecom_verify`、`wecom_post` L225–246](source/app.py#L225-L246) · [`verify_url`、`handle_callback` L64–90](source/wecom_bot.py#L64-L90) · [`sign`、`decrypt` L29–44](source/wecom.py#L29-L44)
2. `sync_msg` 向 `/cgi-bin/kf/sync_msg` POST 回调令牌、客服 ID 和 `limit=1000`，游标非空时才放进请求。访问令牌由 `get_access_token` 获取并缓存。游标文件 `wecom_cursors.json` 以回调的 `OpenKfId` 为键。首次接入只翻页和保存各页的非空游标，跳过历史消息。续读先收齐页面，再逐条尝试回复，最后保存新游标。拉取失败时，续读批次尚未调用模型或发送，原游标保留。首次接入如果已有页面落盘，其游标会保留。两条路径遇到 `has_more` 为假、游标为空或与本页请求游标相同即停。[游标路径 L21](source/app.py#L21) · [`_load_cursors`、`_save_cursors` L28–40](source/wecom_bot.py#L28-L40) · [`_pull_and_reply`、`_bootstrap`、`_pull` L92–139](source/wecom_bot.py#L92-L139) · [`get_access_token` L57–70](source/wecom.py#L57-L70) · [`sync_msg` L93–107](source/wecom.py#L93-L107)
3. `_pull` 只收集有 `external_userid` 的 `msgtype=text` 条目。`_reply_to` 另要求条目有 `open_kfid`，且 `text.content` 去空白后非空。模型收到 `(str(external_userid), content)`。`send_kf_text` 按条目自己的 `open_kfid` 和 `touser=external_userid` POST `/cgi-bin/kf/send_msg`，正文包含 `msgtype=text` 和 `text.content`。JSON `errcode != 0` 会抛异常，由单条回复处理捕获。该批次仍可保存游标。源码没有检查 `origin`、比较条目与回调的客服 ID，或按 `msgid` 去重。[`_pull` L122–139](source/wecom_bot.py#L122-L139) · [`_reply_to` L141–153](source/wecom_bot.py#L141-L153) · [`_pull_and_reply` L98–105](source/wecom_bot.py#L98-L105) · [`send_kf_text` L73–90](source/wecom.py#L73-L90)

| 合成场景 | 发送次数 | 实测结果及证据 |
| --- | ---: | --- |
| URL 核验签名有效、签名无效 | 每项 0 | 有效时回显明文，无效时抛 `ValueError`，拒签后无额外解密调用。[用例](tests/test_other_channels.py#L252) · [`verify_url` L64–68](source/wecom_bot.py#L64-L68) |
| 渠道停止、封套 XML 损坏、缺少 `Encrypt`、签名错误、解密异常、明文 XML 损坏、消息类型错误、事件名错误、令牌为空、客服 ID 为空 | 每项 0 | 每例返回 `success`，无拉取或工作线程。无效封套或签名在解密前返回。[用例](tests/test_other_channels.py#L264) · [`handle_callback` L70–90](source/wecom_bot.py#L70-L90) |
| 首次收到有效回调，两页均有可回复的历史文本 | 0 | 两次同步，第一页请求省略游标，最后将 `old-page-2` 保存到文件，模型调用 0 次。[用例](tests/test_other_channels.py#L298) · [`_pull_and_reply`、`_bootstrap` L92–120](source/wecom_bot.py#L92-L120) |
| 重启后从已存游标拉取两页新消息 | 2 | 从 `old-page-2` 续读，保存 `new-page-2`。两条有效文本各发送 1 次，按条目客服 ID 及外部联系人路由，其中一条的客服 ID 与回调不同。缺外部联系人、图片、空白文本、缺条目客服 ID 各发送 0 次。[用例](tests/test_other_channels.py#L312) · [`_pull`、`_reply_to` L122–153](source/wecom_bot.py#L122-L153) · [`send_kf_text` L73–90](source/wecom.py#L73-L90) |
| 续读声明还有下一页，返回相同游标或空游标 | 每项 0 | 各只调用同步一次，磁盘和内存游标保持 `before`。[用例](tests/test_other_channels.py#L326) · [`_pull` L122–139](source/wecom_bot.py#L122-L139) |
| 访问令牌接口返回非零 `errcode` | 0 | 未发起同步 POST，游标仍为 `before`，记录拉取失败。[用例](tests/test_other_channels.py#L338) · [`get_access_token` L57–70](source/wecom.py#L57-L70) · [`_pull_and_reply` L92–105](source/wecom_bot.py#L92-L105) |
| 续读第二页 `sync_msg` 返回非零 `errcode` | 0 | 第一页已有可回复文本，仍无模型调用，游标保持 `before`。[用例](tests/test_other_channels.py#L351) · [`_pull_and_reply` L98–105](source/wecom_bot.py#L98-L105) · [`sync_msg` L93–107](source/wecom.py#L93-L107) |
| 上一例之后再次收到有效回调 | 1 | 从 `before` 拉取，发送一条文本并保存 `after`。恢复由下一次回调触发。[用例](tests/test_other_channels.py#L364) · [`handle_callback`、`_pull_and_reply` L84–105](source/wecom_bot.py#L84-L105) |
| 模型抛出异常 | 0 | 记录回复失败，仍保存 `after`。[用例](tests/test_other_channels.py#L372) · [`_reply_to` L141–153](source/wecom_bot.py#L141-L153) · [`_pull_and_reply` L98–105](source/wecom_bot.py#L98-L105) |
| `send_msg` 返回非零 `errcode` | 1 | 记录回复失败，仍保存 `after`。[用例](tests/test_other_channels.py#L383) · [`send_kf_text` L73–90](source/wecom.py#L73-L90) · [`_reply_to` L141–153](source/wecom_bot.py#L141-L153) |
| 上一例之后再次收到有效回调，新页为空 | 0 | 从 `after` 拉取，未自动补发上次失败的消息。[用例](tests/test_other_channels.py#L393) · [`_pull_and_reply` L92–105](source/wecom_bot.py#L92-L105) |

## 状态与验收边界

- 两个渠道共用控制台的 `build_ai` 缓存，模型只按传入的字符串用户 ID 读取历史。QQ 用户 ID 与企业微信外部联系人 ID 如果字符串相同，会在该缓存实例中共用历史。同一个企业微信外部联系人跨客服 ID 也使用同一个模型历史键。两渠道都没有传第三个 `memory` 参数，模型历史在渠道尝试发送前已追加。这些是静态结论，J05 模型替身只校验入参。[`build_ai` L41–67](source/app.py#L41-L67) · [`AiReplier.reply` L44–63](source/ai.py#L44-L63) · [QQ 模型调用 L107](source/qq_bot.py#L107) · [企业微信模型调用 L149](source/wecom_bot.py#L149)
- 企业微信游标表示拉取进度。发送结果需另看 `send_kf_text` 的响应或异常。源码在回调中为每次有效通知启动线程，共享游标字典和文件，读取、更新和落盘路径未加同步。并发回调的顺序、重复回复及持久化行为还需独立验证。[`handle_callback`、`_pull_and_reply` L70–105](source/wecom_bot.py#L70-L105) · [`_save_cursors` L35–40](source/wecom_bot.py#L35-L40) · [`send_kf_text` L73–90](source/wecom.py#L73-L90)
- Flask 路由、WebSocket 建连和 AES 解密仅做静态核对。未运行安装器、真实客户端、账号、外部接口或模型。[`wecom_verify`、`wecom_post` L225–246](source/app.py#L225-L246) · [`QQBot._run` L55–75](source/qq_bot.py#L55-L75) · [`WeComClient.decrypt` L33–44](source/wecom.py#L33-L44)
