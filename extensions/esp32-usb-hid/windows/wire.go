package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"unicode/utf16"
)

const protocolName = "opendesk-native-extension"
const maxRequest = 65536

var cursorPattern = regexp.MustCompile(`^[0-9a-f]{16}:[0-9]{10}$`)
var layoutPattern = regexp.MustCompile(`^0x[0-9a-f]{8}$`)

type request struct {
	device uint64
	cursor uint32
	usage  uint8
	pid    uint32
	window uint64
	focus  string
	layout uint32
}

type wireError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type response struct {
	Protocol string         `json:"protocol"`
	Version  int            `json:"version"`
	ID       string         `json:"id"`
	OK       bool           `json:"ok"`
	Result   map[string]any `json:"result,omitempty"`
	Error    *wireError     `json:"error,omitempty"`
}

func positive(raw json.RawMessage, max uint64) uint64 {
	var number json.Number
	if len(raw) == 0 || raw[0] < '0' || raw[0] > '9' || json.Unmarshal(raw, &number) != nil {
		return 0
	}
	value, err := strconv.ParseFloat(number.String(), 64)
	if err != nil || value < 1 || value > float64(max) || float64(uint64(value)) != value {
		return 0
	}
	return uint64(value)
}

func stringValue(raw json.RawMessage) string {
	var value string
	if json.Unmarshal(raw, &value) != nil {
		return ""
	}
	return value
}

func parseTap(params map[string]json.RawMessage) (request, bool) {
	var req request
	for key := range params {
		switch key {
		case "cursor", "usage", "targetPid", "targetWindowId", "targetFocusIdentifier", "targetInputSource":
		default:
			return req, false
		}
	}
	cursor := stringValue(params["cursor"])
	if !cursorPattern.MatchString(cursor) {
		return req, false
	}
	req.device, _ = strconv.ParseUint(cursor[:16], 16, 64)
	seq, err := strconv.ParseUint(cursor[17:], 10, 32)
	if err != nil || req.device == 0 || seq == 0 {
		return req, false
	}
	req.cursor = uint32(seq)
	req.usage = uint8(positive(params["usage"], 0x38))
	req.pid = uint32(positive(params["targetPid"], 1<<31-1))
	req.window = positive(params["targetWindowId"], 1<<53-1)
	if req.usage < 4 || req.pid == 0 || req.window == 0 {
		return req, false
	}
	if raw, present := params["targetFocusIdentifier"]; present {
		req.focus = stringValue(raw)
		if req.focus == "" || len(utf16.Encode([]rune(req.focus))) > 256 {
			return req, false
		}
		for _, r := range req.focus {
			if r == 0 {
				return req, false
			}
		}
	}
	if raw, present := params["targetInputSource"]; present {
		layout := stringValue(raw)
		if !layoutPattern.MatchString(layout) {
			return req, false
		}
		value, _ := strconv.ParseUint(layout[2:], 16, 32)
		if value == 0 {
			return req, false
		}
		req.layout = uint32(value)
	}
	return req, true
}

func parseWire(data []byte) (request, response) {
	var fields map[string]json.RawMessage
	reply := response{Protocol: protocolName, Version: 1}
	var params map[string]json.RawMessage
	valid := len(data) <= maxRequest && json.Unmarshal(data, &fields) == nil
	reply.ID = stringValue(fields["id"])
	if !valid || reply.ID == "" || stringValue(fields["protocol"]) != protocolName ||
		positive(fields["version"], 1) != 1 || json.Unmarshal(fields["params"], &params) != nil || params == nil {
		reply.Error = &wireError{"invalid_request", "Expected a Native Extension V1 request"}
		return request{}, reply
	}
	switch stringValue(fields["method"]) {
	case "status":
		if len(params) == 0 {
			return request{}, reply
		}
	case "tap":
		if req, ok := parseTap(params); ok {
			return req, reply
		}
	}
	reply.Error = &wireError{"invalid_params", "Invalid ESP32 method or arguments"}
	return request{}, reply
}

func displayCursor(device uint64, sequence uint32) string {
	return fmt.Sprintf("%016x:%010d", device, sequence)
}

func ledgerArgs(args []string) (provision bool, highWater uint32, ok bool) {
	if len(args) == 2 && args[0] == "ledger" && args[1] == "inspect" {
		return false, 0, true
	}
	if len(args) != 4 || args[0] != "ledger" || args[1] != "provision" || args[2] != "--high-water" {
		return false, 0, false
	}
	value, err := strconv.ParseUint(args[3], 10, 32)
	return true, uint32(value), err == nil && value < 1<<32-1
}
