#!/usr/bin/env bash
# Finder filename for the first-party product. Bundle IDs and display names are separate.
OPENDESK_PRODUCT_APP_NAME='OpenDesk.app'
OPENDESK_TRANSITION_APP_NAME='OpenDesk Personal Menu.app'
OPENDESK_PRODUCT_BUNDLE_ID='com.opendesk.cli'
OPENDESK_PRODUCT_APP_MODE_ID='com.opendesk.desktop'

macos_product_bundle_matches() {
  local app="$1" bundle_id="$2" manifest="$1/Contents/Resources/AppMode/opendesk.app.json"
  [[ -d "$app" && ! -L "$app" ]] &&
    [[ "$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist" 2>/dev/null)" == "$bundle_id" ]] &&
    [[ "$(plutil -extract CFBundleExecutable raw -o - "$app/Contents/Info.plist" 2>/dev/null)" == opendesk ]] &&
    [[ "$(plutil -extract id raw -o - "$manifest" 2>/dev/null)" == "$OPENDESK_PRODUCT_APP_MODE_ID" ]]
}

# Match executable paths: independent builds and Native Messaging hosts may
# share names or identifiers but run from other locations.
macos_require_idle_bundles() {
  local processes app
  processes="$(ps -axww -o pid=,comm=)" || return 1
  for app in "$@"; do
    if awk -v prefix="$app/Contents/" '
      { sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "") }
      index($0, prefix) == 1 { print "Running: " $0 > "/dev/stderr"; found=1 }
      END { exit !found }' <<<"$processes"; then
      printf 'Quit the active OpenDesk bundle before replacing it: %s\n' "$app" >&2
      return 1
    fi
  done
}
