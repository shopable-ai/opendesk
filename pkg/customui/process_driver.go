package customui

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"opendesk/internal/macosbundle"
	"opendesk/pkg/customui/toolbar"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	defaultHostStartupTimeout   = 5 * time.Second
	defaultHostRequestTimeout   = 10 * time.Second
	defaultHostShutdownTimeout  = 2 * time.Second
	defaultHostForceExitTimeout = 2 * time.Second
)

var nativeSessionLease = make(chan struct{}, 1)

type ProcessDriverOptions struct {
	HostPath         string
	Stderr           io.Writer
	StartupTimeout   time.Duration
	ShutdownTimeout  time.Duration
	ForceExitTimeout time.Duration
	// ShutdownTimeout and ForceExitTimeout are internal lifecycle test seams.
	// Product callers leave them unset so bounded production defaults apply.
	// Platform is an internal cross-platform behavior test seam. Product
	// callers leave it empty so runtime.GOOS remains authoritative.
	Platform string
	// Command is an internal test seam. Production callers leave it nil.
	Command func(path string) *exec.Cmd
	// FileDropHandler is an internal first-party hook. Native file URLs are
	// validated before delivery and are never exposed to page JavaScript.
	FileDropHandler func(FileDropEvent)
	// VerifyHost is a first-party identity gate run against the actual child
	// before it can send UI events. It is never set by script or manifest.
	VerifyHost func(path string, pid int) error
}

// ProcessDriver speaks versioned NDJSON to a native UI child process. Its
// reader goroutine only exchanges plain Go values; it never owns Goja state.
type ProcessDriver struct {
	opts ProcessDriverOptions

	mu               sync.RWMutex
	process          hostProcess
	stdin            io.WriteCloser
	pending          map[string]pendingHostCall
	sinks            map[string]*processWindow
	controls         map[string]map[string]struct{}
	sequences        map[string]uint64
	ready            chan struct{}
	readyOnce        sync.Once
	exited           chan struct{}
	startErr         error
	fatalErr         error
	helloReceived    bool
	hostCapabilities protocolCapabilities
	started          bool
	closed           bool
	leased           bool
	fileDropHandler  func(FileDropEvent)

	writeGate operationGate
	nextID    atomic.Uint64
}

func NewProcessDriver(opts ProcessDriverOptions) *ProcessDriver {
	if opts.StartupTimeout <= 0 {
		opts.StartupTimeout = defaultHostStartupTimeout
		// Cold launches of the self-contained .NET host on Windows can
		// exceed five seconds before it sends its first protocol frame.
		if opts.platform() == "windows" {
			opts.StartupTimeout = 20 * time.Second
		}
	}
	if opts.ShutdownTimeout <= 0 {
		opts.ShutdownTimeout = defaultHostShutdownTimeout
	}
	if opts.ForceExitTimeout <= 0 {
		opts.ForceExitTimeout = defaultHostForceExitTimeout
	}
	if opts.Stderr == nil {
		opts.Stderr = os.Stderr
	}
	return &ProcessDriver{
		opts: opts, pending: map[string]pendingHostCall{}, sinks: map[string]*processWindow{}, fileDropHandler: opts.FileDropHandler,
		controls: map[string]map[string]struct{}{}, sequences: map[string]uint64{}, writeGate: make(operationGate, 1),
	}
}

// SetFileDropHandler installs the first-party native file-drop sink after the
// driver has been constructed. This keeps App Mode initialization order
// explicit while preserving one shared native host for the product UI.
func (d *ProcessDriver) SetFileDropHandler(handler func(FileDropEvent)) {
	d.mu.Lock()
	d.fileDropHandler = handler
	d.mu.Unlock()
}

func (d *ProcessDriver) Capabilities(context.Context) Capabilities {
	platform := d.platform()
	available := platform == "darwin" || platform == "windows"
	reason := ""
	if !available {
		reason = "custom UI requires a macOS AppKit or Windows native host"
	} else if d.opts.Command == nil {
		if _, err := resolveUIHostPath(d.opts.HostPath); err != nil {
			available = false
			reason = err.Error()
		}
	}
	trusted := available && platform == "darwin"
	dynamicChrome := false
	if available && platform == "windows" {
		trusted, _ = d.windowsTrustedCapability()
		dynamicChrome = trusted && d.supportsDynamicChrome()
	}
	return Capabilities{
		ProtocolVersion: ProtocolVersion, Enabled: true, Available: available,
		Platform: platform, Driver: "native-process", MaxSessions: 1,
		Window: map[string]bool{
			"trustedWindow": trusted, "dynamicChrome": dynamicChrome, "position": available, "placement": available, "relativePlacement": available, "size": available, "alwaysOnTop": available,
			"draggable": available, "chrome": available, "keyEvents": available, "interactionGroup": available, "nativeIdentity": available, "notify": available,
		},
		Controls: []string{"button", "text", "img", "switch", "input", "select", "container"},
		Reason:   reason,
	}
}

func (d *ProcessDriver) probeCapabilities(ctx context.Context) (Capabilities, error) {
	if d.platform() == "windows" {
		if err := d.ensureStarted(ctx); err != nil {
			return Capabilities{}, err
		}
	}
	return d.Capabilities(ctx), nil
}

func (d *ProcessDriver) ResourceCounts() DriverResourceCounts {
	d.mu.RLock()
	counts := d.resourceCountsLocked("")
	d.mu.RUnlock()
	return counts
}

// HostExit observes the shared child after a window has been created. It does
// not take ownership of the host or of any other window's resources.
func (d *ProcessDriver) HostExit() <-chan struct{} {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.exited
}

func (d *ProcessDriver) VerifiedHostReady() bool {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.opts.VerifyHost != nil && d.process != nil && d.helloReceived && !d.closed && d.fatalErr == nil
}

func (d *ProcessDriver) ResourceCountsForSession(sessionID string) DriverResourceCounts {
	d.mu.RLock()
	counts := d.resourceCountsLocked(sessionID)
	d.mu.RUnlock()
	return counts
}

func (d *ProcessDriver) resourceCountsLocked(sessionID string) DriverResourceCounts {
	sinks := len(d.sinks)
	if sessionID != "" {
		sinks = 0
		prefix := sessionID + "/"
		for key := range d.sinks {
			if strings.HasPrefix(key, prefix) {
				sinks++
			}
		}
	}
	counts := DriverResourceCounts{Sinks: sinks}
	started := d.process != nil
	exited := d.exited
	if started && (sessionID == "" || sinks > 0) {
		if exited == nil {
			counts.HostProcesses = 1
		} else {
			select {
			case <-exited:
			default:
				counts.HostProcesses = 1
			}
		}
	}
	return counts
}

func (d *ProcessDriver) supportsDynamicChrome() bool {
	d.mu.RLock()
	defer d.mu.RUnlock()
	return d.platform() == "windows" && d.helloReceived && !d.closed && d.hostCapabilities.TrustedWindow && d.hostCapabilities.DynamicChrome
}

func (d *ProcessDriver) windowsTrustedCapability() (bool, string) {
	d.mu.RLock()
	defer d.mu.RUnlock()
	if !d.helloReceived || d.closed || d.fatalErr != nil || d.startErr != nil {
		return false, "a running compatible Windows native UI host is required"
	}
	if d.hostCapabilities.TrustedWindow {
		return true, ""
	}
	if reason := d.hostCapabilities.TrustedWindowReason; reason != "" {
		return false, reason
	}
	return false, "the Windows native UI host does not advertise trustedWindow; update the OpenDesk UI host"
}

func windowsTrustedError(id, message string) *Error {
	return &Error{Code: CodeUnsupportedCapability, Operation: "createTrustedWindow", WindowID: id, Capability: "trustedWindow", Message: message}
}

func (d *ProcessDriver) Create(ctx context.Context, sessionID string, spec WindowSpec, sink func(Event)) (DriverWindow, error) {
	platform := d.platform()
	windowsTrusted := spec.Trusted != nil && platform == "windows"
	if spec.Trusted != nil && platform != "darwin" && !windowsTrusted {
		return nil, &Error{Code: CodeUnsupportedPlatform, Operation: "createTrustedWindow", Capability: "trustedWindow", Message: "trusted windows require macOS or Windows"}
	}
	if windowsTrusted && ((spec.Kind != "" && spec.Kind != "normal") || (spec.Chrome != "" && spec.Chrome != "system") ||
		spec.Draggable || spec.ResizableWidth || spec.CornerRadius != 0) {
		return nil, windowsTrustedError(spec.ID, "Windows trusted windows require normal kind and system chrome, without draggable, resizableWidth, or cornerRadius options")
	}
	if platform != "darwin" && platform != "windows" && d.opts.Command == nil {
		return nil, &Error{Code: CodeUnsupportedPlatform, Operation: "createWindow", WindowID: spec.ID, Capability: "ui", Message: "custom UI v1 is not available on " + platform}
	}
	if platform != "darwin" && spec.Toolbar != nil {
		for _, item := range spec.Toolbar.Items {
			if item.Control != nil && item.Control.HasMacSelectOptions() {
				return nil, &Error{Code: CodeUnsupportedCapability, Operation: "createWindow", WindowID: spec.ID, TargetID: item.ID, Capability: item.Type, Message: "option separatorBefore and disabled require macOS"}
			}
		}
	}
	if err := d.ensureStarted(ctx); err != nil {
		if spec.Toolbar != nil {
			err = withoutCreateRegistration(err)
		}
		return nil, err
	}
	if windowsTrusted {
		if supported, reason := d.windowsTrustedCapability(); !supported {
			return nil, windowsTrustedError(spec.ID, reason)
		}
	}
	key := windowKey(sessionID, spec.ID)
	window := &processWindow{driver: d, sessionID: sessionID, id: spec.ID, sink: sink, activateHost: platform == "windows" && shouldActivateHost(spec), trusted: spec.Trusted != nil, requireCloseProof: platform == "darwin" && spec.Toolbar != nil}
	d.mu.Lock()
	if _, exists := d.sinks[key]; exists {
		d.mu.Unlock()
		return nil, &Error{Code: CodeDuplicateID, Operation: "createWindow", WindowID: spec.ID, Message: "window id already exists in native host"}
	}
	d.sinks[key] = window
	controlIDs := make(map[string]struct{}, len(spec.Controls))
	for _, control := range spec.Controls {
		controlIDs[control.ID] = struct{}{}
	}
	d.controls[key] = controlIDs
	d.sequences[key] = 0
	d.mu.Unlock()

	var state WindowState
	var mayOwnNativeWindow bool
	if err := d.callNative(ctx, sessionID, spec.ID, "create", spec, &state, nil, &mayOwnNativeWindow, window); err != nil {
		if mayOwnNativeWindow {
			// A lost reply leaves a potentially registered native ID. The session
			// owns the ordered close and retains this handle if cleanup fails.
			return window, err
		}
		d.mu.Lock()
		d.removeWindowLocked(key, window)
		d.mu.Unlock()
		if window.requireCloseProof && !window.closeObserved.Load() {
			err = withoutCreateRegistration(err)
		}
		return nil, err
	}
	return window, nil
}

func (d *ProcessDriver) platform() string {
	return d.opts.platform()
}

func (opts ProcessDriverOptions) platform() string {
	if platform := strings.TrimSpace(opts.Platform); platform != "" {
		return platform
	}
	return runtime.GOOS
}

func (d *ProcessDriver) CloseSession(ctx context.Context, sessionID string) error {
	d.mu.RLock()
	processStarted := d.process != nil
	fatal := d.fatalErr
	d.mu.RUnlock()
	if !processStarted || d.hostExited() {
		d.clearSessionResources(sessionID)
		return nil
	}
	if fatal != nil {
		return withUIErrorContext(fatal, "closeSession", "", "")
	}
	var states []WindowState
	if err := d.call(ctx, sessionID, "", "closeSession", nil, &states); err != nil {
		return err
	}
	d.clearSessionResources(sessionID)
	return nil
}

func (d *ProcessDriver) clearSessionResources(sessionID string) {
	d.mu.Lock()
	for key, window := range d.sinks {
		if len(key) > len(sessionID) && key[:len(sessionID)+1] == sessionID+"/" {
			d.removeWindowLocked(key, window)
		}
	}
	d.mu.Unlock()
}

func (d *ProcessDriver) removeWindowLocked(key string, window *processWindow) {
	if d.sinks[key] != window {
		return
	}
	if d.pending[window.createRequestID].abandoned {
		delete(d.pending, window.createRequestID)
	}
	delete(d.sinks, key)
	delete(d.controls, key)
	delete(d.sequences, key)
}

func (d *ProcessDriver) Close() error {
	d.mu.Lock()
	if d.closed {
		exited := d.exited
		processStarted := d.process != nil
		d.mu.Unlock()
		if !processStarted {
			return nil
		}
		return d.awaitHostExit(exited, d.opts.ShutdownTimeout+d.opts.ForceExitTimeout, "shutdown")
	}
	d.closed = true
	processStarted := d.process != nil
	d.mu.Unlock()
	if !processStarted {
		d.clearAllWindowResources()
		d.releaseLease()
		return nil
	}

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), d.opts.ShutdownTimeout)
	shutdownErr := d.call(shutdownCtx, "", "", "shutdown", nil, nil)
	if shutdownErr != nil {
		// A failed shutdown request cannot make forward progress. Enter the
		// bounded forced-termination path immediately instead of spending the
		// remainder of the graceful deadline waiting for a response that failed.
		cancelShutdown()
	}

	d.mu.RLock()
	process := d.process
	stdin := d.stdin
	exited := d.exited
	d.mu.RUnlock()
	if exited != nil {
		select {
		case <-exited:
			cancelShutdown()
		case <-shutdownCtx.Done():
			cancelShutdown()
			// Terminate independently of the write gate and any in-flight pipe IO.
			var killErr error
			if process != nil {
				killErr = process.Kill()
			}
			if stdin != nil {
				go stdin.Close()
			}
			forceCtx, cancelForce := context.WithTimeout(context.Background(), d.opts.ForceExitTimeout)
			select {
			case <-exited:
				cancelForce()
			case <-forceCtx.Done():
				forceErr := forceCtx.Err()
				cancelForce()
				// Do not release the process-wide native lease here. The host has
				// not been observed exiting, so allowing another host to start could
				// create two live native sessions. handleExit releases the lease when
				// Wait eventually proves that the owned process is gone.
				return &Error{
					Code: CodeDriverFailure, Operation: "shutdown",
					Message: "native UI host did not exit after forced termination",
					Cause:   errors.Join(killErr, forceErr),
				}
			}
		}
	} else {
		cancelShutdown()
	}
	d.clearAllWindowResources()
	d.releaseLease()
	return nil
}

func (d *ProcessDriver) clearAllWindowResources() {
	d.mu.Lock()
	d.sinks = map[string]*processWindow{}
	d.controls = map[string]map[string]struct{}{}
	d.sequences = map[string]uint64{}
	d.mu.Unlock()
}

func (d *ProcessDriver) ensureStarted(ctx context.Context) error {
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		return &Error{Code: CodeCanceled, Operation: "startHost", Message: "custom UI driver is closed"}
	}
	if d.started {
		d.mu.Unlock()
		return d.waitReady(ctx)
	}
	d.started = true
	d.ready = make(chan struct{})
	d.exited = make(chan struct{})
	d.mu.Unlock()

	select {
	case nativeSessionLease <- struct{}{}:
		d.mu.Lock()
		d.leased = true
		d.mu.Unlock()
	default:
		d.failStart(&Error{Code: CodeBusy, Operation: "startHost", Message: "custom UI v1 allows one active native session"})
		return d.waitReady(ctx)
	}

	path, err := resolveUIHostPath(d.opts.HostPath)
	if err != nil && d.opts.Command == nil {
		d.failStart(err)
		d.releaseLease()
		return d.waitReady(ctx)
	}

	var process hostProcess
	var stdin io.WriteCloser
	var stdout io.ReadCloser

	// Serialize the final closed check, OS process creation, and ownership
	// publication with Close(). Without this boundary, Close could observe
	// process == nil and return while a concurrent start was still capable of
	// materializing an unowned native host immediately afterwards.
	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		d.failStart(&Error{Code: CodeCanceled, Operation: "startHost", Message: "custom UI driver is closed"})
		d.releaseLease()
		return d.waitReady(ctx)
	}
	if d.opts.Command != nil {
		process, stdin, stdout, err = startCommandHostProcess(d.opts.Command(path), d.opts.Stderr)
	} else {
		process, stdin, stdout, err = startPlatformHostProcess(path, d.opts.Stderr)
	}
	if err == nil {
		d.process = process
		d.stdin = stdin
	}
	d.mu.Unlock()
	if err != nil {
		d.failStart(wrapDriver("startHost", "", err))
		d.releaseLease()
		return d.waitReady(ctx)
	}
	if d.opts.VerifyHost != nil {
		if err := d.opts.VerifyHost(path, process.PID()); err != nil {
			failure := wrapDriver("verifyHost", "", err)
			d.failStart(failure)
			_ = stdin.Close()
			_ = stdout.Close()
			_ = process.Kill()
			d.handleExit(process.Wait())
			return failure
		}
	}
	go d.readFrames(stdout)
	go func() {
		err := process.Wait()
		d.handleExit(err)
	}()

	startupCtx, cancel := context.WithTimeout(ctx, d.opts.StartupTimeout)
	defer cancel()
	if err := d.waitReady(startupCtx); err != nil {
		_ = process.Kill()
		return err
	}
	return nil
}

func (d *ProcessDriver) waitReady(ctx context.Context) error {
	d.mu.RLock()
	ready := d.ready
	d.mu.RUnlock()
	select {
	case <-ready:
		d.mu.RLock()
		err := d.startErr
		d.mu.RUnlock()
		return err
	case <-ctx.Done():
		return &Error{Code: CodeCanceled, Operation: "startHost", Message: "waiting for custom UI host", Cause: ctx.Err()}
	}
}

func (d *ProcessDriver) failStart(err error) {
	d.mu.Lock()
	d.startErr = err
	ready := d.ready
	d.mu.Unlock()
	d.readyOnce.Do(func() { close(ready) })
}

func (d *ProcessDriver) readFrames(reader io.Reader) {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64*1024), 8*1024*1024)
	for scanner.Scan() {
		var frame protocolFrame
		if err := json.Unmarshal(scanner.Bytes(), &frame); err != nil {
			d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI host emitted invalid JSON", Cause: err})
			return
		}
		if frame.Version != ProtocolVersion {
			d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI protocol mismatch: " + frame.Version})
			return
		}
		switch frame.Kind {
		case protocolKindHello:
			d.mu.Lock()
			if d.helloReceived {
				d.mu.Unlock()
				d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI host emitted more than one hello frame"})
				return
			}
			d.helloReceived = true
			if frame.Capabilities != nil {
				d.hostCapabilities = *frame.Capabilities
			}
			ready := d.ready
			d.mu.Unlock()
			d.readyOnce.Do(func() { close(ready) })
		case protocolKindResponse:
			d.mu.Lock()
			pending := d.pending[frame.RequestID]
			delete(d.pending, frame.RequestID)
			// AppKit sends INVALID_SPEC for toolbar create only before registration.
			// A registered window still requires a terminal close event or host exit.
			if window := pending.toolbarCreate; window != nil && !frame.OK && frame.Error != nil &&
				frame.Error.Code == CodeInvalidSpec && frame.Error.Operation == "create" && frame.Error.WindowID == window.id {
				window.createRejected.Store(true)
			}
			if frame.OK && frame.Error == nil && pending.controls != nil && d.sinks[pending.windowKey] != nil {
				// Install the replacement event allowlist before reading any
				// events emitted by the newly attached native buttons.
				d.controls[pending.windowKey] = pending.controls
			}
			d.mu.Unlock()
			if pending.response != nil {
				pending.response <- frame
			}
		case protocolKindEvent:
			if frame.Event == nil {
				d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI host emitted an empty event frame"})
				return
			}
			d.mu.RLock()
			key := windowKey(frame.Event.SessionID, frame.Event.WindowID)
			window := d.sinks[key]
			controls := d.controls[key]
			lastSequence := d.sequences[key]
			fileDropHandler := d.fileDropHandler
			d.mu.RUnlock()
			if window == nil {
				d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: frame.Event.WindowID, TargetID: frame.Event.TargetID, Message: "native UI host emitted an event for an unknown window"})
				return
			}
			if frame.Event.Type == "message" && !window.trusted {
				d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: window.id, Message: "native UI host emitted a trusted message for an ordinary window"})
				return
			}
			if frame.Event.Type == "fileDrop" {
				if err := validateFileDropEvent(*frame.Event, lastSequence); err != nil {
					d.failTransport(err)
					return
				}
				d.mu.Lock()
				d.sequences[key] = frame.Event.Sequence
				d.mu.Unlock()
				if fileDropHandler != nil {
					paths := append([]string(nil), frame.Event.Paths...)
					fileDropHandler(FileDropEvent{SessionID: frame.Event.SessionID, WindowID: frame.Event.WindowID, Paths: paths})
				}
				continue
			}
			if err := validateHostEvent(*frame.Event, controls, lastSequence); err != nil {
				d.failTransport(err)
				return
			}
			d.mu.Lock()
			d.sequences[key] = frame.Event.Sequence
			if frame.Event.Type == "close" {
				window.closeObserved.Store(true)
				d.removeWindowLocked(key, window)
			}
			d.mu.Unlock()
			if window.sink != nil {
				window.sink(*frame.Event)
			}
		default:
			d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI host emitted an unknown frame kind"})
			return
		}
	}
	if err := scanner.Err(); err != nil {
		d.failTransport(&Error{Code: CodeDriverFailure, Operation: "readHost", Message: "native UI protocol stream failed", Cause: err})
	}
}

func (d *ProcessDriver) handleExit(err error) {
	d.mu.Lock()
	exited := d.exited
	closed := d.closed
	d.mu.Unlock()
	if !closed {
		if err == nil {
			err = errors.New("native UI host exited unexpectedly")
		}
		d.failTransport(&Error{Code: CodeDriverFailure, Operation: "hostExit", Message: "native UI host exited", Cause: err})
	} else {
		d.failAll(&Error{Code: CodeCanceled, Operation: "hostExit", Message: "native UI host exited during shutdown", Cause: err})
	}
	d.clearAllWindowResources()
	if exited != nil {
		close(exited)
	}
	d.releaseLease()
}

func (d *ProcessDriver) failTransport(err error) {
	d.mu.Lock()
	if d.fatalErr != nil {
		d.mu.Unlock()
		return
	}
	d.fatalErr = err
	if d.startErr == nil {
		d.startErr = d.fatalErr
	}
	ready := d.ready
	stdin := d.stdin
	process := d.process
	d.mu.Unlock()
	if ready != nil {
		d.readyOnce.Do(func() { close(ready) })
	}
	d.failAll(err)
	if process != nil {
		_ = process.Kill()
	}
	if stdin != nil {
		go stdin.Close()
	}
}

func (d *ProcessDriver) hostExited() bool {
	select {
	case <-d.HostExit():
		return true
	default:
		return false
	}
}

func (d *ProcessDriver) awaitHostExit(exited <-chan struct{}, timeout time.Duration, operation string) error {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	select {
	case <-exited:
		return nil
	case <-ctx.Done():
		return &Error{Code: CodeDriverFailure, Operation: operation, Message: "native UI host exit was not confirmed", Cause: ctx.Err()}
	}
}

func validateHostEvent(event Event, controls map[string]struct{}, lastSequence uint64) error {
	if event.Sequence == 0 {
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "native UI event sequence must be positive"}
	}
	if event.Sequence <= lastSequence {
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "native UI event sequence must be strictly increasing"}
	}
	switch event.Type {
	case "click", "change", "input":
		if _, exists := controls[event.TargetID]; !exists || event.TargetID == "" {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "native UI event target is not a declared control"}
		}
	case "message":
		if event.TargetID != "" {
			return &Error{Code: CodeDriverFailure, Message: "invalid trusted message"}
		}
	case "move", "resize", "key", "interactionOutside", "close", "appQuit", "appWindowHidden":
		if event.TargetID != "" {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "window event must not identify a control target"}
		}
		if event.Type == "key" && event.Fields == nil {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "key event fields are required"}
		}
	case "measurement.pointerdown", "measurement.pointermove", "measurement.pointerup", "measurement.key":
		if _, exists := controls[event.TargetID]; !exists || event.TargetID == "" {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "measurement event target is not a declared control"}
		}
		if event.Fields == nil {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "measurement event fields are required"}
		}
	default:
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, TargetID: event.TargetID, Message: "native UI host emitted an unsupported event type"}
	}
	return nil
}

func validateFileDropEvent(event Event, lastSequence uint64) error {
	if event.Sequence == 0 {
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop sequence must be positive"}
	}
	if event.Sequence <= lastSequence {
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop sequence must be strictly increasing"}
	}
	if event.TargetID != "" || len(event.Paths) == 0 || len(event.Paths) > 32 {
		return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop paths are invalid"}
	}
	seen := make(map[string]struct{}, len(event.Paths))
	for _, path := range event.Paths {
		if path == "" || len(path) > 4096 || strings.IndexByte(path, 0) >= 0 || !filepath.IsAbs(path) {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop path must be an absolute bounded path"}
		}
		ext := strings.ToLower(filepath.Ext(path))
		if ext != ".odflow" && ext != ".js" && ext != ".mjs" {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop path has an unsupported extension"}
		}
		clean := filepath.Clean(path)
		if _, exists := seen[clean]; exists {
			return &Error{Code: CodeDriverFailure, Operation: "readHostEvent", WindowID: event.WindowID, Message: "native UI file-drop paths must be unique"}
		}
		seen[clean] = struct{}{}
	}
	return nil
}

func (d *ProcessDriver) failAll(err error) {
	d.mu.Lock()
	pending := d.pending
	d.pending = map[string]pendingHostCall{}
	d.mu.Unlock()
	frame := protocolFrame{Version: ProtocolVersion, Kind: protocolKindResponse, Error: protocolFailure(err)}
	for _, call := range pending {
		call.response <- frame
	}
}

type pendingHostCall struct {
	response      chan protocolFrame
	windowKey     string
	controls      map[string]struct{}
	toolbarCreate *processWindow
	abandoned     bool
}

func (d *ProcessDriver) call(ctx context.Context, sessionID, windowID, operation string, payload any, result any) error {
	return d.callWithControls(ctx, sessionID, windowID, operation, payload, result, nil)
}

func (d *ProcessDriver) callWithControls(ctx context.Context, sessionID, windowID, operation string, payload any, result any, controls map[string]struct{}) error {
	return d.callNative(ctx, sessionID, windowID, operation, payload, result, controls, nil, nil)
}

func (d *ProcessDriver) callNative(ctx context.Context, sessionID, windowID, operation string, payload any, result any, controls map[string]struct{}, mayOwnNativeWindow *bool, createdWindow *processWindow) error {
	ctx, cancel := context.WithTimeout(ctx, defaultHostRequestTimeout)
	defer cancel()
	payloadJSON, err := marshalPayload(payload)
	if err != nil {
		return err
	}
	requestID := strconv.FormatUint(d.nextID.Add(1), 10)
	frame := protocolFrame{
		Version: ProtocolVersion, Kind: protocolKindRequest, RequestID: requestID,
		SessionID: sessionID, WindowID: windowID, Operation: operation, Payload: payloadJSON,
	}
	data, err := json.Marshal(frame)
	if err != nil {
		return err
	}
	response := make(chan protocolFrame, 1)
	pending := pendingHostCall{response: response, windowKey: windowKey(sessionID, windowID), controls: controls}
	if createdWindow != nil && createdWindow.requireCloseProof {
		pending.toolbarCreate = createdWindow
	}
	if err := d.writeRequest(ctx, frame, append(data, '\n'), pending, mayOwnNativeWindow); err != nil {
		return err
	}
	select {
	case reply := <-response:
		if reply.Error != nil {
			if mayOwnNativeWindow != nil {
				d.mu.RLock()
				// Native create errors precede registration or follow the
				// terminal close event. Synthetic transport errors do not
				// give either guarantee.
				*mayOwnNativeWindow = d.fatalErr != nil
				d.mu.RUnlock()
			}
			return withUIErrorContext(reply.Error.asError(), operation, windowID, "")
		}
		if !reply.OK {
			return &Error{Code: CodeDriverFailure, Operation: operation, WindowID: windowID, Message: "native UI host returned an unsuccessful response"}
		}
		if result != nil && len(reply.Result) != 0 && string(reply.Result) != "null" {
			if err := json.Unmarshal(reply.Result, result); err != nil {
				return &Error{Code: CodeDriverFailure, Operation: operation, WindowID: windowID, Message: "decode native UI response", Cause: err}
			}
		}
		return nil
	case <-ctx.Done():
		// A sent replacement can still commit. A toolbar create can still
		// produce the rejection needed to reconcile its fixed ID.
		if controls == nil {
			d.mu.Lock()
			if pending, exists := d.pending[requestID]; exists {
				if pending.toolbarCreate != nil && d.sinks[pending.windowKey] == pending.toolbarCreate {
					pending.abandoned = true
					d.pending[requestID] = pending
				} else {
					delete(d.pending, requestID)
				}
			}
			d.mu.Unlock()
		}
		return &Error{Code: CodeCanceled, Operation: operation, WindowID: windowID, Message: "custom UI operation canceled", Cause: ctx.Err()}
	}
}

// Own the pipe until the entire frame is written or the transport is terminal.
// A response timeout after a complete write leaves the stream usable and the
// next request ordered behind the effects of that frame in the native host.
func (d *ProcessDriver) writeRequest(ctx context.Context, frame protocolFrame, data []byte, pending pendingHostCall, mayOwnNativeWindow *bool) error {
	if err := d.writeGate.lock(ctx, frame.Operation, frame.WindowID); err != nil {
		return err
	}
	defer d.writeGate.unlock()

	d.mu.Lock()
	if d.closed && frame.Operation != "shutdown" {
		d.mu.Unlock()
		return &Error{Code: CodeCanceled, Operation: frame.Operation, WindowID: frame.WindowID, Message: "custom UI driver is closed"}
	}
	if d.fatalErr != nil {
		err := d.fatalErr
		d.mu.Unlock()
		return withUIErrorContext(err, frame.Operation, frame.WindowID, "")
	}
	stdin := d.stdin
	if stdin == nil {
		d.mu.Unlock()
		return &Error{Code: CodeDriverFailure, Operation: frame.Operation, WindowID: frame.WindowID, Message: "native UI host input is unavailable"}
	}
	if err := ctx.Err(); err != nil {
		d.mu.Unlock()
		return &Error{Code: CodeCanceled, Operation: frame.Operation, WindowID: frame.WindowID, Message: "custom UI operation canceled before dispatch", Cause: err}
	}
	d.pending[frame.RequestID] = pending
	if pending.toolbarCreate != nil {
		pending.toolbarCreate.createRequestID = frame.RequestID
	}
	d.mu.Unlock()
	if mayOwnNativeWindow != nil {
		*mayOwnNativeWindow = true
	}

	type writeResult struct {
		err       error
		attempted bool
	}
	written := make(chan writeResult, 1)
	go func() {
		if err := ctx.Err(); err != nil {
			written <- writeResult{err: err}
			return
		}
		n, err := stdin.Write(data)
		if err == nil && n != len(data) {
			err = io.ErrShortWrite
		}
		written <- writeResult{err: err, attempted: true}
	}()
	var result writeResult
	select {
	case result = <-written:
	case <-ctx.Done():
		// Prefer an already completed write when cancellation and completion
		// arrive together. Only an incomplete or uncertain frame is terminal.
		select {
		case result = <-written:
		default:
			result = writeResult{err: ctx.Err(), attempted: true}
		}
	}
	err := result.err
	if err == nil {
		return nil
	}
	if !result.attempted {
		if mayOwnNativeWindow != nil {
			*mayOwnNativeWindow = false
		}
		d.mu.Lock()
		delete(d.pending, frame.RequestID)
		d.mu.Unlock()
		return &Error{Code: CodeCanceled, Operation: frame.Operation, WindowID: frame.WindowID, Message: "custom UI operation canceled before dispatch", Cause: err}
	}
	failure := &Error{Code: CodeDriverFailure, Operation: frame.Operation, WindowID: frame.WindowID, Message: "native UI host request write did not complete", Cause: err}
	d.failTransport(failure)
	if frame.Operation != "shutdown" {
		// Retirement can use the observed exit as proof. In the exceptional
		// case that the OS cannot confirm it, retain the lease and report that.
		if exitErr := d.awaitHostExit(d.HostExit(), d.opts.ForceExitTimeout, frame.Operation); exitErr != nil {
			failure = &Error{Code: CodeDriverFailure, Operation: frame.Operation, WindowID: frame.WindowID,
				Message: "native UI host request write and forced exit were not confirmed", Cause: errors.Join(err, exitErr)}
		}
	}
	return failure
}

func (d *ProcessDriver) releaseLease() {
	d.mu.Lock()
	if !d.leased {
		d.mu.Unlock()
		return
	}
	d.leased = false
	d.mu.Unlock()
	select {
	case <-nativeSessionLease:
	default:
	}
}

func resolveUIHostPath(configured string) (string, error) {
	if configured != "" {
		path, err := filepath.Abs(configured)
		if err == nil {
			if info, statErr := os.Stat(path); statErr == nil && usableUIHostFile(info, runtime.GOOS) {
				return path, nil
			}
		}
		return "", &Error{Code: CodeHostNotFound, Operation: "startHost", Capability: "ui", Message: "configured custom UI host was not found: " + configured}
	}
	executable, err := os.Executable()
	if err != nil {
		return "", &Error{Code: CodeHostNotFound, Operation: "startHost", Capability: "ui", Message: "locate OpenDesk executable", Cause: err}
	}
	return resolveUIHostPathForExecutable(executable, runtime.GOOS)
}

func resolveUIHostPathForExecutable(executable, platform string) (string, error) {
	// Darwin can report the launched dist/opendesk symlink. Resolve the runtime
	// before discovery so an old sibling host cannot shadow its bundled helper.
	// Explicit HostPath overrides take the separate branch in resolveUIHostPath.
	if resolved, err := filepath.EvalSymlinks(executable); err == nil {
		executable = resolved
	}
	candidates := uiHostCandidates(executable, platform)
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && usableUIHostFile(info, platform) {
			return filepath.Clean(candidate), nil
		}
	}
	return "", &Error{
		Code: CodeHostNotFound, Operation: "startHost", Capability: "ui",
		Message: "opendesk-ui-host was not found; expected one of: " + strings.Join(candidates, ", "),
	}
}

func usableUIHostFile(info os.FileInfo, platform string) bool {
	return info.Mode().IsRegular() && (platform == "windows" || info.Mode()&0o111 != 0)
}

func uiHostCandidates(executable, platform string) []string {
	if platform == "darwin" {
		executable = macosbundle.MainExecutableForLinkedApp(executable)
	}
	dir := filepath.Dir(executable)
	if platform == "windows" {
		return []string{
			filepath.Join(dir, "ui-host", "opendesk-ui-host.exe"),
			filepath.Join(dir, "opendesk-ui-host.exe"),
		}
	}
	return []string{
		filepath.Join(dir, "..", "Helpers", "OpenDesk UI.app", "Contents", "MacOS", "opendesk-ui-host"),
		filepath.Join(dir, "opendesk-ui-host"),
		filepath.Join(dir, "..", "Helpers", "opendesk-ui-host"),
	}
}

func windowKey(sessionID, windowID string) string { return sessionID + "/" + windowID }

func shouldActivateHost(spec WindowSpec) bool {
	return (spec.Kind == "" || spec.Kind == "normal") && spec.Toolbar == nil && spec.Notification == nil
}

type processWindow struct {
	activateHost         bool
	showIntentOnce       sync.Once
	showIntentScope      string
	showIntentGeneration atomic.Uint64
	driver               *ProcessDriver
	sessionID            string
	id                   string
	sink                 func(Event)
	trusted              bool
	requireCloseProof    bool
	createRequestID      string // guarded by driver.mu
	createRejected       atomic.Bool
	closeObserved        atomic.Bool
}

func (w *processWindow) stateCall(ctx context.Context, operation string, payload any) (WindowState, error) {
	var state WindowState
	err := w.driver.call(ctx, w.sessionID, w.id, operation, payload, &state)
	if err == nil && w.requireCloseProof && state.Status == StatusClosed && !w.closeObserved.Load() {
		return WindowState{}, &Error{Code: CodeDriverFailure, Operation: operation, WindowID: w.id, Message: "native toolbar close was not confirmed by a terminal event"}
	}
	return state, err
}

func (w *processWindow) initializeShowIntent() {
	w.showIntentOnce.Do(func() { w.showIntentScope = strconv.FormatUint(w.driver.nextID.Add(1), 10) })
}

func (w *processWindow) requireRevocableShow() error {
	w.driver.mu.RLock()
	supported := w.driver.platform() == "darwin" && w.driver.hostCapabilities.RevocableShow
	w.driver.mu.RUnlock()
	if !supported {
		return &Error{Code: CodeUnsupportedCapability, Operation: "show", WindowID: w.id, Message: "managed Show requires a UI host with revocableShow"}
	}
	return nil
}

// Reserve before scheduling a worker; a later revocation also fences workers
// which have not yet entered Window.operation or written their IPC request.
func (w *processWindow) PrepareRevocableShow() func(context.Context) (WindowState, error) {
	w.initializeShowIntent()
	generation := w.showIntentGeneration.Load()
	return func(ctx context.Context) (WindowState, error) {
		if err := w.requireRevocableShow(); err != nil {
			return WindowState{}, err
		}
		if generation != w.showIntentGeneration.Load() {
			return WindowState{}, &Error{Code: CodeCanceled, Operation: "show", WindowID: w.id, Message: "managed Show revoked before dispatch"}
		}
		state, err := w.stateCall(ctx, "show", map[string]any{"showIntent": map[string]any{"scope": w.showIntentScope, "generation": generation}})
		var uiErr *Error
		if errors.As(err, &uiErr) && uiErr.Code == CodeCanceled && uiErr.Cause != nil {
			// A timeout is not a native before-commit rejection.
			return WindowState{}, &Error{Code: CodeDriverFailure, Operation: "show", WindowID: w.id, Message: "managed Show outcome unknown", Cause: err}
		}
		return state, err
	}
}

func (w *processWindow) RevokePendingShows(ctx context.Context) (ShowRevocation, error) {
	if err := w.requireRevocableShow(); err != nil {
		return ShowRevocation{Outcome: "unknown"}, err
	}
	w.initializeShowIntent()
	generation := w.showIntentGeneration.Add(1)
	var result ShowRevocation
	err := w.driver.call(ctx, w.sessionID, w.id, "revokeShow", map[string]any{"showIntent": map[string]any{"scope": w.showIntentScope, "generation": generation}}, &result)
	if err != nil {
		return ShowRevocation{Outcome: "unknown"}, err
	}
	if result.Outcome != "revoked-before-commit" && result.Outcome != "already-committed" {
		return ShowRevocation{Outcome: "unknown"}, &Error{Code: CodeDriverFailure, Operation: "revokeShow", WindowID: w.id, Message: "native Show revocation was not acknowledged"}
	}
	return result, nil
}

func (w *processWindow) Show(ctx context.Context) (WindowState, error) {
	// Windows delivers tray clicks to the Runtime, while the window belongs to
	// its UI child. Pass the user's activation only to this live host.
	if w.activateHost && ctx.Err() == nil {
		w.driver.mu.RLock()
		host, ok := w.driver.process.(interface{ allowForeground() })
		w.driver.mu.RUnlock()
		if ok {
			host.allowForeground()
		}
	}
	return w.stateCall(ctx, "show", nil)
}

func (w *processWindow) ShowFocused(ctx context.Context) (WindowState, error) {
	if w.driver.platform() != "darwin" {
		return WindowState{}, &Error{Code: CodeUnsupportedCapability, Capability: "focus", Message: "focused show requires macOS"}
	}
	var result struct {
		WindowState
		FocusConfirmed bool `json:"focusConfirmed"`
	}
	if err := w.driver.call(ctx, w.sessionID, w.id, "show", map[string]bool{"focus": true}, &result); err != nil {
		return WindowState{}, err
	}
	if !result.FocusConfirmed {
		return WindowState{}, &Error{Code: CodeDriverFailure, Capability: "focus", Message: "native UI host did not confirm focused show"}
	}
	return result.WindowState, nil
}

func (w *processWindow) Hide(ctx context.Context) (WindowState, error) {
	return w.stateCall(ctx, "hide", nil)
}

func (w *processWindow) Close(ctx context.Context) (WindowState, error) {
	confirmedClosed := WindowState{ID: w.id, SessionID: w.sessionID, Status: StatusClosed}
	if w.closeObserved.Load() || w.driver.hostExited() {
		return confirmedClosed, nil
	}
	if w.retireRejectedCreate() {
		confirmedClosed.CreateRejected = true
		return confirmedClosed, nil
	}
	state, err := w.stateCall(ctx, "close", nil)
	if w.retireRejectedCreate() {
		confirmedClosed.CreateRejected = true
		return confirmedClosed, nil
	}
	if w.closeObserved.Load() || w.driver.hostExited() {
		if err != nil || state.Status != StatusClosed {
			return confirmedClosed, nil
		}
		return state, nil
	}
	var nativeError *Error
	if !w.requireCloseProof && errors.As(err, &nativeError) && nativeError.Code == CodeNotFound {
		state, err = confirmedClosed, nil
	}
	if w.requireCloseProof && err == nil {
		return WindowState{}, &Error{Code: CodeDriverFailure, Operation: "close", WindowID: w.id, Message: "native toolbar close was not confirmed by a terminal event"}
	}
	if err == nil {
		w.driver.mu.Lock()
		w.driver.removeWindowLocked(windowKey(w.sessionID, w.id), w)
		w.driver.mu.Unlock()
	}
	return state, err
}

func (w *processWindow) retireRejectedCreate() bool {
	if !w.createRejected.Load() {
		return false
	}
	w.driver.mu.Lock()
	w.driver.removeWindowLocked(windowKey(w.sessionID, w.id), w)
	w.driver.mu.Unlock()
	return true
}

func (w *processWindow) SetBounds(ctx context.Context, bounds Bounds) (WindowState, error) {
	return w.stateCall(ctx, "setBounds", bounds)
}

func (w *processWindow) SetBoundsWithChrome(ctx context.Context, bounds Bounds, chrome string) (WindowState, error) {
	// A legacy setBounds implementation silently ignores extra fields. Never
	// send the combined request unless this host negotiated both features.
	if !w.trusted || !w.driver.supportsDynamicChrome() {
		return WindowState{}, &Error{Code: CodeUnsupportedCapability, Operation: "setBounds", WindowID: w.id, Capability: "dynamicChrome", Message: "native host does not support dynamic chrome"}
	}
	state, err := w.stateCall(ctx, "setBounds", struct {
		Bounds
		Chrome string `json:"chrome"`
	}{bounds, chrome})
	if err == nil && state.Chrome != chrome {
		return WindowState{}, &Error{Code: CodeDriverFailure, Operation: "setBounds", WindowID: w.id, Message: "native host did not confirm the requested chrome"}
	}
	return state, err
}

func (w *processWindow) SetPlacement(ctx context.Context, placement WindowPlacement) (WindowState, error) {
	return w.stateCall(ctx, "setPlacement", placement)
}

func (w *processWindow) SetRelativeTo(ctx context.Context, placement RelativePlacement) (WindowState, error) {
	return w.stateCall(ctx, "setRelativeTo", placement)
}

func (w *processWindow) SetAlwaysOnTop(ctx context.Context, enabled bool) (WindowState, error) {
	return w.stateCall(ctx, "setAlwaysOnTop", map[string]bool{"enabled": enabled})
}

func (w *processWindow) SetDraggable(ctx context.Context, enabled bool) (WindowState, error) {
	return w.stateCall(ctx, "setDraggable", map[string]bool{"enabled": enabled})
}

func (w *processWindow) State(ctx context.Context) (WindowState, error) {
	return w.stateCall(ctx, "getState", nil)
}

func (w *processWindow) ControlState(ctx context.Context, id string) (ControlState, error) {
	var state ControlState
	err := w.driver.call(ctx, w.sessionID, w.id, "getControlState", map[string]string{"id": id}, &state)
	return state, err
}

func (w *processWindow) UpdateControl(ctx context.Context, id string, patch ControlPatch) (ControlState, error) {
	var state ControlState
	err := w.driver.call(ctx, w.sessionID, w.id, "updateControl", struct {
		ID    string       `json:"id"`
		Patch ControlPatch `json:"patch"`
	}{ID: id, Patch: patch}, &state)
	return state, err
}

func (w *processWindow) ToolbarButtonState(ctx context.Context, id string) (toolbar.ButtonResult, error) {
	var state toolbar.ButtonResult
	err := w.driver.call(ctx, w.sessionID, w.id, "getToolbarButtonState", map[string]string{"id": id}, &state)
	return state, err
}

func (w *processWindow) ApplyToolbarButton(ctx context.Context, button toolbar.ButtonSpec) (toolbar.ButtonResult, error) {
	var state toolbar.ButtonResult
	err := w.driver.call(ctx, w.sessionID, w.id, "applyToolbarButton", toolbar.ButtonUpdate{Button: button}, &state)
	return state, err
}

func (w *processWindow) ReplaceToolbarButtons(ctx context.Context, spec toolbar.ToolbarSpec, controls []Control) (WindowState, error) {
	const operation = "replaceToolbarButtons"
	if w.driver.platform() != "darwin" {
		return WindowState{}, &Error{Code: "NOT_SUPPORTED", Operation: operation, WindowID: w.id, Message: "button replacement requires macOS"}
	}
	if err := ctx.Err(); err != nil {
		return WindowState{}, &Error{Code: CodeCanceled, Operation: operation, WindowID: w.id, Cause: err}
	}
	ids := make(map[string]struct{}, len(controls))
	for _, control := range controls {
		ids[control.ID] = struct{}{}
	}
	var state WindowState
	err := w.driver.callWithControls(ctx, w.sessionID, w.id, operation, spec, &state, ids)
	return state, err
}

func (w *processWindow) ToolbarLabelState(ctx context.Context, id string) (toolbar.LabelResult, error) {
	var state toolbar.LabelResult
	err := w.driver.call(ctx, w.sessionID, w.id, "getToolbarLabelState", map[string]string{"id": id}, &state)
	return state, err
}

func (w *processWindow) ApplyToolbarLabel(ctx context.Context, label toolbar.LabelSpec) (toolbar.LabelResult, error) {
	var state toolbar.LabelResult
	err := w.driver.call(ctx, w.sessionID, w.id, "applyToolbarLabel", toolbar.LabelUpdate{Label: label}, &state)
	return state, err
}

func (w *processWindow) ToolbarControlState(ctx context.Context, id string) (toolbar.ControlResult, error) {
	var state toolbar.ControlResult
	err := w.driver.call(ctx, w.sessionID, w.id, "getToolbarControlState", map[string]string{"id": id}, &state)
	return state, err
}

func (w *processWindow) ApplyToolbarControl(ctx context.Context, control toolbar.ControlSpec) (toolbar.ControlResult, error) {
	var state toolbar.ControlResult
	if w.driver.platform() != "darwin" && control.HasMacSelectOptions() {
		return state, &Error{Code: CodeUnsupportedCapability, Operation: "applyToolbarControl", WindowID: w.id, TargetID: control.ID, Capability: control.Kind, Message: "option separatorBefore and disabled require macOS"}
	}
	err := w.driver.call(ctx, w.sessionID, w.id, "applyToolbarControl", toolbar.ControlUpdate{Control: control}, &state)
	return state, err
}

var _ Driver = (*ProcessDriver)(nil)

func (d *ProcessDriver) String() string {
	d.mu.RLock()
	defer d.mu.RUnlock()
	if d.process == nil || d.process.PID() == 0 {
		return "native-process:not-started"
	}
	return fmt.Sprintf("native-process:pid=%d", d.process.PID())
}
