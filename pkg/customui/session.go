package customui

import (
	"context"
	"errors"
	"fmt"
	"opendesk/pkg/customui/toolbar"
	"sort"
	"strings"
	"sync"
	"time"
)

type Session struct {
	id      string
	driver  Driver
	baseDir string
	onEvent func(Event)

	mu         sync.RWMutex
	windows    map[string]*Window
	closed     bool
	visibility map[string]windowVisibilityWatch
}

type windowVisibilityWatch struct {
	observe     func(bool)
	hideOnClose bool
}

// WatchWindowVisibility registers an App Mode owner before the window is created.
// The observer must not call back into the UI driver.
func (s *Session) WatchWindowVisibility(id string, hideOnClose bool, observe func(bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.visibility == nil {
		s.visibility = make(map[string]windowVisibilityWatch)
	}
	s.visibility[id] = windowVisibilityWatch{observe: observe, hideOnClose: hideOnClose}
}

func NewSession(id, baseDir string, driver Driver, onEvent func(Event)) (*Session, error) {
	if id == "" {
		return nil, fmt.Errorf("custom UI session id is required")
	}
	if driver == nil {
		return nil, fmt.Errorf("custom UI driver is required")
	}
	session := &Session{id: id, driver: driver, baseDir: baseDir, onEvent: onEvent, windows: map[string]*Window{}}
	registerCaptureSession(session)
	return session, nil
}

func (s *Session) ID() string { return s.id }

// Create can return a non-nil Window with an error if a delivered native
// resource could not be cleaned up. The session retains that resource, and the
// caller may retry Close; an error must never hide or mark it closed.
func (s *Session) Create(ctx context.Context, declaration WindowSpec) (*Window, error) {
	s.mu.RLock()
	watch := s.visibility[declaration.ID]
	s.mu.RUnlock()
	if watch.hideOnClose {
		declaration.AppCloseBehavior = "hide"
	}
	spec, err := Normalize(declaration, s.baseDir)
	if err != nil {
		return nil, withUIErrorContext(err, "createWindow", strings.TrimSpace(declaration.ID), "")
	}
	if spec.Notification != nil {
		if err := s.validateNotificationTarget(spec.Notification.Position); err != nil {
			return nil, err
		}
	}
	windowSpec := spec
	if spec.Trusted != nil {
		// Only the create transport needs the fixed bytes. Handles retain the mode
		// marker, not an 8 MiB document after the native host has taken ownership.
		windowSpec.Trusted = &TrustedContent{}
	}
	window := &Window{session: s, spec: windowSpec, status: StatusCreating, closed: make(chan struct{}), visibility: watch.observe, operation: make(operationGate, 1)}
	window.operation <- struct{}{}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		window.operation.unlock()
		return nil, &Error{Code: CodeInvalidState, Operation: "createWindow", WindowID: spec.ID, Message: "custom UI session is closed"}
	}
	if _, exists := s.windows[spec.ID]; exists {
		s.mu.Unlock()
		window.operation.unlock()
		return nil, &Error{Code: CodeDuplicateID, Operation: "createWindow", WindowID: spec.ID, Message: "window id already exists"}
	}
	if spec.Notification != nil {
		count := 0
		for _, existing := range s.windows {
			if existing.spec.Kind == "notification" {
				count++
			}
		}
		if count >= MaxNotifications {
			s.mu.Unlock()
			window.operation.unlock()
			return nil, &Error{Code: CodeBusy, Operation: "notify", Message: "at most three notifications may be open; update an existing handle"}
		}
	}
	s.windows[spec.ID] = window
	s.mu.Unlock()

	driverWindow, err := s.driver.Create(ctx, s.id, spec, window.handleEvent)
	window.driver = driverWindow
	if err != nil {
		cause := withUIErrorContext(wrapDriver("createWindow", spec.ID, err), "createWindow", spec.ID, "")
		if driverWindow != nil {
			return s.cleanupCreatedWindow(window, cause)
		}
		window.markFailed()
		s.removeWindow(window)
		window.operation.unlock()
		return nil, cause
	}
	state, err := driverWindow.State(ctx)
	if err != nil {
		return s.cleanupCreatedWindow(window, withUIErrorContext(wrapDriver("getState", spec.ID, err), "getState", spec.ID, ""))
	}
	window.setState(state)

	s.mu.RLock()
	closed := s.closed
	s.mu.RUnlock()
	if closed {
		return s.cleanupCreatedWindow(window, &Error{Code: CodeCanceled, Operation: "createWindow", WindowID: spec.ID, Message: "custom UI session closed during window creation"})
	}
	window.operation.unlock()
	return window, nil
}

// The creating worker still owns operation here. Use an independent deadline:
// the create context may already be canceled, and teardown waits on this lock.
func (s *Session) cleanupCreatedWindow(window *Window, cause error) (*Window, error) {
	defer window.operation.unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	state, err := window.driver.Close(ctx)
	if err != nil {
		// Do not markFailed (Close treats that as having no resource), remove
		// the registry entry, or release the ID while native ownership is live.
		return window, errors.Join(cause, fmt.Errorf("custom UI creation cleanup failed: %w", wrapDriver("close", window.ID(), err)))
	}
	window.setState(state)
	window.markClosed()
	s.removeWindow(window)
	if state.CreateRejected {
		cause = withoutCreateRegistration(cause)
	}
	return nil, cause
}

func (s *Session) removeWindow(window *Window) {
	s.mu.Lock()
	id := window.ID()
	if s.windows[id] == window {
		delete(s.windows, id)
	}
	s.mu.Unlock()
}

func (s *Session) Window(id string) (*Window, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	window, ok := s.windows[id]
	return window, ok
}

func (s *Session) Close(ctx context.Context) error {
	defer unregisterCaptureSession(s)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	windows := make([]*Window, 0, len(s.windows))
	for _, window := range s.windows {
		windows = append(windows, window)
	}
	sort.Slice(windows, func(i, j int) bool { return windows[i].ID() < windows[j].ID() })
	s.mu.Unlock()

	first := closeWindows(ctx, windows, false)
	if err := s.driver.CloseSession(ctx, s.id); err != nil && first == nil {
		first = wrapDriver("closeSession", "", err)
	}
	// A session is terminal once Close begins. In particular, a crashed native
	// host cannot acknowledge every per-window close request; retaining those
	// dead Window records would leak lifecycle accounting and make teardown
	// non-idempotent. The driver is closed by the runtime immediately after this
	// session close, so force the local terminal state even when transport close
	// reports the host failure to the caller.
	for _, window := range windows {
		window.markClosed()
	}
	return first
}

// CloseWindows closes the current native resources without ending the session.
// Ordinary window IDs remain reserved for the lifetime of the session.
func (s *Session) CloseWindows(ctx context.Context) error {
	s.mu.RLock()
	if s.closed {
		s.mu.RUnlock()
		return nil
	}
	windows := make([]*Window, 0, len(s.windows))
	for _, window := range s.windows {
		windows = append(windows, window)
	}
	s.mu.RUnlock()
	sort.Slice(windows, func(i, j int) bool { return windows[i].ID() < windows[j].ID() })
	return closeWindows(ctx, windows, true)
}

func closeWindows(ctx context.Context, windows []*Window, observe bool) error {
	var first error
	for _, window := range windows {
		if _, err := window.close(ctx, observe); err != nil && first == nil {
			first = err
		}
	}
	return first
}

func (s *Session) WindowCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	count := 0
	for _, window := range s.windows {
		if window.Status() != StatusClosed {
			count++
		}
	}
	return count
}

// operationGate serializes dispatch without keeping expired callers in the queue.
type operationGate chan struct{}

func (gate operationGate) lock(ctx context.Context, operation, windowID string) error {
	select {
	case gate <- struct{}{}:
		if ctx.Err() == nil {
			return nil
		}
		gate.unlock()
	case <-ctx.Done():
	}
	return &Error{Code: CodeCanceled, Operation: operation, WindowID: windowID, Message: "custom UI operation canceled before dispatch", Cause: ctx.Err()}
}

func (gate operationGate) unlock() { <-gate }

type Window struct {
	session   *Session
	spec      WindowSpec
	driver    DriverWindow
	operation operationGate

	mu                 sync.RWMutex
	status             WindowStatus
	state              WindowState
	closed             chan struct{}
	closeOnce          sync.Once
	visibility         func(bool)
	visibilityMu       sync.Mutex
	visibilitySequence uint64
}

func (w *Window) ID() string { return w.spec.ID }

func (w *Window) Controls() []Control {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return append([]Control(nil), w.spec.Controls...)
}

func (w *Window) Status() WindowStatus {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.status
}

// ShowRevocation is a native commit receipt, never proof that a window was
// hidden. Unknown transport results must not authorize replay or focus repair.
type ShowRevocation struct {
	Outcome string `json:"outcome"`
}

// PrepareRevocableShow is internal to the verified managed prompt helper.
// Ordinary Window.Show and focused/floating presentation keep their contracts.
func (w *Window) PrepareRevocableShow() func(context.Context) (WindowState, error) {
	driver, ok := w.driver.(interface {
		PrepareRevocableShow() func(context.Context) (WindowState, error)
	})
	if !ok {
		return func(context.Context) (WindowState, error) {
			return WindowState{}, &Error{Code: CodeUnsupportedCapability, Operation: "show", WindowID: w.ID(), Message: "driver cannot revoke managed Show"}
		}
	}
	show := driver.PrepareRevocableShow()
	return func(ctx context.Context) (WindowState, error) { return w.showWith(ctx, show) }
}

// RevokePendingShows intentionally bypasses operation: Show may hold that gate
// while its native request is queued. Native ingress acknowledges revocation.
func (w *Window) RevokePendingShows(ctx context.Context) (ShowRevocation, error) {
	driver, ok := w.driver.(interface {
		RevokePendingShows(context.Context) (ShowRevocation, error)
	})
	if !ok {
		return ShowRevocation{Outcome: "unknown"}, &Error{Code: CodeUnsupportedCapability, Operation: "revokeShow", WindowID: w.ID(), Message: "driver cannot revoke managed Show"}
	}
	return driver.RevokePendingShows(ctx)
}

func (w *Window) Show(ctx context.Context) (WindowState, error) {
	if w.spec.Kind == "notification" {
		captureVisibility.RLock()
		defer captureVisibility.RUnlock()
	}
	return w.show(ctx)
}

func (w *Window) show(ctx context.Context) (WindowState, error) {
	return w.showWith(ctx, func(ctx context.Context) (WindowState, error) { return w.driver.Show(ctx) })
}

func (w *Window) ShowFocused(ctx context.Context) (WindowState, error) {
	return w.showWith(ctx, func(ctx context.Context) (WindowState, error) {
		driver, ok := w.driver.(interface {
			ShowFocused(context.Context) (WindowState, error)
		})
		if !ok || w.spec.Trusted == nil || w.spec.Kind != "floating" || w.spec.Chrome != "none" {
			return WindowState{}, &Error{Code: CodeUnsupportedCapability, Operation: "show", WindowID: w.ID(), Capability: "focus",
				Message: "focused show requires a trusted frameless floating window on macOS"}
		}
		return driver.ShowFocused(ctx)
	})
}

func (w *Window) showWith(ctx context.Context, show func(context.Context) (WindowState, error)) (WindowState, error) {
	if err := w.operation.lock(ctx, "show", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("show"); err != nil {
		return WindowState{}, err
	}
	state, err := show(ctx)
	if err != nil {
		return WindowState{}, wrapDriver("show", w.ID(), err)
	}
	w.setState(state)
	if state.Visible {
		w.observeVisibility(state.LastSequence, true, false)
	}
	return w.cachedState(), nil
}

func (w *Window) Hide(ctx context.Context) (WindowState, error) {
	if err := w.operation.lock(ctx, "hide", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("hide"); err != nil {
		return WindowState{}, err
	}
	state, err := w.driver.Hide(ctx)
	if err != nil {
		return WindowState{}, wrapDriver("hide", w.ID(), err)
	}
	w.setState(state)
	w.observeVisibility(state.LastSequence, false, false)
	return w.cachedState(), nil
}

func (w *Window) Close(ctx context.Context) (WindowState, error) {
	return w.close(ctx, true)
}

func (w *Window) close(ctx context.Context, observe bool) (WindowState, error) {
	if err := w.operation.lock(ctx, "close", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	w.mu.Lock()
	if w.status == StatusClosed {
		state := w.state
		w.mu.Unlock()
		if w.spec.canRebuildAppWindow() {
			w.session.removeWindow(w)
		}
		return state, nil
	}
	if w.status == StatusFailed || w.driver == nil {
		w.mu.Unlock()
		w.markClosed()
		return w.cachedState(), nil
	}
	previousStatus := w.status
	w.status = StatusClosing
	w.mu.Unlock()
	state, err := w.driver.Close(ctx)
	if err != nil {
		w.mu.Lock()
		if w.status != StatusClosed {
			w.status = previousStatus
			w.state.Status = previousStatus
		}
		w.mu.Unlock()
		return WindowState{}, wrapDriver("close", w.ID(), err)
	}
	w.setState(state)
	if observe {
		w.observeVisibility(state.LastSequence, false, false)
	}
	w.markClosed()
	// A rejected create never registered a native window. App Mode also
	// reuses its main ID after terminal close has retired the old event sink.
	if state.Status == StatusClosed && (state.CreateRejected || w.spec.canRebuildAppWindow()) {
		w.session.removeWindow(w)
	}
	return w.cachedState(), nil
}

func (w *Window) SetBounds(ctx context.Context, bounds Bounds) (WindowState, error) {
	return w.setBounds(ctx, bounds, "")
}

func (w *Window) SetBoundsWithChrome(ctx context.Context, bounds Bounds, chrome string) (WindowState, error) {
	if chrome != "system" && chrome != "none" {
		return WindowState{}, &Error{Code: CodeInvalidSpec, Operation: "setBounds", WindowID: w.ID(), Message: "chrome must be system or none"}
	}
	return w.setBounds(ctx, bounds, chrome)
}

func (w *Window) setBounds(ctx context.Context, bounds Bounds, chrome string) (WindowState, error) {
	if err := w.operation.lock(ctx, "setBounds", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	if !validBounds(bounds) {
		return WindowState{}, &Error{Code: CodeInvalidSpec, Operation: "setBounds", WindowID: w.ID(), Message: "bounds must contain finite coordinates and positive finite width and height"}
	}
	if err := w.requireOpen("setBounds"); err != nil {
		return WindowState{}, err
	}
	var state WindowState
	var err error
	if chrome == "" {
		state, err = w.driver.SetBounds(ctx, bounds)
	} else {
		driver, ok := w.driver.(interface {
			SetBoundsWithChrome(context.Context, Bounds, string) (WindowState, error)
		})
		if !ok || !w.spec.AllowChromeChange || !w.spec.AppOwned || w.spec.Trusted == nil || w.spec.Kind != "normal" {
			return WindowState{}, &Error{Code: CodeUnsupportedCapability, Operation: "setBounds", WindowID: w.ID(), Capability: "dynamicChrome", Message: "window is not authorized to change chrome"}
		}
		state, err = driver.SetBoundsWithChrome(ctx, bounds, chrome)
	}
	if err != nil {
		return WindowState{}, wrapDriver("setBounds", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) SetPlacement(ctx context.Context, placement WindowPlacement) (WindowState, error) {
	if err := w.operation.lock(ctx, "setPlacement", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	normalized, err := NormalizeWindowPlacement(placement)
	if err != nil {
		return WindowState{}, withUIErrorContext(err, "setPlacement", w.ID(), "")
	}
	if err := w.requireOpen("setPlacement"); err != nil {
		return WindowState{}, err
	}
	state, err := w.driver.SetPlacement(ctx, normalized)
	if err != nil {
		return WindowState{}, wrapDriver("setPlacement", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) SetRelativeTo(ctx context.Context, placement RelativePlacement) (WindowState, error) {
	if err := w.operation.lock(ctx, "setRelativeTo", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	normalized, err := NormalizeRelativePlacement(placement)
	if err != nil {
		return WindowState{}, withUIErrorContext(err, "setRelativeTo", w.ID(), "")
	}
	if err := w.requireOpen("setRelativeTo"); err != nil {
		return WindowState{}, err
	}
	state, err := w.driver.SetRelativeTo(ctx, normalized)
	if err != nil {
		return WindowState{}, wrapDriver("setRelativeTo", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) SetAlwaysOnTop(ctx context.Context, enabled bool) (WindowState, error) {
	if err := w.operation.lock(ctx, "setAlwaysOnTop", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("setAlwaysOnTop"); err != nil {
		return WindowState{}, err
	}
	state, err := w.driver.SetAlwaysOnTop(ctx, enabled)
	if err != nil {
		return WindowState{}, wrapDriver("setAlwaysOnTop", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) SetDraggable(ctx context.Context, enabled bool) (WindowState, error) {
	if err := w.operation.lock(ctx, "setDraggable", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("setDraggable"); err != nil {
		return WindowState{}, err
	}
	state, err := w.driver.SetDraggable(ctx, enabled)
	if err != nil {
		return WindowState{}, wrapDriver("setDraggable", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) State(ctx context.Context) (WindowState, error) {
	if err := w.operation.lock(ctx, "getState", w.ID()); err != nil {
		return WindowState{}, err
	}
	defer w.operation.unlock()
	w.mu.RLock()
	if w.status == StatusClosed {
		state := w.state
		w.mu.RUnlock()
		return state, nil
	}
	w.mu.RUnlock()
	state, err := w.driver.State(ctx)
	if err != nil {
		return WindowState{}, wrapDriver("getState", w.ID(), err)
	}
	w.setState(state)
	return w.cachedState(), nil
}

func (w *Window) ControlState(ctx context.Context, id string) (ControlState, error) {
	if err := w.operation.lock(ctx, "getControlState", w.ID()); err != nil {
		return ControlState{}, err
	}
	defer w.operation.unlock()
	if !w.hasControl(id) {
		return ControlState{}, &Error{Code: CodeNotFound, Operation: "getControlState", WindowID: w.ID(), TargetID: id, Message: "control not found"}
	}
	state, err := w.driver.ControlState(ctx, id)
	return state, wrapDriver("getControlState", w.ID(), err)
}

func (w *Window) UpdateControl(ctx context.Context, id string, patch ControlPatch) (ControlState, error) {
	if err := w.operation.lock(ctx, "updateControl", w.ID()); err != nil {
		return ControlState{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("updateControl"); err != nil {
		return ControlState{}, err
	}
	control, ok := w.control(id)
	if !ok {
		return ControlState{}, &Error{Code: CodeNotFound, Operation: "updateControl", WindowID: w.ID(), TargetID: id, Message: "control not found"}
	}
	if err := validateControlPatch(control, patch, w.spec.Content.BasePath); err != nil {
		return ControlState{}, withUIErrorContext(err, "updateControl", w.ID(), id)
	}
	state, err := w.driver.UpdateControl(ctx, id, patch)
	return state, wrapDriver("updateControl", w.ID(), err)
}

func (w *Window) ToolbarButtonState(ctx context.Context, id string) (toolbar.ButtonResult, error) {
	if err := w.operation.lock(ctx, "getToolbarButtonState", w.ID()); err != nil {
		return toolbar.ButtonResult{}, err
	}
	defer w.operation.unlock()
	if w.spec.Toolbar == nil || !w.hasToolbarItem(id, toolbar.ItemButton) {
		return toolbar.ButtonResult{}, &Error{Code: CodeNotFound, Operation: "getToolbarButtonState", WindowID: w.ID(), TargetID: id, Capability: "button", Message: "toolbar button not found"}
	}
	state, err := w.driver.ToolbarButtonState(ctx, id)
	return state, wrapDriver("getToolbarButtonState", w.ID(), err)
}

func (w *Window) ApplyToolbarButton(ctx context.Context, button toolbar.ButtonSpec) (toolbar.ButtonResult, error) {
	if err := w.operation.lock(ctx, "applyToolbarButton", w.ID()); err != nil {
		return toolbar.ButtonResult{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("applyToolbarButton"); err != nil {
		return toolbar.ButtonResult{}, err
	}
	if w.spec.Toolbar == nil || !w.hasToolbarItem(button.ID, toolbar.ItemButton) {
		return toolbar.ButtonResult{}, &Error{Code: CodeNotFound, Operation: "applyToolbarButton", WindowID: w.ID(), TargetID: button.ID, Capability: "button", Message: "toolbar button not found"}
	}
	state, err := w.driver.ApplyToolbarButton(ctx, button)
	return state, wrapDriver("applyToolbarButton", w.ID(), err)
}

func (w *Window) ToolbarLabelState(ctx context.Context, id string) (toolbar.LabelResult, error) {
	if err := w.operation.lock(ctx, "getToolbarLabelState", w.ID()); err != nil {
		return toolbar.LabelResult{}, err
	}
	defer w.operation.unlock()
	if w.spec.Toolbar == nil || !w.hasToolbarItem(id, toolbar.ItemLabel) {
		return toolbar.LabelResult{}, &Error{Code: CodeNotFound, Operation: "getToolbarLabelState", WindowID: w.ID(), TargetID: id, Capability: "label", Message: "toolbar label not found"}
	}
	state, err := w.driver.ToolbarLabelState(ctx, id)
	return state, wrapDriver("getToolbarLabelState", w.ID(), err)
}

func (w *Window) ApplyToolbarLabel(ctx context.Context, label toolbar.LabelSpec) (toolbar.LabelResult, error) {
	if err := w.operation.lock(ctx, "applyToolbarLabel", w.ID()); err != nil {
		return toolbar.LabelResult{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("applyToolbarLabel"); err != nil {
		return toolbar.LabelResult{}, err
	}
	if w.spec.Toolbar == nil || !w.hasToolbarItem(label.ID, toolbar.ItemLabel) {
		return toolbar.LabelResult{}, &Error{Code: CodeNotFound, Operation: "applyToolbarLabel", WindowID: w.ID(), TargetID: label.ID, Capability: "label", Message: "toolbar label not found"}
	}
	state, err := w.driver.ApplyToolbarLabel(ctx, label)
	return state, wrapDriver("applyToolbarLabel", w.ID(), err)
}

func (w *Window) ToolbarControlState(ctx context.Context, id string) (toolbar.ControlResult, error) {
	if err := w.operation.lock(ctx, "getToolbarControlState", w.ID()); err != nil {
		return toolbar.ControlResult{}, err
	}
	defer w.operation.unlock()
	if w.spec.Toolbar == nil || !w.hasToolbarControl(id) {
		return toolbar.ControlResult{}, &Error{Code: CodeNotFound, Operation: "getToolbarControlState", WindowID: w.ID(), TargetID: id, Capability: "control", Message: "toolbar control not found"}
	}
	state, err := w.driver.ToolbarControlState(ctx, id)
	return state, wrapDriver("getToolbarControlState", w.ID(), err)
}

func (w *Window) ApplyToolbarControl(ctx context.Context, control toolbar.ControlSpec) (toolbar.ControlResult, error) {
	if err := w.operation.lock(ctx, "applyToolbarControl", w.ID()); err != nil {
		return toolbar.ControlResult{}, err
	}
	defer w.operation.unlock()
	if err := w.requireOpen("applyToolbarControl"); err != nil {
		return toolbar.ControlResult{}, err
	}
	if w.spec.Toolbar == nil || !toolbar.IsControlItemType(control.Kind) || !w.hasToolbarItem(control.ID, control.Kind) {
		return toolbar.ControlResult{}, &Error{Code: CodeNotFound, Operation: "applyToolbarControl", WindowID: w.ID(), TargetID: control.ID, Capability: "control", Message: "toolbar control not found"}
	}
	declared, ok := w.toolbarControl(control.ID)
	if !ok || toolbar.ValidateControlSpec(control) != nil || !toolbar.SameControlDeclaration(declared, control) {
		return toolbar.ControlResult{}, &Error{Code: CodeInvalidSpec, Operation: "applyToolbarControl", WindowID: w.ID(), TargetID: control.ID, Capability: control.Kind, Message: "toolbar control update changes an immutable declaration or contains an invalid value"}
	}
	state, err := w.driver.ApplyToolbarControl(ctx, control)
	return state, wrapDriver("applyToolbarControl", w.ID(), err)
}

func (w *Window) WaitClosed() <-chan struct{} { return w.closed }

func (w *Window) requireOpen(operation string) error {
	w.mu.RLock()
	defer w.mu.RUnlock()
	if w.status == StatusClosing || w.status == StatusClosed || w.status == StatusFailed {
		return &Error{Code: CodeInvalidState, Operation: operation, WindowID: w.ID(), Message: "window is " + string(w.status)}
	}
	return nil
}

func (w *Window) hasControl(id string) bool {
	_, ok := w.control(id)
	return ok
}

func (w *Window) hasToolbarItem(id, typeName string) bool {
	if w.spec.Toolbar == nil {
		return false
	}
	for _, item := range w.spec.Toolbar.Items {
		if item.ID == id && item.Type == typeName {
			return true
		}
	}
	return false
}

func (w *Window) hasToolbarControl(id string) bool {
	_, ok := w.toolbarControl(id)
	return ok
}

func (w *Window) toolbarControl(id string) (toolbar.ControlSpec, bool) {
	if w.spec.Toolbar == nil {
		return toolbar.ControlSpec{}, false
	}
	for _, item := range w.spec.Toolbar.Items {
		if item.ID == id && item.IsControl() && item.Control != nil {
			return *item.Control, true
		}
	}
	return toolbar.ControlSpec{}, false
}

func (w *Window) control(id string) (Control, bool) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	for _, control := range w.spec.Controls {
		if control.ID == id {
			return control, true
		}
	}
	return Control{}, false
}

func (w *Window) setState(state WindowState) {
	w.mu.Lock()
	state.ID = w.ID()
	state.SessionID = w.session.id
	if state.Status == "" {
		state.Status = w.status
	}
	if w.status == StatusClosed {
		state.Status = StatusClosed
		state.Visible = false
		state.OnScreen = false
		state.Alpha = 0
	} else if w.status == StatusClosing && state.Status != StatusClosed {
		state.Status = StatusClosing
	}
	w.state = state
	w.status = state.Status
	w.mu.Unlock()
	if state.Status == StatusClosed {
		w.markClosed()
	}
}

func (w *Window) markClosed() {
	w.closeOnce.Do(func() {
		w.mu.Lock()
		w.status = StatusClosed
		w.state.Status = StatusClosed
		w.state.Visible = false
		w.state.OnScreen = false
		w.state.Alpha = 0
		if w.state.Notification != nil && w.state.Notification.CloseReason == "timeout" {
			copy := *w.state.Notification
			copy.RemainingMS = 0
			w.state.Notification = &copy
		}
		w.mu.Unlock()
		close(w.closed)
		if w.spec.Kind == "notification" {
			w.session.mu.Lock()
			if w.session.windows[w.ID()] == w {
				delete(w.session.windows, w.ID())
			}
			w.session.mu.Unlock()
		}
	})
}

func (w *Window) markFailed() {
	w.mu.Lock()
	w.status = StatusFailed
	w.state.Status = StatusFailed
	w.mu.Unlock()
}

func (w *Window) cachedState() WindowState {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.state
}

func withUIErrorContext(err error, operation, windowID, targetID string) error {
	var uiErr *Error
	if !errors.As(err, &uiErr) {
		return err
	}
	copy := *uiErr
	if copy.Operation == "" || copy.Operation == "createWindow" && operation != "createWindow" {
		copy.Operation = operation
	}
	if copy.WindowID == "" {
		copy.WindowID = windowID
	}
	if copy.TargetID == "" {
		copy.TargetID = targetID
	}
	return &copy
}

func (w *Window) handleEvent(event Event) {
	if event.Type == "message" && w.spec.Trusted == nil {
		return
	}

	if event.SessionID == "" {
		event.SessionID = w.session.id
	}
	if event.WindowID == "" {
		event.WindowID = w.ID()
	}
	w.mu.Lock()
	if event.Sequence > w.state.LastSequence {
		w.state.LastSequence = event.Sequence
	}
	if event.Bounds != nil {
		w.state.Bounds = *event.Bounds
	}
	if event.Type == "close" && w.state.Notification != nil {
		state := *w.state.Notification
		state.CloseReason = event.Reason
		w.state.Notification = &state
	}
	w.mu.Unlock()
	if event.Type == "appWindowHidden" || (event.Type == "close" && event.Reason == "user") {
		w.observeVisibility(event.Sequence, false, true)
	}
	if event.Type == "close" {
		// A native terminal close retires the driver's sink before delivery.
		// Release the ID before waitUntilClosed can wake a replacement. A
		// hide event keeps the original registration and window alive.
		if event.Reason == "user" && w.spec.Kind == "normal" && w.spec.canRebuildAppWindow() {
			w.session.removeWindow(w)
		}
		w.markClosed()
	}
	if w.session.onEvent != nil {
		w.session.onEvent(event)
	}
}

func (w *Window) observeVisibility(sequence uint64, visible, event bool) {
	if w.visibility == nil {
		return
	}
	w.visibilityMu.Lock()
	defer w.visibilityMu.Unlock()
	// A native hide/close can arrive before the worker handles an older Show
	// response. The next explicit Show includes that event's sequence.
	if sequence < w.visibilitySequence {
		return
	}
	if event {
		w.visibilitySequence = sequence
	}
	w.visibility(visible)
}
