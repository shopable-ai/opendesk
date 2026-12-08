package customui

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestWindowsTrustedCapabilityNegotiation(t *testing.T) {
	for _, tc := range []struct {
		mode, reason string
		supported    bool
	}{
		{mode: "windows-trusted", supported: true},
		{mode: "windows-legacy", reason: "does not advertise trustedWindow"},
		{mode: "windows-no-webview2", reason: "WebView2 Runtime is missing"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			driver := newFailureProcessDriver(tc.mode)
			driver.opts.Platform = "windows"
			t.Cleanup(func() { _ = driver.Close() })
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			scoped := NewSessionScopedDriverForSession(driver, "test")
			if scoped.Capabilities(ctx).Window["trustedWindow"] || driver.ResourceCounts().HostProcesses != 0 {
				t.Fatal("snapshot claimed support or started the host before negotiation")
			}
			probed, err := ProbeCapabilities(ctx, scoped)
			if err != nil || probed.Window["trustedWindow"] != tc.supported || scoped.Capabilities(ctx).Window["trustedWindow"] != tc.supported {
				t.Fatalf("probe = %+v, %v", probed, err)
			}
			ordinary, err := scoped.Create(ctx, "test", testWindowSpec("ordinary"), nil)
			if err != nil || ordinary == nil {
				t.Fatalf("ordinary create after hello: %v", err)
			}
			spec := WindowSpec{ID: "trusted", Kind: "normal", Chrome: "system", Bounds: Bounds{Width: 320, Height: 240}, Trusted: &TrustedContent{HTML: "<p>trusted</p>"}}
			trusted, err := scoped.Create(ctx, "test", spec, nil)
			if tc.supported {
				if err != nil || trusted == nil {
					t.Fatalf("negotiated trusted create: %v", err)
				}
				return
			}
			var uiErr *Error
			if trusted != nil || !errors.As(err, &uiErr) || uiErr.Code != CodeUnsupportedCapability || uiErr.Capability != "trustedWindow" || !strings.Contains(err.Error(), tc.reason) || driver.ResourceCounts().Sinks != 1 {
				t.Fatalf("legacy/missing capability rejection = %v, %v, resources=%+v", trusted, err, driver.ResourceCounts())
			}
		})
	}
}

func TestWindowsTrustedCreateOnDemandRoutesSameIDBySession(t *testing.T) {
	driver := newFailureProcessDriver("windows-trusted")
	driver.opts.Platform = "windows"
	t.Cleanup(func() { _ = driver.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	// The wire frame must exceed the legacy 8 MiB limit while still leaving
	// ample time for a race-instrumented protocol peer to parse the JSON.
	const escapedDocumentBytes = (8 << 20) / 6
	spec := WindowSpec{ID: "panel", Kind: "normal", Bounds: Bounds{Width: 320, Height: 240}, Trusted: &TrustedContent{HTML: strings.Repeat("\x00", escapedDocumentBytes+1)}}
	eventsA, eventsB := make(chan Event, 2), make(chan Event, 2)
	a, err := driver.Create(ctx, "a", spec, func(event Event) { eventsA <- event })
	if err != nil {
		t.Fatalf("on-demand create with a frame beyond the legacy 8 MiB limit: %v", err)
	}
	spec.Trusted = &TrustedContent{HTML: "second"}
	b, err := driver.Create(ctx, "b", spec, func(event Event) { eventsB <- event })
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		window DriverWindow
		events chan Event
		other  chan Event
		id     string
	}{
		{a, eventsA, eventsB, "a"},
		{b, eventsB, eventsA, "b"},
	} {
		if err := tc.window.(*processWindow).PostMessage(ctx, json.RawMessage("null")); err != nil {
			t.Fatal(err)
		}
		select {
		case event := <-tc.events:
			if event.Value != nil || event.SessionID != tc.id || event.WindowID != "panel" || event.Sequence != 1 {
				t.Fatalf("wrong event: %+v", event)
			}
		case <-ctx.Done():
			t.Fatal("missing trusted message")
		}
		if len(tc.other) != 0 {
			t.Fatal("trusted message reached a different session")
		}
	}
}

func TestWindowsRejectsTrustedMessageForOrdinaryRoute(t *testing.T) {
	driver := newFailureProcessDriver("windows-forged-message")
	driver.opts.Platform = "windows"
	t.Cleanup(func() { _ = driver.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	events := make(chan Event, 1)
	window, err := driver.Create(ctx, "session", testWindowSpec("ordinary"), func(event Event) { events <- event })
	if err != nil {
		t.Fatal(err)
	}
	if _, err := window.State(ctx); err == nil || !strings.Contains(err.Error(), "ordinary window") {
		t.Fatalf("expected transport failure on forged event, got %v", err)
	}
	if len(events) != 0 {
		t.Fatal("ordinary window received a trusted message")
	}
}
