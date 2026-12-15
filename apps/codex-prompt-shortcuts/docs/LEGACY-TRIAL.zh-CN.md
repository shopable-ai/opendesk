# macOS 旧试用 ZIP

不带版本号的 `OpenDesk-Prompt-Shortcuts.zip` 是共享 macOS Runtime 的独立脚本试用包。用 Finder 解压，在解压后的 `OpenDesk-Prompt-Shortcuts` 目录运行以下命令体验管理与显式复制。

~~~sh
OPENDESK_CODEX_SHORTCUTS_MODE=copy /bin/bash ./launch.sh
~~~

默认使用 `/Applications/OpenDesk.app/Contents/MacOS/opendesk`。维护者可通过绝对路径指定兼容的 `OPENDESK_PROMPT_SHORTCUTS_RUNTIME` 与隔离的 `OPENDESK_SHORTCUTS_LIBRARY_DIR`。并行测试分别使用自己的解压目录、库及合成数据。试用完成后从管理器退出。要换 ZIP，先退出并备份旧库，再更换解压目录。

旧试用默认词库为 `~/Library/Application Support/OpenDesk/codex-prompt-shortcuts/`。退出后可备份整个目录，保留词库及草稿恢复记录。
