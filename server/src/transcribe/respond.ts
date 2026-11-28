import { lastReportedClaudeCodeVersion } from "../claude-code.ts";
import { logResponse } from "../log.ts";

type Outcome = "done" | "bad_request" | "stt_not_configured" | "stt_failed" | "cancelled";

type Answer = {
    outcome: Outcome;
    // What the user said; empty unless done
    text: string;
    // What went wrong; empty when done
    message: string;
    // STT_MODEL, empty when it is not set
    model: string;
    startedAt: number;
};

const HTTP_STATUS: Record<Exclude<Outcome, "done">, number> = {
    bad_request: 400,
    // Like claude_code_unavailable: the server is missing a setting, the request is fine
    stt_not_configured: 503,
    // The service behind this server failed: a bad gateway
    stt_failed: 502,
    // The client is gone and never reads it; 499 is nginx's "client closed request", as in /generate
    cancelled: 499,
};

/**
 * Writes the request's one log line, then answers `{ text }` or `{ error, message }` with the
 * HTTP status of the error table. The log line never holds the audio or the key.
 */
export async function logAndAnswer(answer: Answer): Promise<Response> {
    // A lost log line must not cost the user what they said
    try {
        await logResponse({
            endpoint: "/transcribe",
            request: answer.text,
            // A transcription involves no canvas, tools or Claude Code
            selectedCount: 0,
            hasScreenshot: false,
            toolsUsed: [],
            turns: null,
            durationMs: Date.now() - answer.startedAt,
            model: answer.model,
            cacheReadInputTokens: null,
            claudeCodeVersion: lastReportedClaudeCodeVersion(),
            outcome: answer.outcome,
            message: answer.message,
        });
    } catch (error) {
        console.error(
            `The log line for a /transcribe request (${answer.outcome}) was not written: ${error}`,
        );
    }

    if (answer.outcome === "done") {
        return Response.json({ text: answer.text });
    }

    const status = HTTP_STATUS[answer.outcome];
    return Response.json({ error: answer.outcome, message: answer.message }, { status });
}
