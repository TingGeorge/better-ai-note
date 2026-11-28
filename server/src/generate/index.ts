// The generate module: one AI request, from the JSON body to the answer.
// Design: docs/backend-architecture.html, section 3.
import { showOrganizingMemory } from "../canvas/index.ts";
import { lastReportedClaudeCodeVersion } from "../claude-code.ts";
import { compactAfterRound, type Memory, openMemory } from "../memory/index.ts";
import { type AgentResult, runAgent } from "./agent.ts";
import { buildPrompt } from "./prompt.ts";
import { parseGenerateBody } from "./request-body.ts";
import { logAndAnswer } from "./respond.ts";
import type { Ending } from "./types.ts";

const ENDPOINT = "/generate";

// Two requests at once would write the same memory file. One note is open at a time, so one
// request at a time for the whole server is enough.
let isRunning = false;

/**
 * POST /generate: checks the body, opens the note's memory, runs the agent on the note (a client
 * that disconnects cancels it), writes one log line for every request and answers
 * `{ status: "done", message }` or `{ error, message }` (agent_failed also has `reason`). Then the
 * memory module compacts the memory in the background when it is due. `run` is runAgent; tests
 * pass a fake.
 */
export async function generate(request: Request, run = runAgent): Promise<Response> {
    const startedAt = Date.now();

    const parsed = await parseGenerateBody(request);
    if ("problem" in parsed) {
        return logAndAnswer({
            endpoint: ENDPOINT,
            request: "",
            selectedCount: 0,
            hasScreenshot: false,
            toolsUsed: [],
            turns: null,
            durationMs: Date.now() - startedAt,
            model: "",
            cacheReadInputTokens: null,
            claudeCodeVersion: lastReportedClaudeCodeVersion(),
            outcome: "bad_request",
            message: parsed.problem,
        });
    }

    const { body } = parsed;
    const asked = {
        endpoint: ENDPOINT,
        request: body.request,
        selectedCount: body.selectedIds.length,
        hasScreenshot: body.screenshot !== undefined,
    };

    // No await between the check and the set, so a second request can never slip in
    if (isRunning) {
        return logAndAnswer({
            ...asked,
            toolsUsed: [],
            turns: null,
            durationMs: Date.now() - startedAt,
            model: body.model,
            cacheReadInputTokens: null,
            claudeCodeVersion: lastReportedClaudeCodeVersion(),
            outcome: "busy",
            message: "Another AI request is still running",
        });
    }

    isRunning = true;
    let memory: Memory | undefined;
    let result: AgentResult;
    try {
        // Waits while the memory is still being compacted after the last request: the page then
        // reads "Organizing memory…" instead of its working label
        memory = await openMemory(body.noteFolder, {
            signal: request.signal,
            onCompactionWait: showOrganizingMemory,
        });
        const { rules, content } = buildPrompt(body);
        result = await run({
            rules,
            content,
            sessionStore: memory.sessionStore,
            resume: memory.resume,
            model: body.model,
            signal: request.signal,
        });
    } catch (error) {
        const cause = error instanceof Error ? error.message : String(error);

        // runAgent reports failures as outcomes, so a throw from it is a bug (e.g. query() throwing at
        // once); the shell still gets the usual JSON and the log still gets its line
        let ending: Ending = {
            outcome: "agent_failed",
            reason: "crashed",
            message: `The agent crashed: ${cause}`,
        };
        const isCancelledWhileOpening = memory === undefined && request.signal.aborted;
        if (isCancelledWhileOpening) {
            ending = { outcome: "cancelled", message: cause };
        } else if (memory === undefined) {
            ending = {
                outcome: "agent_failed",
                reason: "memory_open",
                message: `The memory of this note could not be opened: ${cause}`,
            };
        }

        result = {
            ...ending,
            toolsUsed: [],
            turns: null,
            cacheReadInputTokens: null,
            model: body.model,
        };
    } finally {
        // Only now: runAgent returns after Claude Code has ended and the memory is written
        isRunning = false;
    }

    // A request refused for needing usage credits leaves a note that cannot shrink on its own
    const isCreditsRefusal = result.outcome === "agent_failed" && result.reason === "needs_credits";

    // In the same tick as isRunning = false, so a new request cannot open the memory before the
    // compaction counts as running. It runs in the background while the answer goes out.
    if (memory !== undefined) {
        void compactAfterRound(memory, isCreditsRefusal ? "needs_credits" : "round_done");
    }

    // The result's fields as they are: outcome, message, reason (agent_failed only) and the counts
    return logAndAnswer({
        ...asked,
        ...result,
        durationMs: Date.now() - startedAt,
        // Read after the run, so it is the version this run reported when it reported one
        claudeCodeVersion: lastReportedClaudeCodeVersion(),
    });
}
