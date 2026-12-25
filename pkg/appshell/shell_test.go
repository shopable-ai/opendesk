package appshell

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestValidateInstanceDocumentPathsAllowsOnlyBoundedAbsoluteODFlowPaths(t *testing.T) {
	root := t.TempDir()
	first := filepath.Join(root, "中文 flow [1].odflow")
	second := filepath.Join(root, "second.ODFLOW")
	if err := validateInstanceDocumentPaths([]string{first, second}); err != nil {
		t.Fatal(err)
	}
	tooMany := make([]string, 33)
	for index := range tooMany {
		tooMany[index] = filepath.Join(root, fmt.Sprintf("flow-%02d.odflow", index))
	}
	for name, paths := range map[string][]string{
		"relative":     {"example.odflow"},
		"plain-script": {filepath.Join(root, "example.js")},
		"duplicate":    {first, first},
		"too-long":     {filepath.Join(root, strings.Repeat("a", 4096)+".odflow")},
		"too-many":     tooMany,
	} {
		if err := validateInstanceDocumentPaths(paths); err == nil {
			t.Fatalf("%s document paths unexpectedly accepted", name)
		}
	}
}

type fakeNative struct {
	mu          sync.Mutex
	started     int
	handler     func(string, string)
	activate    int
	updates     []string
	teardown    int
	teardownErr error
}

type blockingStartNative struct {
	fakeNative
	entered chan struct{}
	release chan struct{}
}

type fakeMainThreadNative struct {
	fakeNative
	runMain func(context.Context) error
}

func (f *fakeMainThreadNative) RunMain(ctx context.Context) error {
	if f.runMain == nil {
		return nil
	}
	return f.runMain(ctx)
}

type fakeReopenNative struct {
	fakeMainThreadNative
	startErr error
	ready    bool
}

func (f *fakeReopenNative) Start(ctx context.Context, handler func(string, string)) error {
	if f.startErr != nil {
		return f.startErr
	}
	return f.fakeNative.Start(ctx, handler)
}

func (f *fakeReopenNative) reopenReady() bool { return f.ready }

func (f *fakeReopenNative) Teardown(ctx context.Context) error {
	f.ready = false
	return f.fakeNative.Teardown(ctx)
}

func (f *blockingStartNative) Start(ctx context.Context, handler func(string, string)) error {
	close(f.entered)
	<-f.release
	return f.fakeNative.Start(ctx, handler)
}

func (f *fakeNative) Start(_ context.Context, handler func(string, string)) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.started++
	f.handler = handler
	return nil
}

func (f *fakeNative) Activate(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.activate++
	return nil
}
func (f *fakeNative) UpdateMenuItem(_ context.Context, id string, _ MenuItemPatch) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.updates = append(f.updates, id)
	return nil
}
func (f *fakeNative) Teardown(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.teardown++
	return f.teardownErr
}
func (f *fakeNative) Wait() {}

func shellFixture(t *testing.T) (*Shell, *fakeNative) {
	t.Helper()
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &fakeNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	return shell, native
}

func TestShellStateAndRepeatedQuit(t *testing.T) {
	shell, native := shellFixture(t)
	if got := shell.State(); got != StateRunning {
		t.Fatalf("state=%s", got)
	}
	var quitCount int
	shell.SetQuitHook(func() { quitCount++ })
	if err := shell.RequestQuit(); err != nil {
		t.Fatal(err)
	}
	if got := shell.State(); got != StateQuitting {
		t.Fatalf("state=%s", got)
	}
	if err := shell.RequestQuit(); err != nil {
		t.Fatal(err)
	}
	if native.teardown != 0 || quitCount != 1 {
		t.Fatalf("teardown=%d quitHook=%d", native.teardown, quitCount)
	}
	shell.CancelAsync()
	if native.teardown != 1 || shell.State() != StateStopped {
		t.Fatalf("teardown=%d state=%s", native.teardown, shell.State())
	}
	if err := shell.Teardown(); err != nil {
		t.Fatal(err)
	}
	if native.teardown != 1 || quitCount != 1 {
		t.Fatalf("teardown=%d quitHook=%d", native.teardown, quitCount)
	}
}

func TestShellNativeQuitGuard(t *testing.T) {
	for _, source := range []string{"tray-menu", "window-menu", QuitSourceWindowClose} {
		t.Run(source, func(t *testing.T) {
			shell, native := shellFixture(t)
			defer shell.Teardown()
			windowCloses := 0
			shell.SetWindowCloseQuitHook(func() { windowCloses++ })
			var events []ActionEvent
			if err := shell.BindActionSink(func(event ActionEvent) error {
				events = append(events, event)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			sendQuit := func() {
				if source == "tray-menu" {
					native.handler(ActionQuit, source)
				} else if err := shell.RequestUserQuit(source); err != nil {
					t.Fatal(err)
				}
			}
			shell.SetUserQuitGuard(true)
			sendQuit()
			want := []ActionEvent{{ID: ActionUserQuitRequested, Source: source}}
			if shell.State() != StateRunning || windowCloses != 0 || !reflect.DeepEqual(events, want) {
				t.Fatalf("guarded quit: state=%s events=%+v", shell.State(), events)
			}
			shell.SetUserQuitGuard(false)
			sendQuit()
			if shell.State() != StateQuitting || !reflect.DeepEqual(events, want) {
				t.Fatalf("unguarded quit: state=%s events=%+v", shell.State(), events)
			}
			wantCloses := 0
			if source == QuitSourceWindowClose {
				wantCloses = 1
			}
			if windowCloses != wantCloses {
				t.Fatalf("native window close hook ran %d times, want %d", windowCloses, wantCloses)
			}
		})
	}
	t.Run("explicit quit bypasses guard", func(t *testing.T) {
		shell, _ := shellFixture(t)
		defer shell.Teardown()
		shell.SetUserQuitGuard(true)
		if err := shell.RequestQuit(); err != nil || shell.State() != StateQuitting {
			t.Fatalf("explicit quit: state=%s err=%v", shell.State(), err)
		}
	})
}

func TestShellRunMainRejectsUnexpectedLiveMainLoopReturn(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &fakeMainThreadNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := shell.RunMain(context.Background()); !errors.Is(err, ErrMainLoopReturned) {
		t.Fatalf("RunMain error=%v, want %v", err, ErrMainLoopReturned)
	}
	if !errors.Is(shell.TerminalError(), ErrMainLoopReturned) {
		t.Fatalf("terminal error=%v, want %v", shell.TerminalError(), ErrMainLoopReturned)
	}
}

func TestShellNoTrayReopenAndGuardedQuit(t *testing.T) {
	for _, source := range []string{"finder-reopen", "dock-reopen"} {
		t.Run(source, func(t *testing.T) {

			ctx := context.Background()
			native := &fakeReopenNative{}
			shell := noTrayShell(t, native)
			if err := shell.Start(ctx); err != nil {
				t.Fatal(err)
			}
			if native.started != 1 || shell.ReopenNativeReady() {
				t.Fatal("registration must start the host without marking its loop ready")
			}
			native.handler(ActionOpen, source)
			var events []ActionEvent
			if err := shell.BindActionSink(func(event ActionEvent) error {
				events = append(events, event)
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			shell.SetUserQuitGuard(true)
			native.runMain = func(context.Context) error {
				native.ready = true // Simulate native dispatch on the main loop.
				if !shell.ReopenNativeReady() {
					t.Fatal("main-loop dispatch did not enable reopen")
				}
				native.handler(ActionOpen, source)
				native.handler(ActionQuit, "os-quit")
				if shell.State() != StateRunning {
					t.Fatal("guarded OS quit stopped the Shell before confirmation")
				}
				if err := shell.RequestQuit(); err != nil {
					t.Fatal(err)
				}
				if shell.ReopenNativeReady() {
					t.Fatal("quitting Shell still reports ready")
				}
				native.handler(ActionOpen, source)
				return nil
			}
			if err := shell.RunMain(ctx); err != nil {
				t.Fatal(err)
			}
			want := []ActionEvent{{ID: ActionOpen, Source: source}, {ID: ActionUserQuitRequested, Source: "os-quit"}}
			if !reflect.DeepEqual(events, want) || native.activate != 1 {
				t.Fatalf("events=%v, activated=%d, want %v and one activation", events, native.activate, want)
			}
		})
	}
}

func TestShellFinderReopenFailureKeepsScriptFallback(t *testing.T) {
	ctx := context.Background()
	for _, name := range []string{"register", "run error", "unexpected run return"} {
		t.Run(name, func(t *testing.T) {
			native := &fakeReopenNative{}
			switch name {
			case "register":
				native.startErr = errors.New("delegate registration failed")
			case "run error":
				native.runMain = func(context.Context) error { return errors.New("main loop unavailable") }
			}
			shell := noTrayShell(t, native)
			if err := shell.Start(ctx); err != nil {
				t.Fatal(err)
			}
			if err := shell.RunMain(ctx); err != nil {
				t.Fatal(err)
			}
			if shell.ReopenNativeReady() || shell.State() != StateRunning || shell.TerminalError() != nil || native.teardown != 1 {
				t.Fatalf("reopen ready=%v, state=%s, terminal error=%v, teardowns=%d", shell.ReopenNativeReady(), shell.State(), shell.TerminalError(), native.teardown)
			}
			if native.handler != nil {
				native.handler(ActionOpen, "finder-reopen")
				native.handler(ActionQuit, "os-quit")
			}
			if err := shell.Activate("second-instance"); err != nil {
				t.Fatal(err)
			}
			var events []ActionEvent
			if err := shell.BindActionSink(func(event ActionEvent) error { events = append(events, event); return nil }); err != nil {
				t.Fatal(err)
			}
			want := []ActionEvent{{ID: ActionOpen, Source: "second-instance"}}
			if !reflect.DeepEqual(events, want) {
				t.Fatalf("script fallback events=%v, want %v", events, want)
			}
		})
	}
}

func noTrayShell(t *testing.T, native NativeHost) *Shell {
	t.Helper()
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	manifest.Tray = TrayManifest{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = shell.Teardown() })
	return shell
}

func TestShellRunMainAllowsExplicitShutdown(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &fakeMainThreadNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	native.runMain = func(context.Context) error { return shell.RequestQuit() }
	if err := shell.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := shell.RunMain(context.Background()); err != nil {
		t.Fatalf("RunMain after explicit shutdown: %v", err)
	}
	if shell.State() != StateQuitting {
		t.Fatalf("state=%s", shell.State())
	}
}

func TestShellRunMainAllowsCanceledOwningContext(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &fakeMainThreadNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer shell.Teardown()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := shell.RunMain(ctx); err != nil {
		t.Fatalf("RunMain with canceled context: %v", err)
	}
}

func TestShellActionsAreOrderedIncludingPreBindQueue(t *testing.T) {
	shell, _ := shellFixture(t)
	for _, id := range []string{"a", "b"} {
		if err := shell.DispatchAction(id, "tray-menu"); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	if err := shell.BindActionSink(func(event ActionEvent) error {
		got = append(got, event.ID)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction("c", "tray-menu"); err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "b", "c"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
}

func TestShellRecorderActionUsesFrameworkSinkOnly(t *testing.T) {
	shell, _ := shellFixture(t)
	var business []ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error {
		business = append(business, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var recorder []ActionEvent
	if err := shell.BindRecorderAction(func(event ActionEvent) error {
		recorder = append(recorder, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction(ActionRecorder, "tray-menu"); err != nil {
		t.Fatal(err)
	}
	if len(recorder) != 1 || recorder[0].ID != ActionRecorder || recorder[0].Source != "tray-menu" {
		t.Fatalf("recorder events=%+v", recorder)
	}
	if len(business) != 0 {
		t.Fatalf("recorder action reached business sink: %+v", business)
	}
	if err := shell.DispatchAction("sync.now", "tray-menu"); err != nil {
		t.Fatal(err)
	}
	if len(business) != 1 || business[0].ID != "sync.now" {
		t.Fatalf("business events=%+v", business)
	}
}

func TestShellMeasurementActionUsesOneFrameworkSinkOnly(t *testing.T) {
	shell, _ := shellFixture(t)
	var business []ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error {
		business = append(business, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var measurement []ActionEvent
	if err := shell.BindMeasurementAction(func(event ActionEvent) error {
		measurement = append(measurement, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction(ActionProductMeasurement, "tray-menu"); err != nil {
		t.Fatal(err)
	}
	if len(measurement) != 1 || measurement[0].ID != ActionProductMeasurement || len(business) != 0 {
		t.Fatalf("measurement=%+v business=%+v", measurement, business)
	}
}

func TestShellRecorderActionRejectedAfterShutdown(t *testing.T) {
	shell, _ := shellFixture(t)
	var called int
	if err := shell.BindRecorderAction(func(ActionEvent) error {
		called++
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := shell.RequestQuit(); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction(ActionRecorder, "tray-menu"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("recorder during quitting error=%v", err)
	}
	if called != 0 {
		t.Fatalf("recorder callback called while quitting")
	}
	shell.CancelAsync()
	if err := shell.DispatchAction(ActionRecorder, "tray-menu"); !errors.Is(err, ErrTornDown) {
		t.Fatalf("recorder after stop error=%v", err)
	}
}

func TestShellOpenAndQuitBuiltinsStillWork(t *testing.T) {
	shell, native := shellFixture(t)
	var got []ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error {
		got = append(got, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction(ActionOpen, "tray-primary"); err != nil {
		t.Fatal(err)
	}
	native.mu.Lock()
	activate := native.activate
	native.mu.Unlock()
	if activate != 1 {
		t.Fatalf("native activate=%d", activate)
	}
	if len(got) != 1 || got[0].ID != ActionOpen || got[0].Source != "tray-primary" {
		t.Fatalf("open events=%+v", got)
	}
	var quit int
	shell.SetQuitHook(func() { quit++ })
	if err := shell.DispatchAction(ActionQuit, "tray-menu"); err != nil {
		t.Fatal(err)
	}
	if quit != 1 || shell.State() != StateQuitting {
		t.Fatalf("quit=%d state=%s", quit, shell.State())
	}
}

func TestReceiverMenuActionsCarryCallbackTime(t *testing.T) {
	for _, receiver := range []bool{true, false} {
		manifest, err := ParseManifest([]byte(validManifestJSON()))
		if err != nil {
			t.Fatal(err)
		}
		if receiver {
			manifest.ID = VoiceInputReceiverPackageID
		}
		actions := []string{"voice-pairing.open", "voice-pairing.cancel", "voice-workflow.open", "voice-buffer.clear"}
		for _, action := range actions {
			manifest.Tray.Menu = append(manifest.Tray.Menu, MenuItem{ID: action + ".menu", Label: action, Action: action})
		}
		native := &fakeNative{}
		shell, err := New(manifest, native)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = shell.Teardown() })
		if err := shell.Start(t.Context()); err != nil {
			t.Fatal(err)
		}
		before := time.Now().UnixMilli()
		for _, action := range actions {
			native.handler(action+".menu", "tray-menu")
		}
		native.handler(ActionOpen, "tray-primary")
		after := time.Now().UnixMilli()
		var got []ActionEvent
		if err := shell.BindActionSink(func(event ActionEvent) error {
			got = append(got, event)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if len(got) != len(actions)+1 {
			t.Fatalf("menu events = %+v", got)
		}
		for i, id := range append(actions, ActionOpen) {
			event := got[i]
			if event.ID != id {
				t.Fatalf("menu event = %+v, want %s", event, id)
			}
			if receiver && id != "voice-buffer.clear" {
				if event.ObservedAtMS < before || event.ObservedAtMS > after {
					t.Fatalf("%s timestamp = %d, outside callback interval [%d, %d]", id, event.ObservedAtMS, before, after)
				}
			} else if event.ObservedAtMS != 0 {
				t.Fatalf("%s unexpectedly received a timestamp for %s", id, manifest.ID)
			}
		}
	}
}

func TestShellConcurrentStartInitializesNativeHostOnce(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &fakeNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := shell.Start(context.Background()); err != nil {
				t.Errorf("start: %v", err)
			}
		}()
	}
	wg.Wait()
	native.mu.Lock()
	started := native.started
	native.mu.Unlock()
	if started != 1 {
		t.Fatalf("native start count=%d", started)
	}
}

func TestShellStartVersusShutdownTeardownNativeOnce(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &blockingStartNative{entered: make(chan struct{}), release: make(chan struct{})}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	quit := make(chan struct{})
	shell.SetQuitHook(func() { close(quit) })
	startResult := make(chan error, 1)
	go func() { startResult <- shell.Start(context.Background()) }()
	select {
	case <-native.entered:
	case <-time.After(time.Second):
		t.Fatal("native Start did not enter")
	}
	cancelDone := make(chan struct{})
	go func() {
		shell.CancelAsync()
		close(cancelDone)
	}()
	select {
	case <-quit:
	case <-time.After(time.Second):
		t.Fatal("shutdown did not transition while native Start was blocked")
	}
	close(native.release)
	select {
	case err := <-startResult:
		if !errors.Is(err, ErrNotRunning) {
			t.Fatalf("Start error=%v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Start did not return after shutdown")
	}
	select {
	case <-cancelDone:
	case <-time.After(time.Second):
		t.Fatal("CancelAsync did not finish")
	}
	native.mu.Lock()
	started, teardown := native.started, native.teardown
	native.mu.Unlock()
	if started != 1 || teardown != 1 || shell.State() != StateStopped {
		t.Fatalf("started=%d teardown=%d state=%s", started, teardown, shell.State())
	}
}

func TestShellConcurrentDispatchIsSerialized(t *testing.T) {
	shell, _ := shellFixture(t)
	var mu sync.Mutex
	got := make([]string, 0, 64)
	if err := shell.BindActionSink(func(event ActionEvent) error {
		mu.Lock()
		got = append(got, event.ID)
		mu.Unlock()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 64; i++ {
		i := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := shell.DispatchAction(fmt.Sprintf("item.%02d", i), "tray-menu"); err != nil {
				t.Errorf("dispatch: %v", err)
			}
		}()
	}
	wg.Wait()
	if len(got) != 64 {
		t.Fatalf("got %d actions", len(got))
	}
	seen := map[string]bool{}
	for _, id := range got {
		if seen[id] {
			t.Fatalf("duplicate action %q", id)
		}
		seen[id] = true
	}
}

func TestShellPreBindActionQueueIsBounded(t *testing.T) {
	shell, _ := shellFixture(t)
	for index := 0; index < pendingEventCapacity; index++ {
		if err := shell.DispatchAction(fmt.Sprintf("queued.%03d", index), "tray-menu"); err != nil {
			t.Fatalf("enqueue %d: %v", index, err)
		}
	}
	if err := shell.DispatchAction("overflow", "tray-menu"); !errors.Is(err, ErrQueueFull) {
		t.Fatalf("overflow error=%v", err)
	}
}

func TestShellNativeQueueOverflowIsTerminalInsteadOfSilentlyDropped(t *testing.T) {
	shell, native := shellFixture(t)
	for index := 0; index <= pendingEventCapacity; index++ {
		native.handler("sync.now", "tray-menu")
	}
	if shell.State() != StateQuitting {
		t.Fatalf("state=%s", shell.State())
	}
	if !errors.Is(shell.TerminalError(), ErrQueueFull) {
		t.Fatalf("terminal error=%v", shell.TerminalError())
	}
}

func TestShellRejectsActionAfterShutdown(t *testing.T) {
	shell, _ := shellFixture(t)
	if !shell.BeginShutdown() {
		t.Fatal("expected shutdown transition")
	}
	if err := shell.DispatchAction("sync.now", "tray-menu"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("expected ErrNotRunning, got %v", err)
	}
}

func TestShellMenuUpdates(t *testing.T) {
	shell, native := shellFixture(t)
	label := "Sync immediately"
	enabled := false
	visible := false
	if err := shell.UpdateMenuItem(context.Background(), "sync.now", MenuItemPatch{Label: &label, Enabled: &enabled, Visible: &visible}); err != nil {
		t.Fatal(err)
	}
	state, ok := shell.MenuItemState("sync.now")
	if !ok || state.Label == nil || *state.Label != label || state.Enabled == nil || *state.Enabled || state.Visible == nil || *state.Visible {
		t.Fatalf("bad state: %+v", state)
	}
	if len(native.updates) != 1 || native.updates[0] != "sync.now" {
		t.Fatalf("updates=%v", native.updates)
	}
	if err := shell.UpdateMenuItem(context.Background(), "missing", MenuItemPatch{Enabled: &enabled}); err == nil {
		t.Fatal("expected unknown menu error")
	}
}

func TestShellCallbackAfterTeardownRejected(t *testing.T) {
	shell, _ := shellFixture(t)
	if err := shell.Teardown(); err != nil {
		t.Fatal(err)
	}
	if err := shell.DispatchAction("late", "tray-menu"); !errors.Is(err, ErrTornDown) {
		t.Fatalf("expected ErrTornDown, got %v", err)
	}
	if err := shell.BindActionSink(func(ActionEvent) error { return nil }); !errors.Is(err, ErrTornDown) {
		t.Fatalf("expected ErrTornDown, got %v", err)
	}
}

func TestShellTeardownPreservesNativeFailure(t *testing.T) {
	shell, native := shellFixture(t)
	native.teardownErr = errors.New("forced native teardown failure")
	err := shell.Teardown()
	if err == nil || !strings.Contains(err.Error(), "forced native teardown failure") {
		t.Fatalf("teardown error=%v", err)
	}
	if shell.State() != StateStopped || shell.TerminalError() == nil {
		t.Fatalf("state=%s terminal=%v", shell.State(), shell.TerminalError())
	}
}

func TestShellActivateUsesSameHostAndDispatchesOpen(t *testing.T) {
	shell, native := shellFixture(t)
	var got ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error { got = event; return nil }); err != nil {
		t.Fatal(err)
	}
	if err := shell.Activate("single-instance"); err != nil {
		t.Fatal(err)
	}
	if native.activate != 1 || got.ID != "opendesk.open" || got.Source != "single-instance" {
		t.Fatalf("activate=%d event=%+v", native.activate, got)
	}
}

func TestShellMapsNativeItemIDToReusableBusinessAction(t *testing.T) {
	shell, native := shellFixture(t)
	var got ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error { got = event; return nil }); err != nil {
		t.Fatal(err)
	}
	native.handler("sync.now", "tray-menu")
	if got.ID != "sync.now" || got.Source != "tray-menu" {
		t.Fatalf("event=%+v", got)
	}
}

func TestCustomTrayMenuDispatchAndActivation(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	manifest.Tray.MenuMode = "custom"
	manifest.Tray.Menu = []MenuItem{
		{ID: "settings", Label: "Settings", Children: []MenuItem{
			{ID: "language", Label: "Language", Children: []MenuItem{
				{ID: "english", Label: "English", Action: "choose.en"},
				{ID: "status", Label: "Current language", Enabled: boolPtr(false)},
			}},
		}},
		{Type: "separator"},
		{ID: "exit", Label: "Exit", Action: "quit"},
	}
	manifest = EnsureRecorderMenu(manifest)
	menu := nativeMenuForManifest(manifest)
	var ids []string
	visitNativeMenu(menu, func(item nativeMenuItem) { ids = append(ids, item.ID) })
	wantIDs := []string{"settings", "language", "english", "status", "", "exit"}
	if !reflect.DeepEqual(ids, wantIDs) || len(menu) != 3 || len(menu[0].Children) != 1 || len(menu[0].Children[0].Children) != 2 {
		t.Fatalf("unexpected native menu: %+v", menu)
	}
	native := &fakeNative{}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(shell.CancelAsync)
	var events []ActionEvent
	if err := shell.BindActionSink(func(event ActionEvent) error { events = append(events, event); return nil }); err != nil {
		t.Fatal(err)
	}
	label := "English ✓"
	if err := shell.UpdateMenuItem(ctx, "english", MenuItemPatch{Label: &label}); err != nil {
		t.Fatal(err)
	}
	if err := shell.UpdateMenuItem(ctx, "language", MenuItemPatch{Enabled: boolPtr(true), Visible: boolPtr(true)}); err != nil {
		t.Fatal(err)
	}
	if err := shell.UpdateMenuItem(ctx, "status", MenuItemPatch{Enabled: boolPtr(true)}); err == nil {
		t.Fatal("enabled a status-only child")
	}
	if !reflect.DeepEqual(native.updates, []string{"english", "language"}) {
		t.Fatalf("native updates = %v", native.updates)
	}
	native.handler("language", "tray-menu")
	native.handler("english", "tray-menu")
	if err := shell.Activate("second-instance"); err != nil {
		t.Fatal(err)
	}
	native.handler("exit", "tray-menu")
	wantEvents := []ActionEvent{
		{ID: "choose.en", Source: "tray-menu"},
		{ID: ActionOpen, Source: "second-instance"},
		{ID: "quit", Source: "tray-menu"},
	}
	if !reflect.DeepEqual(events, wantEvents) || native.activate != 0 || native.started != 1 || shell.State() != StateRunning {
		t.Fatalf("events=%+v activations=%d starts=%d state=%s", events, native.activate, native.started, shell.State())
	}
}

func TestShellActionVersusQuitHasNoCallbackAfterTransition(t *testing.T) {
	shell, _ := shellFixture(t)
	entered := make(chan struct{})
	release := make(chan struct{})
	if err := shell.BindActionSink(func(ActionEvent) error {
		close(entered)
		<-release
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	dispatched := make(chan error, 1)
	go func() { dispatched <- shell.DispatchAction("sync.now", "tray-menu") }()
	<-entered
	quit := make(chan error, 1)
	go func() { quit <- shell.RequestQuit() }()
	select {
	case err := <-quit:
		t.Fatalf("quit passed an in-flight callback: %v", err)
	default:
	}
	close(release)
	if err := <-dispatched; err != nil {
		t.Fatal(err)
	}
	if err := <-quit; err != nil {
		t.Fatal(err)
	}
	if shell.State() != StateQuitting {
		t.Fatalf("state=%s", shell.State())
	}
	if err := shell.DispatchAction("sync.now", "tray-menu"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("late callback error=%v", err)
	}
}

type blockingActivationNative struct {
	*fakeNative
	entered chan struct{}
	release chan struct{}
}

func (native *blockingActivationNative) Activate(context.Context) error {
	close(native.entered)
	<-native.release
	return nil
}

func TestShellActivationVersusQuitRejectsLateOpen(t *testing.T) {
	manifest, err := ParseManifest([]byte(validManifestJSON()))
	if err != nil {
		t.Fatal(err)
	}
	native := &blockingActivationNative{
		fakeNative: &fakeNative{}, entered: make(chan struct{}), release: make(chan struct{}),
	}
	shell, err := New(manifest, native)
	if err != nil {
		t.Fatal(err)
	}
	if err := shell.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	var callbacks int
	if err := shell.BindActionSink(func(ActionEvent) error { callbacks++; return nil }); err != nil {
		t.Fatal(err)
	}
	activation := make(chan error, 1)
	go func() { activation <- shell.Activate("second-instance") }()
	<-native.entered
	if err := shell.RequestQuit(); err != nil {
		t.Fatal(err)
	}
	close(native.release)
	if err := <-activation; !errors.Is(err, ErrNotRunning) {
		t.Fatalf("activation error=%v", err)
	}
	if callbacks != 0 {
		t.Fatalf("activation reached callback after quit: %d", callbacks)
	}
}

func TestShellStatusOnlyItemCannotBeEnabled(t *testing.T) {
	manifestJSON := strings.Replace(validManifestJSON(),
		`{"id":"sync.pause","label":"Pause","action":"sync.pause","enabled":true,"visible":true}`,
		`{"id":"status","label":"Idle","enabled":false,"visible":true}`,
		1)
	manifest, err := ParseManifest([]byte(manifestJSON))
	if err != nil {
		t.Fatal(err)
	}
	shell, err := New(manifest, &fakeNative{})
	if err != nil {
		t.Fatal(err)
	}
	enabled := true
	if err := shell.UpdateMenuItem(context.Background(), "status", MenuItemPatch{Enabled: &enabled}); err == nil || !strings.Contains(err.Error(), "permanently disabled") {
		t.Fatalf("expected permanent disable rejection, got %v", err)
	}
}
