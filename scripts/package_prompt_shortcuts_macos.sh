#!/bin/bash
set -euo pipefail

repo=$(cd -P -- "$(/usr/bin/dirname -- "$0")/.." && pwd)
source_dir="$repo/apps/codex-prompt-shortcuts"
output_dir="$repo/.runtime/packages"
/bin/mkdir -p -- "$output_dir"
out=$(/usr/bin/mktemp -d "$output_dir/prompt-shortcuts-macos.XXXXXXXX")
name=OpenDesk-Prompt-Shortcuts
payload="$out/$name"
/bin/mkdir -p -- "$payload/assets"

# Explicit runtime files. Development fixtures and tests stay in the repository.
files=( INSTALL.zh-CN.md assets/manager.html assets/opendesk-logo.png external.js insert.js
        launch.sh lock.js manager-window.js presentation.js recovery.js storage.js targets.js tool.js )
archive_name="$name.zip"
case "${1:-}" in
  '') ;;
  --linked-app)
    version=$(/usr/bin/plutil -extract version raw -o - "$source_dir/opendesk.app.json")
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]] || exit 1
    archive_name="$name-$version.zip"
    files=( opendesk.app.json app-mode.js app-settings.js browser-library.js external.js insert.js lock.js main.js
            manager-window.js presentation.js preview.js recovery.js storage.js targets.js tool.js voice-buffer-client.js
            assets/manager.html assets/opendesk-logo.png assets/tray.ico assets/prompt-shortcuts-template.png )
    ;;
  *) echo "Usage: $0 [--linked-app]" >&2; exit 2 ;;
esac
for file in "${files[@]}"; do
  input="$source_dir/$file"
  [[ "$file" != INSTALL.zh-CN.md ]] || input="$source_dir/docs/LEGACY-TRIAL.zh-CN.md"
  if [[ ! -f "$input" || -L "$input" ]]; then
    echo "Missing or invalid Prompt Shortcuts file: $file" >&2
    exit 1
  fi
  mode=644
  [[ "$file" != launch.sh ]] || mode=755
  /usr/bin/install -m "$mode" "$input" "$payload/$file"
  TZ=UTC /usr/bin/touch -t 200001010000 "$payload/$file"
done

# No filesystem-specific metadata, host path, or directory entries in the ZIP.
cd -- "$out"
archived=( "${files[@]/#/$name/}" )
TZ=UTC /usr/bin/zip -q -X -D "$archive_name" "${archived[@]}"
echo "$out/$archive_name"
