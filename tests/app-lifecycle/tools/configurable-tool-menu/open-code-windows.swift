// Window-only controls for a throwaway OpenCode desktop instance. No draft input.
import AppKit
import ApplicationServices
import Darwin

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(2)
}
func attr(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
    var raw: CFTypeRef?
    return AXUIElementCopyAttributeValue(node, name as CFString, &raw) == .success ? raw : nil
}
func ax(_ raw: CFTypeRef?) -> AXUIElement? {
    guard let raw, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
    return (raw as! AXUIElement)
}
func owner(_ node: AXUIElement) -> Int32 {
    var pid: pid_t = 0
    AXUIElementGetPid(node, &pid)
    return pid
}
func frame(_ node: AXUIElement) -> CGRect? {
    guard let p = attr(node, kAXPositionAttribute), let s = attr(node, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &point), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: point, size: size)
}
func waitFor(_ check: () -> Bool) -> Bool {
    let until = ProcessInfo.processInfo.systemUptime + 4
    repeat {
        if check() { return true }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.08))
    } while ProcessInfo.processInfo.systemUptime < until
    return false
}
let args = Array(CommandLine.arguments.dropFirst())
let path = "/Applications/OpenCode.app/Contents/MacOS/OpenCode"
func startTime(_ pid: Int32) -> UInt64? {
    var info = proc_bsdinfo()
    let size = MemoryLayout<proc_bsdinfo>.size
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(size)) == size else { return nil }
    return info.pbi_start_tvsec
}
guard args.count >= 3, let pid = Int32(args[0]), pid > 1, let epoch = UInt64(args[1]),
      let app = NSRunningApplication(processIdentifier: pid), app.executableURL?.path == path,
      app.bundleIdentifier == "ai.opencode.desktop", startTime(pid) == epoch,
      AXIsProcessTrusted() else {
    fail("Usage: open-code-windows PID LAUNCH_EPOCH snapshot|activate|away|new|raise ID|move ID X Y|resize ID W H")
}
let root = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(root, 0.5)
func front() -> pid_t { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
func focused(_ node: AXUIElement) -> Bool {
    ax(attr(root, kAXFocusedWindowAttribute)).map { CFEqual($0, node) } == true
}
func children(_ node: AXUIElement) -> [AXUIElement] {
    (attr(node, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { owner($0) == pid }
}
func windows() -> [(UInt32, CGRect, AXUIElement)] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let candidates = (attr(root, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter { owner($0) == pid }
    return list.compactMap { row in
        guard row[kCGWindowOwnerPID as String] as? Int32 == pid, row[kCGWindowLayer as String] as? Int == 0,
              let id = row[kCGWindowNumber as String] as? UInt32,
              let raw = row[kCGWindowBounds as String] as? NSDictionary,
              let box = CGRect(dictionaryRepresentation: raw) else { return nil }
        let matches = candidates.filter { node in
            guard let f = frame(node) else { return false }
            return abs(f.minX-box.minX) <= 2 && abs(f.minY-box.minY) <= 2 && abs(f.width-box.width) <= 2 && abs(f.height-box.height) <= 2
        }
        guard matches.count == 1 else { return nil }
        return (id, box, matches[0])
    }
}
func perform(_ node: AXUIElement, _ name: String) {
    guard front() == pid, !app.isTerminated, owner(node) == pid else { fail("Foreground or owner changed before AX action") }
    let status = AXUIElementPerformAction(node, name as CFString)
    guard status == .success else { fail("AX action \(name) returned \(status.rawValue); inspect before any retry") }
}
let command = args[2]
switch command {
case "snapshot" where args.count == 3:
    break
case "activate" where args.count == 3:
    guard !app.isTerminated, app.activate(options: []), waitFor({ front() == pid }) else { fail("OpenCode activation was not observed") }
case "away" where args.count == 3:
    let finders = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder")
    guard front() == pid, finders.count == 1, let finder = finders.first,
          finder.executableURL?.path == "/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder",
          finder.activate(options: []), waitFor({ front() == finder.processIdentifier }) else { fail("Finder activation was not observed") }
case "new" where args.count == 3:
    let before = Set(windows().map { $0.0 })
    guard before.count == 1, front() == pid, let menu = ax(attr(root, kAXMenuBarAttribute)) else { fail("Need one foreground OpenCode window") }
    let file = children(menu).filter { ["File", "文件"].contains(attr($0, kAXTitleAttribute) as? String ?? "") }
    guard file.count == 1 else { fail("No unique File menu") }
    let hits = children(file[0]).flatMap(children).filter {
        ["New Window", "新建窗口"].contains(attr($0, kAXTitleAttribute) as? String ?? "") && attr($0, kAXEnabledAttribute) as? Bool == true
    }
    guard hits.count == 1 else { fail("No unique enabled File → New Window") }
    perform(hits[0], kAXPressAction)
    guard waitFor({ front() == pid && Set(windows().map { $0.0 }).subtracting(before).count == 1 }) else { fail("No distinct new onscreen window; inspect the native result") }
case "raise", "move", "resize":
    guard front() == pid, args.count == (command == "raise" ? 4 : 6), let id = UInt32(args[3]),
          let match = windows().first(where: { $0.0 == id }) else { fail("No exact foreground OpenCode window") }
    if command == "raise" {
        perform(match.2, kAXRaiseAction)
        guard waitFor({ front() == pid && focused(match.2) }) else { fail("Requested window did not become focused") }
    } else {
        guard let x = Double(args[4]), let y = Double(args[5]), x.isFinite, y.isFinite,
              abs(x) <= 5000, abs(y) <= 5000, focused(match.2), !app.isTerminated else { fail("Invalid frame update or focus changed") }
        let key: String
        let replacement: AXValue?
        if command == "move" {
            var point = CGPoint(x: x, y: y)
            key = kAXPositionAttribute
            replacement = AXValueCreate(.cgPoint, &point)
        } else {
            guard x >= 500, y >= 400 else { fail("Requested size is too small") }
            var size = CGSize(width: x, height: y)
            key = kAXSizeAttribute
            replacement = AXValueCreate(.cgSize, &size)
        }
        guard let replacement else { fail("Invalid AX value") }
        let status = AXUIElementSetAttributeValue(match.2, key as CFString, replacement)
        guard status == .success else { fail("AX frame update returned \(status.rawValue); inspect before any retry") }
        Thread.sleep(forTimeInterval: 0.25)
    }
default:
    fail("Unsupported command")
}
let rows = windows().map { id, box, node -> [String: Any] in
    ["id": id, "focused": focused(node), "frame": [box.minX, box.minY, box.width, box.height]]
}
let result: [String: Any] = ["pid": pid, "frontPID": front(), "windows": rows,
    "clipboardChangeCount": NSPasteboard.general.changeCount, "uptime": ProcessInfo.processInfo.systemUptime]
let json = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
print(String(decoding: json, as: UTF8.self))
