// Run: cd mac && swift test
// Only the pure parts of an AI request: no server, no URLSession.
import BridgeCore
import Foundation
import Testing

@testable import ExcalidrawApp

struct AIRequestTests {
    @Test func aTimeoutIsToldApartFromAServerThatCannotBeReachedByItsCode() throws {
        let timedOut = try JSON.parse(requestFailed(URLError(.timedOut)))
        let refused = try JSON.parse(requestFailed(URLError(.cannotConnectToHost)))
        let garbled = try JSON.parse(requestFailed(URLError(.badServerResponse)))
        let unparsable = try JSON.parse(requestFailed(URLError(.cannotParseResponse)))

        #expect(timedOut["error"]?.string == "agent_failed")
        #expect(timedOut["reason"]?.string == "timeout")
        #expect(refused["reason"]?.string == "unreachable")
        #expect(garbled["reason"]?.string == "server_error")
        #expect(unparsable["reason"]?.string == "server_error")
        #expect(refused["message"]?.string?.hasPrefix("The request to the AI server failed: ") == true)
    }

    @Test func anAnswerThePageCannotUseIsAServerError() throws {
        let unauthorized = Data(#"{"error":"unauthorized","message":"Missing or wrong access token"}"#.utf8)
        let body = String(decoding: unauthorized, as: UTF8.self)

        let answer = try JSON.parse(answerForPage(unauthorized, status: 401))

        #expect(answer["error"]?.string == "agent_failed")
        #expect(answer["reason"]?.string == "server_error")
        #expect(answer["message"]?.string == "The AI server answered HTTP 401: \(body)")
    }

    @Test func theServersOwnReasonPassesThroughUntouched() {
        let body = #"{"error":"agent_failed","reason":"overloaded","message":"API Error: 529"}"#

        let answer = answerForPage(Data(body.utf8), status: 500)

        #expect(answer == body)
    }
}
