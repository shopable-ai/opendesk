---
name: install-opendesk-prompt-shortcuts
description: 打包、导入、更新或核验 macOS OpenDesk「提示词快捷栏」。用户说编译或安装快捷栏，或要求同时更新 OpenDesk 和快捷栏时使用。快捷栏交付为 OpenDesk「小应用」导入的版本化 ZIP。
---

# 安装 OpenDesk 提示词快捷栏

日常交付使用 OpenDesk「小应用」的 ZIP 安装和升级入口。用户只说「编译」「安装到系统」或将它与 OpenDesk 一起更新时，快捷栏仍走 ZIP 导入路径。只有用户明确要求独立 Finder 验证包时，才为该专项构建 macOS 应用包。OpenDesk 主产品的编译、版本和系统安装按主产品规范独立执行。

1. 从仓库根目录读取 [快捷栏安装说明](../../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md) 和 [快捷栏清单](../../../apps/codex-prompt-shortcuts/opendesk.app.json)。核对应用 ID `com.opendesk.prompt-shortcuts.dev`、脚本版本和 `runtime.minVersion`，检查现有 OpenDesk 安装是否兼容。
2. 从仓库根目录运行下方命令，记录返回的 `OpenDesk-Prompt-Shortcuts-<版本>.zip` 绝对路径。用 `unzip -t` 检查归档，并核对 ZIP 内清单的 ID 和版本。

   ```bash
   ZIP=$(/bin/bash scripts/package_prompt_shortcuts_macos.sh --linked-app) &&
     /usr/bin/unzip -t "$ZIP" &&
     /bin/bash tests/prompt-shortcuts-release/tools/menu/check-linked-zip.sh "$ZIP"
   ```

   只对可信的本地构建运行此检查，包括旧版兼容包。检查使用 ZIP 内的脚本模拟普通菜单冷启动、二次打开、切换窗口和权限不可用，结果和 ZIP 摘要写入 `.runtime/tests/prompt-shortcuts-release/`。失败时保留现有安装，修复该候选并重新打包。

3. 若同一版本已导入且安装载荷与本轮 ZIP 一致，直接复用并核验。需要安装或替换时，按安装说明保留词库和草稿，从快捷栏管理器正常退出正在运行的旧实例。再通过 OpenDesk 菜单栏「小应用 → 安装小应用…」导入 ZIP 的绝对路径，核对预览中的名称、版本和来源，选择「安装应用」或「替换小应用」。
4. 从 OpenDesk 菜单启动「提示词快捷栏」。核对安装副本的清单版本及载荷，并确认 OpenDesk 的小应用 helper 实际加载该副本。按[安装后冒烟](../../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md#安装后冒烟)在同一合格前台窗口实点冷启动和二次打开，分别核对唯一竖栏和管理窗口隐藏。交付时给出 ZIP 路径、已导入版本和两次实点结果。
