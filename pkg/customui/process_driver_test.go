package customui

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"opendesk/pkg/customui/toolbar"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestProcessDriverWindowsColdStartBudget(t *testing.T) {
	for _, tc := range []struct {
		platform       string
		override, want time.Duration
	}{
		{"windows", 0, 20 * time.Second},
		{"windows", time.Second, time.Second},
		{"darwin", 0, 5 * time.Second},
	} {
		d := NewProcessDriver(ProcessDriverOptions{Platform: tc.platform, StartupTimeout: tc.override})
		if d.opts.StartupTimeout != tc.want {
			t.Fatalf("%s override %s: got %s, want %s", tc.platform, tc.override, d.opts.StartupTimeout, tc.want)
		}
	}
}

func TestProcessDriverRejectsMacSelectOptionsOnWindows(t *testing.T) {
	driver := NewProcessDriver(ProcessDriverOptions{Platform: "windows"})
	control := toolbar.ControlSpec{
		ID: "mode", Kind: toolbar.ItemSelect, Label: "Mode", Width: 160, Revision: 1, Selected: "system",
		Options: []toolbar.OptionSpec{{Value: "system", Label: "System"}, {Value: "mic", Label: "Mic"}},
	}
	for _, option := range []toolbar.OptionSpec{
		{Value: "mic", Label: "Mic", SeparatorBefore: true},
		{Value: "mic", Label: "Mic", Disabled: true},
	} {
		control.Options[1] = option
		spec := testWindowSpec("panel")
		spec.Toolbar = &toolbar.ToolbarSpec{Items: []toolbar.ToolbarItemSpec{toolbar.ControlItem(control)}}
		window, err := driver.Create(context.Background(), "test", spec, nil)
		var uiErr *Error
		if window != nil || !errors.As(err, &uiErr) || uiErr.Code != CodeUnsupportedCapability || uiErr.TargetID != control.ID {
			t.Fatalf("create accepted macOS select option on Windows: window=%v err=%v", window, err)
		}
		existing := &processWindow{driver: driver, id: spec.ID}
		if _, err := existing.ApplyToolbarControl(context.Background(), control); !errors.As(err, &uiErr) || uiErr.Code != CodeUnsupportedCapability {
			t.Fatalf("update accepted macOS select option on Windows: %v", err)
		}
	}
}

func TestUIHostCandidatesContainOnlyCanonicalOpenDeskHost(t *testing.T) {
	platform := "darwin"
	executable := filepath.Join(string(filepath.Separator), "Applications", "OpenDesk.app", "Contents", "MacOS", "opendesk")
	want := []string{
		filepath.Join(filepath.Dir(executable), "..", "Helpers", "OpenDesk UI.app", "Contents", "MacOS", "opendesk-ui-host"),
		filepath.Join(filepath.Dir(executable), "opendesk-ui-host"),
		filepath.Join(filepath.Dir(executable), "..", "Helpers", "opendesk-ui-host"),
	}
	if runtime.GOOS == "windows" {
		platform = "windows"
		executable = filepath.Join(`C:\\`, "Program Files", "OpenDesk", "opendesk.exe")
		want = []string{
			filepath.Join(filepath.Dir(executable), "ui-host", "opendesk-ui-host.exe"),
			filepath.Join(filepath.Dir(executable), "opendesk-ui-host.exe"),
		}
	}
	candidates := uiHostCandidates(executable, platform)
	if len(candidates) != len(want) {
		t.Fatalf("candidates = %#v, want %#v", candidates, want)
	}
	for index := range want {
		if filepath.Clean(candidates[index]) != filepath.Clean(want[index]) {
			t.Fatalf("candidate[%d] = %s, want %s", index, candidates[index], want[index])
		}
		if strings.Contains(strings.ToLower(candidates[index]), "clawdesk") {
			t.Fatalf("legacy ClawDesk host leaked into candidates: %s", candidates[index])
		}
	}
}

func TestResolveUIHostPathDoesNotFallBackToLegacyClawDeskHost(t *testing.T) {
	root := t.TempDir()
	platform := "darwin"
	executable := filepath.Join(root, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	legacy := filepath.Join(root, "OpenDesk.app", "Contents", "Helpers", "clawdesk-ui-host")
	if runtime.GOOS == "windows" {
		platform = "windows"
		executable = filepath.Join(root, "opendesk.exe")
		legacy = filepath.Join(root, "clawdesk-ui-host.exe")
	}
	if err := os.MkdirAll(filepath.Dir(legacy), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(legacy, []byte("legacy host"), 0o700); err != nil {
		t.Fatal(err)
	}
	_, err := resolveUIHostPathForExecutable(executable, platform)
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != CodeHostNotFound {
		t.Fatalf("legacy-only resolution error = %#v", err)
	}
	if strings.Contains(strings.ToLower(err.Error()), "clawdesk-ui-host") {
		t.Fatalf("legacy helper appeared in canonical missing-host diagnostics: %v", err)
	}
	if !strings.Contains(err.Error(), "opendesk-ui-host") {
		t.Fatalf("canonical expected path missing from diagnostic: %v", err)
	}
}

func TestNativeUIProtocolVersionSourcesStayInSync(t *testing.T) {
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve protocol contract test source path")
	}
	base := filepath.Dir(currentFile)
	checks := []struct {
		path   string
		needle string
	}{
		{filepath.Join(base, "machost", "native_darwin.m"), `CDProtocolVersion = @"` + ProtocolVersion + `"`},
		{filepath.Join(base, "winhost", "Program.cs"), `Protocol = "` + ProtocolVersion + `"`},
		{filepath.Join(base, "..", "..", "tests", "custom-ui", "tools", "native-host-smoke.cjs"), `const protocolVersion = '` + ProtocolVersion + `'`},
		{filepath.Join(base, "..", "..", "scripts", "build_windows_ui.ps1"), `$protocolVersion = '` + ProtocolVersion + `'`},
	}
	for _, check := range checks {
		data, err := os.ReadFile(check.path)
		if err != nil {
			t.Fatalf("read %s: %v", check.path, err)
		}
		if !strings.Contains(string(data), check.needle) {
			t.Fatalf("%s does not declare native UI protocol %s", check.path, ProtocolVersion)
		}
	}
}

func TestProcessDriverRoundTripAndEvents(t *testing.T) {
	driver := newHelperProcessDriver()
	defer driver.Close()
	events := make(chan Event, 4)
	session, err := NewSession("process-test", t.TempDir(), driver, func(event Event) { events <- event })
	if err != nil {
		t.Fatal(err)
	}
	window, err := session.Create(context.Background(), testWindowSpec("panel"))
	if err != nil {
		t.Fatal(err)
	}
	state, err := window.Show(context.Background())
	if err != nil || !state.Visible || state.HostPID == 0 || state.NativeWindowID == 0 {
		t.Fatalf("show state = %#v, err = %v", state, err)
	}
	text := "Ready"
	control, err := window.UpdateControl(context.Background(), "status", ControlPatch{Text: &text})
	if err != nil || control.Text != text {
		t.Fatalf("control state = %#v, err = %v", control, err)
	}
	select {
	case event := <-events:
		if event.Type != "click" || event.TargetID != "save" || event.Sequence != 1 {
			t.Fatalf("event = %#v", event)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("native event was not delivered")
	}
	if err := session.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestProcessDriverGlobalNativeSessionLease(t *testing.T) {
	first := newHelperProcessDriver()
	defer first.Close()
	firstSession, _ := NewSession("first-session", t.TempDir(), first, nil)
	if _, err := firstSession.Create(context.Background(), testWindowSpec("first")); err != nil {
		t.Fatal(err)
	}

	second := newHelperProcessDriver()
	defer second.Close()
	secondSession, _ := NewSession("second-session", t.TempDir(), second, nil)
	_, err := secondSession.Create(context.Background(), testWindowSpec("second"))
	if uiErr, ok := err.(*Error); !ok || uiErr.Code != CodeBusy {
		t.Fatalf("second native session error = %#v", err)
	}
}

func TestValidateFileDropEventIsBoundedAndExtensionScoped(t *testing.T) {
	baseDir := t.TempDir()
	flowPath := filepath.Join(baseDir, "example.odflow")
	modulePath := filepath.Join(baseDir, "recipe.mjs")
	scriptPath := filepath.Join(baseDir, "recipe.js")
	unsupportedPath := filepath.Join(baseDir, "notes.txt")

	valid := Event{WindowID: "runner", Type: "fileDrop", Sequence: 1, Paths: []string{flowPath, modulePath}}
	if err := validateFileDropEvent(valid, 0); err != nil {
		t.Fatal(err)
	}
	for name, event := range map[string]Event{
		"relative":    {WindowID: "runner", Type: "fileDrop", Sequence: 1, Paths: []string{"recipe.js"}},
		"unsupported": {WindowID: "runner", Type: "fileDrop", Sequence: 1, Paths: []string{unsupportedPath}},
		"target":      {WindowID: "runner", Type: "fileDrop", TargetID: "button", Sequence: 1, Paths: []string{scriptPath}},
		"empty":       {WindowID: "runner", Type: "fileDrop", Sequence: 1},
		"duplicate":   {WindowID: "runner", Type: "fileDrop", Sequence: 1, Paths: []string{scriptPath, scriptPath}},
	} {
		if err := validateFileDropEvent(event, 0); err == nil {
			t.Fatalf("%s file-drop event unexpectedly accepted", name)
		}
	}
}

func TestProcessDriverResourceCountsAreScopedToSession(t *testing.T) {
	driver := NewProcessDriver(ProcessDriverOptions{Platform: "darwin"})
	driver.sinks["app-session/main"] = &processWindow{}
	driver.sinks["recorder-session/recording-console"] = &processWindow{}

	if counts := driver.ResourceCountsForSession("app-session"); counts.Sinks != 1 {
		t.Fatalf("app session counts = %#v", counts)
	}
	if counts := driver.ResourceCountsForSession("recorder-session"); counts.Sinks != 1 {
		t.Fatalf("recorder session counts = %#v", counts)
	}
	if counts := driver.ResourceCountsForSession("other-session"); counts.Sinks != 0 || counts.HostProcesses != 0 {
		t.Fatalf("unrelated session counts = %#v", counts)
	}
}

func TestProcessDriverFailsFastWhenHostExitsBeforeHello(t *testing.T) {
	driver := newFailureProcessDriver("exit-before-hello")
	defer driver.Close()
	session, _ := NewSession("host-exit", t.TempDir(), driver, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	started := time.Now()
	_, err := session.Create(ctx, testWindowSpec("panel"))
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != CodeDriverFailure || uiErr.WindowID != "panel" {
		t.Fatalf("host exit error = %#v", err)
	}
	if time.Since(started) >= time.Second {
		t.Fatalf("host exit waited for startup timeout: %v", time.Since(started))
	}
}

func TestProcessDriverTreatsStdoutPollutionAsFatal(t *testing.T) {
	driver := newFailureProcessDriver("invalid-json")
	defer driver.Close()
	session, _ := NewSession("stdout-pollution", t.TempDir(), driver, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err := session.Create(ctx, testWindowSpec("panel"))
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != CodeDriverFailure || uiErr.Operation != "readHost" {
		t.Fatalf("stdout pollution error = %#v", err)
	}
	if !strings.Contains(err.Error(), "invalid character") {
		t.Fatalf("stdout pollution parser diagnostic was lost: %#v", uiErr)
	}
}

func TestProtocolFailurePreservesTransportCause(t *testing.T) {
	frame := protocolFailure(&Error{
		Code: CodeDriverFailure, Message: "native UI host emitted invalid JSON",
		Operation: "readHost", Cause: errors.New("invalid character after top-level value"),
	})
	if frame == nil || !strings.Contains(frame.Message, "invalid character after top-level value") {
		t.Fatalf("protocol failure = %#v", frame)
	}
}

func TestProtocolEventAcceptsEscapedRFC3339Offset(t *testing.T) {
	var frame protocolFrame
	err := json.Unmarshal([]byte(`{"version":"1.14.0","kind":"event","event":{"sessionId":"portable","windowId":"panel","type":"close","sequence":1,"timestamp":"2026-09-11T11:41:03.7059140\u002B00:00","reason":"script"}}`), &frame)
	if err != nil {
		t.Fatal(err)
	}
	if frame.Event == nil || frame.Event.Timestamp.IsZero() || frame.Event.Timestamp.UTC().Format(time.RFC3339Nano) != "2026-09-11T11:41:03.705914Z" {
		t.Fatalf("event = %#v", frame.Event)
	}
}

func TestHostMeasurementEventRequiresDeclaredTargetAndFields(t *testing.T) {
	controls := map[string]struct{}{"preview": {}}
	valid := Event{WindowID: "measurement", TargetID: "preview", Type: "measurement.pointerup", Sequence: 1, Fields: map[string]any{"u": 0.25, "v": 0.75}}
	if err := validateHostEvent(valid, controls, 0); err != nil {
		t.Fatal(err)
	}
	missingFields := valid
	missingFields.Sequence = 2
	missingFields.Fields = nil
	if err := validateHostEvent(missingFields, controls, 1); err == nil {
		t.Fatal("measurement event without fields was accepted")
	}
	unknown := valid
	unknown.Sequence = 2
	unknown.TargetID = "other"
	if err := validateHostEvent(unknown, controls, 1); err == nil {
		t.Fatal("measurement event for an undeclared target was accepted")
	}
}

func TestResolveUIHostPathRejectsMissingAndNonExecutableOverride(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing")
	nonExecutable := filepath.Join(t.TempDir(), "not-executable")
	if err := os.WriteFile(nonExecutable, []byte("host"), 0o600); err != nil {
		t.Fatal(err)
	}
	paths := []string{missing}
	if runtime.GOOS != "windows" {
		paths = append(paths, nonExecutable)
	}
	for _, path := range paths {
		_, err := resolveUIHostPath(path)
		var uiErr *Error
		if !errors.As(err, &uiErr) || uiErr.Code != CodeHostNotFound {
			t.Fatalf("path %q error = %#v", path, err)
		}
	}
}

func TestProcessDriverMissingHostCleanupIsIdempotent(t *testing.T) {
	driver := NewProcessDriver(ProcessDriverOptions{HostPath: filepath.Join(t.TempDir(), "missing")})
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	err := driver.ensureStarted(ctx)
	var uiErr *Error
	if !errors.As(err, &uiErr) || uiErr.Code != CodeHostNotFound {
		t.Fatalf("start error = %#v", err)
	}
	if err := driver.CloseSession(ctx, "missing-host"); err != nil {
		t.Fatalf("CloseSession after missing host = %v", err)
	}
	if err := driver.Close(); err != nil {
		t.Fatalf("Close after missing host = %v", err)
	}
}

func TestProcessDriverUnsupportedPlatformsAreExplicit(t *testing.T) {
	for _, platform := range []string{"linux", "freebsd"} {
		t.Run(platform, func(t *testing.T) {
			driver := NewProcessDriver(ProcessDriverOptions{Platform: platform})
			capabilities := driver.Capabilities(context.Background())
			if capabilities.Available || capabilities.Platform != platform || capabilities.Reason == "" {
				t.Fatalf("capabilities = %#v", capabilities)
			}
			_, err := driver.Create(context.Background(), "cross-platform", testWindowSpec("panel"), nil)
			var uiErr *Error
			if !errors.As(err, &uiErr) || uiErr.Code != CodeUnsupportedPlatform || uiErr.Operation != "createWindow" || uiErr.WindowID != "panel" || uiErr.Capability != "ui" {
				t.Fatalf("Create() error = %#v", err)
			}
			if counts := driver.ResourceCounts(); counts.HostProcesses != 0 || counts.Sinks != 0 {
				t.Fatalf("unsupported platform created resources: %#v", counts)
			}
		})
	}
}

func TestProcessDriverWindowsCapabilitiesAreAvailableWithHostCommand(t *testing.T) {
	driver := NewProcessDriver(ProcessDriverOptions{
		Platform: "windows",
		Command: func(string) *exec.Cmd {
			return exec.Command(os.Args[0], "-test.run=TestProcessDriverHelper")
		},
	})
	capabilities := driver.Capabilities(context.Background())
	if !capabilities.Available || capabilities.Platform != "windows" || capabilities.Driver != "native-process" || capabilities.Reason != "" || !capabilities.Window["notify"] {
		t.Fatalf("capabilities = %#v", capabilities)
	}
}

func TestValidateHostEventRejectsReplayAndUnknownTargets(t *testing.T) {
	controls := map[string]struct{}{"save": {}}
	valid := Event{SessionID: "session", WindowID: "panel", TargetID: "save", Type: "click", Sequence: 2, Timestamp: time.Now().UTC()}
	if err := validateHostEvent(valid, controls, 1); err != nil {
		t.Fatalf("valid event rejected: %v", err)
	}
	for _, event := range []Event{
		{SessionID: "session", WindowID: "panel", TargetID: "save", Type: "click", Sequence: 2},
		{SessionID: "session", WindowID: "panel", TargetID: "missing", Type: "click", Sequence: 3},
	} {
		err := validateHostEvent(event, controls, 2)
		var uiErr *Error
		if !errors.As(err, &uiErr) || uiErr.Code != CodeDriverFailure || uiErr.Operation != "readHostEvent" {
			t.Fatalf("event %#v error = %#v", event, err)
		}
	}
}

func TestProcessDriverHelper(t *testing.T) {
	if os.Getenv("GO_WANT_CUSTOM_UI_HELPER") != "1" {
		return
	}
	switch os.Getenv("CUSTOM_UI_HELPER_MODE") {
	case "exit-before-hello":
		return
	case "invalid-json":
		fmt.Fprintln(os.Stdout, "host diagnostic incorrectly written to stdout")
		return
	}
	helperUIHost()
	os.Exit(0)
}

func newFailureProcessDriver(mode string) *ProcessDriver {
	return NewProcessDriver(ProcessDriverOptions{
		StartupTimeout: 2 * time.Second,
		Command: func(string) *exec.Cmd {
			command := exec.Command(os.Args[0], "-test.run=TestProcessDriverHelper")
			command.Env = append(os.Environ(), "GO_WANT_CUSTOM_UI_HELPER=1", "CUSTOM_UI_HELPER_MODE="+mode)
			return command
		},
	})
}

func newHelperProcessDriver() *ProcessDriver {
	return NewProcessDriver(ProcessDriverOptions{
		StartupTimeout: 2 * time.Second,
		Command: func(string) *exec.Cmd {
			command := exec.Command(os.Args[0], "-test.run=TestProcessDriverHelper")
			command.Env = append(os.Environ(), "GO_WANT_CUSTOM_UI_HELPER=1")
			return command
		},
	})
}

func TestProcessDriverConcealsAfterMissingShowResponse(t *testing.T) {
	driver := newFailureProcessDriver("drop-show-response")
	t.Cleanup(func() { _ = driver.Close() })
	session, err := NewSession("show-recovery", t.TempDir(), driver, nil)
	if err != nil {
		t.Fatal(err)
	}
	window, err := session.Create(context.Background(), testWindowSpec("panel"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if _, err := window.Show(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Show() = %v, want a missing native acknowledgment", err)
	}
	ctx, cancelHide := context.WithTimeout(context.Background(), time.Second)
	defer cancelHide()
	state, err := window.Hide(ctx)
	if err != nil || state.Visible || state.OnScreen || state.Revision != 3 {
		t.Fatalf("Hide after delivered show = %#v, %v", state, err)
	}
	expired, expire := context.WithCancel(context.Background())
	expire()
	if _, err := window.Show(expired); !errors.Is(err, context.Canceled) {
		t.Fatalf("expired Show() = %v, want cancellation before dispatch", err)
	}
	state, err = window.State(ctx)
	if err != nil || state.Visible || state.OnScreen || state.Revision != 3 {
		t.Fatalf("expired show altered hidden native state: %#v, %v", state, err)
	}
}

func TestProcessDriverClosesDeliveredCreateWithMissingResponse(t *testing.T) {
	driver := newFailureProcessDriver("drop-create-response")
	t.Cleanup(func() { _ = driver.Close() })
	ctx := context.Background()
	session, err := NewSession("create-recovery", t.TempDir(), driver, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := session.Create(ctx, testWindowSpec("warmup")); err != nil {
		t.Fatal(err)
	}
	spec := testWindowSpec("panel")
	createCtx, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancel()
	if window, err := session.Create(createCtx, spec); window != nil || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Create() = %v, %v, want timed-out create with confirmed cleanup", window, err)
	}
	if _, exists := session.Window(spec.ID); exists || driver.ResourceCounts().Sinks != 1 {
		t.Fatalf("create cleanup retained registry or sink: %#v", driver.ResourceCounts())
	}
	if _, err := session.Create(ctx, spec); err != nil {
		t.Fatalf("recreate after confirmed native close: %v", err)
	}
}

func TestProcessDriverTrustedShowFocusConfirmation(t *testing.T) {
	for _, mode := range []string{"confirm-show-focus", "legacy-show-focus"} {
		t.Run(mode, func(t *testing.T) {
			driver := newFailureProcessDriver(mode)
			driver.opts.Platform = "darwin"
			t.Cleanup(func() { _ = driver.Close() })
			ctx := context.Background()
			session, err := NewSession("show-focus", t.TempDir(), driver, nil)
			if err != nil {
				t.Fatal(err)
			}
			spec := WindowSpec{ID: "panel", Kind: "floating", Chrome: "none", Bounds: Bounds{Width: 580, Height: 244},
				Trusted: &TrustedContent{HTML: "<div></div>"}}
			window, err := session.Create(ctx, spec)
			if err != nil {
				t.Fatal(err)
			}
			if state, err := window.Show(ctx); err != nil || !state.Visible {
				t.Fatalf("plain show: %+v, %v", state, err)
			}
			state, err := window.ShowFocused(ctx)
			if mode == "legacy-show-focus" {
				var uiErr *Error
				if !errors.As(err, &uiErr) || uiErr.Code != CodeDriverFailure || uiErr.Capability != "focus" {
					t.Fatalf("unconfirmed focus: %v", err)
				}
			} else if err != nil || !state.Visible {
				t.Fatalf("confirmed focus: %+v, %v", state, err)
			}
		})
	}
}

func TestProcessDriverTrustedSendTimeoutReleasesWindow(t *testing.T) {
	driver := NewProcessDriver(ProcessDriverOptions{
		Platform: "darwin", StartupTimeout: 2 * time.Second,
		Command: func(string) *exec.Cmd {
			command := exec.Command(os.Args[0], "-test.run=TestProcessDriverHelper")
			command.Env = append(os.Environ(), "GO_WANT_CUSTOM_UI_HELPER=1", "CUSTOM_UI_HELPER_MODE=drop-post-message-response")
			return command
		},
	})
	t.Cleanup(func() { _ = driver.Close() })
	ctx := context.Background()
	session, err := NewSession("manager-recovery", t.TempDir(), driver, nil)
	if err != nil {
		t.Fatal(err)
	}
	spec := testWindowSpec("manager")
	spec.Content = ContentSpec{}
	spec.Controls = nil
	spec.Trusted = &TrustedContent{HTML: "<!doctype html><title>Fixture</title>"}
	window, err := session.Create(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	sendCtx, cancelSend := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancelSend()
	if err := window.PostMessage(sendCtx, json.RawMessage("{}")); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("PostMessage() = %v, want a missing native acknowledgment", err)
	}
	refreshCtx, cancelRefresh := context.WithTimeout(ctx, time.Second)
	defer cancelRefresh()
	if err := window.PostMessage(refreshCtx, json.RawMessage("{}")); err != nil {
		t.Fatalf("same-window refresh: %v", err)
	}
	state, err := window.State(refreshCtx)
	if err != nil || state.NativeWindowID != 99 || state.Revision != 3 {
		t.Fatalf("original window after two delivered messages = %#v, %v", state, err)
	}
}

func TestProcessDriverOrderedCreateRejectionPreservesOtherWindows(t *testing.T) {
	driver := newFailureProcessDriver("reject-registered-create")
	t.Cleanup(func() { _ = driver.Close() })
	events := make(chan Event, 1)
	session, _ := NewSession("create-rejection", t.TempDir(), driver, func(event Event) { events <- event })
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	other, err := session.Create(ctx, testWindowSpec("other"))
	if err != nil {
		t.Fatal(err)
	}
	spec := testWindowSpec("panel")
	if window, err := session.Create(ctx, spec); window != nil || err == nil || !strings.Contains(err.Error(), "document rejected") {
		t.Fatalf("Create() = %v, %v", window, err)
	}
	select {
	case event := <-events:
		if event.Type != "close" || event.WindowID != spec.ID {
			t.Fatalf("unexpected terminal event: %#v", event)
		}
	default:
		t.Fatal("registered create failed before terminal close")
	}
	if _, exists := session.Window(spec.ID); exists || driver.ResourceCounts().Sinks != 1 {
		t.Fatalf("create rejection retained registry or sink: %#v", driver.ResourceCounts())
	}
	if _, err := session.Create(ctx, spec); err != nil {
		t.Fatalf("same-ID retry: %v", err)
	}
	if state, err := other.State(ctx); err != nil || state.NativeWindowID == 0 {
		t.Fatalf("other window after rejection: %#v, %v", state, err)
	}
}

func TestProcessDriverQueuedDeadlineAndSameWindowRecovery(t *testing.T) {
	driver := newFailureProcessDriver("drop-set-bounds-response")
	t.Cleanup(func() { _ = driver.Close() })
	events := make(chan Event, 1)
	session, _ := NewSession("bounds-recovery", t.TempDir(), driver, func(event Event) { events <- event })
	window, err := session.Create(context.Background(), testWindowSpec("panel"))
	if err != nil {
		t.Fatal(err)
	}
	moveCtx, cancelMove := context.WithCancel(context.Background())
	defer cancelMove()
	moveDone := make(chan error, 1)
	go func() {
		_, err := window.SetBounds(moveCtx, Bounds{X: 12, Y: 24, Width: 60, Height: 160})
		moveDone <- err
	}()
	select {
	case <-events:
	case <-time.After(2 * time.Second):
		t.Fatal("host did not apply the original move")
	}
	queuedClose := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Millisecond)
		defer cancel()
		_, err := window.Close(ctx)
		queuedClose <- err
	}()
	select {
	case err := <-queuedClose:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("queued close returned %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("queued close remained blocked on the missing move response")
	}
	cancelMove()
	if err := <-moveDone; !errors.Is(err, context.Canceled) {
		t.Fatalf("move returned %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	state, err := window.State(ctx)
	if err != nil || state.NativeWindowID != 99 || state.Bounds.X != 12 || state.Revision != 2 {
		t.Fatalf("same window state following the expired close: %#v, %v", state, err)
	}
	if state, err := window.Hide(ctx); err != nil || state.Revision != 3 {
		t.Fatalf("same window hide: %#v, %v", state, err)
	}
	if state, err := window.Close(ctx); err != nil || state.Status != StatusClosed {
		t.Fatalf("same window close: %#v, %v", state, err)
	}
}

func TestProcessDriverStuckPipeWaitsForHostExit(t *testing.T) {
	driver := newFailureProcessDriver("stop-reading-after-state")
	t.Cleanup(func() { _ = driver.Close() })
	session, _ := NewSession("stuck-pipe", t.TempDir(), driver, nil)
	window, err := session.Create(context.Background(), testWindowSpec("panel"))
	if err != nil {
		t.Fatal(err)
	}
	writeCtx, cancelWrite := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancelWrite()
	writeDone := make(chan error, 1)
	go func() {
		writeDone <- driver.call(writeCtx, session.ID(), window.ID(), "writeFixture", strings.Repeat("x", 2<<20), nil)
	}()
	waitForBlockedPipeRequest(t, driver, writeCtx)
	queuedCtx, cancelQueued := context.WithTimeout(context.Background(), 25*time.Millisecond)
	defer cancelQueued()
	if _, err := window.State(queuedCtx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("transport-queued state returned %v", err)
	}
	select {
	case err := <-writeDone:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("stuck write returned %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("stuck write did not finish")
	}
	select {
	case <-driver.HostExit():
	default:
		t.Fatal("write returned without observed host exit")
	}
	if state, err := window.Close(context.Background()); err != nil || state.Status != StatusClosed {
		t.Fatalf("retirement after exit: %#v, %v", state, err)
	}
	if counts := driver.ResourceCounts(); counts != (DriverResourceCounts{}) {
		t.Fatalf("host resources after retirement: %#v", counts)
	}
}

func waitForBlockedPipeRequest(t *testing.T, driver *ProcessDriver, ctx context.Context) {
	t.Helper()
	// A pending call has taken the pipe gate and published its request. The
	// helper has stopped reading and the frame exceeds the pipe's capacity.
	for {
		driver.mu.RLock()
		pending := len(driver.pending)
		driver.mu.RUnlock()
		if pending == 1 {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatal("large frame never entered the pipe write")
		case <-time.After(time.Millisecond):
		}
	}
}

func TestProcessDriverShutdownBypassesStuckPipe(t *testing.T) {
	driver := newFailureProcessDriver("stop-reading-after-state")
	driver.opts.ShutdownTimeout = 50 * time.Millisecond
	t.Cleanup(func() { _ = driver.Close() })
	session, _ := NewSession("shutdown-stuck-pipe", t.TempDir(), driver, nil)
	window, err := session.Create(context.Background(), testWindowSpec("panel"))
	if err != nil {
		t.Fatal(err)
	}
	writeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	writeDone := make(chan error, 1)
	go func() {
		writeDone <- driver.call(writeCtx, session.ID(), window.ID(), "writeFixture", strings.Repeat("x", 2<<20), nil)
	}()
	waitForBlockedPipeRequest(t, driver, writeCtx)
	shutdownDone := make(chan error, 1)
	go func() { shutdownDone <- driver.Close() }()
	select {
	case err := <-shutdownDone:
		if err != nil || !driver.hostExited() {
			t.Fatalf("shutdown did not prove exit: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("shutdown waited on the blocked writer")
	}
	select {
	case err := <-writeDone:
		if err == nil || writeCtx.Err() != nil {
			t.Fatalf("write did not fail because of host termination: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("terminated host did not unblock the pipe write")
	}
}

func TestProcessDriverToolbarIDRequiresTerminalCloseEvidence(t *testing.T) {
	driver := newFailureProcessDriver("toolbar-close-evidence")
	driver.opts.Platform = "darwin"
	t.Cleanup(func() { _ = driver.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	session, _ := NewSession("toolbar-retirement", t.TempDir(), driver, nil)
	spec := WindowSpec{ID: "main", Kind: "floating", AppOwned: true, AppCloseBehavior: "hide", Bounds: Bounds{Width: 60, Height: 160},
		Toolbar: &toolbar.ToolbarSpec{SchemaVersion: toolbar.SchemaVersion, Revision: 1, Orientation: toolbar.OrientationVertical,
			Items: []toolbar.ToolbarItemSpec{toolbar.ButtonItem(toolbar.ButtonSpec{ID: "button", Label: "Button", Text: "1", State: toolbar.ButtonState{Revision: 1}})}},
	}
	window, err := session.Create(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, observation := range []string{"WindowServer unavailable", "bare NOT_FOUND", "ACK without terminal event"} {
		if _, err := window.Close(ctx); err == nil {
			t.Fatalf("%s acknowledged close", observation)
		}
		if _, err := session.Create(ctx, spec); err == nil || driver.ResourceCounts().Sinks != 1 {
			t.Fatalf("%s released the toolbar ID or event sink", observation)
		}
		select {
		case <-window.WaitClosed():
			t.Fatalf("%s published terminal close", observation)
		default:
		}
	}
	if _, err := window.Close(ctx); err != nil {
		t.Fatalf("close with readable enumeration: %v", err)
	}
	if _, err := session.Create(ctx, spec); err != nil {
		t.Fatalf("recreate after terminal evidence: %v", err)
	}
}

func TestProcessDriverDelayedToolbarCreateRejectionReleasesID(t *testing.T) {
	driver := newFailureProcessDriver("delay-toolbar-create-rejection")
	driver.opts.Platform = "darwin"
	t.Cleanup(func() { _ = driver.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	session, err := NewSession("toolbar-rejection", t.TempDir(), driver, nil)
	if err != nil {
		t.Fatal(err)
	}
	other, err := session.Create(ctx, testWindowSpec("other"))
	if err != nil {
		t.Fatal(err)
	}
	spec := WindowSpec{ID: "main", Kind: "floating", AppOwned: true, AppCloseBehavior: "hide", Bounds: Bounds{Width: 60, Height: 160},
		Toolbar: &toolbar.ToolbarSpec{SchemaVersion: toolbar.SchemaVersion, Revision: 1, Orientation: toolbar.OrientationVertical,
			Items: []toolbar.ToolbarItemSpec{toolbar.ButtonItem(toolbar.ButtonSpec{ID: "button", Label: "Button", Text: "1", State: toolbar.ButtonState{Revision: 1}})}},
	}
	createCtx, cancelCreate := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancelCreate()
	window, err := session.Create(createCtx, spec)
	if window == nil || !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "creation cleanup failed") {
		t.Fatalf("Create() = %v, %v, want timed-out create still owned after bare NOT_FOUND", window, err)
	}
	var uiErr *Error
	if _, err := session.Create(ctx, spec); !errors.As(err, &uiErr) || uiErr.Code != CodeDuplicateID {
		t.Fatalf("Create() before explicit rejection = %v, want duplicate ID", err)
	}
	// The helper sends the outstanding create rejection before answering this
	// state request, so the driver has consumed it when State returns.
	otherState, err := other.State(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if state, err := window.Close(ctx); err != nil || state.Status != StatusClosed || !state.CreateRejected {
		t.Fatalf("Close after explicit create rejection = %#v, %v", state, err)
	}
	if _, exists := session.Window(spec.ID); exists || driver.ResourceCounts().Sinks != 1 {
		t.Fatalf("rejected create retained registry or sink: %#v", driver.ResourceCounts())
	}
	replacement, err := session.Create(ctx, spec)
	if err != nil {
		t.Fatalf("same-ID retry: %v", err)
	}
	if state, err := replacement.State(ctx); err != nil || state.HostPID == 0 || state.HostPID != otherState.HostPID || driver.hostExited() {
		t.Fatalf("replacement did not use the original live host: %#v, %v", state, err)
	}
	if _, err := replacement.Close(ctx); !errors.As(err, &uiErr) || uiErr.Code != CodeNotFound || driver.ResourceCounts().Sinks != 2 {
		t.Fatalf("earlier rejection released the registered replacement: %v, %#v", err, driver.ResourceCounts())
	}
}

func TestProcessDriverToolbarCreateCanceledBeforeDispatch(t *testing.T) {
	driver := newFailureProcessDriver("toolbar-close-evidence")
	driver.opts.Platform = "darwin"
	t.Cleanup(func() { _ = driver.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	session, err := NewSession("toolbar-cancel-before-dispatch", t.TempDir(), driver, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := driver.ensureStarted(ctx); err != nil {
		t.Fatal(err)
	}
	spec := WindowSpec{ID: "main", Kind: "floating", AppOwned: true, AppCloseBehavior: "hide", Bounds: Bounds{Width: 60, Height: 160},
		Toolbar: &toolbar.ToolbarSpec{SchemaVersion: toolbar.SchemaVersion, Revision: 1, Orientation: toolbar.OrientationVertical,
			Items: []toolbar.ToolbarItemSpec{toolbar.ButtonItem(toolbar.ButtonSpec{ID: "button", Label: "Button", Text: "1", State: toolbar.ButtonState{Revision: 1}})}},
	}
	createCtx, cancelCreate := context.WithCancel(ctx)
	cancelCreate()
	window, err := session.Create(createCtx, spec)
	var uiErr *Error
	if window != nil || !errors.As(err, &uiErr) || uiErr.Code != CodeCanceled || !uiErr.CreateNotRegistered {
		t.Fatalf("Create with canceled context = %v, %#v, want canceled before registration", window, err)
	}
	if _, exists := session.Window(spec.ID); exists || driver.ResourceCounts().Sinks != 0 {
		t.Fatalf("canceled create retained registry or sink: %#v", driver.ResourceCounts())
	}
	if _, err := session.Create(ctx, spec); err != nil {
		t.Fatalf("same-ID retry in the running host: %v", err)
	}
}

func TestMacHostToolbarCloseAndCreateRejectionShareTerminalOrdering(t *testing.T) {
	data, err := os.ReadFile("machost/native_darwin.m")
	if err != nil {
		t.Fatal(err)
	}
	source := string(data)
	_, finalizer, _ := strings.Cut(source, "static BOOL CDTryFinalizeClosedWindow(")
	finalizer, _, _ = strings.Cut(finalizer, "static void CDFinalizeClosedWindow(")
	proof := strings.Index(finalizer, "!CDWindowServerConfirmsOffscreen(controller.nativeWindowID)) return NO;")
	event := strings.Index(finalizer, "[controller emitType:@\"close\"")
	registry := strings.Index(finalizer, "[CDWindows removeObjectForKey:key];")
	rejection := strings.Index(finalizer, "CDFail(controller.createRequestID,")
	if proof < 0 || event <= proof || registry <= event || rejection <= registry {
		t.Fatal("toolbar retirement must prove absence before emitting close, removing its ID, or rejecting an owned create")
	}
	for _, name := range []string{"CDRespondWhenClosed", "CDRespondWhenSessionClosed"} {
		_, reply, _ := strings.Cut(source, "static void "+name+"(")
		reply, _, _ = strings.Cut(reply, "static void ")
		if !strings.Contains(reply, "CDTryFinalizeClosedWindow(controller)") || !strings.Contains(reply, "CDRespond(requestID,") {
			t.Fatalf("%s does not use terminal close confirmation", name)
		}
	}
}

func helperUIHost() {
	encoder := json.NewEncoder(os.Stdout)
	mode := os.Getenv("CUSTOM_UI_HELPER_MODE")
	hello := protocolFrame{Version: ProtocolVersion, Kind: protocolKindHello}
	switch mode {
	case "windows-chrome":
		hello.Capabilities = &protocolCapabilities{TrustedWindow: true, DynamicChrome: true}
	case "windows-trusted", "windows-forged-message":
		hello.Capabilities = &protocolCapabilities{TrustedWindow: true}
	case "windows-no-webview2":
		hello.Capabilities = &protocolCapabilities{TrustedWindowReason: "WebView2 Runtime is missing"}
	}
	_ = encoder.Encode(hello)
	states := map[string]WindowState{}
	messageSequence := map[string]uint64{}
	droppedCreate, droppedPostMessage := false, false
	var delayedCreateRejection *protocolFrame
	closeAttempts := 0
	scanner := bufio.NewScanner(os.Stdin)
	if mode == "windows-trusted" || mode == "windows-chrome" {
		scanner.Buffer(make([]byte, 64*1024), 6*MaxTrustedHTMLBytes+64*1024)
	}
	for scanner.Scan() {
		var request protocolFrame
		if json.Unmarshal(scanner.Bytes(), &request) != nil {
			return
		}
		response := protocolFrame{Version: ProtocolVersion, Kind: protocolKindResponse, RequestID: request.RequestID, OK: true}
		key := windowKey(request.SessionID, request.WindowID)
		state := states[key]
		switch request.Operation {
		case "create":
			if _, exists := states[key]; exists {
				response.OK = false
				response.Error = &protocolError{Code: CodeDuplicateID, Operation: "create", Message: "helper window already exists"}
				break
			}
			var spec WindowSpec
			if err := json.Unmarshal(request.Payload, &spec); err != nil {
				return
			}
			if spec.Trusted != nil && (mode == "windows-no-webview2" || mode == "windows-legacy") {
				response.OK = false
				response.Error = &protocolError{Code: CodeDriverFailure, Message: "trusted HTML was dispatched without compatibility"}
				break
			}
			if mode == "delay-toolbar-create-rejection" && spec.Toolbar != nil && !droppedCreate {
				droppedCreate = true
				response.OK = false
				response.Error = &protocolError{Code: CodeInvalidSpec, Operation: "create", WindowID: request.WindowID, Message: "native toolbar declaration is invalid"}
				delayedCreateRejection = &response
				continue
			}
			state = WindowState{ID: request.WindowID, SessionID: request.SessionID, Status: StatusHidden, Bounds: spec.Bounds, HostPID: os.Getpid(), NativeWindowID: 99, Revision: 1}
			if mode == "windows-chrome" {
				state.Chrome = "system"
			}
			states[key] = state
			if mode == "reject-registered-create" && request.WindowID == "panel" && !droppedCreate {
				droppedCreate = true
				delete(states, key)
				_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
					SessionID: request.SessionID, WindowID: request.WindowID, Type: "close", Sequence: 1,
				}})
				response.OK = false
				response.Error = &protocolError{Code: CodeDriverFailure, Operation: "create", Message: "document rejected"}
				break
			}
			if mode == "drop-create-response" && request.WindowID == "panel" && !droppedCreate {
				droppedCreate = true
				continue
			}
			response.Result, _ = json.Marshal(state)
		case "getState":
			if mode == "windows-forged-message" {
				_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
					SessionID: request.SessionID, WindowID: request.WindowID, Type: "message", Value: "forged", Sequence: 1,
				}})
			}
			if delayedCreateRejection != nil && request.WindowID == "other" {
				_ = encoder.Encode(delayedCreateRejection)
				delayedCreateRejection = nil
			}
			response.Result, _ = json.Marshal(state)
			if mode == "stop-reading-after-state" {
				_ = encoder.Encode(response)
				time.Sleep(time.Minute)
				return
			}
		case "postMessage":
			if mode == "windows-trusted" {
				var payload struct{ JSON string }
				var value any
				if json.Unmarshal(request.Payload, &payload) != nil || json.Unmarshal([]byte(payload.JSON), &value) != nil {
					return
				}
				messageSequence[key]++
				_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
					SessionID: request.SessionID, WindowID: request.WindowID, Type: "message", Value: value, Sequence: messageSequence[key],
				}})
			}
			state.Revision++
			states[key] = state
			if mode == "drop-post-message-response" && !droppedPostMessage {
				droppedPostMessage = true
				continue
			}
		case "show":
			state.Status, state.Visible, state.Revision = StatusVisible, true, state.Revision+1
			states[key] = state
			if mode == "drop-show-response" {
				continue
			}
			if mode == "confirm-show-focus" || mode == "legacy-show-focus" {
				var payload map[string]bool
				_ = json.Unmarshal(request.Payload, &payload)
				response.Result, _ = json.Marshal(struct {
					WindowState
					FocusConfirmed bool `json:"focusConfirmed,omitempty"`
				}{state, mode == "confirm-show-focus" && payload["focus"]})
				break
			}
			response.Result, _ = json.Marshal(state)
			_ = encoder.Encode(response)
			_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
				SessionID: request.SessionID, WindowID: request.WindowID, TargetID: "save", Type: "click", Sequence: 1, Timestamp: time.Now().UTC(),
			}})
			continue
		case "hide":
			state.Status, state.Visible, state.Revision = StatusHidden, false, state.Revision+1
			states[key] = state
			response.Result, _ = json.Marshal(state)
		case "setBounds":
			var frame struct{ Chrome string }
			_ = json.Unmarshal(request.Payload, &frame)
			if frame.Chrome != "" {
				if mode != "windows-chrome" {
					return
				}
				state.Chrome = frame.Chrome
			}
			_ = json.Unmarshal(request.Payload, &state.Bounds)
			state.Revision++
			states[key] = state
			if mode == "drop-set-bounds-response" {
				_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
					SessionID: request.SessionID, WindowID: request.WindowID, Type: "move", Sequence: 1, Bounds: &state.Bounds,
				}})
				continue
			}
			response.Result, _ = json.Marshal(state)
		case "setAlwaysOnTop":
			var payload map[string]bool
			_ = json.Unmarshal(request.Payload, &payload)
			state.AlwaysOnTop, state.Revision = payload["enabled"], state.Revision+1
			states[key] = state
			response.Result, _ = json.Marshal(state)
		case "setDraggable":
			var payload map[string]bool
			_ = json.Unmarshal(request.Payload, &payload)
			state.Draggable, state.Revision = payload["enabled"], state.Revision+1
			states[key] = state
			response.Result, _ = json.Marshal(state)
		case "getControlState":
			response.Result, _ = json.Marshal(ControlState{ID: "status", Type: "text", Visible: true})
		case "updateControl":
			var payload struct {
				ID    string       `json:"id"`
				Patch ControlPatch `json:"patch"`
			}
			_ = json.Unmarshal(request.Payload, &payload)
			control := ControlState{ID: payload.ID, Type: "text", Visible: true}
			if payload.Patch.Text != nil {
				control.Text = *payload.Patch.Text
			}
			response.Result, _ = json.Marshal(control)
		case "close":
			if mode == "delay-toolbar-create-rejection" {
				response.OK = false
				response.Error = &protocolError{Code: CodeNotFound, Operation: "close", WindowID: request.WindowID, Message: "window was not found"}
				break
			}
			state.Status, state.Visible, state.Revision = StatusClosed, false, state.Revision+1
			if mode == "toolbar-close-evidence" {
				closeAttempts++
				switch closeAttempts {
				case 1:
					response.OK = false
					response.Error = &protocolError{Code: CodeDriverFailure, Message: "WindowServer unavailable"}
					break
				case 2:
					response.OK = false
					response.Error = &protocolError{Code: CodeNotFound, Message: "window was not found"}
				case 3:
					response.Result, _ = json.Marshal(state)
				default:
					delete(states, key)
					_ = encoder.Encode(protocolFrame{Version: ProtocolVersion, Kind: protocolKindEvent, Event: &Event{
						SessionID: request.SessionID, WindowID: request.WindowID, Type: "close", Sequence: 1,
					}})
					response.Result, _ = json.Marshal(state)
				}
				break
			}
			delete(states, key)
			response.Result, _ = json.Marshal(state)
		case "closeSession":
			response.Result = []byte(`[]`)
		case "shutdown":
			_ = encoder.Encode(response)
			return
		default:
			response.OK = false
			response.Error = &protocolError{Code: CodeDriverFailure, Operation: request.Operation, Message: fmt.Sprintf("unsupported helper operation %q", request.Operation)}
		}
		_ = encoder.Encode(response)
	}
}

func TestResolveUIHostPrefersNestedAppAndFallsBackToBareHost(t *testing.T) {
	root := t.TempDir()
	platform := "darwin"
	executable := filepath.Join(root, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	nested := filepath.Join(root, "OpenDesk.app", "Contents", "Helpers", "OpenDesk UI.app", "Contents", "MacOS", "opendesk-ui-host")
	bare := filepath.Join(root, "OpenDesk.app", "Contents", "Helpers", "opendesk-ui-host")
	if runtime.GOOS == "windows" {
		platform = "windows"
		executable = filepath.Join(root, "opendesk-desktop.exe")
		nested = filepath.Join(root, "ui-host", "opendesk-ui-host.exe")
		bare = filepath.Join(root, "opendesk-ui-host.exe")
	}
	for _, filename := range []string{nested, bare} {
		if err := os.MkdirAll(filepath.Dir(filename), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filename, []byte("fixture"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	resolved, err := resolveUIHostPathForExecutable(executable, platform)
	if err != nil || resolved != nested {
		t.Fatalf("nested resolution = %q, %v", resolved, err)
	}
	if err := os.Remove(nested); err != nil {
		t.Fatal(err)
	}
	resolved, err = resolveUIHostPathForExecutable(executable, platform)
	if err != nil || resolved != bare {
		t.Fatalf("legacy resolution = %q, %v", resolved, err)
	}
}

func TestValidateHostEventAppQuitIsReservedUntargetedAndSequenced(t *testing.T) {
	event := Event{WindowID: "secondary", Type: "appQuit", Sequence: 2}
	if err := validateHostEvent(event, nil, 1); err != nil {
		t.Fatalf("reserved quit rejected: %v", err)
	}
	event.TargetID = "button"
	if err := validateHostEvent(event, map[string]struct{}{"button": {}}, 1); err == nil {
		t.Fatal("targeted appQuit accepted")
	}
	event.TargetID = ""
	for _, sequence := range []uint64{0, 1} {
		event.Sequence = sequence
		if err := validateHostEvent(event, nil, 1); err == nil {
			t.Fatalf("invalid quit sequence %d accepted", sequence)
		}
	}
}

func TestResolveUIHostFollowsExecutableSymlinkBeforeStaleSibling(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Darwin executable symlink layout")
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dist := filepath.Join(root, "dist")
	executable := filepath.Join(dist, "OpenDesk.app", "Contents", "MacOS", "opendesk")
	canonical := filepath.Join(dist, "OpenDesk.app", "Contents", "Helpers", "OpenDesk UI.app", "Contents", "MacOS", "opendesk-ui-host")
	stale := filepath.Join(dist, "opendesk-ui-host")
	for _, name := range []string{executable, canonical, stale} {
		if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(name, []byte("fixture"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	entry := filepath.Join(dist, "opendesk")
	if err := os.Symlink(filepath.Join("OpenDesk.app", "Contents", "MacOS", "opendesk"), entry); err != nil {
		t.Fatal(err)
	}
	actual, err := resolveUIHostPathForExecutable(entry, "darwin")
	if err != nil || actual != canonical {
		t.Fatalf("symlink executable resolved host %q, want %q: %v", actual, canonical, err)
	}
	// Explicit host configuration remains authoritative, even for a stale sibling.
	actual, err = resolveUIHostPath(stale)
	if err != nil || actual != stale {
		t.Fatalf("configured override changed: %q, %v", actual, err)
	}
}

func TestManagedPromptDockHelperUsesProductUIHost(t *testing.T) {
	contents := filepath.Join(t.TempDir(), "OpenDesk.app", "Contents")
	owner := filepath.Join(contents, "MacOS", "opendesk")
	helper := filepath.Join(contents, "Helpers", "提示词快捷栏.app", "Contents", "MacOS", "opendesk-prompt-shortcuts")
	got := uiHostCandidates(helper, "darwin")
	want := uiHostCandidates(owner, "darwin")
	if len(got) != len(want) {
		t.Fatalf("host candidates: %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("host candidates: %v, want %v", got, want)
		}
	}
}

func TestForegroundHandoffOnlyForNormalWindows(t *testing.T) {
	for _, tc := range []struct {
		spec WindowSpec
		want bool
	}{
		{WindowSpec{}, true}, {WindowSpec{Kind: "normal"}, true},
		{WindowSpec{Kind: "floating"}, false}, {WindowSpec{Kind: "measurement"}, false},
		{WindowSpec{Toolbar: &toolbar.ToolbarSpec{}}, false}, {WindowSpec{Notification: &NotificationSpec{}}, false},
	} {
		if shouldActivateHost(tc.spec) != tc.want {
			t.Fatalf("wrong activation policy: %+v", tc.spec)
		}
	}
}
