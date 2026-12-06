# OpenScreen session bridge for macOS

The App Mode adapter owns the recorder lock, user authorization, and publication of the verified output. The Swift bridge uses AppKit for window selection and owns one OpenScreen child and its stdin per recording. It requires macOS 13 or later.

## Build and stage

From the OpenDesk checkout, use a clean OpenScreen v2.4.0 checkout. The bridge builds the helper from a temporary Git archive and applies the guarded-region patch followed by the combined camera and watermark patch. If the default checkout is absent, run the clone command once.

```sh
cd /Users/shopme/Documents/workspace/opendesk
git clone --branch v2.4.0 --single-branch https://github.com/getopenscreen/openscreen.git .runtime/screen-recorder/openscreen
apps/screen-recorder/openscreen-bridge/build.sh --helper-source .runtime/screen-recorder/openscreen
```

Use `--helper-source /absolute/path/to/checkout` for another clean checkout at commit `eb36b98b205b0b28e69935570f72267fd05b689c`. Full Xcode with Swift 6 and the SDK required by the pinned helper are needed. For a subsequent build, `--helper-receipt` accepts a trusted `helper-receipt.json` produced by this build. The script verifies the pinned revision, patch hash, helper size and helper SHA-256. It checks the native signatures and architecture before staging.

Build output lives in `.runtime/screen-recorder/bridge-build/`. The default command also stages `openscreen-session`, `openscreen-screencapturekit-helper`, and `OpenScreen-LICENSE.txt` under `apps/screen-recorder/bin/macos/`. Keep these generated files out of Git. Use `--build-only` to leave the app payload untouched. Staging prepares the files for app packaging and signing.

## Bridge commands

Pass argv directly. Use the same real user and `TMPDIR` across calls.

| Arguments | Successful stdout |
| --- | --- |
| `create-session` | `{"directory":"/absolute/private/path"}` |
| `pick-window <indicator-ID>` | `{"windowId":103,"windowOwnerPid":456}` or `null` on cancel |
| `region-capability <absolute-helper-path>` | `{"guardedRegionVersion":1}` plus watermarkVersion and cameraWatermarkVersion for the patched helper |
| `record <directory> <absolute-helper-path> <request-JSON>` | One object with `output`, `durationMs`, `sizeBytes`, `pixelWidth`, `pixelHeight`, and `droppedVideoFrames` |
| `status <directory>` | A `phase` of `pending`, `recording`, `stopped`, or `failed` with an optional `error` |
| `stop <directory>` | Empty. Sets this session's stop request. |
| `preflight-publish <directory> <absolute-destination.mp4>` | Empty. Checks the destination before capture without creating an output. |
| `publish <directory> <absolute-destination.mp4>` | Empty. Moves the staged MP4 to a new file on the same volume. |
| `cleanup <directory>` | Empty. Removes known files from an inactive session. |

`record` claims the session once and blocks through finalization. Pass `timeout: 0` to `Command.run` and issue `status` and `stop` concurrently. Pass one JSON string for the request. Set `outputs.screenPath` to the returned directory plus `/capture.mp4`, leave `outputs.manifestPath` unset, and set webcam.enabled to false for an ordinary take. The request is otherwise forwarded unchanged. Failed commands return a nonzero exit and a bounded stderr diagnostic.

`pick-window` opens a desktop overlay that highlights the frontmost eligible window under the pointer. Clicking selects that window, and Escape cancels. The picker excludes windows owned by the recorder indicator's UI host. A window request passes its ID and owner PID in `source`. The bridge checks both again before launching the helper. A missing window fails the session with `TARGET_UNAVAILABLE`.

After `record` succeeds, await `publish` and compare the destination's byte size with `sizeBytes` before calling `cleanup`. Publication requires an inactive, stopped session and an existing destination parent outside the session. It uses a same-volume atomic rename that refuses to overwrite destination entries. After a lost response, repeat `publish` with the same destination to verify the published file's identity. If the rename fails, the staged MP4 remains available for retry. Cleanup can remove a partial capture from a failed recording after the foreground invocation settles.

The bridge preflights screen permission in a separate invocation of the same helper with a 10-second deadline. Startup and stop each have a 20-second deadline. The first written frame sets `recording`. A stop requested before launch cancels startup. A stop received during startup is delivered after the first frame. The bridge sends one `stop\n` to the assigned helper and requires a matching terminal event, clean exit, and AVFoundation metadata validation. There is no bridge-imposed deadline on a healthy recording. Interruption yields a failure. On failure the bridge closes the helper's stdin and terminates a child that is still running. After abrupt owner exit, the OS releases the lease and status marks the session failed.

The helper joins the foreground bridge's process group before running, so OpenDesk's execution teardown reaches both processes. Session directories use mode 0700, bind the token to the original directory, accept only the real user's regular session files, and publish state changes by same-directory rename. Cleanup rejects active leases and unknown files. The app-local path is trusted by processes running as the same user.

## Camera PiP v1

- camera-status <absolute-helper-path> reports macOS authorization, protocol version, supported `cameraShapes` and available device IDs and labels without starting a capture session.
- request-camera-access <absolute-helper-path> returns the same result after an explicit permission request. The same helper executable handles the status, request and recording paths.
- In record, send webcam.enabled=true, the enumerated deviceId, position (top-left, top-right, bottom-left, or bottom-right) and integer widthPercent (15–45). Keep the existing webcam width, height and fps fields for helper schema compatibility. Camera delivery uses an available AVFoundation preset and is capped at the recording cadence.
- Optional `webcam.shape` accepts `circle` or `rectangle`. Older requests omit it and continue to produce a 4:3 rectangle. Explicit requests require the exact shape in the Helper's `cameraShapes` capability list. The compositor center crops to a square for a circle or to 4:3 for a rectangle, keeps a 3% inset based on the shorter output dimension, and limits the overlay to the available height. The circle's antialiased mask shows the screen around the camera.
- The writer must accept a composed frame before the bridge exposes recording. Successful final receipts include `cameraPiPVersion: 1`. A shape-aware Helper also reports the shape actually composed as `cameraShape`. The Bridge and runtime reject a missing or mismatched shape receipt for explicit requests before publishing. The AVCaptureSession stops before MP4 finalization. Missing camera frames fail the take.
- The Screen Recorder bundle includes the macOS camera usage string and signs its executable and capture helper with the camera entitlement in development and release signing. Rebuild from pinned OpenScreen source to replace a region-only helper receipt.

## Off-desktop verification

After building, run `python3 tests/screen-recorder/openscreen-bridge.test.py` from the repo root. If you built with `--output-dir`, set `OPENDESK_SCREEN_RECORDER_BRIDGE_BUILD_DIR` to that directory. The suite runs a fake helper with synthetic video generated by FFmpeg and libx264 in a temporary workspace under `.runtime/tests/screen-recorder/`.

## Recording watermark and combined frames

Pass the watermark configuration in the recording request. For an image, write the selected bytes to the fixed private session file `watermark-source` with mode 0600 before recording. The helper reads the image before starting capture and the runtime removes the file after first-frame confirmation. The bridge also removes it during session cleanup.

A watermarked MP4 requires `watermarkVersion: 1`. A take with both effects also requires `cameraWatermarkVersion: 1` and the individual camera receipt. The helper composites camera PiP first, applies the watermark above it, and confirms both on the first frame accepted by the writer. The bridge carries those values into the final receipt and the runtime checks the receipt before publishing.
