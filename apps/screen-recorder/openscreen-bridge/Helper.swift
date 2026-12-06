import CoreFoundation
import Darwin
import Foundation

final class Interruption: @unchecked Sendable {
    private let lock = NSLock()
    private var received = false
    private var sources: [DispatchSourceSignal] = []

    init() {
        for number in [SIGINT, SIGTERM, SIGHUP] {
            // A caught disposition resets at exec, allowing the helper to receive group signals.
            signal(number) { _ in }
            let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
            source.setEventHandler { [weak self] in
                guard let self else { return }
                self.lock.withLock { self.received = true }
            }
            source.activate()
            sources.append(source)
        }
        signal(SIGPIPE, SIG_IGN)
    }

    var requested: Bool { lock.withLock { received } }
}

private func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

private func integer(_ value: Any?) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
    return number as? Int
}

private func helperError(_ event: [String: Any]) -> BridgeError {
    let code = (event["code"] as? String) ?? "error"
    let message = (event["message"] as? String) ?? "OpenScreen reported a failure."
    return BridgeError("OpenScreen \(code.prefix(100)): \(message.prefix(600))")
}

struct CaptureDisplayGeometry: Codable, Equatable {
    let x: Int
    let y: Int
    let width: Int
    let height: Int
    let pixelWidth: Int
    let pixelHeight: Int
    let scale: Double
}

struct CaptureRegion: Encodable {
    let displayId: UInt32
    let x: Int
    let y: Int
    let width: Int
    let height: Int
    let displayGeometry: CaptureDisplayGeometry

    func isConfirmed(by event: [String: Any]) -> Bool {
        guard let geometry = event["displayGeometry"] as? [String: Any],
              let encoded = try? JSONSerialization.data(withJSONObject: geometry),
              let decoded = try? JSONDecoder().decode(CaptureDisplayGeometry.self, from: encoded),
              decoded == displayGeometry else { return false }
        return integer(event["displayId"]) == Int(displayId) && integer(event["x"]) == x && integer(event["y"]) == y &&
            integer(event["width"]) == width && integer(event["height"]) == height
    }
}

struct CaptureSummary {
    let width: Int
    let height: Int
    let confirmedExcludedWindowIds: [UInt32]
    let confirmedRegion: CaptureRegion?
    let cameraPiPVersion: Int?
    var cameraShape: String?
    let watermarkVersion: Int?
    let cameraWatermarkVersion: Int?
    var droppedFrames = 0
    var stopReason: StopReason?
}

struct CameraPiPStatus: Codable {
    struct Device: Codable { let id: String; let label: String }
    let cameraPiPVersion: Int
    let authorization: String
    let devices: [Device]
    let cameraShapes: [String]?
}

struct Helper {
    let path: String
    let interruption: Interruption

    // Foundation starts Process children in their own group. Join the owner's group
    // before exec so OpenDesk can tear down both processes even on SIGKILL.
    static func execInOwnerGroup(owner: pid_t, path: String, argument: String) throws -> Never {
        guard owner > 1, getppid() == owner else { throw BridgeError("Helper owner exited.") }
        let group = getpgid(owner)
        guard group > 0, setpgid(0, group) == 0 else { throw systemError("Join recording process group") }
        guard getppid() == owner else { throw BridgeError("Helper owner exited.") }
        let args = [strdup(path), strdup(argument), nil]
        defer { for arg in args { free(arg) } }
        guard args[0] != nil, args[1] != nil else { throw systemError("Prepare helper arguments") }
        _ = args.withUnsafeBufferPointer { execv(path, $0.baseAddress!) }
        throw systemError("Launch OpenScreen helper")
    }

    func screenAccessStatus() throws -> (granted: Bool, guardedRegionVersion: Int?, watermarkVersion: Int?, cameraWatermarkVersion: Int?) {
        var granted: Bool?
        var guardedRegionVersion: Int?
        var watermarkVersion: Int?
        var cameraWatermarkVersion: Int?
        let deadline = now() + 10
        try run("--screen-access-status", deadline: {
            guard !interruption.requested else { throw BridgeError("Recording bridge interrupted.") }
            return deadline
        }, event: { event, kind in
            if kind == "error" { throw helperError(event) }
            guard kind == "screen-access", granted == nil, let value = event["granted"] as? NSNumber,
                  CFGetTypeID(value) == CFBooleanGetTypeID() else {
                throw BridgeError("Invalid OpenScreen screen-access response.")
            }
            granted = value.boolValue
            guardedRegionVersion = integer(event["guardedRegionVersion"])
            watermarkVersion = integer(event["watermarkVersion"])
            cameraWatermarkVersion = integer(event["cameraWatermarkVersion"])
        })
        guard let granted else { throw BridgeError("Missing OpenScreen screen-access response.") }
        return (granted, guardedRegionVersion, watermarkVersion, cameraWatermarkVersion)
    }

    func preflight(requiresGuardedRegion: Bool, watermark: Bool, cameraPiP: Bool) throws {
        let status = try screenAccessStatus()
        guard status.granted else { throw BridgeError("OpenScreen screen capture permission is unavailable.") }
        guard !requiresGuardedRegion || status.guardedRegionVersion == 1 else {
            throw BridgeError("OPENSCREEN_REGION_HELPER_UNAVAILABLE")
        }
        if watermark, status.watermarkVersion != 1 { throw BridgeError("OPENSCREEN_WATERMARK_HELPER_UNAVAILABLE") }
        if watermark && cameraPiP, status.cameraWatermarkVersion != 1 {
            throw BridgeError("OPENSCREEN_CAMERA_WATERMARK_HELPER_UNAVAILABLE")
        }
    }

    func cameraPiPStatus(requestAccess: Bool = false) throws -> CameraPiPStatus {
        var result: CameraPiPStatus?
        let deadline = now() + (requestAccess ? 90 : 4)
        try run(requestAccess ? "--request-camera-access" : "--camera-status", deadline: {
            guard !interruption.requested else { throw BridgeError("Recording bridge interrupted.") }
            return deadline
        }, event: { event, kind in
            if kind == "error" { throw helperError(event) }
            guard kind == "camera-status", result == nil,
                  let status = try? JSONDecoder().decode(CameraPiPStatus.self, from: JSONSerialization.data(withJSONObject: event)),
                  status.cameraPiPVersion == 1,
                  ["authorized", "not-determined", "denied", "restricted"].contains(status.authorization),
                  status.cameraShapes.map({ shapes in
                      !shapes.isEmpty && Set(shapes).isSubset(of: ["circle", "rectangle"]) && Set(shapes).count == shapes.count
                  }) ?? true else {
                throw BridgeError("CAMERA_PIP_HELPER_UNAVAILABLE")
            }
            result = status
        })
        guard let result else { throw BridgeError("CAMERA_PIP_HELPER_UNAVAILABLE") }
        return result
    }

    func record(_ request: String, session: Session, excluding requiredExclusions: Set<UInt32>,
                region: CaptureRegion?, systemAudio: Bool, microphone: Bool, cameraPiP: Bool, cameraShape: String?, watermark: Bool,
                windowExists: (() -> Bool?)?) throws -> CaptureSummary {
        var capture: CaptureSummary?
        var exclusionsConfirmed = requiredExclusions.isEmpty
        var regionSize: (width: Int, height: Int)?
        var stopped = false
        var stopSent = false
        var paused = false
        var sentPause: Bool?
        var deadline: TimeInterval? = now() + 20
        var abortDeadline: TimeInterval?
        var nextStatusRead = now()
        var nextWindowCheck = now()
        var previousWindowMissing = false
        try run(request, deadline: { deadline }, tick: { input in
            let time = now()
            if interruption.requested && abortDeadline == nil {
                guard capture != nil else { throw BridgeError("Recording bridge interrupted during startup.") }
                let limit = time + 2
                abortDeadline = limit
                deadline = min(deadline ?? .infinity, limit)
            }
            guard capture != nil, !stopSent, time >= nextStatusRead || abortDeadline != nil else { return }
            nextStatusRead = time + 0.10
            let control = try session.control()
            if abortDeadline == nil, !control.stop, let windowExists, time >= nextWindowCheck {
                nextWindowCheck = time + 0.20
                let missing = windowExists() == false
                if missing && previousWindowMissing {
                    try session.update(.stopping, stopReason: .windowClosed)
                    capture?.stopReason = .windowClosed
                }
                previousWindowMissing = missing
            }
            if abortDeadline != nil || control.stop || capture?.stopReason != nil {
                try input.write(contentsOf: Data("stop\n".utf8))
                stopSent = true
                deadline = abortDeadline ?? (time + 20)
            } else if sentPause == nil, let requested = control.paused, requested != paused {
                let command = requested ? "pause\n" : "resume\n"
                try input.write(contentsOf: Data(command.utf8))
                sentPause = requested
                deadline = time + 4
            }
        }, event: { event, kind in
            if kind == "error" || kind == "writer-failed" { throw helperError(event) }
            switch kind {
            case "warning":
                switch event["code"] as? String {
                case "system-audio-unavailable" where systemAudio:
                    throw helperError(event)
                case "microphone-unavailable", "microphone-not-found", "microphone-defaulted":
                    if microphone { throw helperError(event) }
                default:
                    break
                }
            case "capture-window-exclusion" where !requiredExclusions.isEmpty:
                guard capture == nil, !exclusionsConfirmed,
                      let requested = windowIDs(event["requestedWindowIds"]), requested == requiredExclusions,
                      let resolved = windowIDs(event["resolvedWindowIds"]), requiredExclusions.isSubset(of: resolved) else {
                    throw BridgeError("OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED")
                }
                exclusionsConfirmed = true
            case "capture-region":
                guard let region, capture == nil, regionSize == nil, region.isConfirmed(by: event),
                      let width = integer(event["pixelWidth"]), let height = integer(event["pixelHeight"]),
                      width > 0, height > 0 else {
                    throw BridgeError("OPENSCREEN_REGION_NOT_CONFIRMED")
                }
                regionSize = (width, height)
            case "recording-started":
                let cameraPiPVersion = integer(event["cameraPiPVersion"])
                let watermarkVersion = integer(event["watermarkVersion"])
                let cameraWatermarkVersion = integer(event["cameraWatermarkVersion"])
                if cameraPiP, cameraPiPVersion != 1 { throw BridgeError("CAMERA_PIP_NOT_CONFIRMED") }
                if watermark, watermarkVersion != 1 { throw BridgeError("OPENSCREEN_WATERMARK_NOT_CONFIRMED") }
                if cameraPiP && watermark, cameraWatermarkVersion != 1 {
                    throw BridgeError("OPENSCREEN_CAMERA_WATERMARK_NOT_CONFIRMED")
                }
                guard exclusionsConfirmed else { throw BridgeError("OPENSCREEN_WINDOW_EXCLUSION_NOT_CONFIRMED") }
                guard capture == nil, !stopped, let width = integer(event["width"]),
                      let height = integer(event["height"]), width > 0, height > 0 else {
                    throw BridgeError("Invalid or duplicate OpenScreen recording-started event.")
                }
                if region != nil, regionSize?.width != width || regionSize?.height != height {
                    throw BridgeError("OPENSCREEN_REGION_NOT_CONFIRMED")
                }
                capture = CaptureSummary(width: width, height: height, confirmedExcludedWindowIds: requiredExclusions.sorted(),
                                         confirmedRegion: region, cameraPiPVersion: cameraPiPVersion,
                                         watermarkVersion: watermarkVersion, cameraWatermarkVersion: cameraWatermarkVersion)
                deadline = nil
                try session.update(.recording)
            case "recording-paused", "recording-resumed":
                let acknowledged = kind == "recording-paused"
                guard sentPause == acknowledged, !stopped else {
                    throw BridgeError("Unexpected OpenScreen transport response.")
                }
                paused = acknowledged
                sentPause = nil
                if !stopSent {
                    deadline = nil
                    try session.update(paused ? .paused : .recording)
                }
            case "recording-stopped":
                guard capture != nil, stopSent, !stopped, event["screenPath"] as? String == session.output,
                      let drops = integer(event["droppedVideoFrames"]), drops >= 0 else {
                    throw BridgeError("Unexpected, duplicate or mismatched OpenScreen recording-stopped event.")
                }
                let appliedShape = event["cameraShape"] as? String
                if let cameraShape, appliedShape != cameraShape { throw BridgeError("CAMERA_SHAPE_NOT_CONFIRMED") }
                stopped = true
                if cameraPiP { capture?.cameraShape = appliedShape }
                capture?.droppedFrames = drops
            default:
                break
            }
        })
        guard abortDeadline == nil, !interruption.requested else { throw BridgeError("Recording bridge interrupted.") }
        guard let capture, stopped else { throw BridgeError("OpenScreen exited without finalizing the requested recording.") }
        return capture
    }

    private func windowIDs(_ value: Any?) -> Set<UInt32>? {
        guard let entries = value as? [Any] else { return nil }
        var ids = Set<UInt32>()
        for entry in entries {
            guard let number = integer(entry), let id = UInt32(exactly: number), id > 0 else { return nil }
            ids.insert(id)
        }
        return ids
    }

    private func run(
        _ argument: String,
        deadline: () throws -> TimeInterval?,
        tick: (FileHandle) throws -> Void = { _ in },
        event: ([String: Any], String) throws -> Void
    ) throws {
        let process = Process()
        let input = Pipe()
        let output = Pipe()
        guard let executable = Bundle.main.executableURL else { throw BridgeError("Cannot locate recording bridge.") }
        process.executableURL = executable
        process.arguments = ["__launch-helper", String(getpid()), path, argument]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        let reader = output.fileHandleForReading
        let writer = input.fileHandleForWriting
        let fd = reader.fileDescriptor
        guard fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else { throw systemError("Configure OpenScreen pipe") }
        try process.run()
        defer {
            // EOF lets the upstream helper leave its readLine loop. Kill only on failure.
            try? writer.close()
            try? reader.close()
            terminateIfRunning(process)
        }

        var buffer = [UInt8](repeating: 0, count: 4096)
        var line = Data()
        var eof = false
        var eofDeadline: TimeInterval?
        var exitDeadline: TimeInterval?
        while true {
            // Bound reads per iteration so a noisy helper cannot starve stop or the deadline.
            for _ in 0..<16 where !eof {
                let count = buffer.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress, $0.count) }
                if count == 0 {
                    eof = true
                    eofDeadline = now() + 2
                    guard line.isEmpty else { throw BridgeError("Incomplete OpenScreen JSONL event at EOF.") }
                    break
                }
                if count < 0 {
                    if errno == EAGAIN || errno == EINTR { break }
                    throw systemError("Read OpenScreen stdout")
                }
                for byte in buffer.prefix(count) {
                    if byte == 10 {
                        guard let fields = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
                              let kind = fields["event"] as? String, !kind.isEmpty else {
                            throw BridgeError("Malformed OpenScreen JSONL event.")
                        }
                        try event(fields, kind)
                        line.removeAll(keepingCapacity: true)
                    } else {
                        guard line.count < 65_536 else { throw BridgeError("Oversized OpenScreen JSONL event.") }
                        line.append(byte)
                    }
                }
            }
            if !process.isRunning {
                if eof { break }
                exitDeadline = exitDeadline ?? (now() + 2)
            } else if !eof {
                try tick(writer)
            }
            let limit = try deadline()
            if now() >= min(limit ?? .infinity, eofDeadline ?? .infinity, exitDeadline ?? .infinity) {
                throw BridgeError("OpenScreen timed out starting, stopping or closing its protocol stream.")
            }
            if eof {
                usleep(20_000)
            } else {
                var watch = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
                if poll(&watch, 1, 20) < 0, errno != EINTR { throw systemError("Poll OpenScreen stdout") }
            }
        }
        guard process.terminationReason == .exit, process.terminationStatus == 0 else {
            throw BridgeError("OpenScreen exited abnormally (\(process.terminationReason), \(process.terminationStatus)).")
        }
    }

    private func terminateIfRunning(_ process: Process) {
        guard process.isRunning else { return }
        _ = kill(process.processIdentifier, SIGTERM)
        let deadline = now() + 0.5
        while process.isRunning && now() < deadline { usleep(20_000) }
        if process.isRunning {
            _ = kill(process.processIdentifier, SIGKILL)
            process.waitUntilExit()
        }
    }
}
