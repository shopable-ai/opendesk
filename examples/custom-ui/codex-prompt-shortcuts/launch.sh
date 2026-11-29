#!/bin/bash
set -eu

if [[ $(/usr/bin/uname -s) != Darwin ]]; then
  echo '提示词快捷栏的外置包仅支持 macOS。' >&2
  exit 1
fi
bundle_dir=$(cd -P -- "$(/usr/bin/dirname -- "$0")" && pwd)
runtime=${OPENDESK_PROMPT_SHORTCUTS_RUNTIME:-/Applications/OpenDesk.app/Contents/MacOS/opendesk}
if [[ "$runtime" != /* || ! -x "$runtime" || ! -f "$runtime" ]]; then
  echo '未找到 OpenDesk Runtime。请先安装 OpenDesk 到 /Applications，再启动快捷栏。' >&2
  exit 1
fi

umask 077
library_dir=${OPENDESK_SHORTCUTS_LIBRARY_DIR:-"$HOME/Library/Application Support/OpenDesk/codex-prompt-shortcuts"}
if [[ "$library_dir" != /* ]]; then
  echo '提示词库目录必须是绝对路径。' >&2
  exit 1
fi
/bin/mkdir -p -- "$library_dir"
# Hold the same lock across Runtime exec. A duplicate never reaches its script takeover code.
exec 9>>"$library_dir/launcher.lock"
if /usr/bin/lockf -s -t 0 9; then
  cd -- "$bundle_dir"
  exec "$runtime" -ui -script "$bundle_dir/external.js" -console-mode script -timeout 0
else
  status=$?
  if [[ $status = 75 ]]; then
    echo '提示词快捷栏已在运行。可回到现有窗口，或从快捷栏管理器退出后重新打开。' >&2
  else
    echo "无法锁定提示词快捷栏启动器（状态 $status）。" >&2
  fi
  exit "$status"
fi
