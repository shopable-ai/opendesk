#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${1:-60844}"
BASE_URL="http://127.0.0.1:${PORT}"
ARTIFACT_BASE="${ROOT_DIR}/artifacts/browser-stack-http-smoke"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
RUN_DIR="${ARTIFACT_BASE}/${TIMESTAMP}"
SERVER_LOG="${RUN_DIR}/server.log"
UPGRADED_JSON="${RUN_DIR}/upgraded.json"
PLAYWRIGHT_JSON="${RUN_DIR}/playwright.json"
REPORT_JSON="${RUN_DIR}/report.json"
PID_FILE="${RUN_DIR}/server.pid"

mkdir -p "${RUN_DIR}"

cleanup() {
  if [[ -f "${PID_FILE}" ]]; then
    PID="$(cat "${PID_FILE}")"
    if kill -0 "${PID}" >/dev/null 2>&1; then
      kill "${PID}" >/dev/null 2>&1 || true
      wait "${PID}" 2>/dev/null || true
    fi
  fi
}
trap cleanup EXIT

cd "${ROOT_DIR}"

go run . -http -port "${PORT}" >"${SERVER_LOG}" 2>&1 &
SERVER_PID=$!
echo "${SERVER_PID}" >"${PID_FILE}"

READY=0
for _ in $(seq 1 60); do
  if curl -fsS "${BASE_URL}/status" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [[ "${READY}" != "1" ]]; then
  echo "HTTP smoke server did not become ready. See ${SERVER_LOG}" >&2
  exit 1
fi

python3 examples/browser_stack_http_e2e_smoke.py "${BASE_URL}" upgraded >"${UPGRADED_JSON}"
python3 examples/browser_stack_http_e2e_smoke.py "${BASE_URL}" playwright >"${PLAYWRIGHT_JSON}"

python3 - <<'PY' "${UPGRADED_JSON}" "${PLAYWRIGHT_JSON}" "${RUN_DIR}" >"${REPORT_JSON}"
import json
import pathlib
import sys

upgraded_path = pathlib.Path(sys.argv[1])
playwright_path = pathlib.Path(sys.argv[2])
run_dir = sys.argv[3]

with upgraded_path.open('r', encoding='utf-8') as f:
    upgraded = json.load(f)
with playwright_path.open('r', encoding='utf-8') as f:
    playwright = json.load(f)

result = {
    'ok': bool(upgraded.get('ok')) and bool(playwright.get('ok')),
    'stack': 'mixed-http-smoke',
    'selectedApp': None,
    'skipped': False,
    'runtimeNote': 'This wrapper proves /executions HTTP transport and stack routing across upgraded and playwright shim paths.',
    'finalStatus': 'succeeded' if upgraded.get('ok') and playwright.get('ok') else 'failed',
    'executionId': {
        'upgraded': upgraded.get('executionId'),
        'playwright': playwright.get('executionId'),
    },
    'artifactDir': run_dir,
    'proofLevel': 'real-environment proof',
    'boundaryNote': 'This wrapper aggregates HTTP execution-path evidence only; it does not prove full Playwright runtime semantics.',
    'runs': {
        'upgraded': upgraded,
        'playwright': playwright,
    },
}
print(json.dumps(result, ensure_ascii=False, indent=2))
PY

echo "Browser stack HTTP smoke complete"
echo "Run directory: ${RUN_DIR}"
echo "Server log: ${SERVER_LOG}"
echo "Upgraded result: ${UPGRADED_JSON}"
echo "Playwright result: ${PLAYWRIGHT_JSON}"
echo "Unified report: ${REPORT_JSON}"
cat "${REPORT_JSON}"
