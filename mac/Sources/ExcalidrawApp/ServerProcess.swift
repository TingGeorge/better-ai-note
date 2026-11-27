#if os(macOS)
import BridgeCore
import Foundation

/// The bundled Bun server (`Contents/MacOS/invic-server`), running while the app runs.
/// The server ends itself when its stdin closes. Only this app holds the write end of that pipe,
/// so the server goes away however the app ends, `kill -9` included.
@MainActor
final class ServerProcess {
    /// Sent as "Authorization: Bearer <token>" with every request. New at each launch; it stays
    /// in memory only, never in a file or a log.
    let token = randomToken()
    /// Where the running server listens; nil while it is not running.
    private(set) var baseURL: URL?

    private var process: Process?
    private var stdinWriter: FileHandle?
    private var restartedAfterCrash = false
    /// Looked up once per launch (the login shell is slow), and again by restart().
    private(set) var claudePath: String?
    private(set) var hasLookedForClaude = false
    /// Called after each look for Claude Code (the status bar shows the result).
    var onClaudeLookup: (() -> Void)?

    func start() {
        // Also without a bundled server (swift build): the status bar shows what was found
        if !hasLookedForClaude {
            claudePath = findClaude()
            hasLookedForClaude = true
            onClaudeLookup?()
        }

        guard let executable = serverExecutable() else {
            NSLog("Invic: no bundled server (Contents/MacOS/invic-server or INVIC_SERVER_PATH); continuing without it")
            return
        }

        let logDirectory = AppPaths.supportDirectory.appendingPathComponent("Logs", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: logDirectory, withIntermediateDirectories: true)
        } catch {
            NSLog("Invic: could not create \(logDirectory.path): \(error)")
        }

        var environment = ProcessInfo.processInfo.environment
        environment["ACCESS_TOKEN"] = token
        environment["INVIC_HOME"] = AppPaths.supportDirectory.path
        environment["LOG_DIR"] = logDirectory.path
        // Not found: the server still starts; the Setup check (part 7) tells the user
        environment["CLAUDE_CODE_PATH"] = claudePath

        // Picked last, so as little time as possible passes before the server binds it
        guard let port = freeLocalPort() else {
            NSLog("Invic: no free local port for the server; continuing without it")
            return
        }
        environment["PORT"] = String(port)

        let stdin = Pipe()
        // Only this app may hold the write end: if the server itself or any process started later
        // inherited it, the pipe would never close and the server could outlive the app
        _ = fcntl(stdin.fileHandleForWriting.fileDescriptor, F_SETFD, FD_CLOEXEC)

        let server = Process()
        server.executableURL = executable
        server.environment = environment
        // Its own folder, never `/` or wherever the app was started from
        server.currentDirectoryURL = AppPaths.supportDirectory
        server.standardInput = stdin
        server.terminationHandler = { [weak self] exited in
            Task { @MainActor in self?.serverExited(exited) }
        }
        do {
            try server.run()
        } catch {
            NSLog("Invic: could not start the server at \(executable.path): \(error)")
            return
        }

        process = server
        stdinWriter = stdin.fileHandleForWriting
        baseURL = URL(string: "http://127.0.0.1:\(port)")
        NSLog("Invic: server started on 127.0.0.1:\(port), claude: \(claudePath ?? "not found")")
    }

    /// For settings that the server reads at start (its environment). Looks for claude again:
    /// the change may be the user fixing where it is.
    // ponytail: does not wait for requests still running; a restart mid-request ends that request
    // as agent_failed
    func restart() {
        stop()
        restartedAfterCrash = false
        hasLookedForClaude = false
        start()
    }

    func stop() {
        guard let server = process else { return }

        // Cleared first, so the exit that follows is not taken for a crash
        process = nil
        baseURL = nil
        try? stdinWriter?.close()
        stdinWriter = nil
        server.terminate()
    }

    private func serverExited(_ exited: Process) {
        // A server that stop() ended, or an older one replaced by restart()
        guard exited === process else { return }

        process = nil
        baseURL = nil
        try? stdinWriter?.close()
        stdinWriter = nil
        let reason = exited.terminationReason == .uncaughtSignal ? "signal" : "exit code"
        NSLog("Invic: server exited unexpectedly (\(reason) \(exited.terminationStatus))")

        // Once only: a server that keeps crashing would otherwise restart forever
        guard !restartedAfterCrash else { return }

        restartedAfterCrash = true
        start()
    }

    private func serverExecutable() -> URL? {
        if let path = ProcessInfo.processInfo.environment["INVIC_SERVER_PATH"], !path.isEmpty {
            return FileManager.default.isExecutableFile(atPath: path) ? URL(fileURLWithPath: path) : nil
        }
        return Bundle.main.url(forAuxiliaryExecutable: "invic-server")
    }
}

/// 32 random bytes as hex. The default generator (SystemRandomNumberGenerator) is
/// cryptographically secure on macOS.
private func randomToken() -> String {
    return (0..<32).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max)) }.joined()
}

/// A port nothing on 127.0.0.1 listens on right now.
// ponytail: another program can take it between here and the server's bind; the server then
// exits and is restarted once on a newly picked port
private func freeLocalPort() -> UInt16? {
    let socketFD = socket(AF_INET, SOCK_STREAM, 0)
    guard socketFD >= 0 else { return nil }
    defer { close(socketFD) }

    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_addr.s_addr = inet_addr("127.0.0.1")
    address.sin_port = 0
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let bound = withUnsafeMutablePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { generic in
            bind(socketFD, generic, length) == 0 && getsockname(socketFD, generic, &length) == 0
        }
    }
    guard bound else { return nil }

    return UInt16(bigEndian: address.sin_port)
}

/// Claude Code's executable. An app opened from Finder does not get the shell's PATH, so look in
/// the usual install places first, then ask the user's shell.
private func findClaude() -> String? {
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    let usualPlaces = [
        "\(home)/.local/bin/claude",
        "\(home)/.claude/local/claude",
        "/opt/homebrew/bin/claude",
        "/usr/local/bin/claude",
    ]
    if let found = usualPlaces.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) {
        return found
    }
    return askLoginShellForClaude()
}

// ponytail: blocks the main thread at launch for up to 5 s, and only when claude is not in a
// usual place; move it off the main thread if that turns out to be noticeable
private func askLoginShellForClaude() -> String? {
    let shell = Process()
    shell.executableURL = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh")
    // Interactive too: PATH from nvm, fnm, volta and the like is often set only in ~/.zshrc
    shell.arguments = ["-i", "-l", "-c", "command -v claude"]
    let output = Pipe()
    shell.standardOutput = output
    shell.standardInput = FileHandle.nullDevice
    shell.standardError = FileHandle.nullDevice
    do {
        try shell.run()
    } catch {
        NSLog("Invic: could not ask the login shell for claude: \(error)")
        return nil
    }

    // Reading ends at end of file, not when the shell exits: a background job started by the
    // profile can keep the pipe open. So the wait is on the read, on another thread.
    // ponytail: after a timeout that thread stays blocked until the pipe closes
    nonisolated(unsafe) var text = ""
    let finishedReading = DispatchSemaphore(value: 0)
    DispatchQueue.global().async {
        text = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        finishedReading.signal()
    }
    if finishedReading.wait(timeout: .now() + 5) == .timedOut {
        shell.terminate()
        NSLog("Invic: the login shell did not answer where claude is within 5 s")
        return nil
    }

    // The last line, because a profile may print things first. `command -v` prints a bare name
    // for an alias or function, so only an absolute path to an executable counts.
    let lastLine = text.split(separator: "\n").last.map { $0.trimmingCharacters(in: .whitespaces) }
    guard let path = lastLine, path.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: path) else {
        return nil
    }
    return path
}
#endif
