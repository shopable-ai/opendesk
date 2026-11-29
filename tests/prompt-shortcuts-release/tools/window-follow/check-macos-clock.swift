// Headless clock compatibility check. No WindowServer, AX, event tap or desktop input.
import Darwin
import Foundation

let iterations = 10_000
let nsPerSecond = 1_000_000_000.0
let epsilonNs = 1.0 // Double conversion of current host uptime may round by a fraction of a nanosecond.
var maxBracketNs: UInt64 = 0
var outside = 0
var nonMonotonic = 0
var previous: UInt64 = 0
for _ in 0..<iterations {
    let start = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
    let uptimeNs = ProcessInfo.processInfo.systemUptime * nsPerSecond
    let end = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
    guard start > 0, end >= start, uptimeNs.isFinite else {
        FileHandle.standardError.write(Data("clock read was invalid".utf8))
        exit(2)
    }
    if start < previous { nonMonotonic += 1 }
    previous = end
    maxBracketNs = max(maxBracketNs, end - start)
    if uptimeNs < Double(start) - epsilonNs || uptimeNs > Double(end) + epsilonNs { outside += 1 }
}
let result: [String: Any] = [
    "mode": "headless-clock-check",
    "iterations": iterations,
    "reference": "ProcessInfo.systemUptime",
    "nativeClock": "CLOCK_UPTIME_RAW",
    "bracketToleranceNs": epsilonNs,
    "maxBracketNs": maxBracketNs,
    "outsideBracket": outside,
    "nonMonotonic": nonMonotonic
]
let output = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
FileHandle.standardOutput.write(output + Data([10]))
exit(outside == 0 && nonMonotonic == 0 ? 0 : 1)
