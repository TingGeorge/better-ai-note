#if os(macOS)
import BridgeCore
import Foundation

/// The AI model the user chose: "haiku", "sonnet" or "opus" (the server checks the value).
/// Part 7's Settings writes the same key.
func chosenAIModel() -> String {
    UserDefaults.standard.string(forKey: "aiModel") ?? "sonnet"
}

/// Failure kinds the page knows (web/src/native.ts); any other answer becomes agent_failed.
private let aiErrorKinds: Set<String> = [
    "bad_request", "busy", "claude_code_unavailable", "unexpected_tools", "usage_limit", "agent_failed",
    "cancelled",
]

/// The server answers only when the agent is done, which can take minutes. URLRequest's default
/// (60 s of silence) would cut longer requests off.
private let generateTimeout: TimeInterval = 30 * 60

/// Sends one AI request to the bundled server (POST /generate) and returns what the page gets
/// with ai_result, as JSON text. Every failure becomes such an answer; cancelling the calling
/// Task aborts the HTTP request and answers {"error":"cancelled"}.
@MainActor
func postGenerate(_ body: JSON, server: ServerProcess) async -> String {
    do {
        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await URLSession.shared.data(for: generateRequest(body, server: server))
        } catch URLError.cannotConnectToHost {
            // ponytail: a server started a moment ago may not listen yet; one retry covers that,
            // a server that takes longer to start counts as a failure
            try await Task.sleep(for: .milliseconds(300))
            (data, response) = try await URLSession.shared.data(for: generateRequest(body, server: server))
        }

        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        return answerForPage(data, status: status)
    } catch is CancellationError {
        return (["error": "cancelled"] as JSON).text
    } catch URLError.cancelled {
        return (["error": "cancelled"] as JSON).text
    } catch let error as BridgeError {
        return agentFailed(error.description)
    } catch {
        return agentFailed("The request to the AI server failed: \(error.localizedDescription)")
    }
}

/// Read anew for every request: the port changes when the server is restarted after a crash.
@MainActor
private func generateRequest(_ body: JSON, server: ServerProcess) throws -> URLRequest {
    guard let baseURL = server.baseURL else {
        throw BridgeError("The AI server is not running")
    }

    var request = URLRequest(url: baseURL.appendingPathComponent("generate"))
    request.httpMethod = "POST"
    request.timeoutInterval = generateTimeout
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(server.token)", forHTTPHeaderField: "Authorization")
    request.httpBody = Data(body.text.utf8)
    return request
}

/// The server's body as is when it is one the page understands (done, or a known failure kind);
/// anything else (401, 404, a body that is not JSON) is agent_failed.
private func answerForPage(_ data: Data, status: Int) -> String {
    let text = String(decoding: data, as: UTF8.self)
    let answer = try? JSON.parse(text)
    let isDone = answer?["status"]?.string == "done"
    let isKnownFailure = answer?["error"]?.string.map { aiErrorKinds.contains($0) } ?? false
    if isDone || isKnownFailure {
        return text
    }

    return agentFailed("The AI server answered HTTP \(status): \(text.prefix(200))")
}

private func agentFailed(_ message: String) -> String {
    // The message can hold server text: never let it be the format string
    NSLog("Invic: AI request failed: %@", message)
    return (["error": "agent_failed", "message": .string(message)] as JSON).text
}
#endif
