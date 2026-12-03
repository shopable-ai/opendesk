import AppKit
import CoreText
import Darwin
import os

struct DrawingMark: Decodable, Sendable {
    enum Kind: String, Decodable, Sendable { case pen, arrow, rectangle, text }
    let kind: Kind
    let color: String
    let width: Int
    let points: [[Int]]
    let text: String?

    private static let palette: [String: UInt32] = [
        "#ff626b": 0xff626b, "#ffd166": 0xffd166, "#66e5aa": 0x66e5aa,
        "#78b7ff": 0x78b7ff, "#ffffff": 0xffffff,
    ]

    var isValid: Bool {
        guard Self.palette[color] != nil, [2, 4, 8].contains(width), (1...48).contains(points.count),
              points.allSatisfy({ $0.count == 2 && $0.allSatisfy { (0...10_000).contains($0) } }) else { return false }
        switch kind {
        case .pen: return text == nil
        case .arrow, .rectangle: return text == nil && points.count == 2 && points[0] != points[1]
        case .text:
            guard points.count == 1, let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  text.utf16.count <= 40 else { return false }
            return !text.unicodeScalars.contains { $0.value <= 31 || $0.value == 127 }
        }
    }

    func draw(in ctx: CGContext, size: CGSize) {
        guard let rgb = Self.palette[color] else { return }
        let ink = CGColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                          blue: CGFloat(rgb & 255) / 255, alpha: 1)
        let path = points.map { CGPoint(x: CGFloat($0[0]) * size.width / 10_000, y: CGFloat($0[1]) * size.height / 10_000) }
        guard let start = path.first, let end = path.last else { return }
        ctx.setFillColor(ink)
        ctx.setStrokeColor(ink)
        ctx.setLineWidth(CGFloat(width))
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        switch kind {
        case .text:
            guard let text else { return }
            let font = CTFontCreateUIFontForLanguage(.system, 22, nil) ?? CTFontCreateWithName("Helvetica" as CFString, 22, nil)
            let attributes: [CFString: Any] = [kCTFontAttributeName: font, kCTForegroundColorAttributeName: ink]
            let line = CTLineCreateWithAttributedString(CFAttributedStringCreate(nil, text as CFString, attributes as CFDictionary))
            ctx.saveGState()
            ctx.textMatrix = .identity
            ctx.translateBy(x: start.x, y: start.y + CTFontGetAscent(font))
            ctx.scaleBy(x: 1, y: -1)
            ctx.textPosition = .zero
            CTLineDraw(line, ctx)
            ctx.restoreGState()
        case .rectangle:
            ctx.stroke(CGRect(x: min(start.x, end.x), y: min(start.y, end.y),
                              width: abs(end.x - start.x), height: abs(end.y - start.y)))
        case .pen where path.count == 1:
            let diameter = CGFloat(width)
            ctx.fillEllipse(in: CGRect(x: start.x - diameter / 2, y: start.y - diameter / 2, width: diameter, height: diameter))
        case .pen, .arrow:
            ctx.beginPath()
            ctx.addLines(between: path)
            if kind == .arrow {
                let angle = atan2(end.y - start.y, end.x - start.x)
                for offset in [-0.55, 0.55] {
                    ctx.move(to: end)
                    ctx.addLine(to: CGPoint(x: end.x - 17 * cos(angle + offset), y: end.y - 17 * sin(angle + offset)))
                }
            }
            ctx.strokePath()
        }
    }
}

// ScreenCaptureKit region coordinates are global and top-down. NSScreen is bottom-up.
func drawingFrame(display: CGRect, screen: CGRect, crop: CGRect?) throws -> CGRect {
    let area = crop ?? display
    guard !area.isEmpty, display.contains(area), screen.size == display.size else {
        throw BridgeError("DRAWING_DISPLAY_UNAVAILABLE")
    }
    return CGRect(x: screen.minX + area.minX - display.minX, y: screen.maxY - (area.maxY - display.minY),
                  width: area.width, height: area.height)
}

@MainActor
final class RecordingDrawing {
    private let display: CGDirectDisplayID
    private let displayBounds: CGRect
    private let screenFrame: CGRect
    private let scale: CGFloat
    private let panel: NSPanel

    private static func screen(for display: CGDirectDisplayID) -> NSScreen? {
        NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display
        }
    }

    init(marks: [DrawingMark], display: CGDirectDisplayID, crop: CGRect?, prepareApplication: Bool = true) throws {
        if prepareApplication {
            let app = NSApplication.shared
            app.setActivationPolicy(.accessory)
            app.finishLaunching()
        }
        guard let screen = Self.screen(for: display) else { throw BridgeError("DRAWING_DISPLAY_UNAVAILABLE") }
        self.display = display
        displayBounds = CGDisplayBounds(display)
        screenFrame = screen.frame
        scale = screen.backingScaleFactor
        let frame = try drawingFrame(display: displayBounds, screen: screenFrame, crop: crop)
        panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.setFrame(frame, display: false)
        panel.title = "OpenDesk Recording Drawing"
        // Keep the floating recording controls and system UI above the annotation layer.
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue - 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isReleasedWhenClosed = false
        panel.sharingType = .readOnly
        panel.contentView = DrawingView(size: frame.size, marks: marks)
    }

    func show() {
        panel.display()
        panel.orderFrontRegardless()
    }

    func hide() { panel.orderOut(nil) }

    func close() { panel.close() }

    var isOnScreen: Bool {
        guard panel.isVisible, let window = UInt32(exactly: panel.windowNumber), window > 0,
              let rows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] else { return false }
        return rows.contains {
            ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == window &&
                ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == getpid()
        }
    }

    var displayMatches: Bool {
        guard let screen = Self.screen(for: display) else { return false }
        return screen.frame == screenFrame && screen.backingScaleFactor == scale && CGDisplayBounds(display) == displayBounds
    }

    func run(interruption: Interruption, capture: @escaping @Sendable () throws -> CaptureSummary) throws -> CaptureSummary {
        let app = NSApplication.shared
        let result = OSAllocatedUnfairLock<Result<CaptureSummary, Error>?>(initialState: nil)
        let parent = getppid()
        let startupDeadline = ProcessInfo.processInfo.systemUptime + 1
        var started = false
        var lostDrawing = false
        show()
        defer { close() }
        let timer = Timer(timeInterval: 0.10, repeats: true) { _ in
            MainActor.assumeIsolated {
                if result.withLock({ $0 != nil }) {
                    app.stop(nil)
                    if let wake = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [],
                                                     timestamp: 0, windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0) {
                        app.postEvent(wake, atStart: true)
                    }
                    return
                }
                let parentLost = parent <= 1 || getppid() != parent
                if parentLost || interruption.requested { self.hide() }
                let overlayReady = self.displayMatches && self.isOnScreen
                if started {
                    if parentLost || (!interruption.requested && !overlayReady) {
                        lostDrawing = true
                        self.hide()
                        if !interruption.requested { kill(getpid(), SIGTERM) }
                    }
                    return
                }
                guard !parentLost, !interruption.requested, overlayReady else {
                    if parentLost || interruption.requested || ProcessInfo.processInfo.systemUptime >= startupDeadline {
                        result.withLock { $0 = .failure(BridgeError("DRAWING_DISPLAY_UNAVAILABLE")) }
                    }
                    return
                }
                started = true
                Task.detached {
                    do { let summary = try capture(); result.withLock { $0 = .success(summary) } }
                    catch { result.withLock { $0 = .failure(error) } }
                }
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        defer { timer.invalidate() }
        app.run()
        guard !lostDrawing else { throw BridgeError("DRAWING_OVERLAY_LOST") }
        guard let outcome = result.withLock({ $0 }) else { throw BridgeError("DRAWING_CAPTURE_INTERRUPTED") }
        return try outcome.get()
    }
}

@MainActor
private final class DrawingView: NSView {
    private let marks: [DrawingMark]

    init(size: CGSize, marks: [DrawingMark]) {
        self.marks = marks
        super.init(frame: CGRect(origin: .zero, size: size))
    }

    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.saveGState()
        defer { ctx.restoreGState() }
        ctx.clip(to: bounds)
        for mark in marks { mark.draw(in: ctx, size: bounds.size) }
    }
}
