import AppKit
import Carbon

struct KeyDisplaySettings: Decodable {
    enum Position: String, Decodable { case topLeft, topRight, bottomLeft, bottomRight }
    enum Style: String, Decodable { case dark, light }
    let position: Position
    let size: Int
    let style: Style
}

// Exact modifiers and fixed virtual key codes. No Unicode translation or event data leaves this callback path.
enum ApprovedRecordingShortcut: String {
    case save = "⌘ + S"
    case undo = "Ctrl + Z"

    static func match(flags: CGEventFlags, readKeyCode: () -> Int64?) -> Self? {
        let modifiers = flags.intersection([.maskCommand, .maskControl, .maskShift, .maskAlternate,
                                            .maskSecondaryFn, .maskAlphaShift, .maskHelp, .maskNumericPad])
        switch modifiers {
        case .maskCommand: return readKeyCode() == Int64(kVK_ANSI_S) ? .save : nil
        case .maskControl: return readKeyCode() == Int64(kVK_ANSI_Z) ? .undo : nil
        default: return nil
        }
    }
}

struct KeyDisplayStatus: Encodable {
    let status: String

    static func read() -> Self {
        if !CGPreflightListenEventAccess() { return Self(status: "permission-required") }
        return Self(status: IsSecureEventInputEnabled() ? "secure-input" : "ready")
    }
}

@MainActor
final class RecordingKeyDisplay {
    private let display: CGDirectDisplayID
    private let displayBounds: CGRect
    private let screenFrame: CGRect
    private let scale: CGFloat
    private let captureFrame: CGRect
    private let settings: KeyDisplaySettings
    private let font: NSFont
    private let panel: NSPanel
    private let label: NSTextField
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var isListening = false
    private var expires = 0.0
    private var phase: () -> SessionState.Phase = { .pending }

    private static func screen(for display: CGDirectDisplayID) -> NSScreen? {
        NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display
        }
    }

    init(settings: KeyDisplaySettings, display: CGDirectDisplayID, crop: CGRect?) throws {
        guard (12...30).contains(settings.size) else { throw BridgeError("INVALID_KEY_DISPLAY") }
        switch KeyDisplayStatus.read().status {
        case "permission-required": throw BridgeError("KEY_DISPLAY_PERMISSION_REQUIRED")
        case "secure-input": throw BridgeError("KEY_DISPLAY_SECURE_INPUT")
        default: break
        }
        let bounds = CGDisplayBounds(display)
        let capture = crop ?? bounds
        guard let screen = Self.screen(for: display), screen.frame.size == bounds.size,
              bounds.contains(capture) else { throw BridgeError("KEY_DISPLAY_DISPLAY_UNAVAILABLE") }
        self.display = display
        self.settings = settings
        displayBounds = bounds
        screenFrame = screen.frame
        scale = screen.backingScaleFactor
        captureFrame = CGRect(x: screen.frame.minX + capture.minX - bounds.minX,
                              y: screen.frame.maxY - (capture.maxY - bounds.minY),
                              width: capture.width, height: capture.height)
        label = NSTextField(labelWithString: "")
        label.alignment = .center
        font = .systemFont(ofSize: CGFloat(settings.size), weight: .semibold)
        label.font = font
        label.textColor = settings.style == .light ? NSColor(srgbRed: 0.09, green: 0.13, blue: 0.17, alpha: 1) : .white
        let content = NSView()
        content.wantsLayer = true
        content.layer?.cornerRadius = 7
        content.layer?.backgroundColor = (settings.style == .light
            ? NSColor(srgbRed: 0.94, green: 0.95, blue: 0.96, alpha: 1)
            : NSColor(srgbRed: 0.07, green: 0.08, blue: 0.11, alpha: 0.91)).cgColor
        content.addSubview(label)
        panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.contentView = content
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue - 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.isReleasedWhenClosed = false
        // Display and guarded-region streams include this window through the ordinary display filter.
        panel.sharingType = .readOnly
        // Require room for either caption at the requested size before starting capture.
        guard [ApprovedRecordingShortcut.save, .undo].allSatisfy({ layout(for: $0) != nil }) else {
            throw BridgeError("KEY_DISPLAY_REGION_TOO_SMALL")
        }
    }

    func prepare(phase: @escaping () -> SessionState.Phase) throws {
        self.phase = phase
        let userInfo = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap,
                                         options: .listenOnly, eventsOfInterest: 1 << CGEventType.keyDown.rawValue,
                                         callback: { _, type, event, info in
            if let info {
                MainActor.assumeIsolated {
                    Unmanaged<RecordingKeyDisplay>.fromOpaque(info).takeUnretainedValue().receive(type, event)
                }
            }
            return Unmanaged.passUnretained(event)
        }, userInfo: userInfo) else { throw BridgeError("KEY_DISPLAY_TAP_UNAVAILABLE") }
        self.tap = tap
        CGEvent.tapEnable(tap: tap, enable: false)
        guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0) else {
            throw BridgeError("KEY_DISPLAY_TAP_UNAVAILABLE")
        }
        self.source = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    }

    func tick(now: TimeInterval) {
        guard let tap else { return }
        guard let screen = Self.screen(for: display), screen.frame == screenFrame,
              screen.backingScaleFactor == scale, CGDisplayBounds(display) == displayBounds,
              CGPreflightListenEventAccess() else { close(); return }
        let phase = phase()
        if phase == .stopping || phase == .stopped || phase == .failed { close(); return }
        let listen = phase == .recording && !IsSecureEventInputEnabled()
        if isListening != listen {
            isListening = listen
            CGEvent.tapEnable(tap: tap, enable: listen)
        }
        if !listen || now >= expires { clearCaption() }
    }

    private func receive(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { close(); return }
        guard type == .keyDown, isListening, !IsSecureEventInputEnabled(), phase() == .recording else { clearCaption(); return }
        let approved = ApprovedRecordingShortcut.match(flags: event.flags) {
            guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0 else { return nil }
            return event.getIntegerValueField(.keyboardEventKeycode)
        }
        guard let shortcut = approved, let frame = layout(for: shortcut) else { return }
        guard !IsSecureEventInputEnabled() else { clearCaption(); return }
        panel.setFrame(frame, display: false)
        label.stringValue = shortcut.rawValue
        label.frame = CGRect(origin: .zero, size: frame.size).insetBy(dx: 8, dy: 3)
        panel.display()
        panel.orderFrontRegardless()
        expires = ProcessInfo.processInfo.systemUptime + 1.2
    }

    private func layout(for shortcut: ApprovedRecordingShortcut) -> CGRect? {
        let margin: CGFloat = 8
        let size = (shortcut.rawValue as NSString).size(withAttributes: [.font: font])
        let width = ceil(size.width) + 20, height = ceil(size.height) + 10
        guard width + 2 * margin <= captureFrame.width, height + 2 * margin <= captureFrame.height else { return nil }
        let left = settings.position == .topLeft || settings.position == .bottomLeft
        let top = settings.position == .topLeft || settings.position == .topRight
        return CGRect(x: left ? captureFrame.minX + margin : captureFrame.maxX - margin - width,
                      y: top ? captureFrame.maxY - margin - height : captureFrame.minY + margin,
                      width: width, height: height)
    }

    private func clearCaption() {
        if panel.isVisible { panel.orderOut(nil) }
        if !label.stringValue.isEmpty { label.stringValue = "" }
        expires = 0
    }

    func close() {
        isListening = false
        if let tap { CGEvent.tapEnable(tap: tap, enable: false); CFMachPortInvalidate(tap) }
        if let source { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes) }
        tap = nil
        source = nil
        phase = { .pending }
        clearCaption()
        panel.close()
    }
}
