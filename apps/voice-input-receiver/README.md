# Voice Input Receiver

在 macOS 上把本机 HTTP 客户端提交的文本直接插入指定的 TextEdit 窗口。Markdown 以原始文本输入，保留换行。App Mode 使用 OpenDesk 2.4.0 或更新版本，需要 macOS 辅助功能权限。

从仓库根运行：

~~~sh
./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
~~~

1. 打开一份 TextEdit 文稿，放置插入光标。把完整窗口标题填入接收器，点「绑定窗口」。
2. 点「启用本机连接」，复制连接配置并提供给同机可信客户端。配置含仅在当前进程有效的凭据。
3. 关闭接收器窗口后仍可接收。菜单栏托盘可重开或退出；面板可暂停、恢复或撤销连接。

应用直接操作绑定的 TextEdit 编辑区，其他窗口可以继续使用。非空选区或可见的输入法组合状态会阻止输入。绑定因窗口关闭、移动或尺寸变化等失效时需重新绑定。结果无法回读时暂停该绑定，并记下结果未知的会话回执。

已授权但尚未绑定时，正文只进入进程内语音缓存，可手动复制，绑定后不会自动输入旧缓存。正常投递不经过系统剪贴板。退出后会话回执和缓存随进程结束，文稿由 TextEdit 管理。当前入口仅监听本机 IPv4 loopback。

macOS 提示词快捷栏 0.3.1-dev 配合 OpenDesk Runtime 2.6.0 和接收器 0.4.1，在提示词区下方以原生横线分出一个麦克风按钮。完成读取授权后，点击即可复制接收器内的全部语音缓存。明确未开始的合格投递可进入同一绑定范围的缓存。跨范围投递被拒绝，旧缓存继续保留。复制后可再次取用，接收器退出后缓存丢失。详见 [授权](CROSS-APP-VOICE-BUFFER-R2.zh-CN.md) 和 [本机验收](LOCAL-CODEX-CROSS-APP-R2.md)。

- [R2 跨应用合同与授权](CROSS-APP-VOICE-BUFFER-R2.zh-CN.md)
- [R1.2 实运行验收](R1.2-DELIVERY.zh-CN.md)
- [R1.3 接续提示词](NEXT-R1.3.zh-CN.md)
- [独立客户端与验收命令](../../tests/voice-input-receiver/README.md)
- [Voice Buffer R1 历史记录](VOICE-BUFFER-R1.zh-CN.md)
- [R1.1 历史交付](R1.1-DELIVERY.zh-CN.md)
