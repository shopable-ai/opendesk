#!/bin/zsh
set -euo pipefail
umask 077

if (( $# != 2 )) || [[ "$2" != --prepare && "$2" != --live ]]; then
  print -u2 'Usage: zsh run-prompt-focus.zsh CANDIDATE.app --prepare|--live'
  exit 2
fi
tools_dir=${0:A:h}
repo=${tools_dir:h:h:h:h}
candidate=${1:A}
root="$repo/.runtime/tests/prompt-shortcuts-focus"
if [[ "$candidate" != "$repo/.runtime/"*.app ]]; then
  print -u2 'Use a signed development candidate under the repository .runtime directory.'
  exit 2
fi
main="$candidate/Contents/MacOS/opendesk"
host_exe="$candidate/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
[[ -x "$main" && -x "$host_exe" ]]
codesign --verify --deep --strict "$candidate"
mkdir -p "$root"
run=$(mktemp -d "$root/live-focus.XXXXXXXX")
print -r -- "$run"
fixture_app="$run/Synthetic Input Target.app"
fixture="$fixture_app/Contents/MacOS/fixture"
source_dir="$repo/examples/custom-ui/codex-prompt-shortcuts"
scripts="$run/package/tools/prompt-shortcuts"
mkdir -p "$fixture_app/Contents/MacOS" "$run/package/tools" "$run/home" "$run/data/analytics" "$run/library" "$run/runtime"
cp -R "$source_dir" "$scripts"
xcrun swiftc -warnings-as-errors "$tools_dir/prompt-focus-target.swift" -o "$fixture"
xcrun swiftc -warnings-as-errors "$tools_dir/prompt-focus-probe.swift" -o "$run/prompt-focus-probe"
cat > "$fixture_app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.opendesk.synthetic-input-test</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleName</key><string>Synthetic Input Target</string></dict></plist>
PLIST
codesign --sign - "$fixture_app"
cat > "$run/package/main.js" <<'JS'
'use strict';
const scriptDir=File.join(Execution.scriptDir,'tools','prompt-shortcuts');
const script=File.join(scriptDir,'tool.js');
(0,eval)(File.read(script)+'\n//# sourceURL='+script);
console.log('FOCUS_REGRESSION_LOADED='+script);
const session=await OpenDeskPromptShortcuts.createSession({scriptDir,hostManaged:true});
await session.run();
JS
node - "$run" <<'JS'
const fs = require('node:fs');
const run = process.argv[2];
const body = ' · 焦点回归 😀';
fs.writeFileSync(run + '/expected.txt', 'Synthetic input. Must stay unchanged.' + body);
fs.writeFileSync(run + '/targets.json', JSON.stringify({schemaVersion:1,profiles:[{
  id:'focus-fixture',name:'Focus Fixture',app:{bundleId:'com.opendesk.synthetic-input-test'},
  layout:{sidebarWidth:0,gap:16,top:16,bottom:16,right:16},inputMode:'paste',
  editorDiscovery:{role:'textField',nativeRole:'AXTextArea',maxDepth:24}
}]}));
fs.writeFileSync(run + '/library/library.json', JSON.stringify({schemaVersion:1,revision:0,
  prompts:[{id:'ps_00000000',body,label:'合成',name:'合成验证',enabled:true,order:0}],
  settings:{appBundleId:'',offsetX:0,offsetY:0}
}));
JS
print -r -- '{"schemaVersion":1,"state":"denied"}' > "$run/data/analytics/consent.json"
cmp "$scripts/tool.js" "$source_dir/tool.js"
shasum -a 256 "$main" "$host_exe" "$run/package/main.js" "$scripts/tool.js" "$source_dir/tool.js" > "$run/loaded-hashes.txt"
[[ "$2" == --live ]] || exit 0

# Share the lease with the other desktop probes. Never enter or clear a foreign lease.
lease="$repo/.runtime/tests/configurable-tool-menu/.desktop-input-active"
mkdir -p "${lease:h}"
if ! mkdir "$lease"; then exit 3; fi
target='' runtime='' alias_dir=''
owns_exe() { [[ "$(/bin/ps -ww -p "$1" -o comm= | sed 's/^[[:space:]]*//')" == "$2" ]]; }
finish() {
  set +e
  if [[ -n "$runtime" ]] && owns_exe "$runtime" "$main"; then kill -TERM "$runtime"; wait "$runtime"; fi
  if [[ -n "$target" ]] && owns_exe "$target" "$fixture"; then kill -TERM "$target"; wait "$target"; fi
  if [[ -n "$alias_dir" ]]; then
    [[ ! -L "$alias_dir/h" ]] || unlink "$alias_dir/h"
    rmdir "$alias_dir"
  fi
  if [[ -f "$lease/owner.txt" && $(<"$lease/owner.txt") == "$run" ]]; then
    rm "$lease/owner.txt"
    rmdir "$lease"
  fi
}
trap finish EXIT
trap 'exit 130' TERM INT HUP
print -r -- "$run" > "$lease/owner.txt"
# The native UI socket needs a short path; its actual directory remains in the run.
alias_dir=$(mktemp -d /tmp/odf.XXXXXX)
ln -s "$run/home" "$alias_dir/h"
"$fixture" > "$run/fixture.log" 2>&1 &
target=$!
sleep .6
env HOME="$alias_dir/h" CFFIXED_USER_HOME="$alias_dir/h" \
  XDG_CONFIG_HOME="$run/home/.config" XDG_DATA_HOME="$run/home/.local/share" XDG_CACHE_HOME="$run/home/.cache" \
  OPENDESK_APP_DATA_DIR="$run/data" OPENDESK_SHORTCUTS_LIBRARY_DIR="$run/library" \
  OPENDESK_SHORTCUTS_TARGET_CONFIG="$run/targets.json" OPENDESK_SHORTCUTS_INPUT_METHOD=type OPENDESK_SHORTCUTS_TRACE_FOLLOW=1 \
  "$main" -ui -script "$run/package/main.js" -console-mode script -log-dir "$run/runtime" > "$run/app.log" 2>&1 &
runtime=$!
for i in {1..60}; do
  if rg -q 'CODEX_SHORTCUT_READY=.*"visible":true' "$run/app.log"; then break; fi
  if (( i == 60 )) || ! owns_exe "$runtime" "$main"; then tail -20 "$run/app.log"; exit 4; fi
  sleep .15
done
rg -Fq "FOCUS_REGRESSION_LOADED=$scripts/tool.js" "$run/app.log"
rg -Fq 'CODEX_SHORTCUT_MODE=MENU_FOLLOW' "$run/app.log"
owns_exe "$runtime" "$main" && owns_exe "$target" "$fixture" || exit 5
host=$(node -e 'const line = require("node:fs").readFileSync(process.argv[1], "utf8").match(/CODEX_SHORTCUT_READY=(\{[^\r\n]+\})/); if (line) process.stdout.write(String(JSON.parse(line[1]).hostPid))' "$run/app.log")
[[ "$host" == <-> ]] && owns_exe "$host" "$host_exe" || exit 5
[[ "$(/bin/ps -p "$host" -o ppid= | tr -d ' ')" == "$runtime" ]] || exit 5
/bin/ps -ww -o pid=,ppid=,comm= -p "$runtime,$host,$target" > "$run/loaded-processes.txt"
probe=("$run/prompt-focus-probe" "$target" "$fixture" "$host" "$host_exe" "$run" "$lease")
"${probe[@]}" preflight | tee "$run/preflight.txt"
"${probe[@]}" click 2> "$run/click-errors.txt" | tee "$run/click-result.txt"
