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

func TestWindowsChromeRequiresGrantAndHostSupport(t *testing.T) {
	for _, mode := range []string{"windows-chrome", "windows-trusted"} {
		t.Run(mode, func(t *testing.T) {
			driver := newFailureProcessDriver(mode)
			driver.opts.Platform = "windows"
			defer driver.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			session, err := NewSession("chrome", t.TempDir(), driver, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer session.Close(ctx)
			if driver.Capabilities(ctx).Window["dynamicChrome"] {
				t.Fatal("chrome support reported before hello")
			}
			probe, err := ProbeCapabilities(ctx, driver)
			if err != nil || probe.Window["dynamicChrome"] != (mode == "windows-chrome") {
				t.Fatalf("unexpected chrome negotiation: %+v, %v", probe, err)
			}
			initial := "system"
			if mode == "windows-trusted" {
				initial = ""
			} // Legacy hosts omit frame metadata.
			ready := Bounds{X: 10, Y: 20, Width: 880, Height: 340}
			small := Bounds{Width: 304, Height: 54}
			// The real console exceeds 64 KiB after wire encoding.
			spec := WindowSpec{ID: "other", Kind: "normal", AppOwned: true, AppCloseBehavior: "hide", Bounds: ready, Trusted: &TrustedContent{HTML: strings.Repeat("<p>test</p>", 6500)}}
			for _, grant := range []bool{false, true} {
				if grant {
					spec.ID, spec.AllowChromeChange = "main", true
				}
				w, err := session.Create(ctx, spec)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := w.SetAlwaysOnTop(ctx, true); err != nil {
					t.Fatal(err)
				}
				old, err := w.SetBounds(ctx, small)
				if err != nil || old.Chrome != initial {
					t.Fatalf("size triggered chrome change: %+v, %v", old, err)
				}
				if _, err := w.SetAlwaysOnTop(ctx, false); err != nil {
					t.Fatal(err)
				}
				wide := Bounds{Width: 417, Height: 63}
				bar, err := w.SetBoundsWithChrome(ctx, wide, "none")
				if !grant || mode == "windows-trusted" {
					var e *Error
					if !errors.As(err, &e) || e.Code != CodeUnsupportedCapability {
						t.Fatalf("expected denial, got %v", err)
					}
					if after, err := w.State(ctx); err != nil || after.Chrome != initial || after.Bounds != small {
						t.Fatalf("rejected update mutated state: %+v, %v", after, err)
					}
					continue
				}
				if err != nil || bar.Chrome != "none" || bar.Bounds != wide || old.NativeWindowID != bar.NativeWindowID {
					t.Fatalf("explicit compact: %+v, %v", bar, err)
				}
				if resized, err := w.SetBounds(ctx, ready); err != nil || resized.Chrome != "none" {
					t.Fatalf("resize changed chrome: %+v, %v", resized, err)
				}
				if restored, err := w.SetBoundsWithChrome(ctx, small, "system"); err != nil || restored.Chrome != "system" || restored.Bounds != small {
					t.Fatalf("restore: %+v, %v", restored, err)
				}
			}
		})
	}
}
