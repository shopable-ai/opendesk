#!/bin/bash
set -euo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }
here="$(cd -- "$(dirname -- "$0")" && pwd -P)"
app="$(dirname -- "$here")"
repo="$(cd -- "$app/../.." && pwd -P)"
cd "$repo"
export GIT_OPTIONAL_LOCKS=0
revision=eb36b98b205b0b28e69935570f72267fd05b689c
product=openscreen-screencapturekit-helper
bridge=openscreen-session
build="$repo/.runtime/screen-recorder/bridge-build"
source_path="$repo/.runtime/screen-recorder/openscreen"
receipt=
input_kind=
install_payload=1

while (($#)); do
    case "$1" in
        --build-only) install_payload=0; shift ;;
        --output-dir)
            [[ $# -ge 2 && -n "$2" ]] || fail 'Pass an output directory.'
            build="$2"; shift 2 ;;
        --helper-source|--helper-receipt)
            [[ -z "$input_kind" && $# -ge 2 ]] || fail 'Pass one helper source or receipt.'
            input_kind="$1"
            if [[ "$1" == --helper-source ]]; then source_path="$2"; else receipt="$2"; fi
            shift 2 ;;
        *) fail 'Usage: build.sh [--build-only] [--output-dir PATH] [--helper-source PATH | --helper-receipt PATH]' ;;
    esac
done

[[ "$(uname -s)" == Darwin ]] || fail 'The macOS bridge requires macOS and Xcode.'
arch="$(uname -m)"
mkdir -p "$build"
build="$(cd -- "$build" && pwd -P)"
work="$(mktemp -d "$build/build.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT

sha256() {
    local hash
    hash="$(/usr/bin/shasum -a 256 < "$1")"
    printf '%s\n' "${hash%% *}"
}

helper_patches=("$here/patches/0002-record-regions-with-required-exclusions.patch"
    "$here/patches/0003-compose-camera-and-watermark.patch"
    "$here/patches/0004-preserve-window-contents-during-fade.patch")
patch_hash="$(/bin/cat "${helper_patches[@]}" | /usr/bin/shasum -a 256 | /usr/bin/cut -d' ' -f1)"

if [[ -n "$receipt" ]]; then
    receipt_value() { /usr/bin/plutil -extract "$1" raw -expect "$2" -o - "$receipt"; }
    [[ "$(receipt_value upstream string)" == "$revision" ]] || fail 'Unexpected helper receipt revision.'
    receipt_patch="$(receipt_value patchSHA256 string 2>/dev/null)" ||
        fail 'Helper receipt lacks patchSHA256; build from clean pinned source with --helper-source instead.'
    [[ "$receipt_patch" == "$patch_hash" ]] ||
        fail 'Helper receipt patchSHA256 differs; build from clean pinned source with --helper-source instead.'
    helper="$(receipt_value helper string)"
    expected_bytes="$(receipt_value bytes integer)"
    expected_hash="$(receipt_value sha256 string)"
    [[ "$helper" == /* && -f "$helper" && ! -L "$helper" && -x "$helper" ]] || fail 'Receipt helper must be a regular absolute executable.'
else
    source_path="$(cd -- "$source_path" && pwd -P)"
    [[ "$(git -C "$source_path" rev-parse --show-toplevel)" == "$source_path" &&
       "$(git -C "$source_path" rev-parse HEAD)" == "$revision" &&
       -z "$(git -C "$source_path" status --porcelain --untracked-files=all --ignore-submodules=none)" ]] ||
        fail "Expected a clean OpenScreen checkout at $revision."
    cmp -s "$source_path/LICENSE" "$here/OpenScreen-LICENSE.txt" || fail 'Pinned OpenScreen license differs.'
    mkdir "$work/source"
    git -C "$source_path" archive "$revision" | tar -x -C "$work/source"
    for helper_patch in "${helper_patches[@]}"; do
        GIT_CEILING_DIRECTORIES="$work" git -C "$work/source" apply --verbose --check "$helper_patch"
        GIT_CEILING_DIRECTORIES="$work" git -C "$work/source" apply --verbose "$helper_patch"
    done
    package="$work/source/electron/native/screencapturekit"
    swift_build=(--package-path "$package" --scratch-path "$work/helper-swiftpm" -c release --arch "$arch" --disable-automatic-resolution)
    OPENDESK_CAMERA_SYNTHETIC_DIR="$work" xcrun swift test "${swift_build[@]}" --filter 'ExclusionTests|VideoTimestampGateTests|CameraPiPTests'
    xcrun swift build "${swift_build[@]}" --product "$product"
    helper="$(xcrun swift build "${swift_build[@]}" --show-bin-path)/$product"
fi

install -m 755 "$helper" "$work/$product"
if [[ -n "$receipt" ]]; then
    [[ "$(stat -f %z "$work/$product")" == "$expected_bytes" &&
       "$(sha256 "$work/$product")" == "$expected_hash" ]] || fail 'Helper does not match the verified receipt.'
fi

xcrun --sdk macosx swiftc -swift-version 6 -warnings-as-errors -O -target "$arch-apple-macosx13.0" \
    -parse-as-library "$here/Bridge.swift" "$here/Helper.swift" "$here/Session.swift" "$here/WindowPicker.swift" "$here/Drawing.swift" "$here/KeyDisplay.swift" -o "$work/$bridge"
for binary in "$bridge" "$product"; do
    xcrun lipo "$work/$binary" -verify_arch "$arch" || fail "Wrong architecture for $binary."
    /usr/bin/codesign --verify --strict "$work/$binary"
done

if ((install_payload)); then
    for directory in "$app/bin" "$app/bin/macos"; do
        [[ ! -L "$directory" ]] || fail "Refusing symlinked payload directory $directory."
        mkdir -p "$directory"
    done
    payload="$app/bin/macos"
    for file in "$bridge" "$product" OpenScreen-LICENSE.txt; do
        [[ ! -L "$payload/$file" && ! -d "$payload/$file" ]] || fail "Invalid payload destination $payload/$file."
    done
    stage() {
        local temp
        temp="$(mktemp "$payload/.$2.XXXXXXXX")"
        if ! install -m "$3" "$1" "$temp" || ! mv -f -- "$temp" "$payload/$2"; then
            rm -f -- "$temp"
            fail "Could not stage $2."
        fi
    }
    stage "$here/OpenScreen-LICENSE.txt" OpenScreen-LICENSE.txt 644
    stage "$work/$product" "$product" 755
    stage "$work/$bridge" "$bridge" 755
    printf 'Staged both executables and the OpenScreen license in %s\n' "$payload"
fi
for binary in "$bridge" "$product"; do
    mv -f -- "$work/$binary" "$build/$binary"
done
printf 'OpenScreen source: %s\n' "$revision"
/usr/bin/shasum -a 256 "$build/$bridge" "$build/$product"
# A receipt attests the copied artifact and the maintained patch, never just upstream HEAD.
python3 - "$build/$product" "$revision" "$patch_hash" "$source_path" "$receipt" <<'PYRECEIPT'
import hashlib, json, pathlib, sys
helper, revision, patch_hash, source, receipt = sys.argv[1:]
path = pathlib.Path(helper)
data = dict(upstream=revision, patchSHA256=patch_hash, helper=helper,
            bytes=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
            provenance=dict(kind="verified-receipt" if receipt else "clean-git-archive",
                            input=receipt or source))
path.with_name("helper-receipt.json").write_text(json.dumps(data, indent=2) + "\n")
PYRECEIPT
printf 'Maintained patch SHA-256: %s\nReceipt: %s/helper-receipt.json\n' "$patch_hash" "$build"
