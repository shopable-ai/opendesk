import AppKit
import ApplicationServices
import Darwin
import Foundation

struct Stop: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

let usage = """
menu-settings-ax preflight
menu-settings-ax identity PID ABSOLUTE-EXECUTABLE
menu-settings-ax windows|menu PID ABSOLUTE-EXECUTABLE BIRTH
menu-settings-ax tree PID ABSOLUTE-EXECUTABLE BIRTH EXACT-WINDOW-TITLE
menu-settings-ax plan|send PID ABSOLUTE-EXECUTABLE BIRTH EXACT-WINDOW-TITLE system-close|cmd-w|hid-cmd-w
menu-settings-ax plan|send PID ABSOLUTE-EXECUTABLE BIRTH EXACT-WINDOW-TITLE panel-button|panel-checkbox EXACT-AX-NAME
menu-settings-ax plan|send PID ABSOLUTE-EXECUTABLE BIRTH EXACT-WINDOW-TITLE appkit-control EXACT-AX-IDENTIFIER
send requires OPENDESK_MENU_SETTINGS_INPUT=authorized. One action only; read the receipt and reconcile before proceeding.
"""

func emit(_ object: [String: Any]) throws {
    var data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
}

struct Target {
    let pid: pid_t
    let path: String
    let birth: String
    var receipt: [String: Any] { ["pid": pid, "executable": path, "birth": birth] }

    init(_ rawPID: String, _ path: String) throws {
        guard let pid = pid_t(rawPID), pid > 1, path.hasPrefix("/") else { throw Stop("Require PID and exact absolute executable path") }
        self.pid = pid
        self.path = path
        birth = try Self.read(pid, path)
    }

    static func read(_ pid: pid_t, _ path: String) throws -> String {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
              info.pbi_uid == geteuid() else { throw Stop("PID unavailable or outside the current effective user") }
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let actual = buffer.withUnsafeMutableBufferPointer { bytes -> String? in
            guard proc_pidpath(pid, bytes.baseAddress, UInt32(bytes.count)) > 0 else { return nil }
            return String(cString: bytes.baseAddress!)
        }
        guard actual == path else { throw Stop("Live executable does not match exact supplied path") }
        return "\(info.pbi_start_tvsec):\(info.pbi_start_tvusec)"
    }

    func verify() throws {
        guard try Self.read(pid, path) == birth else { throw Stop("Process incarnation changed") }
    }

    func owns(_ node: AXUIElement) -> Bool {
        var owner: pid_t = 0
        return AXUIElementGetPid(node, &owner) == .success && owner == pid
    }
}

func read(_ node: AXUIElement, _ key: String) throws -> CFTypeRef? {
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(node, key as CFString, &value)
    switch result {
    case .success: return value
    case .attributeUnsupported, .noValue: return nil
    default: throw Stop("AX \(key) read failed (\(result.rawValue)); evidence incomplete")
    }
}

func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func string(_ node: AXUIElement, _ key: String) throws -> String { try read(node, key) as? String ?? "" }

func nodes(_ node: AXUIElement, _ key: String) throws -> [AXUIElement] {
    guard let value = try read(node, key) else { return [] }
    guard let array = value as? [AXUIElement] else { throw Stop("Unexpected \(key) type") }
    return array
}

func snapshot(_ node: AXUIElement, _ target: Target, _ depth: Int, _ remaining: inout Int,
              _ inWebArea: Bool = false,
              _ visit: (AXUIElement, [String: Any], Bool) -> Void = { _, _, _ in }) throws -> [String: Any] {
    guard target.owns(node), depth <= 32, remaining > 0 else { throw Stop("AX scope or traversal limit exceeded") }
    remaining -= 1
    var result: [String: Any] = [:]
    for key in ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXIdentifier", "AXHelp", "AXValue", "AXEnabled", "AXFocused", "AXModal", "AXHidden"] {
        if let value = try read(node, key) {
            if let text = value as? String { result[key] = String(text.prefix(2048)) }
            else if let number = value as? NSNumber { result[key] = number }
        }
    }
    let insideWebArea = inWebArea || result["AXRole"] as? String == "AXWebArea"
    visit(node, result, insideWebArea)
    result["children"] = try nodes(node, "AXChildren").map { try snapshot($0, target, depth + 1, &remaining, insideWebArea, visit) }
    return result
}

func visibleRow(_ node: AXUIElement) throws -> Bool {
    guard (try read(node, "AXHidden") as? Bool) != true,
          let size = try read(node, "AXSize"), CFGetTypeID(size) == AXValueGetTypeID() else { return false }
    let value = size as! AXValue
    var dimensions = CGSize.zero
    return AXValueGetType(value) == .cgSize && AXValueGetValue(value, .cgSize, &dimensions) && dimensions.width > 0 && dimensions.height > 0
}

// The existing menu-ax list opens menus. Here only inspect a manually opened menu.
func visibleMenu(_ app: AXUIElement, _ target: Target) throws -> [String: Any] {
    var candidates: [AXUIElement] = []
    func collect(_ node: AXUIElement) throws {
        guard target.owns(node) else { return }
        let children = try nodes(node, "AXChildren") + [try element(read(node, "AXMenu"))].compactMap { $0 }
        for child in children + [node] where target.owns(child) {
            if try string(child, "AXRole") == "AXMenu", !candidates.contains(where: { CFEqual($0, child) }) {
                candidates.append(child)
            }
        }
    }
    if let extras = try element(read(app, "AXExtrasMenuBar")), target.owns(extras) {
        try collect(extras)
        for item in try nodes(extras, "AXChildren") { try collect(item) }
    }
    var focused = try element(read(app, "AXFocusedUIElement"))
    for _ in 0..<8 {
        guard let node = focused, target.owns(node) else { break }
        try collect(node)
        focused = try element(read(node, "AXParent"))
    }
    let roots = try candidates.filter { menu in
        let labels = try nodes(menu, "AXChildren").filter { target.owns($0) }.filter(visibleRow).map { try string($0, "AXTitle") }.filter { !$0.isEmpty }
        guard let first = labels.first, let last = labels.last else { return false }
        return ["显示主窗口", "Show OpenDesk"].contains(first) && ["退出", "Quit"].contains(last)
    }
    guard roots.count == 1, let root = roots.first else { throw Stop("No unique visible OpenDesk popup; pause and inspect manually") }
    // Preserve native sibling order; never present a closed submenu's children as observed rows.
    func ordered(_ menu: AXUIElement, _ depth: Int, _ remaining: inout Int) throws -> [[String: Any]] {
        guard target.owns(menu), depth < 6 else { throw Stop("Menu scope or depth exceeded") }
        return try nodes(menu, "AXChildren").filter { target.owns($0) }.filter(visibleRow).map { row in
            guard remaining > 0 else { throw Stop("Menu row limit exceeded") }
            remaining -= 1
            var result: [String: Any] = ["role": try string(row, "AXRole"), "title": try string(row, "AXTitle")]
            var submenus: [AXUIElement] = []
            for child in try nodes(row, "AXChildren") + [try element(read(row, "AXMenu"))].compactMap({ $0 }) where target.owns(child) {
                if try string(child, "AXRole") == "AXMenu", !submenus.contains(where: { CFEqual($0, child) }) { submenus.append(child) }
            }
            guard submenus.count <= 1 else { throw Stop("Ambiguous submenu") }
            if let submenu = submenus.first, try visibleRow(submenu) {
                result["items"] = try ordered(submenu, depth + 1, &remaining)
            }
            return result
        }
    }
    var remaining = 300
    var out: [String: Any] = ["items": try ordered(root, 0, &remaining)]
    if let p = try read(root, "AXPosition"), CFGetTypeID(p) == AXValueGetTypeID(),
       let s = try read(root, "AXSize"), CFGetTypeID(s) == AXValueGetTypeID() {
        var position = CGPoint.zero
        var size = CGSize.zero
        if AXValueGetValue(p as! AXValue, .cgPoint, &position), AXValueGetValue(s as! AXValue, .cgSize, &size) {
            out["bounds"] = ["x": position.x, "y": position.y, "width": size.width, "height": size.height]
        }
    }
    return out
}

func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    guard let command = args.first, command != "--help" else { print(usage); return }
    if command == "preflight", args.count == 1 {
        try emit(["accessibilityTrusted": AXIsProcessTrusted(), "postEventAccess": CGPreflightPostEventAccess(),
                  "screenCaptureAccess": CGPreflightScreenCaptureAccess(), "uid": geteuid()])
        return
    }
    switch (command, args.count) {
    case ("identity", 3), ("windows", 4), ("menu", 4), ("tree", 5), ("plan", 6...7), ("send", 6...7): break
    default: throw Stop(usage)
    }
    let target = try Target(args[1], args[2])
    let at = ISO8601DateFormatter().string(from: Date())
    let base: [String: Any] = ["at": at, "target": target.receipt, "command": command]
    func receipt(_ fields: [String: Any]) throws { try emit(base.merging(fields) { _, new in new }) }
    if command == "identity" { try target.verify(); try receipt([:]); return }
    guard args[3] == target.birth, AXIsProcessTrusted() else { throw Stop("Birth mismatch or AX trust unavailable; no input sent") }
    let app = AXUIElementCreateApplication(target.pid)
    guard AXUIElementSetMessagingTimeout(app, 0.5) == .success else { throw Stop("Could not bound AX messaging") }
    if command == "menu" {
        let menu = try visibleMenu(app, target)
        try target.verify()
        try receipt(menu)
        return
    }
    let windows = try nodes(app, "AXWindows")
    guard windows.allSatisfy(target.owns) else { throw Stop("Window inventory includes a foreign owner") }
    if command == "windows" {
        let list = try windows.map { ["title": try string($0, "AXTitle"), "role": try string($0, "AXRole"), "subrole": try string($0, "AXSubrole")] }
        // Corroboration only: CG and AX are separate inventories, with no inferred join.
        let cgRows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        let cgWindows = cgRows?.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == target.pid }.map { row in
            row.filter { [kCGWindowNumber, kCGWindowBounds, kCGWindowLayer, kCGWindowName].map { $0 as String }.contains($0.key) }
        }
        try target.verify()
        try receipt(["windows": list, "onScreenCGWindows": cgWindows.map { $0 as Any } ?? NSNull()])
        return
    }
    let title = args[4]
    let matches = try windows.filter { try string($0, "AXTitle") == title && string($0, "AXRole") == "AXWindow" }
    guard !title.isEmpty, matches.count == 1, let window = matches.first else { throw Stop("Missing or ambiguous exact window") }
    if command == "tree" {
        var remaining = 1400
        let tree = try snapshot(window, target, 0, &remaining)
        try target.verify()
        try receipt(["tree": tree])
        return
    }
    let action = args[5]
    guard (["system-close", "cmd-w", "hid-cmd-w"].contains(action) && args.count == 6) ||
        (["panel-button", "panel-checkbox", "appkit-control"].contains(action) && args.count == 7 && !args[6].isEmpty) else { throw Stop(usage) }
    func verifyFocus() throws {
        try target.verify()
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid,
              let focused = try element(read(app, "AXFocusedWindow")), target.owns(focused), CFEqual(focused, window) else {
            throw Stop("Exact window is not focused in the frontmost process; no activation attempted")
        }
        try target.verify()
    }
    try verifyFocus()
    var button: AXUIElement?
    if action == "system-close" {
        button = try element(read(window, "AXCloseButton"))
        guard let button, target.owns(button), try string(button, "AXSubrole") == "AXCloseButton" else { throw Stop("System close button unavailable") }
    } else if ["panel-button", "panel-checkbox", "appkit-control"].contains(action) {
        let wantedRole = action == "panel-button" ? "AXButton" : "AXCheckBox"
        var buttons: [AXUIElement] = []
        var remaining = 1400
        _ = try snapshot(window, target, 0, &remaining) { node, fields, inWebArea in
            if action == "appkit-control" {
                if !inWebArea, fields["AXIdentifier"] as? String == args[6],
                   ["AXButton", "AXCheckBox"].contains(fields["AXRole"] as? String ?? "") { buttons.append(node) }
                return
            }
            guard inWebArea, fields["AXRole"] as? String == wantedRole else { return }
            let label = fields["AXTitle"] as? String ?? ""
            let description = fields["AXDescription"] as? String ?? ""
            if (label.isEmpty ? description : label) == args[6] { buttons.append(node) }
        }
        guard buttons.count == 1, let unique = buttons.first else { throw Stop("Missing or ambiguous panel button") }
        button = unique
    }
    if let button {
        var actions: CFArray?
        guard target.owns(button), (try read(button, "AXEnabled") as? Bool) == true, try visibleRow(button),
              AXUIElementCopyActionNames(button, &actions) == .success,
              (actions as? [String])?.contains("AXPress") == true else { throw Stop("Button not confirmed enabled, visible and pressable") }
    } else if !CGPreflightPostEventAccess() {
        throw Stop("Post-event permission unavailable; no input sent")
    }
    let fields: [String: Any] = ["windowTitle": title, "action": action, "name": args.count == 7 ? args[6] : ""]
    if command == "plan" { try verifyFocus(); try receipt(fields.merging(["actionState": "notSent"]) { _, new in new }); return }
    guard ProcessInfo.processInfo.environment["OPENDESK_MENU_SETTINGS_INPUT"] == "authorized" else {
        throw Stop("Input gate is off; no input sent")
    }
    // Journal before dispatch: a crash or interrupted command after this line is unknown.
    try verifyFocus()
    try receipt(fields.merging(["actionState": "unknown", "phase": "dispatchPending"]) { _, new in new })
    try verifyFocus()
    if let button {
        let result = AXUIElementPerformAction(button, "AXPress" as CFString)
        try receipt(fields.merging(["actionState": result == .success ? "dispatched" : "unknown", "axStatus": result.rawValue]) { _, new in new })
        guard result == .success else { throw Stop("AX dispatch outcome unknown; reconcile before any further input") }
    } else {
        let source = CGEventSource(stateID: .hidSystemState)
        guard let down = CGEvent(keyboardEventSource: source, virtualKey: 13, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: 13, keyDown: false) else { throw Stop("Cannot construct Cmd+W events") }
        for event in [down, up] { event.flags = .maskCommand }
        if action == "hid-cmd-w" {
            guard ProcessInfo.processInfo.environment["OPENDESK_MENU_SETTINGS_HID_LEASE"] == "exclusive" else {
                throw Stop("HID keyboard path requires a focused desktop input lease")
            }
            guard let modifierDown = CGEvent(keyboardEventSource: source, virtualKey: 55, keyDown: true),
                  let modifierUp = CGEvent(keyboardEventSource: source, virtualKey: 55, keyDown: false) else {
                throw Stop("Cannot construct Command modifier events")
            }
            modifierDown.flags = .maskCommand
            modifierUp.flags = []
            func post(_ event: CGEvent) {
                event.timestamp = DispatchTime.now().uptimeNanoseconds
                event.post(tap: .cghidEventTap)
            }
            try verifyFocus()
            post(modifierDown)
            defer { post(modifierUp) }
            Thread.sleep(forTimeInterval: 0.055)
            try verifyFocus()
            post(down)
            Thread.sleep(forTimeInterval: 0.055)
            post(up)
        } else {
            down.postToPid(target.pid)
            up.postToPid(target.pid)
        }
        try receipt(fields.merging(["actionState": "unknown", "phase": "eventsPosted"]) { _, new in new })
    }
}

do { try run() } catch {
    FileHandle.standardError.write(Data("menu-settings-ax: \(error)\n".utf8))
    exit(1)
}
