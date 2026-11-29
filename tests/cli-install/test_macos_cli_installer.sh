#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
INSTALLER="${ROOT_DIR}/scripts/install_macos_cli.sh"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/opendesk-cli-install.XXXXXX")"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

[[ "$(uname -s)" == Darwin ]] || {
  printf 'SKIP: macOS CLI installer test requires Darwin\n'
  exit 0
}

help_text="$(bash "${INSTALLER}" --help)"
grep -Fqx '  app bundle: /Applications/OpenDesk.app' <<<"${help_text}"

app_bundle="${WORK_DIR}/OpenDesk.app"
bin_dir="${WORK_DIR}/CLI's bin"
runtime="${app_bundle}/Contents/MacOS/opendesk"
ui_host="${app_bundle}/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
mkdir -p "$(dirname "${runtime}")" "$(dirname "${ui_host}")"

cat >"${runtime}" <<'EOF'
#!/bin/sh
printf 'FAKE_OPENDESK_V1=<%s>\n' "$@"
EOF
cat >"${ui_host}" <<'EOF'
#!/bin/sh
exit 0
EOF
chmod 755 "${runtime}" "${ui_host}"

OPENDESK_APP_BUNDLE="${app_bundle}" bash "${INSTALLER}" --bin-dir "${bin_dir}"
[[ -x "${bin_dir}/opendesk" ]]
grep -Fqx '# OpenDesk CLI launcher; managed by scripts/install_macos_cli.sh' "${bin_dir}/opendesk"
[[ "$(PATH="${bin_dir}:/usr/bin:/bin" opendesk smoke 'two words')" == $'FAKE_OPENDESK_V1=<smoke>\nFAKE_OPENDESK_V1=<two words>' ]]

quoted_bundle="${WORK_DIR}/OpenDesk's Personal Menu.app"
mv "${app_bundle}" "${quoted_bundle}"
OPENDESK_APP_BUNDLE="${WORK_DIR}/missing.app" bash "${INSTALLER}" --update --app-bundle "${quoted_bundle}" --bin-dir "${bin_dir}"
[[ "$(PATH="${bin_dir}:/usr/bin:/bin" opendesk quoted)" == 'FAKE_OPENDESK_V1=<quoted>' ]]
app_bundle="${quoted_bundle}"
runtime="${app_bundle}/Contents/MacOS/opendesk"

cat >"${runtime}" <<'EOF'
#!/bin/sh
printf 'FAKE_OPENDESK_V2=%s\n' "$*"
EOF
chmod 755 "${runtime}"
bash "${INSTALLER}" --update --app-bundle "${app_bundle}" --bin-dir "${bin_dir}"
[[ "$(PATH="${bin_dir}:/usr/bin:/bin" opendesk refresh)" == 'FAKE_OPENDESK_V2=refresh' ]]

conflict_dir="${WORK_DIR}/conflict"
mkdir -p "${conflict_dir}"
printf 'user-owned command\n' >"${conflict_dir}/opendesk"
if bash "${INSTALLER}" --app-bundle "${app_bundle}" --bin-dir "${conflict_dir}"; then
  printf 'installer overwrote an unmanaged command\n' >&2
  exit 1
fi
[[ "$(cat "${conflict_dir}/opendesk")" == 'user-owned command' ]]

legacy_dir="${WORK_DIR}/legacy"
mkdir -p "${legacy_dir}"
legacy_runtime='/Applications/OpenDesk.app/Contents/MacOS/opendesk'

# A launcher previously installed by this script needs no adoption flag.
cat >"${legacy_dir}/opendesk" <<'EOF'
#!/bin/sh
# OpenDesk CLI launcher; managed by scripts/install_macos_cli.sh
runtime='/Applications/OpenDesk.app/Contents/MacOS/opendesk'
exec "$runtime" "$@"
EOF
bash "${INSTALLER}" --update --app-bundle "${app_bundle}" --bin-dir "${legacy_dir}"
[[ "$("${legacy_dir}/opendesk" managed)" == 'FAKE_OPENDESK_V2=managed' ]]

cat >"${legacy_dir}/opendesk" <<'EOF'
#!/bin/sh
# Stable global entry point for the fixed macOS application bundle.
exec /Applications/OpenDesk.app/Contents/MacOS/opendesk "$@"
EOF
chmod 755 "${legacy_dir}/opendesk"
bash "${INSTALLER}" --adopt-legacy-launcher --app-bundle "${app_bundle}" --bin-dir "${legacy_dir}"
grep -Fqx '# OpenDesk CLI launcher; managed by scripts/install_macos_cli.sh' "${legacy_dir}/opendesk"

bash "${INSTALLER}" --uninstall --bin-dir "${bin_dir}"
[[ ! -e "${bin_dir}/opendesk" && ! -L "${bin_dir}/opendesk" ]]
bash "${INSTALLER}" --uninstall --bin-dir "${legacy_dir}"
[[ ! -e "${legacy_dir}/opendesk" && ! -L "${legacy_dir}/opendesk" ]]

expect_refusal() {
  local expected="$1" output
  shift
  if output="$(bash "${INSTALLER}" --app-bundle "${app_bundle}" --bin-dir "${legacy_dir}" "$@" 2>&1)"; then
    printf 'installer accepted an unmanaged command\n' >&2
    exit 1
  fi
  [[ "${output}" == *"${expected}"* ]]
}

# Never resolve or execute the old destination; it may no longer exist.
ln -s "${legacy_runtime}" "${legacy_dir}/opendesk"
expect_refusal 'refusing to overwrite unmanaged command' --update
expect_refusal 'refusing to remove unmanaged command' --uninstall --adopt-legacy-launcher
[[ "$(readlink "${legacy_dir}/opendesk")" == "${legacy_runtime}" ]]
bash "${INSTALLER}" --update --adopt-legacy-launcher --app-bundle "${app_bundle}" --bin-dir "${legacy_dir}"
[[ ! -L "${legacy_dir}/opendesk" ]]
[[ "$("${legacy_dir}/opendesk" link)" == 'FAKE_OPENDESK_V2=link' ]]
bash "${INSTALLER}" --uninstall --bin-dir "${legacy_dir}"

# A similar stored path, including trailing characters, is still unmanaged.
other_target="${legacy_runtime}"$'\n'
ln -s "${other_target}" "${legacy_dir}/opendesk"
expect_refusal 'refusing to overwrite unmanaged command' --adopt-legacy-launcher
readlink -n "${legacy_dir}/opendesk" | cmp -s - <(printf '%s' "${other_target}")

printf 'PASS: managed CLI install, quoting, legacy migration, conflict protection, and uninstall\n'
