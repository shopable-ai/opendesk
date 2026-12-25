package customui

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

type intentTransport struct{ frames chan protocolFrame }

func (p *intentTransport) Write(b []byte) (int, error) {
	var frame protocolFrame
	if err := json.Unmarshal(b, &frame); err != nil {
		return 0, err
	}
	p.frames <- frame
	return len(b), nil
}
func (*intentTransport) Close() error { return nil }
func intentDriver() (*ProcessDriver, *processWindow, *intentTransport) {
	d := NewProcessDriver(ProcessDriverOptions{Platform: "darwin"})
	p := &intentTransport{frames: make(chan protocolFrame, 10)}
	d.stdin = p
	d.hostCapabilities.RevocableShow = true
	return d, &processWindow{driver: d, sessionID: "session", id: "manager"}, p
}
func intentReply(d *ProcessDriver, f protocolFrame, result string, failure *protocolError) {
	d.mu.Lock()
	call := d.pending[f.RequestID]
	delete(d.pending, f.RequestID)
	d.mu.Unlock()
	call.response <- protocolFrame{OK: failure == nil, Result: json.RawMessage(result), Error: failure}
}
func intentNext(t *testing.T, p *intentTransport) protocolFrame {
	t.Helper()
	select {
	case f := <-p.frames:
		return f
	case <-time.After(time.Second):
		t.Fatal("missing protocol frame")
		return protocolFrame{}
	}
}

func TestManagedShowRevocationBypassesWindowOperation(t *testing.T) {
	d, pw, p := intentDriver()
	w := &Window{spec: WindowSpec{ID: "manager"}, driver: pw, operation: make(operationGate, 1)}
	show := w.PrepareRevocableShow()
	shown := make(chan error, 1)
	go func() { _, err := show(context.Background()); shown <- err }()
	first := intentNext(t, p)
	if first.Operation != "show" {
		t.Fatal(first.Operation)
	}
	var payload struct {
		Intent struct {
			Scope      string `json:"scope"`
			Generation uint64 `json:"generation"`
		} `json:"showIntent"`
	}
	if err := json.Unmarshal(first.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Intent.Scope == "" || payload.Intent.Generation != 0 {
		t.Fatalf("missing captured intent: %s", first.Payload)
	}
	revoked := make(chan error, 1)
	go func() {
		receipt, err := w.RevokePendingShows(context.Background())
		if err == nil && receipt.Outcome != "revoked-before-commit" {
			err = errors.New("bad receipt")
		}
		revoked <- err
	}()
	second := intentNext(t, p) // Must arrive while Show still holds Window.operation.
	if second.Operation != "revokeShow" {
		t.Fatal(second.Operation)
	}
	intentReply(d, second, `{"outcome":"revoked-before-commit"}`, nil)
	select {
	case err := <-revoked:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("revocation waited for Show")
	}
	select {
	case <-shown:
		t.Fatal("Show unexpectedly completed before native rejection")
	default:
	}
	intentReply(d, first, "", &protocolError{Code: string(CodeCanceled), Message: "managed Show revoked before native commit"})
	var uiErr *Error
	if err := <-shown; !errors.As(err, &uiErr) || uiErr.Code != CodeCanceled {
		t.Fatalf("show error: %v", err)
	}
}

func TestManagedShowReservationAndUnknownReceipts(t *testing.T) {
	for _, outcome := range []string{"revoked-before-commit", "already-committed", "", "unknown"} {
		t.Run(outcome, func(t *testing.T) {
			d, w, p := intentDriver()
			reserved := w.PrepareRevocableShow()
			done := make(chan struct{})
			var receipt ShowRevocation
			var err error
			go func() { receipt, err = w.RevokePendingShows(context.Background()); close(done) }()
			f := intentNext(t, p)
			intentReply(d, f, `{"outcome":`+`"`+outcome+`"}`, nil)
			<-done
			known := outcome == "revoked-before-commit" || outcome == "already-committed"
			if known != (err == nil) {
				t.Fatalf("receipt=%+v error=%v", receipt, err)
			}
			if !known && receipt.Outcome != "unknown" {
				t.Fatal(receipt)
			}
			_, err = reserved(context.Background())
			var uiErr *Error
			if !errors.As(err, &uiErr) || uiErr.Code != CodeCanceled {
				t.Fatalf("reserved worker not fenced: %v", err)
			}
			select {
			case <-p.frames:
				t.Fatal("fenced Show was sent")
			default:
			}
		})
	}
}

func TestManagedShowTimeoutIsUnknownAndNotReplayed(t *testing.T) {
	_, w, p := intentDriver()
	show := w.PrepareRevocableShow()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := show(ctx); done <- err }()
	intentNext(t, p)
	cancel()
	err := <-done
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != CodeDriverFailure {
		t.Fatalf("unknown Show mistaken for native rejection: %v", err)
	}
	select {
	case <-p.frames:
		t.Fatal("unknown Show replayed")
	default:
	}
}

func TestManagedShowRevokeTimeoutIsUnknown(t *testing.T) {
	_, w, p := intentDriver()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var wg sync.WaitGroup
	wg.Add(1)
	var receipt ShowRevocation
	var err error
	go func() { defer wg.Done(); receipt, err = w.RevokePendingShows(ctx) }()
	intentNext(t, p)
	cancel()
	wg.Wait()
	if err == nil || receipt.Outcome != "unknown" {
		t.Fatalf("receipt=%+v error=%v", receipt, err)
	}
}

func TestManagedShowRequiresNegotiation(t *testing.T) {
	d, w, p := intentDriver()
	d.hostCapabilities.RevocableShow = false
	if _, err := w.PrepareRevocableShow()(context.Background()); err == nil {
		t.Fatal("old host accepted guarded Show")
	}
	if r, err := w.RevokePendingShows(context.Background()); err == nil || r.Outcome != "unknown" {
		t.Fatalf("receipt=%+v error=%v", r, err)
	}
	select {
	case <-p.frames:
		t.Fatal("unsupported protocol sent")
	default:
	}
}

func TestManagedShowRawProtocolCancellationCode(t *testing.T) {
	d, w, p := intentDriver()
	done := make(chan error, 1)
	go func() { _, err := w.PrepareRevocableShow()(context.Background()); done <- err }()
	request := intentNext(t, p)
	// Literal frame matches the native encoder contract; do not generate its
	// error code from CodeCanceled (which would hide a wire-code mismatch).
	wire := `{"version":"1.16.0","kind":"response","requestId":"` + request.RequestID + `","ok":false,"error":{"code":"UI_CANCELED","operation":"show","windowId":"manager","message":"managed Show revoked before native commit"}}` + "\n"
	d.readFrames(strings.NewReader(wire))
	err := <-done
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != "UI_CANCELED" || uiErr.Cause != nil || uiErr.Operation != "show" || uiErr.WindowID != "manager" {
		t.Fatalf("wire cancellation changed: %+v", err)
	}
}
