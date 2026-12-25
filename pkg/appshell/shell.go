package appshell

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"opendesk/pkg/localization"
)

const pendingEventCapacity = 256

const VoiceInputReceiverPackageID = "com.opendesk.voice-input-receiver"

// ActionUserQuitRequested is emitted for native Quit when the app guards it.
// The JavaScript handler may then choose to call automation.app.quit().
const ActionUserQuitRequested = "app.quit-requested"

const QuitSourceWindowClose = "window-close"

type State string

const (
	StateRunning  State = "RUNNING"
	StateQuitting State = "QUITTING"
	StateStopped  State = "STOPPED"
)

var (
	ErrNotRunning            = errors.New("app shell is not running")
	ErrTornDown              = errors.New("app shell is torn down")
	ErrQueueFull             = errors.New("app shell event queue is full")
	ErrNotStarted            = errors.New("app shell native host is not started")
	ErrTrayUpdateUnsupported = errors.New("updating tray appearance is supported only by the macOS AppKit host")
	// ErrMainLoopReturned prevents a native main-thread event loop from
	// silently ending a live App Mode process. Normal teardown transitions the
	// Shell out of StateRunning and/or cancels its owning context first.
	ErrMainLoopReturned = errors.New("app shell main event loop returned while the shell is still running")
)

type ActionEvent struct {
	ID               string `json:"id"`
	Source           string `json:"source"`
	ObservedAtMS     int64  `json:"observedAtMs,omitempty"`
	NativeGeneration uint64 `json:"nativeGeneration,omitempty"`
}

type MenuItemPatch struct {
	Label   *string `json:"label,omitempty"`
	Enabled *bool   `json:"enabled,omitempty"`
	Visible *bool   `json:"visible,omitempty"`
}

// TrayPatch changes the package-local icon or the tooltip of an existing tray.
type TrayPatch struct {
	Icon    *string
	Tooltip *string
}

type trayAppearanceHost interface {
	updateTray(context.Context, TrayPatch) error
}

// NativeHost is owned by the opendesk process. Implementations exchange only
// plain Go data with Shell and never retain Goja values.
type NativeHost interface {
	Start(context.Context, func(itemID, source string)) error
	Activate(context.Context) error
	UpdateMenuItem(context.Context, string, MenuItemPatch) error
	Teardown(context.Context) error
	Wait()
}

// OpenDocumentHost is an optional native capability. It carries a single
// user-selected document path into the App Mode owner without encoding it in
// a shell command or changing the public Runtime API. The product binds this
// to the same FlowInstallService used by its other installation entry points.
type OpenDocumentHost interface {
	SetOpenDocumentHandler(func(path string))
}

type FlowTrustDecision string

const (
	FlowTrustCancel    FlowTrustDecision = "cancel"
	FlowTrustFlow      FlowTrustDecision = "flow"
	FlowTrustPublisher FlowTrustDecision = "publisher"
)

type FlowTrustPrompt struct {
	FlowID               string
	Name                 string
	PublisherID          string
	PublisherKeyID       string
	PublisherFingerprint string
}

// FlowInstallHost contains the native, user-driven install affordances used
// by the first-party OpenDesk product. It is intentionally optional: ordinary
// Script Apps do not receive a file picker or trust prompt.
type FlowInstallHost interface {
	OpenFlowFiles(context.Context) ([]string, error)
	ConfirmFlowTrust(context.Context, FlowTrustPrompt) (FlowTrustDecision, error)
}

// MainThreadHost is implemented by backends such as AppKit whose OS event loop
// must occupy the primordial process thread while the Execution runs elsewhere.
type MainThreadHost interface {
	RunMain(context.Context) error
}

// reopenNativeHost is implemented only by the explicitly constructed
// delegate-only host. Its lifecycle is optional for the script execution.
type reopenNativeHost interface {
	NativeHost
	MainThreadHost
	reopenReady() bool
}

type ActionSink func(ActionEvent) error

type Shell struct {
	mu                 sync.Mutex
	startMu            sync.Mutex
	dispatchMu         sync.Mutex
	menuMu             sync.Mutex
	state              State
	manifest           Manifest
	productMenu        *ProductMenuPolicy
	native             NativeHost
	sink               ActionSink
	recorder           ActionSink
	measurement        ActionSink
	flowInstall        ActionSink
	personalMenuConfig ActionSink
	browser            ActionSink
	pending            []ActionEvent
	menuState          map[string]MenuItemPatch
	hiddenMenuState    map[string]MenuItemPatch
	menuOverrides      map[string]MenuItemPatch
	started            bool
	teardown           bool
	quitOnce           sync.Once
	closeOnce          sync.Once
	onQuit             func()
	onWindowCloseQuit  func()
	terminalErr        error
	userQuitGuard      bool
}

func New(manifest Manifest, native NativeHost) (*Shell, error) {
	return NewWithProductMenu(manifest, native, nil)
}

// NewWithProductMenu applies an explicitly trusted product startup policy.
// Pass the same policy used to construct the native host.
func NewWithProductMenu(manifest Manifest, native NativeHost, policy *ProductMenuPolicy) (*Shell, error) {
	if err := manifest.Validate(); err != nil {
		return nil, err
	}
	policy = policy.forManifest(manifest)
	menuState, hiddenState := productMenuStates(manifest, policy, nil)
	return &Shell{state: StateRunning, manifest: manifest, productMenu: policy, native: native, menuState: menuState, hiddenMenuState: hiddenState, menuOverrides: make(map[string]MenuItemPatch)}, nil
}

func productMenuStates(manifest Manifest, policy *ProductMenuPolicy, overrides map[string]MenuItemPatch) (visible, hidden map[string]MenuItemPatch) {
	menuState := make(map[string]MenuItemPatch)
	remember := func(state map[string]MenuItemPatch, item nativeMenuItem) {
		if item.Type == "separator" || item.ID == "" {
			return
		}
		label := item.Label
		enabled := true
		visible := true
		if item.Enabled != nil {
			enabled = *item.Enabled
		}
		if item.Visible != nil {
			visible = *item.Visible
		}
		state[item.ID] = MenuItemPatch{Label: &label, Enabled: &enabled, Visible: &visible}
		state[item.ID] = mergeMenuItemPatch(state[item.ID], overrides[item.ID])
	}
	visitNativeMenu(nativeMenuWithProductPolicy(manifest, policy), func(item nativeMenuItem) {
		remember(menuState, item)
	})
	hiddenState := make(map[string]MenuItemPatch)
	if policy != nil && len(policy.hidden) != 0 {
		// Product code may keep updating an item or submenu that the user
		// removed from the native menu. Retain its state without rendering it.
		visitNativeMenu(defaultOpenDeskProductMenu(manifest, true), func(item nativeMenuItem) {
			if policy.hidesItem(item.ID) {
				visitNativeMenu([]nativeMenuItem{item}, func(child nativeMenuItem) { remember(hiddenState, child) })
			}
		})
	}
	return menuState, hiddenState
}

func mergeMenuItemPatch(current, patch MenuItemPatch) MenuItemPatch {
	if patch.Label != nil {
		current.Label = patch.Label
	}
	if patch.Enabled != nil {
		current.Enabled = patch.Enabled
	}
	if patch.Visible != nil {
		current.Visible = patch.Visible
	}
	return current
}

func (s *Shell) Start(ctx context.Context) error {
	s.startMu.Lock()
	defer s.startMu.Unlock()
	s.mu.Lock()
	if s.teardown || s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	if s.started {
		s.mu.Unlock()
		return nil
	}
	native := s.native
	s.mu.Unlock()
	_, reopen := native.(reopenNativeHost)
	if native == nil || (!s.manifest.Tray.Enabled && !reopen) {
		return s.completeStartLocked()
	}
	handler := s.DispatchMenuItem
	if reopen {
		handler = s.dispatchReopenNativeAction
	}
	if err := native.Start(ctx, handler); err != nil {
		if !reopen {
			return err
		}
		log.Printf("Finder reopen unavailable: %v", err)
		s.detachReopenNative(ctx, native)
	}
	return s.completeStartLocked()
}

type promptMenuNativeHost interface {
	promptMenuEnabled() bool
	setPromptActionsReady(bool)
	promptMenuGeneration() uint64
}

func (s *Shell) dispatchReopenNativeAction(itemID, source string) {
	if source == "tray-menu" && (itemID == ActionPromptShortcutsShow || itemID == ActionPromptShortcutsAuto || itemID == ActionQuit) {
		s.mu.Lock()
		host, ok := s.native.(promptMenuNativeHost)
		active := ok && host.promptMenuEnabled() && s.userQuitGuard && s.started && !s.teardown && s.state == StateRunning
		s.mu.Unlock()
		if !active || !s.ReopenNativeReady() {
			return
		}
		var err error
		if itemID == ActionQuit {
			err = s.RequestUserQuit(source)
		} else {
			err = s.enqueue(ActionEvent{ID: itemID, Source: source, ObservedAtMS: time.Now().UnixMilli(), NativeGeneration: host.promptMenuGeneration()})
		}
		if err != nil {
			log.Printf("managed prompt menu dispatch failed: %v", err)
		}
		return
	}
	if itemID == ActionOpen && (source == "finder-reopen" || source == "dock-reopen") {
		if s.ReopenNativeReady() {
			if err := s.Activate(source); err != nil && !errors.Is(err, ErrNotRunning) && !errors.Is(err, ErrTornDown) {
				log.Printf("Finder reopen dispatch failed: %v", err)
			}
		}
		return
	}
	if itemID == ActionQuit && source == "os-quit" {
		s.mu.Lock()
		_, reopen := s.native.(reopenNativeHost)
		active := reopen && s.started && !s.teardown && s.state == StateRunning
		if host, ok := s.native.(promptMenuNativeHost); ok && host.promptMenuEnabled() && !s.userQuitGuard {
			active = false
		}
		s.mu.Unlock()
		if !active {
			return
		}
		if err := s.RequestUserQuit(source); err != nil && !errors.Is(err, ErrNotRunning) && !errors.Is(err, ErrTornDown) {
			log.Printf("AppKit quit request dispatch failed: %v", err)
		}
	}
}

func (s *Shell) detachReopenNative(ctx context.Context, host NativeHost) {
	_ = host.Teardown(ctx)
	s.mu.Lock()
	s.native = nil
	s.mu.Unlock()
}

// ReopenNativeReady reports whether this live Shell's delegate-only host has
// actually dispatched on the AppKit main loop.
func (s *Shell) ReopenNativeReady() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	host, ok := s.native.(reopenNativeHost)
	return ok && s.started && !s.teardown && s.state == StateRunning && host.reopenReady()
}

// completeStartLocked runs while startMu is held. If shutdown won the race
// after the native host started, this path owns the one native teardown rather
// than allowing Start and CancelAsync to tear the same host down concurrently.
func (s *Shell) completeStartLocked() error {
	s.mu.Lock()
	if s.teardown || s.state != StateRunning {
		s.mu.Unlock()
		s.cancelAsyncLocked()
		return ErrNotRunning
	}
	s.started = true
	s.mu.Unlock()
	return nil
}

func (s *Shell) RunMain(ctx context.Context) error {
	s.mu.Lock()
	native := s.native
	started := s.started
	s.mu.Unlock()
	if !started {
		return ErrNotStarted
	}
	if host, ok := native.(MainThreadHost); ok {
		err := host.RunMain(ctx)
		unexpected := ctx != nil && ctx.Err() == nil && s.State() == StateRunning
		if reopen, ok := host.(reopenNativeHost); ok {
			if unexpected || err != nil {
				if err == nil {
					err = ErrMainLoopReturned
				}
				log.Printf("Finder reopen stopped: %v", err)
				s.detachReopenNative(ctx, reopen)
			}
			return nil
		}
		if err != nil {
			return err
		}
		// A native main-thread host returning nil is valid only after an
		// intentional shutdown. Treat a live, uncancelled shell as a lifecycle
		// failure instead of allowing App Mode to report a false success.
		if unexpected {
			s.recordTerminalError(ErrMainLoopReturned)
			return ErrMainLoopReturned
		}
	}
	return nil
}

func (s *Shell) State() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

func (s *Shell) Manifest() Manifest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.manifest
}

func (s *Shell) BindActionSink(sink ActionSink) error {
	if sink == nil {
		return errors.New("action sink is required")
	}
	s.dispatchMu.Lock()
	defer s.dispatchMu.Unlock()
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	if s.sink != nil {
		s.mu.Unlock()
		return errors.New("action sink already bound")
	}
	s.sink = sink
	pending := append([]ActionEvent(nil), s.pending...)
	s.pending = nil
	s.mu.Unlock()
	for _, event := range pending {
		if err := sink(event); err != nil {
			s.mu.Lock()
			s.sink = nil
			s.pending = nil
			s.mu.Unlock()
			return err
		}
	}
	return nil
}

func (s *Shell) UnbindActionSink() {
	s.dispatchMu.Lock()
	defer s.dispatchMu.Unlock()
	s.mu.Lock()
	s.sink = nil
	s.pending = nil
	s.mu.Unlock()
}

func (s *Shell) BindRecorderAction(sink ActionSink) error {
	if sink == nil {
		return errors.New("recorder action sink is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.teardown {
		return ErrTornDown
	}
	if s.state != StateRunning {
		return ErrNotRunning
	}
	if s.recorder != nil {
		return errors.New("recorder action sink already bound")
	}
	s.recorder = sink
	return nil
}

func (s *Shell) UnbindRecorderAction() {
	s.mu.Lock()
	s.recorder = nil
	s.mu.Unlock()
}

func (s *Shell) BindMeasurementAction(sink ActionSink) error {
	if sink == nil {
		return errors.New("measurement action sink is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.teardown {
		return ErrTornDown
	}
	if s.state != StateRunning {
		return ErrNotRunning
	}
	if s.measurement != nil {
		return errors.New("measurement action sink already bound")
	}
	s.measurement = sink
	return nil
}

func (s *Shell) UnbindMeasurementAction() {
	s.mu.Lock()
	s.measurement = nil
	s.mu.Unlock()
}

func (s *Shell) BindFlowInstallAction(sink ActionSink) error {
	if sink == nil {
		return errors.New("Flow install action sink is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.teardown {
		return ErrTornDown
	}
	if s.state != StateRunning {
		return ErrNotRunning
	}
	if s.flowInstall != nil {
		return errors.New("Flow install action sink already bound")
	}
	s.flowInstall = sink
	return nil
}

func (s *Shell) UnbindFlowInstallAction() {
	s.mu.Lock()
	s.flowInstall = nil
	s.mu.Unlock()
}

// BindPersonalMenuConfigAction attaches the native menu.json editor action.
// Only the config action bypasses the JavaScript queue here.
func (s *Shell) BindPersonalMenuConfigAction(sink ActionSink) error {
	if sink == nil {
		return errors.New("personal menu config action sink is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.teardown {
		return ErrTornDown
	}
	if s.state != StateRunning {
		return ErrNotRunning
	}
	if s.personalMenuConfig != nil {
		return errors.New("personal menu config action sink already bound")
	}
	s.personalMenuConfig = sink
	return nil
}

func (s *Shell) SetQuitHook(hook func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.teardown {
		s.onQuit = hook
	}
}

// SetWindowCloseQuitHook records an accepted main-window close before teardown.
func (s *Shell) SetWindowCloseQuitHook(hook func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.teardown {
		s.onWindowCloseQuit = hook
	}
}

// SetUserQuitGuard is owned by the Runtime's registered action listeners.
func (s *Shell) SetUserQuitGuard(enabled bool) {
	s.mu.Lock()
	s.userQuitGuard = enabled
	host, ok := s.native.(promptMenuNativeHost)
	active := enabled && !s.teardown && s.state == StateRunning
	s.mu.Unlock()
	// Never synchronously enter AppKit while holding Shell or callback locks.
	if ok {
		host.setPromptActionsReady(active)
	}
}

// RequestUserQuit handles native intent; RequestQuit remains the explicit
// lifecycle transition used by script code and teardown.
func (s *Shell) RequestUserQuit(source string) error {
	s.mu.Lock()
	guarded := s.userQuitGuard || (s.productMenu != nil && !s.productMenu.linkOnly && source != "window-menu")
	var generation uint64
	if host, ok := s.native.(promptMenuNativeHost); ok && host.promptMenuEnabled() {
		generation = host.promptMenuGeneration()
	}
	s.mu.Unlock()
	if guarded {
		return s.enqueue(ActionEvent{ID: ActionUserQuitRequested, Source: source, NativeGeneration: generation})
	}
	return s.ConfirmUserQuit(source)
}

// DispatchMenuItem maps the native menu item identity to its business action.
// Native backends never decide the JavaScript event identity themselves.
func (s *Shell) DispatchMenuItem(itemID, source string) {
	var observedAtMS int64
	if s.manifest.ID == VoiceInputReceiverPackageID {
		observedAtMS = time.Now().UnixMilli()
	}
	s.mu.Lock()
	policy := s.productMenu
	_, hidden := s.hiddenMenuState[itemID]
	running := s.started && !s.teardown && s.state == StateRunning
	s.mu.Unlock()
	if policy != nil && policy.linkApps != nil && strings.HasPrefix(itemID, linkAppPrefix) {
		if running && source == "tray-menu" {
			policy.linkApps.dispatch(itemID)
		}
		return
	}
	if hidden || policy.hidesItem(itemID) {
		return
	}
	if itemID == ActionQuit {
		if err := s.RequestUserQuit(source); err != nil &&
			!errors.Is(err, ErrNotRunning) && !errors.Is(err, ErrTornDown) {
			// Keep the app open if JavaScript cannot receive the request. A
			// forced quit here would bypass its unsaved changes check.
			log.Printf("native App Shell quit request dispatch failed: %v", err)
			ShowPersonalMenuPanel(PersonalMenuPanel{
				Title:   localization.TranslateWithFallback("menu.configPanel.quitTitle", "Could Not Quit OpenDesk"),
				Body:    localization.TranslateWithFallback("menu.configPanel.quitRetry", "OpenDesk is still running. Wait a moment and choose Quit again."),
				Buttons: []string{localization.TranslateWithFallback("menu.configPanel.close", "Close")},
			}, nil)
		}
		return
	}
	var err error
	if itemID == menuProductBrowser && nativeBrowserStatusAvailable && IsOpenDeskProduct(s.manifest) {
		err = s.DispatchAction(ActionBrowserStatus, source)
	} else if source == "tray-menu" && s.manifest.hasProductSupportLink(itemID) {
		err = s.DispatchAction(itemID, source)
	} else if itemID == ActionProductMarketplace && running && source == "tray-menu" &&
		s.manifest.productMarketplace && policy != nil && policy.linkApps != nil && policy.linkApps.managed {
		err = s.DispatchAction(itemID, source)
	} else if isBuiltinAction(itemID) || isProductSystemAction(itemID) {
		err = s.dispatchAction(itemID, source, observedAtMS)
	} else if action, ok := s.manifest.MenuAction(itemID); ok {
		err = s.dispatchAction(action, source, observedAtMS)
	}
	if err == nil || errors.Is(err, ErrNotRunning) || errors.Is(err, ErrTornDown) {
		return
	}
	// Native callbacks have no synchronous JavaScript caller to receive an
	// overflow/scheduling error. Record it and enter the one shutdown path so
	// an event is never silently dropped while the app continues as healthy.
	s.recordTerminalError(fmt.Errorf("native App Shell action dispatch failed: %w", err))
	_ = s.RequestQuit()
}

func (s *Shell) recordTerminalError(err error) {
	if s == nil || err == nil {
		return
	}
	s.mu.Lock()
	if s.terminalErr == nil {
		s.terminalErr = err
	}
	s.mu.Unlock()
}

func (s *Shell) TerminalError() error {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.terminalErr
}

func (s *Shell) DispatchAction(id, source string) error {
	return s.dispatchAction(id, source, 0)
}

func (s *Shell) dispatchAction(id, source string, observedAtMS int64) error {
	id = strings.TrimSpace(id)
	source = strings.TrimSpace(source)
	if id == "" {
		return errors.New("action id is required")
	}
	if source == "" {
		return errors.New("action source is required")
	}
	s.mu.Lock()
	policy := s.productMenu
	_, hidden := s.hiddenMenuState[id]
	if len(s.hiddenMenuState) > 0 && !hidden {
		hidden = findMenuItem(s.manifest.Tray.Menu, func(item MenuItem) bool {
			_, itemHidden := s.hiddenMenuState[item.ID]
			return itemHidden && item.Action == id
		}) != nil
	}
	s.mu.Unlock()
	if id == ActionUserQuitRequested {
		// Only native Quit can emit this event.
		return nil
	}
	if !policy.allowsProductMenuAction(id) {
		return nil
	}
	if source == "tray-menu" || source == "tray-primary" {
		if hidden || (id == ActionProductMenuConfig && !showProductMenuConfig) {
			return nil
		}
	}
	if id == ActionQuit {
		if source == "tray-menu" || source == "tray-primary" {
			return s.RequestUserQuit(source)
		}
		return s.RequestQuit()
	}
	if id == ActionOpen {
		return s.ActivateObserved(source, observedAtMS)
	}
	if id == ActionRecorder {
		return s.dispatchRecorder(ActionEvent{ID: id, Source: source})
	}
	if id == ActionProductMeasurement {
		return s.dispatchMeasurement(ActionEvent{ID: id, Source: source})
	}
	if id == ActionProductInstallFlow {
		return s.dispatchFlowInstall(ActionEvent{ID: id, Source: source})
	}
	if id == ActionProductMenuConfig {
		return s.dispatchPersonalMenuConfig(ActionEvent{ID: id, Source: source})
	}
	if id == ActionBrowserStatus {
		return s.dispatchBrowser(ActionEvent{ID: id, Source: source})
	}
	event := ActionEvent{ID: id, Source: source}
	switch id {
	case "voice-pairing.open", "voice-pairing.cancel", "voice-workflow.open":
		event.ObservedAtMS = observedAtMS
	}
	return s.enqueue(event)
}

func (s *Shell) dispatchMeasurement(event ActionEvent) error {
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	sink := s.measurement
	s.mu.Unlock()
	if sink == nil {
		return nil
	}
	return sink(event)
}

func (s *Shell) dispatchPersonalMenuConfig(event ActionEvent) error {
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	sink := s.personalMenuConfig
	s.mu.Unlock()
	if sink == nil {
		return nil
	}
	return sink(event)
}

func (s *Shell) dispatchFlowInstall(event ActionEvent) error {
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	sink := s.flowInstall
	s.mu.Unlock()
	if sink == nil {
		return nil
	}
	return sink(event)
}

func (s *Shell) dispatchRecorder(event ActionEvent) error {
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	sink := s.recorder
	s.mu.Unlock()
	if sink == nil {
		return nil
	}
	return sink(event)
}

func (s *Shell) enqueue(event ActionEvent) error {
	s.dispatchMu.Lock()
	defer s.dispatchMu.Unlock()
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	if s.sink == nil {
		if len(s.pending) >= pendingEventCapacity {
			s.mu.Unlock()
			return ErrQueueFull
		}
		s.pending = append(s.pending, event)
		s.mu.Unlock()
		return nil
	}
	sink := s.sink
	s.mu.Unlock()
	return sink(event)
}

func (s *Shell) Activate(source string) error {
	return s.ActivateObserved(source, 0)
}

// ActivateObserved preserves the receiver's original open time across handoff and native activation.
func (s *Shell) ActivateObserved(source string, observedAtMS int64) error {
	if s.manifest.ID != VoiceInputReceiverPackageID {
		observedAtMS = 0
	} else if observedAtMS == 0 {
		observedAtMS = time.Now().UnixMilli()
	}
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	native := s.native
	started := s.started
	s.mu.Unlock()
	// Custom tray apps can be windowless. The runtime shows the actual main
	// window if present; activating the status-item process would steal focus.
	if native != nil && started && !s.manifest.UsesCustomTrayMenu() {
		if err := native.Activate(context.Background()); err != nil {
			return err
		}
	}
	return s.enqueue(ActionEvent{ID: ActionOpen, Source: normalizedOpenSource(source), ObservedAtMS: observedAtMS})
}

func normalizedOpenSource(source string) string {
	source = strings.TrimSpace(source)
	if source == "" {
		return "app-activation"
	}
	return source
}

func (s *Shell) UpdateTray(ctx context.Context, patch TrayPatch) error {
	s.mu.Lock()
	if s.teardown || s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	native := s.native
	started := s.started
	enabled := s.manifest.Tray.Enabled
	s.mu.Unlock()
	if !enabled {
		return errors.New("app shell tray is disabled")
	}
	if !started {
		return ErrNotStarted
	}
	host, ok := native.(trayAppearanceHost)
	if !ok {
		return ErrTrayUpdateUnsupported
	}
	return host.updateTray(ctx, patch)
}

func (s *Shell) UpdateMenuItem(ctx context.Context, id string, patch MenuItemPatch) error {
	s.menuMu.Lock()
	defer s.menuMu.Unlock()
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("menu item id is required")
	}
	if patch.Label == nil && patch.Enabled == nil && patch.Visible == nil {
		return errors.New("menu item patch is empty")
	}
	s.mu.Lock()
	if s.teardown {
		s.mu.Unlock()
		return ErrTornDown
	}
	if s.state != StateRunning {
		s.mu.Unlock()
		return ErrNotRunning
	}
	state := s.menuState
	current, ok := state[id]
	sendToNative := ok
	if !ok {
		state = s.hiddenMenuState
		current, ok = state[id]
	}
	if !ok {
		s.mu.Unlock()
		return fmt.Errorf("unknown menu item %q", id)
	}
	if s.manifest.StatusOnlyMenuItem(id) && patch.Enabled != nil && *patch.Enabled {
		s.mu.Unlock()
		return fmt.Errorf("status-only menu item %q is permanently disabled", id)
	}
	if patch.Label != nil {
		label := strings.TrimSpace(*patch.Label)
		if label == "" {
			s.mu.Unlock()
			return errors.New("menu item label cannot be empty")
		}
		patch.Label = &label
	}
	if patch.Enabled != nil {
		value := *patch.Enabled
		patch.Enabled = &value
	}
	if patch.Visible != nil {
		value := *patch.Visible
		patch.Visible = &value
	}
	native := s.native
	started := s.started
	s.mu.Unlock()
	if sendToNative && native != nil && started {
		if err := native.UpdateMenuItem(ctx, id, patch); err != nil {
			return err
		}
	}
	s.mu.Lock()
	if !s.teardown && s.state == StateRunning {
		state[id] = mergeMenuItemPatch(current, patch)
		if s.productMenu != nil {
			s.menuOverrides[id] = mergeMenuItemPatch(s.menuOverrides[id], patch)
		}
	}
	s.mu.Unlock()
	return nil
}

func (s *Shell) MenuItemState(id string) (MenuItemPatch, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, ok := s.menuState[id]
	return state, ok
}

func (s *Shell) BeginShutdown() bool {
	s.dispatchMu.Lock()
	defer s.dispatchMu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.teardown || s.state != StateRunning {
		return false
	}
	s.state = StateQuitting
	s.sink = nil
	s.recorder = nil
	s.measurement = nil
	s.pending = nil
	return true
}

// RequestQuit only transitions state and cancels the owning App Mode context.
// RuntimeLifecycle.CancelAsync owns native teardown so there is one shutdown
// path and callbacks cannot outlive the current Execution.
func (s *Shell) RequestQuit() error {
	return s.ConfirmUserQuit("")
}

// ConfirmUserQuit completes a native quit request, including one approved by a script guard.
func (s *Shell) ConfirmUserQuit(source string) error {
	if !s.BeginShutdown() {
		state := s.State()
		if state == StateQuitting || state == StateStopped {
			return nil
		}
		return ErrNotRunning
	}
	s.quitOnce.Do(func() {
		s.mu.Lock()
		hook := s.onQuit
		windowClose := s.onWindowCloseQuit
		s.mu.Unlock()
		if source == QuitSourceWindowClose && windowClose != nil {
			windowClose()
		}
		if hook != nil {
			hook()
		}
	})
	return nil
}

// CancelAsync is called by RuntimeLifecycle on the Goja owner after the App
// Mode context is canceled. It is safe to repeat and never invokes JavaScript.
func (s *Shell) CancelAsync() {
	if s == nil {
		return
	}
	if s.State() == StateRunning {
		_ = s.RequestQuit()
	}
	// Native Start and Teardown must never overlap. Start uses the same gate
	// and performs cleanup itself if shutdown wins its completion check.
	s.startMu.Lock()
	defer s.startMu.Unlock()
	s.cancelAsyncLocked()
}

func (s *Shell) cancelAsyncLocked() {
	s.closeOnce.Do(func() {
		if s.State() == StateRunning {
			_ = s.RequestQuit()
		}
		s.dispatchMu.Lock()
		s.mu.Lock()
		s.sink = nil
		s.recorder = nil
		s.measurement = nil
		s.personalMenuConfig = nil
		s.pending = nil
		native := s.native
		s.mu.Unlock()
		s.dispatchMu.Unlock()
		if native != nil {
			ctx, cancel := context.WithCancel(context.Background())
			if err := native.Teardown(ctx); err != nil {
				s.recordTerminalError(fmt.Errorf("teardown native App Shell host: %w", err))
			}
			cancel()
		}
		s.mu.Lock()
		s.teardown = true
		s.onQuit = nil
		s.onWindowCloseQuit = nil
		s.state = StateStopped
		s.mu.Unlock()
	})
}

func (s *Shell) Wait() {
	if s == nil {
		return
	}
	s.mu.Lock()
	native := s.native
	s.mu.Unlock()
	if native != nil {
		native.Wait()
	}
}

func (s *Shell) ResourceCounts() (running int, queued int) {
	if s == nil {
		return 0, 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.teardown && s.state == StateRunning {
		running = 1
	}
	return running, len(s.pending)
}

func (s *Shell) Teardown() error {
	if s == nil {
		return nil
	}
	_ = s.RequestQuit()
	s.CancelAsync()
	s.Wait()
	return s.TerminalError()
}

// DockReopen reports an actual managed native entry, never a manifest opt-in.
func (s *Shell) DockReopen() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	host, ok := s.native.(interface{ dockReopenEnabled() bool })
	return ok && host.dockReopenEnabled()
}

// PromptMenuEnabled is an internal managed-host capability, not Manifest data.
func (s *Shell) PromptMenuEnabled() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	host, ok := s.native.(promptMenuNativeHost)
	return ok && host.promptMenuEnabled() && !s.teardown && s.state == StateRunning
}
