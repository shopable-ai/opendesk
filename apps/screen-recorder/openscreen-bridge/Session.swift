import Darwin
import Foundation

struct BridgeError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

func systemError(_ operation: String) -> BridgeError {
    let code = errno
    return BridgeError("\(operation): \(String(cString: strerror(code)))")
}

struct Publication: Codable {
    let path: String
    let device: dev_t
    let inode: ino_t
    let size: Int64
}

enum StopReason: String, Codable { case windowClosed = "window-closed" }

struct SessionState: Codable {
    enum Phase: String, Codable { case pending, recording, paused, stopping, stopped, failed }
    var phase: Phase = .pending
    var error: String?
    var stopReason: StopReason?
    var claimed = false
    var stopRequested = false
    var requestedPaused: Bool?
    var publication: Publication?
}

struct SessionStatus: Encodable {
    let phase: SessionState.Phase
    let error: String?
    let stopReason: StopReason?
}

final class Session {
    private static let prefix = "opendesk-openscreen-"
    private static let tokenName = "token"
    private static let stateName = "state.json"
    private static let nextName = "state.next"
    private static let captureName = "capture.mp4"
    private static let watermarkName = "watermark-source"
    private static let knownFiles: Set<String> = [tokenName, stateName, nextName, captureName, watermarkName]

    let directory: String
    var output: String { "\(directory)/\(Self.captureName)" }
    private let base: Int32
    private let name: String
    private let fd: Int32
    private let token: Int32

    private static func root() throws -> String {
        guard getuid() == geteuid(), getgid() == getegid(), getuid() != 0 else {
            throw BridgeError("Run the bridge as an unprivileged real user.")
        }
        let path = ProcessInfo.processInfo.environment["TMPDIR"] ?? NSTemporaryDirectory()
        guard path.hasPrefix("/"), let resolved = realpath(path, nil) else {
            throw BridgeError("TMPDIR must resolve to an absolute directory.")
        }
        defer { free(resolved) }
        let root = String(cString: resolved)
        guard root != "/" else { throw BridgeError("Invalid TMPDIR.") }
        return root
    }

    static func create() throws -> String {
        let root = try root()
        var template = Array("\(root)/\(prefix)XXXXXX".utf8CString)
        guard template.withUnsafeMutableBufferPointer({ mkdtemp($0.baseAddress!) }) != nil else {
            throw systemError("Create session")
        }
        let path = template.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
        let directory = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else {
            let error = systemError("Open new session")
            _ = rmdir(path)
            throw error
        }
        defer { close(directory) }
        do {
            guard fchmod(directory, 0o700) == 0 else { throw systemError("Protect session") }
            var info = stat()
            guard fstat(directory, &info) == 0 else { throw systemError("Inspect session") }
            try writeNew(directory, tokenName, Data(binding(path, info).utf8))
            try writeNew(directory, stateName, JSONEncoder().encode(SessionState()))
            return path
        } catch {
            _ = unlinkat(directory, stateName, 0)
            _ = unlinkat(directory, tokenName, 0)
            _ = rmdir(path)
            throw error
        }
    }

    init(_ path: String) throws {
        let root = try Self.root()
        let name = String(path.dropFirst(root.count + 1))
        guard path == "\(root)/\(name)", name.hasPrefix(Self.prefix),
              name.utf8.count == Self.prefix.utf8.count + 6,
              name.utf8.dropFirst(Self.prefix.utf8.count).allSatisfy({
                  (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0)
              }) else { throw BridgeError("Invalid session directory.") }

        let base = open(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard base >= 0 else { throw systemError("Open TMPDIR") }
        let fd = openat(base, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else {
            let error = systemError("Open session directory")
            close(base)
            throw error
        }
        var token: Int32 = -1
        do {
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_uid == getuid(), info.st_mode & 0o7777 == 0o700 else {
                throw BridgeError("Session directory must have mode 0700 and belong to the real user.")
            }
            token = try Self.openFile(fd, Self.tokenName)
            guard try Self.readSmall(token) == Data(Self.binding(path, info).utf8) else {
                throw BridgeError("Session token does not match the directory.")
            }
        } catch {
            if token >= 0 { close(token) }
            close(fd)
            close(base)
            throw error
        }
        self.directory = path
        self.name = name
        self.base = base
        self.fd = fd
        self.token = token
    }

    deinit {
        close(token)
        close(fd)
        close(base)
    }

    private static func binding(_ path: String, _ info: stat) -> String {
        "\(info.st_dev):\(info.st_ino):\(path)\n"
    }

    private static func checkFile(_ info: stat, _ name: String) throws {
        guard info.st_mode & S_IFMT == S_IFREG, info.st_uid == getuid(), info.st_nlink == 1,
              name == captureName || info.st_mode & 0o7777 == 0o600 else {
            throw BridgeError("Invalid session file: \(name).")
        }
    }

    // O_NONBLOCK also prevents a substituted FIFO from blocking before fstat.
    private static func openFile(_ directory: Int32, _ name: String) throws -> Int32 {
        let file = openat(directory, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else { throw systemError("Open \(name)") }
        do {
            var info = stat()
            guard fstat(file, &info) == 0 else { throw systemError("Inspect \(name)") }
            try checkFile(info, name)
            return file
        } catch {
            close(file)
            throw error
        }
    }

    private static func readSmall(_ file: Int32) throws -> Data {
        let handle = FileHandle(fileDescriptor: file, closeOnDealloc: false)
        let data = try handle.read(upToCount: 8193) ?? Data()
        guard data.count <= 8192 else { throw BridgeError("Oversized session metadata.") }
        return data
    }

    private static func writeNew(_ directory: Int32, _ name: String, _ data: Data) throws {
        let file = openat(directory, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard file >= 0 else { throw systemError("Create \(name)") }
        let handle = FileHandle(fileDescriptor: file, closeOnDealloc: true)
        do {
            guard fchmod(file, 0o600) == 0 else { throw systemError("Protect \(name)") }
            try handle.write(contentsOf: data)
            try handle.close()
        } catch {
            _ = unlinkat(directory, name, 0)
            throw error
        }
    }

    private func checkBinding() throws {
        var opened = stat()
        var linked = stat()
        guard fstat(fd, &opened) == 0, fstatat(base, name, &linked, AT_SYMLINK_NOFOLLOW) == 0,
              opened.st_dev == linked.st_dev, opened.st_ino == linked.st_ino,
              linked.st_uid == getuid(), linked.st_mode & 0o7777 == 0o700,
              fstat(token, &opened) == 0,
              fstatat(fd, Self.tokenName, &linked, AT_SYMLINK_NOFOLLOW) == 0,
              opened.st_dev == linked.st_dev, opened.st_ino == linked.st_ino else {
            throw BridgeError("Session directory or token was replaced or cleaned up.")
        }
        try Self.checkFile(linked, Self.tokenName)
    }

    private func locked<T>(_ body: () throws -> T) throws -> T {
        guard flock(token, LOCK_EX) == 0 else { throw systemError("Lock session metadata") }
        defer { _ = flock(token, LOCK_UN) }
        try checkBinding()
        return try body()
    }

    private func takeLease() throws -> Bool {
        if flock(fd, LOCK_EX | LOCK_NB) == 0 { return true }
        if errno == EWOULDBLOCK { return false }
        throw systemError("Lock recording lease")
    }

    private func readState() throws -> SessionState {
        let file = try Self.openFile(fd, Self.stateName)
        defer { close(file) }
        return try JSONDecoder().decode(SessionState.self, from: Self.readSmall(file))
    }

    private func writeState(_ state: SessionState) throws {
        try removeFile(Self.nextName)
        try Self.writeNew(fd, Self.nextName, JSONEncoder().encode(state))
        guard renameat(fd, Self.nextName, fd, Self.stateName) == 0 else {
            throw systemError("Publish session state")
        }
    }

    private func fileInfo(_ name: String) throws -> stat? {
        var info = stat()
        if fstatat(fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0 {
            try Self.checkFile(info, name)
            return info
        }
        if errno == ENOENT { return nil }
        throw systemError("Inspect \(name)")
    }

    private func removeFile(_ name: String) throws {
        if try fileInfo(name) != nil, unlinkat(fd, name, 0) != 0 {
            throw systemError("Remove \(name)")
        }
    }

    func claim() throws {
        try locked {
            var state = try readState()
            guard state.phase == .pending, !state.claimed, try takeLease() else {
                throw BridgeError("Session was already used.")
            }
            state.claimed = true
            try writeState(state)
        }
    }

    func requireUnusedOutput() throws {
        try locked {
            guard try fileInfo(Self.captureName) == nil else { throw BridgeError("Session output already exists.") }
        }
    }

    func captureSize() throws -> Int64 {
        try locked {
            guard let info = try fileInfo(Self.captureName), info.st_size > 0 else {
                throw BridgeError("Missing or empty session output.")
            }
            return info.st_size
        }
    }

    func update(_ phase: SessionState.Phase, error: String? = nil, stopReason: StopReason? = nil) throws {
        try locked {
            var state = try readState()
            state.phase = phase
            state.error = error
            if let stopReason { state.stopReason = stopReason }
            try writeState(state)
        }
    }

    func shouldStop() throws -> Bool { try locked { try readState().stopRequested } }

    func control() throws -> (stop: Bool, paused: Bool?) {
        try locked {
            let state = try readState()
            return (state.stopRequested, state.requestedPaused)
        }
    }

    func keyDisplayPhase() throws -> SessionState.Phase {
        try locked {
            let state = try readState()
            if state.stopRequested { return .stopping }
            if state.phase == .recording && state.requestedPaused == true { return .paused }
            return state.phase
        }
    }

    func requestPaused(_ paused: Bool) throws {
        try locked {
            var state = try readState()
            guard (state.phase == .recording || state.phase == .paused), !state.stopRequested else {
                throw BridgeError("Recording transport is unavailable.")
            }
            state.requestedPaused = paused
            try writeState(state)
        }
    }

    func requestStop() throws {
        try locked {
            var state = try readState()
            if state.phase == .pending || state.phase == .recording || state.phase == .paused {
                state.stopRequested = true
                try writeState(state)
            }
        }
    }

    func status() throws -> SessionStatus {
        try locked {
            var state = try readState()
            if state.claimed && [.pending, .recording, .paused, .stopping].contains(state.phase), try takeLease() {
                defer { _ = flock(fd, LOCK_UN) }
                state.phase = .failed
                state.error = "Recording bridge exited before finalizing the session."
                try writeState(state)
            }
            return SessionStatus(phase: state.phase, error: state.error, stopReason: state.stopReason)
        }
    }

    private func withDestination(_ destination: String, body: (Int32, String) throws -> Void) throws {
        guard destination.hasPrefix("/"), let slash = destination.lastIndex(of: "/") else {
            throw BridgeError("Publish destination must be an absolute .mp4 path.")
        }
        let filename = String(destination[destination.index(after: slash)...])
        guard filename.hasSuffix(".mp4"), filename != ".mp4" else {
            throw BridgeError("Publish destination must be an absolute .mp4 path.")
        }
        let parent = slash == destination.startIndex ? "/" : String(destination[..<slash])
        let target = open(parent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard target >= 0 else { throw systemError("Open publish destination directory") }
        defer { close(target) }
        var info = stat()
        guard fstat(target, &info) == 0 else { throw systemError("Inspect publish destination directory") }
        var sessionInfo = stat()
        guard fstat(fd, &sessionInfo) == 0 else { throw systemError("Inspect session directory") }
        guard info.st_dev == sessionInfo.st_dev else {
            throw BridgeError("Publish destination must be on the same volume as the staged MP4.")
        }
        guard info.st_ino != sessionInfo.st_ino else {
            throw BridgeError("Publish destination must be outside the session directory.")
        }
        try body(target, filename)
    }

    func preflightPublish(to destination: String) throws {
        try withDestination(destination) { target, filename in
            guard faccessat(target, ".", W_OK | X_OK, AT_EACCESS) == 0 else {
                throw systemError("Publish destination directory is not writable")
            }
            var existing = stat()
            guard fstatat(target, filename, &existing, AT_SYMLINK_NOFOLLOW) != 0 else {
                throw BridgeError("Publish destination already exists.")
            }
            guard errno == ENOENT else { throw systemError("Inspect publish destination") }
        }
    }

    func publish(to destination: String) throws {
        try withDestination(destination) { target, filename in
            try locked {
                guard try takeLease() else { throw BridgeError("Recording session is still active.") }
                defer { _ = flock(fd, LOCK_UN) }
                var state = try readState()
                guard state.phase == .stopped else {
                    throw BridgeError("Only a stopped session can be published.")
                }

                guard let capture = try fileInfo(Self.captureName) else {
                    // A command may lose its response after the exclusive rename has succeeded.
                    var published = stat()
                    guard let prior = state.publication, prior.path == destination,
                          fstatat(target, filename, &published, AT_SYMLINK_NOFOLLOW) == 0,
                          published.st_dev == prior.device, published.st_ino == prior.inode,
                          published.st_size == prior.size else {
                        throw BridgeError("No matching staged or published MP4.")
                    }
                    try Self.checkFile(published, Self.captureName)
                    return
                }
                guard capture.st_size > 0 else { throw BridgeError("Staged MP4 is empty.") }
                state.publication = Publication(path: destination, device: capture.st_dev,
                                                inode: capture.st_ino, size: capture.st_size)
                try writeState(state)
                guard renameatx_np(fd, Self.captureName, target, filename, UInt32(RENAME_EXCL)) == 0 else {
                    switch errno {
                    case EEXIST, ENOTEMPTY: throw BridgeError("Publish destination already exists. The staged MP4 was retained.")
                    case EXDEV: throw BridgeError("Publish destination must be on the same volume as the staged MP4.")
                    default: throw systemError("Publish staged MP4")
                    }
                }
            }
        }
    }

    func cleanup() throws {
        try locked {
            guard try takeLease() else { throw BridgeError("Recording session is still active.") }
            defer { _ = flock(fd, LOCK_UN) }
            let scanFD = dup(fd)
            guard scanFD >= 0 else { throw systemError("Duplicate directory handle") }
            guard let scan = fdopendir(scanFD) else {
                let error = systemError("Read session directory")
                close(scanFD)
                throw error
            }
            defer { closedir(scan) }
            while true {
                errno = 0
                guard let entry = readdir(scan) else {
                    if errno != 0 { throw systemError("Read session directory entry") }
                    break
                }
                let length = Int(entry.pointee.d_namlen)
                let entryName = withUnsafeBytes(of: &entry.pointee.d_name) { String(decoding: $0.prefix(length), as: UTF8.self) }
                if entryName == "." || entryName == ".." { continue }
                guard Self.knownFiles.contains(entryName) else { throw BridgeError("Unexpected file in session directory.") }
                _ = try fileInfo(entryName)
            }
            for file in [Self.captureName, Self.watermarkName, Self.nextName, Self.stateName, Self.tokenName] {
                try removeFile(file)
            }
            guard unlinkat(base, name, AT_REMOVEDIR) == 0 else { throw systemError("Remove session directory") }
        }
    }
}
