#!/bin/bash
# Run the repository's menu regressions against a trusted local release ZIP.
set -euo pipefail
umask 077
repo=$(cd "$(dirname "$0")/../../../.." && pwd -P)
if [[ $# -lt 1 || $# -gt 2 || ! -f "$1" || ( $# -eq 2 && "$2" != --codex ) ]]; then
  echo "Usage: bash $0 /path/to/OpenDesk-Prompt-Shortcuts-<version>.zip [--codex]" >&2
  exit 2
fi
parent="$repo/.runtime/tests/prompt-shortcuts-release"
mkdir -p "$parent"
run=$(mktemp -d "$parent/menu.XXXXXXXX")
app="$run/apps/codex-prompt-shortcuts"
tests="$run/tests/custom-ui"
mkdir -p "$app" "$tests/fixtures"

# Preserve the fixture's relative paths. Only the demo data comes from the
# checkout. Never substitute local production scripts for missing ZIP members.
cp "$repo"/tests/custom-ui/{codex-prompt-shortcuts,prompt-shortcuts-menubar}.test.cjs "$tests/"
cp "$repo/tests/custom-ui/fixtures/prompt-shortcuts-vm.cjs" "$tests/fixtures/"
cp "$repo/apps/codex-prompt-shortcuts/message-demo.json" "$app/"
/usr/bin/unzip -p "$1" OpenDesk-Prompt-Shortcuts/opendesk.app.json > "$app/opendesk.app.json"
node - "$app/opendesk.app.json" <<'JS'
const assert = require('node:assert/strict');
const manifest = require(process.argv[2]);
assert.equal(manifest.id, 'com.opendesk.prompt-shortcuts.dev');
assert.equal(manifest.entry, 'app-mode.js');
assert.equal(manifest.window.mainId, 'promptToolbar');
assert.equal(manifest.singleInstance, true);
JS
for file in app-mode.js app-settings.js browser-library.js lock.js manager-window.js \
            presentation.js recovery.js targets.js tool.js voice-buffer-client.js; do
  /usr/bin/unzip -p "$1" "OpenDesk-Prompt-Shortcuts/$file" > "$app/$file"
done
echo "Menu test evidence: $run"
if [[ ${2:-} == --codex ]]; then
  /usr/bin/unzip -p "$1" OpenDesk-Prompt-Shortcuts/insert.js > "$app/insert.js"
  mkdir -p "$app/assets"
  /usr/bin/unzip -p "$1" OpenDesk-Prompt-Shortcuts/assets/manager.html > "$app/assets/manager.html"
  node - "$app" <<'JS'
const dir = process.argv[2], fs = require('node:fs');
const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(dir+'/assets/manager.html')).digest('hex');
require('node:assert/strict').ok(fs.readFileSync(dir+'/manager-window.js','utf8').includes(`const SHA256 = '${hash}'`));
JS
fi
/usr/bin/shasum -a 256 "$1" | tee "$run/archive.sha256"
cd "$run"
node --test --test-reporter=tap \
  --test-name-pattern='^ordinary OpenDesk menu |^linked macOS product menu |^linked macOS menu leaves both windows hidden' \
  tests/custom-ui/{codex-prompt-shortcuts,prompt-shortcuts-menubar}.test.cjs | tee menu.tap
# A renamed test or empty selection must not silently qualify a package.
for name in 'linked macOS product menu' 'linked macOS menu leaves both windows hidden' \
            'ordinary OpenDesk menu cold start and second-instance open over Codex' \
            'ordinary OpenDesk menu cold start and second-instance open over Finder'; do
  if ! grep -E '^ok [0-9]+ - ' menu.tap | grep -Ev '# (SKIP|TODO)' | grep -Fq " - $name"; then
    echo "Missing passing menu test: $name" >&2
    exit 1
  fi
done
if [[ ${2:-} == --codex ]]; then
  node --test --test-reporter=tap \
    --test-name-pattern='^Codex recovery |^desktop Codex |^desktop settings follow |^desktop pending Codex |^desktop unknown menu dispatch ' \
    tests/custom-ui/codex-prompt-shortcuts.test.cjs | tee codex.tap
  for name in 'checks application focus independently: missing' 'settles a delayed exact paste once: original' \
              'reproduces five installed failures' 'failed read: same text new owner' 'failed read: window' \
              'already delivered text survives read timeout without duplicate input: paste=true' \
              'already delivered text survives read timeout without duplicate input: paste=false' \
               'same-process four clicks retrieve each full body: delayed' 'same-process four clicks retrieve each full body: stale' \
               'same-window late text with moved selection' 'refuses inconsistent second read of the original editor' \
              'cross-window settlement checks both windows and version: none' 'settings recheck reads the original editor' \
              'full pending text is selectable' 'refuses a false promise' 'keeps an unknown menu protected' \
              'without global scans' 'in a different window' 'desktop settings follow'; do
    if ! grep -E '^ok [0-9]+ - ' codex.tap | grep -Ev '# (SKIP|TODO)' | grep -Fq "$name"; then
      echo "Missing passing Codex test: $name" >&2
      exit 1
    fi
  done
fi
