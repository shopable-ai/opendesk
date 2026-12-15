# ESP32 USB HID 跨应用夹具

从仓库根目录运行。这个本地 HTML 夹具可以在 macOS 和 Windows 的有窗口浏览器打开。用系统前台窗口接收板卡产生的真实键鼠输入，浏览器接口只用于准备焦点和调用 `window.readHIDFixture()` 读取事件与控件状态。

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory examples/esp32-usb-hid/cross-app/fixture
```

打开 [本地夹具](http://127.0.0.1:8765/index.html)。关闭其他可能争用板卡的测试客户端。每个场景先确认当前前台窗口、输入源、DOM 焦点和初始值，然后发送一次预定的硬件命令。有结果不确定的写入时，停止本轮并只读检查 C2 和应用状态。

在每个场景前后将 `window.readHIDFixture()` 的返回对象分别保存为 JSON。回执包含事件的 `isTrusted`（字段 `trusted`）、时间、实际文本、焦点、指针位置、滚动量、点击数和输入法组合态。

| 场景 | 实际动作与预期 |
| --- | --- |
| `key` | 空白的 Keyboard input 接收 `a` 及按下和释放。 |
| `ascii` | 接在上一步后输入 `Bc 42, .!?`，完整读回为 `aBc 42, .!?`。 |
| `shift` | 接在 ASCII 后发送 Shift+Z，读回 `aBc 42, .!?Z`。 |
| `ime` | 空白的 Multiline input 使用简体拼音。先发送单键 `n` 并验证组合开始，再逐键组成 `nihao`。核对当前高亮候选为「你好」后以空格确认，保留组合开始、更新和结束以及读回原文。 |
| `move` | 指针起点和终点均在页面内，报告硬件 counts 和实测 DOM CSS 像素差。 |
| `click` | 在 Click and scroll here 区域发送一次主按钮点击，区内计数加一，确认按下和释放。 |
| `scroll` | 在同一区域发送相对滚轮命令，核对 wheel、scroll 及实际 scrollTop 变化。 |

从仓库根目录运行 DOM 判定脚本。运行证据放在 `.runtime/tests/esp32-usb-hid-universal-r2/` 内的独立本轮目录。将下面的文件名替换为该场景的实际快照路径。`move` 另需传入硬件命令的两轴有符号 counts。

```sh
node examples/esp32-usb-hid/cross-app/run.js key /path/to/before.json /path/to/after.json
node examples/esp32-usb-hid/cross-app/run.js move /path/to/before.json /path/to/after.json 12 8
```

实机结论还需要同一轮的 USB 枚举、设备身份、能力与空闲查询、有效 ACK 和同板系统 HID 报告。TextEdit 另用 Accessibility 读取实际文本。[验收矩阵](../../../docs/quality/esp32-usb-hid-acceptance.md)

## 续跑已有实板基线

macOS 基线使用独立临时配置的 Chrome for Testing。ego 页面可见时，DOM 仍报告 `document.hasFocus() === false`。实机注入前同时核对操作系统前台窗口、夹具 PID、DOM 焦点、空白初值及输入源，并给前台操作留出独占时间。夹具收到非测试输入时停止，保留用户内容，并让现场记录只保留停止原因。

同一板的历史验收先读本轮结论，再按变更范围复测。调试判定脚本时可直接读取既有前后快照，无需重新发送 HID 命令。以下命令从仓库根目录离线复算 2026-12-14 的鼠标位移判定，需要本机保留该轮原件。

```sh
hid_run=.runtime/tests/esp32-usb-hid-universal-r2/20261214T141052-cft.AAl2MGWn
node examples/esp32-usb-hid/cross-app/run.js move "$hid_run/08-calibrate-before.json" "$hid_run/08-calibrate-after.json" 12 8
```

首次移植接口、换板、重刷固件或改变控制通道后，需要重新确认受影响的实机项。使用 C2 原账本及既有主机工具核对进场条件。若同板 ACK 和 IOHID 正常、两种 TIS 输入源均得到普通 `nihao`，应先核对应用实际中文模式和组合事件，等候选可验证后再提交。滚动测试先读起点与实际方向，位移始终用观测到的 DOM 坐标报告。[2026-12-14 实板基线](../../../docs/quality/esp32-usb-hid-acceptance.md#2026-12-14-macos-实板基线)
