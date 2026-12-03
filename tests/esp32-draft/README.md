# macOS ESP32 中文草稿验收

从 OpenDesk 仓库根目录执行。签名 Runtime、输入权限、设备和现有 C2 账本的准备见 [ESP32HID 快速开始](../../examples/esp32-usb-hid/README.md)。

### 本地对照窗

在 macOS 菜单栏选中 Apple「简体拼音」。以下入口委托给公开的内建 Runtime 草稿 runner。

```bash
python3 tests/esp32-draft/run.py fixture
```

入口启动独立 AppKit 窗口，验证「你好，最近怎样」后结束本次启动的窗口。它有一个空编辑框和独立的 AppKit 状态回执。另有保留预置草稿的回归入口：

```bash
python3 tests/esp32-draft/run.py seeded
```

### Discord

旧诊断入口使用本机已安装的 OpenDesk 与固定 C2 工具链。以下场景的证据只适用于实际运行的旧入口。内建 ESP32HID 的本轮夹具验收使用上面的本地对照窗。

仅在明确授权的会话中验证。先在 Discord 确认当前会话、空草稿、消息框焦点和正常可用状态，保持该窗口在前台，选择「讯飞输入法」中文拼音。发现账号挑战、登录验证、限速、权限拒绝或平台限制时停止。可先单独做只读观察：

```bash
python3 tests/esp32-draft/run.py discord --inspect
```

输入需显式给出已确认的完整窗口标题，包括标题中的会话信息。请从后台命令入口执行，以免启动命令时抢走 Discord 焦点：

```bash
python3 tests/esp32-draft/run.py discord --window-title '已确认会话的完整窗口标题'
```

### 应用操作规则

| 项目 | 本地对照 | Discord |
| --- | --- | --- |
| 应用 | `com.opendesk.esp32-draft-fixture`，验收工具构建的 AppKit 应用 | `com.hnc.Discord`，`/Applications/Discord.app`，已观察的 build `0.0.424`，short version `0.0.424` 或 `10.0.424` |
| 编辑框和空值 | `fixture.draft.editor`，空字符串，UTF-16 光标 0 | `AXWebArea` 内唯一名称以「消息」开头的 `AXTextArea`，原始值 U+FEFF + LF，UTF-16 光标 1 |
| 输入法和拼音阶段 | Apple 简体拼音 `com.apple.inputmethod.SCIM.ITABC`。AX 读取实际 marked range，AppKit 独立证实组合态。拼音段允许 Apple 显示的 ASCII 音节分隔空格 | 讯飞 `com.iflytek.inputmethod.iFlytekIME.pinyin`。沿用交接中的观察，拼音阶段要求 AX 中已提交的前缀保持原样，候选确认后逐段验证正文 |

OpenDesk 在当前 `WindowInfo` 上完成有界 AX 树遍历，再以唯一引用读取编辑框。每轮绑定应用启动身份、PID、窗口 ID、标题、几何及实际焦点。每次键入前用原生 AX 重查窗口、焦点、输入源、修饰键、光标和预期草稿。ESP32 只允许固定拼音字母、三个候选确认空格和一个逗号。每个 USB 请求只发一次，独立 IOHID 监听仅订阅该 USB 键盘。

遇到已有草稿，包括同一句测试文本，立即终止并保留内容。遇到改版、几何变化、候选歧义、AX 缺值、权限变化、IME 结果偏离或设备忙，重新预检。若键入已经尝试，只读对账并保留现场。若 AX 不再提供内容，可在获授权的整窗图像上分别校准编辑区和历史区，记录窗口内相对区域。布局变化或无法独立确认唯一编辑框及实际焦点时停止，视觉路径保留为只读诊断。

### 证据与依赖

- 内建本地夹具的证据写入 `.runtime/tests/esp32-usb-hid/macos-stage/` 下的独立目录，终端首行给出路径。旧诊断使用 `.runtime/tests/esp32-draft/`。Discord 的整窗可能含可见聊天内容，应留在本机。
- `hid-verification.json` 按单调时钟将每一笔固件 ACK 与 macOS 的按下和释放配对。`observation.json` 记录实时目标、完整 AX 搜索的角色统计、各阶段读回及停止原因。`visual.json` 用 Apple Vision 检查同一句位于编辑框区，以及整窗 OCR 在框外未识别到同句。截图与 OCR 均只作读回。
- Mac96 使用原有 C2 序列账本。内建 Runtime 从调用环境获得明确的文件路径、device 和 inode。旧诊断的原生工具通过相邻 `todo-user-vue` 工作区构建，入口验证协议源码哈希。两条路径均须保留原账本 inode 和内容。
