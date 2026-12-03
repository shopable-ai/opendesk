import AppKit
import ApplicationServices
import CoreGraphics
import Carbon.HIToolbox

struct RecordingWindow {
    let windowId: UInt32
    let windowOwnerPid: Int32
    let label: String
    let title: String?
    let bounds: CGRect

    static func visible(excludingOwner ownerPID: Int32? = nil) -> [RecordingWindow] {
        // Core Graphics returns the frontmost windows first.
        let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        return rows.compactMap { row in
            guard let id = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value, id > 0,
                  let owner = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, owner > 0,
                  owner != ownerPID, owner != getpid(),
                  (row[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 0 > 0,
                  let bounds = row[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
                  rect.width > 1, rect.height > 1 else { return nil }
            let app = row[kCGWindowOwnerName as String] as? String ?? "应用"
            let title = (row[kCGWindowName as String] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let visibleTitle = title.flatMap { $0.isEmpty ? nil : $0 }
            let label = visibleTitle.map { "\(app) — \($0)" } ?? app
            return RecordingWindow(windowId: id, windowOwnerPid: owner, label: label, title: visibleTitle, bounds: rect)
        }
    }

    @MainActor
    static func pick(excluding windowId: UInt32) throws -> RecordingWindow? {
        guard CGPreflightScreenCaptureAccess() else { throw BridgeError("SCREEN_RECORDING_PERMISSION_REQUIRED") }
        // The recorder hides its controls before starting the picker. Resolve its owner even when hidden.
        let rows = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] ?? []
        let ownerPID = rows.first { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId }
            .flatMap { ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value }
        guard let ownerPID else { throw BridgeError("TARGET_UNAVAILABLE") }
        guard !visible(excludingOwner: ownerPID).isEmpty else { throw BridgeError("NO_RECORDING_WINDOWS") }
        return try DesktopWindowPicker(excludingOwner: ownerPID).run()
    }
}

struct ActiveRecordingWindow {
    let id: CGWindowID
    let ownerPID: pid_t
    private let accessibility: (app: AXUIElement, window: AXUIElement)?
    private typealias GetWindow = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> Int32
    private static let getWindow = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow")
        .map { unsafeBitCast($0, to: GetWindow.self) }

    init(id: CGWindowID, ownerPID: pid_t) {
        self.id = id
        self.ownerPID = ownerPID
        accessibility = Self.accessibleWindow(id: id, ownerPID: ownerPID)
    }

    func exists() -> Bool? {
        // The reference-window query can omit a minimized window. Include offscreen IDs.
        guard let rows = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]],
              !rows.isEmpty else { return nil }
        let row = rows.first {
            ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == id &&
                ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == ownerPID
        }
        if (row?[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue == true { return true }

        // An application can retain a closed window in WindowServer. Compare the
        // known AX element only after the window leaves the screen.
        guard let accessibility else { return row != nil }
        var rawWindows: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(accessibility.app, kAXWindowsAttribute as CFString, &rawWindows)
        guard status == .success || status == .noValue else { return row == nil ? false : nil }
        if status == .success {
            guard let windows = rawWindows as? [AXUIElement] else { return nil }
            if windows.contains(where: { CFEqual($0, accessibility.window) }) { return true }
            // Some applications replace the AX element when minimizing the same native window.
            let deadline = ProcessInfo.processInfo.systemUptime + 0.30
            for window in windows {
                guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
                if Self.nativeID(window) == id { return true }
            }
        }
        var minimized: CFTypeRef?
        AXUIElementCopyAttributeValue(accessibility.window, kAXMinimizedAttribute as CFString, &minimized)
        return (minimized as? Bool) == true
    }

    private static func accessibleWindow(id: CGWindowID, ownerPID: pid_t) -> (AXUIElement, AXUIElement)? {
        guard AXIsProcessTrusted() else { return nil }
        let app = AXUIElementCreateApplication(ownerPID)
        guard AXUIElementSetMessagingTimeout(app, 0.15) == .success else { return nil }
        var rawWindows: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &rawWindows) == .success,
              let windows = rawWindows as? [AXUIElement] else { return nil }
        let deadline = ProcessInfo.processInfo.systemUptime + 0.30
        for window in windows {
            guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
            if nativeID(window) == id { return (app, window) }
        }
        return nil
    }

    // Match the native window ID, following the OpenDesk app-scoped AX lookup.
    private static func nativeID(_ window: AXUIElement) -> CGWindowID? {
        guard AXUIElementSetMessagingTimeout(window, 0.15) == .success else { return nil }
        var value: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(window, "AXWindowNumber" as CFString, &value)
        if let number = value as? NSNumber, number.uint32Value != 0 { return number.uint32Value }
        guard status == .success || status == .attributeUnsupported || status == .noValue else { return nil }
        var id: CGWindowID = 0
        return getWindow?(window, &id) == 0 && id != 0 ? id : nil
    }
}

@MainActor
private final class DesktopWindowPicker: NSObject {
    private let ownerPID: Int32
    private var panels: [WindowPickerPanel] = []
    private var selected: RecordingWindow?
    private var pending: RecordingWindow?
    private var finished = false

    init(excludingOwner ownerPID: Int32) {
        self.ownerPID = ownerPID
    }

    func run() throws -> RecordingWindow? {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()
        for screen in NSScreen.screens {
            guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { continue }
            let panel = WindowPickerPanel(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            panel.setFrame(screen.frame, display: false)
            panel.title = "OpenDesk Window Picker"
            panel.level = .screenSaver
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = false
            panel.acceptsMouseMovedEvents = true
            panel.isReleasedWhenClosed = false
            panel.picker = self
            panel.contentView = WindowPickerView(screen: screen, displayBounds: CGDisplayBounds(id.uint32Value), picker: self)
            panels.append(panel)
        }
        guard let keyPanel = panels.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? panels.first else {
            throw BridgeError("NO_RECORDING_WINDOWS")
        }
        let notifications = NotificationCenter.default
        defer {
            notifications.removeObserver(self)
            for panel in panels { panel.close() }
        }
        for panel in panels { panel.orderFrontRegardless() }
        // The console is already hidden. Take focus so Escape reaches the picker immediately.
        app.activate(ignoringOtherApps: true)
        keyPanel.makeKeyAndOrderFront(nil)
        updateHover()
        notifications.addObserver(self, selector: #selector(screenParametersChanged),
                                  name: NSApplication.didChangeScreenParametersNotification, object: app)
        notifications.addObserver(self, selector: #selector(cancel), name: NSApplication.didResignActiveNotification, object: app)
        app.run()
        return selected
    }

    private func windowUnderPointer() -> RecordingWindow? {
        let location = NSEvent.mouseLocation
        guard let view = panels.compactMap({ $0.contentView as? WindowPickerView }).first(where: {
            $0.screenFrame.contains(location)
        }) else { return nil }
        let point = CGPoint(x: view.displayBounds.minX + location.x - view.screenFrame.minX,
                            y: view.displayBounds.minY + view.screenFrame.maxY - location.y)
        return RecordingWindow.visible(excludingOwner: ownerPID).first { $0.bounds.contains(point) }
    }

    func updateHover() {
        let hovered = windowUnderPointer()
        for case let view as WindowPickerView in panels.compactMap(\.contentView) {
            view.highlight = hovered?.bounds
        }
        (hovered == nil ? NSCursor.crosshair : NSCursor.pointingHand).set()
    }

    func beginClick() { pending = windowUnderPointer() }

    func endClick() {
        defer { pending = nil }
        guard let pending, let current = windowUnderPointer(),
              current.windowId == pending.windowId, current.windowOwnerPid == pending.windowOwnerPid else {
            updateHover()
            return
        }
        finish(current)
    }

    @objc func cancel() { finish(nil) }

    @objc private func screenParametersChanged() {
        if NSScreen.screens.map(\.frame) != panels.map(\.frame) { cancel() }
    }

    private func finish(_ window: RecordingWindow?) {
        guard !finished else { return }
        finished = true
        selected = window
        NSCursor.arrow.set()
        let app = NSApplication.shared
        app.stop(nil)
        // A notification can stop the picker between input events.
        if let wake = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [],
                                         timestamp: 0, windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0) {
            app.postEvent(wake, atStart: true)
        }
    }
}

private final class WindowPickerPanel: NSWindow {
    weak var picker: DesktopWindowPicker?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown && event.keyCode == kVK_Escape {
            picker?.cancel()
            return
        }
        super.sendEvent(event)
    }
}

private final class WindowPickerView: NSView {
    let screenFrame: CGRect
    let displayBounds: CGRect
    private let visibleTop: CGFloat
    private weak var picker: DesktopWindowPicker?
    private var tracking: NSTrackingArea?
    var highlight: CGRect? {
        didSet { if highlight != oldValue { needsDisplay = true } }
    }

    init(screen: NSScreen, displayBounds: CGRect, picker: DesktopWindowPicker) {
        self.screenFrame = screen.frame
        self.displayBounds = displayBounds
        self.visibleTop = screen.visibleFrame.maxY - screen.frame.minY
        self.picker = picker
        super.init(frame: CGRect(origin: .zero, size: screen.frame.size))
        setAccessibilityLabel("点选录制窗口，按 Esc 取消")
    }

    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeAlways, .mouseMoved, .mouseEnteredAndExited],
                                  owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { picker?.updateHover() }
    override func mouseMoved(with event: NSEvent) { picker?.updateHover() }
    override func mouseDragged(with event: NSEvent) { picker?.updateHover() }
    override func mouseDown(with event: NSEvent) { picker?.beginClick() }
    override func mouseUp(with event: NSEvent) { picker?.endClick() }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.black.withAlphaComponent(0.36).setFill()
        bounds.fill()
        if let highlight {
            let rect = CGRect(x: highlight.minX - displayBounds.minX, y: displayBounds.maxY - highlight.maxY,
                              width: highlight.width, height: highlight.height)
            if bounds.intersects(rect) {
                NSColor.controlAccentColor.withAlphaComponent(0.28).setFill()
                rect.fill()
                NSColor.controlAccentColor.setStroke()
                let border = NSBezierPath(rect: rect.insetBy(dx: 1.5, dy: 1.5))
                border.lineWidth = 3
                border.stroke()
            }
        }
        let hint: NSString = "点选录制窗口   ·   Esc 取消"
        let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 15, weight: .semibold),
                                                         .foregroundColor: NSColor.white]
        let size = hint.size(withAttributes: attributes)
        let text = NSRect(x: (bounds.width - size.width) / 2, y: visibleTop - size.height - 22,
                          width: size.width, height: size.height)
        NSColor(white: 0.10, alpha: 0.94).setFill()
        NSBezierPath(roundedRect: text.insetBy(dx: -15, dy: -8), xRadius: 8, yRadius: 8).fill()
        hint.draw(in: text, withAttributes: attributes)
    }
}
