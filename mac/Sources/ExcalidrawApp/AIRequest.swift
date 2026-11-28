#if os(macOS)
import BridgeCore
import Foundation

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
/// Task aborts the HTTP request and answers {"error":"cancelled"}. Failures seen here are
/// agent_failed with a reason the page turns into text: unreachable, timeout or server_error.
@MainActor
func postGenerate(_ body: JSON, server: ServerProcess) async -> String {
    // A settings change restarts the server only once this is answered
    server.requestStarted()
    defer { server.requestFinished() }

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
        // The only one generateRequest throws: the server is not running
        return agentFailed(reason: "unreachable", error.description)
    } catch {
        return requestFailed(error)
    }
}

/// The request got no usable HTTP answer: it timed out, the server could not be reached, or it
/// answered something URLSession could not read.
func requestFailed(_ error: Error) -> String {
    // By the code: localizedDescription is in the Mac's language
    let reason: String
    switch (error as? URLError)?.code {
    case .timedOut:
        reason = "timeout"
    case .badServerResponse, .cannotParseResponse:
        // The server answered, but not with valid HTTP
        reason = "server_error"
    default:
        reason = "unreachable"
    }
    return agentFailed(reason: reason, "The request to the AI server failed: \(error.localizedDescription)")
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

/// The server's body as is when it is one the page understands (done, or a known failure kind,
/// with the server's own reason untouched); anything else (401, 404, a body that is not JSON) is
/// agent_failed with the reason server_error.
func answerForPage(_ data: Data, status: Int) -> String {
    let text = String(decoding: data, as: UTF8.self)
    let answer = try? JSON.parse(text)
    let isDone = answer?["status"]?.string == "done"
    let isKnownFailure = answer?["error"]?.string.map { aiErrorKinds.contains($0) } ?? false
    if isDone || isKnownFailure {
        return text
    }

    return agentFailed(reason: "server_error", "The AI server answered HTTP \(status): \(text.prefix(200))")
}

/// The message is only for the log; the page shows its own text for the reason.
private func agentFailed(reason: String, _ message: String) -> String {
    // The message can hold server text: never let it be the format string
    NSLog("Invic: AI request failed (%@): %@", reason, message)
    return (["error": "agent_failed", "reason": .string(reason), "message": .string(message)] as JSON).text
}
#endif
