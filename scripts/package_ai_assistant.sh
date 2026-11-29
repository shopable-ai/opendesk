#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -P -- "$(dirname -- "$0")/.." && pwd)
cd -- "$repo"
output_dir="$repo/.runtime/packages"
mkdir -p -- "$output_dir"
out=$(mktemp -d "$output_dir/ai-assistant.XXXXXXXX")
name=OpenDesk-AI-Assistant

"${GO_BIN:-go}" run ./scripts/tools/app-mode-payload -source "$repo/apps/ai-assistant" -destination "$out/$name" >&2

cd -- "$out"
export LC_ALL=C TZ=UTC
find "$name" -type f -exec touch -t 200001010000 {} +
find "$name" -type f -print | sort | zip -q -X "$name.zip" -@
printf '%s\n' "$out/$name.zip"
