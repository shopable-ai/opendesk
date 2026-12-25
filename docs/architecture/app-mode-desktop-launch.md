---
title: App Mode desktop launch contract
description: Development and released desktop launch paths for App Mode packages.
---

# App Mode desktop launch contract

> **Audience: OpenDesk 官方源码维护者 / distribution maintainer.** 这页描述 Runtime、bundled App Mode、`apps/opendesk` 与 macOS/Windows release staging 的内部启动契约。普通第三方 App 开发者不需要 checkout OpenDesk 源码或使用 repository build scripts；请从 [Script App Packaging](../api/script-app-packaging.md) 和 [Installed Runtime App Builder](../api/app-builder.md) 开始。

## Boundary

`-app <directory>` remains the explicit development and portable CLI entry point. The official OpenDesk desktop distribution
always stages its first-party default App Mode package beside the executable. The executable discovers that package only when
launched with no user arguments. A developer can still build a generic Runtime template explicitly, but that is not an
official OpenDesk product artifact.

`examples/app-mode/basic` is a development fixture and must not be described as the product released to end users.

App Mode does not create a TCP execution Runtime endpoint. Its `singleInstance` control uses the platform App Shell lease
(Unix socket on macOS, named mutex/named pipe on Windows); Runtime HTTP endpoint allocation belongs to the separate
Framework/HTTP startup path. The official OpenDesk product may start an auxiliary Inspector/Workbench server in that same App
Mode process. It uses a random port, begins with loopback-only access policy, and does not create another Runtime, App Shell,
Tray/Menu, Scheduler, Recorder, or main App Mode execution.

## Official product process ownership model

The diagram below is a **logical ownership diagram, not a captured parent/child PID tree**. A live qualification must still
record PID, PPID, executable path, build identity and launch arguments from the target machine.

```text
one official OpenDesk product identity
└── opendesk main process                         (single-instance owner)
    ├── App Shell / tray / Scheduler / Goja executions
    │   └── stay inside the main OS process
    └── one shared ProcessDriver                  (lazy owner)
        └── 0 → 1 opendesk-ui-host                (starts on first host-backed UI)
            └── platform web-engine helpers       (count separately in live evidence)
```

For the official `com.opendesk.desktop` package, the main App execution, Recorder, Desktop Measurement, Scheduler executions
and App-owned Recipe / Flow executions receive session-scoped views of that same ProcessDriver. Closing one execution or
window closes only its session resources; it does not own or terminate the shared host. The App Mode owner closes the native
host only during actual product shutdown. Therefore multiple Goja executions, Recorder re-open operations, or product windows
must not be interpreted as permission to create one UI Host per execution.

The driver is lazy. Constructing App Mode or a standalone CLI execution does not by itself start a UI Host. A CLI script that
never uses host-backed Custom UI should remain at zero UI Host processes. A separate trusted CLI/App that does use Custom UI may
own its own host; that is a different product/execution boundary and must not be force-shared with the official desktop app.

On macOS release builds, `Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host` is the only shipped UI helper. ClawDesk-era helper
names are not part of the current runtime contract and are no longer staged or auto-discovered. If the canonical helper is
missing, Runtime fails with `UI_HOST_NOT_FOUND` / `CodeHostNotFound` and reports the canonical expected paths instead of
silently starting an older helper found on disk. A `clawdesk-ui-host` file found on a machine is therefore evidence of an
older installation/build, not a normal second helper of current OpenDesk. The AppKit UI Host starts with accessory activation
policy; a normal document-style Custom UI window may temporarily promote that host to regular activation so it can receive
normal keyboard/window focus, while floating/measurement surfaces remain accessory-style. Dock visibility is therefore a
separate observation from process count.

### Single-instance admission boundary

Windows App Mode with an explicit absolute inherited `OPENDESK_APP_DATA_DIR` scopes ordinary single-instance activation to the package ID and the cleaned, case-folded profile path. Repeated Explorer launches in the same profile reuse the same owner. Use the same path spelling for junctions and aliases. Default launches retain their prior key. The Windows prompt toolbar uses `APPDATA` as its profile, matching its library owner even when the linked-app launcher strips product overrides. Private native extensions retain their package snapshot and consent scope. Portable launchers must isolate the other writable directories (home, roaming data and temporary files) as well.

The App Mode package and entry are validated first, then the single-instance lease is acquired **before** environment
resolution, native shell construction, the shared UI driver, Desktop Measurement, Flow/Marketplace services, Scheduler,
Recorder, or Recipe Runner are initialized. A secondary launch therefore performs only the existing bounded instance
activation/document handoff and exits; it does not create primary-owned product services.

The primary instance keeps a small in-memory startup queue for at most 16 activation requests while those services are being
created. Each document request has already passed the App Shell path/count validation. Once the App Shell is started, the queue
is drained into the same Flow installation + activation handler used for later hot activations. This is not a new IPC protocol
or process manager; it only closes the bootstrap race on top of the existing Unix-socket / named-pipe single-instance channel.

### ClawDesk → OpenDesk rename residue policy

| Reference | Class | Current policy |
| --- | --- | --- |
| `clawdesk-ui-host` / `clawdesk-ui-host.exe` | internal runtime/build artifact | Removed from package staging and automatic discovery; tests reject its return. |
| `CLAWDESK_UI_DEBUG_DRAG` | internal debug-only runtime name | Renamed to `OPENDESK_UI_DEBUG_DRAG`. |
| `clawdesk.runtime.json` | previously published project/Flow configuration filename | `opendesk.runtime.json` is canonical; the old filename remains a read fallback so existing projects and signed Flow payloads continue to run. New local imports are normalized to the OpenDesk filename. |
| `data-clawdesk-drag` | previously documented restricted-HTML attribute | New documentation uses `data-opendesk-drag`; the native host still accepts the old attribute as a compatibility alias for existing content. |
| archived handoffs / historical research that describe ClawDesk | history | Preserved as historical fact; not rewritten for branding. |

No persistent user-data, Keychain, TCC, bundle-identity, or permission identifier is renamed merely because it contains an old
brand string. Such identities require an explicit migration consumer and evidence. This process-model cleanup does not add
startup-time disk scans, process-name killing, or a migration daemon.

Host creation and owner shutdown are serialized across the final closed check, OS process creation and ownership publication.
This prevents a concurrent `Close()` from returning "no process" while a delayed start is still capable of materializing a
late UI Host. Normal shutdown first requests the host protocol `shutdown`. If the graceful deadline expires, Runtime closes
the host input and requests forced termination, then waits only for a second bounded deadline. If forced termination still
cannot be confirmed, cleanup returns an error and the process-wide native lease remains reserved until the host Wait path
actually observes exit; Runtime must not claim the helper is gone and start a second native session. On macOS, stdin EOF is
also an explicit AppKit shutdown signal. On Windows, the UI Host is created inside a dedicated Job Object with
`KILL_ON_JOB_CLOSE`, so abnormal owner death also bounds Runtime-owned descendants.

Other on-demand helpers and WebKit / WebView2 engine processes are counted separately from the OpenDesk main process and UI
Host. Their presence must be attributed to the feature and platform instance that created them; name matching alone is not
sufficient evidence of an extra OpenDesk product instance.

## Development launch

Run these commands from the repository root after `make build`:

```bash
./dist/opendesk -app examples/app-mode/basic -console-mode script
```

For real Recorder capture, use the explicit trusted-local gate:

```bash
./dist/opendesk -app examples/app-mode/basic -allow-recorder-capture -console-mode script
```

After the process is ready, the normal user action is the real system menu item **打开 Recorder**. The capture flag is not
needed merely to show the toolbar, but without it the global-input controls are correctly disabled.

## macOS released app

With `APP_MODE_PACKAGE` unset, `scripts/build_macos_app.sh` uses the repository-owned `apps/opendesk` product package. That
package must contain `opendesk.app.json`. The default output is `dist/OpenDesk.app`, with the package staged at
`Contents/Resources/AppMode/` before signing. The internal display name **OpenDesk**,
`CFBundleIdentifier` `com.opendesk.cli`, Manifest ID `com.opendesk.desktop`, and writable data paths stay the same.

From the repository root, a maintainer can assemble the mechanism with:

```bash
SKIP_CODESIGN=1 ./scripts/build_macos_app.sh
```

The command above assembles an unsigned package for inspection. Users install and upgrade the signed product in place at
`/Applications/OpenDesk.app` and launch it from Finder or Launchpad. Quit before replacing the bundle. Move any
transition bundle `/Applications/OpenDesk Personal Menu.app` with the same identity outside `/Applications` as a recoverable backup; keep one official
installed copy. See the [upgrade and rollback guide](../maintenance/opendesk-personal-menu-local.md).

Launch Services supplies no App Mode arguments; the current executable
finds `Contents/Resources/AppMode/opendesk.app.json`, starts that package in the same process, and exposes the package's
single App Shell / Menu Bar item. The user then chooses **录制自动化** from that real menu.

Passing the absolute path to the repository's `apps/opendesk` selects the same official build. A generic custom package
stages in `OpenDesk.app`. The repository's [Screen Recorder](../../apps/screen-recorder/NEXT.md) and Prompt Shortcuts
packages have their own bundle filenames and separate output directories. An explicit
empty `APP_MODE_PACKAGE=` builds the generic Runtime template with the same filename and no bundled App Mode. Use a separate
`DIST_DIR` for these builds if the official build already occupies the directory; the CLI entry and companion files use
shared filenames. The existing launch scripts and `./dist/opendesk` remain available for the official build.

## Windows released portable directory

P0 currently publishes a portable `win-x64` directory rather than an installer or MSIX registration. The canonical builder
can optionally stage the real product package beside the two Runtime entries:

```powershell
pwsh -NoProfile -File scripts/build_windows_distribution.ps1 -Runtime win-x64 -AppModePackage C:\absolute\path\to\product-app
```

The resulting `app-mode\opendesk.app.json` is discovered only for a no-argument launch. An end user runs GUI-subsystem
`opendesk-desktop.exe` from Explorer or a future Start Menu shortcut; it launches the desktop product without a Console.
Console-subsystem `opendesk.exe` is the CLI entry and inherits the caller's Terminal/PowerShell Console. Both binaries are
built from `./cmd/opendesk`, share the same Runtime/App Mode/App Shell/Scheduler/Recorder/Execution implementation, and use
the same single-instance policy. They are different Windows entry roles, not two user-facing OpenDesk products.

When a host-backed Custom UI is first required, Runtime starts the bundled
`ui-host\opendesk-ui-host.exe` automatically. This helper is an internal sidecar: the user does not launch it, it is not a
second product entry, and a future installer must not create a shortcut for it.

Without `-AppModePackage`, the portable executable has no default App Mode package and must be started with an explicit
`-app` path (or follows its existing no-argument behavior).

The Windows directory is a portable release artifact, not an installer: current repository scope does not create a Start Menu
shortcut, register file associations, or claim MSI/MSIX behavior. Windows live desktop interaction, including Recorder
capture and Start Menu launch, requires a real Windows user session and is not covered by macOS validation. Consumer release
qualification additionally needs Authenticode/signing, SmartScreen/Smart App Control/Defender, WebView2 clean-machine, UAC,
and helper lifecycle evidence; static layout checks are not substitutes for those gates.

## Source package and release payload closure

Source ownership, distribution payload, and runtime materialization are separate contracts:

```text
Source package
apps/opendesk/**
        |
        | repository-internal release policy
        v
Distribution payload
OpenDesk.app/Contents/Resources/AppMode/ | app-mode/
        |
        | runtime discovery / Recorder materialization
        v
Runtime execution
```

The repository-owned product package opts into explicit release closure with
`apps/opendesk/.release/app-mode-runtime-files.txt`. This file is build metadata, not an
`opendesk.app.json` schema field and not a runtime resource. Both macOS and Windows builders call the same
`internal/appmodepayload` staging implementation, so the selected runtime files and symlink/path checks cannot drift by platform.
Packages that do not contain this repository-internal policy keep the existing whole-package staging behavior.

For `apps/opendesk`, the current classification is:

| Class | Files | Release behavior |
| --- | --- | --- |
| A. Runtime Required | `opendesk.app.json`, product JS composition, Scheduler JS, `flow-runner/controller.js`, tray/product-logo assets, Recorder controller/history JS, countdown PNGs and Recorder logo | explicitly staged |
| B. Runtime Optional / product configuration | `assets/product.odcfg` | explicitly staged; runtime still has built-in fallback defaults |
| C. Build-time Only | `.release/**` | never staged |
| D. Documentation / Development Only | `README.md` | never staged |
| E. Unknown | none after the current runtime-closure audit | must be investigated before adding to the policy |

The policy fails closed if it lists `README.md`, `*.go`, `*.swift`, an absolute/escaping path, a missing/non-regular file, or
a symlink. The released product App Mode payload therefore remains self-contained without reading `examples/**`, `workflows/**`,
or the source repository at runtime. Development usage such as `./dist/opendesk -app apps/opendesk ...` continues to use the
source package directly and is intentionally unaffected by release staging.

## Verification evidence

For a desktop launch claim, record separately:

- the exact package staging command and bundle/portable layout;
- matching runtime/UI-host build provenance and hashes;
- the ordinary real desktop launch followed by the menu click that opens Recorder;
- confirmation that the user did not manually start CLI or Native UI Host;
- Recorder button state changes, generated/copy/Finder or Explorer results, and cleanup counts;
- the target OS live result, including no unexpected Console/UAC prompt;
- consumer security evidence for the signed release when that release channel exists.

A cross-compile, static package layout check, or hosted non-interactive build is not Windows live evidence.
