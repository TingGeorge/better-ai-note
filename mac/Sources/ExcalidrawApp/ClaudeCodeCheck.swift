#if os(macOS)
import Foundation

/// The oldest Claude Code the AI features run on: the version the Agent SDK (0.3.332) was measured
/// with. Newer versions are taken to work too.
let minimumClaudeCodeVersion = "2.1.332"

/// Each run of claude gets this long. A first run of a newly installed claude can take seconds
/// while macOS scans it.
let claudeRunTimeout: TimeInterval = 10

/// `--version` and `auth status` print well under 1 KB; a program printing more is not claude
/// (a chosen `/usr/bin/yes` writes gigabytes a second).
private let maxClaudeOutputBytes = 64 * 1024

/// How long a program that ignored SIGTERM gets before SIGKILL, and SIGKILL before giving up.
private let killGraceSeconds: TimeInterval = 1

/// The Setup check's result for one claude executable (or none).
struct ClaudeCodeCheck: Equatable {
    enum State: String {
        /// Everything checks out: found, new enough, signed in
        case found
        case notFound = "not_found"
        /// The file does not answer `--version` the way Claude Code does, or cannot be run
        case notClaudeCode = "not_claude_code"
        /// claude did not answer `--version` or `auth status` in time
        case notResponding = "not_responding"
        case versionTooOld = "version_too_old"
        case notSignedIn = "not_signed_in"
    }

    var state: State
    /// "2.1.332", once `claude --version` answered
    var version: String?
    /// nil when not checked
    var signedIn: Bool?
}

/// Checks the claude at `path` by running it twice, off the main thread: `--version`, then
/// `auth status --json`. Neither sends anything to a model nor needs the user.
func checkClaudeCode(at path: String?, timeout: TimeInterval = claudeRunTimeout) async -> ClaudeCodeCheck {
    guard let path else {
        return ClaudeCodeCheck(state: .notFound)
    }

    let version: String
    switch await runInBackground({ runAndWait(path, ["--version"], timeout: timeout) }) {
    case .timedOut:
        return ClaudeCodeCheck(state: .notResponding)
    case .failed:
        return ClaudeCodeCheck(state: .notClaudeCode)
    case .finished(let output, _):
        guard let found = claudeCodeVersion(fromVersionOutput: output) else {
            return ClaudeCodeCheck(state: .notClaudeCode)
        }
        version = found
    }

    // An older claude may not know `auth status` and take the two words as a prompt for the model
    guard isVersion(version, atLeast: minimumClaudeCodeVersion) else {
        return ClaudeCodeCheck(state: .versionTooOld, version: version)
    }

    switch await runInBackground({ runAndWait(path, ["auth", "status", "--json"], timeout: timeout) }) {
    case .timedOut, .failed:
        return ClaudeCodeCheck(state: .notResponding, version: version)
    case .finished(let output, let status):
        let signedIn = isSignedIn((output: output, status: status))
        return ClaudeCodeCheck(state: signedIn ? .found : .notSignedIn, version: version, signedIn: signedIn)
    }
}

/// The claude chosen in Settings, while it is still an executable file. A chosen file that is gone
/// (say the versioned file a `claude update` removed) gives way to the usual places.
func usableChosenClaude(_ path: String?) -> String? {
    guard let path else {
        return nil
    }

    var isFolder: ObjCBool = false
    let exists = FileManager.default.fileExists(atPath: path, isDirectory: &isFolder)
    let isExecutableFile = exists && !isFolder.boolValue && FileManager.default.isExecutableFile(atPath: path)
    return isExecutableFile ? path : nil
}

/// The version from `claude --version`, which prints "2.1.332 (Claude Code)": the leading digits
/// and dots of the line marked "(Claude Code)", so "2.1.400-beta.1" gives "2.1.400". nil when no
/// line has one: the file is not Claude Code.
func claudeCodeVersion(fromVersionOutput output: String) -> String? {
    for line in output.split(whereSeparator: \.isNewline) where line.contains("(Claude Code)") {
        let token = line.split(separator: " ").first ?? ""
        let leading = token.prefix { $0.isASCII && ($0.isNumber || $0 == ".") }
        let parts = leading.split(separator: ".", omittingEmptySubsequences: false)
        let isNumbered = parts.count >= 2 && parts.allSatisfy { !$0.isEmpty }
        if isNumbered {
            return String(leading)
        }
    }

    return nil
}

/// Compares dotted version numbers part by part, as numbers: "2.1.1000" is newer than "2.1.332".
func isVersion(_ version: String, atLeast minimum: String) -> Bool {
    let have = version.split(separator: ".").map { Int($0) ?? 0 }
    let need = minimum.split(separator: ".").map { Int($0) ?? 0 }
    for index in 0..<max(have.count, need.count) {
        let part = index < have.count ? have[index] : 0
        let needed = index < need.count ? need[index] : 0
        if part != needed {
            return part > needed
        }
    }

    return true
}

/// Reads `claude auth status --json`: {"loggedIn": true, …} (the rest holds the account's email,
/// never kept or logged). Signed out, it prints loggedIn false and exits with 1, so loggedIn wins
/// over the exit status. Output that is not that JSON falls back to the exit status.
func isSignedIn(_ run: (output: String, status: Int32)) -> Bool {
    let data = Data(run.output.utf8)
    let answer = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    if let loggedIn = answer?["loggedIn"] as? Bool {
        return loggedIn
    }

    NSLog("Invic: claude auth status printed no loggedIn (exit status %d)", run.status)
    return run.status == 0
}

/// Blocking work (running a program, a Keychain read that may wait for a dialog) on a GCD thread,
/// not on one of Swift's few shared ones.
func runInBackground<Result>(_ work: @escaping @Sendable () -> Result) async -> Result {
    await withCheckedContinuation { continuation in
        DispatchQueue.global().async {
            continuation.resume(returning: work())
        }
    }
}

enum ProgramRun {
    case finished(output: String, status: Int32)
    case timedOut
    /// Could not start, or printed more than maxClaudeOutputBytes
    case failed
}

/// Runs a program with the app's own environment, as the server will (USER matters: claude finds
/// its sign-in in the Keychain under it). Every wait has a bound.
private func runAndWait(_ path: String, _ arguments: [String], timeout: TimeInterval) -> ProgramRun {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = arguments
    process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    let output = Pipe()
    process.standardOutput = output
    process.standardInput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    let exited = DispatchSemaphore(value: 0)
    process.terminationHandler = { _ in exited.signal() }
    do {
        try process.run()
    } catch {
        NSLog("Invic: could not run %@: %@", path, error.localizedDescription)
        return .failed
    }

    // Read on another thread, so that the waits below have a bound
    // ponytail: if a child of the program keeps the pipe open, that thread stays blocked until it
    // closes
    nonisolated(unsafe) var data = Data()
    let finishedReading = DispatchSemaphore(value: 0)
    DispatchQueue.global().async {
        let reader = output.fileHandleForReading
        while data.count < maxClaudeOutputBytes {
            let chunk = reader.availableData
            if chunk.isEmpty {
                break
            }
            data.append(chunk)
        }
        finishedReading.signal()
    }

    let deadline = DispatchTime.now() + timeout
    let command = "\(path) \(arguments.joined(separator: " "))"
    guard finishedReading.wait(timeout: deadline) == .success else {
        NSLog("Invic: %@ did not finish within %ld s", command, Int(timeout))
        stop(process, exited: exited)
        return .timedOut
    }

    if data.count >= maxClaudeOutputBytes {
        NSLog("Invic: %@ printed more than %ld bytes", command, maxClaudeOutputBytes)
        stop(process, exited: exited)
        return .failed
    }

    // Output ended: the program is exiting
    guard exited.wait(timeout: deadline) == .success else {
        NSLog("Invic: %@ closed its output but did not exit within %ld s", command, Int(timeout))
        stop(process, exited: exited)
        return .timedOut
    }
    return .finished(output: String(decoding: data, as: UTF8.self), status: process.terminationStatus)
}

/// SIGTERM, then SIGKILL for a program that ignores it.
private func stop(_ process: Process, exited: DispatchSemaphore) {
    process.terminate()
    if exited.wait(timeout: .now() + killGraceSeconds) == .success {
        return
    }

    kill(process.processIdentifier, SIGKILL)
    if exited.wait(timeout: .now() + killGraceSeconds) == .timedOut {
        let path = process.executableURL?.path ?? "?"
        NSLog("Invic: %@ (pid %d) did not end after SIGKILL", path, process.processIdentifier)
    }
}
#endif
