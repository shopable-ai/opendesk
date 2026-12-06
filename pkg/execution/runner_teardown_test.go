package execution

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"opendesk/automation"
	"opendesk/pkg/appshell"
	"opendesk/pkg/customui"
	"opendesk/pkg/scriptloader"
)

func TestRunJavaScriptAppShellKeepsOneExecutionAliveUntilUnifiedQuit(t *testing.T) {
	manifest, err := appshell.ParseManifest([]byte(`{
		"id":"com.opendesk.runner-lifecycle",
		"entry":"main.js",
		"singleInstance":false,
		"window":{"mainId":"main","closeBehavior":"quit"},
		"tray":{"enabled":false}
	}`))
	if err != nil {
		t.Fatal(err)
	}
	shell, err := appshell.New(manifest, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	shell.SetQuitHook(cancel)
	if err := shell.Start(ctx); err != nil {
		t.Fatal(err)
	}

	scriptPath := filepath.Join("..", "..", "tests", "runtime-api", "seams", "app-shell-lifecycle.js")
	scriptContent, err := os.ReadFile(scriptPath)
	if err != nil {
		t.Fatal(err)
	}
	type message struct {
		Kind        string               `json:"kind"`
		ExecutionID string               `json:"executionId"`
		Event       appshell.ActionEvent `json:"event"`
	}
	messages := make(chan message, 2)
	executionID := NewExecutionID("app-shell-lifecycle")
	driver := customui.NewMemoryDriver()
	workDir := t.TempDir()
	type outcome struct {
		status ExecutionStatus
		err    error
	}
	finished := make(chan outcome, 1)
	go func() {
		result, _, runErr := Run(Request{
			Context: ctx, ExecutionID: executionID, SourceLabel: "App Shell runner lifecycle seam",
			ScriptContent: scriptContent, Ext: ".js", WorkDir: workDir,
			EnableCustomUI: true, CustomUIDriver: driver, AppShell: shell,
			GracefulCancellation: func() bool {
				state := shell.State()
				return shell.TerminalError() == nil && (state == appshell.StateQuitting || state == appshell.StateStopped)
			},
			InternalResultSink: func(value []byte) error {
				var decoded message
				if err := json.Unmarshal(value, &decoded); err != nil {
					return err
				}
				messages <- decoded
				return nil
			},
			Selection: TerminalSelection{Mode: "quiet", Categories: map[string]bool{}},
		})
		finished <- outcome{status: result.Status, err: runErr}
	}()

	var ready message
	select {
	case ready = <-messages:
	case got := <-finished:
		t.Fatalf("execution ended before App Shell became ready: status=%s error=%v", got.status, got.err)
	case <-time.After(3 * time.Second):
		t.Fatal("App Shell entry did not become ready")
	}
	if ready.Kind != "ready" || ready.ExecutionID != executionID {
		t.Fatalf("ready message=%+v", ready)
	}
	select {
	case got := <-finished:
		t.Fatalf("top-level completion ended the App Shell: status=%s error=%v", got.status, got.err)
	default:
	}
	if err := shell.DispatchAction("test.same-execution", "tray-menu"); err != nil {
		t.Fatal(err)
	}

	var action message
	select {
	case action = <-messages:
	case got := <-finished:
		t.Fatalf("execution ended before action dispatch: status=%s error=%v", got.status, got.err)
	case <-time.After(3 * time.Second):
		t.Fatal("App Shell action was not dispatched")
	}
	if action.Kind != "action" || action.ExecutionID != executionID || action.Event.ID != "test.same-execution" || action.Event.Source != "tray-menu" {
		t.Fatalf("action message=%+v", action)
	}

	select {
	case got := <-finished:
		if got.err != nil || got.status != ExecutionStatusSucceeded {
			t.Fatalf("unified quit status=%s error=%v", got.status, got.err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("unified App Shell quit did not finish")
	}
	if shell.State() != appshell.StateStopped {
		t.Fatalf("App Shell state after lifecycle cleanup=%s", shell.State())
	}
	if state, ok := driver.WindowState(executionID, "main"); !ok || state.Status != customui.StatusClosed || state.Visible {
		t.Fatalf("Custom UI main window was not closed by App Shell lifecycle cleanup: state=%+v present=%v", state, ok)
	}
}

func TestAppShellWindowlessEntryCompletion(t *testing.T) {
	scriptPath := filepath.Join("testdata", "windowless-tray.js")
	script, err := os.ReadFile(scriptPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"custom", "merge"} {
		t.Run(mode, func(t *testing.T) {
			manifest := appshell.Manifest{
				ID: "com.example.tray", Entry: "main.js", SingleInstance: true,
				Window: appshell.WindowManifest{MainID: "main"},
				Tray: appshell.TrayManifest{Enabled: true, MenuMode: mode, PrimaryAction: appshell.ActionOpen,
					Icons: appshell.TrayIcons{MacOS: "icon.png", Windows: "icon.ico"},
					Menu:  []appshell.MenuItem{{ID: "exit", Label: "Exit", Action: "quit"}},
				},
			}
			shell, err := appshell.New(manifest, nil)
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			shell.SetQuitHook(cancel)
			if err := shell.Start(ctx); err != nil {
				t.Fatal(err)
			}
			driver := customui.NewMemoryDriver()
			executionID := NewExecutionID("windowless")
			var activations int
			result, _, runErr := Run(Request{
				Context: ctx, WorkDir: t.TempDir(), Ext: ".js", ScriptContent: script,
				ExecutionID: executionID, AppShell: shell, EnableCustomUI: true, CustomUIDriver: driver,
				Selection:            TerminalSelection{Mode: "quiet"},
				GracefulCancellation: func() bool { return shell.State() != appshell.StateRunning },
				InternalResultSink: func(value []byte) error {
					if string(value) == `"ready"` {
						return shell.Activate("second-instance")
					}
					var event appshell.ActionEvent
					if err := json.Unmarshal(value, &event); err != nil {
						return err
					}
					if event.ID != appshell.ActionOpen || event.Source != "second-instance" {
						return fmt.Errorf("unexpected activation %+v", event)
					}
					activations++
					shell.DispatchMenuItem("exit", "tray-menu")
					return nil
				},
			})
			if _, ok := driver.WindowState(executionID, "main"); ok {
				t.Fatal("host created a main window")
			}
			if mode == "merge" {
				if runErr == nil || !strings.Contains(runErr.Error(), "without creating window.mainId") || activations != 0 {
					t.Fatalf("missing-window guard: activations=%d error=%v", activations, runErr)
				}
				return
			}
			if ctx.Err() == context.DeadlineExceeded || runErr != nil || result.Status != ExecutionStatusSucceeded || activations != 1 || shell.State() != appshell.StateStopped {
				t.Fatalf("windowless quit: activations=%d state=%s status=%s error=%v", activations, shell.State(), result.Status, runErr)
			}
		})
	}
}

func TestRunJavaScriptTeardownInterruptsWatchWaitRejectionHandler(t *testing.T) {
	workDir := t.TempDir()
	writeRunnerTeardownWAV(t, filepath.Join(workDir, "reference.wav"))
	artifacts, err := PrepareArtifacts(filepath.Join(t.TempDir(), "artifacts"), "audio-watch-teardown", ".js")
	if err != nil {
		t.Fatal(err)
	}

	backend := newRunnerTeardownAudioBackend()
	scriptPath := filepath.Join("..", "..", "tests", "runtime-api", "seams", "audio-pattern-teardown.js")
	scriptContent, err := os.ReadFile(scriptPath)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan struct {
		status ExecutionStatus
		err    error
	}, 1)
	go func() {
		runResult, _, runErr := Run(Request{
			Context:       ctx,
			ExecutionID:   "audio-watch-teardown",
			SourceLabel:   "runner teardown test",
			Ext:           ".js",
			WorkDir:       workDir,
			ScriptContent: scriptContent,
			Artifacts:     artifacts,
			Selection:     TerminalSelection{Mode: "quiet", Categories: map[string]bool{}},
			AudioCaptureBackendFactory: func() automation.AudioCaptureBackend {
				return backend
			},
		})
		result <- struct {
			status ExecutionStatus
			err    error
		}{status: runResult.Status, err: runErr}
	}()

	armedPath := filepath.Join(workDir, "armed")
	deadline := time.Now().Add(2 * time.Second)
	for {
		select {
		case got := <-result:
			t.Fatalf("execution ended before watcher teardown was armed: status=%s error=%v", got.status, got.err)
		default:
		}
		if _, statErr := os.Stat(armedPath); statErr == nil {
			break
		} else if !os.IsNotExist(statErr) {
			t.Fatal(statErr)
		}
		if time.Now().After(deadline) {
			t.Fatal("sound watcher did not arm before cancellation")
		}
		time.Sleep(time.Millisecond)
	}

	canceledAt := time.Now()
	cancel()
	select {
	case got := <-result:
		if got.status != ExecutionStatusCanceled || got.err == nil {
			t.Fatalf("canceled execution status=%s error=%v", got.status, got.err)
		}
		if elapsed := time.Since(canceledAt); elapsed > time.Second {
			t.Fatalf("teardown took %s after cancellation", elapsed)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("watcher.wait rejection handler blocked runtime teardown")
	}
	if active := backend.activeSessions(); active != 0 {
		t.Fatalf("audio capture sessions after teardown = %d, want 0", active)
	}
}

func TestRunBundledModuleTimeoutDrainsAsyncMain(t *testing.T) {
	workDir := t.TempDir()
	entryPath := filepath.Join(workDir, "main.mjs")
	startedPath := filepath.Join(workDir, "started")
	latePath := filepath.Join(workDir, "late")
	startedJSON, err := json.Marshal(startedPath)
	if err != nil {
		t.Fatal(err)
	}
	lateJSON, err := json.Marshal(latePath)
	if err != nil {
		t.Fatal(err)
	}
	module := `export async function main() {
  File.write(` + string(startedJSON) + `, "started");
  await new Promise((resolve) => setTimeout(resolve, 5000));
  File.write(` + string(lateJSON) + `, "late");
}`
	if err := os.WriteFile(entryPath, []byte(module), 0o600); err != nil {
		t.Fatal(err)
	}
	source, err := (scriptloader.ModuleScriptLoader{}).Load(context.Background(), entryPath)
	if err != nil {
		t.Fatal(err)
	}

	result, _, runErr := Run(Request{
		Context: context.Background(), ExecutionID: NewExecutionID("module-timeout"),
		SourceLabel: source.Source, ScriptPath: entryPath, Ext: source.Ext,
		WorkDir: workDir, ScriptContent: source.Content, Timeout: 750 * time.Millisecond,
		Selection: TerminalSelection{Mode: "quiet", Categories: map[string]bool{}},
	})
	if result.Status != ExecutionStatusTimedOut || runErr == nil || !strings.Contains(runErr.Error(), "timed out") {
		t.Fatalf("module timeout status/error = %s / %v", result.Status, runErr)
	}
	if _, err := os.Stat(startedPath); err != nil {
		t.Fatalf("async module main did not start before timeout: %v", err)
	}
	time.Sleep(100 * time.Millisecond)
	if _, err := os.Stat(latePath); !os.IsNotExist(err) {
		t.Fatalf("module async behavior survived timeout: %v", err)
	}
}

type runnerTeardownAudioBackend struct {
	mu       sync.Mutex
	sessions map[*runnerTeardownAudioSession]struct{}
}

func newRunnerTeardownAudioBackend() *runnerTeardownAudioBackend {
	return &runnerTeardownAudioBackend{sessions: map[*runnerTeardownAudioSession]struct{}{}}
}

func (b *runnerTeardownAudioBackend) Name() string { return "runner-teardown-test" }

func (b *runnerTeardownAudioBackend) Capabilities() automation.AudioCaptureCapabilities {
	return automation.AudioCaptureCapabilities{
		Supported:             true,
		Platform:              "test",
		Backend:               b.Name(),
		Verified:              true,
		Permission:            "none",
		SystemMix:             true,
		SelfPlaybackExclusion: "native",
	}
}

func (b *runnerTeardownAudioBackend) Start(_ context.Context, options automation.AudioCaptureOptions, _ automation.AudioCaptureSink) (automation.AudioCaptureSession, error) {
	session := &runnerTeardownAudioSession{
		owner: b,
		info: automation.AudioCaptureSessionInfo{
			ID:             "runner-teardown-session",
			Backend:        b.Name(),
			SourceScope:    "system-mix",
			SourceVerified: true,
			SampleRate:     options.SampleRate,
			Channels:       options.Channels,
			StartedAt:      time.Now().UTC(),
		},
	}
	b.mu.Lock()
	b.sessions[session] = struct{}{}
	b.mu.Unlock()
	return session, nil
}

func (b *runnerTeardownAudioBackend) Close() error {
	b.mu.Lock()
	sessions := make([]*runnerTeardownAudioSession, 0, len(b.sessions))
	for session := range b.sessions {
		sessions = append(sessions, session)
	}
	b.mu.Unlock()
	for _, session := range sessions {
		_ = session.Stop(context.Background())
	}
	return nil
}

func (*runnerTeardownAudioBackend) Wait(context.Context) error { return nil }

func (b *runnerTeardownAudioBackend) activeSessions() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.sessions)
}

type runnerTeardownAudioSession struct {
	owner   *runnerTeardownAudioBackend
	info    automation.AudioCaptureSessionInfo
	stopped bool
}

func (s *runnerTeardownAudioSession) Info() automation.AudioCaptureSessionInfo { return s.info }

func (*runnerTeardownAudioSession) Wait(context.Context) error { return nil }

func (s *runnerTeardownAudioSession) Stop(context.Context) error {
	s.owner.mu.Lock()
	defer s.owner.mu.Unlock()
	if !s.stopped {
		s.stopped = true
		delete(s.owner.sessions, s)
	}
	return nil
}

func writeRunnerTeardownWAV(t *testing.T, path string) {
	t.Helper()
	const (
		sampleRate  = 48000
		sampleCount = sampleRate / 4
	)
	dataSize := sampleCount * 2
	content := make([]byte, 44+dataSize)
	copy(content[0:4], "RIFF")
	binary.LittleEndian.PutUint32(content[4:8], uint32(36+dataSize))
	copy(content[8:12], "WAVE")
	copy(content[12:16], "fmt ")
	binary.LittleEndian.PutUint32(content[16:20], 16)
	binary.LittleEndian.PutUint16(content[20:22], 1)
	binary.LittleEndian.PutUint16(content[22:24], 1)
	binary.LittleEndian.PutUint32(content[24:28], sampleRate)
	binary.LittleEndian.PutUint32(content[28:32], sampleRate*2)
	binary.LittleEndian.PutUint16(content[32:34], 2)
	binary.LittleEndian.PutUint16(content[34:36], 16)
	copy(content[36:40], "data")
	binary.LittleEndian.PutUint32(content[40:44], uint32(dataSize))
	for index := 0; index < sampleCount; index++ {
		sample := int16(math.Round(0.6 * math.Sin(2*math.Pi*660*float64(index)/sampleRate) * 32767))
		binary.LittleEndian.PutUint16(content[44+index*2:46+index*2], uint16(sample))
	}
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
}

// Production Runner fixture only. Public assertions stay in formal Runtime JS.
func TestRunJavaScriptEventsDeferredCountersPrivateBackendSeam(t *testing.T) {
	root, err := filepath.Abs(filepath.Join("..", "..", ".runtime", "tests", "mcp-depth", "deadline-events", "runner"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	workDir, err := os.MkdirTemp(root, "run-")
	if err != nil {
		t.Fatal(err)
	}
	script, err := os.ReadFile(filepath.Join("..", "..", "tests", "runtime-api", "seams", "events-deferred-counters.js"))
	if err != nil {
		t.Fatal(err)
	}
	artifacts, err := PrepareArtifacts(filepath.Join(workDir, "artifacts"), "events-counters", ".js")
	if err != nil {
		t.Fatal(err)
	}
	backend := &runnerCounterEventBackend{}
	var evidence []byte
	result, _, runErr := Run(Request{
		Context: context.Background(), ExecutionID: "events-counters", SourceLabel: "synthetic Events counters Runner seam",
		Ext: ".js", WorkDir: workDir, ScriptContent: script, Artifacts: artifacts, Timeout: 5 * time.Second,
		Selection:                  TerminalSelection{Mode: "quiet", Categories: map[string]bool{}},
		DesktopEventBackendFactory: func() automation.DesktopEventBackend { return backend },
		InternalResultSink: func(value []byte) error {
			var message struct {
				Kind  string `json:"kind"`
				Count int    `json:"count"`
			}
			if err := json.Unmarshal(value, &message); err != nil {
				return err
			}
			switch message.Kind {
			case "emit":
				return backend.emitBatch(message.Count)
			case "checkpoint":
				backend.mu.Lock()
				defer backend.mu.Unlock()
				if backend.emit != nil {
					return fmt.Errorf("synthetic backend listener retained after unsubscribe")
				}
			case "result":
				evidence = append([]byte(nil), value...)
			default:
				return fmt.Errorf("unknown fixture control %q", message.Kind)
			}
			return nil
		},
	})
	if runErr != nil || result.Status != ExecutionStatusSucceeded {
		t.Fatalf("Events Runner seam status=%s error=%v artifacts=%s", result.Status, runErr, workDir)
	}
	if len(evidence) == 0 {
		t.Fatal("formal JS did not complete its assertions")
	}
	t.Logf("Runner synthetic evidence: %s", evidence)
	if err := os.WriteFile(filepath.Join(workDir, "result.json"), evidence, 0600); err != nil {
		t.Fatal(err)
	}
	log, err := os.ReadFile(artifacts.EventLogPath)
	if err != nil {
		t.Fatal(err)
	}
	foundCleanup := false
	for _, line := range strings.Split(strings.TrimSpace(string(log)), "\n") {
		var event RunEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		if event.Kind != "cleanup" || event.Message != "runtime async resources drained" {
			continue
		}
		foundCleanup = true
		for _, key := range []string{"eventSubscriptions", "eventPending", "timers", "workers", "promiseCallbacks"} {
			if value, ok := event.Fields[key].(float64); !ok || value != 0 {
				t.Fatalf("private cleanup counter %s=%v", key, event.Fields[key])
			}
		}
	}
	if !foundCleanup {
		t.Fatal("Runner did not publish its private cleanup counters")
	}
	backend.mu.Lock()
	defer backend.mu.Unlock()
	if backend.ordinal != 13 || backend.starts != 5 || backend.stops != 5 || backend.closes != 1 || backend.waits != 1 || backend.emit != nil {
		t.Fatalf("private backend lifecycle writes/start/stop/close/wait/active=%d/%d/%d/%d/%d/%t", backend.ordinal, backend.starts, backend.stops, backend.closes, backend.waits, backend.emit != nil)
	}
	t.Logf("private backend cleaned; artifacts=%s", workDir)
}

type runnerCounterEventBackend struct {
	mu                                    sync.Mutex
	emit                                  func(automation.DesktopEvent)
	ordinal, starts, stops, closes, waits int
}

func (*runnerCounterEventBackend) Capabilities() map[automation.DesktopEventType]automation.DesktopEventCapability {
	return map[automation.DesktopEventType]automation.DesktopEventCapability{automation.DesktopEventDisplayChanged: {Supported: true, Backend: "synthetic-counter", Platform: "test"}}
}
func (b *runnerCounterEventBackend) Subscribe(_ context.Context, _ automation.DesktopEventType, emit func(automation.DesktopEvent), _ func(error)) (automation.DesktopEventBackendHandle, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.starts++
	b.emit = emit
	return &runnerCounterEventHandle{backend: b}, nil
}
func (b *runnerCounterEventBackend) emitBatch(count int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.emit == nil || count < 1 || count > 4 {
		return fmt.Errorf("invalid synthetic event batch")
	}
	for i := 0; i < count; i++ {
		b.ordinal++
		b.emit(automation.DesktopEvent{Type: automation.DesktopEventDisplayChanged, Backend: "synthetic-counter", Data: map[string]interface{}{"ordinal": b.ordinal}})
	}
	return nil
}
func (b *runnerCounterEventBackend) Close() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closes++
	b.emit = nil
	return nil
}
func (b *runnerCounterEventBackend) Wait() { b.mu.Lock(); defer b.mu.Unlock(); b.waits++ }

type runnerCounterEventHandle struct {
	backend *runnerCounterEventBackend
	once    sync.Once
}

func (h *runnerCounterEventHandle) Unsubscribe() error {
	h.once.Do(func() { h.backend.mu.Lock(); defer h.backend.mu.Unlock(); h.backend.stops++; h.backend.emit = nil })
	return nil
}
