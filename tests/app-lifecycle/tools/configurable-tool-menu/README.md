This macOS helper inspects the actual AppKit menu of an already launched
OpenDesk candidate and verifies its prompt manager window. It does not start,
stop, install, or configure OpenDesk. Use the isolated candidate’s known PIDs.
Never resolve a PID by app name while an existing OpenDesk instance is running.

Build from the OpenDesk repository root. The helper is separate from the product
build. Keep candidate output and evidence below `.runtime/`; use a short isolated
HOME spelling for the candidate to stay within the Unix socket path limit.

```sh
cd /Users/shopme/Documents/workspace/opendesk
menu_evidence=.runtime/tests/app-lifecycle/configurable-tool-menu
mkdir -p "$menu_evidence"
xcrun swiftc -warnings-as-errors tests/app-lifecycle/tools/configurable-tool-menu/main.swift -o "$menu_evidence/menu-ax"
menu_ax="$menu_evidence/menu-ax"
"$menu_ax" preflight
```

`preflight` reports Accessibility trust as JSON and exits 3 when untrusted.
It does not prompt or change permissions. Fill `menu_pid` from the candidate
launch and `menu_host_pid` from the paired UI host. Check the executable paths
in the receipts against the candidate’s build provenance.

```sh
"$menu_ax" list --pid "$menu_pid" > "$menu_evidence/menu.json"
"$menu_ax" select --pid "$menu_pid" --item prompt-shortcuts > "$menu_evidence/selection.json"
"$menu_ax" manager --ui-host-pid "$menu_host_pid" --timeout-ms 10000 > "$menu_evidence/manager.json"
"$menu_ax" dismiss --pid "$menu_pid"
```

`list` leaves the popup open for capture and expands Tools if present.
Use `--root-only` to inspect without expanding Tools. The ordered `root` and
`tools.items` rows report visible labels and enabled state. The hidden-resource
run should lack Examples/示例代码 and API Docs/API 文档 while retaining Show
OpenDesk/显示主窗口, Recorder/录制自动化, Install Flow…/安装 Flow…,
Edit Menu…/菜单配置…, and Quit/退出. The shortcuts-disabled run should
have no Tools/工具 row. `select` uses exact localized labels; see `--help`
for accepted item names. Its receipt only proves that a request was made and
the popup closed. Run `manager` to prove that the requested window appeared.
Compare `host` and `windowID` between two launches to verify that reopening
reuses the same window.

`manager` is read-only. It requires the exact AX title `OpenDesk · 提示词管理`
(override with `--title`) and a unique onscreen Core Graphics window matching
the helper PID and AX frame. It reports `windowID`, bounds, and AX focus.
Capture it separately with `screencapture -x -l ID PATH` if Screen Recording
is available. Capture the menu while `list` has left it open. The JSON
receipts alone are not visual evidence.

The preferred menu path uses AXPress/AXShowMenu on the target PID’s own
`kAXExtrasMenuBarAttribute` tree. `--allow-pointer-fallback` applies only when
no AX open action is available. It checks the AX hit and PID at the exact
center before opening the status item or hovering over Tools. It never clicks
a leaf by point or replays an AX timeout. Optional `select --keyboard` sends
Down, Right, and Return to the candidate PID, requires an AX highlight as it
goes, and fails if the system cannot route or expose the selection. Verify the
resulting window separately. There is no global keyboard fallback. If a command
fails after input or `dismiss` cannot confirm closure, inspect the candidate
before trying again.

For switch timing, first rehearse a direct switch from the designated away
fixture to the isolated target without allocating a measurement slot. Confirm
the exact foreground PIDs and the same toolbar window hidden then visible.
Use `measure-return` only once this route is stable. After the probe is armed,
its failed receipt distinguishes an away app that stayed in front until the
deadline from an unexpected foreground PID (or no readable PID). It records
the observed PID, last away time, and failure time. Both outcomes still count
as failed samples. A later window inventory can show reappearance, but cannot
prove a direct switch, readiness at that instant, or a valid duration.

For placement and drag checks, use `placement` between physical actions in
the isolated test workspace. It requires the frozen candidate path and PID, an
exact target executable path and PID, and that target in the foreground. It
only emits stable AX/CG window IDs, bounds, and the toolbar's position relative
to the target window origin. It does not capture window content or send input.

```sh
"$menu_ax" placement --bundle "$menu_bundle" --pid "$menu_pid" \
  --target-pid "$isolated_target_pid" --target-executable "$isolated_target_executable" \
  > "$menu_evidence/claude-code-before-drag.json"
```

Run from a background shell or controller that leaves the target in front.
Record an initial receipt, physically drag the toolbar from its original top
grip, then capture a second receipt after release and another after follow has
settled. Capture the gesture separately and compare the two offsets with a
synthetic library to verify persistence. The relative origin in the receipt is
not the persisted offset from the content anchor. Record an absent or ambiguous
window as an observation failure; use separate window evidence for expected
hidden cases. See the [quality record](../../../../docs/quality/opendesk-configurable-tool-menu.md#相对位置与拖动回归)
for the three target applications and their acceptance cases.

To separate entry-point compatibility from native drag delivery, run the
offline comparison from the repository root with the absolute path to the
frozen candidate handoff:

```sh
cd /Users/shopme/Documents/workspace/opendesk
node tests/app-lifecycle/tools/configurable-tool-menu/reproduce-placement.cjs \
  "$PWD/.runtime/tests/configurable-tool-menu/handoff/js-candidate.json"
```

It verifies the package against its signed fingerprint before and after the
run. It reuses the existing window and storage fixtures with the signed JS
resources, and leaves fresh evidence under
`.runtime/tests/configurable-tool-menu/placement-offline.*/comparison.json`.
It compares effective identities and selected libraries, then delivers a
synthetic event through the registered move callback. It does not launch an
app, interact with the native toolbar, or exercise the user's data.

For real OpenCode window geometry, build the separate AX probe from the repo
root. Keep its binary and receipts in the isolated run directory:

```sh
cd /Users/shopme/Documents/workspace/opendesk
mkdir -p .runtime/tests/configurable-tool-menu
window_evidence=$(mktemp -d "$PWD/.runtime/tests/configurable-tool-menu/open-code-windows.XXXXXXXX")
xcrun swiftc -warnings-as-errors tests/app-lifecycle/tools/configurable-tool-menu/open-code-windows.swift -o "$window_evidence/open-code-windows"
```

Use the already isolated OpenCode PID and its process start time in Unix
seconds from the launch receipt; never look up the daily PID by app name.
Hold the run's exclusive desktop input lease before using any mutating command.
The probe checks the executable, bundle ID, process birth, and AX permission.
Start with `open-code-windows PID LAUNCH_EPOCH snapshot`. With the owned target
foreground, `move ID X Y` and `resize ID W H` set window geometry in logical
points, `new` invokes OpenCode's own File → New Window, and `raise ID` checks
that the selected window receives focus. `away` activates Finder; `activate`
returns to the owned OpenCode process. Keep an independent toolbar `placement`
receipt and window screenshot for each observation. This helper does not drag
the toolbar or enter text. If an action times out after dispatch, re-observe
the front PID and window state before deciding what to do next. See the
[real window record](../../../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#跟随拖动与内置菜单).

To collect a before/after focus timeline without sending input, build the
separate sampler in the same evidence directory:

```sh
xcrun swiftc -warnings-as-errors tests/app-lifecycle/tools/configurable-tool-menu/open-code-follow-samples.swift -o "$window_evidence/follow-samples"
"$window_evidence/follow-samples" trace "$run" "$target_pid" "$target_birth_seconds" \
  "$host_pid" "$host_executable" "$toolbar_window_id" "$host_birth_microseconds" 3.4 A-to-B \
  > "$window_evidence/A-to-B.jsonl"
```

Use the PID, executable and start time from the existing placement receipt.
Convert the host’s `launchTime` pair to seconds × 1,000,000 plus microseconds.
The sampler checks the live-editor launch receipt and lease and only reports
CG geometry for the two leased processes. Start it before raising the other
real OpenCode window, with no other desktop operator. Only compare rows with
`frontStable`, `focusedAXStable` and `cgReadable` true and the expected target
ID. `t0` and `t1` bound each reading on the system uptime clock; samples are
discrete. Use independent fresh foreground and onscreen receipts when testing
Finder activation. Stop if the default menu run cannot be kept away from daily
AI apps.

The sampler also accepts `draft RUN PID LAUNCH_EPOCH` to independently
classify an existing isolated OpenCode draft as blank, the exact synthetic
fixture, or unrecognized, without printing the field contents. It never
clicks a prompt or verifies whether an earlier action submitted a message.

For the isolated OpenCode menu and draft trial, build
`open-code-menu-draft.swift` with `xcrun swiftc -warnings-as-errors` into a
fresh `.runtime/tests/configurable-tool-menu/opencode-menu-draft.*` directory.
Pass `RUN CANDIDATE_BUNDLE OWNED_OPENCODE_PID OWNED_OPENDESK_PID`. The probe
assumes the isolated launch receipts under `RUN/live-editor/` and
`RUN/opendesk-default/`, the shared desktop input lease, a `menu-ax` executable
inside `RUN`, and `RUN/fixture-library/library.json` with one enabled synthetic
prompt. Use separate runs and empty drafts for single-line and multiline
fixtures. Give the first nonblank line a unique marker of at least 12 bytes so
the probe can check that it never appears in the conversation transcript, even
when AX splits up the message. Run only during an exclusive desktop slot.
The probe stops without clicking if the foreground/window, clear display
region, exact empty baseline, or native hit test cannot be proved. For this
OpenCode blank composer, the probe recognizes the single U+200B placeholder and
records its raw length. It never trims or normalizes the filled draft, and will
stop rather than accept whitespace projected by AX as exact text. Run the
compiled probe with --check-fixture-text for the offline text checks.

Run the compiled probe with `--check-screen-crop` to verify the capture geometry
without accessing the desktop. A crop may omit a foreign corner overlay only
if one physical screen rectangle still shows the window title area, composer,
and full toolbar. An unverified full-display layer is still a preflight stop.
Captures use a single ScreenCaptureKit display region, with the cursor omitted.
They are retained only after the window identities, order, geometry, and editor
value agree before and after the capture.

The probe waits up to 90 seconds for each of two visual reviews. Inspect
`01-before-menu.png`, then copy its `-screen.json` receipt to the matching
`-review.json` to allow one press of the shortcut-bar item in the real status
menu. Inspect `02-after-menu.png` for the single toolbar and empty composer,
then copy its receipt the same way to allow one mouse down/up on the verified
prompt control. The probe does not type or submit. Finally review
`03-after-button.png` for the same toolbar and filled composer, along with the
WindowServer receipts, action trace, and `checks.json`. Run `node
tests/app-lifecycle/tools/configurable-tool-menu/verify-draft-trial.mjs
RUN/TRIAL.json` for exact draft comparison. A witnessed click with an empty or
partial draft exits with an error; keep the evidence and do not replay it. A
passing comparison alone does not prove native co-visibility or absence of
submission. See the
[menu and draft record](../../../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#opencode-空稿与单次真实按钮样本).

### Prompt toolbar focus and window order

From the repository root, use a current, signed macOS development candidate
under `.runtime/`. This example uses the candidate from the focus trial:

```sh
zsh tests/app-lifecycle/tools/configurable-tool-menu/run-prompt-focus.zsh .runtime/tests/prompt-shortcuts-focus/dist/OpenDesk.app --live
```

Use `--prepare` to compile the probes, stage the fixture, and verify the
candidate without opening windows. Live mode needs Accessibility access and
exclusive use of the active desktop while it runs. It opens a synthetic
AppKit editor with no send action and launches the candidate Runtime and UI
host with an isolated data directory. It invokes the host-managed follow
session directly; it does not test the old status menu item or the installed
OpenDesk application.

The probe checks the process paths, desktop lease, AX control identities and
actual hit tests. It then clicks the same editor once and the prompt once. A
pass requires unchanged native window IDs, foreground, geometry and window
order in all samples, followed by exact AX draft readback. If a click has
already occurred and the probe stops, keep the evidence and do not replay it
in the same run. Each run records hashes, launch logs, and `click-samples.csv`
under `.runtime/tests/prompt-shortcuts-focus/live-focus.*`. For visual
acceptance, also review before and after window captures. See the
[focus regression record](../../../../apps/codex-prompt-shortcuts/docs/HISTORY.zh-CN.md#跟随拖动与内置菜单).
