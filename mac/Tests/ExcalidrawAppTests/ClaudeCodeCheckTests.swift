// Run: cd mac && swift test
// The checks run fake claude scripts written under $TMPDIR, never the real claude.
import Foundation
import Testing

@testable import ExcalidrawApp

/// A shell script standing in for claude in a new folder under $TMPDIR (the caller removes the
/// folder). `--version` runs `versionCommand`; `auth status --json` prints `authStatus` and exits
/// with `authExit`. Every run appends its arguments to calls.txt next to it.
func fakeClaude(versionCommand: String, authStatus: String = "", authExit: Int = 0) throws -> URL {
    let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("invic-claude-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let script = folder.appendingPathComponent("claude")
    let text = """
        #!/bin/sh
        echo "$*" >> '\(folder.path)/calls.txt'
        if [ "$1" = "--version" ]; then \(versionCommand); exit 0; fi
        echo '\(authStatus)'
        exit \(authExit)
        """
    try Data(text.utf8).write(to: script)
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: script.path)
    return script
}

func fakeClaude(version: String, authStatus: String = "", authExit: Int = 0) throws -> URL {
    try fakeClaude(versionCommand: "echo '\(version)'", authStatus: authStatus, authExit: authExit)
}

func removeFolder(of script: URL) {
    try? FileManager.default.removeItem(at: script.deletingLastPathComponent())
}

private func calls(of script: URL) throws -> [String] {
    let log = script.deletingLastPathComponent().appendingPathComponent("calls.txt")
    return try String(contentsOf: log, encoding: .utf8).split(separator: "\n").map(String.init)
}

struct ClaudeCodeCheckTests {
    @Test func readsTheVersionClaudePrints() {
        #expect(claudeCodeVersion(fromVersionOutput: "2.1.332 (Claude Code)\n") == "2.1.332")
        #expect(claudeCodeVersion(fromVersionOutput: "2.1.400-beta.1 (Claude Code)") == "2.1.400")
        #expect(claudeCodeVersion(fromVersionOutput: "2.1.400.7 (Claude Code)") == "2.1.400.7")
        #expect(claudeCodeVersion(fromVersionOutput: "Update available!\n2.1.400 (Claude Code)\n") == "2.1.400")
        #expect(claudeCodeVersion(fromVersionOutput: "2.1.332\n") == nil)
        #expect(claudeCodeVersion(fromVersionOutput: "Python 3.12.1 (Claude Code)") == nil)
        #expect(claudeCodeVersion(fromVersionOutput: "") == nil)
    }

    @Test func comparesVersionsAsNumbers() {
        #expect(isVersion("2.1.332", atLeast: "2.1.332"))
        #expect(isVersion("2.1.1000", atLeast: "2.1.332"))
        #expect(isVersion("3.0.0", atLeast: "2.1.332"))
        #expect(isVersion("2.1.332.1", atLeast: "2.1.332"))
        #expect(!isVersion("2.1.200", atLeast: "2.1.332"))
        #expect(!isVersion("1.9.999", atLeast: "2.1.332"))
    }

    @Test func loggedInWinsOverTheExitStatus() {
        #expect(!isSignedIn((output: #"{"loggedIn": false}"#, status: 0)))
        #expect(isSignedIn((output: #"{"loggedIn": true}"#, status: 1)))
        #expect(isSignedIn((output: "Logged in", status: 0)))
        #expect(!isSignedIn((output: "Not logged in", status: 1)))
    }

    @Test func noPathIsNotFound() async {
        let check = await checkClaudeCode(at: nil)

        #expect(check == ClaudeCodeCheck(state: .notFound))
    }

    @Test func aCurrentSignedInClaudeIsFound() async throws {
        let claude = try fakeClaude(version: "2.1.332 (Claude Code)", authStatus: #"{"loggedIn": true}"#)
        defer { removeFolder(of: claude) }

        let check = await checkClaudeCode(at: claude.path)

        #expect(check == ClaudeCodeCheck(state: .found, version: "2.1.332", signedIn: true))
        #expect(try calls(of: claude) == ["--version", "auth status --json"])
    }

    @Test func aSignedOutClaudeIsNotSignedIn() async throws {
        let claude = try fakeClaude(
            version: "2.1.400 (Claude Code)", authStatus: #"{"loggedIn": false}"#, authExit: 1)
        defer { removeFolder(of: claude) }

        let check = await checkClaudeCode(at: claude.path)

        #expect(check == ClaudeCodeCheck(state: .notSignedIn, version: "2.1.400", signedIn: false))
    }

    @Test func anOldClaudeIsNeverAskedAboutSignIn() async throws {
        let claude = try fakeClaude(version: "2.1.200 (Claude Code)", authStatus: #"{"loggedIn": true}"#)
        defer { removeFolder(of: claude) }

        let check = await checkClaudeCode(at: claude.path)

        #expect(check == ClaudeCodeCheck(state: .versionTooOld, version: "2.1.200"))
        #expect(try calls(of: claude) == ["--version"])
    }

    @Test func aFileThatIsNotClaudeCodeSaysSo() async throws {
        let notClaude = try fakeClaude(version: "hello")
        defer { removeFolder(of: notClaude) }
        let notExecutable = notClaude.deletingLastPathComponent().appendingPathComponent("calls.txt")

        let wrongProgram = await checkClaudeCode(at: notClaude.path)
        let cannotRun = await checkClaudeCode(at: notExecutable.path)

        #expect(wrongProgram == ClaudeCodeCheck(state: .notClaudeCode))
        #expect(cannotRun == ClaudeCodeCheck(state: .notClaudeCode))
    }

    @Test func endlessOutputIsCutOffAndIsNotClaudeCode() async throws {
        let chatty = try fakeClaude(versionCommand: "exec /usr/bin/yes")
        defer { removeFolder(of: chatty) }
        let started = Date()

        let check = await checkClaudeCode(at: chatty.path)

        #expect(check == ClaudeCodeCheck(state: .notClaudeCode))
        #expect(Date().timeIntervalSince(started) < 5)
    }

    @Test func aClaudeThatHangsAndIgnoresSIGTERMIsNotResponding() async throws {
        let stuck = try fakeClaude(versionCommand: "trap '' TERM; while :; do :; done")
        defer { removeFolder(of: stuck) }
        let started = Date()

        let check = await checkClaudeCode(at: stuck.path, timeout: 0.5)

        #expect(check == ClaudeCodeCheck(state: .notResponding))
        // The timeout, then up to a second for SIGTERM and one for SIGKILL
        #expect(Date().timeIntervalSince(started) < 4)
    }

    @Test func aChosenLocationCountsOnlyWhileItIsAnExecutableFile() throws {
        let claude = try fakeClaude(version: "2.1.332 (Claude Code)")
        defer { removeFolder(of: claude) }
        let folder = claude.deletingLastPathComponent()

        #expect(usableChosenClaude(claude.path) == claude.path)
        #expect(usableChosenClaude(folder.path) == nil)
        #expect(usableChosenClaude(folder.appendingPathComponent("calls.txt").path) == nil)
        #expect(usableChosenClaude(folder.appendingPathComponent("gone").path) == nil)
        #expect(usableChosenClaude(nil) == nil)
    }
}
