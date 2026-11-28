import {
    type Options,
    type Query,
    query,
    type SDKAssistantMessage,
    type SDKAssistantMessageError,
    type SDKMessage,
    type SDKResultMessage,
    type SDKUserMessage,
    type SessionStore,
} from "@anthropic-ai/claude-agent-sdk";

import { CANVAS_SERVER_NAME, CANVAS_TOOL_NAMES, createCanvasMcpServer } from "../canvas/index.ts";
import { claudeCodeProcess, noteClaudeCodeVersion } from "../claude-code.ts";
import type { AgentErrorKind, Ending, FailureReason, Model } from "./types.ts";

export type AgentInput = {
    rules: string;
    content: SDKUserMessage["message"]["content"];
    // The note's memory (memory/index.ts): the store adapter and the conversation to resume
    sessionStore: SessionStore;
    resume: string | undefined;
    model: Model;
    signal: AbortSignal;
};

// The message is the AI's final words when done; what went wrong otherwise
export type AgentResult = Ending & {
    // Full names in call order, e.g. "mcp__canvas__get_scene"
    toolsUsed: string[];
    // null when Claude Code ended without a result message
    turns: number | null;
    cacheReadInputTokens: number | null;
    // What Claude Code reported (e.g. "claude-sonnet-5-5"), or the requested short name until it does
    model: string;
};

// What a run saw, collected while reading; judgeRun turns it into the result
type RunFacts = {
    stopReason?: {
        outcome: "cancelled" | "unexpected_tools";
        message: string;
    };
    startError?: string;
    // The memory file rejected an append; the SDK drops that batch and goes on
    mirrorError?: string;
    thrownError?: string;
    result?: SDKResultMessage;
    assistantError?: SDKAssistantMessageError;
    // Claude Code's own @internal tag for the API error, e.g. "usage_limit_reached" (not in sdk.d.ts):
    // the result's, or the last frame's when the run ends without a result
    apiError?: string;
    // An assistant frame had an error but no is_api_error_message, so this Claude Code does not tag
    // its API errors. A run with no error frame says nothing, so it stays false then.
    cliLeavesApiErrorsUntagged: boolean;
    usageLimitRejected: boolean;
    reportedModel?: string;
    toolsUsed: string[];
};

const MAX_TURNS = 12;
const CANVAS_WAIT_MS = 10_000;
const CANVAS_POLL_MS = 100;
const INTERRUPT_WAIT_MS = 1_000;

/**
 * Runs Claude Code once on this request with only the six canvas tools, continuing the note's
 * conversation from its memory, and waits until it ends.
 * Whatever goes wrong in Claude Code comes back as an outcome from the error table, not thrown.
 * `runQuery` is the SDK's query(); tests pass a fake that plays back messages.
 */
export async function runAgent(input: AgentInput, runQuery = query): Promise<AgentResult> {
    const claudeCode = claudeCodeProcess();
    if (!claudeCode) {
        return failedBeforeStart(
            "claude_code_unavailable",
            "CLAUDE_CODE_PATH is not set",
            input.model,
        );
    }

    // Right before the abort listener is added, with no await in between, so no cancel slips through
    if (input.signal.aborted) {
        return failedBeforeStart(
            "cancelled",
            "The request was cancelled before the start",
            input.model,
        );
    }

    // The prompt stream waits twice: before sending (until the canvas tools are connected) and after
    // (until the first result or a stop). Ending the stream closes Claude Code's stdin, and
    // interrupt() travels over stdin. (SDK 0.3.332 also holds stdin open itself while an in-process
    // MCP server is attached, see hasBidirectionalNeeds in sdk.mjs; we do not rely on that.)
    const canSend = Promise.withResolvers<boolean>();
    const inputDone = Promise.withResolvers<void>();
    const userMessage: SDKUserMessage = {
        type: "user",
        parent_tool_use_id: null,
        message: {
            role: "user",
            content: input.content,
        },
    };

    async function* prompt(): AsyncGenerator<SDKUserMessage> {
        if (!(await canSend.promise)) {
            return;
        }

        yield userMessage;
        await inputDone.promise;
    }

    const abortController = new AbortController();
    const options: Options = {
        // The program, working folder and environment, the same as the Summarizer's
        ...claudeCode,
        settingSources: [],
        settings: {
            // settingSources: [] does not stop Claude Code from reading the user's own auto-memory for
            // the working directory into the prompt (seen 2026-11-28 with cwd inside a repo)
            autoMemoryEnabled: false,
            // The memory module compacts after a round (memory/index.ts); the SDK's own compaction
            // could start in the middle of one. Both off: measured in docs/experiments/self-compaction.ts
            autoCompactEnabled: false,
            idleCompaction: false,
        },
        systemPrompt: input.rules,
        model: input.model,
        maxTurns: MAX_TURNS,
        // No built-in tools; the canvas tools are allowed without asking and anything else is denied
        tools: [],
        mcpServers: { [CANVAS_SERVER_NAME]: createCanvasMcpServer() },
        mcpServersDelivery: "initialize",
        // Without it Claude Code also connects the user's claude.ai connectors (131 tools on the
        // owner's Mac), which settingSources: [] does not stop
        strictMcpConfig: true,
        allowedTools: [...CANVAS_TOOL_NAMES],
        permissionMode: "dontAsk",
        abortController,
        // The note's earlier conversation: read from its memory.jsonl, and this run is appended to it
        // The store mirrors the local transcript, so it needs the local write (sdk.d.ts: it cannot be
        // used with persistSession: false); that leaves a copy under ~/.claude/projects too. On resume
        // the SDK reads the store, not that copy (checked after a rewrite with the same working folder)
        persistSession: true,
        sessionStore: input.sessionStore,
        resume: input.resume,
    };
    const q = runQuery({ prompt: prompt(), options });

    const facts: RunFacts = {
        cliLeavesApiErrorsUntagged: false,
        usageLimitRejected: false,
        toolsUsed: [],
    };
    let stopping: Promise<void> | undefined;

    // The input stays open here so interrupt() can still reach Claude Code; the result it causes,
    // or the finally block below, closes it
    function stop(): void {
        canSend.resolve(false);
        stopping ??= stopQuery(q, abortController);
    }

    function onAbort(): void {
        // Once the first result is in, the agent is done: keep reading so the session finishes writing
        if (facts.result !== undefined) {
            return;
        }

        facts.stopReason ??= {
            outcome: "cancelled",
            message: "The request was cancelled",
        };
        stop();
    }

    input.signal.addEventListener("abort", onAbort, { once: true });
    try {
        // Before sending: checks that cost no model turn
        try {
            const canvasConnected = await canvasConnects(q, abortController.signal);
            if (canvasConnected) {
                canSend.resolve(true);
            } else {
                facts.stopReason ??= {
                    outcome: "unexpected_tools",
                    message: "The canvas tools did not connect",
                };
                stop();
            }
        } catch (error) {
            facts.startError = errorText(error);
            stop();
        }

        // Read to the end even after the first result, so Claude Code finishes writing the session
        try {
            for await (const message of q) {
                noteMessage(message, facts);

                const isInit = message.type === "system" && message.subtype === "init";
                if (isInit && !isExactlyCanvasTools(message.tools)) {
                    const tools = message.tools.join(", ");
                    facts.stopReason ??= {
                        outcome: "unexpected_tools",
                        message: `The agent got other tools than the six canvas tools: ${tools}`,
                    };
                    stop();
                }

                if (message.type === "result") {
                    inputDone.resolve();
                }
            }
        } catch (error) {
            // Every error result is followed by a thrown Error; the result read before it is what counts
            facts.thrownError = errorText(error);
        }
    } finally {
        input.signal.removeEventListener("abort", onAbort);
        canSend.resolve(false);
        inputDone.resolve();
        await stopping;
    }

    return judgeRun(facts, input.model);
}

function failedBeforeStart(
    outcome: "claude_code_unavailable" | "cancelled",
    message: string,
    model: Model,
): AgentResult {
    return {
        outcome,
        message,
        toolsUsed: [],
        turns: null,
        cacheReadInputTokens: null,
        model,
    };
}

// interrupt() is the fast stop (about 40 ms): tool calls not yet run are rejected. abort() then
// ends the claude process; on its own it takes about 2 s and lets calls already sent still run.
async function stopQuery(q: Query, abortController: AbortController): Promise<void> {
    // interrupt() rejects when Claude Code has already ended; abort() below covers that case
    const interrupted = q.interrupt().catch(() => undefined);
    await Promise.race([interrupted, Bun.sleep(INTERRUPT_WAIT_MS)]);
    abortController.abort();
}

// Throws when Claude Code did not start (e.g. "Claude Code native binary not found at …")
async function canvasConnects(q: Query, signal: AbortSignal): Promise<boolean> {
    const initialized = await q.initializationResult();
    noteClaudeCodeVersion(initialized.claude_code_version);

    // The server starts as "pending" and is "connected" after about 0.3 s
    const deadline = Date.now() + CANVAS_WAIT_MS;
    while (Date.now() < deadline && !signal.aborted) {
        const statuses = await q.mcpServerStatus();
        const canvas = statuses.find((status) => status.name === CANVAS_SERVER_NAME);
        if (canvas?.status === "connected") {
            return true;
        }

        const hasGivenUp = canvas !== undefined && canvas.status !== "pending";
        if (hasGivenUp) {
            return false;
        }

        await Bun.sleep(CANVAS_POLL_MS);
    }

    return false;
}

function noteMessage(message: SDKMessage, facts: RunFacts): void {
    if (message.type === "system" && message.subtype === "init") {
        facts.reportedModel = message.model;
        noteClaudeCodeVersion(message.claude_code_version);
        return;
    }

    // Can come after the result, so it is noted whenever it arrives
    if (message.type === "system" && message.subtype === "mirror_error") {
        facts.mirrorError ??= message.error;
        return;
    }

    if (message.type === "assistant") {
        for (const block of message.message.content) {
            if (block.type === "tool_use") {
                facts.toolsUsed.push(block.name);
            }
        }
        noteFrameError(message, facts);
        return;
    }

    // While on extra usage the plan's limit is passed but requests still go through
    if (message.type === "rate_limit_event" && message.rate_limit_info.status === "rejected") {
        // Like a frame's error: only the first result counts, so an event after it changes nothing
        if (facts.result === undefined) {
            facts.usageLimitRejected = message.rate_limit_info.isUsingOverage !== true;
        }
        return;
    }

    // Only the first result counts
    if (message.type === "result" && facts.result === undefined) {
        facts.result = message;

        // Claude Code's own rule reads only the result, so a frame's tag, maybe from an earlier
        // API call, only counts for a run that ends without a result
        facts.apiError = internalApiError(message);
    }
}

// Only the first result counts, so a frame after it cannot change what went wrong
function noteFrameError(message: SDKAssistantMessage, facts: RunFacts): void {
    if (facts.result !== undefined) {
        return;
    }

    facts.assistantError = message.error ?? facts.assistantError;

    // Claude Code's @internal fields, not in sdk.d.ts: the SDK passes each line of Claude Code's
    // output through as is, so they are there when Claude Code sends them
    facts.apiError = internalApiError(message) ?? facts.apiError;

    const isTagged = "is_api_error_message" in message && message.is_api_error_message === true;
    const isUntaggedErrorFrame = message.error !== undefined && !isTagged;
    if (isUntaggedErrorFrame) {
        facts.cliLeavesApiErrorsUntagged = true;
    }
}

function internalApiError(message: SDKMessage): string | undefined {
    if ("api_error" in message && typeof message.api_error === "string") {
        return message.api_error;
    }

    return undefined;
}

// The init message's list is the filtered one (mcpServerStatus() lists the canvas server's tools
// before filtering), so this is the check that the agent got exactly our tools
function isExactlyCanvasTools(tools: string[]): boolean {
    const hasEveryCanvasTool = CANVAS_TOOL_NAMES.every((name) => tools.includes(name));
    return hasEveryCanvasTool && tools.length === CANVAS_TOOL_NAMES.length;
}

// A stop we started outranks everything: it also ends in an error result and a thrown Error
function judgeRun(facts: RunFacts, requestedModel: Model): AgentResult {
    const { result } = facts;
    const counts = {
        toolsUsed: facts.toolsUsed,
        turns: result?.num_turns ?? null,
        // Summed over this request's turns (sdk.d.ts), so turns 2+ reading what turn 1 cached count too;
        // the hit from an earlier request is the first turn's read (seen in memory.jsonl, 2026-11-28)
        cacheReadInputTokens: result?.usage.cache_read_input_tokens ?? null,
        model: facts.reportedModel ?? requestedModel,
    };

    if (facts.stopReason) {
        return { ...counts, ...facts.stopReason };
    }

    if (facts.startError !== undefined) {
        const message = `Claude Code did not start: ${facts.startError}`;
        return { ...counts, outcome: "claude_code_unavailable", message };
    }

    // Like the usage limit, a frame's tag counts when no result came: it says why, so not a crash
    if (result === undefined) {
        const message = `The agent ended without a result: ${facts.thrownError ?? "no error was reported"}`;
        const needsCredits = facts.apiError === "long_context_credits_required";
        const reason = needsCredits ? "needs_credits" : "crashed";
        return { ...counts, ...failure(facts, message, reason) };
    }

    // Judge by is_error: a wrong model name ends as subtype "success" with is_error true
    const isSuccess = result.subtype === "success" && !result.is_error;

    // A finished run fails then: the AI would not remember this request next time. Any other
    // failure says more about what went wrong, so it keeps its own kind.
    if (isSuccess && facts.mirrorError !== undefined) {
        const message = `Part of this request could not be saved to the note's memory: ${facts.mirrorError}`;
        return { ...counts, outcome: "agent_failed", reason: "memory_save", message };
    }

    if (isSuccess) {
        return { ...counts, outcome: "done", message: result.result };
    }

    if (result.subtype === "error_max_turns") {
        const message = `The agent stopped after ${MAX_TURNS} steps.`;
        return { ...counts, outcome: "agent_failed", reason: "max_turns", message };
    }

    const errorMessage = result.subtype === "success" ? result.result : result.errors.join("; ");
    return { ...counts, ...failure(facts, errorMessage, apiFailureReason(result, facts)) };
}

// The kind comes from what Claude Code reported; `reason` only counts when that is agent_failed
function failure(facts: RunFacts, message: string, reason: FailureReason): Ending {
    const kind = errorKind(facts);
    if (kind === "agent_failed") {
        return { outcome: kind, reason, message };
    }

    return { outcome: kind, message };
}

// The usage limit is what Claude Code 2.1.332 itself calls one: api_error "usage_limit_reached" or
// "model_requires_usage_credits" (its rule, read in its binary). A bare "rate_limit" error is not:
// it comes with every 429, also the short-lived "Server is temporarily limiting requests (not your
// usage limit)", and on a subscription login Claude Code then sends a rate_limit_event "rejected"
// for every 429 too, so that event only counts for a Claude Code seen not to tag its API errors.
// ponytail: api_error is @internal in Claude Code 2.1.332 (not in sdk.d.ts) and was read in its
// binary, not seen from a used-up plan; re-check it after a Claude Code upgrade (the log has the
// reason and the message). Ceiling: a real usage limit reads "busy, try again" if the field is
// renamed, or if Claude Code does not recognise the limit's text and so leaves the tag off.
function errorKind(facts: RunFacts): AgentErrorKind {
    const { assistantError, apiError } = facts;
    const claudeCodeSaysUsageLimit =
        apiError === "usage_limit_reached" || apiError === "model_requires_usage_credits";
    const rejectedOnUntaggedCli = facts.cliLeavesApiErrorsUntagged && facts.usageLimitRejected;
    const hitUsageLimit =
        assistantError === "billing_error" || claudeCodeSaysUsageLimit || rejectedOnUntaggedCli;
    if (hitUsageLimit) {
        return "usage_limit";
    }

    // Claude Code cannot work for this account until the user does something in Setup check
    const isAccountProblem =
        assistantError === "authentication_failed" ||
        assistantError === "oauth_org_not_allowed" ||
        assistantError === "account_on_hold" ||
        assistantError === "verification_required" ||
        assistantError === "cloud_credential_error";
    if (isAccountProblem) {
        return "claude_code_unavailable";
    }

    return "agent_failed";
}

// What Claude Code 2.1.332 (the binary of SDK 0.3.332) reports once the API call failed after its
// own retries, read in that binary: the assistant message's error is "server_error" for a 5xx, for
// a lost connection or timeout, and also for repeated 529s ("Repeated 529 Overloaded errors"); the
// result's api_error_status tells them apart (529, 5xx, or null when no HTTP answer came).
// "overloaded" itself only appears on the api_retry messages, and is taken here too in case a
// later Claude Code puts it on the assistant message. A 429 ("rate_limit") without Claude Code's
// usage-limit tag (errorKind) is the API asking to slow down, so it counts as overloaded too.
// Also a 429, but not overloaded: api_error "long_context_credits_required", which
// Claude Code 2.1.332 sends when a request over the 200K-token context needs usage credits ("Usage
// credits required for 1M context", read in its binary). The same request would be refused again;
// a retry can fit only because generate compacts the note's memory after this reason.
function apiFailureReason(result: SDKResultMessage, facts: RunFacts): FailureReason {
    const status = result.subtype === "success" ? result.api_error_status : undefined;
    const { assistantError } = facts;
    if (facts.apiError === "long_context_credits_required") {
        return "needs_credits";
    }

    const isOverloaded =
        status === 529 ||
        status === 429 ||
        assistantError === "overloaded" ||
        assistantError === "rate_limit";
    if (isOverloaded) {
        return "overloaded";
    }

    if (assistantError !== "server_error") {
        return "unknown";
    }

    const hadNoHttpAnswer = status === null || status === undefined;
    return hadNoHttpAnswer ? "unreachable" : "server_error";
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
