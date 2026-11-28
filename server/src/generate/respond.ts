import { type LogEntry, logResponse } from "../log.ts";
import type { AgentErrorKind } from "./types.ts";

type Outcome = "done" | "bad_request" | "busy" | AgentErrorKind;

// The design's error table
const HTTP_STATUS: Record<Exclude<Outcome, "done">, number> = {
    bad_request: 400,
    busy: 409,
    claude_code_unavailable: 503,
    unexpected_tools: 500,
    usage_limit: 429,
    agent_failed: 500,
    // The client is gone and never reads it; 499 is nginx's "client closed request"
    cancelled: 499,
};

/**
 * Writes the request's one log line, then answers `{ status: "done", message }` or
 * `{ error, message }` with the HTTP status of the error table.
 */
export async function logAndAnswer(entry: LogEntry & { outcome: Outcome }): Promise<Response> {
    // A lost log line must not cost the user the AI's work
    try {
        await logResponse(entry);
    } catch (error) {
        console.error(
            `The log line for a /generate request (${entry.outcome}) was not written: ${error}`,
        );
    }

    if (entry.outcome === "done") {
        return Response.json({ status: "done", message: entry.message });
    }

    const status = HTTP_STATUS[entry.outcome];
    return Response.json({ error: entry.outcome, message: entry.message }, { status });
}
