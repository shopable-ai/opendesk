// PID-scoped AX probe for the signed product's native Manage Apps window.
import AppKit
import ApplicationServices
import Darwin
import Foundation

struct Stop: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

struct ProcessIdentity: Equatable {
    let pid: pid_t
    let parent: pid_t
    let birth: String
    let executable: String

    init(_ pid: pid_t) throws {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
              info.pbi_uid == geteuid(), info.pbi_status != 5,
              proc_pidpath(pid, &path, UInt32(path.count)) > 0 else {
            throw Stop("No live process for the supplied PID and user")
        }
        self.pid = pid
        parent = pid_t(info.pbi_ppid)
        birth = "\(info.pbi_start_tvsec):\(info.pbi_start_tvusec)"
        executable = String(cString: path)
    }

    var evidence: [String: Any] {
        ["pid": pid, "parent": parent, "birth": birth, "executable": executable, "uid": geteuid()]
    }
}

func attr(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success ? value : nil
}

func rect(_ element: AXUIElement) -> CGRect? {
    guard let position = attr(element, "AXPosition"), let size = attr(element, "AXSize"),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero, dimensions = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
          AXValueGetValue(size as! AXValue, .cgSize, &dimensions), dimensions.width > 0, dimensions.height > 0 else { return nil }
    return CGRect(origin: origin, size: dimensions)
}

func emit(_ payload: [String: Any]) throws {
    let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
}

func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    guard args.count >= 2, let pid = pid_t(args[1]), pid > 1 else { throw Stop("Expected mode and PID") }
    let identity = try ProcessIdentity(pid)
    if args.count == 2 && args[0] == "identity" { return try emit(identity.evidence) }
    guard args.count == 6, ["plan", "press", "status"].contains(args[0]),
          identity.executable == args[2], identity.birth == args[3], AXIsProcessTrusted() else {
        throw Stop("Expected mode, owned PID, executable, birth, exact window title and exact AX text")
    }
    func owns(_ node: AXUIElement) -> Bool {
        var owner: pid_t = 0
        return AXUIElementGetPid(node, &owner) == .success && owner == pid
    }
    let app = AXUIElementCreateApplication(pid)
    _ = AXUIElementSetMessagingTimeout(app, 0.7)
    let windows = (attr(app, "AXWindows") as? [AXUIElement] ?? []).filter {
        owns($0) && attr($0, "AXTitle") as? String == args[4]
    }
    guard windows.count == 1, let window = windows.first, let frame = rect(window) else {
        throw Stop("Expected one visible Manage Apps window")
    }
    var remaining = 512
    var matches: [AXUIElement] = []
    func scan(_ node: AXUIElement, depth: Int) throws {
        guard depth <= 24, remaining > 0 else { throw Stop("AX traversal limit exceeded") }
        remaining -= 1
        let keys = ["AXTitle", "AXDescription", "AXLabel", "AXValue"]
        let role = attr(node, "AXRole") as? String
        // WKWebView controls can be exported by WebContent. Scope them to the
        // live, PID-owned native window from which their AX references came.
        if (args[0] == "status" || role == "AXButton"),
           keys.contains(where: { attr(node, $0) as? String == args[5] }),
           let bounds = rect(node), frame.contains(bounds),
           attr(node, "AXHidden") as? Bool != true, !matches.contains(where: { CFEqual($0, node) }) {
            matches.append(node)
        }
        for child in attr(node, "AXChildren") as? [AXUIElement] ?? [] { try scan(child, depth: depth + 1) }
    }
    try scan(window, depth: 0)
    guard matches.count == 1, let control = matches.first else {
        throw Stop("Expected exactly one visible AX match for \(args[5]); found \(matches.count)")
    }
    var receipt = identity.evidence
    receipt["title"] = args[4]
    receipt["text"] = args[5]
    receipt["bounds"] = ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
    if args[0] != "status" {
        var actions: CFArray?
        guard attr(control, "AXEnabled") as? Bool == true,
              AXUIElementCopyActionNames(control, &actions) == .success,
              (actions as? [String] ?? []).contains("AXPress") else { throw Stop("AX button cannot be pressed") }
    }
    if args[0] == "press" {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
            guard let product = NSRunningApplication(processIdentifier: pid) else { throw Stop("Product is unavailable") }
            _ = product.activate(options: [.activateIgnoringOtherApps])
            _ = AXUIElementPerformAction(window, "AXRaise" as CFString)
            for _ in 0..<20 {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
        }
        guard try ProcessIdentity(pid) == identity, owns(window),
              let focused = attr(app, "AXFocusedWindow"), CFEqual(window, focused),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
            throw Stop("Product lost focus or process identity before AXPress")
        }
        let status = AXUIElementPerformAction(control, "AXPress" as CFString)
        receipt["actionAttempted"] = true
        receipt["axError"] = status.rawValue
        try emit(receipt)
        guard status == .success || status == .cannotComplete else { throw Stop("Manage Apps AXPress failed") }
    } else {
        try emit(receipt)
    }
}

do { try run() }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
