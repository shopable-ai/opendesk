# OpenScreen session bridge for macOS

The App Mode adapter owns the recorder lock, user authorization, and publication of the verified output. The Swift bridge uses AppKit for window selection and owns one OpenScreen child and its stdin per recording. It requires macOS 13 or later.

## Build and stage

From the OpenDesk checkout, use the verified helper receipt from the OpenScreen smoke preparation.

```sh
cd /Users/shopme/Documents/workspace/opendesk
apps/screen-recorder/openscreen-bridge/build.sh --helper-receipt .runtime/screen-recorder/openscreen-prepared.json
```

Use a trusted receipt. The script checks its pinned commit, file size, and SHA-256 against the copied helper. Run the script without arguments to build the SwiftPM product from the clean worktree at `.runtime/screen-recorder/openscreen`. Use `--helper-source /absolute/path/to/checkout` for another clean checkout at commit `eb36b98b205b0b28e69935570f72267fd05b689c`. Full Xcode with Swift 6 and the SDK required by the pinned helper are needed. The script builds for the current architecture, checks native code signatures and architecture, and prints SHA-256 digests.

Build output lives in `.runtime/screen-recorder/bridge-build/`. The default command also stages `openscreen-session`, `openscreen-screencapturekit-helper`, and `OpenScreen-LICENSE.txt` under `apps/screen-recorder/bin/macos/`. Keep these generated files out of Git. Use `--build-only` to leave the app payload untouched. Staging prepares the files for app packaging and signing.

## Bridge commands

Pass argv directly. Use the same real user and `TMPDIR` across calls.

| Arguments | Successful stdout |
| --- | --- |
| `create-session` | `{"directory":"/absolute/private/path"}` |
| `pick-window <indicator-ID>` | `{"windowId":103,"windowOwnerPid":456}` or `null` on cancel |
| `record <directory> <absolute-helper-path> <request-JSON>` | One object with `output`, `durationMs`, `sizeBytes`, `pixelWidth`, `pixelHeight`, and `droppedVideoFrames` |
| `status <directory>` | A `phase` of `pending`, `recording`, `stopped`, or `failed` with an optional `error` |
| `stop <directory>` | Empty. Sets this session's stop request. |
| `publish <directory> <absolute-destination.mp4>` | Empty. Moves the staged MP4 to a new file on the same volume. |
| `cleanup <directory>` | Empty. Removes known files from an inactive session. |

`record` claims the session once and blocks through finalization. Pass `timeout: 0` to `Command.run` and issue `status` and `stop` concurrently. Pass one JSON string for the request. Set `outputs.screenPath` to the returned directory plus `/capture.mp4`, leave `outputs.manifestPath` unset, and disable system audio, microphone, and webcam. The request is otherwise forwarded unchanged. Failed commands return a nonzero exit and a bounded stderr diagnostic.

`pick-window` lists visible standard-level windows on the current desktop and excludes windows owned by the recorder indicator's UI host. A window request passes its ID and owner PID in `source`. The bridge checks both again before launching the helper. A missing window fails the session with `TARGET_UNAVAILABLE`.

After `record` succeeds, await `publish` and compare the destination's byte size with `sizeBytes` before calling `cleanup`. Publication requires an inactive, stopped session and an existing destination parent outside the session. It uses a same-volume atomic rename that refuses to overwrite destination entries. After a lost response, repeat `publish` with the same destination to verify the published file's identity. If the rename fails, the staged MP4 remains available for retry. Cleanup can remove a partial capture from a failed recording after the foreground invocation settles.

The bridge preflights screen permission in a separate invocation of the same helper with a 10-second deadline. Startup and stop each have a 20-second deadline. The first written frame sets `recording`. A stop requested before launch cancels startup. A stop received during startup is delivered after the first frame. The bridge sends one `stop\n` to the assigned helper and requires a matching terminal event, clean exit, and AVFoundation metadata validation. There is no bridge-imposed deadline on a healthy recording. Interruption yields a failure. On failure the bridge closes the helper's stdin and terminates a child that is still running. After abrupt owner exit, the OS releases the lease and status marks the session failed.

The helper joins the foreground bridge's process group before running, so OpenDesk's execution teardown reaches both processes. Session directories use mode 0700, bind the token to the original directory, accept only the real user's regular session files, and publish state changes by same-directory rename. Cleanup rejects active leases and unknown files. The app-local path is trusted by processes running as the same user.

## Off-desktop verification

After building, run `python3 tests/screen-recorder/openscreen-bridge.test.py` from the repo root. It uses Python and FFmpeg with libx264 for a fake helper and synthetic video. These tools are development dependencies only.
