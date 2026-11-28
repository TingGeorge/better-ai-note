#if os(macOS)
import AppKit
import BridgeCore

/// The Settings panel's values kept in state.json (Store). The theme is Store's own; the
/// speech-to-text key is in the Keychain (Keychain.swift).
struct Settings: Equatable {
    /// "haiku", "sonnet" or "opus": sent with every AI request, so changing it restarts nothing
    var model = "sonnet"
    /// The claude the user chose (Choose Location…); nil: looked for in the usual places
    var claudeCodePath: String?
    // The defaults are the values the design shows (Settings 1)
    var sttBaseURL = "https://api.openai.com/v1"
    var sttModel = "whisper-1"
}

let aiModels: Set<String> = ["haiku", "sonnet", "opus"]

// Limits on what the page may send: far above real values, low enough to keep junk out
private let maxBaseURLLength = 2048
private let maxSTTModelLength = 200
private let maxAPIKeyLength = 1024

/// Plain http only to this Mac; anything else must be https, since the key travels with it.
private let localHosts: Set<String> = ["localhost", "127.0.0.1", "::1", "[::1]"]

/// One speech-to-text test, waiting for the server and the service included.
private let sttTestTimeout: TimeInterval = 30

/// A server restarted a moment ago may not listen yet: the test tries this often, this far apart.
private let serverConnectAttempts = 10
private let serverConnectInterval: Duration = .milliseconds(300)

// The Settings and Setup check panels' messages (see the contract in CanvasController.swift).
extension CanvasController {
    /// Settings… (⌘,): the page opens its Settings panel.
    func openSettings() {
        show()
        call("open_settings") { _ in }
    }

    func applySettings(_ message: [String: Any]) {
        let applying = server.applySettings(message)
        Task {
            if let problem = await applying.value {
                showError("The speech-to-text key could not be changed", problem.description)
            }
            pushShellState()
        }
    }

    /// Choose Location… (Settings, Setup check): the system open panel picks the claude program.
    /// The page never sends a path: that would let it make the app run any file.
    func chooseClaudeCode() {
        guard window.attachedSheet == nil else { return }

        let panel = NSOpenPanel()
        panel.message = "Choose the claude program (Claude Code)."
        panel.prompt = "Choose"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        // claude usually lives in ~/.local/bin
        panel.showsHiddenFiles = true
        // Keep a link such as ~/.local/bin/claude: it follows `claude update`, its target does not
        panel.resolvesAliases = false
        if let current = server.claudePath {
            panel.directoryURL = URL(fileURLWithPath: current).deletingLastPathComponent()
        }
        show()
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let chosen = panel.url else { return }

            var changed = self.store.settings
            changed.claudeCodePath = chosen.path
            self.store.setSettings(changed)
            self.server.lookForClaude()
        }
    }

    /// Check Again: looks for claude anew (it may have just been installed) and checks it.
    func checkClaudeCodeAgain() {
        server.lookForClaude()
    }

    /// Settings > Voice input > Test: one at a time; a second one while it runs is ignored.
    func testSpeechToText() {
        guard sttTest == nil else { return }

        sttTest = Task {
            let failure = await postTranscribeTest(server: server)
            sttTest = nil
            var result: [String: JSON] = ["ok": .bool(failure == nil)]
            if let failure {
                result["message"] = .string(failure)
            }
            call("stt_test_result", .object(result)) { _ in }
        }
    }
}

/// What a "settings" message does to the key.
enum STTKeyChange: Equatable {
    case unchanged
    case replace(String)
    /// The base URL moved to another origin with no new key: the old key must not follow it
    case delete
}

struct SettingsChange: Equatable {
    var settings: Settings
    var key: STTKeyChange
}

/// Reads the page's "settings" message against the current settings: only the fields it has,
/// trimmed. A value that is not allowed keeps the old one (the page sees it in the next
/// set_shell_state). The Claude Code location never comes from here, only from the open panel.
func parseSettingsMessage(_ message: [String: Any], current: Settings) -> SettingsChange {
    var changed = current
    if let model = message["model"] as? String, aiModels.contains(model) {
        changed.model = model
    }

    if let typed = message["sttBaseURL"] as? String {
        let baseURL = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if isAllowedSTTBaseURL(baseURL) {
            changed.sttBaseURL = baseURL
        } else {
            NSLog("Invic: kept the speech-to-text base URL: the page sent one that is not allowed")
        }
    }

    if let typed = message["sttModel"] as? String {
        let model = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasControl = model.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) }
        if !model.isEmpty && model.count <= maxSTTModelLength && !hasControl {
            changed.sttModel = model
        }
    }

    // "" is no change: the key never comes back to the page, so its field is empty until typed in
    var key = STTKeyChange.unchanged
    if let typed = message["sttApiKey"] as? String {
        let newKey = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if isPlausibleAPIKey(newKey) {
            key = .replace(newKey)
        } else if !newKey.isEmpty {
            NSLog("Invic: ignored a speech-to-text key with characters a key cannot have, or too long")
        }
    }

    let isNewOrigin = sttOrigin(changed.sttBaseURL) != sttOrigin(current.sttBaseURL)
    if isNewOrigin && key == .unchanged {
        key = .delete
    }
    return SettingsChange(settings: changed, key: key)
}

/// https anywhere, http only to this Mac; no user name or password in it.
func isAllowedSTTBaseURL(_ text: String) -> Bool {
    guard text.count <= maxBaseURLLength, let parts = URLComponents(string: text), let host = parts.host,
        !host.isEmpty, parts.user == nil, parts.password == nil
    else {
        return false
    }

    switch parts.scheme?.lowercased() {
    case "https":
        return true
    case "http":
        return localHosts.contains(host.lowercased())
    default:
        return false
    }
}

/// Keys are printable ASCII without spaces; anything else (a line break in a paste) would break
/// the header the key goes in.
private func isPlausibleAPIKey(_ key: String) -> Bool {
    let isPrintable = key.unicodeScalars.allSatisfy { $0.value >= 0x21 && $0.value <= 0x7E }
    return !key.isEmpty && key.count <= maxAPIKeyLength && isPrintable
}

/// "https://api.openai.com:443": where the key goes. nil for text that is not a URL.
func sttOrigin(_ baseURL: String) -> String? {
    guard let parts = URLComponents(string: baseURL), let scheme = parts.scheme?.lowercased(),
        let host = parts.host?.lowercased()
    else {
        return nil
    }

    let defaultPort = scheme == "https" ? 443 : 80
    return "\(scheme)://\(host):\(parts.port ?? defaultPort)"
}

/// Settings > Voice input > Test: sends half a second of silence to the server's own
/// POST /transcribe, so the test takes the same path as real voice input (one tiny request to the
/// service). Waits for a restart that settings just asked for. nil when it passed, else the
/// sentence to show.
@MainActor
func postTranscribeTest(server: ServerProcess) async -> String? {
    do {
        let answer = try await postTranscribe(
            silentWAV(), fileName: "invic-test.wav", timeout: sttTestTimeout, server: server)
        return sttTestFailure(status: answer.status, body: answer.body)
    } catch {
        return "Test failed: \(error)"
    }
}

/// POST /transcribe with one recording (the Test above, and voice input in VoiceInput.swift).
/// First waits for a restart that settings asked for (no bound: the restart itself waits for a
/// running AI request), then counts as a running request while it is sent and answered.
/// Returns the server's status and body; throws a BridgeError when the server could not be
/// reached, a CancellationError when the calling Task was cancelled.
/// Four parameters: the two callers differ in all of them but the server, and a struct for one
/// call each would only move them.
@MainActor
func postTranscribe(_ audio: Data, fileName: String, timeout: TimeInterval, server: ServerProcess) async throws
    -> (status: Int, body: Data)
{
    await server.restartFinished()
    // Cancelled while waiting: never send the audio
    try Task.checkCancellation()
    server.requestStarted()
    defer { server.requestFinished() }

    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForResource = timeout
    // The request timeout (default 60 s) also runs while the server waits for the service:
    // without this a long recording on a slow service would fail at 60 s
    configuration.timeoutIntervalForRequest = timeout
    let session = URLSession(configuration: configuration)
    defer { session.finishTasksAndInvalidate() }

    let boundary = "invic-\(UUID().uuidString)"
    let body = multipartAudio(audio, fileName: fileName, boundary: boundary)
    for attempt in 1...serverConnectAttempts {
        // Read anew each time: the port changes when the server restarts
        guard let baseURL = server.baseURL else {
            throw BridgeError("Invic’s AI server is not running.")
        }

        var request = URLRequest(url: baseURL.appendingPathComponent("transcribe"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(server.token)", forHTTPHeaderField: "Authorization")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        do {
            let (data, response) = try await session.upload(for: request, from: body)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            return (status, data)
        } catch URLError.cannotConnectToHost where attempt < serverConnectAttempts {
            try await Task.sleep(for: serverConnectInterval)
        } catch URLError.cancelled {
            throw CancellationError()
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw BridgeError("the request to Invic’s AI server failed: \(error.localizedDescription)")
        }
    }
    throw BridgeError("Invic’s AI server did not answer.")
}

/// The server's answer to the test: { text } (even empty: silence has no words) passed; its
/// stt_not_configured and stt_failed messages say why not, with the key already taken out.
func sttTestFailure(status: Int, body: Data) -> String? {
    let answer = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    if status == 200 && answer?["text"] is String {
        return nil
    }

    let error = answer?["error"] as? String
    let isAboutSTT = error == "stt_not_configured" || error == "stt_failed"
    if isAboutSTT, let message = answer?["message"] as? String {
        return "Test failed: \(message)"
    }
    return "Test failed: Invic’s AI server answered HTTP \(status)."
}

/// Half a second of silence as a WAV file: 16 kHz, mono, 16-bit.
func silentWAV() -> Data {
    let sampleRate: UInt32 = 16_000
    let bytesPerSample: UInt16 = 2
    let samples = Data(count: Int(sampleRate / 2) * Int(bytesPerSample))
    let littleEndian32 = { (value: UInt32) in withUnsafeBytes(of: value.littleEndian) { Data($0) } }
    let littleEndian16 = { (value: UInt16) in withUnsafeBytes(of: value.littleEndian) { Data($0) } }

    var wav = Data("RIFF".utf8)
    wav += littleEndian32(UInt32(36 + samples.count))
    wav += Data("WAVEfmt ".utf8)
    // Format chunk: its size, PCM, one channel, the rate, bytes per second, block size, bits
    wav += littleEndian32(16)
    wav += littleEndian16(1)
    wav += littleEndian16(1)
    wav += littleEndian32(sampleRate)
    wav += littleEndian32(sampleRate * UInt32(bytesPerSample))
    wav += littleEndian16(bytesPerSample)
    wav += littleEndian16(bytesPerSample * 8)
    wav += Data("data".utf8)
    wav += littleEndian32(UInt32(samples.count))
    wav += samples
    return wav
}

/// The multipart body POST /transcribe takes: one file part named "audio". The service tells the
/// format from the file name's extension, so it must be a real one (.wav or .m4a here).
func multipartAudio(_ audio: Data, fileName: String, boundary: String) -> Data {
    let contentType = fileName.hasSuffix(".wav") ? "audio/wav" : "audio/mp4"
    var body = Data("--\(boundary)\r\n".utf8)
    body += Data("Content-Disposition: form-data; name=\"audio\"; filename=\"\(fileName)\"\r\n".utf8)
    body += Data("Content-Type: \(contentType)\r\n\r\n".utf8)
    body += audio
    body += Data("\r\n--\(boundary)--\r\n".utf8)
    return body
}
#endif
