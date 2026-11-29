import AppKit
import ApplicationServices
import CoreGraphics

private struct Stop: Error { let reason: String; init(_ reason: String) { self.reason = reason } }
private let baseline = "Synthetic input. Must stay unchanged."
private func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}
private func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}
private func children(_ e: AXUIElement, _ depth: Int = 0) -> [AXUIElement] {
    guard depth < 12 else { return [] }
    return [e] + (read(e, kAXChildrenAttribute) as? [AXUIElement] ?? []).flatMap { children($0, depth + 1) }
}
private func frame(_ e: AXUIElement) -> CGRect? {
    guard let p = read(e, kAXPositionAttribute), let s = read(e, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &point), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: point, size: size)
}
private func selectedRange(_ e: AXUIElement) -> CFRange? {
    guard let selected = read(e, kAXSelectedTextRangeAttribute), CFGetTypeID(selected) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    return AXValueGetValue(selected as! AXValue, .cfRange, &range) ? range : nil
}
private func lastGlyphBounds(_ e: AXUIElement) -> CGRect? {
    var range = CFRange(location: baseline.utf16.count - 1, length: 1)
    guard let parameter = AXValueCreate(.cfRange, &range) else { return nil }
    var value: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(e, kAXBoundsForRangeParameterizedAttribute as CFString, parameter, &value) == .success,
          let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var rect = CGRect.zero
    return AXValueGetValue(value as! AXValue, .cgRect, &rect) && !rect.isEmpty ? rect : nil
}
private func front() -> pid_t? { NSWorkspace.shared.frontmostApplication?.processIdentifier }
private func now() -> Double { ProcessInfo.processInfo.systemUptime }
private func owns(_ e: AXUIElement, _ pid: pid_t) -> Bool {
    var actual: pid_t = 0
    return AXUIElementGetPid(e, &actual) == .success && actual == pid
}
private struct NativeWindow {
    let id: UInt32, pid: pid_t, frame: CGRect
    static func rows() -> [Self]? {
        (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]])?.compactMap { row in
            guard let id = row[kCGWindowNumber as String] as? UInt32, let pid = row[kCGWindowOwnerPID as String] as? pid_t,
                  let raw = row[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: raw) else { return nil }
            return Self(id: id, pid: pid, frame: rect)
        }
    }
}
private func run() throws {
    let args = CommandLine.arguments
    guard args.count == 8, let target = pid_t(args[1]), let host = pid_t(args[3]), target > 0, host > 0, target != host,
          args[7] == "preflight" || args[7] == "click" else {
        throw Stop("usage: prompt-focus-probe TARGET_PID EXE HOST_PID EXE RUN LEASE preflight|click")
    }
    let dir = args[5], input = args[7] == "click"
    let expected = try String(contentsOfFile: dir + "/expected.txt", encoding: .utf8)
    guard expected.hasPrefix(baseline), expected != baseline else { throw Stop("expected a synthetic non-empty append") }
    let targetApp = AXUIElementCreateApplication(target), hostApp = AXUIElementCreateApplication(host)
    func verified() -> Bool {
        NSRunningApplication(processIdentifier: target)?.executableURL?.resolvingSymlinksInPath().path == args[2] &&
        NSRunningApplication(processIdentifier: host)?.executableURL?.resolvingSymlinksInPath().path == args[4] &&
        (try? String(contentsOfFile: args[6] + "/owner.txt", encoding: .utf8))?.trimmingCharacters(in: .newlines) == dir
    }
    guard AXIsProcessTrusted(), verified(), front() == target,
          let win = element(read(targetApp, kAXFocusedWindowAttribute)), owns(win, target),
          read(win, kAXTitleAttribute) as? String == "Menu Test Target", let targetFrame = frame(win) else {
        throw Stop("inaccessible, wrong foreground window or missing desktop lease")
    }
    let editors = children(win).filter { read($0, kAXRoleAttribute) as? String == kAXTextAreaRole }
    let bars = (read(hostApp, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter {
        read($0, kAXTitleAttribute) as? String == "OpenDesk · 提示词快捷栏"
    }
    guard editors.count == 1, let editor = editors.first, owns(editor, target),
          read(editor, kAXFocusedAttribute) as? Bool == true, read(editor, kAXValueAttribute) as? String == baseline,
          let editorFrame = frame(editor), targetFrame.contains(editorFrame),
          bars.count == 1, let bar = bars.first, owns(bar, host), let barFrame = frame(bar),
          let windows = NativeWindow.rows() else { throw Stop("fixture editor or toolbar preflight failed") }
    let targets = windows.filter { $0.pid == target && $0.frame == targetFrame }
    let toolbars = windows.filter { $0.pid == host && $0.frame == barFrame }
    guard targets.count == 1, toolbars.count == 1 else { throw Stop("ambiguous target or toolbar native window ID") }
    let targetID = targets[0].id, barID = toolbars[0].id
    let buttons = children(bar).filter { item in
        read(item, kAXRoleAttribute) as? String == kAXButtonRole &&
        [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute].contains { key in
            (read(item, key) as? String)?.contains("合成验证") == true
        }
    }
    guard buttons.count == 1, let button = buttons.first, owns(button, host),
          read(button, kAXEnabledAttribute) as? Bool == true,
          let buttonFrame = frame(button), barFrame.contains(buttonFrame) else { throw Stop("prompt control missing or ambiguous") }
    guard let glyph = lastGlyphBounds(editor), editorFrame.contains(glyph),
          let initialCaret = selectedRange(editor), initialCaret.location == baseline.utf16.count, initialCaret.length == 0 else {
        throw Stop("missing glyph geometry or initial caret at the end of the synthetic draft")
    }
    let editorPoint = CGPoint(x: glyph.maxX + 10, y: glyph.midY)
    let buttonPoint = CGPoint(x: buttonFrame.midX, y: buttonFrame.midY)
    func hit(_ point: CGPoint, _ expected: AXUIElement, _ pid: pid_t) -> Bool {
        var node: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &node) == .success else { return false }
        for _ in 0..<6 {
            guard let item = node, owns(item, pid) else { return false }
            if CFEqual(item, expected) { return true }
            node = element(read(item, kAXParentAttribute))
        }
        return false
    }
    guard editorFrame.contains(editorPoint), hit(editorPoint, editor, target), hit(buttonPoint, button, host) else {
        throw Stop("physical hit test could not prove editor and prompt identities")
    }
    print("WINDOW fixture \(targetID)")
    print("WINDOW toolbar \(barID)")
    guard input else { return }
    var count = 0, previous = now(), maxGap: Double = 0
    var rows = ["stage,t0,t1,foreground,targetVisible,toolbarVisible,toolbarInPlace,toolbarAboveTarget"]
    defer { try? rows.joined(separator: String(UnicodeScalar(10))).write(toFile: dir + "/click-samples.csv", atomically: true, encoding: .utf8) }
    func sample(_ phase: String) throws {
        let start = now(), foregroundBefore = front()
        let cg = NativeWindow.rows() ?? []
        let foregroundAfter = front(), end = now()
        let targetIndex = cg.firstIndex { $0.id == targetID && $0.pid == target && $0.frame == targetFrame }
        let barIndex = cg.firstIndex { $0.id == barID && $0.pid == host }
        let focused = foregroundBefore == target && foregroundAfter == target
        let positioned = barIndex.map { cg[$0].frame == barFrame } ?? false
        let above = targetIndex.flatMap { t in barIndex.map { $0 < t } } ?? false
        rows.append("\(phase),\(start),\(end),\(focused),\(targetIndex != nil),\(barIndex != nil),\(positioned),\(above)")
        maxGap = max(maxGap, end - previous); previous = start; count += 1
        guard focused, targetIndex != nil, positioned, above else { throw Stop("focus, visibility or z-order lost in \(phase)") }
    }
    func observe(_ phase: String, seconds: Double) throws {
        let until = now() + seconds
        repeat { try sample(phase); Thread.sleep(forTimeInterval: 0.008) } while now() < until
    }
    func click(_ point: CGPoint, _ node: AXUIElement, _ pid: pid_t, stage: String) throws {
        guard verified(), front() == target, hit(point, node, pid),
              !CGEventSource.buttonState(.combinedSessionState, button: .left),
              read(editor, kAXValueAttribute) as? String == baseline,
              let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
              let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
            throw Stop("\(stage) no longer safe to click")
        }
        try sample(stage + "-before")
        down.post(tap: .cghidEventTap)
        do { try observe(stage + "-down", seconds: 0.045) }
        catch { up.post(tap: .cghidEventTap); throw error }
        up.post(tap: .cghidEventTap)
        try observe(stage + "-after", seconds: 0.6)
    }
    try click(editorPoint, editor, target, stage: "same-window")
    let caret = selectedRange(editor)
    let editorFocused = read(editor, kAXFocusedAttribute) as? Bool == true
    guard editorFocused, caret?.location == baseline.utf16.count, caret?.length == 0 else {
        throw Stop("editor did not keep the synthetic caret; focused=\(editorFocused) location=\(caret?.location ?? -1) length=\(caret?.length ?? -1)")
    }
    try click(buttonPoint, button, host, stage: "prompt")
    let deadline = now() + 4
    var previousMatch = false
    var readback = "unavailable"
    var draftLength: Int?
    repeat {
        try observe("readback", seconds: 0.15)
        let actual = read(editor, kAXValueAttribute) as? String
        let exact = actual?.utf8.elementsEqual(expected.utf8) == true
        draftLength = actual?.utf16.count
        readback = exact ? "exact" : actual == baseline ? "unchanged" : actual == nil ? "unavailable" : "mismatch"
        if exact && previousMatch,
           let current = element(read(targetApp, kAXFocusedWindowAttribute)), CFEqual(current, win), verified() {
            print("PASS samples=\(count) maxGapMs=\(maxGap * 1000) exactSingleAppend=true targetWindowUnchanged=true toolbarWindowUnchanged=true")
            return
        }
        previousMatch = exact
    } while now() < deadline
    throw Stop("exact draft and focused window did not settle after one prompt click; do not replay; draft=\(readback) utf16Length=\(draftLength.map(String.init) ?? "unknown") expectedUtf16Length=\(expected.utf16.count)")
}

do { try run() }
catch { fputs(String(describing: error) + String(UnicodeScalar(10)), stderr); exit(1) }
