# ESP32-S3 USB HID firmware and deployment

The ESP32-S3 backend for `HardwareKeyboard` in OpenDesk 2.12.0 uses the Todo User USB development firmware. Choose [reuse](#1-reuse-the-current-lab-board) for a working lab board, [host installation](#2-install-the-host-for-an-already-provisioned-board) for an already provisioned board and a new OpenDesk setup, or [blank-board provisioning](#3-build-and-provision-a-new-blank-board) for a separately identified new unit.

| Evidence | Verified scope |
| --- | --- |
| Pinned source | The complete 45-file firmware tree at Todo User commit `23f172012a8ca81944b38d16dbad2ee3d6c1e94c` matches the historical R1.1 digest manifest. The board overlay and generated configuration have separate digests. |
| Historical image and readback | The archived R1.1 application matches the bytes read back at `0x100000` after the October app-only write. The archived dumps cover `[0,0x136000)`. |
| Running USB version | The recorded December OpenDesk run with the lab board reported `0.2.0-usb-dev` and exercised the protocol. The same version string appears in multiple builds. |
| Current exact image | Unverified. Establishing the running app image requires fresh evidence of the active partition and its app bytes or a trusted device attestation. |
| Blank-board provisioning | Unverified. It requires a separately identified and authorized board, a complete write and verification receipt, and post-boot USB evidence. |

[R1.1 deployment report](../../../todo-user-vue/docs/validation/android-esp32s3-hid-r11-20261018.md) · [December product evidence](../../.runtime/tests/esp32-usb-hid-product-20261203/PRODUCT-EVIDENCE.md) · [Recorded USB response](../../.runtime/tests/esp32-usb-hid-product-20261203/mac-ui/fixture-ycy9157x/observation.json)

## Source and USB contract

The upstream project is `experiments/android-single-phone-hid/firmware/` in the adjacent `todo-user-vue` repository. Use ESP-IDF **6.0.2**, target **esp32s3**, esp_tinyusb **2.0.0**, and TinyUSB **0.21.0~2**, as recorded in the dependency lock. The base defaults select the normal project configuration. The USB overlay opts into USB transport, enables two HID instances and one vendor instance, and disables the secondary Serial/JTAG console so USB-OTG can own the internal PHY. Use a separate USB sdkconfig and build directory. A board overlay supplies geometry and partition settings when the base profile differs from the board. [Base defaults](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/experiments/android-single-phone-hid/firmware/sdkconfig.defaults) · [USB defaults](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/experiments/android-single-phone-hid/firmware/sdkconfig.usb.defaults) · [Dependency lock](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/experiments/android-single-phone-hid/firmware/dependencies.lock)

| Input | Expected SHA-256 |
| --- | --- |
| `sdkconfig.defaults` | `8e144f287be6ddff662363c8ac0602f30404ba5a49b86282b9fb05ba703741ae` |
| `sdkconfig.usb.defaults` | `9e93291b51151cad853d13b6f7241632126df39fa8dabb588499dc8cdf8b3ff8` |
| `dependencies.lock` | `f74143ba5c61d148b6777898f6c924ce0dd62d1250ae1da2081536152395c277` |
| `main/usb_runtime.c` at R1.1 and current inspected HEAD | `1ad4fd342295a872992fa77b253880390ac57a1b0c736abfd207b2a336cd1283` |
| `main/usb_runtime.c` in C3 | `30f67fd01bc80f84105ea54e81c7b25f4a2921ac82423f31e71fd8e6dc10855e` |
| `main/hid_control_protocol.c` | `cdf05bd36a94d92f6227985120c64af3e037649491fbc3ec2edaf6a96e815580` |
| `main/hid_control_protocol.h` | `759517afb4a5c229b5c3505933f42abe8744792d249c8766d79838a16928f346` |

The codec hashes are the exact pins used by OpenDesk. Frames use protocol 1.0, a 12-byte little-endian header beginning with `54 48`, a payload of up to 512 bytes, and a 4-byte CRC-32/ISO-HDLC trailer. A frame may span USB packets. Compare the ACK frame sequence, echoed request sequence, result code, and accepted/executed/report-sent fields. The historical physical board reported capability mask `0x0000038f`, queue capacity 8, and zero absolute axis limits. The mask covers keyboard, US-layout ASCII, relative pointer, scroll, cancel, release-all, and health. OpenDesk's tap implementation requires keyboard, release-all, and health. A firmware ACK records firmware execution and report submission. Use independent operating-system edges and UI readback to verify delivery. An uncertain send stops further input. Use read-only protocol status and UI observation for reconciliation, with no automatic resend or software input fallback. Firmware cancellation and the shared host sequence protect the session, with no authenticated per-device identity or exactly-once guarantee across reconnects. [OpenDesk codec pins](prepare.py) · [Firmware USB runtime](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/experiments/android-single-phone-hid/firmware/main/usb_runtime.c) · [Protocol schema](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/automation/contracts/hid-control-protocol.yaml) · [Hardware protocol transcript](../../../todo-user-vue/.runtime/r28-b/usb-c3/app-info.log)

The R1.1 board enumerated on macOS as USB 2.0 full speed, development VID:PID `CAFE:4020`, `bcdDevice=0x0200`, manufacturer `shopable-ai`, product `OpenDesk`, serial `dev-only-single-unit`, configuration 1. The serial is a firmware constant. Use one matching development unit and verify its physical USB port. Manufacturer and product are configurable display labels. The historical board's ROM probe identified ESP32-S3 QFN56 rev 0.2 with 8 MiB PSRAM and 16 MiB flash. Its precise PCB model and revision remain unknown. Use an ESP32-S3 DevKitC-1 or equivalent with native USB-OTG for a new board. Connect the native data port (GPIO19 D−, GPIO20 D+) for HID. The board's UART bridge or ROM downloader is the build/flash entry point. The ROM identity `303A:1001` observed on the historical board is separate from the running HID identity. [Physical configuration bytes](../../../todo-user-vue/work/hid-r11/20261018T142458Z-mac-composite/actual-config-descriptor.stdout) · [Board and SDK guide](https://github.com/shopable-ai/todo-user/blob/23f172012a8ca81944b38d16dbad2ee3d6c1e94c/experiments/android-single-phone-hid/README.md) · [Espressif DevKitC-1 guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide.html)

| Interface (alternate 0) | Descriptor | Endpoints |
| --- | --- | --- |
| 0, `MI_00` | HID boot keyboard, class/subclass/protocol `03/01/01`, 65-byte report descriptor | Interrupt IN `0x81`, 16-byte max packet, 10 ms |
| 1, `MI_01` | HID boot mouse, `03/01/02`, 77-byte report descriptor | Interrupt IN `0x82`, 16-byte max packet, 10 ms |
| 2, `MI_02` | Vendor Control, `FF/00/00` | Bulk OUT `0x03`, bulk IN `0x83`, each 64-byte max packet |

### Windows driver requirement

Bind WinUSB to the composite child `USB\VID_CAFE&PID_4020&MI_02`. The x64 INF sets `DeviceInterfaceGUIDs` to `{A45A1060-BC62-4D16-A68A-83701986AB2B}`, which matches the host. The installable package requires that INF and its trusted signed catalog, `esp32-c2-winusb.cat`. Leave the composite parent and both HID children on their standard Windows drivers. Check the child hardware ID and driver in Device Manager or PnP enumeration. Then use the host's device-interface enumeration and inspect alternate 0 and both bulk pipes before issuing a protocol request. [INF source](windows/driver_windows.inf) · [Windows installation](windows/README.md) · [Installing WinUSB](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/winusb-installation)

The local Windows x64 Runtime and extension ZIP has an archived digest and PE verification receipt. A signed catalog, an authorized Windows hardware validation host, and an authorized driver-signing release path could not be established from the available local records. Installation evidence requires a matching catalog that passes Windows driver policy, successful PnP binding to `MI_02`, and enumeration of the expected GUID and bulk pipes on the authorized host. Live Windows USB and input remain unverified. [Windows package receipt](../../.runtime/tests/esp32-usb-hid-product-20261203/windows-portable-verification.json)

The source supplies no Microsoft OS descriptors. The C3 and R1.1 ELF symbol tables contain only the weak TinyUSB `tud_descriptor_bos_cb` and `tud_vendor_control_xfer_cb` defaults. The first returns NULL and the second returns false. A vendor interface alone does not trigger automatic WinUSB binding. If driverless Windows setup becomes a requirement, add and validate Microsoft OS descriptors for interface 2 and a matching interface GUID in a separately versioned image. The explicit binding path can use the existing firmware. These VID/PID and serial values are for development. Production distribution needs an assigned USB identity and a per-unit identification plan. [Microsoft OS descriptors](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/microsoft-defined-usb-descriptors) · [TinyUSB 0.21.0 callback defaults](https://github.com/hathach/tinyusb/blob/0.21.0/src/device/usbd.c)

## Historical images and offline verification

The following application SHA-256 values were recomputed from local artifacts. C0 and R2.8-A used the 2 MiB development layout. The physical lab board used the existing 16 MiB OTA layout, with the app at `0x100000`. C2 used the C1 USB candidate. A later C3 app-only write replaced C2, then R1.1 replaced C3. Historical app-only writes retained the existing bootloader and partition table. The generated complete build manifests describe their build outputs and do not attest the resident bootloader or full flash contents. [C0 and R2.8/C3 records](../../../todo-user-vue/docs/validation/android-usb-hid-execution-board.md) · [Later R1.1 records](../../../todo-user-vue/docs/validation/android-esp32s3-hid-r11-20261018.md)

| Image | Bytes | SHA-256 |
| --- | ---: | --- |
| C0 USB build | 216336 | `57df06815073acd1acf10d0ee1b26f1ab08abd0d950b176c89b7efbb4c2d7a16` |
| R2.8-A USB build | 216336 | `b6ca37efb073c8f1e4be8ccb371c73d32f8bd66e544512146fb2760855e8ba1a` |
| C1 USB candidate, deployed in C2 | 216336 | `c416018831baa8439a00e1f6397963997d619e9f71b4b8c7cdde8e6d95c731b5` |
| C3, `d24d31ac-dirty` | 216816 | `4c52a6ac6cc01b2f0221295695cb6c7d0aee85ad79f94ffec409064403882dd8` |
| R1.1, `23f17201-dirty` | 216784 | `1e87b6396d3ebc04012ff12c5198472e13cb53a14da172584a92eafc16f9aece` |

C3's 45-file firmware manifests match each other, the staged build inputs, and subsequent commit `2e4dc1546188542b1c4b804be49c0f0093ec3be6`. C3 had tracked USB runtime and test changes at build time. R1.1's 45 firmware file digests match commit `23f172012a8ca81944b38d16dbad2ee3d6c1e94c` and the firmware source at inspected Todo User HEAD `8de2d8ae5624c3574a445ec00b25d27ec6774941`. The R1.1 image still embeds the dirty build descriptor, build time, and ELF hash. The board-specific config, toolchain, and image metadata are additional build inputs. A clean rebuild can produce a different binary hash. Historical UART matched R1.1's `23f17201-dirty`, compile timestamp, and ELF hash prefix `da2b58f62`. The historical readback proves R1.1's app bytes within `[0,0x136000)` at that time. The firmware does not expose the full build or flash digest over the current protocol. [C3 input manifest](../../../todo-user-vue/.runtime/r28-b/firmware-usb-c3/source-start.json) · [R1.1 input manifest](../../../todo-user-vue/work/hid-r11/20261017T171404Z/firmware/source-start.json) · [R1.1 UART audit](../../../todo-user-vue/work/hid-r11/20261018T134103Z-phone-usb-observe/firmware-version-audit.json) · [R1.1 readback receipt](../../../todo-user-vue/work/hid-r11/20261017T171404Z/firmware/readback-verification.json)

| R1.1 local file under `work/hid-r11/20261017T171404Z/firmware/` | Expected SHA-256 |
| --- | --- |
| `sdkconfig` | `84fedb063d35d6958cc638cc190ee1cc2b91c76daee28f8513707f255e92fe4e` |
| `board-usb.defaults` | `1e33e25f3986e874d7b8cca925481fec2da10368e98639e0a2e9a293311d4ee2` |
| `partitions.csv` | `c91d22bbbf92ef6fe72ee16ea2f1a0fde6bfbe20943249e99ba5229d0aaf77a6` |
| `build/flasher_args.json` | `0982c78391e0b03b620ca454b0484f928b44c1cce2f933ec0ddb7d8061376194` |
| `build/todo_user_single_phone_hid.elf` | `da2b58f62f149a99ef456018173a5800dfe3363066e0a5329a2ee4a999cb7485` |
| `build/bootloader/bootloader.bin` | `5b6a142cfb0e1cef28e747ab91f58e7d2056dc5bafd48ac83cb4c6919ec63bc2` |
| `build/partition_table/partition-table.bin` | `4d122ca60c7321c2c4cb393d3b612908263c2c860e92edd43036edbfd1c762e0` |
| `build/ota_data_initial.bin` | `7d2c7ac4888bfd75cd5f56e8d61f69595121183afc81556c876732fd3782c62f` |
| `source-start.json` | `aff0effb5b9ccbfe3b520f475735484cb1a601329a62056e6a0a42d5a57d700d` |
| `flash-before-prefix.bin` | `c46eaa5c4fa72c401432001354adcde95ce5da32a57808745a6fb2b82a06f00f` |
| `flash-after-prefix.bin` | `53f608f57b3751f3c7203bf815b694c2a9eb728afb16684487267262ea55501d` |

The generated R1.1 manifest describes 16 MiB flash, DIO, and 80 MHz. Its flash set contains the bootloader at `0x0`, partition table at `0x8000`, initial OTA data at `0xd000`, and application at `0x100000`. The historical write replaced just the application in the existing `ota_0` slot. A fresh board uses the address map generated for its own selected profile.

From the OpenDesk repository root, rerun the local source, app, and historical readback check below. The dumps and archived build outputs are local evidence, outside the published source tree.

```sh
python3 - <<'PY'
import hashlib
import json
import subprocess
from pathlib import Path

repo = Path('../todo-user-vue')
archive = repo / 'work/hid-r11/20261017T171404Z/firmware'
revision = '23f172012a8ca81944b38d16dbad2ee3d6c1e94c'
prefix = 'experiments/android-single-phone-hid/firmware'

def sha256(data):
    return hashlib.sha256(data).hexdigest()

manifest_bytes = (archive / 'source-start.json').read_bytes()
assert sha256(manifest_bytes) == 'aff0effb5b9ccbfe3b520f475735484cb1a601329a62056e6a0a42d5a57d700d'
manifest = json.loads(manifest_bytes)
tracked = subprocess.check_output(
    ['git', '-C', str(repo), 'ls-tree', '-r', '--name-only', revision, '--', prefix], text=True
).splitlines()
assert len(manifest) == len(tracked) == 45
assert {item['file'] for item in manifest} == set(tracked)
for item in manifest:
    committed = subprocess.check_output(['git', '-C', str(repo), 'show', f'{revision}:{item["file"]}'])
    assert sha256(committed) == item['sha256'], item['file']

app = (archive / 'build/todo_user_single_phone_hid.bin').read_bytes()
assert len(app) == 216784
assert sha256(app) == '1e87b6396d3ebc04012ff12c5198472e13cb53a14da172584a92eafc16f9aece'
before = (archive / 'flash-before-prefix.bin').read_bytes()
after = (archive / 'flash-after-prefix.bin').read_bytes()
assert sha256(before) == 'c46eaa5c4fa72c401432001354adcde95ce5da32a57808745a6fb2b82a06f00f'
assert sha256(after) == '53f608f57b3751f3c7203bf815b694c2a9eb728afb16684487267262ea55501d'
start, end = 0x100000, 0x135000
assert len(before) == len(after) == 0x136000
assert sha256(before[start:start + 216816]) == '4c52a6ac6cc01b2f0221295695cb6c7d0aee85ad79f94ffec409064403882dd8'
assert after[start:start + len(app)] == app
assert set(after[start + len(app):end]) == {0xff}
assert before[:start] == after[:start] and before[end:] == after[end:]
print('PASS: 45 source hashes, R1.1 app, C3-to-R1.1 historical readback')
PY
```

With ESP-IDF's Python environment selected, run this from the same directory to inspect the archived app header and embedded build descriptor.

```sh
python -m esptool --chip esp32s3 image-info ../todo-user-vue/work/hid-r11/20261017T171404Z/firmware/build/todo_user_single_phone_hid.bin
```

## Deployment scenarios

### 1. Reuse the current lab board

Keep the running firmware and use the native USB port. With one board attached, verify the composite topology, physical port, and existing host ledger. The validated Mac setup identifies the board at USB location `0x00100000`. Use `HardwareKeyboard.status()` to check compatibility without sending a key. Require the expected firmware string and capabilities, a connected device, an empty firmware queue, and no stuck inputs. Treat ambiguity, a busy ledger, or a disconnected device as a stop. Use the local fixture before pointing an automation at another editor. Reuse requires a compatible running device and leaves it in application mode. [OpenDesk API](../../docs/api/esp32-usb-hid.md) · [macOS fixture](../../examples/esp32-usb-hid/README.md)

The shared lab sequence file is `../todo-user-vue/work/esp32s3-c2/20261016T142944Z/native-host/c2-usb-host.sequence`, inode **31703401** on the Mac. Retain the same regular file, owner, private mode, and inode. Preserve its exclusive lock and monotonic sequence across cooperating hosts. A normal protocol request, including a status query, reserves its next sequence and persists it in place. Avoid truncating, replacing, resetting, copying it back from a snapshot, or provisioning a competing ledger for the same board. The filesystem and lock of the existing ledger are local to the Mac. Hand off the device explicitly before a different host acquires it, with sequence continuity and no concurrent client. Windows cross-host continuity is unverified until the host handoff and durable sequence procedure have their own evidence. [Mac ledger binding](../../examples/esp32-usb-hid/README.md) · [Existing C2 host and sequence contract](../../../todo-user-vue/work/esp32s3-c2/20261016T142944Z/native-host/README.md)

### 2. Install the host for an already provisioned board

Follow the installation and status commands for an OpenDesk 2.12.0 host with `HardwareKeyboard`. Compare the published archive digest and verify the platform signature before starting it. Set `OPENDESK_RUNTIME` to the absolute path of the verified executable. On macOS use the signed app's `Contents/MacOS/opendesk` and bind the original private ledger with the three documented variables. On Windows use the x64 Runtime, the signed `MI_02` WinUSB driver package, and the current user's approved ledger. [Installation and status commands](../../examples/esp32-usb-hid/README.md) · [Windows driver and ledger](windows/README.md)

Record the Runtime path, version and digest, the verified signing identity, the approved ledger identity, then the actual device and idle response. A status query advances the existing ledger and sends no keyboard input. The macOS local development signature and the Windows cross-package digest cover development evidence. Developer ID signing, notarization, independent first install and Windows driver validation have separate acceptance receipts.

### 3. Build and provision a new blank board

The procedure below is for a separately identified blank ESP32-S3. Fresh-board full provisioning was not run in this audit. The recorded live procedure instead used an authorized app-only replacement, offline image validation, an independent app readback with adjacent-sector checks, normal reset, and descriptor/firmware queries on the existing lab board. Never apply its offsets or custom partition map to a board with a different layout. [R1.1 build command receipt](../../../todo-user-vue/work/hid-r11/20261017T171404Z/firmware-idf-build-2.command.json) · [ESP-IDF first build and flash](https://docs.espressif.com/projects/esp-idf/en/v6.0.2/esp32s3/get-started/start-project.html)

1. Confirm the board, module and PCB revisions, native USB pins, data cable, ROM/BOOT recovery, and exact serial port. Set `PORT` to the new board's downloader port after entering ROM mode. Use the following read-only probes. Match capacity, mode, and clock to the board. The test profile below assumes standard unencrypted development provisioning. Use the board's approved provisioning procedure for a security-enabled board or one containing existing data.

   ```sh
   python -m esptool --chip esp32s3 --port "$PORT" --before no-reset --after no-reset get-security-info
   python -m esptool --chip esp32s3 --port "$PORT" --before no-reset --after no-reset flash-id
   ```

2. From the OpenDesk root in a shell with ESP-IDF 6.0.2 activated, stage the pinned firmware under `.runtime/`. Build with the USB overlay. If the base flash settings do not match the board, use the staged project's `menuconfig` to select the confirmed geometry and rebuild. Keep the standard project partition profile for blank-board testing unless a particular layout is required. Verify the built target, generated partition map, resolved dependencies, and all files named in `flasher_args.json`. Record the Git SHA, source and config hashes, SDK/tool versions, the manifest, and all flash image hashes before writing.

   ```sh
   revision=23f172012a8ca81944b38d16dbad2ee3d6c1e94c
   prefix=experiments/android-single-phone-hid/firmware
   mkdir -p "$PWD/.runtime/tests/esp32-usb-hid"
   stage=$(mktemp -d "$PWD/.runtime/tests/esp32-usb-hid/firmware-build.XXXXXXXX")
   git -C ../todo-user-vue archive "$revision" "$prefix" | tar -x -C "$stage"
   src="$stage/$prefix"
   idf.py -C "$src" -B "$stage/build" -D IDF_TARGET=esp32s3 \
     -D SDKCONFIG="$stage/sdkconfig" \
     -D "SDKCONFIG_DEFAULTS=$src/sdkconfig.defaults;$src/sdkconfig.usb.defaults" build
   python -m esptool --chip esp32s3 image-info "$stage/build/todo_user_single_phone_hid.bin"
   ```

3. Once the exact blank device and image set are approved for flashing, use the same shell and set `PORT` to its confirmed downloader port. Run the flash command. Return the board to ROM download mode if needed, then verify the flashed files with the build's address and file list. Keep the verify result. Full erase and eFuse writes are outside this procedure.

   ```sh
   idf.py -C "$src" -B "$stage/build" -p "$PORT" flash
   (cd "$stage/build" && python -m esptool --chip esp32s3 --port "$PORT" verify-flash @flash_args)
   ```

4. Before the first USB call, keep the current lab board disconnected and prepare a separate host sequence ledger for the newly provisioned board. Both development images report the same serial. Confirm the physical asset, the released USB configuration and the host's accepted location or interface. Preserve the current board's original ledger.

   On macOS, from the OpenDesk root, the commands below create a fresh private ledger for a board that has never received a C2 command. The initial positive reservation satisfies the macOS preparation contract. Keep the directory path with the board's record. If the new board's approved USB topology differs from the fixed location in this lab build, qualify a separate configuration before proceeding.

   ```sh
   mkdir -p .runtime/tests/esp32-usb-hid
   (
     set -eu
     umask 077
     host_stage=$(mktemp -d "$PWD/.runtime/tests/esp32-usb-hid/new-board.XXXXXX")
     printf '%010d\n' 1 > "$host_stage/c2.sequence"
     printf 'New host directory: %s\n' "$host_stage"
   )
   ```

   On Windows, use an isolated local account with no ledger for another board. With the new board disconnected, run the commands below from the root of the unpacked Windows Runtime candidate. Verify the returned high-water mark and pending sequence are both zero. If provision reports that a file exists, preserve it and establish the board's ledger identity before continuing.

   ```powershell
   .\tools\esp32-c2-ledger.exe ledger provision --high-water 0
   .\tools\esp32-c2-ledger.exe ledger inspect
   ```

5. Exit download mode with normal RESET and connect USB-OTG. Verify both OS HID functions and the vendor interface. Confirm the host reports compatible protocol, capabilities and idle state, then run the controlled local draft fixture with independent OS edge and application readback evidence. On macOS, set `OPENDESK_RUNTIME` to the verified executable as described in [host installation](#2-install-the-host-for-an-already-provisioned-board). From the OpenDesk root, set `host_stage` to the new host directory printed above. Run status and the zero-key preflight. Once both succeed and the fixture and board are under exclusive control, remove `--preflight` to run the draft.

   ```sh
   export OPENDESK_ESP32_HID_LEDGER="$host_stage/c2.sequence"
   export OPENDESK_ESP32_HID_LEDGER_DEVICE="$(stat -f %d "$OPENDESK_ESP32_HID_LEDGER")"
   export OPENDESK_ESP32_HID_LEDGER_INODE="$(stat -f %i "$OPENDESK_ESP32_HID_LEDGER")"
   "$OPENDESK_RUNTIME" -script examples/esp32-usb-hid/status.js -console-mode script
   python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME" --preflight
   ```

   On Windows, use the account provisioned for the board and follow the [local draft fixture](../../examples/esp32-usb-hid/windows/README.md). Retain the board identification, flash map, image digests, flash and verification receipts, descriptor capture, host state and fixture evidence together.
