// Run: cd mac && swift test
// ServerProcess with fakes: a key store in memory (never the Keychain), a shell script as the
// server, no lookup of the real claude. In StoreTests' suite, because INVIC_HOME is one
// process-wide variable and those tests run one at a time.
import BridgeCore
import Foundation
import Testing

@testable import ExcalidrawApp

/// The saved key, in memory.
private final class FakeKeyStore: @unchecked Sendable {
    var key: String?
    var saves = 0

    init(key: String?) {
        self.key = key
    }

    var store: STTKeyStore {
        STTKeyStore(
            read: { self.key.map { .set($0) } ?? .notSet },
            save: { newKey in
                self.key = newKey
                self.saves += 1
                return nil
            })
    }
}

/// A new app folder (INVIC_HOME) with a fake server in it that writes "<STT_MODEL> <STT_API_KEY>
/// <STT_BASE_URL>" to starts.txt each time it starts, then waits for its stdin to close.
private struct FakeServer {
    let folder: URL
    let script: URL
    var startsFile: URL { folder.appendingPathComponent("starts.txt") }

    init() throws {
        folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("invic-server-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        setenv("INVIC_HOME", folder.path, 1)
        script = folder.appendingPathComponent("fake-server")
        let text = """
            #!/bin/sh
            echo "$STT_MODEL $STT_API_KEY $STT_BASE_URL" >> '\(folder.path)/starts.txt'
            exec /bin/cat
            """
        try Data(text.utf8).write(to: script)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: script.path)
    }

    var starts: [String] {
        let text = (try? String(contentsOf: startsFile, encoding: .utf8)) ?? ""
        return text.split(separator: "\n").map(String.init)
    }
}

private let shortDelay: Duration = .milliseconds(200)

/// Polls `condition` on the main actor until it holds or `seconds` pass.
@MainActor
private func eventually(within seconds: Double = 5, _ condition: () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline {
        if condition() {
            return true
        }
        try? await Task.sleep(for: .milliseconds(50))
    }
    return condition()
}

extension StoreTests {
    @Test func aRestartWaitsForTheRunningRequestAndChangesMakeOneRestart() async throws {
        let fake = try FakeServer()
        defer { try? FileManager.default.removeItem(at: fake.folder) }
        let keys = FakeKeyStore(key: "k1")
        let server = ServerProcess(
            store: Store(), keyStore: keys.store, serverExecutable: fake.script, findClaude: { nil },
            restartDelay: shortDelay)
        defer { server.stop() }
        server.start()
        #expect(await eventually { fake.starts.count == 1 })

        server.requestStarted()
        _ = await server.applySettings(["sttModel": "m1"]).value
        _ = await server.applySettings(["sttModel": "m2"]).value
        try await Task.sleep(for: .milliseconds(600))
        let startsWhileRequestRuns = fake.starts.count
        server.requestFinished()
        #expect(await eventually { fake.starts.count == 2 })
        try await Task.sleep(for: .milliseconds(600))

        #expect(startsWhileRequestRuns == 1)
        let modelsAndKeys = fake.starts.map { $0.split(separator: " ").prefix(2).joined(separator: " ") }
        #expect(modelsAndKeys == ["whisper-1 k1", "m2 k1"])
    }

    @Test func aKeyStillBeingWrittenIsWaitedForByTheNextSettingsAndByATest() async throws {
        let fake = try FakeServer()
        defer { try? FileManager.default.removeItem(at: fake.folder) }
        // A Keychain dialog, say
        let slowKeychain = STTKeyStore(
            read: { .notSet },
            save: { _ in
                Thread.sleep(forTimeInterval: 0.3)
                return nil
            })
        let store = Store()
        let server = ServerProcess(
            store: store, keyStore: slowKeychain, serverExecutable: fake.script, findClaude: { nil },
            restartDelay: shortDelay)
        defer { server.stop() }
        server.start()
        #expect(await eventually { fake.starts.count == 1 })

        let keyChange = server.applySettings(["sttApiKey": "k2"])
        let modelChange = server.applySettings(["sttModel": "m3"])
        // What voice input and Settings' Test wait for before they send audio
        await server.restartFinished()
        // Read before anything else is awaited: restartFinished alone must have waited for both
        let modelAfterTheWait = store.settings.sttModel
        let keyAfterTheWait = server.sttKey

        #expect(modelAfterTheWait == "m3")
        #expect(keyAfterTheWait == .set("k2"))
        #expect(await keyChange.value == nil)
        #expect(await modelChange.value == nil)
        #expect(await eventually { fake.starts.count == 2 })
        #expect(fake.starts.last?.hasPrefix("m3 k2 ") == true)
    }

    @Test func theModelAndAnEmptyKeyRestartNothingAndAnotherOriginDropsTheKey() async throws {
        let fake = try FakeServer()
        defer { try? FileManager.default.removeItem(at: fake.folder) }
        let keys = FakeKeyStore(key: "k1")
        let server = ServerProcess(
            store: Store(), keyStore: keys.store, serverExecutable: fake.script, findClaude: { nil },
            restartDelay: shortDelay)
        defer { server.stop() }
        server.start()
        #expect(await eventually { fake.starts.count == 1 })

        _ = await server.applySettings(["model": "opus", "sttApiKey": ""]).value
        try await Task.sleep(for: .milliseconds(600))
        let startsAfterModel = fake.starts.count
        let problem = await server.applySettings(["sttBaseURL": "https://stt.example.com/v1"]).value
        #expect(await eventually { fake.starts.count == 2 })

        #expect(startsAfterModel == 1)
        #expect(problem == nil)
        #expect(keys.saves == 1)
        #expect(keys.key == nil)
        #expect(server.sttKey == .notSet)
        #expect(fake.starts.last == "whisper-1  https://stt.example.com/v1")
    }

    @Test func aCheckOvertakenByANewerLookIsDropped() async throws {
        let slow = try fakeClaude(
            versionCommand: "sleep 1; echo '2.1.400 (Claude Code)'", authStatus: #"{"loggedIn":true}"#)
        let fast = try fakeClaude(version: "2.1.500 (Claude Code)", authStatus: #"{"loggedIn":true}"#)
        let fake = try FakeServer()
        defer {
            removeFolder(of: slow)
            removeFolder(of: fast)
            try? FileManager.default.removeItem(at: fake.folder)
        }
        let store = Store()
        let server = ServerProcess(
            store: store, keyStore: FakeKeyStore(key: nil).store, serverExecutable: nil, findClaude: { nil })

        store.setSettings(Settings(claudeCodePath: slow.path))
        server.lookForClaude()
        store.setSettings(Settings(claudeCodePath: fast.path))
        server.lookForClaude()
        #expect(await eventually { server.claudeCheck != nil })
        try await Task.sleep(for: .milliseconds(1500))

        #expect(server.claudePath == fast.path)
        #expect(server.claudeCheck == ClaudeCodeCheck(state: .found, version: "2.1.500", signedIn: true))
    }

    @Test func returningToInvicChecksAgainAtMostEvery30Seconds() async throws {
        final class Looks: @unchecked Sendable {
            private let lock = NSLock()
            private var looks = 0
            var count: Int { lock.withLock { looks } }
            func add() { lock.withLock { looks += 1 } }
        }
        let looks = Looks()
        let server = ServerProcess(
            store: Store(), keyStore: FakeKeyStore(key: nil).store, serverExecutable: nil,
            findClaude: {
                looks.add()
                return nil
            })
        var stateChanges = 0
        server.onStateChange = { stateChanges += 1 }
        server.lookForClaude()
        // "checking", then not found
        #expect(await eventually { stateChanges == 2 })

        server.recheckClaudeQuietly()
        #expect(await eventually { stateChanges == 3 })
        server.recheckClaudeQuietly()
        try await Task.sleep(for: .milliseconds(300))

        #expect(looks.count == 2)
        #expect(stateChanges == 3)
    }

    @Test func aQuietRecheckKeepsTheProblemShownUntilTheNewResult() async throws {
        let signedOut = try fakeClaude(version: "2.1.500 (Claude Code)", authStatus: #"{"loggedIn":false}"#)
        let signedIn = try fakeClaude(
            versionCommand: "sleep 0.5; echo '2.1.500 (Claude Code)'", authStatus: #"{"loggedIn":true}"#)
        defer {
            removeFolder(of: signedOut)
            removeFolder(of: signedIn)
        }
        let store = Store()
        let server = ServerProcess(
            store: store, keyStore: FakeKeyStore(key: nil).store, serverExecutable: nil, findClaude: { nil })
        store.setSettings(Settings(claudeCodePath: signedOut.path))
        server.lookForClaude()
        #expect(await eventually { server.claudeCheck?.state == .notSignedIn })

        // The user signed in meanwhile (here: another claude)
        store.setSettings(Settings(claudeCodePath: signedIn.path))
        server.recheckClaudeQuietly()
        let shownWhileChecking = server.claudeCheck?.state
        #expect(await eventually { server.claudeCheck?.state == .found })

        #expect(shownWhileChecking == .notSignedIn)
    }
}
