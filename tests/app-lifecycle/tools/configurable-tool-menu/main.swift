import AppKit
import ApplicationServices
import Darwin
import Foundation

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

let usage = """
Usage:
  menu-ax preflight
  menu-ax list --pid PID [--root-only] [--allow-pointer-fallback] [--timeout-ms MS]
  menu-ax select --pid PID --item NAME [--keyboard] [--allow-pointer-fallback] [--timeout-ms MS]
  menu-ax dismiss --pid PID [--timeout-ms MS]
  menu-ax manager --ui-host-pid PID [--title TITLE] [--timeout-ms MS]
  menu-ax placement --bundle PATH --pid PID --target-pid PID --target-executable PATH
  menu-ax measure-open --bundle PATH --pid PID --target-pid PID [--timeout-ms MS]
  menu-ax measure-return --bundle PATH --pid PID --target-pid PID --away-pid PID --window-id ID [--timeout-ms MS]
Select names: prompt-shortcuts, menu-config, open-examples, open-api-docs, show, recorder, quit
"""

struct Options {
    let command: String
    var values: [String: String] = [:]
    var flags: Set<String> = []
    var timeout: TimeInterval = 5

    init(_ args: [String]) throws {
        guard let command = args.first else { throw Failure(usage) }
        self.command = command
        let valueKeys: Set<String>
        let flagKeys: Set<String>
        switch command {
        case "preflight", "--help", "-h": (valueKeys, flagKeys) = ([], [])
        case "list": (valueKeys, flagKeys) = (["--pid", "--timeout-ms"], ["--root-only", "--allow-pointer-fallback"])
        case "select": (valueKeys, flagKeys) = (["--pid", "--item", "--timeout-ms"], ["--keyboard", "--allow-pointer-fallback"])
        case "dismiss": (valueKeys, flagKeys) = (["--pid", "--timeout-ms"], [])
        case "manager": (valueKeys, flagKeys) = (["--ui-host-pid", "--title", "--timeout-ms"], [])
        case "placement": (valueKeys, flagKeys) = (["--bundle", "--pid", "--target-pid", "--target-executable"], [])
        case "measure-open": (valueKeys, flagKeys) = (["--bundle", "--pid", "--target-pid", "--timeout-ms"], [])
        case "measure-return": (valueKeys, flagKeys) = (["--bundle", "--pid", "--target-pid", "--away-pid", "--window-id", "--timeout-ms"], [])
        default: throw Failure("Unknown command \(command)\n\(usage)")
        }
        var i = 1
        while i < args.count {
            let key = args[i]
            if flagKeys.contains(key) {
                guard flags.insert(key).inserted else { throw Failure("Duplicate option \(key)") }
                i += 1
            } else if valueKeys.contains(key), i + 1 < args.count, !args[i + 1].hasPrefix("--"), !args[i + 1].isEmpty {
                guard values[key] == nil else { throw Failure("Duplicate option \(key)") }
                values[key] = args[i + 1]
                i += 2
            } else { throw Failure("Invalid or incomplete option \(key)") }
        }
        if let ms = values["--timeout-ms"] {
            guard let n = Int(ms), (250...30000).contains(n) else { throw Failure("--timeout-ms must be 250…30000") }
            timeout = Double(n) / 1000
        }
    }

    func pid(_ key: String) throws -> pid_t {
        guard let raw = values[key], let pid = pid_t(raw), pid > 1 else { throw Failure("Supply an exact positive PID with \(key)") }
        return pid
    }
}

func emit(_ object: [String: Any]) throws {
    let data = try JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0a]))
}

func poll<T>(_ timeout: TimeInterval, _ read: () throws -> T?) rethrows -> T? {
    let end = ProcessInfo.processInfo.systemUptime + timeout
    repeat {
        if let result = try read() { return result }
        if ProcessInfo.processInfo.systemUptime >= end { return nil }
        Thread.sleep(forTimeInterval: 0.05)
    } while true
}

func ax(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success ? result : nil
}

func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func elements(_ node: AXUIElement, _ key: String) -> [AXUIElement] {
    // Validate before casting: an unsupported or unusual attribute is not a tree.
    (ax(node, key) as? [AnyObject] ?? []).compactMap { element($0) }
}

func children(_ node: AXUIElement) -> [AXUIElement] { elements(node, kAXChildrenAttribute) }
func title(_ node: AXUIElement) -> String { ax(node, kAXTitleAttribute) as? String ?? "" }
func role(_ node: AXUIElement) -> String { ax(node, kAXRoleAttribute) as? String ?? "" }
func axBool(_ node: AXUIElement, _ key: String) -> Bool? { ax(node, key) as? Bool }
func owned(_ node: AXUIElement, _ pid: pid_t) -> Bool {
    var actual: pid_t = 0
    return AXUIElementGetPid(node, &actual) == .success && actual == pid
}

func axFrame(_ node: AXUIElement) -> CGRect? {
    guard let p = ax(node, kAXPositionAttribute), let s = ax(node, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &origin), AXValueGetValue(s as! AXValue, .cgSize, &size),
          origin.x.isFinite, origin.y.isFinite, size.width.isFinite, size.height.isFinite,
          size.width > 0, size.height > 0 else { return nil }
    return CGRect(origin: origin, size: size)
}

func menuActions(_ node: AXUIElement) throws -> [String] {
    var names: CFArray?
    let result = AXUIElementCopyActionNames(node, &names)
    if result == .actionUnsupported || result == .notImplemented || result == .noValue { return [] }
    guard result == .success else { throw Failure("Cannot verify supported AX actions: AX \(result.rawValue)") }
    return names as? [String] ?? []
}

// Read launch identity without asking LaunchServices to resolve a product name.
// This also covers a directly launched UI host. Check again before sending input.
struct ProcessTarget {
    let pid: pid_t
    let executable: String
    let incarnation: [UInt64]
    let app: AXUIElement

    static func identity(_ pid: pid_t) throws -> (String, [UInt64]) {
        var info = proc_bsdinfo()
        let infoSize = MemoryLayout<proc_bsdinfo>.size
        let returned = withUnsafeMutablePointer(to: &info) {
            proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, $0, Int32(infoSize))
        }
        // sys/proc_info.h defines PROC_PIDPATHINFO_MAXSIZE as 4*MAXPATHLEN;
        // the Swift importer does not expose the compound macro.
        var bytes = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let size = bytes.withUnsafeMutableBufferPointer { proc_pidpath(pid, $0.baseAddress, UInt32($0.count)) }
        guard returned == Int32(infoSize), size > 0 else { throw Failure("Cannot read launch identity for PID \(pid)") }
        let path = bytes.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
        return (path, [info.pbi_start_tvsec, info.pbi_start_tvusec])
    }

    init(_ pid: pid_t) throws {
        self.pid = pid
        (executable, incarnation) = try Self.identity(pid)
        app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(app, 0.5)
    }

    func verify() throws {
        let current = try Self.identity(pid)
        guard current.0 == executable, current.1 == incarnation else { throw Failure("PID \(pid) was replaced; refusing input or evidence") }
    }

    var receipt: [String: Any] { ["pid": pid, "executable": executable, "launchTime": incarnation] }
}

struct Labels {
    let zh: String
    let en: String
    init(_ zh: String, _ en: String) { self.zh = zh; self.en = en }
    func matches(_ label: String) -> Bool { label == zh || label == en }
}

let toolsLabels = Labels("工具", "Tools")
let entries: [String: Labels] = [
    "prompt-shortcuts": Labels("提示词快捷栏", "Prompt Shortcuts"),
    "menu-config": Labels("菜单配置…", "Edit Menu…"),
    "open-examples": Labels("示例代码", "Examples"),
    "open-api-docs": Labels("API 文档", "API Docs"),
    "show": Labels("显示主窗口", "Show OpenDesk"),
    "recorder": Labels("录制自动化", "Recorder"),
    "quit": Labels("退出", "Quit"),
]
let quitLabels = entries["quit"]!

struct NativeMenu {
    let target: ProcessTarget
    let timeout: TimeInterval
    let pointerFallback: Bool

    func extras() -> AXUIElement? {
        guard let node = element(ax(target.app, kAXExtrasMenuBarAttribute)), owned(node, target.pid) else { return nil }
        return node
    }

    func status() throws -> AXUIElement? {
        guard let extras = extras() else { return nil }
        let candidates = children(extras).filter {
            owned($0, target.pid) && ["AXMenuBarItem", "AXMenuExtra", "AXButton", "AXMenuButton"].contains(role($0))
        }
        let named = candidates.filter { node in
            [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute].contains {
                (ax(node, $0) as? String) == "OpenDesk"
            }
        }
        if named.count == 1 { return named[0] }
        if named.count > 1 || candidates.count > 1 { throw Failure("Ambiguous OpenDesk status item under PID \(target.pid)'s AXExtrasMenuBar") }
        return candidates.first
    }

    func rows(_ menu: AXUIElement) -> [AXUIElement] {
        children(menu).filter { owned($0, target.pid) && [kAXMenuItemRole, "AXSeparator"].contains(role($0)) }
    }

    func childMenus(_ node: AXUIElement) -> [AXUIElement] {
        var candidates = children(node)
        if let attached = element(ax(node, "AXMenu")) { candidates.append(attached) }
        return candidates.reduce(into: []) { found, child in
            if owned(child, target.pid), role(child) == kAXMenuRole,
               !found.contains(where: { CFEqual($0, child) }) { found.append(child) }
        }
    }

    func visibleRows(_ menu: AXUIElement) -> [AXUIElement] {
        // AppKit may expose a closed submenu in AXChildren. Require visible
        // item geometry before treating that structure as real menu evidence.
        rows(menu).filter { !title($0).isEmpty && axFrame($0) != nil && axBool($0, "AXHidden") != true }
    }

    func root(_ item: AXUIElement) throws -> AXUIElement? {
        var candidates = childMenus(item)
        if let extras = extras() { candidates += childMenus(extras) }
        if let focused = element(ax(target.app, kAXFocusedUIElementAttribute)), owned(focused, target.pid) {
            // Some AppKit versions surface a tracked popup through the app's
            // focused element. Do not search other apps or the global menu bar.
            var node = focused
            for _ in 0..<6 {
                if role(node) == kAXMenuRole { candidates.append(node) }
                guard let parent = element(ax(node, kAXParentAttribute)), owned(parent, target.pid) else { break }
                node = parent
            }
        }
        var matching: [AXUIElement] = []
        for menu in candidates where !matching.contains(where: { CFEqual($0, menu) }) {
            let labels = visibleRows(menu).map(title)
            if let first = labels.first, let last = labels.last,
               entries["show"]!.matches(first), quitLabels.matches(last) { matching.append(menu) }
        }
        guard matching.count <= 1 else { throw Failure("Multiple visible OpenDesk popup menus in the target PID") }
        return matching.first
    }

    func open() throws -> (AXUIElement, AXUIElement, String) {
        guard let item = try poll(timeout, { try status() }) else {
            throw Failure("No unique status item under kAXExtrasMenuBarAttribute for PID \(target.pid)")
        }
        if let menu = try root(item) { return (item, menu, "already-open") }
        let method = try arm(item, submenu: false)
        guard let menu = try poll(timeout, { try root(item) }) else {
            throw Failure("No visible OpenDesk popup after \(method). Input outcome is unknown; do not retry blindly.")
        }
        return (item, menu, method)
    }

    func waitUntilClosed() throws -> Bool {
        var absentSamples = 0
        return try poll(timeout) {
            // If AX isn't responding, loss of the popup alone is not proof of
            // closure. Confirm the status tree remains readable afterward.
            if let status = try status(), try root(status) == nil {
                absentSamples += 1
                if absentSamples >= 2 { return true }
            } else { absentSamples = 0 }
            return nil
        } ?? false
    }

    func matchingRow(_ labels: Labels, _ menu: AXUIElement) throws -> AXUIElement? {
        let found = visibleRows(menu).filter { labels.matches(title($0)) }
        guard found.count <= 1 else { throw Failure("Ambiguous menu label: \(labels.zh) / \(labels.en)") }
        return found.first
    }

    func openSubmenu(_ row: AXUIElement, root: AXUIElement) throws -> (AXUIElement, String) {
        if let menu = childMenus(row).first(where: { !visibleRows($0).isEmpty }) { return (menu, "already-open") }
        let method = try arm(row, submenu: true)
        guard let menu = poll(timeout, { childMenus(row).first(where: { !visibleRows($0).isEmpty }) }) else {
            throw Failure("\(title(row)) did not expose a visible submenu after \(method). Input outcome is unknown.")
        }
        guard owned(root, target.pid) else { throw Failure("Lost ownership of root menu") }
        return (menu, method)
    }

    func arm(_ node: AXUIElement, submenu: Bool) throws -> String {
        try target.verify()
        guard owned(node, target.pid), axBool(node, kAXEnabledAttribute) != false else { throw Failure("Target is disabled or not owned by PID \(target.pid)") }
        let supported = try menuActions(node)
        for action in (submenu ? [kAXShowMenuAction, kAXPressAction] : [kAXPressAction]) where supported.contains(action) {
            _ = AXUIElementSetMessagingTimeout(node, 0.5)
            let result = AXUIElementPerformAction(node, action as CFString)
            if result == .success || result == .cannotComplete { return "\(action):\(result.rawValue)" }
            if result != .actionUnsupported { throw Failure("\(action) failed: AX \(result.rawValue)") }
        }
        guard pointerFallback else { throw Failure("No supported AX open action for \(role(node)); use --allow-pointer-fallback only for the isolated candidate") }
        try point(node, hover: submenu)
        return submenu ? "verified-pointer-hover" : "verified-pointer-click"
    }

    func point(_ node: AXUIElement, hover: Bool) throws {
        guard let frame = axFrame(node) else { throw Failure("Pointer fallback requires an exact AX frame") }
        let center = CGPoint(x: frame.midX, y: frame.midY)
        let system = AXUIElementCreateSystemWide()
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, Float(center.x), Float(center.y), &hit) == .success,
              var current = hit, owned(current, target.pid) else { throw Failure("Pointer hit did not belong to PID \(target.pid)") }
        var exact = false
        for _ in 0..<5 {
            if CFEqual(current, node) { exact = true; break }
            guard let parent = element(ax(current, kAXParentAttribute)), owned(parent, target.pid) else { break }
            current = parent
        }
        guard exact else { throw Failure("Pointer hit was not the requested AX element or its descendant") }
        let types: [CGEventType] = hover ? [.mouseMoved] : [.leftMouseDown, .leftMouseUp]
        let events = try types.map { type in
            guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: center, mouseButton: .left) else {
                throw Failure("Cannot create pointer event")
            }
            return event
        }
        try target.verify()
        // Menu tracking can live in WindowServer. Only post after the exact
        // PID + element hit check, with no fallback to screen coordinates.
        for event in events { event.post(tap: .cghidEventTap) }
    }

    func key(_ code: CGKeyCode) throws {
        try target.verify()
        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
            throw Failure("Cannot create keyboard event")
        }
        down.postToPid(target.pid)
        up.postToPid(target.pid)
    }

    func focusedRow(_ menu: AXUIElement) -> AXUIElement? {
        let selection = elements(menu, kAXSelectedChildrenAttribute)
        let focused = element(ax(target.app, kAXFocusedUIElementAttribute))
        let found = visibleRows(menu).filter { row in
            selection.contains(where: { CFEqual($0, row) }) || (focused.map { CFEqual($0, row) } ?? false)
                || axBool(row, kAXFocusedAttribute) == true || axBool(row, kAXSelectedAttribute) == true
        }
        return found.count == 1 ? found.first : nil
    }

    func navigate(_ wanted: AXUIElement, in menu: AXUIElement) throws {
        // One down-arrow at a time, with a fresh selected/focused AX row after
        // each event. No global keyboard fallback or blind Return.
        let limit = visibleRows(menu).count + 1
        var previous = focusedRow(menu)
        for _ in 0...limit {
            if let previous, CFEqual(previous, wanted) { return }
            try key(125) // Down
            guard let next = poll(min(timeout, 1), {
                guard let current = focusedRow(menu), !(previous.map { CFEqual($0, current) } ?? false) else { return nil as AXUIElement? }
                return current
            }) else { throw Failure("No verifiable AX highlight after PID-directed Down; keyboard path not proven") }
            previous = next
        }
        throw Failure("Did not highlight \(title(wanted)) with PID-directed Down")
    }

    func snapshot(_ menu: AXUIElement) -> [[String: Any]] {
        rows(menu).compactMap { row in
            let label = title(row)
            if label.isEmpty {
                // AppKit exposes separators as untitled AXMenuItems on some
                // versions. An actionable untitled row must not be called a separator.
                if role(row) == "AXSeparator" || axBool(row, kAXEnabledAttribute) == false { return ["type": "separator"] }
                return nil
            }
            guard axFrame(row) != nil, axBool(row, "AXHidden") != true else { return nil }
            return ["type": "item", "title": label, "enabled": axBool(row, kAXEnabledAttribute).map { $0 as Any } ?? NSNull()]
        }
    }
}

func rectJSON(_ rect: CGRect) -> [String: CGFloat] {
    ["x": rect.minX, "y": rect.minY, "width": rect.width, "height": rect.height]
}

func onscreenWindow(_ pid: pid_t, _ bounds: CGRect) throws -> NSNumber? {
    let candidates = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).filter { row in
        guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
              let dict = row[kCGWindowBounds as String] as? [String: Any],
              let cg = CGRect(dictionaryRepresentation: dict as CFDictionary),
              let alpha = row[kCGWindowAlpha as String] as? NSNumber, alpha.doubleValue > 0 else { return false }
        return abs(cg.minX - bounds.minX) <= 2 && abs(cg.minY - bounds.minY) <= 2
            && abs(cg.width - bounds.width) <= 2 && abs(cg.height - bounds.height) <= 2
    }
    // CG title may be withheld. Join only an unambiguous on-screen PID/frame row.
    guard candidates.count <= 1 else { throw Failure("Ambiguous onscreen CG window for PID and AX frame") }
    return candidates.first?[kCGWindowNumber as String] as? NSNumber
}

func manager(_ options: Options) throws {
    let target = try ProcessTarget(options.pid("--ui-host-pid"))
    let wanted = options.values["--title"] ?? "OpenDesk · 提示词快捷栏"
    guard let evidence: [String: Any] = try poll(options.timeout, {
        try target.verify()
        let windows = elements(target.app, kAXWindowsAttribute).filter {
            owned($0, target.pid) && role($0) == kAXWindowRole && title($0) == wanted
        }
        guard windows.count <= 1 else { throw Failure("Duplicate manager AX title in UI host PID \(target.pid)") }
        guard let window = windows.first, axBool(window, kAXMinimizedAttribute) != true,
              let bounds = axFrame(window) else { return nil }
        guard let id = try onscreenWindow(target.pid, bounds) else { return nil }
        let focused = element(ax(target.app, kAXFocusedWindowAttribute)).map { CFEqual($0, window) } ?? false
        try target.verify()
        return ["host": target.receipt, "title": wanted, "windowID": id, "bounds": rectJSON(bounds), "focusedWindow": focused]
    }) else { throw Failure("No matching onscreen AX/CG manager window in helper PID \(target.pid) at title \(wanted)") }
    try emit(evidence)
}

struct ToolbarProbe {
    let app: ProcessTarget
    let hostPath: String
    let systemAX = AXUIElementCreateSystemWide()

    init(_ bundle: String, pid: pid_t) throws {
        guard bundle.hasPrefix("/"), bundle.hasSuffix(".app") else { throw Failure("Supply the absolute frozen candidate .app path") }
        let contents = URL(fileURLWithPath: bundle).resolvingSymlinksInPath().appendingPathComponent("Contents").path
        app = try ProcessTarget(pid)
        guard app.executable == contents + "/MacOS/opendesk" else { throw Failure("PID is not running the specified candidate bundle") }
        hostPath = contents + "/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"
        _ = AXUIElementSetMessagingTimeout(systemAX, 0.15)
    }

    func host() throws -> ProcessTarget? {
        try app.verify()
        var pids = [pid_t](repeating: 0, count: 128)
        let size = pids.count * MemoryLayout<pid_t>.stride
        let count = pids.withUnsafeMutableBytes { proc_listchildpids(app.pid, $0.baseAddress, Int32(size)) }
        let listed = Int(count) // libproc returns the number of PIDs.
        guard listed >= 0, listed < pids.count else { throw Failure("Cannot enumerate candidate children unambiguously") }
        let matches = pids.prefix(listed).filter { (try? ProcessTarget.identity($0).0) == hostPath }
        guard matches.count <= 1 else { throw Failure("Multiple UI hosts belonging to candidate") }
        return try matches.first.map { try ProcessTarget($0) }
    }

    func windows(_ host: ProcessTarget, waiting: Bool = false) throws -> [AXUIElement] {
        try host.verify()
        var value: CFTypeRef?
        let code = AXUIElementCopyAttributeValue(host.app, kAXWindowsAttribute as CFString, &value)
        if waiting && [.cannotComplete, .attributeUnsupported, .noValue].contains(code) { return [] }
        guard code == .success, let values = value as? [AnyObject] else {
            throw Failure("Cannot verify candidate UI host window state: AX \(code.rawValue)")
        }
        let matches = values.compactMap { element($0) }.filter {
            owned($0, host.pid) && role($0) == kAXWindowRole && title($0) == "OpenDesk · 提示词快捷栏"
        }
        guard matches.count <= 1 else { throw Failure("Duplicate prompt toolbar AX windows") }
        return matches
    }

    func ready(_ host: ProcessTarget, expectedID: UInt32?) throws -> [String: Any]? {
        guard let window = try windows(host, waiting: true).first, axBool(window, kAXMinimizedAttribute) != true,
              let bounds = axFrame(window), let id = try onscreenWindow(host.pid, bounds) else { return nil }
        if let expectedID, id.uint32Value != expectedID { throw Failure("Toolbar window ID changed after return") }
        // Verify a real, enabled and exposed control without sending AXPress.
        var queue = children(window)
        var settings: [AXUIElement] = []
        var cursor = 0
        while cursor < queue.count {
            guard cursor < 2048 else { throw Failure("Toolbar accessibility tree exceeds probe limit") }
            let node = queue[cursor]
            cursor += 1
            guard owned(node, host.pid) else { continue }
            if role(node) == kAXButtonRole, [title(node), ax(node, kAXDescriptionAttribute) as? String ?? ""]
                .contains("OpenDesk · 管理提示词与导入"), !settings.contains(where: { CFEqual($0, node) }) {
                settings.append(node)
            }
            queue += children(node)
        }
        guard settings.count <= 1 else { throw Failure("Ambiguous toolbar management button") }
        guard let button = settings.first, axBool(button, kAXEnabledAttribute) == true,
              try menuActions(button).contains(kAXPressAction), let frame = axFrame(button),
              bounds.contains(CGPoint(x: frame.midX, y: frame.midY)) else { return nil }
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(systemAX, Float(frame.midX), Float(frame.midY), &hit) == .success else { return nil }
        for _ in 0..<5 {
            guard let node = hit, owned(node, host.pid) else { return nil }
            if CFEqual(node, button) {
                try host.verify()
                return ["host": host.receipt, "windowID": id, "bounds": rectJSON(bounds), "control": "management-button-enabled-pressable-hit"]
            }
            hit = element(ax(node, kAXParentAttribute))
        }
        return nil
    }
}

// Read only the two windows' identities and geometry, without reading their contents
// or issuing any input. Use this at rest, between physical actions in a test account.
func placement(_ options: Options) throws {
    guard let bundle = options.values["--bundle"],
          let executable = options.values["--target-executable"], executable.hasPrefix("/") else {
        throw Failure("Supply the candidate --bundle and an absolute --target-executable")
    }
    let probe = try ToolbarProbe(bundle, pid: options.pid("--pid"))
    let target = try ProcessTarget(options.pid("--target-pid"))
    guard target.pid != probe.app.pid,
          target.executable == URL(fileURLWithPath: executable).resolvingSymlinksInPath().path else {
        throw Failure("Target PID does not match the specified target executable")
    }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid else {
        throw Failure("The designated target PID is not frontmost; no placement sample")
    }
    guard let host = try probe.host(), target.pid != host.pid else {
        throw Failure("No distinct candidate UI host for the placement sample")
    }

    func sample(targetWindow: Bool) throws -> (CGRect, UInt32) {
        let process = targetWindow ? target : host
        try process.verify()
        let window = targetWindow ? element(ax(target.app, kAXFocusedWindowAttribute)) : try probe.windows(host).first
        guard let window, owned(window, process.pid), role(window) == kAXWindowRole,
              axBool(window, kAXMinimizedAttribute) != true, let frame = axFrame(window),
              let id = try onscreenWindow(process.pid, frame) else {
            let kind = targetWindow ? "focused target window" : "toolbar"
            throw Failure("No unique onscreen AX/CG \(kind) for PID \(process.pid)")
        }
        return (frame, id.uint32Value)
    }

    let targetFrame = try sample(targetWindow: true)
    let toolbarFrame = try sample(targetWindow: false)
    let toolbarAgain = try sample(targetWindow: false)
    let targetAgain = try sample(targetWindow: true)
    try probe.app.verify()
    try host.verify()
    try target.verify()
    guard targetFrame == targetAgain, toolbarFrame == toolbarAgain,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid else {
        throw Failure("Target or toolbar changed during the sample; no stable placement receipt")
    }
    try emit([
        "sampledAtMonotonicSeconds": ProcessInfo.processInfo.systemUptime,
        "candidate": probe.app.receipt,
        "target": ["process": target.receipt, "windowID": targetFrame.1, "bounds": rectJSON(targetFrame.0)],
        "toolbar": ["process": host.receipt, "windowID": toolbarFrame.1, "bounds": rectJSON(toolbarFrame.0)],
        "relativeToTargetOrigin": ["x": toolbarFrame.0.minX - targetFrame.0.minX, "y": toolbarFrame.0.minY - targetFrame.0.minY],
    ])
}

func measureToolbar(_ options: Options) throws {
    let cold = options.command == "measure-open"
    var receipt: [String: Any] = ["kind": cold ? "cold" : "return", "status": "failed", "phase": "preflight"]
    let now = { ProcessInfo.processInfo.systemUptime }
    let front = { NSWorkspace.shared.frontmostApplication?.processIdentifier }
    do {
        let target = try ProcessTarget(options.pid("--target-pid"))
        let probe = try ToolbarProbe(options.values["--bundle"] ?? "", pid: options.pid("--pid"))
        guard target.pid != probe.app.pid else { throw Failure("Target must be separate from OpenDesk") }
        receipt["candidate"] = probe.app.receipt
        receipt["target"] = target.receipt
        let t0: TimeInterval
        var expectedID: UInt32?
        if cold {
            let menu = NativeMenu(target: probe.app, timeout: options.timeout, pointerFallback: false)
            guard let status = try menu.status(), let root = try menu.root(status),
                  let row = try menu.matchingRow(entries["prompt-shortcuts"]!, root),
                  front() == target.pid, axBool(row, kAXEnabledAttribute) == true,
                  try menuActions(row).contains(kAXPressAction) else { throw Failure("Cold open requires an already visible native menu, enabled leaf and the exact foreground target") }
            if let host = try probe.host() {
                guard try probe.windows(host).isEmpty else { throw Failure("Toolbar already exists; cold state is not proven") }
            }
            try target.verify()
            try probe.app.verify()
            guard front() == target.pid, owned(row, probe.app.pid) else { throw Failure("Foreground or native row changed before measurement") }
            _ = AXUIElementSetMessagingTimeout(row, 0.5)
            receipt["phase"] = "native-action"
            t0 = now()
            let result = AXUIElementPerformAction(row, kAXPressAction as CFString)
            receipt["startedUptimeSeconds"] = t0
            receipt["nativeAXStatus"] = result.rawValue
            guard result == .success || result == .cannotComplete else { throw Failure("Native leaf action did not complete; no fallback input") }
        } else {
            let away = try ProcessTarget(options.pid("--away-pid"))
            guard away.pid != target.pid, away.pid != probe.app.pid, front() == away.pid,
                  let id = UInt32(options.values["--window-id"] ?? ""), id > 0,
                  let host = try probe.host() else { throw Failure("Return requires the exact away app in front, a paired UI host and the prior toolbar window ID") }
            if let window = try probe.windows(host).first, let bounds = axFrame(window),
               try onscreenWindow(host.pid, bounds) != nil { throw Failure("Toolbar still onscreen before target switch") }
            let rows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
            guard !rows.contains(where: { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == id }) else {
                throw Failure("Prior toolbar window ID still onscreen before target switch")
            }
            try away.verify()
            try target.verify()
            guard front() == away.pid else { throw Failure("Away app changed before arming") }
            expectedID = id
            receipt["phase"] = "waiting-for-manual-switch"
            receipt["away"] = away.receipt
            FileHandle.standardError.write(Data("menu-ax: armed; switch directly to the prepared target now (no input sent)\n".utf8))
            let deadline = now() + options.timeout
            var lastAway = now()
            while true {
                let beforeRead = now()
                let current = front()
                if current == target.pid { break }
                if current != away.pid || beforeRead >= deadline {
                    receipt["observedForegroundPID"] = current.map { $0 as Any } ?? NSNull()
                    receipt["lastAwayUptimeSeconds"] = lastAway
                    receipt["switchFailureUptimeSeconds"] = beforeRead
                    if current != away.pid {
                        throw Failure("Foreground left the expected away app without reaching the target")
                    }
                    throw Failure("Target switch timed out with the expected away app still foreground")
                }
                lastAway = beforeRead
                Thread.sleep(forTimeInterval: 0.01)
            }
            // The activation lies between the last away read and first target read.
            // Use the earlier edge so polling never makes the sample faster.
            t0 = lastAway
            receipt["startedUptimeSeconds"] = t0
            receipt["targetObservedUptimeSeconds"] = now()
        }
        receipt["phase"] = "waiting-for-visible-interactive-toolbar"
        var ready: [String: Any]?
        repeat {
            try target.verify()
            guard front() == target.pid else { throw Failure("Exact target stopped being foreground") }
            if let host = try probe.host(), let observation = try probe.ready(host, expectedID: expectedID) {
                try target.verify()
                guard front() == target.pid else { throw Failure("Exact target changed during readiness check") }
                ready = observation
                break
            }
            Thread.sleep(forTimeInterval: 0.01)
        } while now() - t0 < options.timeout
        let end = now()
        guard let ready, end - t0 <= options.timeout else { throw Failure("No visible, hit-testable, enabled toolbar before timeout") }
        receipt["status"] = "ready"
        receipt["phase"] = "verified"
        receipt["readyUptimeSeconds"] = end
        receipt["elapsedMs"] = (end - t0) * 1000
        receipt["toolbar"] = ready
    } catch {
        receipt["reason"] = String(describing: error)
        try emit(receipt)
        exit(1)
    }
    try emit(receipt)
}

func run(_ options: Options) throws {
    if ["--help", "-h"].contains(options.command) { print(usage); return }
    if options.command == "select" {
        guard let name = options.values["--item"], entries[name] != nil else { throw Failure("Unknown or missing --item. \(usage)") }
    }
    if ["list", "select", "dismiss"].contains(options.command) { _ = try options.pid("--pid") }
    if options.command == "manager" { _ = try options.pid("--ui-host-pid") }
    // AXIsProcessTrusted does not show a system prompt or change settings.
    let trusted = AXIsProcessTrusted()
    if options.command == "preflight" {
        try emit(["accessibilityTrusted": trusted])
        if !trusted { exit(3) }
        return
    }
    guard trusted else { throw Failure("Accessibility trust unavailable for this caller; no input sent") }
    if options.command == "manager" { try manager(options); return }
    if options.command == "placement" { try placement(options); return }
    if ["measure-open", "measure-return"].contains(options.command) { try measureToolbar(options); return }
    let target = try ProcessTarget(options.pid("--pid"))
    let menu = NativeMenu(target: target, timeout: options.timeout, pointerFallback: options.flags.contains("--allow-pointer-fallback"))
    if options.command == "dismiss" {
        guard let status = try poll(options.timeout, { try menu.status() }) else {
            throw Failure("Could not read the target status item to verify dismissal")
        }
        guard let root = try menu.root(status) else {
            try emit(["target": target.receipt, "dismissed": false, "alreadyClosed": true]); return
        }
        try target.verify()
        if try menuActions(root).contains(kAXCancelAction) {
            _ = AXUIElementSetMessagingTimeout(root, 0.5)
            let result = AXUIElementPerformAction(root, kAXCancelAction as CFString)
            if result == .actionUnsupported { try menu.key(53) } // Escape
            else if result != .success && result != .cannotComplete { throw Failure("AXCancel failed: AX \(result.rawValue)") }
        } else { try menu.key(53) }
        guard try menu.waitUntilClosed() else {
            throw Failure("Menu did not close after dismissal request")
        }
        try emit(["target": target.receipt, "dismissed": true]); return
    }
    let (status, root, opening) = try menu.open()
    if options.command == "list" {
        var output: [String: Any] = ["target": target.receipt, "opening": opening, "statusRole": role(status), "root": menu.snapshot(root)]
        if !options.flags.contains("--root-only"), let tools = try menu.matchingRow(toolsLabels, root) {
            let name = title(tools)
            let (sub, method) = try menu.openSubmenu(tools, root: root)
            output["tools"] = ["title": name, "opening": method, "items": menu.snapshot(sub)]
        }
        try target.verify()
        try emit(output); return
    }
    let name = options.values["--item"]!
    let labels = entries[name]!
    let active = root
    var path: [String] = []
    let keyboard = options.flags.contains("--keyboard")
    guard let row = try menu.matchingRow(labels, active) else { throw Failure("\(labels.zh) / \(labels.en) is absent in the visible menu") }
    guard axBool(row, kAXEnabledAttribute) != false else { throw Failure("\(title(row)) is disabled") }
    path.append(title(row))
    let invocation: String
    if keyboard {
        try menu.navigate(row, in: active)
        guard let selected = menu.focusedRow(active), CFEqual(selected, row) else { throw Failure("Selected row changed before Return") }
        try menu.key(36) // Return
        invocation = "PID-directed-keyboard"
    } else {
        try target.verify()
        guard try menuActions(row).contains(kAXPressAction) else { throw Failure("AXPress unavailable for \(title(row)); refusing to click a leaf by point") }
        _ = AXUIElementSetMessagingTimeout(row, 0.5)
        let result = AXUIElementPerformAction(row, kAXPressAction as CFString)
        guard result == .success || result == .cannotComplete else { throw Failure("Leaf AXPress failed: AX \(result.rawValue)") }
        invocation = "AXPress:\(result.rawValue)"
    }
    if name == "quit" {
        let stopped = poll(options.timeout) { () -> Bool? in
            ((try? ProcessTarget.identity(target.pid).1) != target.incarnation) ? true : nil
        } ?? false
        try emit(["target": target.receipt, "path": path, "opening": opening, "invocation": invocation, "processExited": stopped])
        guard stopped else { throw Failure("Quit was invoked but the process did not exit within the observation period") }
        return
    }
    guard try menu.waitUntilClosed() else {
        throw Failure("Could not prove menu closure after \(invocation); selection outcome is unknown")
    }
    try target.verify()
    try emit(["target": target.receipt, "path": path, "opening": opening, "invocation": invocation, "menuClosed": true])
}

do {
    try run(Options(Array(CommandLine.arguments.dropFirst())))
} catch {
    FileHandle.standardError.write(Data("menu-ax: \(error)\n".utf8))
    exit(1)
}
