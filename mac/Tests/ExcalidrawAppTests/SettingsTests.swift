// Run: cd mac && swift test
import Foundation
import Testing

@testable import ExcalidrawApp

struct SettingsTests {
    @Test func aSettingsMessageChangesOnlyWhatItHas() {
        let message: [String: Any] = ["model": "haiku", "sttModel": "  whisper-large-v3\n"]

        let change = parseSettingsMessage(message, current: Settings())

        #expect(change.settings.model == "haiku")
        #expect(change.settings.sttModel == "whisper-large-v3")
        #expect(change.settings.sttBaseURL == Settings().sttBaseURL)
        #expect(change.key == .unchanged)
    }

    @Test func valuesThatAreNotAllowedKeepTheOldOnes() {
        let message: [String: Any] = [
            "model": "claude-opus-4", "claudeCodePath": "/tmp/evil", "sttModel": "a\u{0}b",
            "sttBaseURL": "http://example.com/v1",
        ]

        let change = parseSettingsMessage(message, current: Settings())

        #expect(change == SettingsChange(settings: Settings(), key: .unchanged))
    }

    @Test func onlyHttpsOrLocalHttpBaseURLsAreAllowed() {
        #expect(isAllowedSTTBaseURL("https://api.openai.com/v1"))
        #expect(isAllowedSTTBaseURL("http://localhost:8000/v1"))
        #expect(isAllowedSTTBaseURL("http://127.0.0.1:8000/v1"))
        #expect(isAllowedSTTBaseURL("http://[::1]:8000/v1"))
        #expect(!isAllowedSTTBaseURL("http://api.openai.com/v1"))
        #expect(!isAllowedSTTBaseURL("https://user:secret@api.openai.com/v1"))
        #expect(!isAllowedSTTBaseURL("ftp://api.openai.com/v1"))
        #expect(!isAllowedSTTBaseURL("api.openai.com/v1"))
        #expect(!isAllowedSTTBaseURL(""))
        #expect(!isAllowedSTTBaseURL("https://api.openai.com/" + String(repeating: "a", count: 2100)))
    }

    @Test func anEmptyKeyChangesNothing() {
        let change = parseSettingsMessage(["sttApiKey": ""], current: Settings())

        #expect(change.key == .unchanged)
    }

    @Test func aKeyIsTrimmedAndOneWithALineBreakInsideIsIgnored() {
        let pasted = parseSettingsMessage(["sttApiKey": "  sk-abc123\n"], current: Settings())
        let broken = parseSettingsMessage(["sttApiKey": "sk-abc\r\nX-Evil: 1"], current: Settings())
        let huge = parseSettingsMessage(["sttApiKey": String(repeating: "k", count: 1025)], current: Settings())

        #expect(pasted.key == .replace("sk-abc123"))
        #expect(broken.key == .unchanged)
        #expect(huge.key == .unchanged)
    }

    @Test func anotherOriginWithoutANewKeyDeletesTheKey() {
        let current = Settings()

        let otherHost = parseSettingsMessage(["sttBaseURL": "https://api.groq.com/openai/v1"], current: current)
        let otherPort = parseSettingsMessage(["sttBaseURL": "https://api.openai.com:8443/v1"], current: current)
        let withKey = parseSettingsMessage(
            ["sttBaseURL": "https://api.groq.com/openai/v1", "sttApiKey": "gsk-1"], current: current)
        let samePlace = parseSettingsMessage(["sttBaseURL": "https://API.openai.com:443/v2"], current: current)

        #expect(otherHost.key == .delete)
        #expect(otherPort.key == .delete)
        #expect(withKey.key == .replace("gsk-1"))
        #expect(samePlace.key == .unchanged)
        #expect(samePlace.settings.sttBaseURL == "https://API.openai.com:443/v2")
    }

    @Test func theTestPassesOnTextAndShowsTheServersSTTMessages() {
        let spoken = Data(#"{"text":""}"#.utf8)
        let serviceSaid = "The speech-to-text service at api.openai.com answered HTTP 401: no"
        let notSetUpSaid = "Speech to text is not set up: STT_API_KEY missing"
        let rejected = Data(#"{"error":"stt_failed","message":"\#(serviceSaid)"}"#.utf8)
        let notSetUp = Data(#"{"error":"stt_not_configured","message":"\#(notSetUpSaid)"}"#.utf8)
        let unauthorized = Data(#"{"error":"unauthorized","message":"token"}"#.utf8)

        #expect(sttTestFailure(status: 200, body: spoken) == nil)
        #expect(sttTestFailure(status: 502, body: rejected) == "Test failed: \(serviceSaid)")
        #expect(sttTestFailure(status: 503, body: notSetUp) == "Test failed: \(notSetUpSaid)")
        #expect(
            sttTestFailure(status: 401, body: unauthorized) == "Test failed: Invic’s AI server answered HTTP 401.")
    }

    @Test func theTestSoundIsHalfASecondOfSilentPCM() {
        let wav = silentWAV()

        #expect(wav.count == 44 + 16_000)
        #expect(String(decoding: wav.prefix(4), as: UTF8.self) == "RIFF")
        #expect(String(decoding: wav[8..<16], as: UTF8.self) == "WAVEfmt ")
        #expect(wav[22] == 1)
        #expect(wav[24] == 0x80 && wav[25] == 0x3E)
        #expect(String(decoding: wav[36..<40], as: UTF8.self) == "data")
        #expect(wav.suffix(16_000).allSatisfy { $0 == 0 })
    }
}
