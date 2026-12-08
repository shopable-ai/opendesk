# OpenDesk application icons

`../logo.png` is the canonical 1024x1024 source used by the web surface and
the desktop icon generator. Do not edit the derived platform files
independently.

Run the deterministic generator from the repository root:

```bash
./scripts/generate_app_icons.sh
```

To replace the canonical logo from a different square source, pass it once and
the generator will normalize it to `public/logo.png` before deriving platforms:

```bash
SOURCE_ICON=/absolute/path/to/new-icon.png ./scripts/generate_app_icons.sh
```

The generator writes:

- `opendesk.icns` — macOS application bundle icon;
- `opendesk.ico` — multi-resolution Windows application icon;
- `opendesk-notification.png` — 256x256 notification icon for non-macOS
  backends.

Disposable iconsets, individual Windows frames, and the size QA preview are
written under `.runtime/icon-build/`.

Validate reproducibility, container sizes, notification lookup, and macOS
bundle injection with `make test-icons`. Evidence is written under
`.runtime/tests/app-icons/`.

`scripts/build_macos_app.sh` copies `opendesk.icns` into the application bundle
and declares it through `CFBundleIconFile`. A future Windows installer must
embed `opendesk.ico` as the executable/application icon and copy
`opendesk-notification.png` beside the executable as
`resources/opendesk-notification.png` so Runtime notifications do not depend on
the process working directory.
