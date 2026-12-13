package automation

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"unicode"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"opendesk/internal/macosbundle"
	officialassets "opendesk/internal/officialassets"
	"opendesk/pkg/appshell"
	"opendesk/pkg/customui"
	"opendesk/pkg/localization"
	"opendesk/pkg/nativeextension"
	"opendesk/pkg/terminalstyle"
)

// InitJSOptions 控制 JS 运行时初始化行为。
type InitJSOptions struct {
	EventSink EventSink
	Context   context.Context
	EventLoop *eventloop.EventLoop
	// WorkDir is the already-normalized execution directory. It is passed to
	// the shared File backend; InitJS callers that omit it retain host-cwd
	// behavior for legacy synchronous File methods.
	WorkDir string
	// Environment is the execution-owned string snapshot. A non-nil empty map
	// is intentional for remote executions and must not fall back to os.Environ.
	Environment                     map[string]string
	EnableNativeExtensions          bool
	EnableESP32HID                  bool
	EnableUnsafeNativeExtensionCall bool
	NativeExtensionRoots            []nativeextension.DiscoveryRoot
	AppNativeExtensions             *nativeextension.Registry
	EnableCustomUI                  bool
	CustomUIActivationSource        customui.ActivationSource
	CustomUIDriver                  customui.Driver
	CustomUIHostPath                string
	CustomUISessionID               string
	CustomUIBaseDir                 string
	OnAsyncError                    func(error)
	// GlobalShortcutBackendFactory is an internal dependency seam for runtime
	// tests. Normal executions leave it nil and use the platform backend.
	GlobalShortcutBackendFactory GlobalShortcutBackendFactory
	// DesktopEventBackendFactory is an internal dependency seam for lifecycle
	// and event-storm tests. Product executions use the explicit polling backend.
	DesktopEventBackendFactory DesktopEventBackendFactory
	// AudioBackendFactory is an internal dependency seam for Audio unit tests.
	// Normal executions use the platform-selected backend.
	AudioBackendFactory AudioBackendFactory
	// AudioCaptureBackendFactory is an internal dependency seam for known-sound
	// watcher tests. Product executions currently use the explicit unsupported
	// backend until a platform capture backend has real runtime evidence.
	AudioCaptureBackendFactory AudioCaptureBackendFactory
	// ClipboardBackendFactory is an internal dependency seam for rich-format,
	// size-limit, format-negotiation, and privacy tests.
	ClipboardBackendFactory ClipboardBackendFactory
	// ScreenCaptureBackendFactory is an internal dependency seam for selector,
	// recording lifecycle, and structured-error tests.
	ScreenCaptureBackendFactory  ScreenCaptureBackendFactory
	ScreenCaptureDisplayResolver func() []DisplayInfo
	// AppBackendFactory and AppWindowProbe are internal dependency seams for
	// lifecycle and readiness tests. Product executions reuse the native app
	// snapshot plus the existing normalized Window facade.
	AppBackendFactory AppBackendFactory
	AppWindowProbe    func(int64) (bool, error)
	// AccessibilityBackendFactory is an internal dependency seam for bounded
	// query, action, cancellation, and lifecycle tests. Product executions use
	// the platform backend selected by the Accessibility owner.
	AccessibilityBackendFactory AccessibilityBackendFactory
	// NotificationInteractionBackendFactory is an internal dependency seam for
	// own-app list/wait/dismiss lifecycle and privacy tests.
	NotificationInteractionBackendFactory NotificationInteractionBackendFactory
	// SystemSessionBackendFactory is an internal seam for confirmation,
	// capability, and destructive-action tests. Product executions use the
	// platform backend.
	SystemSessionBackendFactory SystemSessionBackendFactory
	// EnableCommand is set by trusted local script entrypoints. Generic Runtime,
	// HTTP, MCP, and Scheduler executions leave it false.
	EnableCommand bool
	// EnableDownload opts trusted local executions into HTTPClient's native
	// streaming file writer. Remote HTTP, MCP, and Scheduler executions remain
	// denied before either a network request or a filesystem side effect.
	EnableDownload bool
	// EnableWebhook opts a trusted local execution into the loopback-only
	// short-processing Webhook transport. It is independent from download and
	// remains false for generic Runtime, HTTP, MCP, and Scheduler executions.
	EnableWebhook bool
	// EnableAccessibility opts a trusted local execution into the first-party
	// native Accessibility owner. Generic Runtime, HTTP, MCP, and Scheduler
	// executions leave it false while retaining the capability summary.
	EnableAccessibility bool
	// BrowserDOM is a separate, explicit trusted-host capability. Its policy
	// binds one local website/tab before any JavaScript or MCP action.
	EnableBrowserDOM bool
	BrowserDOMPolicy BrowserDOMPolicy
	// AccessibilityPolicy is an optional host-owned restriction for a bounded
	// first-party execution. Ordinary local scripts leave it zero-valued. The
	// Accessibility Workbench uses it to deny every mutation/value read and to
	// bind all semantic queries to one exact resolved window identity.
	AccessibilityPolicy AccessibilityExecutionPolicy
	// EnableSQLite is deliberately separate from File: it opts a trusted local
	// execution into the first-party SQLite owner. Shared Runtime initialization
	// leaves it false for HTTP, MCP, and Scheduler executions so this global
	// cannot silently expand remote host filesystem access.
	EnableSQLite bool
	// EnableRecorderCapture is set only by the trusted local CLI when the user
	// supplies -allow-recorder-capture. File-only buildActions/generateScript
	// remain available when it is false.
	EnableRecorderCapture bool
	// RecorderStartGate is an execution-scoped host policy hook. Returning an
	// error rejects Recorder.start without stopping, pausing, or queueing any
	// other execution.
	RecorderStartGate func() error
	// RecorderCaptureStateChanged notifies a trusted host when native Recorder
	// capture becomes active or has fully stopped. It is never exposed to
	// JavaScript and must not access Goja or block the Recorder worker.
	RecorderCaptureStateChanged func(active bool)
	// MeasurementOpen is a first-party Recorder bridge. It is not part of the
	// public Runtime API and remains absent unless App Mode supplies the shared
	// process-owned Measurement service.
	MeasurementOpen func(context.Context) error
	// EnableProductLocale projects the process-owned Locale Core into a trusted
	// product auxiliary execution. Unlike AppShell, it never installs or binds
	// the automation.app action dispatcher.
	EnableProductLocale bool
	// AppOwnedScriptRun is a first-party product bridge used by the bundled
	// Script Runner. It creates a separate JavaScript Execution inside the App
	// host process so protected desktop operations retain the App's OS identity.
	// It is deliberately not exposed through the public automation.app object.
	AppOwnedScriptInspect AppOwnedScriptInspector
	AppOwnedScriptRead    AppOwnedScriptReader
	AppOwnedScriptRun     AppOwnedScriptRunner
	AppOwnedExecutionID   AppOwnedExecutionIDAllocator
	// AppOwnedFlowInspect/AppOwnedFlowRun are private product bridges used by
	// the bundled assistant/Runner to inspect and launch one canonical installed
	// Flow through the same App-owned execution owner. They are never public
	// Runtime APIs and ordinary executions leave both nil.
	AppOwnedFlowInspect AppOwnedFlowInspector
	AppOwnedFlowRun     AppOwnedFlowRunner
	// ExecutionID binds a capture session and its manifest to this Runtime.
	ExecutionID string
	// RecorderBackendFactory and RecorderWindowProbe are internal seams for
	// native readiness, failure, scope, and teardown tests. Product executions
	// use the libuiohook adapter and the native active-window probe.
	RecorderBackendFactory RecorderBackendFactory
	RecorderWindowProbe    RecorderWindowProbe
	// SQLiteProtectedPaths is an additional deny-list supplied by a trusted
	// host owner (for example a configured Scheduler store). Paths are resolved
	// with the same WorkDir rules as SQLite.open before the global is injected.
	SQLiteProtectedPaths []string
	// AppShell is set only by the explicit -app pipeline. It preserves the
	// existing global App while enabling native automation.app in this Execution.
	AppShell      *appshell.Shell
	PromptManager *PromptManagerBinding
	OnReady       func(*RuntimeLifecycle)
}

// RuntimeLifecycle exposes only teardown-safe resources to the runtime owner.
// It is supplied during InitJSWithOptions and must not be used to access Goja
// from another goroutine.
type RuntimeLifecycle struct {
	Timers         *Timer
	HTTP           *HTTPClient
	Sound          *Sound
	UI             *CustomUIRuntime
	GlobalShortcut *GlobalShortcutRuntime
	Events         *DesktopEventsRuntime
	AppWindowWatch *AppWindowWatchRuntime
	AppWindowQuery *AppWindowQueryRuntime
	ScreenCapture  *ScreenCaptureRuntime
	App            *AppRuntime
	AppShell       *AppShellRuntime
	Accessibility  *AccessibilityRuntime
	Notifications  *NotificationsRuntime
	Command        *CommandRuntime
	AudioPatterns  *AudioPatternRuntime
	FileJSON       *FileJSONRuntime
	FileSystem     *FileSystem
	SQLite         *SQLiteRuntime
	Recorder       *RecorderRuntime
	BrowserDOM     *BrowserDOMRuntime
	Clipboard      *Clipboard
}

// Wait joins host workers after their execution context has been cancelled.
// RuntimeLifecycle is never exposed to JavaScript.
func (l *RuntimeLifecycle) Wait() {
	if l != nil && l.BrowserDOM != nil {
		l.BrowserDOM.Wait()
	}
	if l != nil && l.HTTP != nil {
		l.HTTP.Wait()
	}
	if l != nil && l.Sound != nil {
		l.Sound.Wait()
	}
	if l != nil && l.UI != nil {
		l.UI.Wait()
	}
	if l != nil && l.AppShell != nil {
		l.AppShell.Wait()
	}
	if l != nil && l.Events != nil {
		l.Events.Wait()
	}
	if l != nil && l.AppWindowWatch != nil {
		l.AppWindowWatch.Wait()
	}
	if l != nil && l.AppWindowQuery != nil {
		l.AppWindowQuery.Wait()
	}
	if l != nil && l.ScreenCapture != nil {
		l.ScreenCapture.Wait()
	}
	if l != nil && l.App != nil {
		l.App.Wait()
	}
	if l != nil && l.Accessibility != nil {
		l.Accessibility.Wait()
	}
	if l != nil && l.Notifications != nil {
		l.Notifications.Wait()
	}
	if l != nil && l.Command != nil {
		l.Command.Wait()
	}
	if l != nil && l.AudioPatterns != nil {
		l.AudioPatterns.Wait()
	}
	if l != nil && l.FileJSON != nil {
		l.FileJSON.Wait()
	}
	if l != nil && l.SQLite != nil {
		l.SQLite.Wait()
	}
	if l != nil && l.Recorder != nil {
		l.Recorder.Wait()
	}
}

// CancelAsync discards pending host callbacks after the execution context is
// cancelled. It is called by the runtime owner before EventLoop.Terminate.
func (l *RuntimeLifecycle) CancelAsync() {
	if l != nil && l.Clipboard != nil {
		l.Clipboard.closeStaging()
	}
	if l != nil && l.BrowserDOM != nil {
		l.BrowserDOM.Close()
	}
	if l != nil && l.AppShell != nil {
		l.AppShell.BeginCancel()
	}
	if l != nil && l.HTTP != nil {
		l.HTTP.CancelPending()
	}
	if l != nil && l.UI != nil {
		l.UI.CancelAsync()
	}
	if l != nil && l.Sound != nil {
		l.Sound.Close()
	}
	if l != nil && l.GlobalShortcut != nil {
		l.GlobalShortcut.Close()
	}
	if l != nil && l.Events != nil {
		l.Events.Close()
	}
	if l != nil && l.AppWindowWatch != nil {
		l.AppWindowWatch.Close()
	}
	if l != nil && l.AppWindowQuery != nil {
		l.AppWindowQuery.Close()
	}
	if l != nil && l.ScreenCapture != nil {
		l.ScreenCapture.Close()
	}
	if l != nil && l.App != nil {
		l.App.Close()
	}
	if l != nil && l.Accessibility != nil {
		l.Accessibility.Close()
	}
	if l != nil && l.Notifications != nil {
		l.Notifications.Close()
	}
	if l != nil && l.Command != nil {
		l.Command.Close()
	}
	if l != nil && l.AudioPatterns != nil {
		l.AudioPatterns.Close()
	}
	if l != nil && l.FileJSON != nil {
		l.FileJSON.CancelPending()
	}
	if l != nil && l.FileSystem != nil {
		l.FileSystem.Close()
	}
	if l != nil && l.SQLite != nil {
		l.SQLite.CancelPending()
	}
	if l != nil && l.Recorder != nil {
		l.Recorder.Close()
	}
	if l != nil && l.AppShell != nil {
		l.AppShell.FinishCancel()
	}
}

// AsyncCounts is a teardown diagnostic owned by the execution runtime.
func (l *RuntimeLifecycle) AsyncCounts() (timers int, workers int64, callbacks int) {
	if l == nil {
		return 0, 0, 0
	}
	if l.Timers != nil {
		timers = l.Timers.Count()
	}
	if l.HTTP != nil {
		workers = l.HTTP.ActiveWorkers()
		callbacks = l.HTTP.PendingCallbacks()
	}
	if l.Sound != nil {
		soundWorkers, _, _ := l.Sound.ResourceCounts()
		workers += soundWorkers
	}
	if l.UI != nil {
		uiWorkers, uiCallbacks := l.UI.AsyncCounts()
		workers += uiWorkers
		callbacks += uiCallbacks
	}
	if l.GlobalShortcut != nil {
		bindings, pending := l.GlobalShortcut.ResourceCounts()
		callbacks += bindings + pending
	}
	if l.Events != nil {
		subscriptions, pending := l.Events.ResourceCounts()
		callbacks += subscriptions + pending
	}
	if l.AppWindowWatch != nil {
		subscriptions, pending := l.AppWindowWatch.ResourceCounts()
		callbacks += subscriptions + pending
		workers += l.AppWindowWatch.NativeWorkers()
	}
	if l.AppWindowQuery != nil {
		queryWorkers, queryPending := l.AppWindowQuery.ResourceCounts()
		workers += queryWorkers
		callbacks += queryPending
	}
	if l.ScreenCapture != nil {
		captureWorkers, capturePending, _ := l.ScreenCapture.ResourceCounts()
		workers += captureWorkers
		callbacks += capturePending
	}
	if l.App != nil {
		appWorkers, appPending := l.App.ResourceCounts()
		workers += appWorkers
		callbacks += appPending
	}
	if l.AppShell != nil {
		appShellWorkers, appShellCallbacks := l.AppShell.AsyncCounts()
		workers += appShellWorkers
		callbacks += appShellCallbacks
	}
	if l.Accessibility != nil {
		accessibilityWorkers, accessibilityCallbacks := l.Accessibility.AsyncCounts()
		workers += accessibilityWorkers
		callbacks += accessibilityCallbacks
	}
	if l.Notifications != nil {
		notificationWorkers, notificationPending := l.Notifications.ResourceCounts()
		workers += notificationWorkers
		callbacks += notificationPending
	}
	if l.Command != nil {
		commandWorkers, commandCallbacks, _ := l.Command.ResourceCounts()
		workers += commandWorkers
		callbacks += int(commandCallbacks)
	}
	if l.AudioPatterns != nil {
		audioWorkers, audioCallbacks := l.AudioPatterns.AsyncCounts()
		workers += audioWorkers
		callbacks += audioCallbacks
	}
	if l.FileJSON != nil {
		fileWorkers, fileCallbacks, _ := l.FileJSON.ResourceCounts()
		workers += fileWorkers
		callbacks += fileCallbacks
	}
	if l.SQLite != nil {
		sqliteWorkers, sqliteCallbacks, _ := l.SQLite.ResourceCounts()
		workers += sqliteWorkers
		callbacks += sqliteCallbacks
	}
	if l.Recorder != nil {
		recorderWorkers, recorderCallbacks := l.Recorder.AsyncCounts()
		workers += recorderWorkers
		callbacks += recorderCallbacks
	}
	return timers, workers, callbacks
}

type RuntimeResourceCounts struct {
	Timers                int
	HTTPWorkers           int64
	HTTPCallbacks         int
	HTTPTemps             int64
	UIWorkers             int64
	UIPending             int
	UIQueued              int
	UIWindows             int
	UIListeners           int
	UIDriverSinks         int
	UIHostProcesses       int
	ShortcutBindings      int
	ShortcutPending       int
	EventSubscriptions    int
	EventPending          int
	CaptureWorkers        int64
	CapturePending        int
	CaptureSessions       int
	AppWorkers            int64
	AppPending            int
	AppShellRunning       int
	AppShellWorkers       int64
	AppShellPending       int
	AppShellQueued        int
	AppShellListeners     int
	SoundWorkers          int64
	SoundPending          int
	SoundPlaybacks        int
	NotificationWorkers   int64
	NotificationPending   int
	CommandWorkers        int64
	CommandCallbacks      int64
	CommandProcesses      int
	AudioPatternWorkers   int64
	AudioPatternPending   int
	AudioPatternWatches   int
	AudioPatternSessions  int
	FileJSONWorkers       int64
	FileJSONCallbacks     int
	FileJSONTemps         int64
	FileHandles           int
	SQLiteWorkers         int64
	SQLiteCallbacks       int
	SQLiteHandles         int
	RecorderWorkers       int64
	RecorderPending       int
	RecorderSessions      int
	RecorderBackendLeases int
	RecorderWriters       int

	AppWindowWatchSubscriptions int
	AppWindowWatchPending       int
	AppWindowWatchWorkers       int64

	AppWindowQueryWorkers int64
	AppWindowQueryPending int

	AccessibilityWorkers         int64
	AccessibilityPending         int
	AccessibilityQueued          int
	AccessibilityRefs            int
	AccessibilityNativeResources int
}

func (l *RuntimeLifecycle) ResourceCounts() RuntimeResourceCounts {
	counts := RuntimeResourceCounts{}
	if l == nil {
		return counts
	}
	if l.Timers != nil {
		counts.Timers = l.Timers.Count()
	}
	if l.HTTP != nil {
		counts.HTTPWorkers = l.HTTP.ActiveWorkers()
		counts.HTTPCallbacks = l.HTTP.PendingCallbacks()
		counts.HTTPTemps = l.HTTP.ActiveTempResources()
	}
	if l.UI != nil {
		ui := l.UI.ResourceCounts()
		counts.UIWorkers = ui.Workers
		counts.UIPending = ui.Pending
		counts.UIQueued = ui.Queued
		counts.UIWindows = ui.Windows
		counts.UIListeners = ui.Listeners
		counts.UIDriverSinks = ui.DriverSinks
		counts.UIHostProcesses = ui.HostProcesses
	}
	if l.GlobalShortcut != nil {
		counts.ShortcutBindings, counts.ShortcutPending = l.GlobalShortcut.ResourceCounts()
	}
	if l.Events != nil {
		counts.EventSubscriptions, counts.EventPending = l.Events.ResourceCounts()
	}
	if l.AppWindowWatch != nil {
		counts.AppWindowWatchSubscriptions, counts.AppWindowWatchPending = l.AppWindowWatch.ResourceCounts()
		counts.AppWindowWatchWorkers = l.AppWindowWatch.NativeWorkers()
	}
	if l.AppWindowQuery != nil {
		counts.AppWindowQueryWorkers, counts.AppWindowQueryPending = l.AppWindowQuery.ResourceCounts()
	}
	if l.ScreenCapture != nil {
		counts.CaptureWorkers, counts.CapturePending, counts.CaptureSessions = l.ScreenCapture.ResourceCounts()
	}
	if l.App != nil {
		counts.AppWorkers, counts.AppPending = l.App.ResourceCounts()
	}
	if l.AppShell != nil {
		counts.AppShellRunning, counts.AppShellWorkers, counts.AppShellPending, counts.AppShellQueued, counts.AppShellListeners = l.AppShell.ResourceCounts()
	}
	if l.Accessibility != nil {
		accessibility := l.Accessibility.ResourceCounts()
		counts.AccessibilityWorkers = accessibility.Workers
		counts.AccessibilityPending = accessibility.Pending
		counts.AccessibilityQueued = accessibility.Queued
		counts.AccessibilityRefs = accessibility.Refs
		counts.AccessibilityNativeResources = accessibility.NativeResources
	}
	if l.Sound != nil {
		counts.SoundWorkers, counts.SoundPending, counts.SoundPlaybacks = l.Sound.ResourceCounts()
	}
	if l.Notifications != nil {
		counts.NotificationWorkers, counts.NotificationPending = l.Notifications.ResourceCounts()
	}
	if l.Command != nil {
		counts.CommandWorkers, counts.CommandCallbacks, counts.CommandProcesses = l.Command.ResourceCounts()
	}
	if l.AudioPatterns != nil {
		counts.AudioPatternWorkers, counts.AudioPatternPending, counts.AudioPatternWatches, counts.AudioPatternSessions = l.AudioPatterns.ResourceCounts()
	}
	if l.FileJSON != nil {
		counts.FileJSONWorkers, counts.FileJSONCallbacks, counts.FileJSONTemps = l.FileJSON.ResourceCounts()
	}
	if l.FileSystem != nil {
		counts.FileHandles = l.FileSystem.OpenHandleCount()
	}
	if l.SQLite != nil {
		counts.SQLiteWorkers, counts.SQLiteCallbacks, counts.SQLiteHandles = l.SQLite.ResourceCounts()
	}
	if l.Recorder != nil {
		counts.RecorderWorkers, counts.RecorderPending, counts.RecorderSessions, counts.RecorderBackendLeases, counts.RecorderWriters = l.Recorder.ResourceCounts()
	}
	return counts
}

func (c RuntimeResourceCounts) IsZero() bool {
	return c.Timers == 0 && c.HTTPWorkers == 0 && c.HTTPCallbacks == 0 && c.HTTPTemps == 0 &&
		c.UIWorkers == 0 && c.UIPending == 0 && c.UIQueued == 0 && c.UIWindows == 0 &&
		c.UIListeners == 0 && c.UIDriverSinks == 0 && c.UIHostProcesses == 0 &&
		c.ShortcutBindings == 0 && c.ShortcutPending == 0 &&
		c.EventSubscriptions == 0 && c.EventPending == 0 && c.AppWindowWatchSubscriptions == 0 && c.AppWindowWatchPending == 0 && c.AppWindowWatchWorkers == 0 && c.AppWindowQueryWorkers == 0 && c.AppWindowQueryPending == 0 &&
		c.CaptureWorkers == 0 && c.CapturePending == 0 && c.CaptureSessions == 0 &&
		c.AppWorkers == 0 && c.AppPending == 0 && c.AppShellRunning == 0 && c.AppShellWorkers == 0 &&
		c.AppShellPending == 0 && c.AppShellQueued == 0 && c.AppShellListeners == 0 &&
		c.AccessibilityWorkers == 0 && c.AccessibilityPending == 0 && c.AccessibilityQueued == 0 &&
		c.AccessibilityRefs == 0 && c.AccessibilityNativeResources == 0 &&
		c.SoundWorkers == 0 && c.SoundPending == 0 && c.SoundPlaybacks == 0 &&
		c.NotificationWorkers == 0 && c.NotificationPending == 0 &&
		c.CommandWorkers == 0 && c.CommandCallbacks == 0 && c.CommandProcesses == 0 &&
		c.AudioPatternWorkers == 0 && c.AudioPatternPending == 0 && c.AudioPatternWatches == 0 && c.AudioPatternSessions == 0 &&
		c.FileJSONWorkers == 0 && c.FileJSONCallbacks == 0 && c.FileJSONTemps == 0 &&
		c.FileHandles == 0 && c.SQLiteWorkers == 0 && c.SQLiteCallbacks == 0 && c.SQLiteHandles == 0 &&
		c.RecorderWorkers == 0 && c.RecorderPending == 0 && c.RecorderSessions == 0 && c.RecorderBackendLeases == 0 && c.RecorderWriters == 0
}

func (c RuntimeResourceCounts) String() string {
	return fmt.Sprintf("timers=%d httpWorkers=%d httpCallbacks=%d httpTemps=%d uiWorkers=%d uiPending=%d uiQueued=%d uiWindows=%d uiListeners=%d uiDriverSinks=%d uiHostProcesses=%d shortcutBindings=%d shortcutPending=%d eventSubscriptions=%d eventPending=%d appWindowWatchSubscriptions=%d appWindowWatchPending=%d appWindowWatchWorkers=%d appWindowQueryWorkers=%d appWindowQueryPending=%d captureWorkers=%d capturePending=%d captureSessions=%d appWorkers=%d appPending=%d appShellRunning=%d appShellWorkers=%d appShellPending=%d appShellQueued=%d appShellListeners=%d accessibilityWorkers=%d accessibilityPending=%d accessibilityQueued=%d accessibilityRefs=%d accessibilityNativeResources=%d soundWorkers=%d soundPending=%d soundPlaybacks=%d notificationWorkers=%d notificationPending=%d commandWorkers=%d commandCallbacks=%d commandProcesses=%d audioPatternWorkers=%d audioPatternPending=%d audioPatternWatches=%d audioPatternSessions=%d fileJSONWorkers=%d fileJSONCallbacks=%d fileJSONTemps=%d fileHandles=%d sqliteWorkers=%d sqliteCallbacks=%d sqliteHandles=%d recorderWorkers=%d recorderPending=%d recorderSessions=%d recorderBackendLeases=%d recorderWriters=%d",
		c.Timers, c.HTTPWorkers, c.HTTPCallbacks, c.HTTPTemps, c.UIWorkers, c.UIPending, c.UIQueued,
		c.UIWindows, c.UIListeners, c.UIDriverSinks, c.UIHostProcesses, c.ShortcutBindings, c.ShortcutPending,
		c.EventSubscriptions, c.EventPending, c.AppWindowWatchSubscriptions, c.AppWindowWatchPending, c.AppWindowWatchWorkers, c.AppWindowQueryWorkers, c.AppWindowQueryPending, c.CaptureWorkers, c.CapturePending, c.CaptureSessions,
		c.AppWorkers, c.AppPending, c.AppShellRunning, c.AppShellWorkers, c.AppShellPending, c.AppShellQueued, c.AppShellListeners,
		c.AccessibilityWorkers, c.AccessibilityPending, c.AccessibilityQueued,
		c.AccessibilityRefs, c.AccessibilityNativeResources, c.SoundWorkers, c.SoundPending, c.SoundPlaybacks,
		c.NotificationWorkers, c.NotificationPending, c.CommandWorkers, c.CommandCallbacks, c.CommandProcesses,
		c.AudioPatternWorkers, c.AudioPatternPending, c.AudioPatternWatches, c.AudioPatternSessions,
		c.FileJSONWorkers, c.FileJSONCallbacks, c.FileJSONTemps, c.FileHandles,
		c.SQLiteWorkers, c.SQLiteCallbacks, c.SQLiteHandles,
		c.RecorderWorkers, c.RecorderPending, c.RecorderSessions, c.RecorderBackendLeases, c.RecorderWriters)
}

func emitRuntimeLog(sink EventSink, level, message string, fields map[string]any) {
	if sink != nil {
		sink.Emit("framework", level, "runtime", "log", message, fields)
		return
	}
	prefix := "[INFO]"
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		prefix = "[DEBUG]"
	case "warn":
		prefix = "[WARN]"
	case "error":
		prefix = "[ERROR]"
	}
	line := terminalstyle.ColorizeTaggedLine(fmt.Sprintf("%s %s", prefix, message), terminalstyle.ModeAuto, os.Stdout)
	_, _ = terminalstyle.WriteString(os.Stdout, line+"\n")
}

func AutoMapMethods(runtime *goja.Runtime, goObj interface{}, jsObjName string) map[string]interface{} {
	jsObj := AutoMapObject(runtime, goObj)
	runtime.Set(jsObjName, jsObj)
	return jsObj
}

func toLowerFirst(str string) string {
	if len(str) == 0 {
		return ""
	}
	r := []rune(str)
	r[0] = unicode.ToLower(r[0])
	return string(r)
}

func createJSMethodWrapper(runtime *goja.Runtime, receiver reflect.Value, method reflect.Method) func(call goja.FunctionCall) goja.Value {
	return func(call goja.FunctionCall) goja.Value {
		methodType := method.Type

		// 检查方法是否是可变参数方法
		isVariadic := methodType.IsVariadic()

		// 计算固定参数的数量（不包括接收者）
		numIn := methodType.NumIn()
		if isVariadic {
			numIn--
		}

		inputs := make([]reflect.Value, 0, len(call.Arguments)+1)
		inputs = append(inputs, receiver) // 添加接收者

		// 处理固定参数
		for i := 1; i < numIn; i++ {
			paramType := methodType.In(i)
			if i-1 < len(call.Arguments) {
				jsArg := call.Arguments[i-1]
				goArg := reflect.New(paramType).Elem()
				if err := runtime.ExportTo(jsArg, goArg.Addr().Interface()); err != nil {
					panic(runtime.NewGoError(fmt.Errorf("failed to convert parameter %d: %v", i, err)))
				}
				inputs = append(inputs, goArg)
			} else {
				inputs = append(inputs, reflect.Zero(paramType))
			}
		}

		// 处理可变参数
		if isVariadic {
			sliceType := methodType.In(methodType.NumIn() - 1)
			elemType := sliceType.Elem()

			// 将剩余的参数转换为切片元素
			for i := numIn - 1; i < len(call.Arguments); i++ {
				jsArg := call.Arguments[i]
				goArg := reflect.New(elemType).Elem()

				// 特殊处理 interface{} 类型
				if elemType.Kind() == reflect.Interface {
					if exported := jsArg.Export(); exported != nil {
						goArg = reflect.ValueOf(exported)
					}
				} else {
					if err := runtime.ExportTo(jsArg, goArg.Addr().Interface()); err != nil {
						panic(runtime.NewGoError(fmt.Errorf("failed to convert variadic parameter %d: %v", i, err)))
					}
				}
				inputs = append(inputs, goArg)
			}
		}

		// 调用方法
		results := method.Func.Call(inputs)

		// 处理返回值
		if len(results) == 0 {
			return goja.Undefined()
		}

		// 检查错误返回值
		if len(results) > 0 {
			lastResult := results[len(results)-1]
			if lastResult.Type().Implements(reflect.TypeOf((*error)(nil)).Elem()) {
				if !lastResult.IsNil() {
					panic(structuredGoError(runtime, lastResult.Interface().(error)))
				}
				results = results[:len(results)-1]
			}
		}

		// 如果没有其他返回值，返回 undefined
		if len(results) == 0 {
			return goja.Undefined()
		}

		// 转换返回值为 JavaScript 值
		return jsValueForResult(runtime, results[0].Interface())
	}
}

// jsErrorProperties is deliberately package-private: native Runtime APIs may
// opt into structured JavaScript errors without teaching this generic
// reflection bridge about every public error type.
type jsErrorProperties interface {
	JSProperties() map[string]interface{}
}

func structuredGoError(runtime *goja.Runtime, err error) *goja.Object {
	object := runtime.NewGoError(err)
	var structured jsErrorProperties
	if errors.As(err, &structured) {
		for key, value := range structured.JSProperties() {
			_ = object.Set(key, value)
		}
	}
	return object
}

func jsValueForResult(runtime *goja.Runtime, result interface{}) goja.Value {
	switch v := result.(type) {
	case []byte:
		return runtime.ToValue(runtime.NewArrayBuffer(v))
	case *FileHandle:
		if v == nil {
			return goja.Null()
		}
		return runtime.ToValue(fileHandleJSObject(runtime, v))
	case *Browser:
		if v == nil {
			return goja.Null()
		}
		return runtime.ToValue(AutoMapObject(runtime, v))
	case *BrowserContext:
		if v == nil {
			return goja.Null()
		}
		return runtime.ToValue(AutoMapObject(runtime, v))
	case *Page:
		if v == nil {
			return goja.Null()
		}
		return runtime.ToValue(autoMapPageResult(runtime, v))
	case DisplayModeInfo:
		return runtime.ToValue(displayModeToMap(v))
	case []DisplayModeInfo:
		return runtime.ToValue(displayModesToMaps(v))
	case DisplayModeChangeResult:
		return runtime.ToValue(displayModeChangeToMap(v))
	default:
		return runtime.ToValue(result)
	}
}

// autoMapPageResult preserves the public page shape when a browser or context
// method returns a native Page. Raw Go pointers expose fields but not the
// JavaScript method names required by the compatibility surface.
func autoMapPageResult(runtime *goja.Runtime, page *Page) map[string]interface{} {
	pageMethods := AutoMapObject(runtime, page)
	pageObj := make(map[string]interface{}, len(pageMethods)+3)
	for name, method := range pageMethods {
		pageObj[name] = method
	}
	pageObj["mouse"] = mapMouseToJS(runtime, page.Mouse)
	pageObj["keyboard"] = mapKeyboardToJS(runtime, page.Keyboard)
	pageObj["touchscreen"] = AutoMapObject(runtime, page.Touchscreen)
	return pageObj
}

// jsMethodAllowlist is the native half of the documented JavaScript API. It
// is intentionally explicit: adding an exported Go method cannot publish a
// new JavaScript capability by accident. Polyfill-only methods are catalogued
// in tests/runtime-api/manifest.js and never belong here.
var jsMethodAllowlist = map[reflect.Type][]string{
	reflect.TypeOf((*Console)(nil)):        {"Log", "Info", "Warn", "Error", "Debug", "Table", "Group", "GroupEnd", "Time", "TimeEnd", "Clear"},
	reflect.TypeOf((*HTTPClient)(nil)):     {"Request", "Get", "Post", "Download"},
	reflect.TypeOf((*System)(nil)):         {"Delay", "GetPlatformInfo", "GetSystemInfo", "GetProcessList", "KillProcess", "GetNetworkInterfaces", "GetNetworkConnections", "GetPowerInfo", "Shutdown", "Restart", "Sleep", "GetDirectoryContents", "GetExecutablePath", "GetWorkingDirectory", "GetUserInfo", "IsAdministrator", "GetSystemMetrics", "GetFingerprint", "ToJSON"},
	reflect.TypeOf((*WindowManager)(nil)):  {"GetCapabilities", "GetActiveWindow", "GetAppWindow", "GetWindowByTitle", "GetFocusWindow", "Current", "Activate", "Focus", "SetWindowBounds", "SetWidth", "SetHeight", "Maximize", "Minimize", "Restore", "RestoreByPID", "MinimizeByPID", "MaximizeByPID", "CloseWindow", "CloseActiveWindow", "Kill", "Title", "GetTitle", "Content", "GetContent", "List", "SetAlwaysOnTop", "UnsetTopMost", "BringToTop"},
	reflect.TypeOf((*FileSystem)(nil)):     {"Path", "RealPath", "Cwd", "Create", "CreateIfNotExists", "CreateWithDirs", "Exists", "EnsureDir", "Read", "ReadBytes", "Write", "WriteNew", "Append", "WriteBytes", "AppendBytes", "Copy", "RenameWithoutExtension", "Rename", "Move", "GetExtension", "GetName", "GetNameWithoutExtension", "Remove", "RemoveDir", "ListDir", "IsFile", "IsDir", "IsEmptyDir", "GetHumanReadableSize", "GetSimplifiedPath", "Join", "Open"},
	reflect.TypeOf((*FileHandle)(nil)):     {"Close", "Read", "ReadBytes", "Write", "WriteBytes", "Seek", "Truncate", "Sync", "TryLock"},
	reflect.TypeOf((*AppStorage)(nil)):     {"GetItem", "SetItem", "RemoveItem", "Clear", "GetLength", "Key"},
	reflect.TypeOf((*Sound)(nil)):          {"PlaySuccess", "PlayFail", "PlayWarning", "PlayError", "PlayCaptcha", "PlaySound", "Play"},
	reflect.TypeOf((*ImageColor)(nil)):     {"FindPos", "FindImage", "FindImages", "Diff", "LoadBase64", "Resize", "Clip", "Pixel", "FindColor", "FindColorBlocks", "HasColor", "IsGray", "GetSize", "Save", "FindRedChannel", "FindGreenChannel", "FindBlueChannel", "ToRGB", "ToRGBA", "ToHSL", "ToHSLA", "IsColorSimilar", "AnalyzeLayout"},
	reflect.TypeOf((*OCR)(nil)):            {"ExtractText"},
	reflect.TypeOf((*Vision)(nil)):         {"RunOCR", "DetectUI", "GetCapabilities", "AnalyzeLayout", "AnnotateRegions"},
	reflect.TypeOf((*Page)(nil)):           {"Browser", "Context", "Screenshot", "CaptureScreen", "CheckScreenshotPermissions", "OpenMacOSPrivacySettings", "RequestMacPermissions", "EnsureMacPermissions", "RequestMacAutomationPermission", "Goto", "OpenURL", "OpenApp", "OpenURLInApp", "Title", "WaitFor", "Url"},
	reflect.TypeOf((*Mouse)(nil)):          {"Click", "ClickForPID", "Move", "Down", "Up", "GetPos", "Wheel"},
	reflect.TypeOf((*Keyboard)(nil)):       {"Type", "Press", "Down", "Up", "Combination"},
	reflect.TypeOf((*Touchscreen)(nil)):    {"Tap"},
	reflect.TypeOf((*Browser)(nil)):        {"NewPage", "NewContext", "DefaultContext", "Contexts", "Pages", "LastPage", "Close", "IsClosed"},
	reflect.TypeOf((*BrowserContext)(nil)): {"Browser", "NewPage", "AdoptPage", "Pages", "LastPage", "Close", "IsClosed", "Cookies", "SetCookies", "ClearCookies", "Storage", "SetStorage", "GetStorage", "ClearStorage", "Session", "SetSessionValue", "GetSessionValue", "ClearSession"},
	reflect.TypeOf((*Screen)(nil)):         {"GetWidth", "GetHeight", "GetDisplays", "GetPrimaryDisplay", "GetDisplay", "GetVirtualBounds", "Pixel", "Pixels", "GetDisplayCapabilities", "GetDisplayMode", "ListDisplayModes", "SetDisplayMode"},
}

// AutoMapObject creates the explicit JavaScript method mapping for a known
// native API object. Unknown Go types receive no reflected methods.
func AutoMapObject(runtime *goja.Runtime, goObj interface{}) map[string]interface{} {
	val := reflect.ValueOf(goObj)
	jsObj := make(map[string]interface{})
	if !val.IsValid() || (val.Kind() == reflect.Ptr && val.IsNil()) {
		return jsObj
	}
	typ := val.Type()
	for _, goMethodName := range jsMethodAllowlist[typ] {
		method, found := typ.MethodByName(goMethodName)
		if !found || method.PkgPath != "" {
			continue
		}
		jsObj[toLowerFirst(goMethodName)] = createJSMethodWrapper(runtime, val, method)
	}
	return jsObj
}

// MapPageToJS 将 Page 对象映射到 JS 环境
func MapPageToJS(runtime *goja.Runtime, page *Page) error {
	// 创建 page 对象的方法映射
	pageMethods := AutoMapObject(runtime, page)

	// 创建各个组件的方法映射
	mouseMethods := mapMouseToJS(runtime, page.Mouse)
	keyboardMethods := mapKeyboardToJS(runtime, page.Keyboard)
	touchscreenMethods := AutoMapObject(runtime, page.Touchscreen)

	// 创建完整的 page 对象结构
	pageObj := make(map[string]interface{})

	// 添加方法
	for name, method := range pageMethods {
		pageObj[name] = method
	}

	// 添加组件
	pageObj["mouse"] = mouseMethods
	pageObj["keyboard"] = keyboardMethods
	pageObj["touchscreen"] = touchscreenMethods

	// 设置到 JS 运行时
	runtime.Set("page", pageObj)

	return nil
}

func getExecutableDirWithSink(sink EventSink) (string, error) {
	execPath, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("failed to get executable path: %v", err)
	}
	execDir := filepath.Dir(macosbundle.MainExecutableForLinkedApp(execPath))
	emitRuntimeLog(sink, "debug", fmt.Sprintf("Executable directory: %s", execDir), nil)
	return execDir, nil
}

// getExecutableDir 返回可执行文件所在目录。
func getExecutableDir() (string, error) {
	return getExecutableDirWithSink(nil)
}

func hasJSFiles(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".js") {
			return true
		}
	}
	return false
}

// resolveResourceDirWithSink 优先查找可执行文件目录，其次查找当前工作目录。
func resolveResourceDirWithSink(name string, sink EventSink) (string, error) {
	candidates := make([]string, 0, 8)

	appendProbeChain := func(base string) {
		if strings.TrimSpace(base) == "" {
			return
		}
		current := base
		for {
			candidates = append(candidates, filepath.Join(current, name))
			parent := filepath.Dir(current)
			if parent == current {
				break
			}
			current = parent
		}
	}

	if execDir, err := getExecutableDirWithSink(sink); err == nil {
		// Signed macOS bundles seal JavaScript as resources, rather than
		// treating every .js file in Contents/MacOS as executable nested code.
		if filepath.Base(execDir) == "MacOS" && filepath.Base(filepath.Dir(execDir)) == "Contents" {
			candidates = append(candidates, filepath.Join(filepath.Dir(execDir), "Resources", name))
		}
		appendProbeChain(execDir)
	}
	if wd, err := os.Getwd(); err == nil {
		appendProbeChain(wd)
	}

	seen := make(map[string]struct{})
	for _, dir := range candidates {
		if _, ok := seen[dir]; ok {
			continue
		}
		seen[dir] = struct{}{}

		emitRuntimeLog(sink, "debug", fmt.Sprintf("Probing %s in: %s", name, dir), nil)
		if hasJSFiles(dir) {
			emitRuntimeLog(sink, "debug", fmt.Sprintf("Using %s from: %s", name, dir), nil)
			return dir, nil
		}
	}

	if len(candidates) == 0 {
		return "", fmt.Errorf("no candidate directory available for %s", name)
	}

	if err := os.MkdirAll(candidates[0], 0o755); err != nil {
		return "", fmt.Errorf("failed to create %s directory: %v", name, err)
	}
	emitRuntimeLog(sink, "warn", fmt.Sprintf("No JS files found for %s, fallback directory: %s", name, candidates[0]), nil)
	return candidates[0], nil
}

// resolveResourceDir 保持原有无 sink 调用入口。
func resolveResourceDir(name string) (string, error) {
	return resolveResourceDirWithSink(name, nil)
}

type compiledJavaScriptAsset struct {
	name    string
	program *goja.Program
}

type compiledJavaScriptBundle struct {
	dir    string
	assets []compiledJavaScriptAsset
	err    error
}

var staticJavaScriptBundles = struct {
	sync.Mutex
	byName map[string]compiledJavaScriptBundle
}{byName: make(map[string]compiledJavaScriptBundle)}

// staticJavaScriptReadFile is a narrow seam for cache verification. Production
// always uses os.ReadFile; tests replace it only while exercising a reset cache.
var staticJavaScriptReadFile = os.ReadFile

// loadStaticJavaScriptAssets resolves, reads, and compiles each static asset at
// most once per process. goja.Program is immutable and safe to run in multiple
// runtimes, which removes per-runtime filesystem I/O and parse costs.
func loadStaticJavaScriptAssets(runtime *goja.Runtime, name, label string, sink EventSink) error {
	staticJavaScriptBundles.Lock()
	bundle, exists := staticJavaScriptBundles.byName[name]
	if !exists {
		bundle = compileStaticJavaScriptAssets(name, label, sink)
		staticJavaScriptBundles.byName[name] = bundle
	}
	staticJavaScriptBundles.Unlock()
	if bundle.err != nil {
		return bundle.err
	}

	for _, asset := range bundle.assets {
		if _, err := runtime.RunProgram(asset.program); err != nil {
			return fmt.Errorf("failed to execute %s %s: %w", label, asset.name, err)
		}
		emitRuntimeLog(sink, "debug", fmt.Sprintf("Loaded %s: %s", label, asset.name), nil)
	}
	return nil
}

func compileStaticJavaScriptAssets(name, label string, sink EventSink) compiledJavaScriptBundle {
	dir, err := resolveResourceDirWithSink(name, sink)
	if err != nil {
		return compiledJavaScriptBundle{err: fmt.Errorf("failed to resolve %s directory: %w", label, err)}
	}
	emitRuntimeLog(sink, "debug", fmt.Sprintf("Compiling %s from: %s", label, dir), nil)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return compiledJavaScriptBundle{dir: dir, err: fmt.Errorf("failed to read %s directory: %w", label, err)}
	}

	files := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".js") {
			files = append(files, entry.Name())
		}
	}
	sort.Strings(files)
	if len(files) == 0 {
		emitRuntimeLog(sink, "warn", fmt.Sprintf("No %s files found in: %s", label, dir), nil)
	}

	bundle := compiledJavaScriptBundle{dir: dir, assets: make([]compiledJavaScriptAsset, 0, len(files))}
	for _, file := range files {
		path := filepath.Join(dir, file)
		content, err := staticJavaScriptReadFile(path)
		if err != nil {
			bundle.err = fmt.Errorf("failed to read %s %s: %w", label, file, err)
			return bundle
		}
		program, err := goja.Compile(path, string(content), false)
		if err != nil {
			bundle.err = fmt.Errorf("failed to compile %s %s: %w", label, file, err)
			return bundle
		}
		bundle.assets = append(bundle.assets, compiledJavaScriptAsset{name: file, program: program})
	}
	return bundle
}

func loadPolyfillsWithSink(runtime *goja.Runtime, sink EventSink) error {
	return loadStaticJavaScriptAssets(runtime, "polyfills", "polyfill", sink)
}

func loadPolyfills(runtime *goja.Runtime) error {
	return loadPolyfillsWithSink(runtime, nil)
}

func loadJSLibsWithSink(runtime *goja.Runtime, sink EventSink) error {
	return loadStaticJavaScriptAssets(runtime, "jslibs", "JS library", sink)
}

func loadJSLibs(runtime *goja.Runtime) error {
	return loadJSLibsWithSink(runtime, nil)
}

type initEventSink struct {
	base EventSink
}

func (s initEventSink) Emit(category, level, source, kind, message string, fields map[string]any) {
	if s.base == nil {
		return
	}
	// Anything emitted through the bootstrap console belongs to the runtime,
	// never to the user's script. Benign console.log/info calls in polyfills are
	// diagnostics, so surface them as framework debug while preserving warn/error.
	source = "runtime"
	if category == "script" {
		category = "framework"
		if level == "info" {
			level = "debug"
		}
	}
	s.base.Emit(category, level, source, kind, message, fields)
}

// InitJSWithOptions 初始化 JS 环境并支持事件接收器。
func InitJSWithOptions(runtime *goja.Runtime, opts InitJSOptions) error {
	initSink := initEventSink{base: opts.EventSink}
	consoleMethods := AutoMapObject(runtime, NewConsoleWithSink(initSink))
	runtime.Set("console", consoleMethods)

	httpClient := NewHTTPClientWithOptions(runtime, opts.Context, opts.EventLoop, opts.OnAsyncError, HTTPClientOptions{
		WorkDir: opts.WorkDir, EnableDownload: opts.EnableDownload, EnableWebhook: opts.EnableWebhook,
	})
	httpMethods := AutoMapObject(runtime, httpClient)
	registerWebhook(httpMethods, httpClient)
	runtime.Set("http", httpMethods)

	timer := NewTimer(runtime, opts.EventLoop, opts.OnAsyncError)
	timer.RegisterInRuntime()

	var sessionBackend SystemSessionBackend
	if opts.SystemSessionBackendFactory != nil {
		sessionBackend = opts.SystemSessionBackendFactory()
	}
	system := NewSystemWithSessionBackend(runtime, timer, sessionBackend)
	systemMethods := AutoMapObject(runtime, system)
	productWebsite, err := officialassets.ProductWebsite()
	if err != nil {
		return fmt.Errorf("load OpenDesk product identity: %w", err)
	}
	product := map[string]any{
		"id":      "com.opendesk.desktop",
		"name":    "OpenDesk",
		"website": productWebsite,
	}
	// Product-page presentation is deliberately scoped to the first-party App
	// Mode package. It projects the already-configured Locale Core into its
	// JavaScript execution; it is not a second catalog loader and it is never
	// passed to Assistant model channels or prompts.
	if opts.EnableProductLocale || (opts.AppShell != nil && appshell.IsOpenDeskProduct(opts.AppShell.Manifest())) {
		product["locale"] = productLocaleBridge(runtime, localization.Default())
	}
	systemMethods["product"] = product
	if err := registerSystemEnvironment(runtime, opts.Environment, systemMethods); err != nil {
		return err
	}
	registerSystemSession(runtime, system, systemMethods)
	runtime.Set("System", systemMethods)
	if err := registerWebCrypto(runtime); err != nil {
		return err
	}

	windowManager := NewWindowManager()
	windowMethods := AutoMapObject(runtime, windowManager)
	appWindowQuery := registerAppWindowQuery(runtime, opts, windowManager, windowMethods)
	runtime.Set("window", windowMethods)

	clipboard := registerClipboard(runtime, opts)
	appRuntime := registerApp(runtime, opts)
	notificationsRuntime := registerNotifications(runtime, opts)
	commandRuntime := registerCommand(runtime, opts)
	browserDOMRuntime := registerBrowserDOM(runtime, opts)

	globalShortcut := registerGlobalShortcut(runtime, opts)
	events := registerDesktopEvents(runtime, opts)

	fileSystem, err := NewFileSystemWithWorkDir(opts.WorkDir)
	if err != nil {
		return fmt.Errorf("failed to create File filesystem: %w", err)
	}
	fileSystemMethods := AutoMapObject(runtime, fileSystem)
	fileObject := runtime.NewObject()
	for name, method := range fileSystemMethods {
		if err := fileObject.Set(name, method); err != nil {
			return fmt.Errorf("failed to register File.%s: %w", name, err)
		}
	}
	fileJSON, err := registerFileJSON(runtime, fileObject, fileSystem, opts)
	if err != nil {
		return fmt.Errorf("failed to register File JSON methods: %w", err)
	}
	runtime.Set("File", fileObject)
	var sqliteRuntime *SQLiteRuntime
	if opts.EnableSQLite {
		sqliteRuntime, err = registerSQLite(runtime, fileSystem, opts)
		if err != nil {
			return fmt.Errorf("failed to register SQLite: %w", err)
		}
	}
	if err := registerPath(runtime, fileSystem.Cwd()); err != nil {
		return fmt.Errorf("failed to register path: %w", err)
	}

	appStorage := NewAppStorage("testMonkey")
	appStorageMethods := AutoMapObject(runtime, appStorage)
	runtime.Set("AppStorage", appStorageMethods)

	// Sound playback and Audio pattern watching both own asynchronous resources.
	// Their lifecycle owners are retained so execution teardown stops workers,
	// native sessions, Promise waiters, and bounded queues. Audio's volume/device
	// control backend remains synchronous and needs no separate lifecycle owner.
	sound := registerSound(runtime, opts)
	_, audioPatterns := registerAudio(runtime, opts)

	imageColor := NewImageColor()
	imageColorMethods := AutoMapObject(runtime, imageColor)
	runtime.Set("ImageColor", imageColorMethods)

	ocr := NewOCR()
	ocrMethods := AutoMapObject(runtime, ocr)
	runtime.Set("OCR", ocrMethods)

	vision := NewVision()
	visionMethods := AutoMapObject(runtime, vision)
	runtime.Set("Vision", visionMethods)

	// DesktopVision is the existing deployment-owned visual-observation bridge.
	// Its Observe method is privacy-gated in the native owner; polyfills never
	// receive model, provider, credentials, or an input-capable surface.
	desktopVision := NewDesktopVision()
	runtime.Set("DesktopVision", AutoMapObject(runtime, desktopVision))

	esp32HID, err := registerESP32HID(runtime, opts)
	if err != nil {
		return fmt.Errorf("failed to register ESP32HID: %w", err)
	}
	if opts.EnableNativeExtensions {
		if err := registerNativeExtensionsWithESP32(runtime, opts.Context, opts.EventSink, opts.NativeExtensionRoots, esp32HID, opts.AppNativeExtensions); err != nil {
			return fmt.Errorf("failed to register NativeExtensions: %w", err)
		}
	}
	if opts.EnableUnsafeNativeExtensionCall {
		if err := registerNativeExtension(runtime, opts.Context, opts.EventSink); err != nil {
			return fmt.Errorf("failed to register NativeExtension: %w", err)
		}
	}
	uiRuntime, err := registerCustomUI(runtime, opts)
	if err != nil {
		return fmt.Errorf("failed to register custom UI: %w", err)
	}
	// Dialog is always injected so untrusted transports get a stable,
	// fail-closed DIALOG_DISABLED error rather than an absent global. Its native
	// implementation is still owned by the explicitly authorized Custom UI host.
	if err := registerDialog(runtime, uiRuntime, opts); err != nil {
		return fmt.Errorf("failed to register Dialog: %w", err)
	}

	page := NewPageWithContext(opts.Context)
	mouseMethods := mapMouseToJS(runtime, page.Mouse)
	keyboardMethods := mapKeyboardToJS(runtime, page.Keyboard)
	touchscreenMethods := AutoMapObject(runtime, page.Touchscreen)

	runtime.Set("mouse", mouseMethods)
	runtime.Set("keyboard", keyboardMethods)
	runtime.Set("touchscreen", touchscreenMethods)

	pageMethods := AutoMapObject(runtime, page)
	pageObj := make(map[string]interface{})
	for name, method := range pageMethods {
		pageObj[name] = method
	}
	pageObj["mouse"] = mouseMethods
	pageObj["keyboard"] = keyboardMethods
	pageObj["touchscreen"] = touchscreenMethods

	// Provide explicit raw inject surfaces before polyfills load so compatibility
	// wrappers can decorate the legacy object model instead of failing on missing
	// globals.
	runtime.Set("page____Inject", pageObj)
	runtime.Set("page", pageObj)

	browser := NewBrowserWithContext(opts.Context)
	browser.DefaultContext().AdoptPage(page)
	browserMethods := AutoMapObject(runtime, browser)
	runtime.Set("browser____Inject", browserMethods)
	runtime.Set("browser", browserMethods)

	defaultContext := browser.DefaultContext()
	contextMethods := AutoMapObject(runtime, defaultContext)
	runtime.Set("context____Inject", contextMethods)
	runtime.Set("context", contextMethods)

	// notify() is supplied by 000-systemBase.js. Register its native bridge
	// before loading polyfills so every execution transport gets the documented
	// global helper through the same Runtime initialization path.
	if err := runtime.Set("notify____Inject", func(call goja.FunctionCall) goja.Value {
		return notifyBridge(runtime, call)
	}); err != nil {
		return fmt.Errorf("failed to register notify bridge: %w", err)
	}
	recorderRuntime, err := registerRecorder(runtime, opts)
	if err != nil {
		return fmt.Errorf("failed to register Recorder: %w", err)
	}
	recorderReady := false
	defer func() {
		if !recorderReady {
			recorderRuntime.Close()
			recorderRuntime.Wait()
		}
	}()
	if opts.MeasurementOpen != nil {
		if err := runtime.Set("__opendeskMeasurement", map[string]any{
			"open": func() {
				if err := opts.MeasurementOpen(opts.Context); err != nil {
					panic(runtime.NewGoError(err))
				}
			},
		}); err != nil {
			return fmt.Errorf("failed to register internal Measurement bridge: %w", err)
		}
	}

	appShellRuntime, err := registerAppShell(runtime, opts, uiRuntime)
	if err != nil {
		return fmt.Errorf("failed to register automation.app: %w", err)
	}
	defer func() {
		if !recorderReady && appShellRuntime != nil {
			appShellRuntime.CancelAsync()
			appShellRuntime.Wait()
		}
	}()

	if err := loadPolyfillsWithSink(runtime, opts.EventSink); err != nil {
		return fmt.Errorf("failed to load polyfills: %v", err)
	}
	if err := loadJSLibsWithSink(runtime, opts.EventSink); err != nil {
		return fmt.Errorf("failed to load JS libraries: %v", err)
	}

	// 初始化完成后切换到真实脚本日志接收器，避免把运行期脚本日志继续记为 framework。
	scriptConsoleMethods := AutoMapObject(runtime, NewConsoleWithSink(opts.EventSink))
	for _, name := range []string{"log", "info", "warn", "error", "debug"} {
		method := scriptConsoleMethods[name].(func(goja.FunctionCall) goja.Value)
		scriptConsoleMethods[name] = func(call goja.FunctionCall) goja.Value {
			arguments := append([]goja.Value(nil), call.Arguments...)
			for index, argument := range arguments {
				if goja.IsUndefined(argument) {
					arguments[index] = runtime.ToValue("undefined")
				} else if goja.IsNull(argument) {
					arguments[index] = runtime.ToValue("null")
				}
			}
			call.Arguments = arguments
			return method(call)
		}
	}
	runtime.Set("console", scriptConsoleMethods)

	screen := NewScreen()
	screenMethods := AutoMapObject(runtime, screen)
	screenCapture := registerScreenCapture(runtime, screenMethods, opts)
	runtime.Set("Screen", screenMethods)
	if _, err := runtime.RunString(`Screen.screenshot = page.screenshot;`); err != nil {
		return fmt.Errorf("failed to bind Screen.screenshot: %v", err)
	}
	accessibilityRuntime, err := registerAccessibility(runtime, opts, appRuntime, windowManager)
	if err != nil {
		if accessibilityRuntime != nil {
			accessibilityRuntime.Close()
			accessibilityRuntime.Wait()
		}
		return fmt.Errorf("failed to register Accessibility: %w", err)
	}
	if err := attachUIMenu(runtime, accessibilityRuntime); err != nil {
		accessibilityRuntime.Close()
		accessibilityRuntime.Wait()
		return fmt.Errorf("failed to attach UI menu methods: %w", err)
	}
	appWindowWatch, err := RegisterAppWindowWatch(runtime, opts)
	if err != nil {
		return fmt.Errorf("failed to register window.watchAppWindow: %w", err)
	}
	if opts.OnReady != nil {
		opts.OnReady(&RuntimeLifecycle{Timers: timer, HTTP: httpClient, Sound: sound, UI: uiRuntime, GlobalShortcut: globalShortcut, Events: events, AppWindowWatch: appWindowWatch, AppWindowQuery: appWindowQuery, ScreenCapture: screenCapture, App: appRuntime, AppShell: appShellRuntime, Accessibility: accessibilityRuntime, Notifications: notificationsRuntime, Command: commandRuntime, AudioPatterns: audioPatterns, FileJSON: fileJSON, FileSystem: fileSystem, SQLite: sqliteRuntime, Recorder: recorderRuntime, BrowserDOM: browserDOMRuntime, Clipboard: clipboard})
	}
	recorderReady = true
	return nil
}

// InitJS 保持原有初始化入口。
func InitJS(runtime *goja.Runtime) error {
	return InitJSWithOptions(runtime, InitJSOptions{})
}
