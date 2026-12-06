// WindowServer and process identities for a single test-owned Runtime tree.
import AppKit
import CoreGraphics
import Darwin
import Foundation

let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 2, let root = Int32(args[0]), root > 1 else { exit(2) }
var processes: [[String: Any]] = []
var owned = Set<Int32>()
func inspect(_ pid: Int32) {
    guard owned.insert(pid).inserted else { return }
    var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    guard proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return }
    let executable = String(cString: path)
    if pid == root && executable != args[1] { exit(3) }
    processes.append(["pid": pid, "executable": executable])
    let capacity = max(0, Int(proc_listchildpids(pid, nil, 0))) + 32
    var children = [Int32](repeating: 0, count: capacity)
    let count = proc_listchildpids(pid, &children, Int32(capacity * MemoryLayout<Int32>.size))
    for child in children.prefix(max(0, Int(count))) where child > 1 { inspect(child) }
}
inspect(root)
guard !processes.isEmpty, let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { exit(4) }
let windows = rows.filter { owned.contains($0[kCGWindowOwnerPID as String] as? Int32 ?? -1) }
func atLayer(_ layer: Int) -> [[String: Any]] {
    windows.filter { ($0[kCGWindowLayer as String] as? Int) == layer }.map {
        ["id": $0[kCGWindowNumber as String]!, "owner": $0[kCGWindowOwnerPID as String]!]
    }
}
let result: [String: Any] = ["processes": processes, "windows": atLayer(0),
    "dialogs": atLayer(Int(CGWindowLevelForKey(.modalPanelWindow))),
    "frontmost": NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0]
let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
print(String(decoding: data, as: UTF8.self))
