import AppKit
import ApplicationServices
import Darwin

private let demoBundleID = "com.opendesk.cli.mini-app-demo"
private let demoScheme = "opendesk-mini-app-demo"
private let demoBundleName = "OpenDesk Mini App Demo.app"
private let usage = """
marketplace-mini-app-probe preflight
marketplace-mini-app-probe handler [ABS_EXE]
marketplace-mini-app-probe identity PID ABS_EXE
marketplace-mini-app-probe windows|menu PID ABS_EXE BIRTH
marketplace-mini-app-probe tree PID ABS_EXE BIRTH EXACT_WINDOW_TITLE
marketplace-mini-app-probe plan-press|press PID ABS_EXE BIRTH EXACT_WINDOW_TITLE AXButton|AXCloseButton EXACT_AX_NAME

Use the birth token from identity. Read-only commands never open or activate UI.
handler with ABS_EXE checks that Launch Services selects that exact demo build.
Menu inspects the target's status item and any popup already exposed through AX.
Press requires OPENDESK_MARKETPLACE_AX_INPUT=authorized and sends one AXPress.
AX names match title, identifier, or description exactly. AXCloseButton selects
only the window's native close control, using AXCloseButton as its name.
"""

private struct Stop: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

private func checkDemoPath(_ path: String) throws {
    guard path.hasPrefix("/"), URL(fileURLWithPath: path).resolvingSymlinksInPath().path == path,
          path.contains("/.runtime/tests/marketplace/"),
          path.hasSuffix("/dist/\(demoBundleName)/Contents/MacOS/opendesk") else {
        throw Stop("Expected the canonical marketplace demo executable path")
    }
}

private struct Target {
    let pid: pid_t
    let executable: String
    let birth: String

    init(pid rawPID: String, path: String) throws {
        guard let pid = pid_t(rawPID), pid > 1 else { throw Stop("Expected a valid target PID") }
        try checkDemoPath(path)
        self.pid = pid
        executable = path
        birth = try Self.read(pid, path)
    }

    private static func read(_ pid: pid_t, _ path: String) throws -> String {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
              info.pbi_uid == geteuid() else { throw Stop("PID unavailable to the current user") }
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let livePath = buffer.withUnsafeMutableBufferPointer { bytes -> String? in
            guard let base = bytes.baseAddress, proc_pidpath(pid, base, UInt32(bytes.count)) > 0 else { return nil }
            return String(cString: base)
        }
        guard livePath == path, let app = NSRunningApplication(processIdentifier: pid),
              app.bundleIdentifier == demoBundleID,
              app.executableURL?.resolvingSymlinksInPath().path == path else {
            throw Stop("PID does not match the demo bundle identifier and executable")
        }
        return "\(info.pbi_start_tvsec):\(info.pbi_start_tvusec)"
    }

    func verify(_ expectedBirth: String) throws {
        guard expectedBirth == birth, try Self.read(pid, executable) == birth else {
            throw Stop("Process incarnation changed")
        }
    }

    func owns(_ element: AXUIElement) -> Bool {
        var owner: pid_t = 0
        return AXUIElementGetPid(element, &owner) == .success && owner == pid
    }

    var receipt: [String: Any] {
        ["pid": pid, "bundleIdentifier": demoBundleID, "executable": executable, "birth": birth]
    }
}

private func read(_ element: AXUIElement, _ attribute: String) throws -> CFTypeRef? {
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
    switch result {
    case .success: return value
    case .attributeUnsupported, .noValue, .notImplemented: return nil
    default: throw Stop("AX \(attribute) read failed (\(result.rawValue))")
    }
}

private func node(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

private func nodes(_ element: AXUIElement, _ attribute: String) throws -> [AXUIElement] {
    guard let value = try read(element, attribute) else { return [] }
    guard let list = value as? [AXUIElement] else { throw Stop("Unexpected AX \(attribute) type") }
    return list
}

private func bounds(_ rect: CGRect) -> [String: CGFloat] {
    ["x": rect.minX, "y": rect.minY, "width": rect.width, "height": rect.height]
}

private func frame(_ element: AXUIElement) throws -> CGRect? {
    guard let position = try read(element, kAXPositionAttribute), let size = try read(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
          AXValueGetValue(size as! AXValue, .cgSize, &dimensions) else { return nil }
    let rect = CGRect(origin: origin, size: dimensions)
    return rect.isEmpty ? nil : rect
}

private func actions(_ element: AXUIElement) throws -> [String] {
    var values: CFArray?
    let result = AXUIElementCopyActionNames(element, &values)
    switch result {
    case .success: return values as? [String] ?? []
    case .actionUnsupported, .notImplemented: return []
    default: throw Stop("AX action list failed (\(result.rawValue))")
    }
}

private func describe(_ element: AXUIElement) throws -> [String: Any] {
    var result: [String: Any] = [:]
    for key in ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXIdentifier", "AXHelp",
                "AXValue", "AXEnabled", "AXHidden", "AXFocused", "AXMinimized", "AXMain"] {
        if let value = try read(element, key) {
            if let value = value as? String { result[key] = value }
            else if let value = value as? NSNumber { result[key] = value }
        }
    }
    if let rect = try frame(element) { result["bounds"] = bounds(rect) }
    result["actions"] = try actions(element)
    return result
}

private struct AXTree {
    let target: Target
    var remaining = 512

    mutating func inspect(_ element: AXUIElement, depth: Int = 0,
                          includeAttachedMenus: Bool = false,
                          visit: (AXUIElement, [String: Any]) -> Void = { _, _ in }) throws -> [String: Any] {
        guard target.owns(element), depth <= 24, remaining > 0 else {
            throw Stop("AX ownership or traversal limit exceeded")
        }
        remaining -= 1
        var details = try describe(element)
        visit(element, details)
        var children = try nodes(element, kAXChildrenAttribute)
        if includeAttachedMenus, let menu = node(try read(element, "AXMenu")),
           !children.contains(where: { CFEqual($0, menu) }) {
            children.append(menu)
        }
        details["children"] = try children.map { try inspect($0, depth: depth + 1,
                                                            includeAttachedMenus: includeAttachedMenus, visit: visit) }
        return details
    }
}

private func findWindow(_ app: AXUIElement, _ target: Target, _ title: String) throws -> AXUIElement {
    guard !title.isEmpty else { throw Stop("Expected an exact, non-empty AX window title") }
    let matches = try nodes(app, kAXWindowsAttribute).filter { window in
        guard target.owns(window) else { throw Stop("AX window ownership mismatch") }
        return try read(window, kAXTitleAttribute) as? String == title
    }
    guard matches.count == 1, let match = matches.first else {
        throw Stop("Expected one owned AX window with the exact title, found \(matches.count)")
    }
    return match
}

private func cgWindows(_ pid: pid_t) throws -> [[String: Any]] {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] else { throw Stop("CG window listing unavailable") }
    return rows.filter { $0[kCGWindowOwnerPID as String] as? pid_t == pid }.compactMap { row in
        guard let id = row[kCGWindowNumber as String] as? CGWindowID,
              let properties = row[kCGWindowBounds as String] as? NSDictionary,
              let rect = CGRect(dictionaryRepresentation: properties) else { return nil }
        var item: [String: Any] = ["id": id, "pid": pid, "bounds": bounds(rect)]
        item["title"] = row[kCGWindowName as String] as? String
        item["layer"] = row[kCGWindowLayer as String] as? Int
        return item
    }
}

private func handlerBundle(_ url: URL) -> [String: Any] {
    let path = url.resolvingSymlinksInPath()
    let bundle = Bundle(url: path)
    var details: [String: Any] = ["path": path.path]
    details["bundleIdentifier"] = bundle?.bundleIdentifier
    details["matchesDemoBundleIdentifier"] = bundle?.bundleIdentifier == demoBundleID
    details["executable"] = bundle?.executableURL?.resolvingSymlinksInPath().path
    return details
}

private func emit(_ report: [String: Any]) throws {
    var data = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
}

private func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    switch (args.first, args.count) {
    case (nil, _), ("--help", 1): print(usage); return
    case ("preflight", 1):
        try emit(["accessibilityTrusted": AXIsProcessTrusted(),
                  "screenCaptureAccess": CGPreflightScreenCaptureAccess(),
                  "postEventAccess": CGPreflightPostEventAccess(), "uid": geteuid()])
        return
    case ("handler", 1...2):
        let expected = args.count == 2 ? args[1] : nil
        if let expected { try checkDemoPath(expected) }
        let url = URL(string: "\(demoScheme)://install-app")!
        let workspace = NSWorkspace.shared
        let chosen = workspace.urlForApplication(toOpen: url).map(handlerBundle)
        var report: [String: Any] = ["scheme": demoScheme, "default": chosen as Any? ?? NSNull(),
                                     "registered": workspace.urlsForApplications(toOpen: url).map(handlerBundle)]
        if let expected {
            let matches = chosen?["bundleIdentifier"] as? String == demoBundleID && chosen?["executable"] as? String == expected
            report["expectedExecutable"] = expected
            report["defaultMatchesExpected"] = matches
            try emit(report)
            guard matches else { throw Stop("Launch Services default is not the expected demo executable") }
        } else {
            try emit(report)
        }
        return
    case ("identity", 3), ("windows", 4), ("menu", 4), ("tree", 5),
         ("plan-press", 7), ("press", 7): break
    default: throw Stop(usage)
    }

    if args[0] == "press", ProcessInfo.processInfo.environment["OPENDESK_MARKETPLACE_AX_INPUT"] != "authorized" {
        throw Stop("Set OPENDESK_MARKETPLACE_AX_INPUT=authorized when the desktop is available for this action")
    }
    let target = try Target(pid: args[1], path: args[2])
    var report = target.receipt
    if args[0] == "identity" { try emit(report); return }
    let birth = args[3]
    try target.verify(birth)
    guard AXIsProcessTrusted() || args[0] == "windows" else { throw Stop("Accessibility trust unavailable") }
    let app = AXUIElementCreateApplication(target.pid)
    AXUIElementSetMessagingTimeout(app, 2)
    var tree = AXTree(target: target)

    switch args[0] {
    case "windows":
        report["cgWindows"] = try cgWindows(target.pid)
        report["screenCaptureAccess"] = CGPreflightScreenCaptureAccess()
        report["accessibilityTrusted"] = AXIsProcessTrusted()
        if AXIsProcessTrusted() {
            report["axWindows"] = try nodes(app, kAXWindowsAttribute).filter(target.owns).map(describe)
            if let focused = node(try read(app, kAXFocusedWindowAttribute)), target.owns(focused) {
                report["focusedWindow"] = try describe(focused)
            }
            if let focused = node(try read(app, kAXFocusedUIElementAttribute)), target.owns(focused) {
                report["focusedElement"] = try describe(focused)
            }
        }
        report["frontmost"] = NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid
    case "menu":
        if let extras = node(try read(app, kAXExtrasMenuBarAttribute)) {
            report["extrasMenuBar"] = try tree.inspect(extras, includeAttachedMenus: true)
        } else {
            report["extrasMenuBar"] = NSNull()
        }
        // Some AppKit versions expose a tracked status popup only through focus.
        var current = node(try read(app, kAXFocusedUIElementAttribute))
        for _ in 0..<8 {
            guard let focused = current, target.owns(focused) else { break }
            if try read(focused, kAXRoleAttribute) as? String == kAXMenuRole {
                report["focusedMenu"] = try tree.inspect(focused, includeAttachedMenus: true)
                break
            }
            current = node(try read(focused, kAXParentAttribute))
        }
    case "tree":
        report["window"] = try tree.inspect(findWindow(app, target, args[4]))
    case "plan-press", "press":
        let window = try findWindow(app, target, args[4])
        var matches: [AXUIElement] = []
        switch (args[5], args[6]) {
        case ("AXCloseButton", "AXCloseButton"):
            if let close = node(try read(window, kAXCloseButtonAttribute)) { matches = [close] }
        case (kAXButtonRole, let name) where !name.isEmpty:
            _ = try tree.inspect(window) { item, details in
                if details["AXRole"] as? String == kAXButtonRole,
                   ["AXTitle", "AXIdentifier", "AXDescription"].contains(where: { details[$0] as? String == name }) {
                    matches.append(item)
                }
            }
        default: throw Stop("Invalid AX press selector")
        }
        guard matches.count == 1, let selected = matches.first, target.owns(selected),
              try read(selected, kAXEnabledAttribute) as? Bool == true,
              try read(selected, "AXHidden") as? Bool != true,
              try actions(selected).contains(kAXPressAction),
              let windowFrame = try frame(window), let selectedFrame = try frame(selected),
              windowFrame.contains(selectedFrame),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid,
              let focused = node(try read(app, kAXFocusedWindowAttribute)), CFEqual(window, focused) else {
            throw Stop("Expected a unique enabled, visible AXPress control in the focused demo window")
        }
        report["windowTitle"] = args[4]
        report["control"] = try describe(selected)
        report["action"] = kAXPressAction
        report["eventSent"] = false
        if args[0] == "press" {
            try target.verify(birth)
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid,
                  let focused = node(try read(app, kAXFocusedWindowAttribute)), CFEqual(window, focused) else {
                throw Stop("The demo window lost focus before AXPress")
            }
            let status = AXUIElementPerformAction(selected, kAXPressAction as CFString)
            report.removeValue(forKey: "eventSent")
            report["actionAttempted"] = true
            report["axError"] = status.rawValue
            try emit(report)
            guard status == .success else { throw Stop("AXPress outcome unknown. Inspect the UI before any retry") }
            return
        }
    default: throw Stop(usage)
    }
    try target.verify(birth)
    try emit(report)
}

do { try run() }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
