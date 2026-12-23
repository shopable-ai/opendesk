# 提示词快捷栏安装与更新

## 从 OpenDesk 菜单安装

### macOS

提示词快捷栏 1.0.17 适用于 OpenDesk 2.19.0。安装文件名为 `OpenDesk-Prompt-Shortcuts-1.0.17.zip`。

1. 打开「应用程序」里的 OpenDesk。初次安装可直接继续。更新前先在「提示词管理」处理草稿，备份现有词库和恢复记录，再从管理器正常退出旧版。 [备份位置](#已有提示词和草稿)
2. 在菜单栏打开 OpenDesk，选择「小应用 → 安装小应用…」，输入版本化的 `OpenDesk-Prompt-Shortcuts-<版本>.zip` 的本地绝对路径或 HTTPS 链接。核对预览中的名称、版本和来源，选择「安装应用」或「替换小应用」。
3. 从 OpenDesk 菜单打开「提示词快捷栏」。如果一级菜单没有显示，在「管理小应用…」中打开或固定到菜单。

## 安装后冒烟

1. 打开 Antigravity 的空白新会话和侧栏，确认整条竖栏位于窗口内，首条建议、输入框和常用按钮都露出。
2. 切到 Finder，确认竖栏整条消失，并点击原位置下方的一项安全控件，确认 Finder 正常响应。
3. 切回同一个 Antigravity 窗口，确认竖栏只出现一次并恢复到原位。

## 已有提示词和草稿

更新前备份整个 `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/`，包含词库、草稿及已有恢复记录。需要回退时，保存并退出当前实例，再通过同一菜单导入留存的旧版 ZIP。 [历史词库、迁移与恢复](MAINTAINERS.zh-CN.md#数据目录迁移和恢复)
