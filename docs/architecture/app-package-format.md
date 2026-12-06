# OpenDesk App Package Format

> Status: P0 contract  
> Manifest: `opendesk.app.json`  
> Current schema: `schemaVersion: 1`

## Purpose

`opendesk.app.json` is the stable package manifest for OpenDesk Script Apps / App Mode. The Runtime validates the package before executing business JavaScript so it can answer:

- which package this is;
- which manifest schema it uses;
- which package version it declares;
- whether the current OpenDesk Runtime is compatible;
- whether entry/resources remain inside the package root;
- which capabilities the package declares as metadata;
- which stable presentation references should be resolved by App Shell before native UI construction.

This contract does not define an App Store, installer, updater, license server, secret store, remote dependency resolver, protected recipe format, or user-data migration framework.

## Package layout

A minimal versioned package is:

```text
my-app/
├── opendesk.app.json
├── main.js
└── assets/
    ├── tray.ico
    └── tray-template.png
```

A localized package may additionally own runtime catalogs such as:

```text
my-app/
├── opendesk.app.json
├── main.js
├── locales/
│   ├── zh-CN.json
│   └── en-US.json
└── assets/
```

The current official OpenDesk package uses `locales/zh-CN.json` and `locales/en-US.json`. Generic third-party localization metadata/resource declaration is expanded in later localization stages; package-owned resources remain the ownership model.

Example:

```json
{
  "schemaVersion": 1,
  "id": "com.example.my-app",
  "version": "1.0.0",
  "name": "My App",
  "runtime": {
    "minVersion": "0.1.0"
  },
  "entry": "main.js",
  "singleInstance": true,
  "window": {
    "mainId": "main",
    "closeBehavior": "hide"
  },
  "tray": {
    "enabled": true,
    "icons": {
      "windows": "assets/tray.ico",
      "macos": "assets/tray-template.png"
    },
    "tooltip": "My App",
    "primaryAction": "opendesk.open",
    "menuMode": "merge",
    "menu": []
  },
  "capabilities": ["custom-ui"]
}
```

## Version model

Four version concepts are intentionally separate:

| Version | Meaning | P0 owner |
| --- | --- | --- |
| OpenDesk Runtime version | version of the executable/runtime that loads packages | Runtime build |
| App Package version | version of one Script App | `version` |
| Manifest schema version | version of the `opendesk.app.json` format | `schemaVersion` |
| User data schema version | version of app-owned persisted user data | future, not part of P0 manifest migration |

`version` and `runtime.minVersion` use SemVer without a leading `v`.

## Schema versioning

### Version 1

`schemaVersion: 1` is the first long-term manifest contract.

- `version` is required.
- `name`, `runtime.minVersion`, and `capabilities` are optional.
- Tray menu items support the additive optional presentation field `labelKey`; legacy `label` remains supported.
- unknown fields are rejected rather than silently ignored.
- a future/unknown `schemaVersion` fails closed before package resources or JavaScript are executed.
- Runtime does not rewrite or automatically migrate the manifest on disk.

Localization Core keeps `schemaVersion: 1` for `labelKey`: it is an additive optional presentation reference and does not change menu IDs, action IDs, lifecycle or execution semantics. The maintained Runtime parser and Draft 2020-12 authoring schema were updated together.

### Legacy v0 compatibility

For compatibility with App Mode packages created before this contract, omission of `schemaVersion` is treated as legacy v0.

Legacy v0 continues to accept the previously published fields (`id`, `entry`, `singleInstance`, `window`, `tray`). It cannot opt into v1-only metadata (`version`, `name`, `runtime`, `capabilities`) without setting `schemaVersion: 1`.

Legacy menu items containing only `label` remain valid. Localization does not require existing Apps to introduce `labelKey` or locale resources.

New packages should always publish schema v1. Legacy support exists to avoid breaking already-created App Mode packages, not as a recommended authoring format.

## Identity

`id` is required and is a stable package identity.

Rules:

- lowercase ASCII reverse-DNS form, for example `com.example.invoice-helper`;
- at least two dot-separated segments;
- no whitespace, Unicode, `/`, `\\`, drive-prefix syntax, or uppercase letters;
- maximum 255 bytes overall;
- maximum 63 bytes per segment.

The same rules apply on macOS and Windows. Package identity participates in single-instance identity and may be used by current/future app-data namespacing. Changing `id` therefore means creating a different application identity; it is not a cosmetic rename.

## Runtime compatibility

Schema v1 can declare:

```json
{
  "runtime": {
    "minVersion": "0.1.0"
  }
}
```

The loader checks compatibility before resolving the entry file or starting JavaScript. An older Runtime fails with `APP_RUNTIME_TOO_OLD` and tells the user the required/current versions and to upgrade OpenDesk.

P0 deliberately does not define `runtime.maxVersion`. Maximum-version constraints create unnecessary future blocking and should only be introduced if OpenDesk later has a demonstrated compatibility model that needs them.

The repository-root `VERSION` file is the default release version source. Developer and platform builders inject that value into `pkg/runtimeversion.Current` with Go `-ldflags -X`; an explicit `VERSION`/`-Version` release override replaces the same value at the build boundary. The macOS builder also writes it to `CFBundleShortVersionString`, while Windows provenance records it as `runtimeCompatibilityVersion`. Build entry points must not own separate release-version constants.

Direct Go builds that bypass the repository builders retain the compiled development fallback in `pkg/runtimeversion.Current`. Official/developer artifacts use `make build`, `build_macos_app.sh`, or `build_windows_app.ps1`, all of which perform the injection.

## Resource path rules

`entry`, `tray.icons.windows`, `tray.icons.macos`, and future package-relative resource fields use the same fail-closed rules:

- package-relative paths only;
- no POSIX absolute paths;
- no Windows drive paths;
- no `..` traversal;
- no NUL;
- referenced resources must exist and be regular files;
- the resolved real path must remain below the canonical package root;
- symlinks cannot be used to escape the package root.

Examples rejected by the loader include:

```text
../evil.js
/tmp/evil.js
C:\\outside\\evil.js
..\\outside\\evil.js
```

Tray icon extension/content validation remains part of App Shell resource validation on every host OS.

## Capabilities

`capabilities` is optional schema-v1 metadata. Tokens are lowercase stable identifiers such as `custom-ui` or `desktop-automation`.

P0 semantics are intentionally limited:

- syntax and duplicate declarations are validated;
- declarations can support documentation, diagnostics, packaging review, and future prerequisite checks;
- declarations do **not** grant permissions;
- declarations do **not** sandbox JavaScript;
- declarations do **not** prove that a permission/security boundary is enforced.

A future permission system must define enforceable Runtime behavior separately rather than retroactively describing metadata as security enforcement.

## Tray menu presentation and localization

Since OpenDesk 2.9.0, ordinary apps with an enabled tray can select `tray.menuMode: "custom"`. App Shell renders the declared menu in order. The app supplies its own exit action and calls `automation.app.quit()` after any required cleanup. Omitting `menuMode` selects the existing `merge` behavior with host commands.

This fragment belongs inside `tray`. Both menu modes accept nested `children`.

```json
{
  "menuMode": "custom",
  "primaryAction": "opendesk.open",
  "menu": [
    {"id": "language", "label": "Language", "children": [
      {"id": "language.en", "label": "English", "action": "select.en"},
      {"id": "language.zh", "label": "简体中文", "action": "select.zh"}
    ]},
    {"type": "separator"},
    {"id": "exit", "label": "Quit", "action": "quit"}
  ]
}
```

Every parent and leaf has a unique ID across the tree. Submenu parents declare a label or label key and a nonempty child array. Selectable leaves declare actions. A status-only leaf declares `enabled: false`. The same `updateMenuItem(id, patch)` fields apply at every level. A separator consists solely of `{"type":"separator"}`.

A custom tray app can complete startup without calling `ui.createWindow`. The manifest still declares `window.mainId` for an optional main window. A secondary launch delivers `opendesk.open` to the existing execution. If the main window exists the runtime shows it, otherwise the application can simply ignore the event.

A normal menu item may use a legacy inline label:

```json
{
  "id": "sync.now",
  "label": "Sync now",
  "action": "sync.now"
}
```

or provide a stable localization reference while retaining a compatibility fallback:

```json
{
  "id": "open-scheduler-center",
  "labelKey": "menu.schedulerCenter",
  "label": "计划中心",
  "action": "scheduler.center"
}
```

A `labelKey`-only item is also valid:

```json
{
  "id": "sync.now",
  "labelKey": "menu.syncNow",
  "action": "sync.now"
}
```

Rules:

- `labelKey` is a presentation reference, not an action identifier;
- at least one of `label` or `labelKey` must be present for a normal menu item;
- `labelKey` uses stable key syntax and is trimmed/validated by Runtime;
- `id` and `action` are stable machine contracts and are never localized;
- separators cannot carry `label`, `labelKey`, IDs or actions;
- App Shell resolves labels through Locale Core before handing plain strings to the platform-native backend.

Manifest presentation resolution order is:

```text
resolved locale catalog
→ product fallback locale catalog
→ legacy label
→ safe key representation
```

Missing optional translation data is fail-soft. It must not silently mutate the action dispatched by the menu item.

## Secrets and user configuration

`opendesk.app.json` is source/package metadata and is not a secret store. API keys, passwords, access tokens, customer credentials, or machine-specific secrets must not be placed in this manifest.

User configuration, secrets, locale preference, and persistent user-data schema are separate contracts. `localePreference` is persisted by Localization Core outside the package manifest so changing UI language does not mutate signed/staged application resources.

## Validation pipeline

The package loader follows this order:

```text
package root
→ read manifest
→ detect schema version
→ strict JSON/schema decode
→ semantic validation
→ Runtime compatibility validation
→ entry/resource containment validation
→ normalized Package
→ App Shell / JavaScript execution
```

This order is deliberate. A package that needs a newer Runtime should fail with a compatibility diagnostic before an unrelated missing entry/resource error from code the current Runtime should not run.

`pkg/appshell.ValidatePackage()` owns this static pipeline. Runtime startup through `LoadPackage()`, `opendesk app validate`, and `opendesk app doctor` all consume that implementation and its typed `PackageError`; the CLI does not maintain another parser, SemVer implementation, resource resolver, or capability validator. Static validation reads the manifest and referenced resources but never executes `entry` or starts App Shell/native UI.

The maintained deterministic gate is run from the repository root:

```bash
make test-app-package-contract
```

It combines the Go schema/semantic/path matrix with real-Runtime fixtures for schema v1, legacy compatibility, minimum Runtime rejection, and unsupported-schema rejection. Machine-readable evidence is written to `.runtime/tests/app-package/runtime-contract.json`; fixture ownership and the broader release gates are documented in [`tests/app-package/README.md`](../../tests/app-package/README.md).

## Error model

Package validation uses typed `PackageError` values with stable codes and optional field/expected/actual/fix context. P0 codes include:

```text
APP_PACKAGE_ROOT_INVALID
APP_PACKAGE_MANIFEST_NOT_FOUND
APP_PACKAGE_MANIFEST_INVALID
APP_PACKAGE_SCHEMA_UNSUPPORTED
APP_PACKAGE_ID_INVALID
APP_PACKAGE_VERSION_INVALID
APP_PACKAGE_ENTRY_MISSING
APP_PACKAGE_RESOURCE_MISSING
APP_PACKAGE_RESOURCE_ESCAPE
APP_PACKAGE_RESOURCE_INVALID
APP_PACKAGE_CAPABILITY_INVALID
APP_RUNTIME_TOO_OLD
APP_RUNTIME_VERSION_INVALID
```

Human-readable details remain actionable, while callers/tests can classify failures through the stable code rather than brittle string matching.

Localization diagnostics such as `I18N_MISSING_KEY` belong to Locale Core rather than the structural App Package error model because a missing translation is intentionally fail-soft when safe presentation fallback exists.

## Unknown fields

OpenDesk deliberately rejects unknown semantic fields in the current schema. This prevents misspellings such as `runtime.minVerison` from silently behaving as if no compatibility requirement were declared.

`labelKey` is now a documented schema-v1 field; arbitrary unknown fields remain rejected. Future metadata must first become part of a supported schema/contract. A future schema version fails closed on an older Runtime.

The maintained authoring schema is [`schemas/app-package/opendesk.app.schema.json`](../../schemas/app-package/opendesk.app.schema.json), with canonical `$id` `https://opendesk.dev/schemas/app-package/opendesk.app.schema.json`. It describes schema v1 only; legacy v0 remains a Runtime compatibility contract, not a recommended authoring format.

`$schema` is intentionally **not** an `opendesk.app.json` v1 property. Adding it would cause previously released strict schema-v1 Runtimes to reject the same manifest. Repository editor integration therefore associates `**/opendesk.app.json` through `.vscode/settings.json`; other editors should use an equivalent filename/workspace association. JSON Schema is early authoring feedback, while `pkg/appshell` remains authoritative for normalized semantics, Runtime compatibility, real resources, and canonical/symlink containment.

## Distribution

App Package format is independent from the outer delivery container:

```text
macOS .app
└── Contents/Resources/AppMode/
    ├── opendesk.app.json
    ├── main.js
    ├── locales/
    │   ├── zh-CN.json
    │   └── en-US.json
    └── assets/

Windows portable/custom app
└── app-mode/
    ├── opendesk.app.json
    ├── main.js
    ├── locales/
    │   ├── zh-CN.json
    │   └── en-US.json
    └── assets/
```

The same manifest/path/compatibility validation runs before business code in development and distribution layouts. Official OpenDesk release staging explicitly includes both L0 catalogs so source checkout and staged App Mode share the same localization resources.

## Non-goals for P0

P0 does not implement:

- App Store / Marketplace;
- License server;
- auto updater;
- MSI/MSIX or macOS installer policy;
- code signing/notarization policy;
- protected recipe/source encryption;
- secret manager;
- npm-style dependency resolution;
- remote package download;
- user-data migration framework;
- capability-based permission enforcement.

These systems may build on package identity/version/schema later, but they must not overload the P0 manifest contract.

## Evolution roadmap

The package format should evolve by strengthening validation, tooling, identity, and distribution around schema v1 before adding more manifest fields. Schema v1 should be treated as the compatibility foundation, not as a container for every future product feature.

### P0 qualification and freeze criteria

Before schema v1 is considered fully qualified for long-term production use, the repository should continuously prove:

- schema-v1 and legacy-v0 compatibility behavior through `pkg/appshell` contract tests;
- fail-closed handling for future schema versions and unknown fields;
- SemVer ordering for package and Runtime compatibility, including prerelease/build metadata cases;
- Runtime compatibility rejection before entry/resource execution;
- POSIX/Windows traversal and symlink containment behavior;
- stable typed error codes for manifest, compatibility, and resource failures;
- one Runtime compatibility version flowing through canonical development and release builds;
- successful repository regression, Windows Core CI, Native UI CI, and platform packaging smoke checks;
- documentation and examples that recommend schema v1 rather than legacy authoring.

Localization adds qualification for `labelKey`, legacy-label compatibility, stable action IDs and packaged catalog presence without changing those structural gates.

### P1-A: App Package Developer Experience

P1 developer tooling is implemented around the frozen schema-v1 Runtime contract.

The target authoring flow is:

```text
write opendesk.app.json
→ editor/schema feedback
→ app validate
→ app doctor
→ build
→ distribution
→ Runtime compatibility gate
→ launch
```

Current capabilities:

- Draft 2020-12 authoring schema and workspace filename association without changing manifest v1;
- `opendesk app validate <package> [--json]` as the deterministic Developer/Agent/CI gate;
- `opendesk app doctor <package> [--json]` with ordered `PASS`, `FAIL`, `SKIP`, and `NOT CHECKED` stages;
- stable exit status `0` for a valid package, `1` for package/compatibility failure, and `2` for CLI usage failure;
- structured JSON success/error/check fields instead of requiring callers to parse terminal text;
- maintained package validation for `examples/app-mode/basic` and `apps/opendesk` in repository gates and CI.

Developer tooling must not weaken the Runtime's fail-closed validation. JSON Schema/editor validation is an earlier feedback layer, not the security or compatibility authority.

### P1-B: App identity and writable-data isolation

Package `id` should become the stable identity root reused across App-owned namespaces instead of allowing each subsystem to invent a different identity.

The intended model is:

```text
package id
├── single-instance identity
├── app-data namespace
├── config namespace
├── log namespace
├── Scheduler ownership
├── future secret namespace
└── future update/license identity
```

Package files should be treated as immutable/read-only application resources. Mutable state should live outside the package root in a package-ID-scoped writable area so upgrading or replacing a package does not overwrite user data and multiple Apps do not share accidental state.

Exact macOS/Windows writable paths should be frozen only when that runtime API is implemented; the package contract should define the ownership rule before hard-coding a path that other subsystems may later need to share.

### P1-C: Build and distribution version consistency

OpenDesk Runtime version and App Package version remain different semantic values, but release/build entry points must not accidentally report conflicting Runtime versions.

The intended release relationship is:

```text
release/version inputs
├── Runtime compatibility version
│   ├── Runtime binary
│   ├── macOS desktop artifact metadata
│   └── Windows distribution provenance
└── App Package version
    └── independently versioned Script App/product package
```

Do not permanently force an embedded App Package version to equal the OpenDesk Runtime version. The requirement is consistency within each version concept and explicit ownership between them.

### P2: compatibility, trust, and commercial extensions

Only after P0/P1 contracts are stable should the package system expand into larger lifecycle/security/commercial features such as:

- package upgrade/downgrade policy and user-data schema migration;
- package integrity, digest, publisher identity, and signing;
- a capability catalog, availability diagnostics, user consent, permission enforcement, or sandboxing;
- richer installers/distribution/update metadata;
- License, paid packages, plugin/script marketplace, and publisher verification.

These concepts should be separate contracts. In particular, `capabilities` must remain declarative metadata until enforceable permission behavior is deliberately designed and implemented.

### Recommended next milestone

Native Tray/Menu language switching consumes `SetLocalePreference` and the existing App Shell localization bridge without creating a second manifest or locale contract. App Package identity/data-isolation work remains a separate architecture concern.
