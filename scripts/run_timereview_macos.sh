#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd -P)"
runtime="$repo_root/dist/development/opendesk"
state_root="$repo_root/.runtime/apps/timereview-dev"
if [[ ! -x "$runtime" ]]; then
  echo 'TimeReview requires the signed development Runtime in dist/development.' >&2
  exit 1
fi

umask 077
helper="$("$repo_root/scripts/build_timereview_helper.sh")"
mkdir -p "$repo_root/apps/timereview/bin" "$state_root"
/usr/bin/install -C -m 0700 "$helper" "$repo_root/apps/timereview/bin/timereview-helper"
run_root="$(mktemp -d "$state_root/launch.XXXXXXXX")"
export OPENDESK_APP_DATA_DIR="$state_root"
exec "$runtime" -app "$repo_root/apps/timereview" -scheduler-db "$state_root/scheduler.db" \
  -log-dir "$run_root" -console-mode script
