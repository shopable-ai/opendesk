package automation

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"opendesk/pkg/appshell"
	"opendesk/pkg/customui"
)

func TestCustomUIInternalAppWindowHiddenDispatchesPublicHide(t *testing.T) {
	runtime := goja.New()
	u := &CustomUIRuntime{runtime: runtime, queue: customui.NewEventQueue(8), listeners: map[uint64]customUIListener{}}
	if err := runtime.Set("subscribe", func(call goja.FunctionCall) goja.Value {
		return u.addListener(call.Argument(0).String(), "", call.Argument(1).String(), call.Argument(2))
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.RunString(
		`const received = [];
		subscribe("main", "hide", event => received.push([event.type, event.reason, event.windowId, event.sessionId, event.sequence, event.timestamp]));
		subscribe("other", "hide", () => received.push("wrong window"));
		subscribe("main", "close", () => received.push("close"));
		subscribe("", "*", event => received.push(event.type));`,
	); err != nil {
		t.Fatal(err)
	}
	if err := u.queue.Push(customui.Event{
		Type: "appWindowHidden", Reason: "user", WindowID: "main", SessionID: "session", Sequence: 7,
		Timestamp: time.Date(2026, time.December, 3, 0, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatal(err)
	}
	u.drainEvents(runtime)
	result, err := runtime.RunString(`JSON.stringify(received)`)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := result.String(), `[["hide","user","main","session",7,"2026-12-03T00:00:00Z"],"hide"]`; got != want {
		t.Fatalf("public events = %s, want %s", got, want)
	}
}

// These tests inject a native-only event into the private owner queue. Public
// JavaScript cannot construct this transport event or the AppOwned marker.
func TestCustomUIInternalAppQuitRoutesSecondaryWindowAndNeverReachesListeners(t *testing.T) {
	for _, appMode := range []bool{false, true} {
		t.Run(map[bool]string{false: "script", true: "app"}[appMode], func(t *testing.T) {
			runtime := goja.New()
			delivered := []string{}
			callback, _ := goja.AssertFunction(runtime.ToValue(func(call goja.FunctionCall) goja.Value {
				delivered = append(delivered, call.Argument(0).ToObject(runtime).Get("type").String())
				return goja.Undefined()
			}))
			u := &CustomUIRuntime{runtime: runtime, queue: customui.NewEventQueue(8), listeners: map[uint64]customUIListener{1: {event: "*", callback: callback}}}
			quitCount := 0
			var shell *appshell.Shell
			if appMode {
				var err error
				shell, err = appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: "com.example.quit-test", Entry: "main.js", Window: appshell.WindowManifest{MainID: "main", CloseBehavior: "hide"}, Tray: appshell.TrayManifest{Enabled: true, PrimaryAction: appshell.ActionOpen, Icons: appshell.TrayIcons{MacOS: "tray.png", Windows: "tray.ico"}}}, nil)
				if err != nil {
					t.Fatal(err)
				}
				shell.SetQuitHook(func() { quitCount++ })
				u.appShell = &AppShellRuntime{shell: shell}
			}
			// Hide-on-close remains in force even for an app main window.
			if err := u.queue.Push(customui.Event{WindowID: "main", Type: "close", Reason: "user"}); err != nil {
				t.Fatal(err)
			}
			u.drainEvents(runtime)
			if appMode && (quitCount != 0 || shell.State() != appshell.StateRunning) {
				t.Fatal("hide-on-close requested quit")
			}
			for _, event := range []customui.Event{{WindowID: "secondary", Type: "appQuit"}, {WindowID: "secondary", Type: "appQuit"}, {WindowID: "secondary", Type: "resize"}} {
				if err := u.queue.Push(event); err != nil {
					t.Fatal(err)
				}
			}
			u.drainEvents(runtime)
			if len(delivered) != 2 || delivered[0] != "close" || delivered[1] != "resize" {
				t.Fatalf("public events = %v", delivered)
			}
			if appMode && (quitCount != 1 || shell.State() != appshell.StateQuitting) {
				t.Fatalf("secondary quit did not reach owner exactly once: count=%d state=%s", quitCount, shell.State())
			}
			if !appMode && quitCount != 0 {
				t.Fatal("script runtime requested App Mode quit")
			}
		})
	}
}

func TestCustomUIInternalAppOwnershipAppliesToAuxiliariesWithoutMainClosePolicy(t *testing.T) {
	shell, err := appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: "com.example.owner-test", Entry: "main.js", Window: appshell.WindowManifest{MainID: "main", CloseBehavior: "hide"}, Tray: appshell.TrayManifest{Enabled: true, PrimaryAction: appshell.ActionOpen, Icons: appshell.TrayIcons{MacOS: "tray.png", Windows: "tray.ico"}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, appMode := range []bool{false, true} {
		u := &CustomUIRuntime{}
		if appMode {
			u.appShell = &AppShellRuntime{shell: shell}
		}
		for _, id := range []string{"main", "recorder", "toolbar", "trusted", "notification", "dialog"} {
			spec := u.appWindowSpec(customui.WindowSpec{ID: id})
			if spec.AppOwned != appMode {
				t.Fatalf("%s appMode=%v AppOwned=%v", id, appMode, spec.AppOwned)
			}
			wantClose := ""
			if appMode && id == "main" {
				wantClose = "hide"
			}
			if spec.AppCloseBehavior != wantClose {
				t.Fatalf("%s close behavior=%q want=%q", id, spec.AppCloseBehavior, wantClose)
			}
		}
	}
}

func TestPromptShortcutsSecondInstanceLeavesWindowPresentationToScript(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("macOS linked Prompt Shortcuts menu")
	}
	for _, source := range []string{"second-instance", "dock-reopen"} {
		for _, packageID := range []string{"com.opendesk.prompt-shortcuts.dev", "com.example.standard-app"} {
			t.Run(source+"/"+packageID, func(t *testing.T) {
				shell, err := appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: packageID, Entry: "main.js", SingleInstance: true, Window: appshell.WindowManifest{MainID: "main", CloseBehavior: "quit"}}, nil)
				if err != nil {
					t.Fatal(err)
				}
				rt := goja.New()
				bridge := &AppShellRuntime{shell: shell, queue: []appshell.ActionEvent{{ID: appshell.ActionOpen, Source: source}}}
				bridge.drain(rt)
				if want := packageID != "com.opendesk.prompt-shortcuts.dev"; bridge.openPending != want {
					t.Fatalf("automatic main window open pending = %v, want %v", bridge.openPending, want)
				}
			})
		}
	}
}

func TestVoiceInputReceiverWindowOwnership(t *testing.T) {
	const mainWindowID = "voice-input-receiver-main"
	for _, packageID := range []string{voiceInputReceiverPackageID, "com.example.receiver-window-test"} {
		t.Run(packageID, func(t *testing.T) {
			receiver := packageID == voiceInputReceiverPackageID
			shell, err := appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: packageID, Entry: "main.js", SingleInstance: true, Window: appshell.WindowManifest{MainID: mainWindowID, CloseBehavior: "hide"}}, nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := shell.ActivateObserved("second-instance", 1796400000000); err != nil {
				t.Fatal(err)
			}
			loop := eventloop.NewEventLoop(eventloop.EnableConsole(false))
			loop.Start()
			defer loop.Terminate()
			run := func(fn func(*goja.Runtime) error) {
				t.Helper()
				done := make(chan error, 1)
				if !loop.RunOnLoop(func(runtime *goja.Runtime) { done <- fn(runtime) }) {
					t.Fatal("could not queue owner-loop work")
				}
				select {
				case err := <-done:
					if err != nil {
						t.Fatal(err)
					}
				case <-time.After(5 * time.Second):
					t.Fatal("owner loop stalled")
				}
			}
			u := &CustomUIRuntime{loop: loop, queue: customui.NewEventQueue(8)}
			var bridge *AppShellRuntime
			run(func(runtime *goja.Runtime) error {
				var err error
				bridge, err = registerAppShell(runtime, InitJSOptions{AppShell: shell, Context: t.Context(), EventLoop: loop}, u)
				return err
			})
			if err := shell.ActivateObserved("tray-primary", 1796400000001); err != nil {
				t.Fatal(err)
			}
			run(func(runtime *goja.Runtime) error {
				if bridge.openPending == receiver {
					return fmt.Errorf("early open fallback pending = %v for %s", bridge.openPending, packageID)
				}
				for id, want := range map[string]string{mainWindowID: "hide", voiceInputReceiverWorkflowWindowID: map[bool]string{true: "hide"}[receiver], "other": ""} {
					spec := u.appWindowSpec(customui.WindowSpec{ID: id})
					if spec.AppCloseBehavior != want {
						return fmt.Errorf("%s close behavior = %q, want %q", id, spec.AppCloseBehavior, want)
					}
				}
				_, err := runtime.RunString(
					`const actions = [];
					automation.app.onAction(event => actions.push(event.id + "@" + event.source +
					  (event.observedAtMs === undefined ? "" : "@" + event.observedAtMs)));`,
				)
				return err
			})
			run(func(runtime *goja.Runtime) error {
				observed := time.UnixMilli(1796400000123)
				for _, event := range []customui.Event{
					{Type: "appWindowHidden", Reason: "user", WindowID: mainWindowID},
					{Type: "appWindowHidden", Reason: "user", WindowID: voiceInputReceiverWorkflowWindowID, Timestamp: observed},
					{Type: "appWindowHidden", Reason: "programmatic", WindowID: mainWindowID, Timestamp: observed},
					{Type: "appWindowHidden", Reason: "user", WindowID: mainWindowID, Timestamp: observed},
				} {
					u.enqueueEvent(event)
				}
				if err := shell.ActivateObserved("finder-reopen", 1796400000124); err != nil {
					return err
				}
				u.enqueueEvent(customui.Event{Type: "appWindowHidden", Reason: "user", WindowID: mainWindowID, Timestamp: observed.Add(-time.Second)})
				if err := shell.ActivateObserved("second-instance", 1796400000122); err != nil {
					return err
				}
				return nil
			})
			run(func(runtime *goja.Runtime) error {
				want := `["opendesk.open@finder-reopen","opendesk.open@second-instance"]`
				if receiver {
					want = `["opendesk.open@second-instance@1796400000000","opendesk.open@tray-primary@1796400000001","voice-pairing.window-hidden@window-close@1796400000123","opendesk.open@finder-reopen@1796400000124","voice-pairing.window-hidden@window-close@1796399999123","opendesk.open@second-instance@1796400000122"]`
				}
				result, err := runtime.RunString(`JSON.stringify(actions)`)
				if err != nil {
					return err
				}
				if result.String() != want || bridge.openPending == receiver {
					return fmt.Errorf("actions = %s, want %s; fallback pending = %v", result.String(), want, bridge.openPending)
				}
				return nil
			})
		})
	}
}

// This private seam checks only error conversion, without invoking the public
// JavaScript API, a session, or a native UI host.
func TestCustomUIInternalErrorConversion(t *testing.T) {
	primaryCause := errors.New("native failure")
	cleanup := &customui.Error{Code: customui.CodeDriverFailure, Operation: "cleanup", WindowID: "cleanup-window", TargetID: "cleanup-target", Capability: "cleanup", Message: "cleanup failed"}
	for _, tc := range []struct {
		name   string
		code   string
		window string
		joined bool
	}{
		{"single", customui.CodeDriverFailure, "original-window", false},
		{"joined", customui.CodeDriverFailure, "original-window", true},
		{"joined-fallback-window", customui.CodeDriverFailure, "", true},
		{"canceled", customui.CodeCanceled, "", false},
		{"joined-canceled", customui.CodeCanceled, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cause := primaryCause
			if tc.code == customui.CodeCanceled {
				cause = context.Canceled
			}
			primary := &customui.Error{Code: tc.code, Operation: "native", WindowID: tc.window, TargetID: "target", Capability: "ui", Message: "primary failed", Cause: cause}
			var input error = primary
			if tc.joined {
				input = fmt.Errorf("outer context: %w", errors.Join(primary, cleanup))
			}
			converted := customUIOperationError(input, "closeAll", "fallback-window")
			for _, original := range []error{input, primary, cause} {
				if !errors.Is(converted, original) {
					t.Errorf("lost original error %q in %q", original, converted)
				}
			}
			if tc.joined {
				if !errors.Is(converted, cleanup) || !strings.Contains(converted.Error(), "cleanup failed") || !strings.Contains(converted.Error(), "outer context") {
					t.Errorf("lost joined cleanup or context: %v", converted)
				}
			}
			wantWindow := tc.window
			if wantWindow == "" {
				wantWindow = "fallback-window"
			}
			var structured *customui.Error
			if !errors.As(converted, &structured) || structured.Code != tc.code || structured.Operation != "closeAll" || structured.WindowID != wantWindow || structured.TargetID != "target" || structured.Capability != "ui" {
				t.Fatalf("incorrect structured metadata: %+v", structured)
			}
			runtime := goja.New()
			jsErr := customUIJSError(runtime, converted)
			for key, want := range map[string]string{"code": tc.code, "operation": "closeAll", "windowId": wantWindow, "targetId": "target", "capability": "ui"} {
				if got := jsErr.Get(key).String(); got != want {
					t.Errorf("%s = %q, want %q", key, got, want)
				}
			}
			if got := jsErr.Get("message").String(); got != converted.Error() {
				t.Errorf("message = %q, want %q", got, converted.Error())
			}
			if primary.Operation != "native" || primary.WindowID != tc.window {
				t.Fatal("mutated original error")
			}
			if !tc.joined {
				want := *primary
				want.Operation, want.WindowID = "closeAll", wantWindow
				if converted.Error() != want.Error() {
					t.Errorf("single error message changed: %q", converted)
				}
			}
		})
	}
	plain := errors.New("plain error")
	for _, input := range []error{nil, plain, context.Canceled, errors.Join(plain, context.Canceled)} {
		if got := customUIOperationError(input, "closeAll", "window"); got != input {
			t.Errorf("unstructured error changed: %v", got)
		}
	}
}

func TestCustomUIInternalMainWindowCloseUsesGuardAndIgnoresAuxiliary(t *testing.T) {
	for _, policy := range []string{"quit", "hide"} {
		t.Run(policy, func(t *testing.T) {
			shell, err := appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: "com.example.close-guard", Entry: "main.js", SingleInstance: true, Window: appshell.WindowManifest{MainID: "main", CloseBehavior: policy}}, nil)
			if err != nil {
				t.Fatal(err)
			}
			var events []appshell.ActionEvent
			if err := shell.BindActionSink(func(event appshell.ActionEvent) error { events = append(events, event); return nil }); err != nil {
				t.Fatal(err)
			}
			shell.SetUserQuitGuard(true)
			runtime := goja.New()
			u := &CustomUIRuntime{runtime: runtime, queue: customui.NewEventQueue(8), appShell: &AppShellRuntime{shell: shell}}
			for _, id := range []string{"auxiliary", "main"} {
				if err := u.queue.Push(customui.Event{WindowID: id, Type: "appQuit", Reason: "window-close"}); err != nil {
					t.Fatal(err)
				}
			}
			u.drainEvents(runtime)
			if policy == "hide" {
				if len(events) != 0 {
					t.Fatalf("hide policy dispatched quit: %v", events)
				}
			} else if len(events) != 1 || events[0].ID != appshell.ActionUserQuitRequested || events[0].Source != "window-close" {
				t.Fatalf("wanted exactly one guarded main close, got %v", events)
			}
			if shell.State() != appshell.StateRunning {
				t.Fatal("host closed before the app authorized quit")
			}
		})
	}
}

func TestRecorderTransportOwnership(t *testing.T) {
	html, err := os.ReadFile("../apps/screen-recorder/native-console.html")
	if err != nil {
		t.Fatal(err)
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(html))
	for _, id := range []string{"com.opendesk.screen-recorder", "com.opendesk.screen-recorder.review", "com.example.other", ""} {
		u := &CustomUIRuntime{}
		if id != "" {
			shell, err := appshell.New(appshell.Manifest{SchemaVersion: 1, Version: "1.0.0", ID: id, Entry: "native-app.js", SingleInstance: true,
				Window: appshell.WindowManifest{MainID: "screenRecorder", CloseBehavior: "hide"}}, nil)
			if err != nil {
				t.Fatal(err)
			}
			u.appShell = &AppShellRuntime{shell: shell}
		}
		for _, window := range []string{"screenRecorder", "recorderForm-1"} {
			for _, hash := range []string{digest, strings.Repeat("0", 64)} {
				spec := u.appWindowSpec(customui.WindowSpec{ID: window, Kind: "normal", Chrome: "system"})
				if spec.AllowChromeChange {
					t.Fatal("ordinary window received a grant")
				}
				want := id != "" && id != "com.example.other" && window == "screenRecorder" && hash == digest
				if got := u.allowTrustedChrome(spec, hash); got != want {
					t.Fatalf("%s/%s chrome grant = %t, want %t", id, window, got, want)
				}
				spec.Kind = "floating"
				if u.allowTrustedChrome(spec, hash) {
					t.Fatal("floating window received a grant")
				}
			}
		}
	}
}
