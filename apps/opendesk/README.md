# OpenDesk product App Mode package

> **Audience: OpenDesk 官方源码维护者。** `apps/opendesk/**` 是 OpenDesk 官方桌面产品源码，不是第三方 App 作者需要复制或理解的模板。普通 App 开发者只需已安装 Runtime、自有 JavaScript/assets 和 `opendesk.app.json`；请从 [`docs/api/script-app-packaging.md`](../../docs/api/script-app-packaging.md) 与 [`docs/api/app-builder.md`](../../docs/api/app-builder.md) 开始。

`apps/opendesk` is the release-owned App Mode package. It is intentionally
separate from framework infrastructure in `pkg/appshell` and from developer
fixtures under `examples/`.

The product-level target contract is frozen in:

```text
docs/architecture/opendesk-desktop-product-shell.md
```

That document owns the official desktop-product decisions for bundled launch,
visible menu names, runtime-log UI, console presentation and Windows GUI/CLI
entry separation. `docs/architecture/app-shell-tray-menu.md` remains the
framework-level App Shell/manifest/single-instance contract.

## Product composition

OpenDesk no longer adds a Demo/welcome window in front of its main automation
UI. The implementation is based on the Flow Runner controller. **Flow Runner**
is the component name; the product-facing name is “自动化”.

The target product relationship is:

```text
OpenDesk Desktop App
        |
        v
OpenDesk main UI                       <- official default user UI
- OpenDesk logo / official project home
- Run / Stop
- current automation
- automation list (`window.id = "main"`)
- runtime-log entry
        |
        +-- Recorder
        +-- Scheduler Center
        +-- Runtime Log
        +-- Developer tools
        +-- Official Shell secondary actions
            - Customize
            - Help
```

User-visible target terminology:

```text
Tray / Menu:   显示主窗口
Window title:  OpenDesk
Main section:  自动化
```

The visible label describes the actual lifecycle semantics: the action shows
and focuses the already-existing `main` window. The stable internal action ID
remains `opendesk.open` for compatibility.

The stable action ID below remains an external compatibility seam:

```text
runner.open
```

`apps/opendesk/main.js` remains the composition root. It loads product
components, registers App Shell action listeners and opens the main UI. It must
not create an intermediate Demo/welcome product window.

The generic learning/API compatibility entry remains separate from this product
package. It can reuse shared Runner behavior without receiving every OpenDesk
official/commercial action.

### 窗口恢复

首次启动显示 Flow 运行工具栏。之后启动 OpenDesk 时，Flow 运行工具栏和脚本录制器分别恢复上次的打开状态。先关闭 Flow 运行工具栏再退出，下次启动会保持隐藏。需要时可从托盘或菜单栏选择「显示主窗口」。流程管理窗口只从工具栏的「流程列表」→「管理流程」打开，退出时不保存其打开状态。

从曾只显示流程管理窗口的旧版本升级时，首次启动会在右下角显示 Flow 运行工具栏。此后按工具栏自身保存的状态恢复。

已安装小应用在其当前版本的主窗口成功显示后才加入恢复名单。手动关闭或隐藏主窗口会取消恢复。OpenDesk 启动时跳过仍在运行的小应用。安装或更新后的版本在用户首次打开前保持关闭。

## Ownership

Source ownership, distribution payload and runtime materialization are separate
contracts. Do not move product source merely to make a release bundle smaller.

- `pkg/appshell`: native tray/menu, manifest dispatch, main-window lifecycle,
  single-instance behavior and framework-owned system actions.
- `apps/opendesk/recorder/**`: the single canonical Recorder product source for
  controller/history JavaScript and the runtime icon adapter.
  Development/example/workflow entries point here.
- `internal/recorderbundle/**`: runtime/release adapter only. It embeds and
  materializes the canonical Recorder source for the built-in same-process
  `opendesk.recorder` secondary execution; it does not own a second UI source
  tree.
- `workflows/human-to-recipe/**`: workflow orchestration, not Recorder product
  resource ownership.
- `examples/custom-ui/**`: standalone learning/debug entrypoints, not Recorder
  product resource ownership.
- `apps/opendesk/flow-runner/controller.js`: shared Flow Runner behavior
  (discovery, ordering, Run/Stop, list/empty/error state and a command-compatible
  execution adapter).
- `apps/opendesk/flow-runner.js`: product composition seam. It maps the
  automation list to App Mode `main`, keeps one toolbar/main UI instance and
  appends Official Shell product actions. For the official product it routes
  Recipes through the private App-owned execution bridge and presents one
  lifecycle Toast per run.
- `apps/opendesk/scheduler-center.js`: product Scheduler Center UI.
- `apps/opendesk/scheduler-client.js`: Scheduler backend client used by the
  product UI.
- `apps/opendesk/official-shell.js`: Homepage/Help/Customize metadata, protected
  product configuration, HTTPS-only navigation and future hidden commercial
  actions.
- `apps/opendesk/promotions/**`: the built-in promotion card, display rules and
  dismissal preferences. See the [promotion card behavior and ownership](../../docs/architecture/opendesk-promotions.md#产品行为与用户边界).
- `apps/opendesk/main.js`: product composition root only.

Every normal Recipe receives a separate standard JavaScript Execution, but the
official macOS product keeps that Execution in the App host process so protected
desktop operations use the same TCC identity. This is not evaluation inside the
App entry Runtime; ordinary scripts cannot access the private product bridge.

## Release payload boundary

The source tree intentionally contains runtime, build-time and documentation
files together. A release must not copy that tree wholesale.

OpenDesk opts into an explicit repository-internal allowlist:

```text
apps/opendesk/.release/app-mode-runtime-files.txt
```

Both macOS and Windows builders use the shared `internal/appmodepayload` stager.
For this product package the release payload is exactly the allowlist. The
policy itself is build metadata: it is not an `opendesk.app.json` field and is
not copied into the released App Mode directory.

The following remain valid source files but are deliberately excluded from the
runtime distribution:

```text
README.md
.release/**
.runtime/**
*.go
*.swift
```

A third-party App Mode package without `.release/app-mode-runtime-files.txt`
keeps generic whole-package staging compatibility (while `.runtime/**` remains
development state and is skipped). This product-specific closure therefore does
not redefine the public App Package schema.

The detailed staging contract is documented in
`docs/architecture/app-mode-desktop-launch.md`.

## Official Shell

The first main-toolbar control is the OpenDesk logo. It is a real native image
button, preserves the original brand colors, exposes the tooltip and
Accessibility name `打开 OpenDesk 官网`, and opens the canonical public project
page. P0 also keeps two core secondary actions visible:

- `opendesk.customize` -> **定制**
- `opendesk.help` -> **帮助**

The target toolbar is conceptually:

```text
[OpenDesk] | [Run] [Stop] [current automation] [List] [Logs] | [Customize] [Help]
```

App Marketplace appears first in the macOS Apps submenu when enabled with an
HTTPS address in `actions.marketplace.url`. It opens that address in the
default browser. The upgrade action is configured separately.
Official actions remain independent of recipe execution state.

Configuration is loaded from:

```text
apps/opendesk/assets/product.odcfg
```

The P0 file is a low-cost obfuscated, checksummed operational-action
configuration. It is not a secret store or DRM boundary. A valid `.odcfg` wins
over a sibling `product.json`. A corrupt protected file fails closed
to built-in defaults and is never downgraded to plaintext; plaintext is only
considered when the protected file is absent.

The homepage target and every other official action URL come from the single
maintained source `configs/product.json`, compiled into this package's
`assets/product.odcfg`. Runtime `System.product.website` is derived
from the embedded generated asset and is not a second editable source. Help and Customize URLs can remain empty
placeholders. In that state the product uses `ui.toast()` rather than creating
another window just to display a message.

The sole plaintext maintenance source is `configs/product.json`.
The release caller explicitly runs
`opendesk config compile --input configs/product.json --output apps/opendesk/assets/product.odcfg`
to transform that one JSON file into the generated `.odcfg`; the compiler has
no product-specific default paths. `opendesk config inspect --input ...` shows
the validated effective payload and `opendesk config verify --input ... --output ...`
rejects corrupt or stale pairs. Runtime loading and release staging are
separate validation stages.

See `docs/architecture/official-shell-commercial-entrypoints.md` for ownership,
commercialization and future signed-config/OEM boundaries.

## Unified Tray target

AI Assistant is distributed as an [optional Script App](../ai-assistant/README.md).

The official OpenDesk desktop product uses one App Shell and one system menu.
The macOS menu groups commands as follows.

```text
显示主窗口
录制自动化
[已固定的小应用，最多四个]
----------------
计划中心
新建计划
----------------
安装 Flow…
小应用 >
    应用市场
    安装小应用
    管理小应用
----------------
系统权限
设置 >
    语言 >
    浏览器连接
开发者 >
    运行日志
    运行状态
    日志根目录
    桌面测量
    打开 Inspector
    API 文档
    示例代码
帮助与服务 >
    官网
    帮助
    定制
关于
----------------
退出
```

On macOS, the first four registered apps are pinned when the new menu is first
loaded. New installs fill free slots. Apps › Manage Apps is the only menu
entry for the full list and opens even when the list is empty. Use the row
icons to open, pin, unpin, or remove apps. You can open any app in the list
when all four pin slots are full. The install result shows the direct menu
path for pinned apps and the Manage Apps path for unpinned apps. To replace
an app, get its ZIP and use Install App to review and confirm the replacement.
The app keeps its pin position and data. OpenDesk clears the superseded package after
its running instances exit. If menu refresh fails after saving, you can still
open the saved app from the installer. The Windows tray retains its Local Apps
menu.

See the [browser connection guide](../../docs/integrations/browser/desktop-browser-connection.zh-CN.md)
for connecting the Chrome extension, authorizing one local script, or opening a
local project directory.

Runtime Log is also available from the main window when the Developer menu or
its Runtime Log item is hidden. Select Normal or Detailed with Log View in the
log window. The Developer menu opens the root folder for all runs.

Menu labels follow the desktop convention that an ellipsis means the command
still requires additional input or selection before it can complete. Direct
window/page/mode entry points, including New Schedule, use plain labels.

Ownership is intentionally split:

- Show Main Window/Recorder/Quit are App Shell/framework-owned;
- Scheduler Center/New Schedule, System Permissions, Runtime Log,
  Examples and API Docs are package-declared product actions;
- Developer and Help/Services are OpenDesk product-shell composition;
- Recorder is not duplicated in `opendesk.app.json`;
- `打开自动化` must remain the visible product menu label, while the
  internal `runner.open` action can remain as a compatibility route to the same
  `main` window;
- the old `Open Scheduler` Web entry and the new Scheduler Center must not both
  appear as normal-user menu choices.

Scheduler Center creation supports both a `.js` path under the displayed
recipe root and inline JavaScript text. The file and inline example buttons
fill a ready-to-create `notify-and-log.js` plan or an explicit `ui.toast()` +
`console.log()` smoke template. Product-created jobs run with
execution-owned Custom UI enabled through the App Mode shared UI driver, while
their working directory remains the writable recipe root; generic HTTP
Scheduler executions keep their narrower capability policy.

The detailed target and acceptance rules live in
`docs/architecture/opendesk-desktop-product-shell.md`.

## Main window and lifecycle

The package keeps the lifecycle contract:

```text
window.mainId = "main"
window.closeBehavior = "hide"
tray.primaryAction = "opendesk.open"
```

`main` is the OpenDesk main UI. The App Shell built-in Open/Show action shows
and focuses the existing window. It does not start another App execution,
another toolbar or another Runtime.

Closing/hiding the main UI is not Quit. Recorder, Scheduler Center,
System Permissions, Runtime Log, Examples/API Docs, Help/Customize and background
scheduled/running automation must remain usable while the main UI is hidden.
`退出` owns the actual app teardown.

## Runtime Log and console policy

The product target explicitly separates:

```text
Launch Mode
Console Presentation
Log Selection / Persistence
```

Formal desktop launch defaults to:

```text
System Terminal window: OFF
Persistent execution logs: ON
OpenDesk Runtime Log UI: on demand
```

CLI/development launch keeps the caller's Terminal and can use the existing
console modes/debug settings.

The Runtime Log window reuses existing execution artifacts, including:

```text
stdout.log
stderr.log
events.ndjson
summary.json
agent_summary.json
script_snapshot.js
```

Closing the log window must never stop the execution that produced those logs.

## Writable data

Released bundles are read-only application assets. Product recipes, execution
artifacts and built-in Recorder recordings use the writable application data
root, currently conceptually:

```text
~/.opendesk/apps/com.opendesk.desktop/
```

Set `OPENDESK_APP_DATA_DIR` to override that root. Set
`OPENDESK_FLOW_RUNNER_DIR` to use an existing runnable directory without making
it Flow Runner-managed. Existing installations may continue to use the legacy
`OPENDESK_SCRIPT_RUNNER_DIR` fallback.

## Development

Run the package explicitly from the repository root:

```bash
./dist/opendesk -app apps/opendesk -allow-recorder-capture -console-mode script
```

This is a **development/verification command**. Its use of the caller Terminal
and `-console-mode script` does not define the product's desktop-launch UX.

The built-in Recorder is a trusted framework action. Explicit development
launch can use `-allow-recorder-capture`; a bundled official App Mode launch is
also trusted by the Runtime's bundled-package path, while OS-level permission
gates remain enforced by the Recorder backend.

## macOS release staging

From the repository root:

```bash
./scripts/build_macos_app.sh
```

With `APP_MODE_PACKAGE` unset, the builder selects `apps/opendesk`, validates
it, and stages only the runtime files needed by the release:

```text
dist/OpenDesk.app/Contents/Resources/AppMode/
```

For `apps/opendesk`, that file set must exactly match
`.release/app-mode-runtime-files.txt`; source-only files are not copied. Finder/
Launchpad launch with no `-app` argument discovers the bundled package
automatically. Formal desktop launch should not create a Terminal. CLI can
continue to call the signed bundle executable and inherit the caller Terminal.

The official app installs and upgrades in place at
`/Applications/OpenDesk.app`. Its internal display name stays
**OpenDesk**, its `CFBundleIdentifier` stays `com.opendesk.cli`, and its Manifest
ID stays `com.opendesk.desktop`. The writable data paths stay the same. Quit
OpenDesk before replacing the full bundle. Move any legacy
`/Applications/OpenDesk Personal Menu.app` with the same identity outside
`/Applications` as a recoverable backup. See the
[upgrade and rollback guide](../../docs/maintenance/opendesk-personal-menu-local.md#升级和回退).

An explicitly empty `APP_MODE_PACKAGE=` builds the generic Runtime template,
and an explicit custom package path stages a custom app. Both use the filename
`OpenDesk.app`. Use a separate `DIST_DIR` if the output directory already holds
the official build, because the CLI entry and companion files share that directory.

## Windows distribution target

The portable Windows staging applies the same shared App Mode payload contract
beside the runtime under `app-mode/`; it must not maintain a second PowerShell
copy/filter implementation.

The longer-term product target remains:

```text
opendesk-desktop.exe -> desktop GUI entry, no console window
opendesk.exe         -> CLI/developer entry, console subsystem
```

Both entries must share one Runtime core and App Mode contract. Child recipe
execution from the product UI must not create extra console windows; its
stdout/stderr must continue through pipes/artifacts.

Windows GUI/CLI filenames and subsystem roles are now distinct in source and
release validation. Windows live launch remains unverified until exercised in
a real Windows desktop session; a non-Windows contract check does not replace it.

## Current implementation status vs target

Already present in the repository:

- App Mode package and bundled-package discovery;
- one main App Shell/Tray owner;
- built-in Recorder action and shared UI process driver;
- canonical Recorder product source under `apps/opendesk/recorder/**` with
  `internal/recorderbundle` as its runtime adapter;
- main automation UI implemented through the current Flow Runner code;
- Scheduler Center/client composition;
- Official Shell homepage/help/customize support;
- single-instance/main-window lifecycle;
- persistent execution artifacts;
- one explicit App Mode runtime payload policy shared by macOS and Windows
  staging.

Still to close for the broader desktop product contract:

- keep user-visible terminology as “自动化” while preserving the Flow Runner
  component contract;
- remove duplicate visible `打开自动化` menu choices while preserving
  internal compatibility routing;
- merge/preserve the required Developer/legacy product capabilities in the one
  App Mode Tray;
- ensure formal desktop launch has no system Terminal/Console window;
- ensure App-owned Recipe execution never creates extra console windows;
- implement/verify the Windows GUI entry + CLI console entry split;
- perform click-level acceptance across OpenDesk, Recorder, Scheduler, Runtime
  Log, Developer, Help/Customize and Quit.

## Live acceptance evidence

Store local acceptance artifacts outside Git-tracked source, for example:

```text
.runtime/evidence/app-mode-product/<timestamp>/
```

Acceptance must cover the checklist in
`docs/architecture/opendesk-desktop-product-shell.md`, especially bundled
icon-launch behavior, no desktop Terminal, one Tray owner, `显示主窗口`,
Recorder coexistence, Scheduler backend connectivity, Runtime Log lifecycle,
App-owned Recipe console suppression, Help/Customize, Quit, single-instance and
Windows/macOS platform-specific distribution behavior. `.runtime` evidence
must not be committed.
