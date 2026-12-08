# WeChat Desktop Smoke 2026-06-08

## Scope

This note records one real-machine smoke pass against the current WeChat desktop path in this repository.
It does not attempt broad repo cleanup or historical restatement.

## Commands Run

1. Window/presence probe

```bash
go run main.go -script /tmp/clawdesk_window_probe.js -console-mode agent -timeout 1
```

2. Active-window screenshot + local OCR

```bash
go run main.go -script /tmp/clawdesk_wechat_capture_ocr_v2.js -console-mode agent -timeout 2
```

3. Bottom-right send-zone probe

```bash
go run main.go -script /tmp/clawdesk_wechat_send_probe.js -console-mode agent -timeout 2
```

4. Cross-tool window identity check

- `mcp_peekaboo_list(item_type="running_applications")`
- `mcp_peekaboo_list(app="PID:37677", item_type="application_windows")`
- `mcp_peekaboo_see(app_target="PID:37677", snapshot="wechat-main")`

## Real Results

### Verified Working

1. WeChat main process exists on the target desktop.
   - App: `微信 (com.tencent.xinWeChat)`
   - PID: `37677`

2. Clawdesk runtime can enumerate the live WeChat window.
   - Title: `微信`
   - Bounds from Clawdesk probe: `x=303 y=226 width=1129 height=936`

3. Clawdesk can focus and screenshot the active WeChat window.
   - Screenshot artifact: `.runtime/tmp/wechat-active-window.png`
   - Size: `1129x936`

4. Local OCR path is usable on the live WeChat window.
   - Provider: `local`
   - Binary present: `/opt/homebrew/bin/tesseract`
   - OCR returned `31` lines from the full-window screenshot

5. macOS permissions are not the current blocker.
   - Peekaboo reported:
     - Screen Recording: granted
     - Accessibility: granted

### Verified Not Yet Working

1. Full-window local `detectUI` did not find `发送`.
   - Probe result: `count=0`

2. A naive bottom-right crop does not yet isolate the send/input zone.
   - Crop artifact: `.runtime/tmp/wechat-send-zone-probe.png`
   - Crop size: `509x263`
   - Local OCR returned `0` lines
   - Local `detectUI(targetText="发送")` returned `0` matches

3. Cross-tool naming is inconsistent.
   - Clawdesk window enumeration finds the correct WeChat main window.
   - Peekaboo name-based lookup for `WeChat` initially resolved to helper processes.
   - PID-based lookup works and identified the main visible window as:
     - Window ID: `14212`
     - Bounds: `303,226 1129x936`

4. Online visual fallback is currently unavailable on this machine.
   - `vision_analyze`: Gemini API key invalid
   - `mcp_peekaboo_analyze`: `OPENAI_API_KEY not found`

## Current Closest Main Path

The closest real path is:

1. enumerate WeChat window
2. focus main window
3. capture active window screenshot
4. run local OCR first
5. derive a tighter input/send/header crop from the real window structure
6. only then attempt target locate and action

This means the current blocker is not basic action capability.
The blocker is the perception-to-targeting seam:

- precise subregion localization for input/send/header
- then target confirmation
- then safe action

## Current Blocker Classification

### Main blocker for the real WeChat path

- workflow chaining / targeting precision

What is already available:

- window discovery
- focus
- screenshot
- local OCR

What is still missing for a usable send flow:

- robust input-area localization
- robust send-affordance localization
- post-action verification on the live UI

### Secondary blocker for higher-level pipeline work

`pkg/visionrun` is still blocked by repo-drift and fixture gaps.

Verified from `go test ./pkg/visionrun`:

1. `similarity_audit_test.go` hardcodes the old repo root:
   - `/Users/a0000/Documents/workspace/testMonkey-go`

2. `RunProbePlan`-dependent tests expect `verify/capture_contract.json` to exist,
   but the failing test path does not generate it first.

## Next Smallest Step

Do not expand into broad refactor.

Next step should be one of:

1. add a real-window probe that explicitly localizes:
   - search area
   - chat header
   - input area
   - send zone

2. repair one minimal `visionrun` failure seam so the higher-level verification layer can keep evolving:
   - remove old hardcoded repo root
   - or generate `capture_contract.json` before `RunProbePlan` in the affected test flow