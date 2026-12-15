# 微信 AI 客服 MVP 验收

2026-12-15 在 macOS 运行。OpenDesk Runtime 和配套 UI Host 均为 2.8.0，来自签名的 `dist/OpenDesk.app`，微信为 4.2.1（270604）。各次运行目录包含源码基线、启动入口、实际可执行文件和 React 预览的 SHA-256。

## 复跑命令

从 Git 仓库根目录启动客服窗口或执行原生验收。

~~~sh
./examples/ai-customer-support/scripts/run-desktop.sh --wechat-demo
./examples/ai-customer-support/scripts/run-desktop.sh --verify-wechat-demo
node --test tests/wechat/customer-service-*.test.mjs
./examples/ai-customer-support/scripts/run-desktop.sh --wechat .runtime/tests/wechat/customer-service-mvp/local-config.json
~~~

真实微信版本的命令和本地配置格式见[客服入口](../../../apps/ai-wechat/opendesk-customer-service/README.md)。

## 合成会话

实际原生窗口通过 34 项检查。客服业务和观察适配回归 63 条通过，其中新增两条验证手动上滚后的候选行重叠、同文保留、重叠不足和同名恢复。React 预览通过 TypeScript 检查、构建及示例的 357 条 npm 测试。

| 场景 | 原生窗口结果 |
| --- | --- |
| 标记来信、FAQ 与来源 | 展示目标会话、带 A01 标记的最新来信、预批准完整草稿和来源 `faq-hours-demo`。勾选前填入按钮禁用。 |
| 分页与同文消息 | 上滚得到 5 条有序消息。重叠的 `msg-03`、`msg-04` 各保留一次，两条「你好」分别保留 `msg-02`、`msg-03`。再次读取后才恢复审阅。 |
| 同名、错窗和失焦 | 三种条件显示各自原因并隐藏填入。恢复后经重新观察回到待审，写入 0 次。 |
| 已有草稿 | 原有内容完整显示，写入 0 次。清除该条件后，经重新观察恢复审阅。 |
| 新来信抢占 | 审阅后加入相同文本、不同实例的一条新来信。点击填入得到最新来信变化，写入 0 次。再次观察和审阅后恢复。 |
| 知识缺失 | 进入人工处理并显示未匹配已批准资料。新的合格观察可恢复审阅。 |
| 已审草稿填入与独立回读 | 通过真实面板控件审阅和填入，从模拟输入框再次读取与审阅全文一致。写入 1 次，程序发送 0 次。 |
| 重复触发 | 同一窗口实例重新读取时显示来信已处理，保留草稿，写入总次数仍为 1。 |
| 写入回执未知 | 显示待人工确认。刷新观察后保持锁定，记录写入总次数仍为 1。 |

运行目录为 `.runtime/tests/wechat/customer-service-mvp/ui.aLHHdToe/`。`native-verification.json` 含逐项断言，`native-before.png` 和 `native-after.png` 是仅截取客服窗口的合成截图。`states.jsonl` 记录完整的合成状态序列，另有逐场景 AX 快照。单实例去重已验收，跨进程恢复待验收。

## 真实微信

| 场景 | 本轮结果 |
| --- | --- |
| OpenDesk 读取前台列表 | 读取 9 个可见候选行，窗内显示「真实微信」「可见会话（9）」和可用的重新读取按钮。 |
| 当前会话与指定私聊不符 | 窗内显示明确停止原因，填入控件为 0。程序写入和发送均为 0 次。 |
| 右侧消息 | 使用 HID 历史记录中的私聊截图重放同一观察适配。识别 1 条时间标记、1 条出站候选文本，消息实例和两端边界未知。重读同一张截图显示无法确认位移。 |
| 带标记来信到草稿回读 | 待验收。本机前台微信的完整 AX 快照只有 6 个外壳节点，编辑框和集合节点均为 0。HID 已有单行已知文本的视觉比对。仍需要可验证的账号和私聊身份、最新来信实例及边界、完整输入框值和条件写入接口。正向用例还需要本轮标记来信及预批准 FAQ。 |
| 真实消息区滚动 | 并行 HID 任务在真实群聊观察到 176–181 像素的内容位移，前后两页分别识别出 2 和 3 条入站文本候选，重叠不足。客服窗口已接入手动上滚后的只读复查。跨屏合并、同文不同实例及恢复仍需受控长私聊验收。 |

本轮真机证据为 `.runtime/tests/wechat/customer-service-mvp/ui.GhPGmKfw/states.jsonl` 和同目录的 `native-live-redacted.json`，记录数值、状态和控件有无。`.runtime/tests/wechat/customer-service-mvp/history.k2RmEwaA/` 包含私聊截图重放、群聊滚动和前台微信 AX 探测的三份脱敏 JSON。本轮客服验收没有调度 ESP32、激活或切换微信会话。HID 源码及设备由并行任务维护。

补充探测覆盖实际前台微信的窗口和应用作用域。窗口快照完整，仍只有 6 个外壳节点。应用快照另可见菜单，完整性为未知。通过 macOS 直接查询应用焦点返回 `kAXErrorNoValue`，`AXManualAccessibility` 返回 `kAXErrorAttributeUnsupported`。`AXEnhancedUserInterface` 的可写查询为真，实际启用请求返回 `kAXErrorNotImplemented`，随后独立读回仍为关闭。三份脱敏记录、探测源码和版本位于 `.runtime/tests/wechat/customer-service-mvp/app-surface.r3KdNxAS/`。

使用精确前台窗口坐标直接查询账号图标、会话列表、聊天标题、消息区和编辑区，应用与系统作用域均返回 `kAXErrorNotImplemented`。同时采样的窗口外壳控件也返回该状态，此路径没有得到可读的控件。纯角色和结果码保存在 `.runtime/tests/wechat/customer-service-mvp/point-surface.55w5pl3k/redacted.json`。

再次从正常入口启动后，错会话停止状态和控件经独立 AX 核对。`.runtime/tests/wechat/customer-service-mvp/ui.qtuko8ty/native-live-stop-redacted.png` 只保留窗口中的通用停止文案。配套 JSON 记录 9 个候选、重新读取可用、上滚读取禁用、填写控件缺席及零写入零发送。
