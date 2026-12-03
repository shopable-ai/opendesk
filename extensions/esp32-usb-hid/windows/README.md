# Windows x64 ESP32 USB HID

OpenDesk 2.11 includes `ESP32HID.status()` and `ESP32HID.tap()`. The Runtime opens the vendor control interface through WinUSB. The built-in Windows ZIP includes `tools/esp32-c2-ledger.exe` for the ledger commands below. That executable uses the same Windows ledger implementation as the Runtime.

## Driver

The reviewed C2 development firmware has USB keyboard interface 0, mouse interface 1 and vendor control interface 2. It does not advertise a Microsoft OS descriptor for automatic WinUSB binding. Use the [driver package source](driver_windows.inf) to produce a signed Windows x64 driver package for `USB\VID_CAFE&PID_4020&MI_02` with `DeviceInterfaceGUIDs` set to `{A45A1060-BC62-4D16-A68A-83701986AB2B}`. The INF source has no signed catalog in this repository. Validate and sign the package using your Windows driver release process. On the authorized Windows host, open an elevated PowerShell prompt in the signed driver package directory, install the signed INF and catalog and verify that the vendor child uses service `WinUSB` while the two HID interfaces retain their Windows HID drivers. [Microsoft WinUSB installation](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/winusb-installation) · [PnPUtil command syntax](https://learn.microsoft.com/en-us/windows-hardware/drivers/devtest/pnputil-command-syntax)

```powershell
pnputil /add-driver .\driver_windows.inf /install
Get-PnpDevice -PresentOnly | Where-Object InstanceId -Like 'USB\VID_CAFE&PID_4020&MI_02\*' | Get-PnpDeviceProperty -KeyName 'DEVPKEY_Device_Service'
```

WinUSB is built into Windows. Using the WinUSB backend through libusb would have the same binding requirement. This build uses WinUSB directly and has no libusb dependency. [libusb Windows backend](https://github.com/libusb/libusb/wiki/Windows)

## Provisioning and board handoff

Use one physical board and one Windows account on the active local console. Keep the board under exclusive custody for the entire handoff. The vendor interface and the ledger are locked per call. These locks do not coordinate serial access between computers or different user profiles.

The Runtime requires a provisioned, private ledger at `%LOCALAPPDATA%\OpenDesk-ESP32-C2.sequence`. Without it even `status()` returns `ledger_unavailable`. Provision from the intended Windows account, without elevation. The maintenance commands use only the local file and do not open USB. Run them from the root of the extracted built-in Windows ZIP in PowerShell after setting `$highWater` to the verified decimal value.

```powershell
.\tools\esp32-c2-ledger.exe ledger provision --high-water $highWater
.\tools\esp32-c2-ledger.exe ledger inspect
```

- For a newly initialized Windows ledger, use `$highWater = 0` with the board disconnected. If this board has ever been used on another host, complete the reviewed handoff below before enabling any Windows USB calls. Preserve an already provisioned ledger and reuse the original file. A second provision fails with the file in place.
- Verify the reported `lastReservedSequence` equals the seed, `pendingSequence` is zero, and a second inspect returns the same values. Retain the inspection with the ledger's account and host information.

## Pending input and reconciliation

A key sequence is persisted as pending before the final desktop guard and USB write. If the guard rejects the target before write, the Runtime clears the pending record. After a write, it clears the record only after validating the matching successful ACK and a status response confirming that sequence with idle input and no stuck keys.

If an attempt remains pending or the Execution ends before reporting the outcome, preserve the ledger and stop the business script. `ledger inspect` reads under the production lock without advancing either the ledger or the device. With separate USB authorization, `status()` may gather firmware status before its own diagnostics advance the reservation and device. It returns `unknown` without a cursor while the record is pending. Take the reviewed ledger snapshot after all authorized diagnostics have finished.

Use `ledger apply` with a `close-pending` review only if a separate reviewer can determine the effect of the exact pending attempt and establish an idle, released device. Keep the original `unknown` result and raw evidence. The receipt records a human disposition and clears the pending marker while preserving the highest reservation. It supplies no JS result, delivery ACK, or cursor. An unchanged editor or a successful diagnostic alone is insufficient. When the result or release cannot be determined, leave the pending marker in place. Never replay the pending input, retry it through another host, or substitute software input.

### Reviewed maintenance commands

The commands below only access local files. With authorization for a real run, use the intended local Windows account, original private ledger on local storage, and the hash-verified maintenance tool from the root of the extracted built-in ZIP. Keep the ledger, review and evidence in access-controlled storage. Run these commands in PowerShell.

```powershell
.\tools\esp32-c2-ledger.exe ledger inspect
.\tools\esp32-c2-ledger.exe ledger apply $reviewPath --review-sha256 $approvedReviewSha256
```

For the macOS side, build the file-only helper from the OpenDesk repository root on macOS, with Go on PATH. Use an absolute `$macLedger` path to the authorized original, initialized C2 ledger. Confirm device and inode against the existing Mac configuration. For the current C2 installation the expected inode is `31703401`. Evidence and the helper can stay in an independent local run directory.

```sh
mkdir -p .runtime/tests/esp32-usb-hid/ledger-maintenance
GO111MODULE=off go build -trimpath -o .runtime/tests/esp32-usb-hid/ledger-maintenance/c2-ledger-mac ./extensions/esp32-usb-hid/windows
.runtime/tests/esp32-usb-hid/ledger-maintenance/c2-ledger-mac --mac-ledger "$macLedger" ledger inspect
.runtime/tests/esp32-usb-hid/ledger-maintenance/c2-ledger-mac --mac-ledger "$macLedger" ledger apply "$reviewPath" --review-sha256 "$approvedReviewSha256"
```

Prepare a UTF-8 JSON object and give the operator the SHA-256 of its exact approved bytes through the approval channel. All reviews use these fields:

| Field | Required value |
| --- | --- |
| `version` | `1` |
| `operation` | `close-pending` or `handoff` |
| `boardAssetId` | Unique physical board asset tag under exclusive custody |
| `operator`, `reviewer` | Two distinct people authorized for this case |
| `destination` | Exact `reviewSnapshot` string from `ledger inspect` on the host whose ledger will be updated |
| `custodyEvidenceSha256` | Lowercase SHA-256 of the custody and authorization record identifying the physical board, hosts, accounts, reviewers and permitted operations |

Add only the fields for the selected operation:

| Operation | Additional fields |
| --- | --- |
| `close-pending` | `disposition` is `observed-applied` or `observed-not-applied`. `applicationEvidenceSha256` binds independent pre/post application, selection and composition evidence. `deviceEvidenceSha256` binds the correlated USB/Raw Input and release/idle evidence for the same pending sequence. Both hashes are lowercase. |
| `handoff` | `source` is the exact source `reviewSnapshot`. `highWater` is a JSON integer strictly above the source, destination and every other verified reservation for that board, and below `4294967295`. `sequenceEvidenceSha256` binds the signed-off source inspection, reservation history and the reviewer's calculation. |

The reviewer checks the actual exhibits, source snapshot, physical chain of custody and operators' authority. The destination checks the reviewed file digest, required fields and its own locked snapshot. The hardware's development serial is shared and the platform device IDs are local. The file-only command cannot authenticate people, prove board identity, or read a remote ledger.

### Same-board handoff in both directions

1. Before touching a real board or account, obtain explicit approval naming the board asset tag, source and destination hosts, OS accounts, original ledger paths and direction. List separately any approved USB diagnostics or controlled local draft tests. Windows live USB also requires a compatible signed driver package, authorized binding of vendor interface `MI_02` and a local console for any UI checks. Keep the source detached after its last authorized observation. Freeze both hosts' callers and diagnostic tools through final read-back, including automatic callers. Hold the unique board under one operator's exclusive custody until release.
2. Inspect the original ledgers independently on each host. A Windows `pendingSequence` must be zero after any reviewed closure. The Mac format has no persisted pending field. Its reported zero is a format placeholder, so explicitly verify there is no unresolved Mac attempt from its execution evidence. Include failed and diagnostic reservations across all known owners of the board. A firmware `lastExecutedSequence` is insufficient to bound reservations. Stop if the history is incomplete or the identity, board custody or idle state is uncertain.
3. Have the reviewer approve the two snapshots and the next high-water mark. Use `ledger apply` only on the destination, while both hosts remain frozen and the board stays disconnected. For Mac → Windows, apply with the Windows executable and preserve the Mac source ledger. For Windows → Mac, apply with the local Mac helper to the same original Mac file and preserve the Windows source ledger. Apply updates the destination in place under the same lock used by the extension. The administrative reservation makes each transfer strictly advance even if the destination was already ahead.
4. Preserve the approved file, exhibits and before/after receipt. Inspect both ledgers again while frozen and verify the source snapshot is unchanged and the destination has its original file identity, reviewed high-water and zero pending. Retain earlier evidence and receipts. Only then release the destination for a fresh, separately authorized `status()` and verify the device is ready. Obtain a new cursor for subsequent authorized inputs. Keep the source disabled until another reviewed handoff returns custody.

A repeat of an applied review fails its snapshot check. Run `ledger inspect` to reconcile an interrupted run, lost output, or a write or flush error. Keep both hosts frozen while the reviewer confirms file identities and compares both ledgers with the reviewed before/after states. The underlying format uses in-place writes and cannot promise atomic recovery from an interrupted write. A mismatch, malformed ledger or uncertain persistence requires separate recovery authorization and evidence. Never restore an older counter or copy over either original ledger.

## Target validation

Use the actual foreground top-level HWND and owning PID from the active local console session. If supplied, `targetFocusIdentifier` must be the focused UI Automation element's exact AutomationId. If supplied, `targetInputSource` is the low 32 bits of `GetKeyboardLayout` for the focused HWND's thread, rendered as `0x` plus eight lowercase hex digits. Obtain the focused HWND from `GetGUIThreadInfo`, then its thread ID from `GetWindowThreadProcessId`. The business script still verifies application draft, selection and IME composition or conversion mode through the approved target. [GetKeyboardLayout](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getkeyboardlayout)

## Cross-build and failure results

For the standalone Native Extension V1 compatibility package, run from the OpenDesk repository root with Go and Zig on PATH.

```sh
python3 -B extensions/esp32-usb-hid/windows/prepare_windows.py --cc 'zig cc -target x86_64-windows-gnu' --output .runtime/tests/esp32-usb-hid/windows-x64-rebuild
```

The output contains a Windows x64 console executable, a hash-pinned V1 manifest, the shared editor declarations, a ZIP with the portable discovery layout, and `build.json` with the executable, ZIP and pinned protocol source hashes. For maintenance from that standalone bundle root, use `.\bin\esp32-usb-hid.exe` with the same `ledger` subcommands. The driver INF and Windows OpenDesk Runtime are separate inputs to an installation. This build can be verified on a cross-build host. USB enumeration and binding, actual keyboard edges, desktop guards and cancellation on Windows require a Windows live run.

`driver_unavailable` indicates a present vendor child without the expected accessible WinUSB registration. `ledger_unavailable` covers a missing, unsafe or unreservable ledger. `stale_cursor` covers device, ledger high-water or previous firmware sequence mismatch. Subsequent `status()` and `tap()` calls can return `unknown` with an existing `pendingSequence` even when the current call does not write a key. Follow the reconciliation instructions before collecting any new input evidence.
