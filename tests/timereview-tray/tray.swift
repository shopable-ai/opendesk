// Inspect and operate only the supplied App Mode process's status item.
import AppKit
import ApplicationServices
import Darwin
import Foundation

struct Stop: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

func identity(_ pid: pid_t) throws -> (String, UInt64, UInt64) {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
          info.pbi_uid == geteuid(), proc_pidpath(pid, &path, UInt32(path.count)) > 0 else {
        throw Stop("Cannot identify current-user Runtime")
    }
    return (String(cString: path), info.pbi_start_tvsec, info.pbi_start_tvusec)
}

func attr(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success ? result : nil
}
func role(_ node: AXUIElement) -> String { attr(node, "AXRole") as? String ?? "" }
func title(_ node: AXUIElement) -> String { attr(node, "AXTitle") as? String ?? "" }
func element(_ obj: CFTypeRef?) -> AXUIElement? {
    guard let obj, CFGetTypeID(obj) == AXUIElementGetTypeID() else { return nil }
    return (obj as! AXUIElement)
}
func children(_ node: AXUIElement) -> [AXUIElement] {
    (attr(node, "AXChildren") as? [AnyObject] ?? []).compactMap { element($0) }
}
func menu(_ node: AXUIElement) -> AXUIElement? {
    element(attr(node, "AXMenu")) ?? children(node).first { role($0) == "AXMenu" }
}
func frame(_ node: AXUIElement) -> CGRect? {
    guard let pos = attr(node, "AXPosition"), let dim = attr(node, "AXSize"),
          CFGetTypeID(pos) == AXValueGetTypeID(), CFGetTypeID(dim) == AXValueGetTypeID() else { return nil }
    var p = CGPoint.zero, s = CGSize.zero
    guard AXValueGetValue(pos as! AXValue, .cgPoint, &p), AXValueGetValue(dim as! AXValue, .cgSize, &s),
          s.width > 0, s.height > 0 else { return nil }
    return CGRect(origin: p, size: s)
}
func bounds(_ node: AXUIElement) -> [String: Double] {
    guard let f = frame(node) else { return [:] }
    return ["x":f.minX, "y":f.minY, "width":f.width, "height":f.height]
}
func inspect(_ node: AXUIElement, _ depth: Int = 0) -> [String: Any] {
    var row: [String: Any] = ["title":title(node), "role":role(node), "bounds":bounds(node),
        "enabled":attr(node,"AXEnabled") as? Bool ?? false,
        "checked": !(attr(node,"AXMenuItemMarkChar") as? String ?? "").isEmpty]
    if depth < 3, let sub = menu(node) { row["children"] = children(sub).map { inspect($0,depth+1) } }
    return row
}
func dialogControls(_ node: AXUIElement, _ depth: Int = 0) -> [AXUIElement] {
    guard depth < 12 else { return [] }
    if ["AXButton", "AXStaticText"].contains(role(node)) { return [node] }
    return children(node).flatMap { dialogControls($0, depth + 1) }
}

func waitFor(_ predicate: () -> Bool) throws {
    for _ in 0..<35 { if predicate() { return }; Thread.sleep(forTimeInterval:0.05) }
    throw Stop("Menu transition unconfirmed after one action")
}

do {
    let args = Array(CommandLine.arguments.dropFirst())
    guard args.count >= 3, let pid = Int32(args[0]), pid > 1,
          ["list", "open", "close", "select", "select-pointer", "dialog-list", "dialog-press", "dialog-close", "dialog-focus", "dialog-escape"].contains(args[2]),
          AXIsProcessTrusted() else {
        throw Stop("Expected an owned PID, absolute executable path and an AX mode with required labels; AX access required")
    }
    let initial = try identity(pid)
    guard initial.0 == args[1] else { throw Stop("Unexpected Runtime executable") }
    func verify(_ node: AXUIElement) throws {
        var owner: pid_t = 0
        guard try identity(pid) == initial, AXUIElementGetPid(node, &owner) == .success, owner == pid else {
            throw Stop("Target process changed")
        }
    }
    func act(_ node: AXUIElement, _ action: String) throws {
        try verify(node)
        guard frame(node) != nil, attr(node,"AXEnabled") as? Bool != false else { throw Stop("Target hidden or disabled") }
        _ = AXUIElementSetMessagingTimeout(node, 0.7)
        let rc = AXUIElementPerformAction(node, action as CFString)
        guard rc == .success || rc == .cannotComplete else { throw Stop("AX action failed: " + String(rc.rawValue)) }
    }
    func clickAtCenter(_ node: AXUIElement, in popup: AXUIElement? = nil, titleBar: Bool = false) throws {
        try verify(node)
        guard let box = frame(node), attr(node, "AXEnabled") as? Bool != false else {
            throw Stop("Click target hidden or disabled")
        }
        let center = CGPoint(x: box.midX, y: titleBar ? box.minY + 14 : box.midY)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(center.x), Float(center.y), &hit) == .success else {
            throw Stop("No AX hit at the target's center")
        }
        let hitDescription = hit.map { "\(role($0)) \(title($0)) \(bounds($0))" } ?? "none"
        var matched = false
        for _ in 0..<5 {
            guard let target = hit else { break }
            try verify(target)
            if CFEqual(target, node) || (role(target) == role(node) && title(target) == title(node) && frame(target) == box) {
                matched = true
                break
            }
            // In a tracking popup, macOS can return the owned menu container.
            // Confirm the row is the only child under the click point.
            if let popup, role(target) == "AXMenu", frame(target) == frame(popup),
               children(popup).filter({ frame($0)?.contains(center) == true }).count == 1 {
                matched = true
                break
            }
            if role(target) == "AXMenuItem" { break }
            hit = element(attr(target, "AXParent"))
        }
        guard matched, frame(node) == box else {
            throw Stop("Could not verify a pointer click on \(title(node)) \(box) at \(center). Hit: \(hitDescription)")
        }
        try waitFor { !CGEventSource.buttonState(.combinedSessionState, button: .left) }
        guard
              let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: center, mouseButton: .left),
              let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: center, mouseButton: .left) else {
            throw Stop("Could not verify a pointer click on \(title(node)) \(box) at \(center). Hit: \(hitDescription)")
        }
        try verify(node)
        if popup != nil {
            guard let hover = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved,
                                      mouseCursorPosition: center, mouseButton: .left) else {
                throw Stop("Cannot move pointer to the verified menu row")
            }
            hover.post(tap: .cghidEventTap)
            try waitFor {
                guard let location = CGEvent(source: nil)?.location else { return false }
                return abs(location.x - center.x) <= 1 && abs(location.y - center.y) <= 1
            }
            try verify(node)
            guard frame(node) == box, attr(node, "AXEnabled") as? Bool == true else { throw Stop("Menu row changed after hover") }
        }
        down.setIntegerValueField(.mouseEventClickState, value: 1)
        up.setIntegerValueField(.mouseEventClickState, value: 1)
        down.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.025)
        up.post(tap: .cghidEventTap)
    }
    let app = AXUIElementCreateApplication(pid)
    let mode = args[2]
    if mode.hasPrefix("dialog-") {
        guard args.count >= 4 else { throw Stop("Expected dialog title") }
        let app = AXUIElementCreateApplication(pid)
        let windows = attr(app, "AXWindows") as? [AXUIElement] ?? []
        guard windows.count == 1, let window = windows.first, title(window) == args[3], frame(window) != nil else {
            throw Stop("Expected one dialog with the supplied title")
        }
        try verify(window)
        let controls = dialogControls(window)
        let focused = element(attr(app,"AXFocusedWindow")).map { CFEqual($0, window) } ?? false
        let frontmost = NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
        let result: [String: Any] = ["pid": pid, "title": title(window), "bounds": bounds(window),
            "focused": focused, "frontmost": frontmost,
            "controls": controls.map { node in
                ["role": role(node), "title": title(node), "text": attr(node,"AXValue") as? String ?? "",
                 "bounds": bounds(node), "enabled": attr(node,"AXEnabled") as? Bool ?? false] as [String: Any]
            }]
        switch mode {
        case "dialog-press":
            guard args.count == 5 else { throw Stop("Expected exact dialog button title") }
            let buttons = controls.filter { role($0) == "AXButton" && title($0) == args[4] && frame($0) != nil }
            guard buttons.count == 1, let button = buttons.first else { throw Stop("Expected one visible dialog button") }
            try act(button,"AXPress")
        case "dialog-close":
            guard let button = element(attr(window,"AXCloseButton")) else { throw Stop("Dialog close control unavailable") }
            try act(button,"AXPress")
        case "dialog-focus":
            try clickAtCenter(window, titleBar: true)
        case "dialog-escape":
            guard focused, frontmost,
                  let down = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true),
                  let up = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: false) else {
                throw Stop("Dialog must own foreground focus before Esc")
            }
            try verify(window)
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
        default: break
        }
        let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        print(String(decoding:data, as:UTF8.self))
        exit(0)
    }
    func statusAndMenu() throws -> (AXUIElement, AXUIElement) {
        guard let extras = element(attr(app,"AXExtrasMenuBar")) else { throw Stop("Status bar unavailable") }
        let items = children(extras).filter { role($0) == "AXMenuBarItem" }
        guard items.count == 1, let status = items.first, let root = menu(status) else {
            throw Stop("Expected one native status item with menu")
        }
        try verify(status)
        return (status, root)
    }
    var (status, root) = try statusAndMenu()
    if mode == "open", frame(root) == nil {
        try clickAtCenter(status)
        try waitFor {
            guard let current = try? statusAndMenu(), frame(current.1) != nil else { return false }
            (status, root) = current
            return true
        }
    }
    if mode == "close", frame(root) != nil {
        try act(root, "AXCancel")
        try waitFor {
            guard let current = try? statusAndMenu(), frame(current.1) == nil else { return false }
            (status, root) = current
            return true
        }
    }
    var result: [String: Any] = ["pid":pid, "executable":initial.0, "statusBounds":bounds(status),
        "description":attr(status,"AXDescription") as? String ?? "", "help":attr(status,"AXHelp") as? String ?? "",
        "bounds":bounds(root), "items":children(root).map { inspect($0) }]
    if mode == "select" || mode == "select-pointer" {
        guard args.count > 3, frame(root) != nil else { throw Stop("Open the menu before selecting a row") }
        var current = root
        var pointer: CGPoint?
        defer {
            if let pointer { CGWarpMouseCursorPosition(pointer) }
        }
        for i in 3..<args.count {
            let matches = children(current).filter { title($0) == args[i] && frame($0) != nil }
            guard matches.count == 1, let row = matches.first else { throw Stop("Expected one visible menu item: " + args[i]) }
            if i == args.count - 1 {
                if mode == "select-pointer" { try clickAtCenter(row, in: current) }
                else { try act(row,"AXPress") }
                result["selected"] = args[i]
            } else {
                guard var sub = menu(row) else { throw Stop("Submenu unavailable") }
                if frame(sub) == nil {
                    try verify(row)
                    guard attr(row,"AXEnabled") as? Bool == true, let rowFrame = frame(row),
                          let parentFrame = frame(current),
                          let original = CGEvent(source: nil)?.location else { throw Stop("Submenu row unavailable") }
                    let center = CGPoint(x: rowFrame.midX, y: rowFrame.midY)
                    guard parentFrame.contains(center),
                          let hover = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved,
                                              mouseCursorPosition: center, mouseButton: .left) else {
                        throw Stop("Submenu row outside the owned menu")
                    }
                    if pointer == nil { pointer = original }
                    hover.post(tap: .cghidEventTap)
                    try waitFor {
                        guard let visible = menu(row), frame(visible) != nil,
                              children(visible).contains(where: { title($0) == args[i + 1] && frame($0) != nil }) else {
                            return false
                        }
                        sub = visible
                        return true
                    }
                }
                current = sub
            }
        }
    }
    let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]); print(String(decoding:data, as:UTF8.self))
} catch {
    FileHandle.standardError.write(Data((String(describing: error) + "\n").utf8))
    exit(1)
}
