#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
MODE=manual
case "${1:-}" in
  '') ;;
  --replay) MODE=replay ;;
  *) echo 'Usage: run-synthetic-demo.sh [--replay]' >&2; exit 2 ;;
esac
[[ "$#" -le 1 ]] || exit 2
[[ "$(uname -s)" == Darwin ]] || { echo 'The signed desktop demo requires macOS.' >&2; exit 1; }
BASE="$ROOT/.runtime/tests/ai-customer-support"
mkdir -p "$BASE"
RUN="$(mktemp -d "$BASE/synthetic-demo.XXXXXX")"
SCRIPTS=examples/ai-customer-support/scripts
DEMO=tests/custom-ui/tools/support-assistant-demo
launcher='' launcher_start='' query='' query_start='' port=''
process_start() { LC_ALL=C ps -p "$1" -o lstart=; }
listeners() { /usr/sbin/lsof -nP -iTCP:"$1" -sTCP:LISTEN; }
native_processes() { /usr/bin/pgrep -fl 'support-chat$|opendesk-ui-host$|OpenDesk( Personal Menu)?[.]app/Contents/MacOS/opendesk$' || true; }
cleanup() {
  local status=$?
  trap - EXIT
  trap '' INT TERM
  # On an interrupted replay, stop just its verified launcher. The launcher
  # still owns and closes its own fixture and Runtime children.
  if [[ -n "$launcher" && "$(LC_ALL=C ps -p "$launcher" -o ppid= | tr -d ' ')" == "$$" &&
        "$(process_start "$launcher" || true)" == "$launcher_start" ]]; then
    kill -TERM "$launcher" 2>/dev/null || true
    wait "$launcher" || true
  fi
  node "$SCRIPTS/desktop-cleanup.mjs" "$RUN" "$status" "$$" "$port" '' '' '' '' "$query" "$query_start" || status=$?
  if [[ -n "$port" ]]; then listeners "$port" > "$RUN/owned-port-after.txt" || true; fi
  listeners 10100 > "$RUN/existing-10100-after.txt" || true
  native_processes > "$RUN/processes-after.txt"
  printf '合成演示证据 %s\n' "$RUN"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
unset REBUILD OPENDESK_APP OPENDESK_BINARY OPENDESK_SUPPORT_QUERY_CONFIG OPENDESK_SUPPORT_QUERY_PORT
unset OPENDESK_SUPPORT_PROJECT_ID OPENDESK_SUPPORT_QUERY_PROVIDER OPENDESK_SUPPORT_DRAFT_UNKNOWN_MODE
unset OPENDESK_SUPPORT_CONTROLLED_UNKNOWN_MODE
if /usr/bin/pgrep -f '/OpenDeskSupportChat.app/Contents/MacOS/support-chat$' >/dev/null; then
  echo 'The test chat is already running in another session.' >&2
  exit 1
fi
listeners 10100 > "$RUN/existing-10100-before.txt" || true
native_processes > "$RUN/processes-before.txt"
# The ordinary launcher can rebuild the shared fixture if it is older than its
# source. Require the already signed, corresponding development fixture here.
CHAT=.runtime/apps/OpenDeskSupportChat.app
CHAT_SOURCE=tests/custom-ui/tools/support-chat/main.swift
CHAT_BIN="$CHAT/Contents/MacOS/support-chat"
[[ -x "$CHAT_BIN" && ! "$CHAT_SOURCE" -nt "$CHAT_BIN" &&
   -s .runtime/apps/support-chat-source.sha256 ]] || { echo 'Prepare the signed development test chat before running the demo.' >&2; exit 1; }
shasum -a 256 -c .runtime/apps/support-chat-source.sha256 > "$RUN/fixture-source-check.log"
source scripts/macos_signing.sh
macos_signing_load verify
[[ "$MACOS_SIGNING_MODE" == development || "$MACOS_SIGNING_MODE" == release ]] || exit 1
for app in "$CHAT" "dist/OpenDesk.app" 'dist/OpenDesk.app/Contents/Helpers/OpenDesk UI.app'; do
  /usr/bin/codesign --verify --strict --deep "$app"
  /usr/bin/codesign -dv --verbose=4 "$app" >> "$RUN/signatures.log" 2>&1
done
shasum -a 256 "$SCRIPTS/run-synthetic-demo.sh" "$DEMO/query.mjs" "$DEMO/replay.js" \
  tests/custom-ui/ai-customer-support-r30b-native.js > "$RUN/demo-sha256.txt"
node "$DEMO/query.mjs" "$RUN" "$MODE" > "$RUN/query.log" 2>&1 &
query=$!
query_start="$(process_start "$query")"
for ((i=0;i<100;i++)); do
  [[ ! -s "$RUN/synthetic-ready.json" ]] || break
  kill -0 "$query" 2>/dev/null || exit 1
  sleep 0.1
done
port="$(node -p 'require(process.argv[1]).port' "$RUN/synthetic-ready.json")"
export OPENDESK_SUPPORT_QUERY_PORT="$port" OPENDESK_SUPPORT_PROJECT_ID=synthetic-support OPENDESK_SUPPORT_QUERY_PROVIDER=auto
# Keep the exact page that the ordinary launcher is about to authorize.
cp examples/ai-customer-support/preview/index.html "$RUN/preview-at-launch.html"
printf '合成回环演示，真实 Provider 为零。关闭助手窗口即结束。\n'
if [[ "$MODE" == manual ]]; then
  printf '在「知识库」停留时，给客户一添加来信「APP里都有哪些类型的壁纸可以选？」。\n'
fi
"$SCRIPTS/run-desktop.sh" > "$RUN/launch.log" 2>&1 &
launcher=$!
launcher_start="$(process_start "$launcher")"
actual=''
for ((i=0;i<200;i++)); do
  actual="$(sed -n 's/^R2.3 evidence: //p' "$RUN/launch.log")"
  [[ -z "$actual" || ! -s "$actual/owned-processes.json" || ! -s "$actual/events.jsonl" ]] || break
  kill -0 "$launcher" 2>/dev/null || { cat "$RUN/launch.log" >&2; exit 1; }
  sleep 0.1
done
[[ "$actual" == "$BASE/desktop/runs/"* && -s "$actual/owned-processes.json" && -s "$actual/events.jsonl" ]]
ln -s "$actual" "$RUN/native"
# Bind the controller to this launcher and its separate loopback instance.
node -e 'const a=require(process.argv[1]), b=require(process.argv[2]);
  if(a.launcher!==Number(process.argv[3]) || b.pid!==Number(process.argv[4])) process.exit(1)' \
  "$actual/owned-processes.json" "$RUN/synthetic-ready.json" "$launcher" "$query"
preview_sha="$(node -p 'require(process.argv[1]).previewSha256' "$actual/launch.json")"
printf '%s  %s\n' "$preview_sha" "$RUN/preview-at-launch.html" > "$RUN/preview-at-launch.sha256"
shasum -a 256 -c "$RUN/preview-at-launch.sha256"
if [[ "$MODE" == replay ]]; then
  OPENDESK_SUPPORT_ORDINARY_RUN="$actual" OPENDESK_SUPPORT_SYNTHETIC_DIR="$RUN" \
    ./scripts/run_macos_stable.sh -script "$DEMO/replay.js" -console-mode script -log-dir "$RUN/controller" \
      > "$RUN/controller.log" 2>&1 || {
      tail -30 "$RUN/controller.log" >&2
      exit 1
    }
fi
wait "$launcher"
shasum -a 256 -c "$actual/artifact-sha256.txt" "$actual/source-sha256.txt" > "$RUN/loaded-files-after.log"
