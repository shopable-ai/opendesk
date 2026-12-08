#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

STAMP="$(date +%Y%m%d_%H%M%S)"
ARTIFACT_ROOT="$ROOT_DIR/artifacts/tests/agent-direct-$STAMP"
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

echo "[STEP] go test ."
go test . || fail "go test ."
pass "go test ."

INLINE_RUN_DIR="$ARTIFACT_ROOT/inline"
STDIN_RUN_DIR="$ARTIFACT_ROOT/stdin"
STDIN_SNAPSHOT="$ARTIFACT_ROOT/stdin-last-script.js"

echo "[STEP] stable wrapper inline execution"
REBUILD=1 ./scripts/run_macos_stable.sh \
  -script-text "console.log('agent-inline-smoke')" \
  -log-dir "$INLINE_RUN_DIR" \
  -timeout 1 || fail "stable wrapper inline execution"
pass "stable wrapper inline execution"

assert_file "$INLINE_RUN_DIR/summary.json"
assert_file "$INLINE_RUN_DIR/script_snapshot.js"
assert_file "$INLINE_RUN_DIR/stdout.log"
assert_file "$INLINE_RUN_DIR/stderr.log"
grep -q '"success": true' "$INLINE_RUN_DIR/summary.json" || fail "inline summary missing success"
grep -q "agent-inline-smoke" "$INLINE_RUN_DIR/stdout.log" || fail "inline stdout missing expected log"
pass "inline artifacts verified"

echo "[STEP] stable wrapper stdin execution"
printf "console.log('agent-stdin-smoke')\n" | \
  REBUILD=0 ./scripts/run_macos_stable.sh \
    -script-stdin \
    -log-dir "$STDIN_RUN_DIR" \
    -save-last-script "$STDIN_SNAPSHOT" \
    -timeout 1 || fail "stable wrapper stdin execution"
pass "stable wrapper stdin execution"

assert_file "$STDIN_RUN_DIR/summary.json"
assert_file "$STDIN_RUN_DIR/script_snapshot.js"
assert_file "$STDIN_RUN_DIR/stdout.log"
assert_file "$STDIN_RUN_DIR/stderr.log"
assert_file "$STDIN_SNAPSHOT"
grep -q '"success": true' "$STDIN_RUN_DIR/summary.json" || fail "stdin summary missing success"
grep -q "agent-stdin-smoke" "$STDIN_RUN_DIR/stdout.log" || fail "stdin stdout missing expected log"
grep -q "agent-stdin-smoke" "$STDIN_SNAPSHOT" || fail "stdin saved snapshot missing expected content"
pass "stdin artifacts verified"

echo "[INFO] agent direct execution smoke passed"
echo "[INFO] inline log dir: $INLINE_RUN_DIR"
echo "[INFO] stdin log dir: $STDIN_RUN_DIR"
