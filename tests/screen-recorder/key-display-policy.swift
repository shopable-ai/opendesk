import Carbon
import CoreGraphics
import Foundation

@main
struct KeyDisplayPolicyTest {
    static func main() throws {
        let modifiers: [CGEventFlags] = [.maskCommand, .maskControl, .maskShift, .maskAlternate,
                                        .maskSecondaryFn, .maskAlphaShift, .maskHelp, .maskNumericPad]
        for code in 0...255 {
            for combination in 0..<(1 << modifiers.count) {
                let flags = modifiers.enumerated().reduce(CGEventFlags()) { result, item in
                    combination & (1 << item.offset) == 0 ? result : result.union(item.element)
                }
                let expected: ApprovedRecordingShortcut? = switch (code, flags) {
                case (kVK_ANSI_S, .maskCommand): .save
                case (kVK_ANSI_Z, .maskControl): .undo
                default: nil
                }
                var reads = 0
                let actual = ApprovedRecordingShortcut.match(flags: flags) { reads += 1; return Int64(code) }
                precondition(actual == expected)
                precondition(reads == (flags == .maskCommand || flags == .maskControl ? 1 : 0))
                precondition(ApprovedRecordingShortcut.match(flags: flags) { nil } == nil)
            }
        }

        let directory = try Session.create()
        let session = try Session(directory)
        defer { try? session.cleanup() }
        let observer = try Session(directory)
        func expect(_ phase: SessionState.Phase) throws {
            let actual = try observer.keyDisplayPhase()
            precondition(actual == phase)
        }
        try expect(.pending)
        try session.claim()
        try session.update(.recording)
        try expect(.recording)
        try session.requestPaused(true)
        try expect(.paused)
        try session.update(.paused)
        try session.requestPaused(false)
        try expect(.paused)
        try session.update(.recording)
        try expect(.recording)
        try session.requestStop()
        try expect(.stopping)
        try session.update(.stopped)
        print("Approved-shortcut allowlist and recording phase policy passed")
    }
}
