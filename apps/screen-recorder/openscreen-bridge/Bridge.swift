import AppKit
import ApplicationServices
import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import os

private struct DirectoryResult: Encodable { let directory: String }
private struct WindowResult: Encodable {
    struct Bounds: Encodable {
        let x: CGFloat
        let y: CGFloat
        let width: CGFloat
        let height: CGFloat
    }
    let windowId: UInt32
    let windowOwnerPid: Int32
    let label: String
    let title: String?
    let bounds: Bounds?

    init(_ window: RecordingWindow, includeBounds: Bool = false) {
        windowId = window.windowId
        windowOwnerPid = window.windowOwnerPid
        label = window.label
        title = window.title
        bounds = includeBounds ? Bounds(x: window.bounds.minX, y: window.bounds.minY,
                                        width: window.bounds.width, height: window.bounds.height) : nil
    }
}
private struct Device: Encodable { let id: String; let label: String }
private struct AudioFeatures: Encodable {
    let system: Bool
    let microphone: Bool
    let spotlightVersion = 1
    let drawingVersion = 1
    let keyDisplayVersion = 1
    let windowAccessibility = AXIsProcessTrusted()
}
private struct RegionCapability: Encodable {
    let guardedRegionVersion: Int
    let watermarkVersion: Int
    let cameraWatermarkVersion: Int
}
private struct CaptureResult: Encodable {
    let output: String
    let durationMs: Int
    let sizeBytes: Int64
    let pixelWidth: Int
    let pixelHeight: Int
    let droppedVideoFrames: Int
    let audioTracks: Int
    let confirmedExcludedWindowIds: [UInt32]
    let confirmedRegion: CaptureRegion?
    let cameraPiPVersion: Int?
    let cameraShape: String?
    let watermarkVersion: Int?
    let cameraWatermarkVersion: Int?
    let stopReason: StopReason?
}

private struct Request: Decodable {
    struct Watermark: Decodable { let kind: String }
    struct Toggle: Decodable { let enabled: Bool }
    struct Mic: Decodable { let enabled: Bool; let deviceId: String?; let gain: Double? }
    struct Audio: Decodable { let system: Toggle; let microphone: Mic }
    struct CameraPiP: Decodable {
        let enabled: Bool
        let deviceId: String?
        let position: String?
        let widthPercent: Int?
        let shape: String?
    }
    struct Output: Decodable { let screenPath: String; let manifestPath: String? }
    struct Source: Decodable {
        struct Bounds: Decodable { let x: Int; let y: Int; let width: Int; let height: Int }
        let type: String
        let sourceId: String?
        let displayId: UInt32?
        let bounds: Bounds?
        let displayGeometry: CaptureDisplayGeometry?
        let windowId: UInt32?
        let windowOwnerPid: Int32?
    }
    let audio: Audio
    let webcam: CameraPiP
    let watermark: Watermark?
    let outputs: Output
    let source: Source?
    let excludedWindowIds: [UInt32]?
    let spotlight: SpotlightSettings?
    let drawingMarks: [DrawingMark]?
    let keyDisplay: KeyDisplaySettings?

    func keyDisplayTarget(region: CaptureRegion?) throws -> (CGDirectDisplayID, CGRect?)? {
        guard keyDisplay != nil else { return nil }
        guard let source, let display = source.displayId, display > 0,
              source.type == "display" || source.type == "region" else {
            throw BridgeError("KEY_DISPLAY_SOURCE_UNSUPPORTED")
        }
        return (display, region.map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height) })
    }

    func drawingTarget(region: CaptureRegion?) throws -> (CGDirectDisplayID, CGRect?)? {
        guard let drawingMarks else { return nil }
        guard (1...24).contains(drawingMarks.count), drawingMarks.allSatisfy(\.isValid) else {
            throw BridgeError("DRAWING_INVALID")
        }
        guard let source, ["display", "region"].contains(source.type), let display = source.displayId, display > 0,
              source.sourceId == "screen:\(display):0",
              excludedWindowIds?.contains(where: { $0 > 0 }) == true else {
            throw BridgeError("DRAWING_SOURCE_UNSUPPORTED")
        }
        return (display, region.map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height) })
    }
    func spotlightTarget(region: CaptureRegion?) throws -> (CGDirectDisplayID, CGRect?)? {
        guard let spotlight else { return nil }
        try spotlight.validate()
        guard let source, let id = source.displayId, id > 0,
              source.type == "display" || source.type == "region" else {
            throw BridgeError("SPOTLIGHT_SOURCE_UNSUPPORTED")
        }
        guard let region else { return (id, nil) }
        return (id, CGRect(x: region.x, y: region.y, width: region.width, height: region.height))
    }

    func validatedRegion() throws -> CaptureRegion? {
        guard let source, source.type == "region" else { return nil }
        guard let display = source.displayId, display > 0, let bounds = source.bounds,
              let geometry = source.displayGeometry, geometry.scale.isFinite, geometry.scale > 0,
              geometry.width > 0, geometry.height > 0, geometry.pixelWidth > 0, geometry.pixelHeight > 0,
              bounds.width >= 24, bounds.height >= 24, excludedWindowIds?.contains(where: { $0 > 0 }) == true else {
            throw BridgeError("OPENSCREEN_REGION_NOT_CONFIRMED")
        }
        return CaptureRegion(displayId: display, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
                             displayGeometry: geometry)
    }

    func validate(output: String) throws {
        guard outputs.screenPath == output, outputs.manifestPath == nil else {
            throw BridgeError("OpenScreen output must be the session's capture.mp4, with no manifest.")
        }
        if webcam.enabled {
            guard let device = webcam.deviceId, !device.isEmpty, device.utf8.count <= 1024,
                  let position = webcam.position, ["top-left", "top-right", "bottom-left", "bottom-right"].contains(position),
                  let width = webcam.widthPercent, (15...45).contains(width),
                  webcam.shape.map({ ["circle", "rectangle"].contains($0) }) ?? true,
                  let type = source?.type, ["display", "region", "window"].contains(type) else {
                throw BridgeError("CAMERA_PIP_INVALID")
            }
        }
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

    func validateWindow() throws -> (() -> Bool?)? {
        guard let source, source.type == "window" else { return nil }
        guard let windowId = source.windowId, let owner = source.windowOwnerPid,
              RecordingWindow.visible().contains(where: { $0.windowId == windowId && $0.windowOwnerPid == owner })
        else { throw BridgeError("TARGET_UNAVAILABLE") }
        let window = ActiveRecordingWindow(id: windowId, ownerPID: owner)
        return window.exists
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

private func verify(_ summary: CaptureSummary, session: Session, wantsAudio: Bool, window: Bool) async throws -> CaptureResult {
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
    let assetDuration = try await asset.load(.duration).seconds
    var duration = assetDuration * 1000
    if window {
        // OpenScreen can extend the container timeline after the last encoded window frame.
        // Read the actual sample endpoints without decoding or scanning the recording.
        let ends = tracks.compactMap { track -> Double? in
            guard let cursor = track.makeSampleCursorAtLastSampleInDecodeOrder() else { return nil }
            _ = cursor.stepInPresentationOrder(byCount: .max)
            let end = CMTimeAdd(cursor.presentationTimeStamp, cursor.currentSampleDuration).seconds
            return end.isFinite && end > 0 ? end : nil
        }
        guard ends.count == tracks.count, let end = ends.max() else {
            throw BridgeError("OpenScreen output has an invalid media sample duration.")
        }
        duration = min(assetDuration, end) * 1000
    }
    guard duration.isFinite, duration > 0, duration < Double(Int.max) else {
        throw BridgeError("OpenScreen output has an invalid duration.")
    }
    return CaptureResult(output: session.output, durationMs: max(1, Int(duration.rounded())), sizeBytes: size,
                         pixelWidth: summary.width, pixelHeight: summary.height, droppedVideoFrames: summary.droppedFrames,
                         audioTracks: audioTracks.count, confirmedExcludedWindowIds: summary.confirmedExcludedWindowIds,
                         confirmedRegion: summary.confirmedRegion, cameraPiPVersion: summary.cameraPiPVersion,
                         cameraShape: summary.cameraShape,
                         watermarkVersion: summary.watermarkVersion, cameraWatermarkVersion: summary.cameraWatermarkVersion,
                         stopReason: summary.stopReason)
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
                try emit(picked.map { WindowResult($0, includeBounds: true) })
            case ("list-windows", 1):
                try emit(RecordingWindow.visible().map { WindowResult($0) })
            case ("status", 2):
                try emit(Session(args[1]).status())
            case ("audio-features", 1):
                let mic: Bool
                if #available(macOS 15.0, *) { mic = true } else { mic = false }
                try emit(AudioFeatures(system: supportsSystemAudio, microphone: mic))
            case ("region-capability", 2):
                try validateHelper(args[1])
                let status = try Helper(path: args[1], interruption: Interruption()).screenAccessStatus()
                try emit(RegionCapability(guardedRegionVersion: status.guardedRegionVersion ?? 0,
                                          watermarkVersion: status.watermarkVersion ?? 0,
                                          cameraWatermarkVersion: status.cameraWatermarkVersion ?? 0))
            case ("key-display-status", 1):
                try emit(KeyDisplayStatus.read())
            case ("microphones", 1):
                try emit(microphones())
            case ("camera-status", 2), ("request-camera-access", 2):
                try validateHelper(args[1])
                let helper = Helper(path: args[1], interruption: Interruption())
                try emit(helper.cameraPiPStatus(requestAccess: args[0] == "request-camera-access"))
            case ("pause", 2), ("resume", 2):
                try Session(args[1]).requestPaused(args[0] == "pause")
            case ("stop", 2):
                try Session(args[1]).requestStop()
            case ("preflight-publish", 3):
                try Session(args[1]).preflightPublish(to: args[2])
            case ("publish", 3):
                try Session(args[1]).publish(to: args[2])
            case ("cleanup", 2):
                try Session(args[1]).cleanup()
            case ("record", 4):
                let interruption = Interruption()
                if args[3] == "-" {
                    let bytes = FileHandle.standardInput.readData(ofLength: 65_537)
                    guard (1...65_536).contains(bytes.count), let request = String(data: bytes, encoding: .utf8) else {
                        throw BridgeError("DRAWING_INVALID")
                    }
                    try await record(Session(args[1]), helperPath: args[2], request: request,
                                     interruption: interruption, drawingInput: true)
                } else {
                    try await record(Session(args[1]), helperPath: args[2], request: args[3], interruption: interruption)
                }
            default:
                throw BridgeError("Usage: openscreen-session create-session | pick-window <indicator ID> | record <directory> <absolute helper path> <request JSON> | status|stop|cleanup <directory> | preflight-publish|publish <directory> <absolute .mp4 destination>")
            }
        } catch {
            let message = String(String(describing: error).prefix(1200))
            try? FileHandle.standardError.write(contentsOf: Data("\(message)\n".utf8))
            exit(1)
        }
    }

    private static func validateHelper(_ path: String) throws {
        var info = stat()
        guard path.hasPrefix("/"), lstat(path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              access(path, X_OK) == 0 else {
            throw BridgeError("Helper must be an absolute path to a regular executable.")
        }
    }

    private static func record(_ session: Session, helperPath: String, request: String, interruption: Interruption,
                               drawingInput: Bool = false) async throws {
        try session.claim()
        do {
            try validateHelper(helperPath)
            let decoded = try JSONDecoder().decode(Request.self, from: Data(request.utf8))
            try decoded.validate(output: session.output)
            let region = try decoded.validatedRegion()
            let spotlightTarget = try decoded.spotlightTarget(region: region)
            let drawingTarget = try decoded.drawingTarget(region: region)
            let keyTarget = try decoded.keyDisplayTarget(region: region)
            guard drawingInput == (drawingTarget != nil) else { throw BridgeError("DRAWING_INVALID") }
            try session.requireUnusedOutput()
            let helper = Helper(path: helperPath, interruption: interruption)
            try requireStartAllowed(session, interruption: interruption)
            let cameraShape = decoded.webcam.enabled ? decoded.webcam.shape : nil
            try helper.preflight(requiresGuardedRegion: region != nil, watermark: decoded.watermark != nil, cameraPiP: decoded.webcam.enabled)
            if decoded.webcam.enabled {
                let camera = try helper.cameraPiPStatus()
                guard camera.authorization == "authorized" else { throw BridgeError("CAMERA_PERMISSION_REQUIRED") }
                guard camera.devices.contains(where: { $0.id == decoded.webcam.deviceId }) else {
                    throw BridgeError("CAMERA_DEVICE_UNAVAILABLE")
                }
                if let cameraShape, camera.cameraShapes?.contains(cameraShape) != true {
                    throw BridgeError("CAMERA_SHAPE_UNAVAILABLE")
                }
            }
            try requireStartAllowed(session, interruption: interruption)
            try session.requireUnusedOutput()
            let windowExists = try decoded.validateWindow()
            let exclusions = Set(decoded.excludedWindowIds ?? [])
            let systemAudio = decoded.audio.system.enabled, microphone = decoded.audio.microphone.enabled
            let cameraPiP = decoded.webcam.enabled, watermark = decoded.watermark != nil
            let summary: CaptureSummary
            if spotlightTarget != nil || drawingTarget != nil || keyTarget != nil {
                let directory = session.directory
                let helperRequest = try requestForHelper(request, drawingInput: drawingInput)
                summary = try await MainActor.run {
                    if spotlightTarget != nil || (drawingTarget == nil && keyTarget != nil) {
                        let app = NSApplication.shared
                        app.setActivationPolicy(.accessory)
                        app.finishLaunching()
                    }
                    let spotlight: RecordingSpotlight? = try spotlightTarget.flatMap { display, crop in
                        try decoded.spotlight.map { try RecordingSpotlight(settings: $0, display: display, region: crop) }
                    }
                    let drawing: RecordingDrawing? = try drawingTarget.flatMap { display, crop in
                        try decoded.drawingMarks.map {
                            try RecordingDrawing(marks: $0, display: display, crop: crop, prepareApplication: spotlight == nil)
                        }
                    }
                    let keys: RecordingKeyDisplay? = try keyTarget.flatMap { display, crop in
                        try decoded.keyDisplay.map { try RecordingKeyDisplay(settings: $0, display: display, crop: crop) }
                    }
                    let capture: @Sendable () throws -> CaptureSummary = {
                        let captureSession = try Session(directory)
                        try requireStartAllowed(captureSession, interruption: interruption)
                        return try helper.record(helperRequest, session: captureSession, excluding: exclusions,
                                                 region: region, systemAudio: systemAudio, microphone: microphone,
                                                 cameraPiP: cameraPiP, cameraShape: cameraShape, watermark: watermark, windowExists: nil)
                    }
                    if spotlight == nil, keys == nil, let drawing {
                        return try drawing.run(interruption: interruption, capture: capture)
                    }
                    return try runRecordingOverlays(spotlight: spotlight, drawing: drawing, keys: keys,
                                                    session: keys == nil ? nil : Session(directory),
                                                    interruption: interruption, capture: capture)
                }
            } else {
                summary = try helper.record(request, session: session, excluding: exclusions,
                                            region: region, systemAudio: systemAudio, microphone: microphone,
                                            cameraPiP: cameraPiP, cameraShape: cameraShape, watermark: watermark, windowExists: windowExists)
            }
            let result = try await verify(summary, session: session,
                                          wantsAudio: decoded.audio.system.enabled || decoded.audio.microphone.enabled,
                                          window: windowExists != nil)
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

    private static func requestForHelper(_ request: String, drawingInput: Bool) throws -> String {
        guard drawingInput else { return request }
        // The bridge consumes drawing text. The Helper keeps all other capture options.
        guard var fields = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? [String: Any] else {
            throw BridgeError("DRAWING_INVALID")
        }
        fields.removeValue(forKey: "drawingMarks")
        return String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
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

private struct SpotlightSettings: Decodable {
    enum Mode: String, Decodable { case follow, fixed }
    let mode: Mode
    let radius: Int
    let opacity: Int
    let x: Double
    let y: Double

    func validate() throws {
        guard (8...45).contains(radius), (10...90).contains(opacity),
              (0...1).contains(x), (0...1).contains(y) else { throw BridgeError("INVALID_SPOTLIGHT") }
    }
}

@MainActor
private final class RecordingSpotlight {
    private let display: CGDirectDisplayID
    private let displayBounds: CGRect
    private let screenFrame: CGRect
    private let screenScale: CGFloat
    private let panel: NSPanel
    private let mask: SpotlightMask

    private static func screen(for display: CGDirectDisplayID) -> NSScreen? {
        NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display
        }
    }

    init(settings: SpotlightSettings, display: CGDirectDisplayID, region: CGRect?) throws {
        let displayBounds = CGDisplayBounds(display)
        let capture = region ?? displayBounds
        guard let screen = Self.screen(for: display), !capture.isEmpty, displayBounds.contains(capture),
              screen.frame.size == displayBounds.size else { throw BridgeError("SPOTLIGHT_DISPLAY_UNAVAILABLE") }
        let frame = CGRect(x: screen.frame.minX + capture.minX - displayBounds.minX,
                           y: screen.frame.maxY - (capture.maxY - displayBounds.minY),
                           width: capture.width, height: capture.height)
        self.display = display
        self.displayBounds = displayBounds
        screenFrame = screen.frame
        screenScale = screen.backingScaleFactor
        panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.setFrame(frame, display: false)
        panel.title = "OpenDesk Recording Spotlight"
        // Keep the floating recording controls and system menu above the mask.
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue - 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isReleasedWhenClosed = false
        panel.sharingType = .readOnly
        mask = SpotlightMask(settings: settings, size: frame.size)
        panel.contentView = mask
    }

    func show() {
        updatePosition()
        panel.display()
        panel.orderFrontRegardless()
    }

    func close() { panel.close() }

    func tick(checkDisplay: Bool, interrupted: Bool) {
        if interrupted || (checkDisplay && panel.isVisible && !displayMatches()) { panel.orderOut(nil) }
        if panel.isVisible { updatePosition() }
    }

    func maskIsOnScreen() -> Bool {
        guard panel.isVisible, let window = UInt32(exactly: panel.windowNumber), window > 0 else { return false }
        let rows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]]
        return rows?.contains {
            ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == window &&
                ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == getpid()
        } == true
    }

    private func displayMatches() -> Bool {
        guard let screen = Self.screen(for: display) else { return false }
        return screen.frame == screenFrame && screen.backingScaleFactor == screenScale && CGDisplayBounds(display) == displayBounds
    }

    private func updatePosition() {
        guard mask.followsCursor else { return }
        let location = NSEvent.mouseLocation
        let frame = panel.frame
        // Retain the last point while the pointer operates controls on a different display or outside the crop.
        guard frame.contains(location) else { return }
        mask.move(to: CGPoint(x: location.x - frame.minX, y: frame.maxY - location.y))
    }
}

@MainActor
private func runRecordingOverlays(spotlight: RecordingSpotlight?, drawing: RecordingDrawing?, keys: RecordingKeyDisplay?, session: Session?,
                                  interruption: Interruption, capture: @escaping @Sendable () throws -> CaptureSummary) throws -> CaptureSummary {
    let app = NSApplication.shared
    let result = OSAllocatedUnfairLock<Result<CaptureSummary, Error>?>(initialState: nil)
    let parent = getppid()
    defer { keys?.close(); drawing?.close(); spotlight?.close() }
    try keys?.prepare {
        guard !interruption.requested, getppid() == parent, parent > 1,
              result.withLock({ $0 == nil }) else { return .stopping }
        return (try? session?.keyDisplayPhase()) ?? .failed
    }
    spotlight?.show()
    drawing?.show()

    // AppKit owns the main run loop. Capture and overlays share the lifetime of the bridge.
    var worker: Task<Void, Never>?
    var nextDisplayCheck = 0.0
    var lostDrawing = false
    let startupDeadline = ProcessInfo.processInfo.systemUptime + 1
    let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { _ in
        MainActor.assumeIsolated {
            if result.withLock({ $0 != nil }) {
                keys?.close()
                app.stop(nil)
                if let wake = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [],
                                                 timestamp: 0, windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0) {
                    app.postEvent(wake, atStart: true)
                }
                return
            }
            if (parent <= 1 || getppid() != parent) && !interruption.requested { kill(getpid(), SIGTERM) }
            if interruption.requested { keys?.close(); drawing?.hide() }
            let now = ProcessInfo.processInfo.systemUptime
            let checkDisplay = now >= nextDisplayCheck
            if checkDisplay { nextDisplayCheck = now + 0.1 }
            spotlight?.tick(checkDisplay: checkDisplay, interrupted: interruption.requested)
            if checkDisplay, let drawing, worker != nil, !interruption.requested,
               !(drawing.displayMatches && drawing.isOnScreen) {
                lostDrawing = true
                keys?.close()
                drawing.hide()
                kill(getpid(), SIGTERM)
            }
            keys?.tick(now: now)
            if worker == nil {
                guard spotlight?.maskIsOnScreen() != false else {
                    if now >= startupDeadline || interruption.requested {
                        result.withLock { $0 = .failure(BridgeError("SPOTLIGHT_DISPLAY_UNAVAILABLE")) }
                    }
                    return
                }
                if let drawing, !(drawing.displayMatches && drawing.isOnScreen) {
                    if now >= startupDeadline || interruption.requested {
                        result.withLock { $0 = .failure(BridgeError("DRAWING_DISPLAY_UNAVAILABLE")) }
                    }
                    return
                }
                worker = Task.detached {
                    do { let summary = try capture(); result.withLock { $0 = .success(summary) } }
                    catch { result.withLock { $0 = .failure(error) } }
                }
            }
        }
    }
    RunLoop.main.add(timer, forMode: .common)
    defer { timer.invalidate() }
    app.run()
    guard !lostDrawing else { throw BridgeError("DRAWING_OVERLAY_LOST") }
    guard let outcome = result.withLock({ $0 }) else {
        throw BridgeError(spotlight != nil ? "SPOTLIGHT_CAPTURE_INTERRUPTED" : "RECORDING_OVERLAY_INTERRUPTED")
    }
    return try outcome.get()
}

@MainActor
private final class SpotlightMask: NSView {
    let followsCursor: Bool
    private let radius: CGFloat
    private let opacity: CGFloat
    private var center: CGPoint

    init(settings: SpotlightSettings, size: CGSize) {
        followsCursor = settings.mode == .follow
        radius = size.height * CGFloat(settings.radius) / 100
        opacity = CGFloat(settings.opacity) / 100
        center = followsCursor ? CGPoint(x: size.width / 2, y: size.height / 2)
            : CGPoint(x: size.width * settings.x, y: size.height * settings.y)
        super.init(frame: CGRect(origin: .zero, size: size))
    }

    required init?(coder: NSCoder) { fatalError("No archived spotlight view") }
    override var isFlipped: Bool { true }

    func move(to point: CGPoint) {
        guard point != center else { return }
        center = point
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        drawSpotlightMask(in: context, bounds: bounds, dirtyRect: dirtyRect, center: center, radius: radius, opacity: opacity)
    }
}

private func drawSpotlightMask(in context: CGContext, bounds: CGRect, dirtyRect: CGRect,
                               center: CGPoint, radius: CGFloat, opacity: CGFloat) {
    context.clear(dirtyRect)
    context.addRect(bounds)
    context.addEllipse(in: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
    context.setFillColor(gray: 0, alpha: opacity)
    context.fillPath(using: .evenOdd)
}
