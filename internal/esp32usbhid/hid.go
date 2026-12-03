// Package esp32usbhid owns the local C2 vendor-interface transport used by
// the Runtime ESP32 HID API and its NativeExtensions compatibility binding.
package esp32usbhid

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"unicode/utf16"
)

const PluginID = "org.opendesk.esp32-usb-hid"
const Namespace = "esp32UsbHid"
const LegacyVersion = "0.2.1"

type Request struct {
	Device      uint64
	Cursor      uint32
	Usage       uint8
	PID         uint32
	Window      uint64
	Focus       string
	InputSource string
}

type Result struct {
	State, Reason, Firmware, FrameHex            string
	Device, TxMonotonicNS, CancelMonotonicTicks  uint64
	Cursor, Sequence, Pending, LastExecuted, Ack uint32
	Connection, Stuck, Queue                     uint16
	Observed, Released                           bool
}

var cursorPattern = regexp.MustCompile("^[0-9a-f]{16}:[0-9]{10}$")
var layoutPattern = regexp.MustCompile("^0x[0-9a-f]{8}$")

func positive(raw json.RawMessage, max uint64) uint64 {
	if len(raw) == 0 || raw[0] < '0' || raw[0] > '9' {
		return 0
	}
	value, err := strconv.ParseFloat(string(raw), 64)
	if err != nil || value < 1 || value > float64(max) || float64(uint64(value)) != value {
		return 0
	}
	return uint64(value)
}

func textParam(raw json.RawMessage) (string, bool) {
	var value string
	if json.Unmarshal(raw, &value) != nil || len(value) == 0 || len(utf16.Encode([]rune(value))) > 256 {
		return "", false
	}
	return value, true
}

// Parse validates both JS paths before the platform backend opens any resource.
func Parse(method string, params map[string]any) (Request, bool) {
	var req Request
	if method == "status" {
		return req, len(params) == 0
	}
	if method != "tap" || len(params) < 4 || len(params) > 6 {
		return req, false
	}
	raw, err := json.Marshal(params)
	if err != nil || len(raw) > 65536 {
		return req, false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return req, false
	}
	for key := range fields {
		switch key {
		case "cursor", "usage", "targetPid", "targetWindowId", "targetFocusIdentifier", "targetInputSource":
		default:
			return req, false
		}
	}
	cursor, ok := textParam(fields["cursor"])
	if !ok || !cursorPattern.MatchString(cursor) {
		return req, false
	}
	req.Device, _ = strconv.ParseUint(cursor[:16], 16, 64)
	sequence, _ := strconv.ParseUint(cursor[17:], 10, 64)
	if req.Device == 0 || sequence == 0 || sequence > 1<<32-1 {
		return req, false
	}
	req.Cursor = uint32(sequence)
	req.Usage = uint8(positive(fields["usage"], 0x38))
	req.PID = uint32(positive(fields["targetPid"], 1<<31-1))
	maxWindow := uint64(1<<53 - 1)
	if runtime.GOOS == "darwin" {
		maxWindow = 1<<32 - 1
	}
	req.Window = positive(fields["targetWindowId"], maxWindow)
	if req.Usage < 4 || req.PID == 0 || req.Window == 0 {
		return req, false
	}
	if field, present := fields["targetFocusIdentifier"]; present {
		req.Focus, ok = textParam(field)
		if !ok || strings.ContainsRune(req.Focus, 0) {
			return req, false
		}
	}
	if field, present := fields["targetInputSource"]; present {
		req.InputSource, ok = textParam(field)
		if !ok || strings.ContainsRune(req.InputSource, 0) || runtime.GOOS == "windows" &&
			(!layoutPattern.MatchString(req.InputSource) || req.InputSource == "0x00000000") {
			return req, false
		}
	}
	return req, true
}

func Run(ctx context.Context, request Request) Result {
	if ctx.Err() != nil {
		return Result{State: "cancelled", Reason: "cancelled"}
	}
	return platformRun(ctx, request)
}

func (r Result) JavaScript(usage uint8) map[string]any {
	result := map[string]any{"state": r.State}
	if r.Reason != "" {
		result["reason"] = r.Reason
	}
	if r.Device != 0 {
		result["deviceId"] = fmt.Sprintf("%016x", r.Device)
	}
	if r.Firmware != "" {
		result["firmware"] = r.Firmware
	}
	if r.Cursor != 0 {
		result["cursor"] = fmt.Sprintf("%016x:%010d", r.Device, r.Cursor)
	}
	if r.Observed {
		result["status"] = map[string]any{"connectionFlags": r.Connection, "stuckFlags": r.Stuck,
			"queueDepth": r.Queue, "lastExecutedSequence": r.LastExecuted}
	}
	if r.Pending != 0 {
		result["pendingSequence"] = r.Pending
	}
	if r.Sequence != 0 {
		result["sequence"], result["usage"] = r.Sequence, usage
		result["txMonotonicNs"] = strconv.FormatUint(r.TxMonotonicNS, 10)
		result["release"] = "unverified"
		if r.Released {
			result["release"] = "verified"
		}
	}
	if r.Ack != 0 {
		result["ack"] = map[string]any{"acknowledgedSequence": r.Ack, "frameHex": r.FrameHex,
			"commandAccepted": true, "commandExecuted": true, "hidReportSent": true, "resultCode": 0}
	}
	return result
}
