package appautomation

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var objectSchema = json.RawMessage(`{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false}`)
var echoInput = json.RawMessage(`{"text":"synthetic"}`)

func setupHost(t *testing.T) (context.Context, string, string) {
	t.Helper()
	t.Setenv("HOME", t.TempDir())
	p, err := homePaths()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(p.runtime) })
	root, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(root, "opendesk.app.json")
	if err := os.WriteFile(manifest, []byte(`{"id":"test.echo","version":"1.0.0"}`), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	ctx = WithPackage(ctx, root, "test.echo", "1.0.0", manifest, []byte("actual entry"))
	return ctx, root, filepath.Join(root, "library.json")
}

func startTestHost(t *testing.T, ctx context.Context, library string, scope Scope, dispatch Dispatcher) *Host {
	t.Helper()
	host, err := Start(ctx, library, []Operation{{Name: "echo.run", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{scope}}}, dispatch)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close(); host.Wait() })
	return host
}

func expectCode(t *testing.T, err error, code string) {
	t.Helper()
	var wire *Error
	if !errors.As(err, &wire) || wire.Code != code {
		t.Fatalf("expected %s, got %v", code, err)
	}
}

func echo(_ context.Context, i *Invocation) (json.RawMessage, error) { return i.Input, nil }

func TestDiscoveryScopedGrantAndRestart(t *testing.T) {
	ctx, root, library := setupHost(t)
	host := startTestHost(t, ctx, library, ScopeContentRead, echo)
	c := NewClient()
	instances, err := c.List(ctx)
	if err != nil || len(instances) != 1 {
		t.Fatalf("list %v: %v", instances, err)
	}
	id := instances[0]
	if id.PackagePath != root || id.LibraryPath != library || id.PackageVersion != "1.0.0" || id.ProcessStart <= 0 || id.PID != os.Getpid() || id.RuntimeFingerprint == "" || id.PackageFingerprint == "" {
		t.Fatalf("wrong identity %+v", id.Identity)
	}
	credential := filepath.Join(root, "automation.cred")
	_, err = c.Grant(ctx, id.Ref, filepath.Dir(root), "test-client", credential, []Scope{ScopeMetadataRead})
	expectCode(t, err, "TARGET_MISMATCH")
	grant, err := c.Grant(ctx, id.Ref, root, "test-client", credential, []Scope{ScopeMetadataRead})
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(credential)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("credential file: %v %v", info, err)
	}
	_, err = c.Call(ctx, id.Ref, "", "echo.run", credential, echoInput)
	expectCode(t, err, "PERMISSION_DENIED")
	newCredential := filepath.Join(root, "new.cred")
	updated, err := c.Grant(ctx, id.Ref, root, "test-client", newCredential, []Scope{ScopeContentRead})
	if err != nil || updated.GrantID != grant.GrantID {
		t.Fatalf("grant updates changed stable principal: %+v %v", updated, err)
	}
	_, err = c.Call(ctx, id.Ref, "", "echo.run", credential, echoInput)
	expectCode(t, err, "PERMISSION_DENIED")
	out, err := c.Call(ctx, id.Ref, "", "echo.run", newCredential, echoInput)
	if err != nil || string(out) != string(echoInput) {
		t.Fatalf("call %s: %v", out, err)
	}
	_, err = c.Call(ctx, id.Ref, "", "echo.run", newCredential, json.RawMessage(`{"text":"z","unknown":true}`))
	expectCode(t, err, "INVALID_ARGUMENT")
	endpoints, _ := homePaths()
	wrong := id.Identity
	wrong.PackageVersion = "2.0.0"
	_, err = endpoints.exchange(ctx, id.Ref, request{Target: wrong})
	expectCode(t, err, "TARGET_MISMATCH")
	other := startTestHost(t, ctx, filepath.Join(root, "other.json"), ScopeContentRead, echo)
	_, err = c.Call(ctx, other.Instance().Ref, "", "echo.run", newCredential, echoInput)
	expectCode(t, err, "PERMISSION_DENIED")
	host.Close()
	host.Wait()
	_, err = c.Call(ctx, id.Ref, "", "echo.run", newCredential, echoInput)
	expectCode(t, err, "INSTANCE_NOT_FOUND")
	restarted := startTestHost(t, ctx, library, ScopeContentRead, echo)
	if restarted.Instance().Ref == id.Ref {
		t.Fatal("ref reused after host restart")
	}
	out, err = c.Call(ctx, restarted.Instance().Ref, "", "echo.run", newCredential, echoInput)
	if err != nil || string(out) != string(echoInput) {
		t.Fatalf("persistent grant call %s: %v", out, err)
	}
}

func TestCallPinsPackageForConfigWriteAndOptionalReads(t *testing.T) {
	ctx, source, library := setupHost(t)
	installed := filepath.Join(source, "installed")
	if err := os.Mkdir(installed, 0700); err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(installed, "opendesk.app.json")
	if err := os.WriteFile(manifest, []byte(`{"id":"test.echo","version":"1.0.0"}`), 0600); err != nil {
		t.Fatal(err)
	}
	installedCtx := WithPackage(ctx, installed, "test.echo", "1.0.0", manifest, []byte("installed entry"))
	var dispatched atomic.Int32
	operations := []Operation{
		{Name: "prompts.list", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead}},
		{Name: "prompts.preview", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeMetadataRead, ScopeConfigWrite}},
		{Name: "prompts.status", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeConfigWrite}},
		{Name: "prompts.apply", Version: 1, InputSchema: objectSchema, OutputSchema: objectSchema, Scopes: []Scope{ScopeConfigWrite}},
	}
	host, err := Start(installedCtx, library, operations, func(_ context.Context, i *Invocation) (json.RawMessage, error) {
		dispatched.Add(1)
		return i.Input, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close(); host.Wait() })
	ref := host.Instance().Ref
	client := NewClient()
	credential := filepath.Join(source, "write.cred")
	sourceHost := startTestHost(t, ctx, library, ScopeConfigWrite, echo)
	if _, err := client.Grant(ctx, sourceHost.Instance().Ref, source, "client", credential, []Scope{ScopeMetadataRead, ScopeConfigWrite}); err != nil {
		t.Fatal(err)
	}
	sourceHost.Close()
	sourceHost.Wait()
	alias := filepath.Join(source, "installed-alias")
	if err := os.Symlink(installed, alias); err != nil {
		t.Fatal(err)
	}
	for _, operation := range operations {
		t.Run(operation.Name, func(t *testing.T) {
			before := dispatched.Load()
			_, err := client.Call(ctx, ref, source, operation.Name, credential, echoInput)
			expectCode(t, err, "TARGET_MISMATCH")
			if hasScope(operation.Scopes, ScopeConfigWrite) {
				_, err = client.Call(ctx, ref, "", operation.Name, credential, echoInput)
				expectCode(t, err, "TARGET_MISMATCH")
			}
			if dispatched.Load() != before {
				t.Fatal("rejected package pin dispatched an operation")
			}
			out, err := client.Call(ctx, ref, alias, operation.Name, credential, echoInput)
			if err != nil || string(out) != string(echoInput) || dispatched.Load() != before+1 {
				t.Fatalf("matching package pin did not dispatch exactly once: %v", err)
			}
		})
	}
	before := dispatched.Load()
	if _, err := client.Call(ctx, ref, "", "prompts.list", credential, echoInput); err != nil || dispatched.Load() != before+1 {
		t.Fatalf("read without a package pin did not dispatch exactly once: %v", err)
	}
}

func TestCommitFenceOrdersReplacementAndRevocation(t *testing.T) {
	for _, name := range []string{"revoke-first", "commit-first"} {
		t.Run(name, func(t *testing.T) {
			writeFirst := name == "commit-first"
			ctx, root, library := setupHost(t)
			var writes atomic.Int32
			started, releaseReplace, revoked := make(chan struct{}), make(chan struct{}), make(chan struct{})
			handler := func(ctx context.Context, i *Invocation) (json.RawMessage, error) {
				if !writeFirst {
					close(started)
					select {
					case <-revoked:
					case <-ctx.Done():
						return nil, ctx.Err()
					}
				}
				err := i.Commit(func() error {
					if writeFirst {
						close(started)
						select {
						case <-releaseReplace:
						case <-ctx.Done():
							return ctx.Err()
						}
					}
					writes.Add(1)
					return nil
				})
				if err != nil {
					return nil, err
				}
				if writeFirst {
					select {
					case <-revoked:
					case <-ctx.Done():
						return nil, ctx.Err()
					}
				}
				return i.Input, nil
			}
			h := startTestHost(t, ctx, library, ScopeConfigWrite, handler)
			ref := h.Instance().Ref
			c := NewClient()
			file := filepath.Join(root, "write.cred")
			if _, err := c.Grant(ctx, ref, root, "client", file, []Scope{ScopeConfigWrite}); err != nil {
				t.Fatal(err)
			}
			result := make(chan error, 1)
			go func() { _, err := c.Call(ctx, ref, root, "echo.run", file, echoInput); result <- err }()
			select {
			case <-started:
			case err := <-result:
				t.Fatalf("call exited early: %v", err)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			revokeResult := make(chan error, 1)
			go func() { revokeResult <- c.Revoke(ctx, ref, root, "client") }()
			if writeFirst {
				select {
				case err := <-revokeResult:
					t.Fatalf("revoke passed an active commit: %v", err)
				case <-time.After(30 * time.Millisecond):
				}
				close(releaseReplace)
			}
			if err := <-revokeResult; err != nil {
				t.Fatal(err)
			}
			close(revoked)
			expectCode(t, <-result, "PERMISSION_DENIED")
			want := int32(0)
			if writeFirst {
				want = 1
			}
			if writes.Load() != want {
				t.Fatalf("got %d replacements, want %d", writes.Load(), want)
			}
		})
	}
}

func TestInputJSONCheckedBeforeDecoding(t *testing.T) {
	for _, raw := range []string{
		`{"outer":[{"a":1,"\u0061":2}]}`,
		`{} {}`,
		`{"bad":]}`,
		strings.Repeat("[", 65) + "0" + strings.Repeat("]", 65),
		`"` + strings.Repeat("X", MaxOperationJSON-1) + `"`,
	} {
		expectCode(t, ValidateOperationJSON(json.RawMessage(raw)), "INVALID_ARGUMENT")
	}
	if err := ValidateOperationJSON(json.RawMessage(`{"outer":[{"a":1},{"a":2}]}`)); err != nil {
		t.Fatal(err)
	}
}

func TestOperationJSONFrameAndOutputLimit(t *testing.T) {
	ctx, root, library := setupHost(t)
	const framing = `{"text":""}`
	large := json.RawMessage(`{"text":"` + strings.Repeat("<", MaxOperationJSON-len(framing)) + `"}`)
	oversized := json.RawMessage(`{"text":"` + strings.Repeat("x", MaxOperationJSON) + `"}`)
	h := startTestHost(t, ctx, library, ScopeMetadataRead, func(_ context.Context, i *Invocation) (json.RawMessage, error) {
		if len(i.Input) != MaxOperationJSON {
			return oversized, nil
		}
		return large, nil
	})
	c := NewClient()
	file := filepath.Join(root, "client.cred")
	ref := h.Instance().Ref
	if _, err := c.Grant(ctx, ref, root, "client", file, []Scope{ScopeMetadataRead}); err != nil {
		t.Fatal(err)
	}
	if output, err := c.Call(ctx, ref, "", "echo.run", file, large); err != nil || string(output) != string(large) {
		t.Fatalf("max-size call returned %d bytes and %v", len(output), err)
	}
	_, err := c.Call(ctx, ref, "", "echo.run", file, echoInput)
	expectCode(t, err, "INVALID_OUTPUT")
}

func TestDisconnectedClientCannotEnterPendingCommit(t *testing.T) {
	ctx, root, library := setupHost(t)
	started, commitErr := make(chan struct{}), make(chan error, 1)
	h := startTestHost(t, ctx, library, ScopeConfigWrite, func(ctx context.Context, i *Invocation) (json.RawMessage, error) {
		close(started)
		<-ctx.Done()
		commitErr <- i.Commit(func() error { t.Error("a disconnected client entered replacement"); return nil })
		return nil, ctx.Err()
	})
	c := NewClient()
	file := filepath.Join(root, "client.cred")
	ref := h.Instance().Ref
	if _, err := c.Grant(ctx, ref, root, "client", file, []Scope{ScopeConfigWrite}); err != nil {
		t.Fatal(err)
	}
	callCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	result := make(chan error, 1)
	go func() { _, err := c.Call(callCtx, ref, root, "echo.run", file, echoInput); result <- err }()
	select {
	case <-started:
	case err := <-result:
		t.Fatalf("call exited early: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	cancel()
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatalf("client cancellation: %v", err)
	}
	select {
	case err := <-commitErr:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("commit cancellation: %v", err)
		}
	case <-ctx.Done():
		t.Fatalf("host did not detect disconnect: %v", ctx.Err())
	}
}
