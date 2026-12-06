// Read-only WindowServer evidence, scoped to the signed UI host of one run.
import CoreGraphics
import Darwin
import Foundation

func process(_ pid: Int32, executable: String) -> [String: Any]? {
    var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    guard proc_pidpath(pid, &path, UInt32(path.count)) > 0,
          String(cString: path) == executable else { return nil }
    var info = proc_bsdinfo()
    let size = MemoryLayout<proc_bsdinfo>.size
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(size)) == size else { return nil }
    return ["pid": pid, "parentPid": Int(info.pbi_ppid), "executable": executable,
            "startSeconds": info.pbi_start_tvsec, "startMicroseconds": info.pbi_start_tvusec]
}

let args = CommandLine.arguments
guard args.count >= 4, let mainPid = Int32(args[1]),
      let main = process(mainPid, executable: args[2]) else {
    FileHandle.standardError.write(Data("Could not identify the owned Runtime.\n".utf8))
    exit(2)
}
let hosts = args.dropFirst(4).compactMap { candidate -> [String: Any]? in
    guard let pid = Int32(candidate), let host = process(pid, executable: args[3]),
          host["parentPid"] as? Int == Int(mainPid) else { return nil }
    return host
}
let screenCapture = CGPreflightScreenCaptureAccess()
let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    as? [[String: Any]] ?? []
var windows: [[String: Any]] = []
if hosts.count == 1, let pid = hosts[0]["pid"] as? Int32 {
    windows = rows.compactMap { row in
        guard row[kCGWindowOwnerPID as String] as? Int32 == pid,
              row[kCGWindowLayer as String] as? Int == 0,
              let id = row[kCGWindowNumber as String] as? UInt32,
              let bounds = row[kCGWindowBounds as String] as? [String: Double] else { return nil }
        return ["id": id, "bounds": bounds, "title": row[kCGWindowName as String] as? String ?? ""]
    }
}
let evidence: [String: Any] = ["runtime": main, "hosts": hosts, "windows": windows,
                               "screenCaptureGranted": screenCapture]
let data = try JSONSerialization.data(withJSONObject: evidence, options: [.sortedKeys])
print(String(decoding: data, as: UTF8.self))
