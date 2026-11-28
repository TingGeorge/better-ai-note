import { type LogEntry, logResponse } from "../log.ts";
import type { AgentErrorKind, Ending } from "./types.ts";

type Outcome = "done" | "bad_request" | "busy" | AgentErrorKind;

// bad_request and busy come from the generate module itself; neither needs a reason
type RequestEnding =
    | Ending
    | {
          outcome: "bad_request" | "busy";
          message: string;
      };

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
 * `{ error, message }` with the HTTP status of the error table; agent_failed also carries its
 * `reason`, which the page turns into text (the message only goes to the log).
 */
export async function logAndAnswer(entry: LogEntry & RequestEnding): Promise<Response> {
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
    // JSON leaves out a reason that is undefined
    const reason = entry.outcome === "agent_failed" ? entry.reason : undefined;
    return Response.json({ error: entry.outcome, reason, message: entry.message }, { status });
}
