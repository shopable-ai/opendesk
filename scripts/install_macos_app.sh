#!/usr/bin/env bash
# Install a complete, verified first-party macOS bundle and its managed CLI.
set -euo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
source "$root/scripts/macos_app_name.sh"
source "$root/scripts/macos_signing.sh"

source_app="$root/dist/$OPENDESK_PRODUCT_APP_NAME"
applications=/Applications
bin_dir=${OPENDESK_CLI_BIN_DIR:-$HOME/.local/bin}
backup_dir="$root/.runtime/install/macos"

die() { printf 'OpenDesk app installer: %s\n' "$*" >&2; exit 1; }
exists() { [[ -e "$1" || -L "$1" ]]; }

while (($#)); do
  case "$1" in
    --source|--applications-dir|--bin-dir|--backup-dir)
      (($# >= 2)) || die "$1 requires a path"
      [[ "$2" = /* ]] || die "$1 requires an absolute path"
      case "$1" in
        --source) source_app=${2%/} ;;
        --applications-dir) applications=$2 ;;
        --bin-dir) bin_dir=$2 ;;
        --backup-dir) backup_dir=$2 ;;
      esac
      shift 2 ;;
    --help|-h)
      printf '%s\n' 'Usage: bash scripts/install_macos_app.sh [--source PATH] [--applications-dir PATH] [--bin-dir PATH] [--backup-dir PATH]' \
        'Defaults: dist/OpenDesk.app, /Applications, ~/.local/bin and .runtime/install/macos.'
      exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[[ "$(uname -s)" == Darwin ]] || die 'this installer supports macOS only'
[[ -d "$applications" && ! -L "$applications" ]] || die "not a real Applications directory: $applications"
applications="$(cd "$applications" && pwd -P)"
installed="$applications/$OPENDESK_PRODUCT_APP_NAME"
transition="$applications/$OPENDESK_TRANSITION_APP_NAME"
[[ ! -L "$source_app" && -d "$source_app" ]] || die "not a real source bundle: $source_app"
source_app="$(cd "$source_app" && pwd -P)"
[[ "$source_app" != "$applications/"* ]] || die 'stage the source outside the destination Applications directory'

macos_signing_load verify
verify_product() {
  macos_product_bundle_matches "$1" "$OPENDESK_PRODUCT_BUNDLE_ID" || die "unrecognized bundle: $1"
  macos_signing_verify_app "$1" "$OPENDESK_PRODUCT_BUNDLE_ID"
}
verify_product "$source_app"
[[ "$(plutil -extract CFBundleDisplayName raw -o - "$source_app/Contents/Info.plist")" == OpenDesk ]] ||
  die "unexpected display name: $source_app"
[[ -x "$source_app/Contents/MacOS/opendesk" &&
   -x "$source_app/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host" ]] ||
  die "missing runtime or UI host: $source_app"
macos_require_idle_bundles "$installed" "$transition"

# The lock also owns a private staging directory on the destination volume.
stage="$applications/.opendesk-install.lock"
mkdir -m 700 "$stage" || die "cannot acquire install lock: $stage"
new_at_destination=false
committed=false
cleanup() {
  local rc=$? name
  if [[ "$committed" == false ]]; then
    if [[ "$new_at_destination" == true ]]; then
      mv "$installed" "$stage/rejected" || { printf 'Rollback incomplete; retain %s\n' "$stage" >&2; return 1; }
    fi
    for name in "$OPENDESK_PRODUCT_APP_NAME" "$OPENDESK_TRANSITION_APP_NAME"; do
      if [[ -d "$stage/previous/$name" ]]; then
        mv "$stage/previous/$name" "$applications/$name" || { printf 'Rollback incomplete; retain %s\n' "$stage" >&2; return 1; }
      fi
    done
  fi
  chmod -R u+w "$stage"
  rm -rf "$stage"
  return "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

for app in "$installed" "$transition"; do
  if exists "$app"; then verify_product "$app"; fi
done
mkdir -p "$backup_dir"
backup_dir="$(cd "$backup_dir" && pwd -P)"
[[ "$backup_dir/" != "$applications/"* ]] || die 'keep rollback backups outside Applications'
backup="$(mktemp -d "$backup_dir/upgrade.XXXXXX")"
printf 'Rollback backup: %s\n' "$backup"

for app in "$installed" "$transition"; do
  if exists "$app"; then
    ditto "$app" "$backup/${app##*/}"
    verify_product "$backup/${app##*/}"
  fi
done
if exists "$bin_dir/opendesk"; then cp -Pp "$bin_dir/opendesk" "$backup/opendesk-launcher"; fi

ditto "$source_app" "$stage/$OPENDESK_PRODUCT_APP_NAME"
verify_product "$stage/$OPENDESK_PRODUCT_APP_NAME"
mkdir "$stage/previous"
macos_require_idle_bundles "$installed" "$transition"
for app in "$installed" "$transition"; do
  if exists "$app"; then
    verify_product "$app"
    mv "$app" "$stage/previous/${app##*/}"
  fi
done
mv "$stage/$OPENDESK_PRODUCT_APP_NAME" "$installed"
new_at_destination=true
bash "$root/scripts/install_macos_cli.sh" --adopt-legacy-launcher --app-bundle "$installed" --bin-dir "$bin_dir"
committed=true
printf 'Installed OpenDesk: %s\n' "$installed"
