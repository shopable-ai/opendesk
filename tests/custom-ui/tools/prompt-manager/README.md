# Prompt manager macOS acceptance

Run from the OpenDesk repository root. Use only a signed candidate, a synthetic
library, and an isolated target with no real drafts or sessions. This probe
never starts or quits an app, requests permissions, posts keyboard or pointer
events, touches the clipboard, or reads the library.

## Build and freeze the candidate

Use the first-party builder with its default App Mode package. That choice
enables the built-in menu capability and stages the product files in

    Contents/Resources/AppMode

Do not substitute a generic template, a loose CLI, or an external script for
the product menu test. Do not replace files inside a signed bundle. Rebuild and
sign the entire bundle when staged JavaScript, HTML, or its resource manifest
changes. The CLI can be checked separately according to the example README.

    cd /Users/shopme/Documents/workspace/opendesk
    umask 077
    mkdir -p .runtime/tests/prompt-manager
    run=$(mktemp -d "$PWD/.runtime/tests/prompt-manager/native.XXXXXXXX")
    tools_dir=tests/app-lifecycle/tools/configurable-tool-menu
    xcrun swiftc -warnings-as-errors tests/custom-ui/tools/prompt-manager/main.swift -o "$run/prompt-manager-ax"
    xcrun swiftc -warnings-as-errors "$tools_dir/main.swift" -o "$run/menu-ax"
    (unset APP_MODE_PACKAGE; MACOS_SIGNING_MODE=development DIST_DIR="$run/dist" ./scripts/build_macos_app.sh) > "$run/build.log" 2>&1
    source scripts/macos_app_name.sh
    app="$run/dist/$OPENDESK_PRODUCT_APP_NAME"
    codesign --verify --deep --strict "$app"
    node "$tools_dir/fingerprint-candidate.mjs" "$app" > "$run/signed-before.json"

Run the build using the normal account's pinned development signer. Keep the
configured bundle IDs. If Go is not on PATH, set the documented local

    GO_BIN="$HOME/.local/opt/go1.25.13-amd64/bin/go"

in the builder's environment (export or set it inline). With an Intel compiler
on arm64, explicitly set GOARCH=arm64 and CGO_ENABLED=1 for an arm64 candidate
and verify the resulting main binary and nested host with file. The current
builder obtains the Finder filename from scripts/macos_app_name.sh; an older
installed bundle may have a different filename with the same bundle ID.

The fingerprint records both executables, signatures and staged resources.
Compare the actual staged tool.js and manager asset to the intended source
using SHA-256, and record the rendered page version. Repeat the fingerprint
after the trial and compare it with signed-before.json. HEAD alone cannot
identify a build from a modified working tree.

## Prepare a native trial

This launch pattern was used for the previous signed menu candidate; see the
[live menu record](../../../../docs/quality/opendesk-prompt-shortcuts-menu-live-20261127.md)
for the startup and native screenshots. It has to be revalidated against each
new candidate. LaunchServices can activate another instance of the same app;
do not proceed on the strength of open's exit status.

Reserve one exclusive desktop slot with the menu and browser operators. The
existing menu trial lease is the directory

    .runtime/tests/configurable-tool-menu/.desktop-input-active

Acquire it with one atomic mkdir and put the canonical absolute run path in
owner.txt. Stop if mkdir fails. Absence of the directory does not prove that
the browser or a human has released the desktop. Never take over another
run's lease, or stop a process merely because it has the same product name.
Hold the lease for launching, capture and input. Remove only a lease you own
when finished. An AX permission preflight is available via menu-ax preflight;
Screen Recording is separately required for image capture.

Prepare the run's app data, optional isolated menu/target config, and distinct
synthetic library before launch. Start a permitted, isolated eligible target
and record its PID, executable, launch time and focused window. Use explicit
target scoping if available; stop if the only eligible matches are daily apps.
The default menu run must use the bundled menu item. Note an explicit menu
fixture separately if used. This setup denies product analytics in the run
data and keeps all three data locations separate. The short HOME is a symlink
to the run's home, required because the macOS single instance socket is under
HOME/Library/Caches/opendesk/app-instances and has a short path limit.

    mkdir -p "$run/home" "$run/data/analytics" "$run/fixture-library"
    printf '%s\n' '{"schemaVersion":1,"state":"denied"}' > "$run/data/analytics/consent.json"
    short=$(mktemp -d /tmp/pm.XXXXXX)
    ln -s "$run/home" "$short/h"
    /usr/bin/open -n -g -a "$app" --stdout "$run/opendesk.log" --stderr "$run/opendesk.err" \
      --env "HOME=$short/h" --env "CFFIXED_USER_HOME=$run/home" \
      --env "XDG_CONFIG_HOME=$run/home/.config" --env "XDG_DATA_HOME=$run/home/.local/share" \
      --env "XDG_CACHE_HOME=$run/home/.cache" --env "OPENDESK_APP_DATA_DIR=$run/data" \
      --env "OPENDESK_SHORTCUTS_LIBRARY_DIR=$run/fixture-library"

Pass the documented development update source as its own --env argument when
testing HTTP. Do not use launchctl setenv. CFFIXED_USER_HOME and the isolated
data directories avoid using the real library or writing test state to the
regular account home; they do not create a separate WindowServer, and the
signed candidate still uses the existing TCC grants for its identity.

Before launch verify that the exact candidate path has no live process; after
launch obtain the unique main PID by full executable path. Require a fresh
OPENDESK_PRODUCT_APP_READY line from the trial's redirected stdout with both
packageRoot and scriptDir matching the candidate's Contents/Resources/AppMode,
plus the exact executable and trial appDataRoot. Probe the nested host with:

    ax="$run/prompt-manager-ax"
    receipt="$run/identity.json"
    "$ax" identify "$app" "$main_pid" > "$receipt"

Verify CODEX_SHORTCUT_STORAGE later names only the fixture library. Quit
through the owned candidate and target, then verify their PIDs and birth times
are gone before unlinking the run's short HOME alias. Re-identify after any
intentional restart. Avoid the default launcher for this isolated trial: it
does not pass the per-process environment or force a distinct LS instance.

## Observe and operate

Use the [existing menu probe](../../../app-lifecycle/tools/configurable-tool-menu/README.md)
with the receipt's main PID for the AppKit status menu; it handles localized
root labels. It does not prove an opened toolbar by itself. Independently
observe the isolated target and the candidate's windows after selecting
prompt-shortcuts. An inventory contains only the paired UI host's AX windows
and onscreen CG rows, so use it to distinguish absent and offscreen windows.
As in the prior menu trial, click the top management icon with the matching
toolbar and isolated target confirmed, and observe the manager separately.
Never click a prompt row in the toolbar as part of testing the editor.

    "$ax" inventory "$receipt" > "$run/after-menu.json"
    title='OpenDesk · 提示词管理'
    "$ax" snapshot "$receipt" "$title" > "$run/manager-before.json"
    id=$(jq -er '.windowID' "$run/manager-before.json")
    screencapture -x -o -l "$id" "$run/manager.png"
    "$ax" snapshot "$receipt" "$title" "$id" > "$run/manager-after.json"
    diff -u <(jq -S '{title,host,windowID,bounds,cgBounds}' "$run/manager-before.json") \
            <(jq -S '{title,host,windowID,bounds,cgBounds}' "$run/manager-after.json")

Use that same ID for subsequent actions on the observed manager. Use the same
snapshot/capture pairing for the toolbar and the narrow manager, with distinct
filenames. The tool matches a unique AX title/role to one onscreen WindowServer
row by owner PID and bounds (2 point tolerance per component). Inspect the PNG
itself for visual acceptance. A single-window image alone does not prove two
windows were co-visible. Browser preview images are separate evidence.

The snapshot records roles, labels, identifiers and focus, omitting AXValue.
Find one exact role/selector in the output, based on the candidate's actual AX
projection. For example, if the observed button is AXButton with title 保存:

    "$ax" press "$receipt" "$title" "$id" AXButton 'title:保存'

For a body field that exposes AXTextArea and a writable AXValue, keep the UTF-8
fixture inside the run and use set-text, then match-text with the same exact
role and selector. match-text reports only a boolean and compares UTF-8 bytes,
including trailing newlines; exit 4 means a mismatch. For layout, use resize
with width and height in points, then verify the *actual* result in a new
snapshot. For the native close button, use the close selector with AXButton.
If a modal belongs to the same host, re-observe its exact window before acting.

An AX action receipt proves only that the AX call returned success. In WKWebView
the control's writable value and its delivery of an input/change event are
separate questions. After setting text, check the visible unsaved status or
the expected saved/draft readback independently. If a role is unexposed,
resize is clamped, or WebKit does not deliver an edit event, record that result
and use one observed manual action during the exclusive slot when appropriate.
After a timeout or an uncertain result, inspect the owned window and disk state
before deciding whether to act again. Use the library SHA-256 and revision for
storage assertions. Use independent target draft and clipboard observations
for claims about what opening the editor did to the target.
