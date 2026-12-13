package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"opendesk/internal/appautomation"
)

type appAutomationTestBackend struct {
	input               json.RawMessage
	expectedPackagePath string
	calls               int
	result              json.RawMessage
	instances           []appautomation.Instance
}

func (backend *appAutomationTestBackend) List(context.Context) ([]appautomation.Instance, error) {
	if backend.instances != nil {
		return backend.instances, nil
	}
	return []appautomation.Instance{{Ref: "0123456789abcdef0123456789abcdef"}}, nil
}

func (backend *appAutomationTestBackend) Call(_ context.Context, ref, expectedPackagePath, operation string, input json.RawMessage) (json.RawMessage, error) {
	backend.calls++
	if ref != "0123456789abcdef0123456789abcdef" || operation != "example.read" {
		return nil, &appautomation.Error{Code: "DENIED", Message: "grant rejects this target"}
	}
	backend.input = input
	backend.expectedPackagePath = expectedPackagePath
	if backend.result != nil {
		return backend.result, nil
	}
	return json.RawMessage(`{"revision":9007199254740993}`), nil
}

func TestAppAutomationStdioToolSurfaceAndJSONParity(t *testing.T) {
	backend := &appAutomationTestBackend{}
	server := NewAppAutomationServer(backend)
	input := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"tm_app_automation_list","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"0123456789abcdef0123456789abcdef","operation":"example.read","expectedPackagePath":"/synthetic/source","input":{"value":9007199254740993}}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"same-id-wrong-target","operation":"example.read","input":{}}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"x","instanceRef":"y","operation":"example.read","input":{}}}}`,
		`{"jsonrpc":"2.0","method":"tools/call","params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"notification","operation":"example.read","input":{}}}}`,
	}, "\n")
	var output bytes.Buffer
	if err := server.ServeStream(strings.NewReader(input), &output); err != nil {
		t.Fatal(err)
	}
	dec := json.NewDecoder(&output)
	var responses []Response
	for dec.More() {
		var response Response
		if err := dec.Decode(&response); err != nil {
			t.Fatal(err)
		}
		responses = append(responses, response)
	}
	if len(responses) != 6 || backend.calls != 2 || responses[5].Error == nil {
		t.Fatalf("expected six responses and two calls, got %+v and %d", responses, backend.calls)
	}
	if string(backend.input) != `{"value":9007199254740993}` {
		t.Fatalf("operation input changed: %s", backend.input)
	}
	if backend.expectedPackagePath != "/synthetic/source" {
		t.Fatal("tool did not forward the expected package path")
	}
	var list struct{ Tools []Tool }
	if err := json.Unmarshal(responses[1].Result, &list); err != nil || len(list.Tools) != 2 || list.Tools[0].Name != appAutomationList || list.Tools[1].Name != appAutomationCall {
		t.Fatalf("unexpected tool surface %s", responses[1].Result)
	}
	properties, _ := list.Tools[1].InputSchema["properties"].(map[string]any)
	if properties["expectedPackagePath"] == nil {
		t.Fatal("tool schema does not declare expectedPackagePath")
	}
	if !strings.Contains(string(responses[2].Result), "0123456789abcdef0123456789abcdef") ||
		!strings.Contains(string(responses[3].Result), "9007199254740993") ||
		!strings.Contains(string(responses[4].Result), "DENIED") {
		t.Fatalf("unexpected discovery, call or denied result: %+v", responses[2:5])
	}
}

func TestAppAutomationStdioReturnsMaximumOperationResult(t *testing.T) {
	const framing = `{"text":""}`
	for _, tc := range []struct{ name, unit string }{
		{"HTML characters", "<>&"},
		{"JSON escapes and Unicode", `\"\\\n\u0000` + "\u2028\u2029🙂"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			size := appautomation.MaxOperationJSON - len(framing)
			body := strings.Repeat(tc.unit, size/len(tc.unit)) + strings.Repeat("x", size%len(tc.unit))
			result := json.RawMessage(`{"text":"` + body + `"}`)
			if len(result) != appautomation.MaxOperationJSON || appautomation.ValidateOperationJSON(result) != nil {
				t.Fatal("fixture must be a valid maximum-size operation result")
			}
			backend := &appAutomationTestBackend{result: result}
			const call = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"0123456789abcdef0123456789abcdef","operation":"example.read","expectedPackagePath":"/synthetic/source","input":{}}}}`
			reply := appAutomationStdioResponse(t, backend, call)
			var tool struct {
				IsError bool
				Content []struct{ Type, Text string }
			}
			if err := json.Unmarshal(reply.Result, &tool); err != nil || tool.IsError || len(tool.Content) != 1 || tool.Content[0].Type != "text" {
				t.Fatalf("expected one successful text result: isError=%v, decode error=%v", tool.IsError, err)
			}
			var payload struct {
				OK     bool
				Result struct{ Text string }
			}
			var want struct{ Text string }
			if err := json.Unmarshal(result, &want); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(tool.Content[0].Text), &payload); err != nil || !payload.OK || payload.Result.Text != want.Text {
				t.Fatalf("operation result changed: ok=%v, decode error=%v", payload.OK, err)
			}
			if backend.calls != 1 || backend.expectedPackagePath != "/synthetic/source" {
				t.Fatal("registered tool did not dispatch exactly once with the supplied package pin")
			}
		})
	}
}

func TestAppAutomationStdioKeepsOversizedDiscoveryWithinFrame(t *testing.T) {
	backend := &appAutomationTestBackend{instances: []appautomation.Instance{{
		Operations: []appautomation.Operation{{InputSchema: json.RawMessage(`{"description":"` + strings.Repeat("x", maxMCPFrameBytes) + `"}`)}},
	}}}
	const list = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tm_app_automation_list","arguments":{}}}`
	reply := appAutomationStdioResponse(t, backend, list)
	if !strings.Contains(string(reply.Result), `"isError":true`) || !strings.Contains(string(reply.Result), "exceeds the MCP frame limit") {
		t.Fatal("expected a bounded tool error for oversized discovery")
	}
}

func TestAppAutomationStdioBoundsFallbackWithLargeRequestID(t *testing.T) {
	const prefix = `{"jsonrpc":"2.0","id":"`
	const suffix = `","method":"tools/call","params":{"name":"tm_app_automation_list","arguments":{}}}`
	request := prefix + strings.Repeat("x", maxMCPFrameBytes-len(prefix)-len(suffix)-1) + suffix
	var output bytes.Buffer
	if err := NewAppAutomationServer(&appAutomationTestBackend{}).ServeStream(strings.NewReader(request+"\n"), &output); err != nil {
		t.Fatal(err)
	}
	if output.Len() > maxMCPFrameBytes {
		t.Fatalf("fallback exceeded the frame limit: %d bytes", output.Len())
	}
	var reply Response
	if err := json.Unmarshal(output.Bytes(), &reply); err != nil || reply.Error == nil || reply.Error.Code != ErrCodeInternal || string(reply.ID) != "null" {
		t.Fatalf("expected a bounded protocol error: error=%v, decode error=%v", reply.Error, err)
	}
}

func appAutomationStdioResponse(t *testing.T, backend *appAutomationTestBackend, request string) Response {
	t.Helper()
	var output bytes.Buffer
	if err := NewAppAutomationServer(backend).ServeStream(strings.NewReader(request+"\n"), &output); err != nil {
		t.Fatal(err)
	}
	if output.Len() > maxMCPFrameBytes || bytes.Count(output.Bytes(), []byte("\n")) != 1 || !bytes.HasSuffix(output.Bytes(), []byte("\n")) {
		t.Fatalf("expected one bounded stdio frame, got %d bytes", output.Len())
	}
	var reply Response
	if err := json.Unmarshal(output.Bytes(), &reply); err != nil || reply.Error != nil || string(reply.ID) != "1" {
		t.Fatalf("unexpected JSON-RPC outcome: error=%v, decode error=%v", reply.Error, err)
	}
	return reply
}

func TestAppAutomationStdioRejectsInvalidEnvelopes(t *testing.T) {
	const version = `"jsonrpc":"2.0"`
	const id = `,"id":1`
	const method = `,"method":"tools/call"`
	const params = `,"params":{"name":"tm_app_automation_call","arguments":{"instanceRef":"0123456789abcdef0123456789abcdef","operation":"prompts.apply","expectedPackagePath":"/synthetic/source","input":{}}}`
	const write = version + id + method + params
	for _, tc := range []struct {
		name       string
		frame      string
		code       int
		responseID string
	}{
		{"broken JSON", "{" + write, ErrCodeParseError, "null"},
		{"null frame", "null", ErrCodeInvalidRequest, "null"},
		{"batch", "[{" + write + "}]", ErrCodeInvalidRequest, "null"},
		{"duplicate version", "{" + write + `,"jsonrpc":"2.0"}`, ErrCodeInvalidRequest, "null"},
		{"duplicate id", "{" + write + id + "}", ErrCodeInvalidRequest, "null"},
		{"duplicate method", "{" + version + id + `,"metho\u0064":"ping"` + method + params + "}", ErrCodeInvalidRequest, "null"},
		{"duplicate params", "{" + version + id + method + `,"params":{}` + params + "}", ErrCodeInvalidRequest, "null"},
		{"version alias", `{"JSONRPC":"2.0"` + id + method + params + "}", ErrCodeInvalidRequest, "null"},
		{"id alias", "{" + version + `,"ID":1` + method + params + "}", ErrCodeInvalidRequest, "null"},
		{"id alias with canonical id", "{" + write + `,"ID":1}`, ErrCodeInvalidRequest, "null"},
		{"method alias", "{" + version + id + `,"Method":"tools/call"` + params + "}", ErrCodeInvalidRequest, "null"},
		{"params alias", "{" + version + id + method + strings.Replace(params, `"params"`, `"param\u017f"`, 1) + "}", ErrCodeInvalidRequest, "null"},
		{"unknown field", "{" + write + `,"extra":true}`, ErrCodeInvalidRequest, "null"},
		{"missing method", "{" + version + id + params + "}", ErrCodeInvalidRequest, "1"},
		{"wrong method type", "{" + version + id + `,"method":true` + params + "}", ErrCodeInvalidRequest, "null"},
		{"invalid params", "{" + version + id + method + `,"params":[]}`, ErrCodeInvalidParams, "1"},
		{"null id", "{" + version + `,"id":null` + method + params + "}", ErrCodeInvalidRequest, "null"},
		{"null pin", "{" + strings.Replace(write, `"/synthetic/source"`, "null", 1) + "}", ErrCodeInvalidParams, "1"},
		{"empty pin", "{" + strings.Replace(write, `"/synthetic/source"`, `""`, 1) + "}", ErrCodeInvalidParams, "1"},
		{"non-string pin", "{" + strings.Replace(write, `"/synthetic/source"`, "42", 1) + "}", ErrCodeInvalidParams, "1"},
		{"duplicate pin", "{" + strings.Replace(write, `"expectedPackagePath":`, `"expectedPackagePath":"/synthetic/installed","expectedPackagePath":`, 1) + "}", ErrCodeInvalidParams, "1"},
		{"pin alias", "{" + strings.Replace(write, "expectedPackagePath", "ExpectedPackagePath", 1) + "}", ErrCodeInvalidParams, "1"},
		{"write notification", "{" + version + method + params + "}", 0, ""},
		{"ambiguous notification", "{" + version + method + method + params + "}", ErrCodeInvalidRequest, "null"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			backend := &appAutomationTestBackend{}
			server := NewAppAutomationServer(backend)
			const ping = `{"jsonrpc":"2.0","id":"alive","method":"ping"}`
			var output bytes.Buffer
			if err := server.ServeStream(strings.NewReader(tc.frame+"\n"+ping+"\n"), &output); err != nil {
				t.Fatal(err)
			}
			if backend.calls != 0 {
				t.Fatalf("rejected frame dispatched %d writes", backend.calls)
			}
			dec := json.NewDecoder(&output)
			if tc.code != 0 {
				var rejected Response
				if err := dec.Decode(&rejected); err != nil || rejected.Error == nil || rejected.Error.Code != tc.code || string(rejected.ID) != tc.responseID {
					t.Fatalf("unexpected rejection: %+v, %v", rejected, err)
				}
			}
			var reply Response
			if err := dec.Decode(&reply); err != nil || reply.Error != nil || string(reply.ID) != `"alive"` || dec.More() {
				t.Fatalf("unexpected stream response: %+v, %v", reply, err)
			}
		})
	}
}

func TestAppAutomationStdioForwardsAndValidatesOperationMetadata(t *testing.T) {
	readOnly := true
	idempotent := true
	validBackend := &appAutomationTestBackend{
		instances: []appautomation.Instance{{
			Ref: "0123456789abcdef0123456789abcdef",
			Operations: []appautomation.Operation{{
				Name:         "notes.list",
				Version:      1,
				Description:  "List note titles safely.",
				Annotations:  &appautomation.OperationAnnotations{ReadOnlyHint: &readOnly, IdempotentHint: &idempotent},
				Examples:     []appautomation.OperationExample{{Name: "default", Input: json.RawMessage(`{}`), Output: json.RawMessage(`{"items":[]}`)}},
				InputSchema:  json.RawMessage(`{"type":"object","additionalProperties":false}`),
				OutputSchema: json.RawMessage(`{"type":"object"}`),
				Scopes:       []appautomation.Scope{appautomation.ScopeMetadataRead},
			}},
		}},
	}
	const listReq = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tm_app_automation_list","arguments":{}}}`
	reply := appAutomationStdioResponse(t, validBackend, listReq)
	var tool struct {
		IsError bool
		Content []struct{ Type, Text string }
	}
	if err := json.Unmarshal(reply.Result, &tool); err != nil || tool.IsError || len(tool.Content) != 1 {
		t.Fatalf("unexpected list result: %+v %v", tool, err)
	}
	var parsed struct {
		OK     bool                     `json:"ok"`
		Result []appautomation.Instance `json:"result"`
	}
	if err := json.Unmarshal([]byte(tool.Content[0].Text), &parsed); err != nil || !parsed.OK || len(parsed.Result) != 1 || len(parsed.Result[0].Operations) != 1 {
		t.Fatalf("unexpected parsed list: %+v %v", parsed, err)
	}
	op := parsed.Result[0].Operations[0]
	if op.Description != "List note titles safely." || op.Annotations == nil || op.Annotations.ReadOnlyHint == nil || !*op.Annotations.ReadOnlyHint || len(op.Examples) != 1 || op.Examples[0].Name != "default" {
		t.Fatalf("metadata was not forwarded accurately: %+v", op)
	}

	invalidBackend := &appAutomationTestBackend{
		instances: []appautomation.Instance{{
			Ref: "0123456789abcdef0123456789abcdef",
			Operations: []appautomation.Operation{{
				Name:        "notes.bad",
				Version:     1,
				Annotations: &appautomation.OperationAnnotations{},
			}},
		}},
	}
	badReply := appAutomationStdioResponse(t, invalidBackend, listReq)
	if !strings.Contains(string(badReply.Result), `"isError":true`) || !strings.Contains(string(badReply.Result), "INVALID_RESPONSE") {
		t.Fatalf("expected INVALID_RESPONSE for malformed metadata, got %s", badReply.Result)
	}
}
