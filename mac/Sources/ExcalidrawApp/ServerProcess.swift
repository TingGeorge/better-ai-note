#if os(macOS)
import BridgeCore
import Foundation

/// After the shell's last request to the server ends, the server may still be busy with it: after
/// a Cancel it stops the agent and writes the log line and the note's memory. Closing its stdin
/// ends it at once, so a restart waits this long after the last request, and settings committed
/// meanwhile (several fields one after another) make one restart.
let serverRestartDelay: Duration = .seconds(3)

/// Invic becoming active again re-checks Claude Code at most this often: a look may ask the login
/// shell (`zsh -i -l`, which runs the user's profile), and switching apps can come every second.
let quietRecheckInterval: TimeInterval = 30

/// The bundled Bun server (`Contents/MacOS/invic-server`), running while the app runs, started
/// with the user's settings in its environment.
/// The server ends itself when its stdin closes. Only this app holds the write end of that pipe,
/// so the server goes away however the app ends, `kill -9` included.
@MainActor
final class ServerProcess {
    /// Sent as "Authorization: Bearer <token>" with every request. New at each launch; it stays
    /// in memory only, never in a file or a log.
    let token = randomToken()
    /// Where the running server listens; nil while it is not running.
    private(set) var baseURL: URL?
    /// Called when what the page shows changes: a look for Claude Code starts or its check ends,
    /// the speech-to-text key has been read.
    var onStateChange: (() -> Void)?

    private let store: Store
    private let keyStore: STTKeyStore
    private let serverExecutable: URL?
    private let findClaudeInUsualPlaces: @Sendable () -> String?
    private let restartDelay: Duration

    private var process: Process?
    private var stdinWriter: FileHandle?
    private var restartedAfterCrash = false
    /// start() was called and stop() was not: the server should run
    private var shouldRun = false
    /// The first launch waits for the key and the first look for claude, which it needs
    private var hasLaunched = false
    /// The CLAUDE_CODE_PATH the running server got
    private var serverClaudePath: String?

    /// Requests sent to the server that have not been answered yet; a restart waits for them.
    private var runningRequests = 0
    private var restartPending = false
    private var delayedRestart: Task<Void, Never>?
    private var waitingForRestart: [CheckedContinuation<Void, Never>] = []

    /// The claude in use: the location chosen in Settings, else found in the usual places.
    private(set) var claudePath: String?
    private var hasLookedForClaude = false
    /// The Setup check of claudePath; nil while it runs.
    private(set) var claudeCheck: ClaudeCodeCheck?
    /// Tells a look's result from that of a newer look started meanwhile.
    private var looksStarted = 0

    /// The speech-to-text key, read once per launch. Never logged and never sent to the page.
    private(set) var sttKey: STTKeyRead = .notSet
    private var hasReadSTTKey = false
    /// Tells the launch read from a key saved while it waited (for a Keychain dialog, say).
    private var sttKeySaves = 0

    /// The defaults are the real ones; tests pass fakes, so that no test touches the Keychain or
    /// the user's claude.
    init(
        store: Store, keyStore: STTKeyStore = .keychain, serverExecutable: URL? = bundledServerExecutable(),
        findClaude: @escaping @Sendable () -> String? = { findClaude() }, restartDelay: Duration = serverRestartDelay
    ) {
        self.store = store
        self.keyStore = keyStore
        self.serverExecutable = serverExecutable
        self.findClaudeInUsualPlaces = findClaude
        self.restartDelay = restartDelay
    }

    /// At launch: reads the key and looks for claude, both off the main thread (a Keychain dialog
    /// never holds up the window), then starts the server with them.
    func start() {
        shouldRun = true
        let savesBefore = sttKeySaves
        let read = keyStore.read
        Task {
            let key = await runInBackground(read)
            // A key saved while the read waited is newer
            if sttKeySaves == savesBefore {
                sttKey = key
            }
            hasReadSTTKey = true
            onStateChange?()
            launchWhenReady()
        }
        lookForClaude()
    }

    func stop() {
        shouldRun = false
        delayedRestart?.cancel()
        delayedRestart = nil
        endServer()
    }

    /// For settings that the server reads at start (its environment). It happens
    /// restartDelay after the last request to the server ended (see serverRestartDelay).
    func restart() {
        restartPending = true
        scheduleRestart()
    }

    /// Around every request to the server, so that restart() can wait for it.
    func requestStarted() {
        runningRequests += 1
        delayedRestart?.cancel()
        delayedRestart = nil
    }

    func requestFinished() {
        runningRequests -= 1
        scheduleRestart()
    }

    /// Returns once no restart is pending: at once when none is. A settings message still being
    /// applied (its key going to the Keychain) may ask for one: it is waited for first.
    func restartFinished() async {
        await settingsApplied()
        guard restartPending else { return }

        await withCheckedContinuation { waitingForRestart.append($0) }
    }

    /// Returns once the settings messages sent so far are applied (their key written to the
    /// Keychain): at once when none is pending.
    func settingsApplied() async {
        _ = await settingsBeingApplied?.value
    }

    /// A settings message is still being applied (isApplyingSettings): voice input waits for it.
    var isApplyingSettings: Bool { settingsPending > 0 }

    /// The last settings message, applied or being applied; the next one waits for it, so they
    /// apply in the order the page sent them (each reads what the one before saved).
    private var settingsBeingApplied: Task<BridgeError?, Never>?
    /// Settings messages sent and not applied yet.
    private var settingsPending = 0

    /// The page's "settings" message (see the contract in CanvasController.swift): saves what it
    /// changes, and restarts the server for a changed speech-to-text setting. The key is written
    /// off the main thread (a Keychain dialog can keep it waiting). The task's value is what went
    /// wrong with the key, if anything. Queued at once, so messages apply in the order of the calls.
    func applySettings(_ message: [String: Any]) -> Task<BridgeError?, Never> {
        let previous = settingsBeingApplied
        settingsPending += 1
        let this = Task {
            _ = await previous?.value
            let problem = await applySettingsInOrder(message)
            settingsPending -= 1
            return problem
        }
        settingsBeingApplied = this
        return this
    }

    private func applySettingsInOrder(_ message: [String: Any]) async -> BridgeError? {
        let before = store.settings
        var change = parseSettingsMessage(message, current: before)

        var problem: BridgeError?
        var savedKey = false
        switch change.key {
        case .unchanged:
            break
        case .replace(let key):
            if sttKey != .set(key) {
                problem = await saveSTTKey(key)
                savedKey = problem == nil
            }
        case .delete:
            if sttKey != .notSet {
                problem = await saveSTTKey(nil)
                savedKey = problem == nil
            }
        }

        // The old key must never go to another place: if it could not be replaced or deleted,
        // the base URL stays
        let isNewOrigin = sttOrigin(change.settings.sttBaseURL) != sttOrigin(before.sttBaseURL)
        if problem != nil && isNewOrigin {
            change.settings.sttBaseURL = before.sttBaseURL
        }

        // Choose Location… may have saved a claude while the key was being written
        change.settings.claudeCodePath = store.settings.claudeCodePath
        store.setSettings(change.settings)
        let sttChanged = change.settings.sttBaseURL != before.sttBaseURL || change.settings.sttModel != before.sttModel
        if sttChanged || savedKey {
            restart()
        }
        return problem
    }

    /// Looks for claude off the main thread (the location chosen in Settings while it is an
    /// executable file, else the usual places, else the login shell), then checks it. A path other
    /// than the running server's restarts the server.
    func lookForClaude() {
        claudeCheck = nil
        onStateChange?()
        findAndCheckClaude()
    }

    /// Invic became the active app again while the check shows a problem: the user may have
    /// fixed it meanwhile (installed claude, signed in). Looks again without the "checking" state,
    /// so the Setup check keeps its last result on screen until the new one is in.
    func recheckClaudeQuietly() {
        guard let claudeCheck, claudeCheck.state != .found, !isLookingForClaude else { return }

        let now = ProcessInfo.processInfo.systemUptime
        if let last = lastQuietRecheck, now - last < quietRecheckInterval {
            return
        }

        lastQuietRecheck = now
        findAndCheckClaude()
    }

    /// A look started by lookForClaude or recheckClaudeQuietly has not ended yet.
    private var isLookingForClaude = false
    /// When the last quiet re-check started (ProcessInfo.systemUptime); nil before the first.
    private var lastQuietRecheck: TimeInterval?

    private func findAndCheckClaude() {
        isLookingForClaude = true
        looksStarted += 1
        let thisLook = looksStarted
        let chosen = store.settings.claudeCodePath
        let find = findClaudeInUsualPlaces
        Task {
            let path = await runInBackground { usableChosenClaude(chosen) ?? find() }
            // A newer look (Check Again, a new location) has replaced this one
            guard thisLook == looksStarted else { return }

            claudePath = path
            hasLookedForClaude = true
            if hasLaunched && path != serverClaudePath {
                restart()
            } else {
                launchWhenReady()
            }

            let check = await checkClaudeCode(at: path)
            guard thisLook == looksStarted else { return }

            isLookingForClaude = false
            claudeCheck = check
            onStateChange?()
        }
    }

    private func saveSTTKey(_ key: String?) async -> BridgeError? {
        let save = keyStore.save
        if let problem = await runInBackground({ save(key) }) {
            return problem
        }

        sttKey = key.map { .set($0) } ?? .notSet
        sttKeySaves += 1
        return nil
    }

    private func scheduleRestart() {
        delayedRestart?.cancel()
        delayedRestart = nil
        guard restartPending && runningRequests == 0 else { return }

        let delay = restartDelay
        delayedRestart = Task {
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }

            restartNow()
        }
    }

    private func restartNow() {
        guard restartPending && runningRequests == 0 else { return }

        restartPending = false
        delayedRestart = nil
        endServer()
        restartedAfterCrash = false
        // Not launched yet (still reading the key or looking for claude): that launch takes the
        // new settings
        if hasLaunched && shouldRun {
            launch()
        }

        let waiting = waitingForRestart
        waitingForRestart = []
        waiting.forEach { $0.resume() }
    }

    private func launchWhenReady() {
        guard shouldRun && !hasLaunched && hasReadSTTKey && hasLookedForClaude else { return }

        hasLaunched = true
        launch()
    }

    private func launch() {
        // Also without a bundled server (swift build): the page shows what was found
        guard let executable = serverExecutable else {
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
        // Not found: the server still starts; the Setup check tells the user
        environment["CLAUDE_CODE_PATH"] = claudePath
        // Empty or missing: the server answers stt_not_configured
        environment["STT_BASE_URL"] = store.settings.sttBaseURL
        environment["STT_MODEL"] = store.settings.sttModel
        if case .set(let key) = sttKey {
            environment["STT_API_KEY"] = key
        } else {
            environment["STT_API_KEY"] = nil
        }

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
        serverClaudePath = claudePath
        baseURL = URL(string: "http://127.0.0.1:\(port)")
        NSLog("Invic: server started on 127.0.0.1:\(port), claude: \(claudePath ?? "not found")")
    }

    private func endServer() {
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
        guard !restartedAfterCrash && shouldRun else { return }

        restartedAfterCrash = true
        launch()
    }
}

/// Contents/MacOS/invic-server, or INVIC_SERVER_PATH for development.
func bundledServerExecutable() -> URL? {
    if let path = ProcessInfo.processInfo.environment["INVIC_SERVER_PATH"], !path.isEmpty {
        return FileManager.default.isExecutableFile(atPath: path) ? URL(fileURLWithPath: path) : nil
    }
    return Bundle.main.url(forAuxiliaryExecutable: "invic-server")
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
func findClaude() -> String? {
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

// Runs off the main thread (ServerProcess.lookForClaude); waits up to 5 s for the shell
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
