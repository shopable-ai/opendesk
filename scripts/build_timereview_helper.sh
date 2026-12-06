#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd -P)"
mode=production
build_flags=(-mod=readonly -trimpath -ldflags=-w)
if [[ "${1:-}" == --fixture ]]; then
  mode=fixture
  build_flags+=(-tags timereview_fixture)
  shift
fi
if [[ $# -gt 1 || "${1:-}" == -* ]]; then
  echo 'usage: build_timereview_helper.sh [--fixture] [output-path]' >&2
  exit 2
fi
output="${1:-$repo_dir/.runtime/build/timereview/$mode/bin/timereview-helper}"
case "$output" in /*) ;; *) output="$PWD/$output" ;; esac
mkdir -p "$(dirname "$output")"
cd "$repo_dir"
go build "${build_flags[@]}" -o "$output" ./apps/timereview/native/bridge
printf '%s\n' "$output"
