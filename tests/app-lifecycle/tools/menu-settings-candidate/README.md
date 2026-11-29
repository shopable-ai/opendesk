# macOS menu settings candidate harness

Use the start states and criteria in the [migration matrix](../../../../docs/architecture/opendesk-menu-settings-module.md). [AppKit evidence](../../../../docs/quality/opendesk-menu-configuration-live-20261127.md) is a baseline. Build the helper and preflight now; all desktop operation below is for a coordinated run only.

From the repository root:

~~~sh
umask 077
menu_test="$PWD/.runtime/tests/menu-settings-candidate"
mkdir -p "$menu_test"
menu_ax="$menu_test/menu-settings-ax"
xcrun swiftc -warnings-as-errors -module-cache-path "$menu_test/swift-cache" \
  tests/app-lifecycle/tools/menu-settings-candidate/main.swift -o "$menu_ax"
"$menu_ax" preflight
~~~

Preflight only reads permissions. Recheck from the same executable and GUI audit session that will run the test. AX is needed for observations and AX actions; post-event access is also needed for Cmd+W. Screen capture permission is for separate visual collection; this tool emits JSON. A false result, no WindowServer session, or missing test lease leaves associated steps pending. Do not change permissions on the daily account.

## Freeze and observe

Agree on D (signed dev) or P (signed installed), the owner of the desktop input lease, the frozen signed build, a fixture per case, and executable paths and PIDs from the launch receipts. Verify the loaded panel, data directory and UI host independently from candidate logs. A different OPENDESK_APP_DATA_DIR does not isolate single instance state (which uses a user cache directory), Preferences, or other writes to the home directory. Use a disposable test environment.

Set case_dir to a fresh directory under .runtime/tests/menu-settings-candidate/<D|P>/<run>/<case>/. Set bundle, main_pid, main_exe, host_pid and host_exe from the coordinated run. Use exact live executable paths; the helper checks effective user, PID and process birth. If the panel is in the main process, explicitly use that identity for the panel. Set title only after observing the exact window title. Stop on any command failure.

~~~sh
/usr/bin/codesign --verify --deep --strict --verbose=2 "$bundle" >"$case_dir/signature.log" 2>&1
/usr/bin/codesign -d --verbose=4 "$bundle" >"$case_dir/signing-identity.log" 2>&1
"$menu_ax" identity "$main_pid" "$main_exe" >"$case_dir/main.json"
"$menu_ax" identity "$host_pid" "$host_exe" >"$case_dir/host.json"
main_birth=$(/usr/bin/plutil -extract target.birth raw -o - "$case_dir/main.json")
host_birth=$(/usr/bin/plutil -extract target.birth raw -o - "$case_dir/host.json")
"$menu_ax" windows "$host_pid" "$host_exe" "$host_birth" >"$case_dir/windows-before.json"
"$menu_ax" tree "$host_pid" "$host_exe" "$host_birth" "$title" >"$case_dir/panel-before.json"
~~~

Keep build provenance, panel digest, load/bridge logs and signed payload paths beside the receipts. AX and on-screen CoreGraphics are separate inventories: attribute an OS window ID to a panel only with independent evidence, such as an unambiguous reviewed inventory and recording. An AX tree supplies labels, roles, values and enabled/focus state; it does not prove visual layout or VoiceOver announcements. Collect separately reviewed screenshots or recording in the isolated session for rows that require them. The existing exact-window-capture helper is limited to other fixed scenarios.

For M1/M2/M9, capture each manually opened native menu while still open:

~~~sh
"$menu_ax" menu "$main_pid" "$main_exe" "$main_birth" >"$case_dir/menu-A.json"
~~~

Use fresh names for the draft and the **first opening after the save result**. Capture the popup and ordered AX items; if Tools is a submenu, capture that expanded submenu too. The passive mode stops if there is no unique visible popup. Existing [menu-ax](../configurable-tool-menu/README.md) can aid a later coordinated run, but its list can open the menu and does not take an exact executable path. Compare the three menus, main PID/path/birth, host result and before/after isolated menu.json file presence, SHA-256 and relevant IDs. If the first opening goes unobserved, record it as unverified.

## Send one close request, then reconcile

For M3.1 start clean. For M3.2 verify the prescribed draft before each path, and start visual recording or obtain the candidate's ordered native lifecycle log before the request. Manually focus the exact window in the leased session. Run plan with the same arguments as send; plan does not activate a window or dispatch input. Use a fresh receipt filename per distinct authorized dispatch and keep it on failure.

~~~sh
# System close; use hid-cmd-w for the keyboard case or panel-button "$button_name" for a JS AX name.
"$menu_ax" plan "$host_pid" "$host_exe" "$host_birth" "$title" system-close >"$case_dir/close-plan.json"
( set -C; OPENDESK_MENU_SETTINGS_INPUT=authorized "$menu_ax" send \
    "$host_pid" "$host_exe" "$host_birth" "$title" system-close >"$case_dir/close-send.jsonl" )
~~~

System close uses a single AXPress on the native AXCloseButton. Panel-button uses one AXPress inside the JS AXWebArea. Use hid-cmd-w for acceptance: it posts Command down, waits about 55 ms, posts W down and up, then releases Command through the native HID event stream. The PID-directed cmd-w route is for diagnosis. Both require a keyboard layout where virtual key 13 is W and the exact target window focused in the frontmost verified process. Keep competing input out of the leased session. For the AppKit fallback, appkit-control uses the exact native AX identifier and requires a unique enabled control outside the JS AXWebArea. A separate physical click or keyboard reproduction requires independent coordination and a fresh case. Decisions in a native confirmation sheet are separate manual steps. For an in-panel confirmation, send a separately authorized button action only after observing the prompt and proving the first outcome.

The first JSONL line journals unknown before dispatch. A second dispatched line only means AX accepted the request. The Cmd+W receipt remains unknown until independent evidence confirms delivery. On ambiguous scope, missing/partial receipts or unknown outcomes, pause, preserve output and inspect without input. Do not retry, switch backends or replay a prefix. Noclobber prevents accidentally overwriting the same receipt. It does not resolve prior actions.

For dirty close, show that the prompt precedes closing using the recording or ordered lifecycle log. Show the same window ID and preserved draft after Continue, or absence and a fresh B1 session after Discard. Also capture unchanged file and menu. Use fresh fixtures for all six path/decision combinations. For AppKit fallback use only a controlled failure agreed with the candidate owner. Observe the native AppKit tree, report the fallback reason and verify legacy save; never alter signed contents to induce a failure.

## Signed install and offline options (future P)

- **Preferred:** an existing disposable macOS VM with its own GUI and clean test account. Copy the approved self-contained artifact before isolating it, or transfer it offline. Disconnect the guest alone and document its network state. Keep the guest separate from workspace/dev services. Preparation does not create or download a VM or change networking.
- **Alternative:** an existing isolated account or test machine with its own GUI, home and registration. Stage in a private test directory. Use the exact executable in the staged bundle and agreed direct launch method as in the old D evidence. Avoid open -a, lsregister, the daily account and shared installations. An isolated account alone does not make the run offline. Direct executable launch proves staged payload behavior; Finder first launch, Gatekeeper and installer integration require separate evidence.
- **Signature evidence:** codesign --verify --deep --strict checks the local code seal; record signing authority, TeamIdentifier, CDHash and artifact SHA-256. For release first-launch evidence obtain the actual Developer ID signed, notarized and stapled artifact. Assess and first launch it only inside the disconnected disposable guest, preserving quarantine/distribution metadata. Do not clear quarantine or change Gatekeeper. A bundle staged with ditto in the guest still needs a fresh seal check and matching fingerprints. Local seal evidence does not prove M9 or offline Gatekeeper behavior.

The repository installer defaults to /Applications and installs a CLI under the user home. Do not run it on the daily Mac. If installer/registration evidence is required, use the intended mechanism only inside the isolated environment. Leave P pending until the owner identifies an offline environment and accepted signed delivery artifact.
