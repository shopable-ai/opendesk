#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script is for macOS only."
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/temp/mac"
SCRIPT_PATH="$ROOT_DIR/examples/mac/screenshot_multi_display_test.js"

mkdir -p "$OUT_DIR"

echo "[step] build app bundle"
"$ROOT_DIR/scripts/build_macos_app.sh"

marker="$(mktemp /tmp/tm_multi_display_marker.XXXXXX)"
touch "$marker"

echo "[step] launch app with test script"
"$ROOT_DIR/scripts/open_macos_app.sh" -script "$SCRIPT_PATH" -timeout 20

echo "[step] waiting for screenshot outputs..."
deadline=$((SECONDS + 25))
new_files=()
while (( SECONDS < deadline )); do
  new_files=()
  while IFS= read -r line; do
    new_files+=("$line")
  done < <(find "$OUT_DIR" -type f -name 'multi_display_*.png' -newer "$marker" | sort)
  if (( ${#new_files[@]} >= 4 )); then
    break
  fi
  sleep 1
done

if (( ${#new_files[@]} < 4 )); then
  echo "[error] expected at least 4 output files, got ${#new_files[@]}"
  find "$OUT_DIR" -type f -name 'multi_display_*.png' | tail -n 20
  exit 1
fi

echo "[result] new files:"
printf '%s\n' "${new_files[@]}"

active_count=0
for f in "${new_files[@]}"; do
  if [[ "$f" == *"_active_window_"*".png" ]]; then
    active_count=$((active_count + 1))
  fi
done
if (( active_count == 0 )); then
  echo "[warn] activeWindow screenshot is missing in this run (optional check)."
fi

echo
echo "[analysis] dimensions"
for f in "${new_files[@]}"; do
  echo "== $f"
  sips -g pixelWidth -g pixelHeight "$f" | tail -n +2
done

echo
echo "[analysis] dimension checks"
check_failed=0
for f in "${new_files[@]}"; do
  actual_w="$(sips -g pixelWidth "$f" 2>/dev/null | awk '/pixelWidth:/{print $2}')"
  actual_h="$(sips -g pixelHeight "$f" 2>/dev/null | awk '/pixelHeight:/{print $2}')"
  if [[ -z "${actual_w:-}" || -z "${actual_h:-}" || "$actual_w" -le 0 || "$actual_h" -le 0 ]]; then
    echo "[fail] invalid image dimension: $f -> ${actual_w}x${actual_h}"
    check_failed=1
    continue
  fi
  if [[ "$f" =~ _right_top_([0-9]+)x([0-9]+)\.png$ ]]; then
    exp_w="${BASH_REMATCH[1]}"
    exp_h="${BASH_REMATCH[2]}"
    if [[ "$actual_w" != "$exp_w" || "$actual_h" != "$exp_h" ]]; then
      echo "[fail] right_top dimension mismatch: $f expect=${exp_w}x${exp_h} actual=${actual_w}x${actual_h}"
      check_failed=1
      continue
    fi
  fi
  echo "[ok] $f -> ${actual_w}x${actual_h}"
done

echo
echo "[analysis] md5"
md5 "${new_files[@]}"

if (( check_failed != 0 )); then
  echo
  echo "[done] completed with dimension check failures"
  exit 2
fi

echo
echo "[done] multi-display app test completed"
