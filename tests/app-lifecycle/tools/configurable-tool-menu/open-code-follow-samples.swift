// Read only a leased OpenCode trial's draft classification or window timeline.
import AppKit
import ApplicationServices
import Darwin

func stop(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(2)
}
func attr(_ e: AXUIElement, _ key: String) -> CFTypeRef? {
    var raw: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, key as CFString, &raw) == .success ? raw : nil
}
func owner(_ e: AXUIElement) -> pid_t {
    var pid: pid_t = 0
    AXUIElementGetPid(e, &pid)
    return pid
}
func frame(_ e: AXUIElement) -> CGRect? {
    guard let p = attr(e, kAXPositionAttribute), let s = attr(e, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &point), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: point, size: size)
}
func birth(_ pid: pid_t) -> UInt64? {
    var info = proc_bsdinfo()
    let size = MemoryLayout<proc_bsdinfo>.size
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(size)) == size else { return nil }
    return info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
}
func front() -> pid_t { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
func uptime() -> TimeInterval { ProcessInfo.processInfo.systemUptime }
func emit(_ value: [String: Any]) throws {
    let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    FileHandle.standardOutput.write(data + Data([10]))
}
struct WindowRow {
    let id: UInt32
    let pid: pid_t
    let layer: Int
    let frame: CGRect
    var json: [String: Any] { ["id":id, "frame":[frame.minX, frame.minY, frame.width, frame.height]] }
}
func onscreen(_ pids: Set<pid_t>) -> [WindowRow]? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    return rows.compactMap { row in
        guard let pid = row[kCGWindowOwnerPID as String] as? pid_t, pids.contains(pid),
              let id = row[kCGWindowNumber as String] as? UInt32,
              let layer = row[kCGWindowLayer as String] as? Int,
              let dict = row[kCGWindowBounds as String] as? NSDictionary,
              let box = CGRect(dictionaryRepresentation: dict) else { return nil }
        return WindowRow(id: id, pid: pid, layer: layer, frame: box)
    }
}
func read(_ url: URL) -> String? {
    try? String(contentsOf: url, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
}
func run() throws {
    let a = Array(CommandLine.arguments.dropFirst())
    guard a.count == 4 || a.count == 10, let pid = pid_t(a[2]), pid > 1, let second = UInt64(a[3]) else {
        stop("usage: draft RUN PID LAUNCH_EPOCH | trace RUN PID LAUNCH_EPOCH HOST HOST_EXEC BAR_ID HOST_BIRTH_US SECONDS LABEL")
    }
    let run = URL(fileURLWithPath: a[1], isDirectory: true).resolvingSymlinksInPath()
    func ownsLease() -> Bool {
        read(run.deletingLastPathComponent().appendingPathComponent(".desktop-input-active/owner.txt")) == run.path
    }
    guard ownsLease(), read(run.appendingPathComponent("live-editor/pid.txt")) == a[2],
          FileManager.default.fileExists(atPath: run.appendingPathComponent("live-editor/ready").path),
          let target = NSRunningApplication(processIdentifier: pid), target.bundleIdentifier == "ai.opencode.desktop",
          target.executableURL?.path == "/Applications/OpenCode.app/Contents/MacOS/OpenCode",
          let start = birth(pid), start / 1_000_000 == second, AXIsProcessTrusted() else { stop("owned OpenCode/lease/AX preflight failed") }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.15)
    func focused() -> AXUIElement? {
        guard let raw = attr(app, kAXFocusedWindowAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        return (raw as! AXUIElement)
    }
    func targetRow(_ w: AXUIElement, _ rows: [WindowRow]) -> WindowRow? {
        guard owner(w) == pid, let box = frame(w) else { return nil }
        let hits = rows.filter { row in
            row.pid == pid && row.layer == 0 && zip([row.frame.minX,row.frame.minY,row.frame.width,row.frame.height],
                [box.minX,box.minY,box.width,box.height]).allSatisfy { abs($0 - $1) <= 1 }
        }
        return hits.count == 1 ? hits[0] : nil
    }
    if a[0] == "draft" && a.count == 4 {
        guard front() == pid, let w = focused(), let rows = onscreen([pid]),
              let row = targetRow(w, rows) else { stop("no unique focused OpenCode window") }
        var stack = [w], editors: [AXUIElement] = [], visited = 0
        while let e = stack.popLast() {
            visited += 1
            guard visited <= 1000, owner(e) == pid else { stop("AX traversal or ownership check failed") }
            if attr(e, kAXRoleAttribute) as? String == kAXTextAreaRole, (frame(e)?.width ?? 0) > 50 { editors.append(e) }
            stack.append(contentsOf: attr(e, kAXChildrenAttribute) as? [AXUIElement] ?? [])
        }
        guard editors.count == 1, let value = attr(editors[0], kAXValueAttribute) as? String,
              focused().map({ CFEqual($0, w) }) == true, front() == pid,
              birth(pid) == start, ownsLease() else { stop("no stable unique OpenCode composer") }
        let fixture = "OpenDesk UI check: draft only 7642"
        let status = value.isEmpty || value == "\u{200B}" ? "blank" : value.utf8.elementsEqual(fixture.utf8) ? "exact-fixture" : "unrecognized"
        try emit(["targetPID":pid,"targetBirthUs":start,"window":row.json,"draftStatus":status,
                  "draftLengthUTF16":value.utf16.count,"pasteboardChangeCount":NSPasteboard.general.changeCount,"uptime":uptime()])
        return
    }
    guard a[0] == "trace", a.count == 10, let host = pid_t(a[4]), host > 1, host != pid,
          let bar = UInt32(a[6]), bar > 0, let hostStart = UInt64(a[7]), birth(host) == hostStart,
          a[5].hasSuffix("/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host"),
          NSRunningApplication(processIdentifier: host)?.executableURL?.path == a[5],
          let seconds = Double(a[8]), (0.5...8).contains(seconds) else { stop("invalid toolbar or trace parameters") }
    let deadline = uptime() + seconds
    repeat {
        guard ownsLease(), birth(pid) == start, birth(host) == hostStart else { stop("lease or process identity changed") }
        let t0 = uptime(), active = front()
        let w = active == pid ? focused() : nil
        let rows = onscreen([pid, host])
        let sample = w.flatMap { window in rows.flatMap { targetRow(window, $0) } }
        let same = w.map { window in focused().map { CFEqual(window, $0) } == true } ?? false
        let stableFront = active == front()
        let toolbar = rows?.first { $0.pid == host && $0.id == bar }
        try emit(["label":a[9],"t0":t0,"t1":uptime(),"frontPID":active,"frontStable":stableFront,
            "focusedAXStable":same,"cgReadable":rows != nil,"toolbar":toolbar?.json as Any? ?? NSNull(),
            "target":stableFront && same ? sample?.json as Any? ?? NSNull() : NSNull()])
        // Allow NSWorkspace to deliver foreground-application changes to this process.
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.032))
    } while uptime() < deadline
}
do { try run() } catch { stop(String(describing: error)) }
