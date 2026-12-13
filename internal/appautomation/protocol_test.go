//go:build darwin

package appautomation

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"net"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func wireFrame(body string) []byte {
	return append(binary.BigEndian.AppendUint32(nil, uint32(len(body))), body...)
}

func TestReadFrameRejectsAmbiguousTypedFields(t *testing.T) {
	requests := []string{
		`{"protocol":1,"protocol":1}`,
		`{"Protocol":1}`,
		`{"target":{"packageId":"test.echo","package\u0049d":"test.echo"}}`,
		`{"target":{"PackageId":"test.echo"}}`,
		`{"control":{"action":"grant","action":"grant"}}`,
		`{"control":{"ClientId":"tester"}}`,
		`{"credential":{"clientId":"tester","clientId":"tester"}}`,
		`{"credential":{"Secret":"synthetic"}}`,
		`{"unexpected":true}`,
		`{"protocol":1} {}`,
	}
	for _, body := range requests {
		if err := readFrame(bytes.NewReader(wireFrame(body)), new(request)); err == nil {
			t.Errorf("accepted invalid request %s", body)
		}
	}
	responses := []string{
		`{"result":{},"Result":{}}`,
		`{"grant":{"grantId":"test","grantId":"test"}}`,
		`{"instance":{"PackageVersion":"1.0.0"}}`,
		`{"instance":{"operations":[{"name":"echo.run","name":"echo.run"}]}}`,
		`{"instance":{"operations":[{"OutputSchema":{}}]}}`,
		`{"error":{"Code":"INVALID_REQUEST"}}`,
	}
	for _, body := range responses {
		if err := readFrame(bytes.NewReader(wireFrame(body)), new(response)); err == nil {
			t.Errorf("accepted invalid response %s", body)
		}
	}
}

func TestReadFramePreservesOperationJSON(t *testing.T) {
	// The frame decoder leaves operation content to the existing validator.
	const input = `{ "x": 1, "x": 2 }`
	var req request
	if err := readFrame(bytes.NewReader(wireFrame(`{"protocol":1,"input":`+input+`}`)), &req); err != nil {
		t.Fatal(err)
	}
	if string(req.Input) != input || ValidateOperationJSON(req.Input) == nil {
		t.Fatal("expected unchanged raw input with duplicate keys rejected by operation validation")
	}
	const payload = `{ "Protocol": 1, "protocol": 2 }`
	var reply response
	body := `{"protocol":1,"instance":{"processStart":"123","operations":[{"inputSchema":` + payload + `}]},"result":` + payload + `}`
	if err := readFrame(bytes.NewReader(wireFrame(body)), &reply); err != nil {
		t.Fatal(err)
	}
	if reply.Instance.ProcessStart != 123 || string(reply.Result) != payload || string(reply.Instance.Operations[0].InputSchema) != payload {
		t.Fatal("expected typed metadata and unchanged result and schema JSON")
	}
}

func TestNativeHostRejectsBadEnvelopeBeforeDispatch(t *testing.T) {
	ctx, root, library := setupHost(t)
	var dispatches atomic.Int32
	host, err := Start(ctx, library, []Operation{
		{Name: "echo.run", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeConfigWrite}},
		{Name: "echo.read", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}},
	}, func(_ context.Context, call *Invocation) (json.RawMessage, error) {
		dispatches.Add(1)
		return call.Input, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close(); host.Wait() })
	instance := host.Instance()
	credentialPath := filepath.Join(root, "automation.cred")
	if _, err := NewClient().Grant(ctx, instance.Ref, root, "test-client", credentialPath, []Scope{ScopeConfigWrite, ScopeMetadataRead}); err != nil {
		t.Fatal(err)
	}
	data, err := readPrivate(credentialPath, 4096)
	if err != nil {
		t.Fatal(err)
	}
	var rec credentialRecord
	if err := decodeStrict(data, &rec); err != nil {
		t.Fatal(err)
	}
	cred := credential{ClientID: rec.ClientID, Secret: rec.Secret}
	valid := request{Protocol: protocolVersion, Target: instance.Identity, ExpectedPackagePath: root,
		Operation: "echo.run", Version: 1, Credential: &cred, Input: echoInput}
	data, err = json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	p, err := homePaths()
	if err != nil {
		t.Fatal(err)
	}
	send := func(t *testing.T, body string) response {
		t.Helper()
		conn, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: p.socket(instance.Ref), Net: "unix"})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
			t.Fatal(err)
		}
		if err := writeFully(conn, wireFrame(body)); err != nil {
			t.Fatal(err)
		}
		var reply response
		if err := readFrame(conn, &reply); err != nil {
			t.Fatal(err)
		}
		return reply
	}
	for _, tc := range []struct {
		name, old, replacement, code string
	}{
		{"duplicate operation", `"operation":`, `"operation":"echo.run","operation":`, "INVALID_REQUEST"},
		{"duplicate package pin", `"expectedPackagePath":`, `"expectedPackagePath":"other","expectedPackagePath":`, "INVALID_REQUEST"},
		{"aliased package pin", `"expectedPackagePath":`, `"ExpectedPackagePath":`, "INVALID_REQUEST"},
		{"aliased target field", `"packageId":`, `"PackageId":`, "INVALID_REQUEST"},
		{"aliased credential field", `"secret":`, `"Secret":`, "INVALID_REQUEST"},
		{"duplicate operation input key", string(echoInput), `{"text":"synthetic","text":"synthetic"}`, "INVALID_ARGUMENT"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := strings.Replace(string(data), tc.old, tc.replacement, 1)
			if body == string(data) {
				t.Fatal("expected to modify the frame fixture")
			}
			reply := send(t, body)
			if reply.Error == nil || reply.Error.Code != tc.code {
				t.Fatalf("expected %s, got %v", tc.code, reply.Error)
			}
			if dispatches.Load() != 0 {
				t.Fatal("invalid request reached the dispatcher")
			}
		})
	}
	for _, want := range []struct{ operation, pin string }{
		{"echo.run", ""},
		{"echo.run", filepath.Dir(root)},
		{"echo.read", filepath.Dir(root)},
	} {
		req := valid
		req.Operation, req.ExpectedPackagePath = want.operation, want.pin
		frame, err := json.Marshal(req)
		if err != nil {
			t.Fatal(err)
		}
		reply := send(t, string(frame))
		if reply.Error == nil || reply.Error.Code != "TARGET_MISMATCH" || dispatches.Load() != 0 {
			t.Fatalf("host did not refuse the package pin before dispatch: %v", reply.Error)
		}
	}
	reply := send(t, string(data))
	if reply.Error != nil || string(reply.Result) != string(echoInput) || dispatches.Load() != 1 {
		t.Fatalf("canonical frame did not dispatch once: %v", reply.Error)
	}
	valid.Operation, valid.ExpectedPackagePath = "echo.read", ""
	data, err = json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	reply = send(t, string(data))
	if reply.Error != nil || string(reply.Result) != string(echoInput) || dispatches.Load() != 2 {
		t.Fatalf("unpinned read did not dispatch once: %v", reply.Error)
	}
}

func TestOperationMetadataStrictDecodeAndValidation(t *testing.T) {
	ctx, _, library := setupHost(t)
	boolPtr := func(v bool) *bool { return &v }
	validOp := Operation{
		Name:         "echo.describe",
		Version:      1,
		Description:  "Echo input text safely.",
		Annotations:  &OperationAnnotations{ReadOnlyHint: boolPtr(true), IdempotentHint: boolPtr(true)},
		Examples:     []OperationExample{{Name: "basic", Description: "Simple echo", Input: echoInput, Output: echoInput}},
		InputSchema:  objectSchema,
		OutputSchema: objectSchema,
		Scopes:       []Scope{ScopeMetadataRead},
	}
	host, err := Start(ctx, library, []Operation{validOp}, echo)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { host.Close(); host.Wait() }()

	instances, err := NewClient().List(ctx)
	if err != nil || len(instances) != 1 || len(instances[0].Operations) != 1 {
		t.Fatalf("list failed: %v %+v", err, instances)
	}
	got := instances[0].Operations[0]
	if got.Description != validOp.Description || got.Annotations == nil || got.Annotations.ReadOnlyHint == nil || !*got.Annotations.ReadOnlyHint || len(got.Examples) != 1 || got.Examples[0].Name != "basic" {
		t.Fatalf("unexpected operation metadata: %+v", got)
	}

	// Reject malformed wire metadata frames.
	badFrames := []string{
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"description":null,"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"annotations":{"readOnlyHint":null},"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"annotations":{"unknown":true},"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"annotations":{"readOnlyHint":true,"readOnlyHint":false},"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"examples":[{"input":null}],"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
		`{"protocol":1,"instance":{"operations":[{"name":"echo.run","version":1,"examples":[{"name":"a","name":"b","input":{}}],"inputSchema":{},"outputSchema":{},"scopes":["metadata.read"]}]}}`,
	}
	for _, body := range badFrames {
		if err := readFrame(bytes.NewReader(wireFrame(body)), new(response)); err == nil {
			t.Errorf("accepted malformed metadata response: %s", body)
		}
	}

	// Reject invalid compileOperations metadata cases.
	badOps := []struct {
		name string
		op   Operation
	}{
		{"blank description", Operation{Name: "a.b", Version: 1, Description: "   ", InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"oversized description", Operation{Name: "a.b", Version: 1, Description: strings.Repeat("a", maxOperationDescriptionBytes+1), InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"control char description", Operation{Name: "a.b", Version: 1, Description: "bad\x00desc", InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"empty annotations", Operation{Name: "a.b", Version: 1, Annotations: &OperationAnnotations{}, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"empty examples slice", Operation{Name: "a.b", Version: 1, Examples: []OperationExample{}, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"too many examples", Operation{Name: "a.b", Version: 1, Examples: make([]OperationExample, maxOperationExamples+1), InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"input schema mismatch", Operation{Name: "a.b", Version: 1, Examples: []OperationExample{{Input: json.RawMessage(`{"wrong":1}`)}}, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
		{"output schema mismatch", Operation{Name: "a.b", Version: 1, Examples: []OperationExample{{Input: echoInput, Output: json.RawMessage(`{"wrong":1}`)}}, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}}},
	}
	for _, tc := range badOps {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := compileOperations([]Operation{tc.op}); err == nil {
				t.Fatalf("compileOperations accepted %s", tc.name)
			}
		})
	}
}
