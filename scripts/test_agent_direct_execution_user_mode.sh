#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

STAMP="$(date +%Y%m%d_%H%M%S)"
ARTIFACT_ROOT="$ROOT_DIR/artifacts/tests/agent-direct-user-$STAMP"
mkdir -p "$ARTIFACT_ROOT"

pass() {
  printf '[PASS] %s\n' "$1"
}

fail() {
  printf '[FAIL] %s\n' "$1" >&2
  exit 1
}

assert_file() {
  local path="$1"
  [[ -f "$path" ]] || fail "missing file: $path"
}

echo "[INFO] artifact root: $ARTIFACT_ROOT"

INLINE_DIR="$ARTIFACT_ROOT/inline"
STDIN_DIR="$ARTIFACT_ROOT/stdin"
FILE_DIR="$ARTIFACT_ROOT/file"
SAVED_SCRIPT="$ARTIFACT_ROOT/stdin-last-script.js"

echo "[STEP] wrapper inline direct execution"
REBUILD=1 ./scripts/run_macos_stable.sh \
  -script-text "console.log('agent-user-inline')" \
  -log-dir "$INLINE_DIR" \
  -timeout 1 || fail "wrapper inline direct execution"
assert_file "$INLINE_DIR/summary.json"
assert_file "$INLINE_DIR/stdout.log"
grep -q '"success": true' "$INLINE_DIR/summary.json" || fail "inline summary missing success"
grep -q "agent-user-inline" "$INLINE_DIR/stdout.log" || fail "inline stdout missing expected log"
pass "wrapper inline direct execution"

echo "[STEP] wrapper stdin direct execution"
printf "console.log('agent-user-stdin')\n" | \
  REBUILD=0 ./scripts/run_macos_stable.sh \
    -script-stdin \
    -log-dir "$STDIN_DIR" \
    -save-last-script "$SAVED_SCRIPT" \
    -timeout 1 || fail "wrapper stdin direct execution"
assert_file "$STDIN_DIR/summary.json"
assert_file "$STDIN_DIR/stdout.log"
assert_file "$SAVED_SCRIPT"
grep -q '"success": true' "$STDIN_DIR/summary.json" || fail "stdin summary missing success"
grep -q "agent-user-stdin" "$STDIN_DIR/stdout.log" || fail "stdin stdout missing expected log"
grep -q "agent-user-stdin" "$SAVED_SCRIPT" || fail "saved script missing expected content"
pass "wrapper stdin direct execution"

echo "[STEP] wrapper file execution compatibility"
REBUILD=0 ./scripts/run_macos_stable.sh \
  -script examples/agent_direct_smoke.js \
  -log-dir "$FILE_DIR" \
  -timeout 1 || fail "wrapper file execution compatibility"
assert_file "$FILE_DIR/summary.json"
assert_file "$FILE_DIR/stdout.log"
grep -q '"success": true' "$FILE_DIR/summary.json" || fail "file summary missing success"
grep -q "agent-direct-smoke:end" "$FILE_DIR/stdout.log" || fail "file stdout missing expected log"
pass "wrapper file execution compatibility"

echo "[INFO] user-mode agent direct execution smoke passed"
echo "[INFO] inline log dir: $INLINE_DIR"
echo "[INFO] stdin log dir: $STDIN_DIR"
echo "[INFO] file log dir: $FILE_DIR"
