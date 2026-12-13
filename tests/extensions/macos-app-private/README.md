# macOS App-private native extension CLI regression

## Standalone source build

From the repository root, run with Node.js, Go, `zip`, and `unzip` available. Set
`GO` to select a Go executable. The check stages a temporary copy of the App
source for darwin-arm64 and darwin-amd64 and verifies its fixture packages and
ZIPs, including their executable modes and pinned digests. On macOS it checks
both Mach-O signatures and exercises the host-architecture extension's add
response. It needs no OpenDesk installation.

```sh
node tests/extensions/macos-app-private/check-standalone-source.mjs
```

## CLI matrix

Run from the repository root on macOS with Node.js, Python 3.11 or later,
the repository's Go toolchain, and a signed OpenDesk product bundle for the
host architecture. See the [Demo build instructions](../../../examples/app-mode/macos-native-probe/README.md).
Set `PRODUCT_BUNDLE` to the path of the product bundle, and optionally set
`GO` to the path of the Go executable used for staging.

```sh
fixtures=$(node examples/app-mode/macos-native-probe/stage.mjs --evidence --cli-regression --run "matrix-cli-$(date +%Y%m%d%H%M%S)-$$")
python3 tests/extensions/macos-app-private/run-cli-matrix.py --fixtures "$fixtures" --product "$PRODUCT_BUNDLE"
```

Choose an unused `--run` suffix for a fresh fixture and its process witness files.
Keep that stage separate from other CLI and desktop runs because the instrumented
executables write to the marker paths assigned at staging time. The runner checks
the generated directories and ZIPs with `check-stage.mjs` before launching the CLI.
The `--cli-regression` option records `interactive: false` in the fixture index
and generates entries that call each pinned extension once, write the first-run
receipts, and quit.
The runner verifies that the fixtures use those noninteractive entries before
launching the Runtime. For menu or Finder verification, stage separately without
`--cli-regression`.

For the OpenDesk 2.16.0 regressions, set `LEGACY_BUNDLE` to a verified,
standalone copy of the original signed bundle and add it to the same invocation.

```sh
python3 tests/extensions/macos-app-private/run-cli-matrix.py --fixtures "$fixtures" --product "$PRODUCT_BUNDLE" --legacy-product "$LEGACY_BUNDLE"
```

The 25 current-Runtime cases cover the five private app fixtures, ordinary
Script Mode, an App Mode package without a declaration, a portable Runtime
control with the same extension ID, and rejection for malformed or unauthorized
packages and conflicting IDs. The 2.16.0 cases cover successful runs without a
declaration and explicit rejection of `nativeExtensions` even when the manifest
permits the old Runtime version.

Each run prints its evidence directory under `.runtime/tests/macos-app-private/`.
`provenance.json` records the Runtime paths, versions and hashes.
It also records the fixture's CLI regression mode.
`results.json` and per-case `case.json` contain the outcome, commands and
call evidence. Per-case `witnesses.json` stores both filesystem snapshots
and the observed process delta, including the launched executable's path and
live SHA-256. The runner requires the witness directories and passing controls
before rejection checks, and verifies that rejects leave both snapshots
identical and produce zero native extension calls.
