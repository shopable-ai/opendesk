package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWindowsTapContract(t *testing.T) {
	params := map[string]json.RawMessage{
		"cursor":                json.RawMessage("\"000000000000abcd:0000000042\""),
		"usage":                 json.RawMessage("4"),
		"targetPid":             json.RawMessage("900"),
		"targetWindowId":        json.RawMessage("4294967396"),
		"targetFocusIdentifier": json.RawMessage("\"输入框\""),
		"targetInputSource":     json.RawMessage("\"0x08040804\""),
	}
	got, ok := parseTap(params)
	if !ok || got.device != 0xabcd || got.cursor != 42 || got.usage != 4 || got.pid != 900 ||
		got.window != 4294967396 || got.focus != "输入框" || got.layout != 0x08040804 {
		t.Fatalf("unexpected parsed request: %+v, valid=%v", got, ok)
	}
	if got := displayCursor(got.device, got.cursor); got != "000000000000abcd:0000000042" {
		t.Fatalf("unexpected cursor: %s", got)
	}
	for _, bad := range []struct{ key, value string }{
		{"cursor", "\"000000000000abcd:4294967296\""},
		{"cursor", "\"000000000000abcd:0000000000\""},
		{"usage", "\"4\""}, {"usage", "null"}, {"usage", "true"}, {"usage", "4.5"}, {"usage", "57"},
		{"targetPid", "2147483648"}, {"targetWindowId", "9007199254740992"},
		{"targetFocusIdentifier", "\"x\\u0000y\""}, {"targetFocusIdentifier", "null"},
		{"targetInputSource", "\"0x00000000\""}, {"targetInputSource", "\"zh-CN\""}, {"extra", "1"},
	} {
		old, exists := params[bad.key]
		params[bad.key] = json.RawMessage(bad.value)
		if _, ok := parseTap(params); ok {
			t.Errorf("accepted %s=%s", bad.key, bad.value)
		}
		if exists {
			params[bad.key] = old
		} else {
			delete(params, bad.key)
		}
	}
}

func TestWindowsStatusEnvelope(t *testing.T) {
	const prefix = "{\"protocol\":\"opendesk-native-extension\",\"version\":1,\"id\":\"status-1\",\"method\":\"status\",\"params\":"
	for _, test := range []struct{ params, code string }{
		{"{}}", ""}, {"{\"x\":3}}", "invalid_params"}, {"null}", "invalid_request"},
		{"[]}", "invalid_request"}, {"{}} {}", "invalid_request"},
		{"{}}" + strings.Repeat(" ", maxRequest), "invalid_request"},
	} {
		req, got := parseWire([]byte(prefix + test.params))
		if req.usage != 0 || got.Protocol != protocolName || got.Version != 1 || got.OK {
			t.Fatalf("bad envelope: %+v", got)
		}
		if got.Error == nil && test.code != "" || got.Error != nil && got.Error.Code != test.code {
			t.Errorf("expected %q, got %+v", test.code, got.Error)
		}
		if test.code == "" && got.ID != "status-1" {
			t.Fatalf("missing request id: %+v", got)
		}
	}
}

func TestLedgerMaintenanceArguments(t *testing.T) {
	for _, test := range []struct {
		args      []string
		provision bool
		sequence  uint32
		ok        bool
	}{
		{[]string{"ledger", "inspect"}, false, 0, true},
		{[]string{"ledger", "provision", "--high-water", "0"}, true, 0, true},
		{[]string{"ledger", "provision", "--high-water", "0000000042"}, true, 42, true},
		{[]string{"ledger", "provision", "--high-water", "4294967295"}, true, 4294967295, false},
		{[]string{"ledger", "provision", "--high-water", "-1"}, true, 0, false},
		{[]string{"ledger", "provision"}, false, 0, false},
		{[]string{"ledger", "clear"}, false, 0, false},
	} {
		provision, sequence, ok := ledgerArgs(test.args)
		if provision != test.provision || sequence != test.sequence || ok != test.ok {
			t.Errorf("%v: got (%v, %d, %v)", test.args, provision, sequence, ok)
		}
	}
}
