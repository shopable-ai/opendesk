import AppKit
import ApplicationServices
import Darwin
import Foundation

struct Failure: Error, CustomStringConvertible { let description: String; init(_ s: String) { description = s } }

let usage = """
Usage:
  prompt-manager-ax identify ABS_BUNDLE MAIN_PID [linked]
  prompt-manager-ax inventory IDENTITY
  prompt-manager-ax snapshot IDENTITY TITLE [WINDOW_ID]
  prompt-manager-ax match-text IDENTITY TITLE WINDOW_ID ROLE SELECTOR FIXTURE
  prompt-manager-ax press IDENTITY TITLE WINDOW_ID ROLE SELECTOR
  prompt-manager-ax toolbar-logo IDENTITY TITLE WINDOW_ID TARGET_PID TARGET_BIRTH_US TARGET_EXECUTABLE
  prompt-manager-ax set-text IDENTITY TITLE WINDOW_ID ROLE SELECTOR FIXTURE
  prompt-manager-ax resize IDENTITY TITLE WINDOW_ID WIDTH HEIGHT
SELECTOR is identifier:VALUE, title:VALUE, description:VALUE, or close (native close button).
Actions require the shared desktop input lease. See README.md.
"""

func emit<T: Encodable>(_ value: T) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    FileHandle.standardOutput.write(try encoder.encode(value) + Data([10]))
}

func ax(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success ? result : nil
}

func shortTimeout(_ node: AXUIElement) { AXUIElementSetMessagingTimeout(node, 0.25) }

func readChecked(_ node: AXUIElement, _ key: String) throws -> CFTypeRef? {
    var result: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(node, key as CFString, &result)
    if [.attributeUnsupported, .noValue, .notImplemented].contains(status) { return nil }
    guard status == .success else { throw Failure("AX query \(key) failed: \(status.rawValue)") }
    return result
}

func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func children(_ node: AXUIElement) throws -> [AXUIElement] {
    guard let raw = try readChecked(node, kAXChildrenAttribute) else { return [] }
    guard let list = raw as? [AnyObject] else { throw Failure("Invalid AX children") }
    let result = list.compactMap { element($0) }
    guard result.count == list.count else { throw Failure("Invalid AX child") }
    result.forEach(shortTimeout)
    return result
}

func owned(_ node: AXUIElement, _ pid: pid_t) -> Bool {
    var actual: pid_t = 0
    return AXUIElementGetPid(node, &actual) == .success && actual == pid
}

struct Bounds: Encodable {
    let x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat
    init(_ b: CGRect) { (x, y, width, height) = (b.minX, b.minY, b.width, b.height) }
    func matches(_ other: Bounds) -> Bool {
        [x - other.x, y - other.y, width - other.width, height - other.height].allSatisfy { abs($0) <= 2 }
    }
}

func frame(_ node: AXUIElement) -> Bounds? {
    guard let p = ax(node, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
          let s = ax(node, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &origin), AXValueGetValue(s as! AXValue, .cgSize, &size),
          [origin.x, origin.y, size.width, size.height].allSatisfy({ $0.isFinite }),
          size.width > 0, size.height > 0 else { return nil }
    return Bounds(CGRect(origin: origin, size: size))
}

struct ProcessIdentity: Codable, Equatable {
    let pid: pid_t, parent: pid_t, executable: String, birthUs: UInt64

    init(_ pid: pid_t) throws {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard pid > 1, proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
              proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { throw Failure("Cannot read identity for PID \(pid)") }
        self.pid = pid
        parent = pid_t(info.pbi_ppid)
        executable = buffer.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
        birthUs = info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
    }
}

struct Identity: Codable {
    let bundle: String, main: ProcessIdentity, host: ProcessIdentity
    static let mainSuffix = "/Contents/MacOS/opendesk"
    static let linkedSuffix = "/Contents/Helpers/opendesk-linked-app"
    static let hostSuffix = "/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"

    init(bundle raw: String, mainPID: pid_t, linked: Bool) throws {
        guard raw.hasPrefix("/"), raw.hasSuffix(".app") else { throw Failure("Supply absolute candidate .app path") }
        let path = URL(fileURLWithPath: raw).resolvingSymlinksInPath().path
        bundle = path
        main = try ProcessIdentity(mainPID)
        guard main.executable == path + (linked ? Self.linkedSuffix : Self.mainSuffix) else { throw Failure("Main PID does not belong to candidate") }
        var pids = [pid_t](repeating: 0, count: 128)
        let count = pids.withUnsafeMutableBytes { proc_listchildpids(mainPID, $0.baseAddress, Int32($0.count)) }
        guard count > 0, count < pids.count else { throw Failure("Cannot enumerate candidate children unambiguously") }
        let matches = pids.prefix(Int(count)).compactMap { try? ProcessIdentity($0) }
            .filter { $0.executable == path + Self.hostSuffix && $0.parent == mainPID }
        guard matches.count == 1, let child = matches.first else { throw Failure("Expected exactly one nested UI host child") }
        host = child
        try verify()
    }

    func verify() throws {
        guard [bundle + Self.mainSuffix, bundle + Self.linkedSuffix].contains(main.executable),
              host.executable == bundle + Self.hostSuffix, host.parent == main.pid,
              try ProcessIdentity(main.pid) == main, try ProcessIdentity(host.pid) == host else {
            throw Failure("Candidate PID, executable, parent or launch time changed")
        }
    }
}

struct Control: Encodable {
    let role: String?, title: String?, identifier: String?, description: String?, enabled: Bool?, focused: Bool?, bounds: Bounds?
    init(_ node: AXUIElement) {
        role = ax(node, kAXRoleAttribute) as? String
        title = ax(node, kAXTitleAttribute) as? String
        identifier = ax(node, kAXIdentifierAttribute) as? String
        description = ax(node, kAXDescriptionAttribute) as? String
        enabled = ax(node, kAXEnabledAttribute) as? Bool
        focused = ax(node, kAXFocusedAttribute) as? Bool
        bounds = frame(node)
    }
}

struct CGWindow: Encodable {
    let windowID: UInt32, bounds: Bounds
    static func onscreen(pid: pid_t) throws -> [CGWindow] {
        guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            throw Failure("Cannot read onscreen CG inventory")
        }
        return rows.compactMap { row in
            guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
                  let number = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value, number != 0,
                  let alpha = (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue, alpha > 0,
                  let raw = row[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: raw) else { return nil }
            return CGWindow(windowID: number, bounds: Bounds(rect))
        }
    }
}

func axWindows(_ app: AXUIElement, pid: pid_t) throws -> [AXUIElement] {
    var raw: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &raw)
    guard result == .success, let list = raw as? [AnyObject] else { throw Failure("Cannot read host AX windows: \(result.rawValue)") }
    let windows = list.compactMap { element($0) }
    guard windows.count == list.count, windows.allSatisfy({ owned($0, pid) }) else { throw Failure("Invalid AX window ownership") }
    windows.forEach(shortTimeout)
    return windows
}

struct Inventory: Encodable {
    let host: ProcessIdentity, axWindows: [Control], cgOnscreenWindows: [CGWindow]
}

struct Window {
    let app: AXUIElement, node: AXUIElement, id: UInt32, bounds: Bounds, cgBounds: Bounds
    var focused: Bool { element(ax(app, kAXFocusedWindowAttribute)).map { CFEqual($0, node) } ?? false }

    init(_ app: AXUIElement, pid: pid_t, title: String, id: UInt32?) throws {
        let windows = try axWindows(app, pid: pid).filter {
            try readChecked($0, kAXRoleAttribute) as? String == kAXWindowRole && readChecked($0, kAXTitleAttribute) as? String == title
        }
        guard windows.count == 1, let node = windows.first, let bounds = frame(node),
              ax(node, kAXMinimizedAttribute) as? Bool != true else {
            throw Failure("No unique non-minimized AX window for exact title: \(title)")
        }
        let matches = try CGWindow.onscreen(pid: pid).filter { bounds.matches($0.bounds) }
        guard matches.count == 1, let match = matches.first, id == nil || match.windowID == id else {
            throw Failure("AX window does not match exactly one expected onscreen CG window")
        }
        (self.app, self.node, self.id, self.bounds, cgBounds) = (app, node, match.windowID, bounds, match.bounds)
    }

    func tree(pid: pid_t, deadline: TimeInterval) throws -> [AXUIElement] {
        var remaining = [node], seen = Set<AXUIElement>(), result = [AXUIElement]()
        while let next = remaining.popLast() {
            guard owned(next, pid), seen.insert(next).inserted else { continue }
            guard seen.count <= 600, ProcessInfo.processInfo.systemUptime < deadline else { throw Failure("AX tree scan exceeded its budget") }
            result.append(next)
            remaining.append(contentsOf: try children(next).reversed())
        }
        return result
    }

    func control(pid: pid_t, role: String, selector: String) throws -> AXUIElement {
        if selector == "close", let button = element(ax(node, kAXCloseButtonAttribute)),
           owned(button, pid), ax(button, kAXRoleAttribute) as? String == role { shortTimeout(button); return button }
        let keys = ["identifier": kAXIdentifierAttribute, "title": kAXTitleAttribute, "description": kAXDescriptionAttribute]
        let pair = selector.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        guard pair.count == 2, !pair[1].isEmpty, let key = keys[String(pair[0])] else { throw Failure("Invalid AX selector") }
        let deadline = ProcessInfo.processInfo.systemUptime + 8
        let matches = try tree(pid: pid, deadline: deadline).filter {
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw Failure("AX selector search exceeded its budget") }
            return try readChecked($0, kAXRoleAttribute) as? String == role && readChecked($0, key) as? String == String(pair[1])
        }
        guard matches.count == 1, let control = matches.first else { throw Failure("Expected one exact role and selector match; got \(matches.count)") }
        return control
    }
}

struct Snapshot: Encodable {
    let title: String, windowID: UInt32, bounds: Bounds, cgBounds: Bounds, focusedWindow: Bool
    let host: ProcessIdentity, controls: [Control]
}

func check(_ error: AXError) throws {
    guard error == .success else { throw Failure("AX returned \(error.rawValue) after dispatch; inspect live state before any retry") }
}

func set(_ target: AXUIElement, _ key: String, _ value: CFTypeRef) throws {
    var writable = DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(target, key as CFString, &writable) == .success, writable.boolValue else {
        throw Failure("AX attribute \(key) is not writable; no fallback dispatched")
    }
    try check(AXUIElementSetAttributeValue(target, key as CFString, value))
}

func run(_ args: [String]) throws {
    if args == ["--help"] { print(usage); return }
    if args.count == 3 || (args.count == 4 && args[3] == "linked"), args[0] == "identify", let pid = pid_t(args[2]) {
        try emit(Identity(bundle: args[1], mainPID: pid, linked: args.count == 4)); return
    }
    guard let command = args.first else { throw Failure(usage) }
    switch (command, args.count) {
    case ("inventory", 2), ("snapshot", 3), ("snapshot", 4), ("resize", 6), ("press", 6),
         ("toolbar-logo", 7), ("set-text", 7), ("match-text", 7): break
    default: throw Failure(usage)
    }
    let id = args.count > 3 ? UInt32(args[3]) : nil
    if args.count > 3, id == nil || id == 0 { throw Failure("Supply a positive CG window ID") }
    let receipt = URL(fileURLWithPath: args[1]).resolvingSymlinksInPath()
    let run = receipt.deletingLastPathComponent().path
    let evidenceRoots = [".runtime/tests/prompt-manager", ".runtime/tests/prompt-shortcuts-automation"].map {
        URL(fileURLWithPath: $0).resolvingSymlinksInPath().path
    }
    guard let evidenceRoot = evidenceRoots.first(where: { run.hasPrefix($0 + "/") }) else {
        throw Failure("Use an identity receipt in a prompt-manager or prompt-shortcuts-automation run directory")
    }
    let runName = run.dropFirst(evidenceRoot.count + 1).split(separator: "/", maxSplits: 1).first
    let runRoot = evidenceRoot + "/" + String(runName ?? "")
    let identity = try JSONDecoder().decode(Identity.self, from: Data(contentsOf: receipt))
    try identity.verify()
    guard AXIsProcessTrusted() else { throw Failure("Existing Accessibility permission is required") }
    let pid = identity.host.pid, app = AXUIElementCreateApplication(pid)
    shortTimeout(app)
    if command == "inventory" {
        let native = try axWindows(app, pid: pid).map(Control.init), cg = try CGWindow.onscreen(pid: pid)
        try identity.verify()
        try emit(Inventory(host: identity.host, axWindows: native, cgOnscreenWindows: cg)); return
    }
    let title = args[2]
    guard !title.isEmpty else { throw Failure("Supply an exact window title") }
    func window() throws -> Window { try Window(app, pid: pid, title: title, id: id) }
    let before = try window()
    if command == "snapshot" {
        let deadline = ProcessInfo.processInfo.systemUptime + 8
        let controls = try before.tree(pid: pid, deadline: deadline).map {
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw Failure("AX snapshot exceeded its budget") }
            return Control($0)
        }
        let after = try window()
        try identity.verify()
        guard CFEqual(after.node, before.node), after.id == before.id, before.bounds.matches(after.bounds),
              before.cgBounds.matches(after.cgBounds) else { throw Failure("Window changed during snapshot") }
        try emit(Snapshot(title: title, windowID: after.id, bounds: after.bounds, cgBounds: after.cgBounds,
                          focusedWindow: after.focused, host: identity.host, controls: controls))
        return
    }
    func checkAction(requireFocus: Bool = true) throws {
        let owner = ".runtime/tests/configurable-tool-menu/.desktop-input-active/owner.txt"
        guard let lease = try? String(contentsOfFile: owner, encoding: .utf8),
              [run, runRoot].contains(lease.trimmingCharacters(in: .newlines)) else {
            throw Failure("Run does not hold the shared desktop input lease")
        }
        try identity.verify()
        let current = try window()
        guard CFEqual(current.node, before.node), !requireFocus || current.focused else {
            throw Failure("Expected same AX window and required focus before action")
        }
    }
    if command == "toolbar-logo" {
        guard title == "OpenDesk · 提示词快捷栏", let targetPID = pid_t(args[4]), let birth = UInt64(args[5]) else {
            throw Failure("Supply the prompt toolbar and the exact isolated target identity")
        }
        let target = try ProcessIdentity(targetPID)
        let control = try before.control(pid: pid, role: kAXButtonRole, selector: "title:OpenDesk · 管理提示词与导入")
        guard target.birthUs == birth, target.executable == args[6],
              NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPID,
              ax(control, kAXEnabledAttribute) as? Bool == true, let box = frame(control) else {
            throw Failure("The leased target or enabled toolbar logo changed")
        }
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(box.x + box.width / 2),
                                              Float(box.y + box.height / 2), &hit) == .success,
              let hit, owned(hit, pid), CFEqual(hit, control) else { throw Failure("Toolbar logo did not pass AX hit-test") }
        try checkAction(requireFocus: false)
        try check(AXUIElementPerformAction(control, kAXPressAction as CFString))
        try emit(["axReturnedSuccess": true]); return
    }
    if command == "resize" {
        guard let w = Double(args[4]), let h = Double(args[5]), (320...2000).contains(w), (240...1600).contains(h) else {
            throw Failure("Invalid test size in logical points")
        }
        var size = CGSize(width: w, height: h)
        guard let value = AXValueCreate(.cgSize, &size) else { throw Failure("Cannot encode AX size") }
        try checkAction()
        try set(before.node, kAXSizeAttribute, value)
        try emit(["axReturnedSuccess": true]); return
    }
    let role = args[4], control = try before.control(pid: pid, role: role, selector: args[5])
    if command == "press" {
        guard ax(control, kAXEnabledAttribute) as? Bool == true else { throw Failure("AX control is not enabled") }
        var names: CFArray?
        guard AXUIElementCopyActionNames(control, &names) == .success, (names as? [String])?.contains(kAXPressAction) == true else {
            throw Failure("AXPress unsupported; no fallback dispatched")
        }
        try checkAction()
        try check(AXUIElementPerformAction(control, kAXPressAction as CFString))
        try emit(["axReturnedSuccess": true]); return
    }
    guard [kAXTextFieldRole, kAXTextAreaRole].contains(role) else { throw Failure("Text commands require AXTextField or AXTextArea") }
    let fixturePath = URL(fileURLWithPath: args[6]).resolvingSymlinksInPath()
    guard fixturePath.path.hasPrefix(run + "/"), try fixturePath.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
        throw Failure("Text fixture must be a regular file inside the same test run")
    }
    let file = try FileHandle(forReadingFrom: fixturePath)
    defer { try? file.close() }
    let fixture = try file.read(upToCount: 32769) ?? Data()
    guard fixture.count <= 32768, let text = String(data: fixture, encoding: .utf8), !text.utf8.contains(0) else {
        throw Failure("Expected a small synthetic UTF-8 text fixture")
    }
    if command == "set-text" {
        try checkAction()
        try set(control, kAXValueAttribute, text as CFString)
        try emit(["axReturnedSuccess": true]); return
    }
    guard let actual = ax(control, kAXValueAttribute) as? String else { throw Failure("AX text value unreadable") }
    try identity.verify()
    guard CFEqual(try window().node, before.node) else { throw Failure("Window changed during AX text read") }
    let exact = Data(actual.utf8) == fixture
    try emit(["exactUTF8Match": exact])
    if !exact { exit(4) }
}

do { try run(Array(CommandLine.arguments.dropFirst())) }
catch {
    FileHandle.standardError.write(Data(("prompt-manager-ax: \(error)\n").utf8))
    exit(2)
}
