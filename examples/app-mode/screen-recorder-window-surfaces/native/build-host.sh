#!/usr/bin/env bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$source_dir/../../../.." && pwd)"
base=ae3243b18d5bedf57b6954450dea420609e25a4f
candidate="$repo/.runtime/tests/screen-recorder/window-surfaces-candidate-20261203"
host_dir="$candidate/host"
app='OpenDesk UI.app'
identifier=com.opendesk.cli.ui-host
template="$repo/dist/OpenDesk.app/Contents/Helpers/$app"

if [[ -z "${GO_BIN:-}" ]]; then
  GO_BIN="$(command -v go || true)"
  for installed in "$HOME/.local/opt/go/bin/go" "$HOME/.local/opt/go1.25.13-amd64/bin/go"; do
    [[ -n "$GO_BIN" || ! -x "$installed" ]] || GO_BIN="$installed"
  done
fi
[[ -x "$GO_BIN" ]] || { printf '%s\n' 'Set GO_BIN to a Go 1.25+ executable.' >&2; exit 1; }

mkdir -p "$host_dir"
stage="$(mktemp -d "$candidate/host-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/source"
git -C "$repo" archive "$base" cmd/opendesk-ui-host pkg/customui/machost | tar -xf - -C "$stage/source"
printf 'module opendesk\n\ngo 1.25.0\n' > "$stage/source/go.mod"
git -C "$stage/source" apply "$source_dir/host.patch"
cp "$source_dir/demo_sound_menu_darwin.inc" "$stage/source/pkg/customui/machost/"

bundle="$stage/$app"
mkdir -p "$bundle/Contents/MacOS"
cp "$template/Contents/Info.plist" "$bundle/Contents/Info.plist"
(
  cd "$stage/source"
  CGO_ENABLED=1 GOOS=darwin GOARCH="$(uname -m | sed 's/^x86_64$/amd64/')" \
    CGO_CFLAGS=-mmacosx-version-min=12.0 CGO_LDFLAGS=-mmacosx-version-min=12.0 \
    "$GO_BIN" build -buildvcs=false -trimpath -o "$bundle/Contents/MacOS/opendesk-ui-host" ./cmd/opendesk-ui-host
)

# Use the same pinned development identity as the bundled host.
source "$repo/scripts/macos_signing.sh"
macos_signing_load sign
[[ "$MACOS_SIGNING_MODE" == development ]]
macos_signing_sign_one "$bundle" "$identifier"
codesign --verify --strict -R "=$(macos_signing_requirement "$identifier")" "$bundle"

# Publish only after verification, and only within the Demo's artifact directory.
if [[ -e "$host_dir/$app" ]]; then
  mv "$host_dir/$app" "$stage/previous.app"
fi
if ! mv "$bundle" "$host_dir/$app"; then
  if [[ -e "$stage/previous.app" ]]; then mv "$stage/previous.app" "$host_dir/$app"; fi
  exit 1
fi
printf 'Host source revision %s\n' "$base"
shasum -a 256 "$source_dir/host.patch" "$source_dir/demo_sound_menu_darwin.inc" "$host_dir/$app/Contents/MacOS/opendesk-ui-host"
