#if os(macOS)
import AVFoundation
import AppKit
import BridgeCore

// Voice input: dictation, not conversation. The shell records the whole utterance, uploads it
// once to the AI server's POST /transcribe and gives the page the text for its AI input; the user
// presses Send. The messages are in the contract at the top of CanvasController.swift.

/// AAC in an .m4a, mono, 16 kHz: speech needs no more. Measured with AVAudioFile at about
/// 6.5 KB a second, so the longest recording is about 2 MB, far below the server's 25 MB.
let voiceRecordingSettings: [String: Any] = [
    AVFormatIDKey: kAudioFormatMPEG4AAC,
    AVSampleRateKey: 16_000,
    AVNumberOfChannelsKey: 1,
    AVEncoderBitRateKey: 32_000,
]

/// The shell stops recording here by itself and transcribes what it has. At about 2 MB it stays
/// far below the server's 25 MB (VoiceInputTests checks that), so there is no size check.
let maxRecordingSeconds: TimeInterval = 5 * 60

/// From the upload to the text: the service can take a while for a long recording.
private let transcribeTimeout: TimeInterval = 120

/// How often the page gets the input level (its waveform and timer).
private let levelInterval: TimeInterval = 0.1

/// Levels at or below this many dB (full scale) show as 0: room noise, not speech.
private let quietestDecibels: Double = -50

/// One fixed name in the user's own temporary folder; one Invic runs at a time
/// (LSMultipleInstancesProhibited). A recording left behind by a crash stays there until the next
/// launch: the page's first "ready" discards, which deletes it.
private let recordingFile = FileManager.default.temporaryDirectory.appendingPathComponent("invic-voice.m4a")

/// System Settings ▸ Privacy & Security ▸ Microphone (proposal V2 "Open System Settings").
private let microphoneSettingsURL = URL(
    string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!

/// One recording at a time, from voiceStart to its one voice_result. Independent of AI
/// requests: either can run while the other does.
@MainActor
final class VoiceInput {
    private enum Phase {
        case idle
        /// A key Settings sent is still being written to the Keychain: its outcome decides
        case waitingForKey
        case askingPermission
        case recording(AVAudioRecorder, Timer)
        case transcribing(Task<Void, Never>)
    }

    private let server: ServerProcess
    private var phase = Phase.idle
    /// Changes with every recording and every discard: an answer (permission, upload) that comes
    /// back for an older one is dropped, so each recording gets exactly one voice_result.
    private var generation = 0
    /// The page's id for the recording running now (voiceStart's id), echoed in every message.
    private var recordingID = 0
    /// Calls a page method (CanvasController.call).
    var send: (String, JSON) -> Void = { _, _ in }

    init(server: ServerProcess) {
        self.server = server
    }

    /// voiceStart. Ignored while a recording is asked for, running or being transcribed.
    func start(id: Int) {
        guard case .idle = phase else { return }

        recordingID = id
        generation += 1
        let thisRecording = generation

        // The page sends a typed key when its field loses focus, so a click on the microphone can
        // come while it is still being written: it counts, as the upload waits for the restart
        guard !server.isApplyingSettings else {
            phase = .waitingForKey
            Task {
                await server.settingsApplied()
                guard generation == thisRecording else { return }

                startIfKeySet(thisRecording)
            }
            return
        }

        startIfKeySet(thisRecording)
    }

    /// With a key: asks for the microphone (the first time), then records. Answers at once without.
    private func startIfKeySet(_ thisRecording: Int) {
        // Nobody should dictate for a minute only to hear that the key is missing (proposal V3)
        switch server.sttKey {
        case .set:
            break
        case .notSet:
            return finish(voiceError("stt_not_configured", "No speech-to-text key is set (Settings ▸ Voice input)."))
        case .unreadable:
            let problem = "A speech-to-text key is saved, but the Keychain would not give it to Invic."
            return finish(voiceError("stt_not_configured", problem))
        }

        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            startRecording()
        case .notDetermined:
            phase = .askingPermission
            Task {
                let granted = await AVCaptureDevice.requestAccess(for: .audio)
                guard generation == thisRecording else { return }

                if granted {
                    startRecording()
                } else {
                    finish(voiceError("microphone_denied", "Microphone access was not allowed."))
                }
            }
        case .restricted:
            let restricted = "Microphone access is restricted on this Mac (Screen Time or a profile)."
            finish(voiceError("microphone_denied", restricted))
        default:
            finish(voiceError("microphone_denied", "Microphone access is turned off for Invic in System Settings."))
        }
    }

    /// voiceStop: transcribes what was recorded. Before the microphone is live it is a cancel.
    /// Another id than the running recording's: an older one, already over; ignored.
    func stop(id: Int) {
        guard id == recordingID else { return }

        switch phase {
        case .waitingForKey, .askingPermission:
            cancel()
        case .recording:
            transcribe()
        case .idle, .transcribing:
            break
        }
    }

    /// voiceCancel: cancel() for the running recording; another id is an older one, already over.
    func cancel(id: Int) {
        guard id == recordingID else { return }

        cancel()
    }

    /// A note closed or replaced, and voiceCancel: drops the recording or the upload and answers
    /// cancelled at once. Nothing running: nothing to answer.
    func cancel() {
        if case .idle = phase {
            return
        }

        finish(voiceError("cancelled", "Voice input was cancelled."))
    }

    /// Stops everything and deletes the recording without a word to the page: for a page that
    /// is gone (reloaded) and for quitting.
    func discard() {
        generation += 1
        switch phase {
        case .recording(let recorder, let timer):
            timer.invalidate()
            recorder.stop()
        case .transcribing(let task):
            task.cancel()
        case .idle, .waitingForKey, .askingPermission:
            break
        }
        phase = .idle
        try? FileManager.default.removeItem(at: recordingFile)
    }

    private func finish(_ result: JSON) {
        discard()
        if let error = result["error"]?.string, error != "cancelled" {
            NSLog("Invic: voice input failed: %@ %@", error, result["message"]?.string ?? "")
        }
        sendToPage("voice_result", result)
    }

    /// Every message to the page carries the recording's id.
    private func sendToPage(_ method: String, _ fields: JSON) {
        var message = fields.object ?? [:]
        message["id"] = .int(recordingID)
        send(method, .object(message))
    }

    private func startRecording() {
        guard AVCaptureDevice.default(for: .audio) != nil else {
            return finish(voiceError("recording_failed", "No microphone is connected."))
        }

        try? FileManager.default.removeItem(at: recordingFile)
        let recorder: AVAudioRecorder
        do {
            recorder = try AVAudioRecorder(url: recordingFile, settings: voiceRecordingSettings)
        } catch {
            let problem = "Could not set up the recording: \(error.localizedDescription)"
            return finish(voiceError("recording_failed", problem))
        }

        recorder.isMeteringEnabled = true
        guard recorder.record() else {
            return finish(voiceError("recording_failed", "The microphone did not start recording."))
        }

        // The temporary folder is the user's own already; the recording is private all the same
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: recordingFile.path)

        // .common: keeps ticking while a menu is open or the window is being resized
        let timer = Timer(timeInterval: levelInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkRecording() }
        }
        RunLoop.main.add(timer, forMode: .common)
        phase = .recording(recorder, timer)
        sendToPage("voice_started", ["maxSeconds": .double(maxRecordingSeconds)])
    }

    /// Every levelInterval while recording: the level for the page, and the time limit.
    private func checkRecording() {
        guard case .recording(let recorder, _) = phase else { return }

        // ponytail: assumes the recorder stops when its input goes away (unplugged); not tried
        guard recorder.isRecording else {
            return finish(voiceError("recording_failed", "The microphone stopped recording."))
        }

        if recorder.currentTime >= maxRecordingSeconds {
            return transcribe()
        }

        recorder.updateMeters()
        let level = meterLevel(decibels: recorder.averagePower(forChannel: 0))
        sendToPage("voice_level", ["level": .double(level), "seconds": .double(recorder.currentTime)])
    }

    private func transcribe() {
        guard case .recording(let recorder, let timer) = phase else { return }

        timer.invalidate()
        recorder.stop()

        // From here on the audio lives only in memory, and only until the server answers
        let audio: Data
        do {
            audio = try Data(contentsOf: recordingFile)
        } catch {
            return finish(voiceError("recording_failed", "Could not read the recording: \(error.localizedDescription)"))
        }
        try? FileManager.default.removeItem(at: recordingFile)

        let thisRecording = generation
        let task = Task {
            let result = await transcribeAudio(audio)
            guard generation == thisRecording else { return }

            finish(result)
        }
        phase = .transcribing(task)
        sendToPage("voice_transcribing", [:])
    }

    private func transcribeAudio(_ audio: Data) async -> JSON {
        do {
            let answer = try await postTranscribe(
                audio, fileName: "recording.m4a", timeout: transcribeTimeout, server: server)
            return voiceAnswer(status: answer.status, body: answer.body)
        } catch {
            // A cancelled upload lands here too, but discard() has already made it stale
            return voiceError("stt_failed", "\(error)")
        }
    }
}

/// The id in voiceStart / voiceStop / voiceCancel: a whole number the page chose. nil (the
/// message is ignored) for anything else.
func voiceRecordingID(_ message: [String: Any]) -> Int? {
    message["id"] as? Int
}

/// The server's answer to POST /transcribe as the page's voice_result: { text } (even empty: no
/// speech heard), or its stt_not_configured / stt_failed with its message. Anything else
/// (bad_request for a recording too short to read, 401, a body that is not JSON; cancelled only
/// reaches a client that hung up) is stt_failed: for the user it is all "Couldn't turn your voice
/// into text".
func voiceAnswer(status: Int, body: Data) -> JSON {
    let answer = try? JSON.parse(body)
    if status == 200, let text = answer?["text"]?.string {
        return ["text": .string(text)]
    }

    let kind = answer?["error"]?.string ?? ""
    let message = answer?["message"]?.string
    let isKnownKind = kind == "stt_not_configured" || kind == "stt_failed"
    if isKnownKind, let message {
        return voiceError(kind, message)
    }

    let detail = message ?? String(decoding: body.prefix(200), as: UTF8.self)
    return voiceError("stt_failed", "Invic’s AI server answered HTTP \(status): \(detail)")
}

private func voiceError(_ kind: String, _ message: String) -> JSON {
    ["error": .string(kind), "message": .string(message)]
}

/// The recorder's average power (dB full scale, -160 for silence up to 0) as 0...1 for the
/// page's waveform: linear in dB from quietestDecibels to 0.
func meterLevel(decibels: Float) -> Double {
    let level = (Double(decibels) - quietestDecibels) / -quietestDecibels
    return min(max(level, 0), 1)
}

/// openMicrophoneSettings: a fixed pane; the page never sends a URL.
func openMicrophoneSettings() {
    NSWorkspace.shared.open(microphoneSettingsURL)
}
#endif
