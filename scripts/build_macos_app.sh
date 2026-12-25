#!/usr/bin/env bash

set -euo pipefail

[[ "$(uname -s)" == Darwin ]] || {
  printf 'This script is for macOS only.\n' >&2
  exit 1
}

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"
source "${ROOT_DIR}/scripts/macos_app_name.sh"
# An unset value selects the official product. An explicit empty value builds
# the Runtime template; a third-party package keeps its existing contract.
APP_MODE_PACKAGE="${APP_MODE_PACKAGE-${ROOT_DIR}/apps/opendesk}"
APP_FILENAME="${OPENDESK_PRODUCT_APP_NAME}"
PROMPT_SHORTCUTS_PACKAGE="${ROOT_DIR}/apps/codex-prompt-shortcuts"
PROMPT_SHORTCUTS_ID='com.opendesk.prompt-shortcuts.dev'
OUTER_LSUIELEMENT=true
SCREEN_RECORDER_PACKAGE="${ROOT_DIR}/apps/screen-recorder"
SCREEN_RECORDER=false
if [[ "${APP_MODE_PACKAGE}" == /* && ! -L "${APP_MODE_PACKAGE}" && "${APP_MODE_PACKAGE}" -ef "${SCREEN_RECORDER_PACKAGE}" ]]; then
  SCREEN_RECORDER=true
  DIST_DIR="${DIST_DIR:-${ROOT_DIR}/.runtime/screen-recorder/macos-dist}"
  APP_NAME='OpenDesk Screen Recorder'
  APP_FILENAME="${APP_NAME}.app"
  BUNDLE_ID='com.opendesk.screen-recorder'
  MACOS_DEPLOYMENT_TARGET="${MACOS_DEPLOYMENT_TARGET:-13.0}"
fi
DIST_DIR="${DIST_DIR:-${ROOT_DIR}/dist}"
MINI_APP_DEMO="${OPENDESK_MINI_APP_DEMO:-}"
if [[ "${APP_MODE_PACKAGE}" == "${PROMPT_SHORTCUTS_PACKAGE}" ]]; then
  if [[ "${DIST_DIR}" == "${ROOT_DIR}/dist" ]]; then
    echo 'Use a separate DIST_DIR for the standalone Prompt Shortcuts app.' >&2
    exit 1
  fi
  BUNDLE_ID="${BUNDLE_ID:-${PROMPT_SHORTCUTS_ID}}"
  APP_NAME="${APP_NAME:-提示词快捷栏}"
  APP_FILENAME='提示词快捷栏.app'
  # Only the known standalone identity owns a Dock icon. Its UI host stays an agent.
  if [[ "${BUNDLE_ID}" == "${PROMPT_SHORTCUTS_ID}" ]]; then
    OUTER_LSUIELEMENT=false
  fi
fi
LEGACY_APP_ROOT=''
if [[ "${APP_MODE_PACKAGE}" == "${ROOT_DIR}/apps/opendesk" ]]; then
  LEGACY_APP_ROOT="${DIST_DIR}/${OPENDESK_TRANSITION_APP_NAME}"
fi
if [[ "${MINI_APP_DEMO}" == 1 ]]; then
  case "${DIST_DIR}" in
    "${ROOT_DIR}"/.runtime/tests/marketplace/mini-app-*/dist) ;;
    *) echo 'Use an isolated Marketplace demo run directory.' >&2; exit 1 ;;
  esac
  if [[ -z "${LEGACY_APP_ROOT}" ]]; then
    echo 'The Marketplace demo requires the official App Mode package.' >&2
    exit 1
  fi
  APP_FILENAME='OpenDesk Mini App Demo.app'
  APP_NAME='OpenDesk Mini App Demo'
  BUNDLE_ID='com.opendesk.cli.mini-app-demo'
fi
FINAL_APP_ROOT="${DIST_DIR}/${APP_FILENAME}"
# Build/sign away from the last good bundle; publish only after verification.
mkdir -p "${ROOT_DIR}/.runtime/build"
BUILD_STAGE="$(mktemp -d "${ROOT_DIR}/.runtime/build/macos-app.XXXXXX")"
BUILD_LOCK=""
published=false
cleanup_build() {
  if [[ "${published}" == false ]]; then
    if [[ -e "${BUILD_STAGE}/previous.app" ]]; then
      mv "${BUILD_STAGE}/previous.app" "${FINAL_APP_ROOT}" || return 1
    fi
    if [[ -e "${BUILD_STAGE}/legacy.app" ]]; then
      mv "${BUILD_STAGE}/legacy.app" "${LEGACY_APP_ROOT}" || return 1
    fi
  fi
  chmod -R u+w "${BUILD_STAGE}"
  rm -rf "${BUILD_STAGE}"
  [[ -z "${BUILD_LOCK}" ]] || rmdir "${BUILD_LOCK}"
}
trap cleanup_build EXIT
APP_ROOT="${BUILD_STAGE}/${APP_FILENAME}"
CONTENTS_DIR="${APP_ROOT}/Contents"
MACOS_DIR="${CONTENTS_DIR}/MacOS"
RESOURCES_DIR="${CONTENTS_DIR}/Resources"
HELPERS_DIR="${CONTENTS_DIR}/Helpers"
EXECUTABLE_PATH="${MACOS_DIR}/opendesk"
EXECUTABLE_STAGE="${BUILD_STAGE}/opendesk"
UI_HOST_APP="${HELPERS_DIR}/OpenDesk UI.app"
UI_HOST_PATH="${UI_HOST_APP}/Contents/MacOS/opendesk-ui-host"
STATUS_HELPER_PATH="${HELPERS_DIR}/opendesk-status"
INSPECTOR_WEB_SOURCE="${ROOT_DIR}/apps/inspector_web"
INSPECTOR_WEB_PATH="${RESOURCES_DIR}/inspector_web"
APP_BUILDER_TEMPLATE_DIR="${RESOURCES_DIR}/OpenDeskAppBuilder"
APP_BUILDER_TEMPLATE_PATH="${APP_BUILDER_TEMPLATE_DIR}/template.json"
PLIST_PATH="${CONTENTS_DIR}/Info.plist"
APP_ICON_SOURCE="${ROOT_DIR}/public/icons/opendesk.icns"
APP_ICON_NAME="OpenDesk.icns"
BUNDLE_ID="${BUNDLE_ID:-${OPENDESK_PRODUCT_BUNDLE_ID}}"
APP_NAME="${APP_NAME:-OpenDesk}"
VERSION_FILE="${ROOT_DIR}/VERSION"
if [[ -z "${VERSION:-}" ]]; then
  [[ -f "${VERSION_FILE}" ]] || {
    printf 'Runtime version source is missing: %s\n' "${VERSION_FILE}" >&2
    exit 1
  }
  VERSION="$(tr -d '[:space:]' < "${VERSION_FILE}")"
fi
if [[ ! "${VERSION}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]]; then
  printf 'VERSION must be SemVer without a leading v: %s\n' "${VERSION}" >&2
  exit 1
fi
RUNTIME_VERSION_LDFLAGS="-X opendesk/pkg/runtimeversion.Current=${VERSION}"
if [[ "${MINI_APP_DEMO}" == 1 ]]; then
  RUNTIME_VERSION_LDFLAGS+=' -X main.bundledMiniMarketplaceDemo=1'
fi
source "${ROOT_DIR}/scripts/macos_signing.sh"
# Fail before compilation or replacement when the pinned identity is missing.
macos_signing_load
NATIVE_EXTENSIONS_SOURCE="${NATIVE_EXTENSIONS_SOURCE:-}"
# This bit records the builder's package choice. A custom package can use the
# same manifest ID without receiving the built-in tool capability.
if [[ -n "${LEGACY_APP_ROOT}" ]]; then
  RUNTIME_VERSION_LDFLAGS+=" -X main.bundledProductMenuBuild=1"
fi
MENU_SETTINGS_PANEL_STAGE=''
if [[ -n "${LEGACY_APP_ROOT}" ]]; then
  MENU_SETTINGS_PANEL_STAGE="${BUILD_STAGE}/menu-settings.html"
  bash "${APP_MODE_PACKAGE}/menu-settings/bundle.sh" > "${MENU_SETTINGS_PANEL_STAGE}"
  MENU_SETTINGS_DIGEST="$(shasum -a 256 "${MENU_SETTINGS_PANEL_STAGE}" | awk '{print $1}')"
  RUNTIME_VERSION_LDFLAGS+=" -X main.bundledMenuSettingsDigest=${MENU_SETTINGS_DIGEST}"
  if [[ "${OPENDESK_MENU_SETTINGS_CANDIDATE:-}" == 1 ]]; then
    RUNTIME_VERSION_LDFLAGS+=" -X main.bundledMenuSettingsCandidate=1"
  fi
elif [[ "${OPENDESK_MENU_SETTINGS_CANDIDATE:-}" == 1 ]]; then
  printf 'OPENDESK_MENU_SETTINGS_CANDIDATE=1 requires the official App Mode package.\n' >&2
  exit 1
fi
APPLE_VISION_SOURCE="${ROOT_DIR}/examples/native-extensions/macos-vision"
MACOS_DEPLOYMENT_TARGET="${MACOS_DEPLOYMENT_TARGET:-12.0}"
if [[ ! "${MACOS_DEPLOYMENT_TARGET}" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]]; then
  printf 'MACOS_DEPLOYMENT_TARGET must be a numeric macOS version: %s\n' "${MACOS_DEPLOYMENT_TARGET}" >&2
  exit 1
fi
MACOS_MIN_VERSION_FLAG="-mmacosx-version-min=${MACOS_DEPLOYMENT_TARGET}"

# Go's cgo link step otherwise inherits the host's newest SDK target. Keep all
# Go payloads launchable on the same macOS 12 baseline as the dynamically
# loaded ScreenCaptureKit bridge; the bridge itself still fails closed below
# macOS 13 when audio capture is unavailable.
export MACOSX_DEPLOYMENT_TARGET="${MACOS_DEPLOYMENT_TARGET}"
export CGO_CFLAGS="${CGO_CFLAGS:+${CGO_CFLAGS} }${MACOS_MIN_VERSION_FLAG}"
export CGO_LDFLAGS="${CGO_LDFLAGS:+${CGO_LDFLAGS} }${MACOS_MIN_VERSION_FLAG}"

mkdir -p "${DIST_DIR}"
if [[ "${SCREEN_RECORDER}" == true && "${DIST_DIR}" -ef "${ROOT_DIR}/dist" ]]; then
  echo 'Use a separate DIST_DIR for OpenDesk Screen Recorder.' >&2
  exit 1
fi
if ! mkdir "${DIST_DIR}/.opendesk-build.lock"; then
  echo "Another build owns ${DIST_DIR}/.opendesk-build.lock; inspect it before retrying." >&2
  exit 1
fi
BUILD_LOCK="${DIST_DIR}/.opendesk-build.lock"

if [[ -n "${LEGACY_APP_ROOT}" ]]; then
  for existing in "${FINAL_APP_ROOT}" "${LEGACY_APP_ROOT}"; do
    if [[ -e "$existing" || -L "$existing" ]] && ! macos_product_bundle_matches "$existing" "${BUNDLE_ID}"; then
      printf 'Unrecognized bundle at %s; use a separate DIST_DIR for the official build.\n' "$existing" >&2
      exit 1
    fi
  done
else
  transition="${DIST_DIR}/${OPENDESK_TRANSITION_APP_NAME}"
  if [[ -e "${transition}" || -L "${transition}" ]] ||
     macos_product_bundle_matches "${DIST_DIR}/${OPENDESK_PRODUCT_APP_NAME}" "${OPENDESK_PRODUCT_BUNDLE_ID}"; then
    printf 'The official app already occupies %s; use a separate DIST_DIR for template or custom builds.\n' "${DIST_DIR}" >&2
    exit 1
  fi
fi

GO_BIN="${GO_BIN:-$(command -v go || true)}"
if [[ -z "${GO_BIN}" ]]; then
  for candidate in \
    "${HOME}/.local/opt/go/bin/go" \
    "/opt/homebrew/bin/go" \
    "/usr/local/go/bin/go"; do
    if [[ -x "${candidate}" ]]; then
      GO_BIN="${candidate}"
      break
    fi
  done
fi
if [[ -z "${GO_BIN}" ]]; then
  echo "Go compiler not found; set GO_BIN or add Go to PATH" >&2
  exit 1
fi

target_goarch="$("${GO_BIN}" env GOARCH)"
case "${target_goarch}" in
  arm64) ARCH=arm64 ;;
  amd64) ARCH=x86_64 ;;
  *) printf 'Unsupported macOS Runtime architecture: %s\n' "${target_goarch}" >&2; exit 1 ;;
esac

NATIVE_PROBE_STAGE=''
if [[ -n "${LEGACY_APP_ROOT}" && "${MINI_APP_DEMO}" != 1 ]]; then
  command -v node >/dev/null || { echo 'Node.js 20+ is required to stage the bundled Native Probe.' >&2; exit 1; }
  probe_identity=''
  if [[ "${MACOS_SIGNING_MODE}" == release ]]; then
    probe_identity="${CODESIGN_IDENTITY}"
  fi
  NATIVE_PROBE_STAGE="${BUILD_STAGE}/native-probe"
  GO="${GO_BIN}" NATIVE_PROBE_SIGN_IDENTITY="${probe_identity}" NATIVE_PROBE_SIGN_KEYCHAIN="${CODESIGN_KEYCHAIN:-}" \
    node examples/app-mode/macos-native-probe/stage.mjs --target "darwin-${target_goarch}" --release-dir "${NATIVE_PROBE_STAGE}"
fi

# Release payloads must not retain this checkout's absolute source paths.
# Besides making the bundle easier to move, -trimpath keeps provenance audits
# focused on the staged artifact instead of the build machine.
"${GO_BIN}" build -trimpath -o "${BUILD_STAGE}/opendesk-ui-host" ./cmd/opendesk-ui-host
"${GO_BIN}" build -trimpath -o "${BUILD_STAGE}/opendesk-status" ./cmd/opendesk-status

if [[ ! -f "${APP_ICON_SOURCE}" ]]; then
  printf 'App icon is missing: %s\nRun scripts/generate_app_icons.sh first.\n' "${APP_ICON_SOURCE}" >&2
  exit 1
fi
if [[ -e "${APP_ROOT}" ]]; then
  # Staging intentionally makes payload trees non-writable before signing.
  # Restore owner write permission only on the previous generated bundle so a
  # second current-source build can replace it instead of leaving a partial
  # bundle behind at this boundary.
  chmod -R u+w "${APP_ROOT}"
  rm -rf "${APP_ROOT}"
fi
mkdir -p "${MACOS_DIR}" "${HELPERS_DIR}" "${RESOURCES_DIR}" \
  "${UI_HOST_APP}/Contents/MacOS" "${UI_HOST_APP}/Contents/Resources"

cp "${BUILD_STAGE}/opendesk-ui-host" "${UI_HOST_PATH}"
cp "${BUILD_STAGE}/opendesk-status" "${STATUS_HELPER_PATH}"
cp "${APP_ICON_SOURCE}" "${RESOURCES_DIR}/${APP_ICON_NAME}"
cp "${APP_ICON_SOURCE}" "${UI_HOST_APP}/Contents/Resources/${APP_ICON_NAME}"
install -m 644 "${ROOT_DIR}/internal/esp32usbhid/codec/LICENSE.codec" "${RESOURCES_DIR}/ESP32-C2-CODEC-LICENSE.txt"
# Use plutil string insertion so custom app names remain valid XML.
UI_HOST_PLIST="${UI_HOST_APP}/Contents/Info.plist"
plutil -create xml1 "${UI_HOST_PLIST}"
plutil -insert CFBundleIdentifier -string "${BUNDLE_ID}.ui-host" "${UI_HOST_PLIST}"
plutil -insert CFBundleName -string "${APP_NAME}" "${UI_HOST_PLIST}"
plutil -insert CFBundleDisplayName -string "${APP_NAME}" "${UI_HOST_PLIST}"
plutil -insert CFBundleExecutable -string opendesk-ui-host "${UI_HOST_PLIST}"
plutil -insert CFBundlePackageType -string APPL "${UI_HOST_PLIST}"
plutil -insert CFBundleIconFile -string "${APP_ICON_NAME}" "${UI_HOST_PLIST}"
plutil -insert CFBundleShortVersionString -string "${VERSION}" "${UI_HOST_PLIST}"
plutil -insert CFBundleVersion -string 1 "${UI_HOST_PLIST}"
plutil -insert LSMinimumSystemVersion -string "${MACOS_DEPLOYMENT_TARGET}" "${UI_HOST_PLIST}"
plutil -insert LSUIElement -bool true "${UI_HOST_PLIST}"

"${GO_BIN}" run ./scripts/tools/inspector-web-payload \
  -source "${INSPECTOR_WEB_SOURCE}" \
  -destination "${INSPECTOR_WEB_PATH}"
chmod -R go-w "${INSPECTOR_WEB_PATH}"
# This marker is the installed, precompiled Runtime's formal App Builder
# template. `opendesk app build` copies this bundle; it never invokes this
# source-tree builder or a Go toolchain on a framework user's machine.
mkdir -p "${APP_BUILDER_TEMPLATE_DIR}"
cat > "${APP_BUILDER_TEMPLATE_PATH}" <<'EOF'
{
  "schemaVersion": 1,
  "kind": "opendesk-app-builder-template",
  "target": "macos",
  "appPrivateNativeExtensions": true
}
EOF
# JavaScript is sealed resource data, not nested executable code. Keeping it
# in MacOS makes non-ad-hoc signing demand per-file script signatures/xattrs.
rsync -a --delete "${ROOT_DIR}/polyfills/" "${RESOURCES_DIR}/polyfills/"
rsync -a --delete "${ROOT_DIR}/jslibs/" "${RESOURCES_DIR}/jslibs/"

if [[ -n "${NATIVE_EXTENSIONS_SOURCE}" ]]; then
  if [[ "${NATIVE_EXTENSIONS_SOURCE}" != /* ]]; then
    printf 'NATIVE_EXTENSIONS_SOURCE must be an absolute path: %s\n' "${NATIVE_EXTENSIONS_SOURCE}" >&2
    exit 1
  fi
  if [[ -L "${NATIVE_EXTENSIONS_SOURCE}" || ! -d "${NATIVE_EXTENSIONS_SOURCE}" ]]; then
    printf 'NATIVE_EXTENSIONS_SOURCE must be a real directory, not a symlink: %s\n' "${NATIVE_EXTENSIONS_SOURCE}" >&2
    exit 1
  fi
  if [[ -n "$(find "${NATIVE_EXTENSIONS_SOURCE}" -type l -print -quit)" ]]; then
    printf 'Native Extension staging rejects symlinks: %s\n' "${NATIVE_EXTENSIONS_SOURCE}" >&2
    exit 1
  fi
  bundle_count=0
  while IFS= read -r -d '' bundle; do
    if [[ ! -d "${bundle}" || ! -f "${bundle}/extension.json" ]]; then
      printf 'Native Extension staging accepts only bundle directories containing extension.json: %s\n' "${bundle}" >&2
      exit 1
    fi
    bundle_count=$((bundle_count + 1))
  done < <(find "${NATIVE_EXTENSIONS_SOURCE}" -mindepth 1 -maxdepth 1 -print0)
  if [[ "${bundle_count}" -eq 0 ]]; then
    printf 'NATIVE_EXTENSIONS_SOURCE contains no extension bundles: %s\n' "${NATIVE_EXTENSIONS_SOURCE}" >&2
    exit 1
  fi
  mkdir -p "${RESOURCES_DIR}/NativeExtensions"
  rsync -a --delete "${NATIVE_EXTENSIONS_SOURCE}/" "${RESOURCES_DIR}/NativeExtensions/"
  chmod -R go-w "${RESOURCES_DIR}/NativeExtensions"
  printf 'Staged Native Extensions before codesign: %s\n' "${RESOURCES_DIR}/NativeExtensions"
fi

# Vision.runOCR uses this helper as the reliable local macOS default. Build it
# from the current source into the app's program-relative discovery root, then
# make the bundle immutable before signing.
APPLE_VISION_BUNDLE="${RESOURCES_DIR}/NativeExtensions/com.example.macos-vision"
APPLE_VISION_BIN="${APPLE_VISION_BUNDLE}/bin/native-ext-macos-vision"
APPLE_VISION_STAGE="${APPLE_VISION_BIN}.stage.$$"
if [[ -e "${APPLE_VISION_BUNDLE}" ]]; then
  printf 'Reserved bundled Apple Vision OCR path already exists: %s\n' "${APPLE_VISION_BUNDLE}" >&2
  exit 1
fi
SDK_PATH="$(xcrun --sdk macosx --show-sdk-path)"
install -d -m 700 "${APPLE_VISION_BUNDLE}/bin" "${APPLE_VISION_BUNDLE}/types"
xcrun swiftc -O -target "${ARCH}-apple-macosx${MACOS_DEPLOYMENT_TARGET}" -sdk "${SDK_PATH}" \
  "${APPLE_VISION_SOURCE}/main.swift" -framework Vision -framework ImageIO \
  -o "${APPLE_VISION_STAGE}"
mv "${APPLE_VISION_STAGE}" "${APPLE_VISION_BIN}"
cp "${APPLE_VISION_SOURCE}/extension.json" "${APPLE_VISION_BUNDLE}/extension.json"
cp "${APPLE_VISION_SOURCE}/types/index.d.ts" "${APPLE_VISION_BUNDLE}/types/index.d.ts"
chmod -R go-w "${APPLE_VISION_BUNDLE}"
test -x "${APPLE_VISION_BIN}"

if [[ -n "${APP_MODE_PACKAGE}" ]]; then
  if [[ "${APP_MODE_PACKAGE}" != /* ]]; then
    printf 'APP_MODE_PACKAGE must be an absolute path: %s\n' "${APP_MODE_PACKAGE}" >&2
    exit 1
  fi
  if [[ -L "${APP_MODE_PACKAGE}" || ! -d "${APP_MODE_PACKAGE}" ]]; then
    printf 'APP_MODE_PACKAGE must be a real directory, not a symlink: %s\n' "${APP_MODE_PACKAGE}" >&2
    exit 1
  fi
  if [[ ! -f "${APP_MODE_PACKAGE}/opendesk.app.json" ]]; then
    printf 'APP_MODE_PACKAGE must contain opendesk.app.json: %s\n' "${APP_MODE_PACKAGE}" >&2
    exit 1
  fi
  if [[ -n "$(find "${APP_MODE_PACKAGE}" -type l -print -quit)" ]]; then
    printf 'APP_MODE_PACKAGE staging rejects symlinks: %s\n' "${APP_MODE_PACKAGE}" >&2
    exit 1
  fi
  "${GO_BIN}" run -ldflags "-X opendesk/pkg/runtimeversion.Current=${VERSION}" ./scripts/tools/app-mode-payload \
    -target macos \
    -source "${APP_MODE_PACKAGE}" \
    -destination "${RESOURCES_DIR}/AppMode"
  if [[ -n "${MENU_SETTINGS_PANEL_STAGE}" ]]; then
    install -d "${RESOURCES_DIR}/AppMode/menu-settings"
    install -m 0644 "${MENU_SETTINGS_PANEL_STAGE}" "${RESOURCES_DIR}/AppMode/menu-settings/panel.html"
  fi
  chmod -R go-w "${RESOURCES_DIR}/AppMode"
  printf 'Staged default App Mode package: %s\n' "${RESOURCES_DIR}/AppMode"
fi

if [[ "${APP_MODE_PACKAGE}" == "${PROMPT_SHORTCUTS_PACKAGE}" && "${BUNDLE_ID}" == "${PROMPT_SHORTCUTS_ID}" ]] &&
   [[ "${MACOS_SIGNING_MODE}" == development || "${MACOS_SIGNING_MODE}" == release ]]; then
  # Match readPinnedPromptManagerSources: sorted, top-level JavaScript files,
  # each represented by its basename and content digest. Pin the staged bytes.
  prompt_source_manifest="${BUILD_STAGE}/prompt-manager-sources"
  (
    export LC_ALL=C
    shopt -s dotglob nullglob
    cd "${RESOURCES_DIR}/AppMode"
    for source in *.js; do
      if [[ ! -f "${source}" || -L "${source}" || "${source}" == *:* ||
            "${source}" == *$'\n'* || "${source}" == *$'\r'* ]]; then
        printf 'Invalid staged Prompt Shortcuts JavaScript filename: %q\n' "${source}" >&2
        exit 1
      fi
      digest="$(shasum -a 256 < "${source}")"
      printf '%s:%s\n' "${source}" "${digest%% *}"
    done
  ) > "${prompt_source_manifest}"
  prompt_sources_sha256="$(shasum -a 256 < "${prompt_source_manifest}" | awk '{print $1}')"
  prompt_entry_sha256="$(shasum -a 256 < "${RESOURCES_DIR}/AppMode/app-mode.js" | awk '{print $1}')"
  RUNTIME_VERSION_LDFLAGS+=" -X main.bundledPromptManagerSigningLeaf=${CODESIGN_IDENTITY} -X main.bundledPromptManagerEntrySHA256=${prompt_entry_sha256} -X main.bundledPromptManagerSources=${prompt_sources_sha256}"
fi

"${GO_BIN}" build -trimpath -ldflags "${RUNTIME_VERSION_LDFLAGS}" -o "${EXECUTABLE_STAGE}" ./cmd/opendesk
cp "${EXECUTABLE_STAGE}" "${EXECUTABLE_PATH}"
if [[ -n "${LEGACY_APP_ROOT}" ]]; then
  # Keep linked App Mode processes out of the product's LaunchServices identity.
  cp "${EXECUTABLE_STAGE}" "${HELPERS_DIR}/opendesk-linked-app"
  # The installed Prompt Shortcuts entry owns a Dock identity, managed inside
  # the product bundle. It executes the same Runtime with the leased -app root.
  PROMPT_LINKED_APP="${HELPERS_DIR}/提示词快捷栏.app"
  PROMPT_LINKED_PLIST="${PROMPT_LINKED_APP}/Contents/Info.plist"
  mkdir -p "${PROMPT_LINKED_APP}/Contents/MacOS" "${PROMPT_LINKED_APP}/Contents/Resources"
  cp "${EXECUTABLE_STAGE}" "${PROMPT_LINKED_APP}/Contents/MacOS/opendesk-prompt-shortcuts"
  cp "${APP_ICON_SOURCE}" "${PROMPT_LINKED_APP}/Contents/Resources/${APP_ICON_NAME}"
  plutil -create xml1 "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleIdentifier -string com.opendesk.prompt-shortcuts.linked "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleName -string '提示词快捷栏' "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleDisplayName -string '提示词快捷栏' "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleExecutable -string opendesk-prompt-shortcuts "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundlePackageType -string APPL "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleIconFile -string "${APP_ICON_NAME}" "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleShortVersionString -string "${VERSION}" "${PROMPT_LINKED_PLIST}"
  plutil -insert CFBundleVersion -string 1 "${PROMPT_LINKED_PLIST}"
  plutil -insert LSMinimumSystemVersion -string "${MACOS_DEPLOYMENT_TARGET}" "${PROMPT_LINKED_PLIST}"
  plutil -insert LSUIElement -bool false "${PROMPT_LINKED_PLIST}"
fi


cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleExecutable</key>
  <string>opendesk</string>
  <key>CFBundleIdentifier</key>
  <string>${BUNDLE_ID}</string>
  <key>CFBundleIconFile</key>
  <string>${APP_ICON_NAME}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${APP_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>com.opendesk.marketplace-install</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>opendesk</string>
      </array>
    </dict>
  </array>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key>
      <string>OpenDesk Flow</string>
      <key>CFBundleTypeRole</key>
      <string>Viewer</string>
      <key>LSItemContentTypes</key>
      <array>
        <string>com.opendesk.flow</string>
      </array>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>odflow</string>
      </array>
    </dict>
  </array>
  <key>UTExportedTypeDeclarations</key>
  <array>
    <dict>
      <key>UTTypeIdentifier</key>
      <string>com.opendesk.flow</string>
      <key>UTTypeDescription</key>
      <string>OpenDesk Flow package</string>
      <key>UTTypeConformsTo</key>
      <array>
        <string>public.data</string>
        <string>public.archive</string>
      </array>
      <key>UTTypeTagSpecification</key>
      <dict>
        <key>public.filename-extension</key>
        <array>
          <string>odflow</string>
        </array>
        <key>public.mime-type</key>
        <string>application/vnd.opendesk.flow</string>
      </dict>
    </dict>
  </array>
  <key>LSMinimumSystemVersion</key>
  <string>${MACOS_DEPLOYMENT_TARGET}</string>
  <key>LSUIElement</key>
  <${OUTER_LSUIELEMENT}/>
  <key>LSMultipleInstancesProhibited</key>
  <true/>
  <key>NSAppleEventsUsageDescription</key>
  <string>OpenDesk needs Automation permission to control System Events and target applications for desktop automation workflows.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>OpenDesk captures system output in memory to match the sound patterns you choose. It does not save screen recordings.</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>OpenDesk captures system audio in memory to match the sound patterns you choose. It does not save audio recordings.</string>
  <key>NSUserNotificationAlertStyle</key>
  <string>alert</string>
</dict>
</plist>
EOF

if [[ "$SCREEN_RECORDER" == true ]]; then
  plutil -replace NSScreenCaptureUsageDescription -string 'OpenDesk Screen Recorder captures the display or window you select when you start a recording or screenshot.' "${PLIST_PATH}"
  plutil -replace NSAudioCaptureUsageDescription -string 'OpenDesk Screen Recorder saves system audio with your video when you select a system-audio mode.' "${PLIST_PATH}"
  plutil -insert NSMicrophoneUsageDescription -string 'OpenDesk Screen Recorder saves microphone audio with your video when you select a microphone mode.' "${PLIST_PATH}"
  plutil -insert NSCameraUsageDescription -string 'OpenDesk Screen Recorder includes video from the camera you select when camera picture-in-picture is enabled.' "${PLIST_PATH}"
  plutil -insert NSCameraUseContinuityCameraDeviceType -bool true "${PLIST_PATH}"
fi

if [[ "${MINI_APP_DEMO}" == 1 ]]; then
  plutil -replace CFBundleURLTypes -json '[{"CFBundleURLName":"com.opendesk.cli.mini-app-demo","CFBundleURLSchemes":["opendesk-mini-app-demo"]}]' "${PLIST_PATH}"
  plutil -remove CFBundleDocumentTypes "${PLIST_PATH}"
  plutil -remove UTExportedTypeDeclarations "${PLIST_PATH}"
fi

if [[ "${APP_MODE_PACKAGE}" == "${PROMPT_SHORTCUTS_PACKAGE}" || "${SCREEN_RECORDER}" == true ]]; then
  # Keep the official product's protocol and document associations exclusive.
  for key in CFBundleURLTypes CFBundleDocumentTypes UTExportedTypeDeclarations; do
    plutil -remove "${key}" "${PLIST_PATH}"
  done
fi
if [[ "${SCREEN_RECORDER}" == true ]]; then
  plutil -replace NSScreenCaptureUsageDescription -string 'OpenDesk Screen Recorder records the display or region you choose and saves the video to Movies.' "${PLIST_PATH}"
fi

test -x "${UI_HOST_PATH}" || { printf 'Canonical OpenDesk UI host is missing or not executable: %s\n' "${UI_HOST_PATH}" >&2; exit 1; }
if [[ -e "${HELPERS_DIR}/clawdesk-ui-host" ]]; then
  printf 'Legacy ClawDesk UI host must not be staged in a current OpenDesk bundle: %s\n' "${HELPERS_DIR}/clawdesk-ui-host" >&2
  exit 1
fi

if [[ -n "${NATIVE_PROBE_STAGE}" ]]; then
  install -m 0644 "${NATIVE_PROBE_STAGE}/Native-Probe.zip" "${RESOURCES_DIR}/Native-Probe.zip"
fi

if [[ "${SCREEN_RECORDER}" == true ]]; then
  macos_signing_sign_app "${APP_ROOT}" "${BUNDLE_ID}" "${SCREEN_RECORDER_PACKAGE}/openscreen-bridge/CameraPiP.entitlements"
else
  macos_signing_sign_app "${APP_ROOT}" "${BUNDLE_ID}"
fi

# Verify signing left the pinned bytes in AppMode unchanged.
if [[ -d "${RESOURCES_DIR}/AppMode/native-extensions" ]]; then
  "${EXECUTABLE_PATH}" app validate "${RESOURCES_DIR}/AppMode" --json
fi
if [[ -n "${NATIVE_PROBE_STAGE}" ]]; then
  cmp "${NATIVE_PROBE_STAGE}/Native-Probe.zip" "${RESOURCES_DIR}/Native-Probe.zip"
  "${EXECUTABLE_PATH}" app validate "${NATIVE_PROBE_STAGE}/Native-Probe" --json
fi

# Keep the previous verified app until the new app is fully signed. Never
# patch the contents of a running installed app as a build shortcut.
physical_dist="$(cd "${DIST_DIR}" && pwd -P)"
macos_require_idle_bundles "${physical_dist}/${APP_FILENAME}" "${physical_dist}/${OPENDESK_TRANSITION_APP_NAME}"
if [[ -e "${FINAL_APP_ROOT}" ]]; then
  mv "${FINAL_APP_ROOT}" "${BUILD_STAGE}/previous.app"
fi
if [[ -n "${LEGACY_APP_ROOT}" && -e "${LEGACY_APP_ROOT}" ]]; then
  mv "${LEGACY_APP_ROOT}" "${BUILD_STAGE}/legacy.app"
fi
mv "${APP_ROOT}" "${FINAL_APP_ROOT}"
published=true
cp "${FINAL_APP_ROOT}/Contents/Helpers/opendesk-status" "${DIST_DIR}/opendesk-status"
# A signed binary cannot contain a resource with its own final digest: sealing
# that resource changes the signature again. Keep the final digest beside it.
shasum -a 256 "${FINAL_APP_ROOT}/Contents/MacOS/opendesk" | awk '{print $1 "  opendesk"}' > "${DIST_DIR}/opendesk-payload.sha256"
APP_ROOT="${FINAL_APP_ROOT}"
UI_HOST_PATH="${APP_ROOT}/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
STATUS_HELPER_PATH="${APP_ROOT}/Contents/Helpers/opendesk-status"
INSPECTOR_WEB_PATH="${APP_ROOT}/Contents/Resources/inspector_web"

# Keep the documented ./dist/opendesk entry point, but execute the signed
# payload inside the bundle. TCC responsibility still depends on the actual
# launch/owner chain; this symlink alone does not grant CLI child permissions.
rm -f "${DIST_DIR}/opendesk"
ln -s "${APP_FILENAME}/Contents/MacOS/opendesk" "${DIST_DIR}/opendesk"

printf 'Built binary: %s\n' "${DIST_DIR}/opendesk"
printf 'Built custom UI host: %s\n' "${UI_HOST_PATH}"
printf 'Built macOS status helper: %s\n' "${STATUS_HELPER_PATH}"
printf 'Bundled Inspector frontend: %s\n' "${INSPECTOR_WEB_PATH}"
printf 'Built app: %s\n' "${APP_ROOT}"
printf 'Bundle id: %s\n' "${BUNDLE_ID}"
printf 'Runtime compatibility version: %s\n' "${VERSION}"
printf 'Codesign mode: %s\n' "${MACOS_SIGNING_MODE}"
printf 'Codesign identity: %s\n' "${CODESIGN_IDENTITY:-none}"
printf 'Launch with: open "%s"\n' "${APP_ROOT}"
if [[ -n "${APP_MODE_PACKAGE}" ]]; then
  printf 'Finder/Launchpad launch mode: default App Mode package in Contents/Resources/AppMode\n'
else
  printf 'Finder/Launchpad launch mode: legacy no-argument HTTP service (no App Mode package staged)\n'
fi
