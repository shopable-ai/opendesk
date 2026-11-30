# 提示词快捷栏版本记录

## 0.1.11-dev · 2026-11-30

这是 macOS 外置提示词快捷栏的本地可用基线。用户在真实 OpenCode 和 Codex 窗口中点按快捷按钮，确认前几次正文写入目标输入框，随后出现停止写入。保留此版以便恢复已用过的输入和窗口跟随实现。三款应用的连续输入和完整实窗验收尚未结束。

- **行为。** 浮栏随已确认的原生前台窗口定位，随后准备该窗口的编辑器引用。目标草稿框已有焦点且 UTF-16 选区可读时，正文插入光标处，有选区时只替换选中文字。按钮只填写草稿。
- **实际加载。** 隔离的签名 OpenDesk 2.2.1 从一级菜单加载已安装的 0.1.11-dev，进入自动跟随。两次菜单点击对应同一个快捷栏 Execution 和 helper。日用 OpenDesk 2.0.1 当时仍运行已安装的 0.1.2-dev，版本排查需核对菜单实际加载的脚本。仓库的固定开发入口另已实跑并默认发现隔离 OpenCode。
- **输入与已知限制。** 隔离 OpenCode 的独立 SQLite 读回精确匹配前两条示例正文依次追加，窗口仍是未发送草稿。候选随后记录第三次点击的 `READBACK_MISMATCH / unknown`，后续点击被 `INPUT_BLOCKED` 拦下。该试次的鼠标事件未经探针见证，剪贴板版本发生变化，无法据此归因第三次失败，也无法确认 Codex 的停止原因。遇到这种提示时先检查现有草稿，所需正文可以从管理器显式复制。
- **验证范围。** 已检查隔离 OpenCode 空稿、三条快捷按钮和发送键的原生同屏截图。Codex 的输入成功为用户实测反馈。双 Codex 窗口切换、Claude 桌面 Code、管理器自然返回和三款应用的受控连续输入均待补齐。定向 Node 测试 701 通过、3 跳过，Go 的 `internal/linkapp` 和 `pkg/customui` 通过。

### 恢复与核对

在仓库根目录用 `git log --format='%h %s' -- examples/custom-ui/codex-prompt-shortcuts/VERSIONS.zh-CN.md` 找到 0.1.11-dev 对应提交。优先用已存的 ZIP，或从该提交的源码快照在仓库根目录生成 `/bin/bash scripts/package_prompt_shortcuts_macos.sh --linked-app`。安装到隔离的兼容 OpenDesk，核对清单版本和 Execution 入口哈希，再从一级菜单启动。工作树已包含该提交时，也可从仓库根目录运行 `./dist/development/opendesk -app ./examples/custom-ui/codex-prompt-shortcuts -console-mode script`。固定开发入口使用源码目录，菜单使用安装副本。具体入口见 [安装与试用](INSTALL.zh-CN.md)。

- ZIP SHA-256 为 `408e20e9a5ebd9e8909a69bc9ffbda9bc44d45b73913f243eee0c99f0f54c18f`。
- `app-mode.js` SHA-256 为 `123887456317c2398eeaf7b1833259ac29753bbabe8682304fd97f6ba5ab8b7c`。其余载荷文件的哈希见本地 `A1/installed-sha256.txt`。
- 本机 ZIP、菜单回执、源码测试、截图和脱敏读回在仓库的 `.runtime/tests/prompt-shortcuts-desktop/current-a1-a6-20261130.CfDkAq99/`。签名宿主、helper 与 UI host 的构建指纹见同目录下的 `candidate-native-provenance.txt`。
