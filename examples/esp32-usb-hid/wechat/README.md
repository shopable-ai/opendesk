# macOS 微信 ESP32 HID 示例

适用于已登录的微信 4.2.1 简体中文浅色界面，主窗口 880×640 点，截图 1760×1280 像素。微信消息页须在前台，搜索框为空。只读列表可保留草稿，直接使用下方[消息列表与历史](#消息列表与历史)的命令。写入新草稿前要求目标会话输入框为空。下一步定位不唯一、窗口变化、OCR 不匹配或 HID 状态不明时，脚本会停止。私聊搜索结果须可完整分辨联系人区、唯一联系人和后续分区标题。

从 OpenDesk 仓库根目录运行。使用带 Apple Vision 扩展和辅助功能、录屏权限的 Runtime。本机复用仓库的 `./dist/opendesk`。先按 [HardwareKeyboard 快速开始](../README.md#macos-安装与状态) 设置三项原 C2 账本变量并查询 `ready`，把实际回执中 `device.id` 设为 `OPENDESK_WECHAT_HID_DEVICE`。

~~~sh
umask 077
mkdir -p .runtime/tests/wechat-hid-m1
export OPENDESK_WECHAT_EVIDENCE="$(mktemp -d "$PWD/.runtime/tests/wechat-hid-m1/run.XXXXXXXX")"
export OPENDESK_WECHAT_HID_HELPER="$OPENDESK_WECHAT_EVIDENCE/wechat-hid"
xcrun clang -O2 -fobjc-arc -I internal/esp32usbhid -I internal/esp32usbhid/codec examples/esp32-usb-hid/wechat/hid-helper.m internal/esp32usbhid/codec/hid_control_protocol.c -framework AppKit -framework ApplicationServices -framework Carbon -framework IOKit -o "$OPENDESK_WECHAT_HID_HELPER"
~~~

已设置 `OPENDESK_WECHAT_CONTACT` 为明确授权的联系人，`OPENDESK_WECHAT_MESSAGE` 为单行消息后，运行阶段命令。各阶段使用同一私有证据目录。关注是否出现 `success: true`，再进入下一阶段。

| 阶段 | 预期现场变化 |
| --- | --- |
| `observe` | 保留消息页截图，确认消息导航、搜索框及窗口。默认阶段。 |
| `focus-search` | HID 点击空的消息搜索框。 |
| `search` | 暂存剪贴板，HID 粘贴中文联系人名，读回查询并恢复剪贴板。 |
| `open` | 识别唯一私聊结果，HID 点击后核对会话标题，读取可见历史。 |
| `focus-draft` | 核对空输入框和禁用的发送按钮，HID 点击输入框。 |
| `draft` | HID 粘贴消息，读回精确原文和启用的发送按钮。 |
| `send` | 复核会话和草稿，先同步落盘一次性凭据，再执行一次 HID 发送点击。验证输入框清空和新增出站气泡。 |
| `verify` | 对既有发送凭据只读取证。 |

~~~sh
OPENDESK_WECHAT_STAGE=observe ./dist/opendesk -script examples/esp32-usb-hid/wechat/main.mjs -console-mode script
~~~

`read` 只读已绑定会话，`read-draft` 只读现有草稿。OCR 将可见光标识别为尾随竖线时，读回阶段会重拍至多四次，要求原文精确匹配。当前布局内的可见历史可能为空。发送凭据出现后，使用同一目录的 `verify` 对账，保留 `send-attempt.jsonl`。出站结论来自微信客户端显示的新增气泡。

验收「文件传输助手」草稿时，设置 `OPENDESK_WECHAT_CONTACT_TYPE=system` 和 `OPENDESK_WECHAT_CONTACT=文件传输助手`。`open` 选择「功能」分区内可唯一确认的系统会话。`draft` 在粘贴前核对空输入框的实时光标，完成后用 `read-draft` 独立读回。系统模式限定草稿，发送次数为零。

函数回归用例覆盖私聊和系统入口的歧义、错会话、草稿错误、系统模式焦点与发送限制、已有发送尝试、并发锁和回执不确定。

## 消息列表与历史

从仓库根目录运行。只读列表无需 HID 设备或联系人参数，不切换窗口或打开会话。截图和聊天原文保存在本机私有目录，不能公开分享。

~~~sh
umask 077
mkdir -p .runtime/tests/wechat-hid-list
export OPENDESK_WECHAT_EVIDENCE="$(mktemp -d "$PWD/.runtime/tests/wechat-hid-list/run.XXXXXXXX")"
OPENDESK_WECHAT_STAGE=read-list ./dist/opendesk -script examples/esp32-usb-hid/wechat/main.mjs -console-mode script
~~~

| 阶段 | 本地输出 |
| --- | --- |
| `read-list` | 从消息列表读取 `message-list.json`。每行含标题、可读摘要、时间标签、未读状态与数量、会话类型、原始 OCR 和截图像素框。 |
| `read-visible` | 同时输出 `message-list.json` 与 `message-history.json`。历史条目包括气泡、时间标签或无法确认类型的 OCR，保留每行边界与证据。 |
| `scroll-history` | 指针移入已验证的右侧历史区，ESP32 HID 向旧消息方向滚动，写入 `history-scroll.json`。默认 1 步，通过 `OPENDESK_WECHAT_SCROLL_STEPS` 可设为 1–4。 |

三个阶段的数组字段为 `items`。历史阶段要求先有当前会话的 `contact-verified.json`，并复核窗口和标题。将 `OPENDESK_WECHAT_BINDING` 指向同一窗口与目标的既有绑定，可在新证据目录复核。读取阶段的发送次数为零，滚轮阶段无点击和键入。

`read-list` 和 `read-visible` 使用同一帧的行框、颜色与 OCR。`list-signals.mjs` 仅解释实测布局中的信号。

- `unreadState` 为 `unread`、`read` 或 `unknown`。头像右上角的数字徽标或红点表示未读。唯一高亮行与右侧标题一致、徽标位置为空且无冲突时才判已读。其余无标记行保留未知，免打扰图标本身不表示未读。
- `unreadCount` 只保存数字徽标中可可靠读出的正整数。无数字红点、已读、OCR 缺失或冲突均为 `null`。实图只验证了 1 和 3，未验证宽徽标或多位数。
- `conversationType` 只判断唯一选中行。标题相对行名多出成员人数时为 `group`。同窗私聊联系人绑定可确认 `private`，「功能」分区的文件传输助手绑定可确认 `system`。只读列表可选用当前证据目录的 `contact-verified.json` 或显式指定 `OPENDESK_WECHAT_BINDING`。同名、裁切、证据缺失或冲突时保留 `unknown`。类型不授权输入或发送。
- `raw` 保留整帧 OCR 的原始行。`signals` 按命中情况记录徽标、选中背景、标题和类型来源。`signals.badge.ocr.crop` 为原图像素框，局部 `lines` 的坐标以裁剪后按 `scale` 放大的图片为准。

`history-scroll.json` 的 `pages` 保留各帧数组、截图路径及视口绑定。视口范围和 OCR 框都以截图左上角为原点，使用像素。向旧消息滚动时，`motion` 至少需要两行不同且在各帧唯一的 OCR 原文下移 8 像素，位移差至多 8 像素。固定标题、重复 OCR 和已观察到裁切的条目无法证明位移。反向位移、视口变化和位移证据不足各有停止原因。

历史合并还要求前后帧拥有唯一、连续、与 OCR 位移一致的重叠，至少含两个不同气泡。`clipped: true` 表示观察到边缘裁切，条目及原始文字保存在该帧。证据不足时以 `stopReason` 停止，保留 `pages` 和此前已确认的 `items`。`step-limit` 代表达到了本次设置的步数上限。

输出范围限于观测到的文字，未知字段为 `null` 或 `unknown`，空数组表示本帧没有可分类的对应记录。列表按已实测的行高和对齐方式解析，行位置无法确认时保留未分配 OCR。

代码入口为 `main.mjs`。`window.mjs` 负责窗口和截图，`hid.mjs` 负责 C2 绑定与输入，`conversation.mjs` 负责会话定位，`messages.mjs` 负责列表与历史读取，`messaging.mjs` 保留草稿与发送验证流程。`viewport-motion.mjs` 比较已绑定视口的 OCR 像素位移，文档视口夹具也调用它。

~~~sh
node --test tests/wechat/hid-workflow.test.mjs tests/wechat/hid-message-reader.test.mjs tests/wechat/hid-viewport-motion.test.mjs tests/wechat/hid-list-signals.test.mjs
~~~

本机保留原验收目录时，可从仓库根目录只读回放那次群聊滚动。工具读取保存的 PNG、OCR 和 HID 回执，结果留在新的私有目录。

~~~sh
umask 077
export OPENDESK_WECHAT_REPLAY_DIR="$PWD/.runtime/tests/wechat-hid-m1/accept.hD8CFGUh"
export OPENDESK_WECHAT_EVIDENCE="$(mktemp -d "$PWD/.runtime/tests/wechat-hid-m1/replay.XXXXXXXX")"
./dist/opendesk -script tests/wechat/tools/hid-history-replay/main.mjs -console-mode script
~~~
