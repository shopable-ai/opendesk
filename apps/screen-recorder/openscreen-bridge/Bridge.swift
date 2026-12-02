import AVFoundation
import Darwin
import Foundation

private struct DirectoryResult: Encodable { let directory: String }
private struct WindowResult: Encodable {
    let windowId: UInt32
    let windowOwnerPid: Int32
    let label: String
}
private struct Device: Encodable { let id: String; let label: String }
private struct AudioFeatures: Encodable { let system: Bool; let microphone: Bool }
private struct CaptureResult: Encodable {
    let output: String
    let durationMs: Int
    let sizeBytes: Int64
    let pixelWidth: Int
    let pixelHeight: Int
    let droppedVideoFrames: Int
    let audioTracks: Int
}

private struct Request: Decodable {
    struct Toggle: Decodable { let enabled: Bool }
    struct Mic: Decodable { let enabled: Bool; let deviceId: String?; let gain: Double? }
    struct Audio: Decodable { let system: Toggle; let microphone: Mic }
    struct Output: Decodable { let screenPath: String; let manifestPath: String? }
    struct Source: Decodable {
        let type: String
        let windowId: UInt32?
        let windowOwnerPid: Int32?
    }
    let audio: Audio
    let webcam: Toggle
    let outputs: Output
    let source: Source?

    func validate(output: String) throws {
        guard outputs.screenPath == output, outputs.manifestPath == nil else {
            throw BridgeError("OpenScreen output must be the session's capture.mp4, with no manifest.")
        }
        guard !webcam.enabled else { throw BridgeError("Camera composition is unavailable.") }
        if audio.system.enabled, !supportsSystemAudio { throw BridgeError("SYSTEM_AUDIO_UNSUPPORTED") }
        if audio.microphone.enabled {
            guard #available(macOS 15.0, *), let gain = audio.microphone.gain, (0...2).contains(gain) else {
                throw BridgeError("MICROPHONE_UNSUPPORTED_OR_INVALID_GAIN")
            }
            if let device = audio.microphone.deviceId, !microphones().contains(where: { $0.id == device }) {
                throw BridgeError("MICROPHONE_DEVICE_UNAVAILABLE")
            }
        }
    }

    func validateWindow() throws {
        guard let source, source.type == "window" else { return }
        guard let windowId = source.windowId, let owner = source.windowOwnerPid,
              RecordingWindow.visible().contains(where: { $0.windowId == windowId && $0.windowOwnerPid == owner })
        else { throw BridgeError("TARGET_UNAVAILABLE") }
    }
}

private var supportsSystemAudio: Bool {
    if #available(macOS 14.2, *) { return true }
    return false
}

private func microphones() -> [Device] {
    guard #available(macOS 15.0, *) else { return [] }
    return AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified)
        .devices.map { Device(id: $0.uniqueID, label: $0.localizedName) }
}

private func verify(_ summary: CaptureSummary, session: Session, wantsAudio: Bool) async throws -> CaptureResult {
    let size = try session.captureSize()
    let asset = AVURLAsset(url: URL(fileURLWithPath: session.output))
    let tracks = try await asset.load(.tracks)
    let audioTracks = tracks.filter { $0.mediaType == .audio }
    guard tracks.count == (wantsAudio ? 2 : 1), audioTracks.count == (wantsAudio ? 1 : 0),
          let video = tracks.first(where: { $0.mediaType == .video }) else {
        throw BridgeError("OpenScreen output does not contain the requested video and audio tracks.")
    }
    if let audio = audioTracks.first {
        let formats = try await audio.load(.formatDescriptions)
        let duration = try await audio.load(.timeRange).duration.seconds
        guard !formats.isEmpty, formats.allSatisfy({ CMFormatDescriptionGetMediaSubType($0) == kAudioFormatMPEG4AAC }),
              duration.isFinite, duration > 0 else { throw BridgeError("OpenScreen AAC track is invalid.") }
    }
    let formats = try await video.load(.formatDescriptions)
    guard !formats.isEmpty, formats.allSatisfy({
        let dimensions = CMVideoFormatDescriptionGetDimensions($0)
        return CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 &&
            dimensions.width == summary.width && dimensions.height == summary.height
    }) else {
        throw BridgeError("OpenScreen output does not match the reported H.264 dimensions.")
    }
    let duration = try await asset.load(.duration).seconds * 1000
    guard duration.isFinite, duration > 0, duration < Double(Int.max) else {
        throw BridgeError("OpenScreen output has an invalid duration.")
    }
    return CaptureResult(output: session.output, durationMs: max(1, Int(duration.rounded())), sizeBytes: size,
                         pixelWidth: summary.width, pixelHeight: summary.height, droppedVideoFrames: summary.droppedFrames,
                         audioTracks: audioTracks.count)
}

@main
struct Bridge {
    static func main() async {
        umask(0o077)
        let args = Array(CommandLine.arguments.dropFirst())
        do {
            switch (args.first, args.count) {
            case ("__launch-helper", 4):
                guard let owner = pid_t(args[1]) else { throw BridgeError("Missing helper owner.") }
                try Helper.execInOwnerGroup(owner: owner, path: args[2], argument: args[3])
            case ("create-session", 1):
                try emit(DirectoryResult(directory: Session.create()))
            case ("pick-window", 2):
                guard let excludedWindowId = UInt32(args[1]), excludedWindowId > 0 else {
                    throw BridgeError("A native indicator window ID is required.")
                }
                let picked = try RecordingWindow.pick(excluding: excludedWindowId)
                try emit(picked.map { WindowResult(windowId: $0.windowId, windowOwnerPid: $0.windowOwnerPid, label: $0.label) })
            case ("list-windows", 1):
                try emit(RecordingWindow.visible().map { WindowResult(windowId: $0.windowId, windowOwnerPid: $0.windowOwnerPid, label: $0.label) })
            case ("status", 2):
                try emit(Session(args[1]).status())
            case ("audio-features", 1):
                let mic: Bool
                if #available(macOS 15.0, *) { mic = true } else { mic = false }
                try emit(AudioFeatures(system: supportsSystemAudio, microphone: mic))
            case ("microphones", 1):
                try emit(microphones())
            case ("pause", 2), ("resume", 2):
                try Session(args[1]).requestPaused(args[0] == "pause")
            case ("stop", 2):
                try Session(args[1]).requestStop()
            case ("publish", 3):
                try Session(args[1]).publish(to: args[2])
            case ("cleanup", 2):
                try Session(args[1]).cleanup()
            case ("record", 4):
                let interruption = Interruption()
                try await record(Session(args[1]), helperPath: args[2], request: args[3], interruption: interruption)
            default:
                throw BridgeError("Usage: openscreen-session create-session | pick-window <indicator ID> | record <directory> <absolute helper path> <request JSON> | status|stop|cleanup <directory> | publish <directory> <absolute .mp4 destination>")
            }
        } catch {
            let message = String(String(describing: error).prefix(1200))
            try? FileHandle.standardError.write(contentsOf: Data("\(message)\n".utf8))
            exit(1)
        }
    }

    private static func record(_ session: Session, helperPath: String, request: String, interruption: Interruption) async throws {
        try session.claim()
        do {
            var info = stat()
            guard helperPath.hasPrefix("/"), lstat(helperPath, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                  access(helperPath, X_OK) == 0 else {
                throw BridgeError("Helper must be an absolute path to a regular executable.")
            }
            let decoded = try JSONDecoder().decode(Request.self, from: Data(request.utf8))
            try decoded.validate(output: session.output)
            try session.requireUnusedOutput()
            let helper = Helper(path: helperPath, interruption: interruption)
            try requireStartAllowed(session, interruption: interruption)
            try helper.preflight()
            try requireStartAllowed(session, interruption: interruption)
            try session.requireUnusedOutput()
            try decoded.validateWindow()
            let summary = try helper.record(request, session: session)
            let result = try await verify(summary, session: session, wantsAudio: decoded.audio.system.enabled || decoded.audio.microphone.enabled)
            guard !interruption.requested else { throw BridgeError("Recording bridge interrupted during finalization.") }
            try session.update(.stopped)
            try emit(result)
        } catch {
            let message = String(String(describing: error).prefix(1200))
            do { try session.update(.failed, error: message) } catch {
                throw BridgeError("\(message) Could not publish failure: \(error)")
            }
            throw error
        }
    }

    private static func requireStartAllowed(_ session: Session, interruption: Interruption) throws {
        if try interruption.requested || session.shouldStop() {
            throw BridgeError("Recording canceled before OpenScreen started.")
        }
    }

    private static func emit<T: Encodable>(_ value: T) throws {
        var data = try JSONEncoder().encode(value)
        data.append(10)
        try FileHandle.standardOutput.write(contentsOf: data)
    }
}
