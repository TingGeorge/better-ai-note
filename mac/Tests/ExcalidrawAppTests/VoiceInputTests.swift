// Run: cd mac && swift test
// Only the pure parts of voice input: never the microphone, its permission or a real recording.
import AVFoundation
import BridgeCore
import Foundation
import Testing

@testable import ExcalidrawApp

/// The server's upload limit (server/src/transcribe/index.ts).
private let serverUploadLimit = 25 * 1024 * 1024

struct VoiceInputTests {
    @Test func theServersTextGoesToThePageEvenWhenEmpty() {
        let spoken = voiceAnswer(status: 200, body: Data(#"{"text":"make this a table"}"#.utf8))
        let silence = voiceAnswer(status: 200, body: Data(#"{"text":""}"#.utf8))

        #expect(spoken == ["text": "make this a table"])
        #expect(silence == ["text": ""])
    }

    @Test func theServersOwnFailureKindsPassThroughWithTheirMessage() {
        let serviceMessage = "The speech-to-text service at api.openai.com answered HTTP 401: bad key"
        let failed: JSON = ["error": "stt_failed", "message": .string(serviceMessage)]
        let notConfigured: JSON = ["error": "stt_not_configured", "message": "STT_API_KEY missing"]

        let failedAnswer = voiceAnswer(status: 502, body: Data(failed.text.utf8))
        let notConfiguredAnswer = voiceAnswer(status: 503, body: Data(notConfigured.text.utf8))

        #expect(failedAnswer == failed)
        #expect(notConfiguredAnswer["error"]?.string == "stt_not_configured")
    }

    @Test func anyOtherAnswerIsATranscriptionFailureThatSaysWhatCameBack() {
        let tooShort = voiceAnswer(status: 400, body: Data(#"{"error":"bad_request","message":"audio is empty"}"#.utf8))
        let notJSON = voiceAnswer(status: 401, body: Data("Unauthorized".utf8))
        let noText = voiceAnswer(status: 200, body: Data("{}".utf8))
        let hungUp = voiceAnswer(status: 499, body: Data(#"{"error":"cancelled","message":"cancelled"}"#.utf8))

        #expect(tooShort == ["error": "stt_failed", "message": "Invic’s AI server answered HTTP 400: audio is empty"])
        #expect(notJSON == ["error": "stt_failed", "message": "Invic’s AI server answered HTTP 401: Unauthorized"])
        #expect(noText["error"]?.string == "stt_failed")
        #expect(hungUp["error"]?.string == "stt_failed")
    }

    @Test func onlyAWholeNumberIsARecordingID() {
        #expect(voiceRecordingID(["type": "voiceStart", "id": NSNumber(value: 7)]) == 7)
        #expect(voiceRecordingID(["type": "voiceStart", "id": NSNumber(value: 7.5)]) == nil)
        #expect(voiceRecordingID(["type": "voiceStart", "id": "7"]) == nil)
        #expect(voiceRecordingID(["type": "voiceStart"]) == nil)
    }

    @Test func theUploadIsOneAudioFilePartWithItsNameAndType() {
        let audio = Data([0, 1, 2, 255])

        let m4a = multipartAudio(audio, fileName: "recording.m4a", boundary: "b0")
        let wav = multipartAudio(audio, fileName: "invic-test.wav", boundary: "b1")

        var expected = Data("--b0\r\n".utf8)
        expected += Data("Content-Disposition: form-data; name=\"audio\"; filename=\"recording.m4a\"\r\n".utf8)
        expected += Data("Content-Type: audio/mp4\r\n\r\n".utf8)
        expected += audio
        expected += Data("\r\n--b0--\r\n".utf8)
        #expect(m4a == expected)
        #expect(String(decoding: wav, as: UTF8.self).contains("Content-Type: audio/wav\r\n\r\n"))
    }

    @Test func theLevelIsLinearInDecibelsFromMinus50ToFullScale() {
        #expect(meterLevel(decibels: -160) == 0)
        #expect(meterLevel(decibels: -50) == 0)
        #expect(meterLevel(decibels: -25) == 0.5)
        #expect(meterLevel(decibels: 0) == 1)
        #expect(meterLevel(decibels: 3) == 1)
    }

    /// Encodes ten seconds of noise with the recorder's settings (AVAudioFile, no microphone):
    /// the encoder must take them, and the longest recording must stay far below the limit.
    @Test func theLongestRecordingStaysFarBelowTheUploadLimit() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("invic-voice-test-\(UUID()).m4a")
        defer { try? FileManager.default.removeItem(at: url) }
        let seconds = 10

        // In its own scope: the file is finished only when AVAudioFile goes away
        do {
            let file = try AVAudioFile(forWriting: url, settings: voiceRecordingSettings)
            let sampleRate = Int(file.processingFormat.sampleRate)
            let buffer = try #require(
                AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(sampleRate)))
            buffer.frameLength = buffer.frameCapacity
            let samples = try #require(buffer.floatChannelData?[0])
            for index in 0..<sampleRate {
                samples[index] = Float.random(in: -0.5...0.5)
            }
            for _ in 0..<seconds {
                try file.write(from: buffer)
            }
        }

        let bytes = try #require(try FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int)
        let longestRecording = Double(bytes) / Double(seconds) * maxRecordingSeconds
        let written = try AVAudioFile(forReading: url).fileFormat
        #expect(written.sampleRate == 16_000)
        #expect(written.channelCount == 1)
        #expect(longestRecording < Double(serverUploadLimit) / 4)
    }
}

// VoiceInput itself, only on the paths that never reach the microphone or its permission. In
// StoreTests' suite: Store() reads INVIC_HOME, one process-wide variable.
extension StoreTests {
    /// A VoiceInput whose server has no key (it is never started: no Keychain, no process) and
    /// that records what it sends to the page.
    private func voiceInputWithoutKey() throws -> (VoiceInput, () -> [(String, JSON)]) {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("invic-voice-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        setenv("INVIC_HOME", folder.path, 1)
        let keys = STTKeyStore(read: { .notSet }, save: { _ in nil })
        let server = ServerProcess(store: Store(), keyStore: keys, serverExecutable: nil, findClaude: { nil })
        let voice = VoiceInput(server: server)
        final class Sent {
            var messages: [(String, JSON)] = []
        }
        let sent = Sent()
        voice.send = { method, params in sent.messages.append((method, params)) }
        return (voice, { sent.messages })
    }

    @Test func noKeyAnswersOnceAtOnceAndAnotherRecordingCanStart() throws {
        let (voice, sent) = try voiceInputWithoutKey()

        voice.start(id: 1)
        voice.start(id: 2)

        let methods = sent().map { $0.0 }
        #expect(methods == ["voice_result", "voice_result"])
        #expect(sent()[0].1["id"] == .int(1))
        #expect(sent()[0].1["error"]?.string == "stt_not_configured")
        #expect(sent()[1].1["id"] == .int(2))
    }

    @Test func stopAndCancelWithNothingRunningSendNothing() throws {
        let (voice, sent) = try voiceInputWithoutKey()

        voice.stop(id: 1)
        voice.cancel(id: 1)
        voice.cancel()
        voice.discard()

        #expect(sent().isEmpty)
    }
}

// Voice input started while Settings is still writing a typed key to the Keychain. The write is
// refused here (Deny in the Keychain's dialog, say), so the key stays unset and no test ever
// reaches the microphone or its permission.
extension StoreTests {
    private func voiceInputDuringARefusedKeyWrite() throws -> (VoiceInput, ServerProcess, () -> [(String, JSON)]) {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("invic-voice-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        setenv("INVIC_HOME", folder.path, 1)
        let refusedSlowly = STTKeyStore(
            read: { .notSet },
            save: { _ in
                Thread.sleep(forTimeInterval: 0.3)
                return BridgeError("refused")
            })
        let server = ServerProcess(store: Store(), keyStore: refusedSlowly, serverExecutable: nil, findClaude: { nil })
        let voice = VoiceInput(server: server)
        final class Sent {
            var messages: [(String, JSON)] = []
        }
        let sent = Sent()
        voice.send = { method, params in sent.messages.append((method, params)) }
        return (voice, server, { sent.messages })
    }

    @Test func voiceWaitsForAKeyStillBeingWrittenThenAnswersFromItsOutcome() async throws {
        let (voice, server, sent) = try voiceInputDuringARefusedKeyWrite()
        let keyChange = server.applySettings(["sttApiKey": "k2"])

        voice.start(id: 1)
        voice.start(id: 2)
        let sentAtOnce = sent().count
        _ = await keyChange.value
        await server.settingsApplied()
        try await Task.sleep(for: .milliseconds(100))

        #expect(sentAtOnce == 0)
        #expect(sent().count == 1)
        #expect(sent().first?.1["id"] == .int(1))
        #expect(sent().first?.1["error"]?.string == "stt_not_configured")
    }

    @Test func voiceCancelledWhileWaitingForTheKeyAnswersOnce() async throws {
        let (voice, server, sent) = try voiceInputDuringARefusedKeyWrite()
        let keyChange = server.applySettings(["sttApiKey": "k2"])

        voice.start(id: 1)
        voice.cancel(id: 1)
        _ = await keyChange.value
        try await Task.sleep(for: .milliseconds(100))

        #expect(sent().count == 1)
        #expect(sent().first?.1["error"]?.string == "cancelled")
    }
}
