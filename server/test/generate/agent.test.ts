import { afterAll, expect, test } from "bun:test";
import type {
    Options,
    Query,
    query,
    SDKUserMessage,
    SessionStore,
} from "@anthropic-ai/claude-agent-sdk";

import { CANVAS_TOOL_NAMES } from "../../src/canvas/index.ts";
import { lastReportedClaudeCodeVersion, noteClaudeCodeVersion } from "../../src/claude-code.ts";
import { type AgentInput, runAgent } from "../../src/generate/agent.ts";

// What the fake Claude Code does, in order, once the user message has arrived
type Script = {
    canvasStatus?: "connected" | "failed";
    // initializationResult() and the message stream both fail with this, like a missing binary
    startError?: string;
    messages?: object[];
    // After `messages`, wait for interrupt() or abort(), then play `afterStop`
    pauseUntilStopped?: boolean;
    afterStop?: object[];
    // Thrown last, as the SDK does after every error result
    thenThrow?: string;
    // initializationResult()'s claude_code_version
    initializeVersion?: string;
};

const SIX_TOOLS = [...CANVAS_TOOL_NAMES];

// What Claude Code 2.1.332 writes when the API stays at 529 through its retries (read in its binary)
const OVERLOADED_TEXT =
    "API Error: Repeated 529 Overloaded errors. The API is at capacity \u2014 this is usually temporary. " +
    "Try again in a moment.";

// Stands in for the note's memory (memory/index.ts); these tests never write to it
const FAKE_STORE: SessionStore = {
    append: async () => {},
    load: async () => null,
};

const originalClaudeCodePath = Bun.env.CLAUDE_CODE_PATH;
Bun.env.CLAUDE_CODE_PATH = "/fake/claude";

afterAll(() => {
    restoreEnv("CLAUDE_CODE_PATH", originalClaudeCodePath);
});

// Assigning undefined to Bun.env stores the string "undefined", so an unset variable is deleted
function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) {
        delete Bun.env[name];
    } else {
        Bun.env[name] = value;
    }
}

test("returns_done_with_the_final_message_tools_turns_and_cache_tokens", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            toolUseMessage("mcp__canvas__get_scene"),
            toolUseMessage("mcp__canvas__add_elements"),
            resultMessage({ result: "I added a bar chart on the right.", num_turns: 3 }),
        ],
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toEqual({
        outcome: "done",
        message: "I added a bar chart on the right.",
        toolsUsed: ["mcp__canvas__get_scene", "mcp__canvas__add_elements"],
        turns: 3,
        cacheReadInputTokens: 1200,
        model: "claude-sonnet-5-5",
    });
});

test("passes_only_the_canvas_tools_and_every_option_explicitly", async () => {
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });

    await runAgent(agentInput(), fake.runQuery);

    expect(fake.options()).toEqual({
        pathToClaudeCodeExecutable: "/fake/claude",
        cwd: process.cwd(),
        settingSources: [],
        settings: { autoMemoryEnabled: false, autoCompactEnabled: false, idleCompaction: false },
        systemPrompt: "the rules",
        model: "sonnet",
        maxTurns: 12,
        tools: [],
        mcpServers: { canvas: expect.objectContaining({ type: "sdk", name: "canvas" }) },
        mcpServersDelivery: "initialize",
        strictMcpConfig: true,
        allowedTools: SIX_TOOLS,
        permissionMode: "dontAsk",
        abortController: expect.any(AbortController),
        persistSession: true,
        sessionStore: agentInput().sessionStore,
        resume: undefined,
        env: expect.objectContaining({ PATH: Bun.env.PATH }),
    });
});

test("resumes_the_notes_conversation_through_the_memory_store_it_is_given", async () => {
    const input = { ...agentInput(), resume: "s-1" };
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });

    await runAgent(input, fake.runQuery);

    expect(fake.options()?.resume).toBe("s-1");
    expect(fake.options()?.sessionStore).toBe(input.sessionStore);
});

test("keeps_the_access_token_and_stt_settings_out_of_claude_codes_environment", async () => {
    const original = { ACCESS_TOKEN: Bun.env.ACCESS_TOKEN, STT_API_KEY: Bun.env.STT_API_KEY };
    Bun.env.ACCESS_TOKEN = "secret-token";
    Bun.env.STT_API_KEY = "secret-key";
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });

    await runAgent(agentInput(), fake.runQuery);
    restoreEnv("ACCESS_TOKEN", original.ACCESS_TOKEN);
    restoreEnv("STT_API_KEY", original.STT_API_KEY);

    const env = fake.options()?.env ?? {};
    expect(env).not.toHaveProperty("ACCESS_TOKEN");
    expect(env).not.toHaveProperty("STT_API_KEY");
    expect(env.HOME).toBe(Bun.env.HOME);
});

test("reports_agent_failed_when_the_memory_rejects_an_append_even_after_the_result", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            resultMessage({ result: "Done." }),
            {
                type: "system",
                subtype: "mirror_error",
                error: "disk full",
                key: { projectKey: "p", sessionId: "s" },
            },
        ],
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "memory_save" });
    expect(result.message).toContain("disk full");
});

test("sends_the_content_only_after_the_canvas_is_connected_and_closes_input_after_the_result", async () => {
    const input = agentInput();
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });

    await runAgent(input, fake.runQuery);

    expect(fake.sentContent()).toEqual(input.content);
    expect(fake.events).toEqual(["initialization", "mcp status", "sent", "input closed"]);
});

test("stops_with_unexpected_tools_when_init_lists_other_tools", async () => {
    const fake = fakeClaudeCode({
        messages: [initMessage([...SIX_TOOLS, "Bash"])],
        pauseUntilStopped: true,
        afterStop: [
            resultMessage({
                subtype: "error_during_execution",
                is_error: true,
                errors: ["aborted"],
            }),
        ],
        thenThrow: "Claude Code returned an error result: aborted",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("unexpected_tools");
    expect(result.message).toContain("Bash");
    expect(fake.events).toContain("interrupt");
    expect(fake.events.indexOf("interrupt")).toBeLessThan(fake.events.indexOf("abort"));
});

test("stops_with_unexpected_tools_when_init_lacks_canvas_tools", async () => {
    const fake = fakeClaudeCode({
        messages: [initMessage(SIX_TOOLS.slice(0, 5))],
        pauseUntilStopped: true,
        afterStop: [
            resultMessage({
                subtype: "error_during_execution",
                is_error: true,
                errors: ["aborted"],
            }),
        ],
        thenThrow: "Claude Code returned an error result: aborted",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("unexpected_tools");
});

test("stops_with_unexpected_tools_without_sending_when_the_canvas_does_not_connect", async () => {
    const fake = fakeClaudeCode({ canvasStatus: "failed" });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("unexpected_tools");
    expect(result.message).toBe("The canvas tools did not connect");
    expect(fake.events).not.toContain("sent");
});

test("reports_agent_failed_after_max_turns", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            toolUseMessage("mcp__canvas__get_scene"),
            resultMessage({
                subtype: "error_max_turns",
                is_error: true,
                num_turns: 12,
                errors: [],
            }),
        ],
        thenThrow: "Claude Code returned an error result: max turns",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "max_turns" });
    expect(result.message).toBe("The agent stopped after 12 steps.");
    expect(result.turns).toBe(12);
});

test("reports_agent_failed_when_claude_code_ends_without_a_result", async () => {
    const fake = fakeClaudeCode({
        messages: [initMessage(SIX_TOOLS)],
        thenThrow: "Claude Code process exited with code 1",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "crashed" });
    expect(result.message).toStartWith("The agent ended without a result");
});

test("treats_a_success_subtype_with_is_error_as_a_failure", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("model_not_found"),
            resultMessage({ is_error: true, result: "There's an issue with the selected model" }),
        ],
        thenThrow: "Claude Code returned an error result: model",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "unknown" });
    expect(result.message).toBe("There's an issue with the selected model");
});

test("judges_by_the_result_read_before_the_thrown_error", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            resultMessage({
                subtype: "error_during_execution",
                is_error: true,
                num_turns: 2,
                errors: ["tool crashed"],
            }),
        ],
        thenThrow: "Claude Code returned an error result: tool crashed",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "unknown" });
    expect(result.message).toBe("tool crashed");
    expect(result.turns).toBe(2);
});

test("reports_overloaded_when_the_api_stays_at_529_through_claude_codes_retries", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            apiRetryMessage("overloaded", 529),
            apiRetryMessage("overloaded", 529),
            assistantErrorMessage("server_error", OVERLOADED_TEXT),
            resultMessage({ is_error: true, api_error_status: 529, result: OVERLOADED_TEXT }),
        ],
        thenThrow: "Claude Code returned an error result: overloaded",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({
        outcome: "agent_failed",
        reason: "overloaded",
        message: OVERLOADED_TEXT,
    });
});

test("reports_server_error_for_an_api_5xx_and_unreachable_when_no_http_answer_came", async () => {
    const serverError = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("server_error", "API Error: 500 Internal server error."),
            resultMessage({ is_error: true, api_error_status: 500, result: "API Error: 500" }),
        ],
        thenThrow: "Claude Code returned an error result: 500",
    });
    const connectionLost = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("server_error", "API Error: Connection error."),
            resultMessage({ is_error: true, api_error_status: null, result: "Connection error." }),
        ],
        thenThrow: "Claude Code returned an error result: connection",
    });

    const fromServerError = await runAgent(agentInput(), serverError.runQuery);
    const fromConnectionLost = await runAgent(agentInput(), connectionLost.runQuery);

    expect(fromServerError).toMatchObject({ outcome: "agent_failed", reason: "server_error" });
    expect(fromConnectionLost).toMatchObject({ outcome: "agent_failed", reason: "unreachable" });
});

test("reports_usage_limit_after_a_rejected_rate_limit_event_on_a_cli_that_does_not_tag_api_errors", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            { type: "rate_limit_event", rate_limit_info: { status: "rejected" } },
            assistantErrorMessage("rate_limit", "Usage limit reached", {
                is_api_error_message: undefined,
            }),
            resultMessage({ is_error: true, result: "Usage limit reached" }),
        ],
        thenThrow: "Claude Code returned an error result: limit",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("usage_limit");
});

test("reports_claude_code_unavailable_when_not_logged_in", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("authentication_failed"),
            resultMessage({ is_error: true, result: "Not logged in" }),
        ],
        thenThrow: "Claude Code returned an error result: login",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("claude_code_unavailable");
});

test.each([
    "oauth_org_not_allowed",
    "account_on_hold",
    "verification_required",
    "cloud_credential_error",
])("reports_claude_code_unavailable_for_the_account_problem_%s", async (error) => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage(error),
            resultMessage({ is_error: true, result: "Account problem" }),
        ],
        thenThrow: "Claude Code returned an error result: account",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("claude_code_unavailable");
});

// What Claude Code 2.1.332 sends on a subscription login for every 429: it forces the status to
// "rejected" (extractQuotaStatusFromError), also for the short-lived throttle (read in its binary)
const REJECTED_EVENT = {
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", unifiedRateLimitFallbackAvailable: false },
};

test.each(["usage_limit_reached", "model_requires_usage_credits"])(
    "reports_usage_limit_when_the_result_says_%s_in_api_error",
    async (apiError) => {
        const text = "You've hit your limit \u00b7 resets 5pm";
        const fake = fakeClaudeCode({
            messages: [
                initMessage(SIX_TOOLS),
                REJECTED_EVENT,
                assistantErrorMessage("rate_limit", text),
                resultMessage({
                    is_error: true,
                    api_error_status: 429,
                    api_error: apiError,
                    result: text,
                }),
            ],
            thenThrow: "Claude Code returned an error result: limit",
        });

        const result = await runAgent(agentInput(), fake.runQuery);

        expect(result.outcome).toBe("usage_limit");
    },
);

test.each(["usage_limit_reached", "model_requires_usage_credits"])(
    "reports_usage_limit_when_a_frame_says_%s_in_api_error_and_no_result_comes",
    async (apiError) => {
        const text = "You've hit your limit \u00b7 resets 5pm";
        const fake = fakeClaudeCode({
            messages: [
                initMessage(SIX_TOOLS),
                REJECTED_EVENT,
                assistantErrorMessage("rate_limit", text, { api_error: apiError }),
            ],
            thenThrow: "Claude Code process exited with code 1",
        });

        const result = await runAgent(agentInput(), fake.runQuery);

        expect(result.outcome).toBe("usage_limit");
    },
);

test("reports_usage_limit_for_a_billing_error", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("billing_error", "Credit balance is too low"),
            resultMessage({ is_error: true, result: "Credit balance is too low" }),
        ],
        thenThrow: "Claude Code returned an error result: billing",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("usage_limit");
});

// Claude Code's own rule reads only the result, so an earlier frame's tag does not stick
test("a_usage_limit_frame_followed_by_a_500_result_is_a_server_error", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("rate_limit", "You've hit your limit", {
                api_error: "usage_limit_reached",
            }),
            assistantErrorMessage("server_error", "API Error: 500 Internal server error."),
            resultMessage({ is_error: true, api_error_status: 500, result: "API Error: 500" }),
        ],
        thenThrow: "Claude Code returned an error result: 500",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "server_error" });
});

// Only the first result counts, so a frame after it does not turn it into another failure
test("a_500_result_followed_by_a_usage_limit_frame_is_a_server_error", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("server_error", "API Error: 500 Internal server error."),
            resultMessage({ is_error: true, api_error_status: 500, result: "API Error: 500" }),
            assistantErrorMessage("rate_limit", "You've hit your limit", {
                api_error: "usage_limit_reached",
            }),
        ],
        thenThrow: "Claude Code returned an error result: 500",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "server_error" });
});

test("a_request_that_needs_usage_credits_for_its_long_context_reports_needs_credits", async () => {
    // How Claude Code 2.1.332's text starts (read in its binary); the hint after it depends on the setup
    const text = "API Error: Usage credits required for 1M context";
    const tag = { api_error: "long_context_credits_required" };
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            REJECTED_EVENT,
            assistantErrorMessage("rate_limit", text, tag),
            resultMessage({ is_error: true, api_error_status: 429, result: text, ...tag }),
        ],
        thenThrow: "Claude Code returned an error result: credits",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "needs_credits" });
});

test("a_frame_that_needs_usage_credits_and_no_result_reports_needs_credits", async () => {
    const text = "API Error: Usage credits required for 1M context";
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            REJECTED_EVENT,
            assistantErrorMessage("rate_limit", text, {
                api_error: "long_context_credits_required",
            }),
        ],
        thenThrow: "Claude Code process exited with code 1",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "needs_credits" });
});

test("a_429_without_api_error_is_overloaded_even_after_a_rejected_rate_limit_event", async () => {
    // What Claude Code 2.1.332 writes for a 429 that is not the plan's limit (read in its binary)
    const shortLivedText =
        "API Error: Server is temporarily limiting requests (not your usage limit) \u00b7 Rate limited";
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            apiRetryMessage("rate_limit", 429),
            REJECTED_EVENT,
            assistantErrorMessage("rate_limit", shortLivedText),
            resultMessage({ is_error: true, api_error_status: 429, result: shortLivedText }),
        ],
        thenThrow: "Claude Code returned an error result: 429",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "overloaded" });
});

test("a_cli_that_does_not_tag_api_errors_falls_back_to_the_rejected_rate_limit_event", async () => {
    const untagged = { is_api_error_message: undefined };
    const usedUp = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            REJECTED_EVENT,
            assistantErrorMessage("rate_limit", "You've hit your limit", untagged),
            resultMessage({
                is_error: true,
                api_error_status: 429,
                result: "You've hit your limit",
            }),
        ],
        thenThrow: "Claude Code returned an error result: limit",
    });
    const shortLived = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("rate_limit", "Rate limited", untagged),
            resultMessage({ is_error: true, api_error_status: 429, result: "Rate limited" }),
        ],
        thenThrow: "Claude Code returned an error result: 429",
    });

    const fromUsedUp = await runAgent(agentInput(), usedUp.runQuery);
    const fromShortLived = await runAgent(agentInput(), shortLived.runQuery);

    expect(fromUsedUp.outcome).toBe("usage_limit");
    expect(fromShortLived).toMatchObject({ outcome: "agent_failed", reason: "overloaded" });
});

// Only the first result counts, so an event after it is as late as a frame after it
test("a_rejected_event_after_the_first_result_does_not_turn_a_429_into_the_usage_limit", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            assistantErrorMessage("rate_limit", "Rate limited", {
                is_api_error_message: undefined,
            }),
            resultMessage({ is_error: true, api_error_status: 429, result: "Rate limited" }),
            REJECTED_EVENT,
        ],
        thenThrow: "Claude Code returned an error result: 429",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "overloaded" });
});

// No API-error frame says nothing about whether Claude Code tags them, so the event does not count
test("a_rejected_event_and_a_crash_without_an_api_error_frame_is_not_the_usage_limit", async () => {
    const fake = fakeClaudeCode({
        messages: [initMessage(SIX_TOOLS), REJECTED_EVENT],
        thenThrow: "Claude Code process exited with code 1",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "crashed" });
});

// Untagged, so only the overage check keeps the fallback from calling the 5xx the usage limit
test("a_rejected_event_while_on_extra_usage_does_not_turn_a_later_5xx_into_the_usage_limit", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            {
                type: "rate_limit_event",
                rate_limit_info: { status: "rejected", isUsingOverage: true },
            },
            assistantErrorMessage("server_error", "API Error: 500 Internal server error.", {
                is_api_error_message: undefined,
            }),
            resultMessage({ is_error: true, api_error_status: 500, result: "API Error: 500" }),
        ],
        thenThrow: "Claude Code returned an error result: 500",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result).toMatchObject({ outcome: "agent_failed", reason: "server_error" });
});

test("a_rejected_memory_append_does_not_hide_a_usage_limit_on_a_cli_that_does_not_tag_api_errors", async () => {
    const fake = fakeClaudeCode({
        messages: [
            initMessage(SIX_TOOLS),
            { type: "rate_limit_event", rate_limit_info: { status: "rejected" } },
            assistantErrorMessage("rate_limit", "Usage limit reached", {
                is_api_error_message: undefined,
            }),
            resultMessage({ is_error: true, result: "Usage limit reached" }),
            {
                type: "system",
                subtype: "mirror_error",
                error: "disk full",
                key: { projectKey: "p", sessionId: "s" },
            },
        ],
        thenThrow: "Claude Code returned an error result: limit",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("usage_limit");
});

test("notes_the_claude_code_version_from_the_init_message_over_the_initialize_answer", async () => {
    const fake = fakeClaudeCode({
        initializeVersion: "9.0.0-initialize",
        messages: [
            { ...initMessage(SIX_TOOLS), claude_code_version: "9.0.0-init" },
            resultMessage({ result: "Done." }),
        ],
    });

    await runAgent(agentInput(), fake.runQuery);

    expect(lastReportedClaudeCodeVersion()).toBe("9.0.0-init");
});

// A run whose canvas never connects sends no turn, so no init message comes
test("notes_the_claude_code_version_from_the_initialize_answer_without_an_init_message", async () => {
    const fake = fakeClaudeCode({ initializeVersion: "9.0.1-initialize", canvasStatus: "failed" });

    await runAgent(agentInput(), fake.runQuery);

    expect(lastReportedClaudeCodeVersion()).toBe("9.0.1-initialize");
});

test("a_run_that_reports_no_claude_code_version_keeps_the_previous_one", async () => {
    noteClaudeCodeVersion("9.0.2-earlier-run");
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });

    await runAgent(agentInput(), fake.runQuery);

    expect(lastReportedClaudeCodeVersion()).toBe("9.0.2-earlier-run");
});

test("reports_claude_code_unavailable_when_claude_code_does_not_start", async () => {
    const fake = fakeClaudeCode({
        startError: "Claude Code native binary not found at /fake/claude",
    });

    const result = await runAgent(agentInput(), fake.runQuery);

    expect(result.outcome).toBe("claude_code_unavailable");
    expect(result.message).toContain("native binary not found");
});

test("reports_claude_code_unavailable_without_starting_when_the_path_is_not_set", async () => {
    const fake = fakeClaudeCode({});
    delete Bun.env.CLAUDE_CODE_PATH;

    const result = await runAgent(agentInput(), fake.runQuery);
    Bun.env.CLAUDE_CODE_PATH = "/fake/claude";

    expect(result.outcome).toBe("claude_code_unavailable");
    expect(result.message).toContain("CLAUDE_CODE_PATH");
    expect(fake.options()).toBeUndefined();
});

test("interrupts_then_aborts_when_cancelled_mid_run", async () => {
    const fake = fakeClaudeCode({
        messages: [initMessage(SIX_TOOLS), toolUseMessage("mcp__canvas__get_scene")],
        pauseUntilStopped: true,
        afterStop: [
            resultMessage({
                subtype: "error_during_execution",
                is_error: true,
                num_turns: 1,
                errors: [],
            }),
        ],
        thenThrow: "Claude Code returned an error result: aborted",
    });
    const request = new AbortController();

    const running = runAgent({ ...agentInput(), signal: request.signal }, fake.runQuery);
    await fake.paused;
    request.abort();
    const result = await running;

    expect(result.outcome).toBe("cancelled");
    expect(result.toolsUsed).toEqual(["mcp__canvas__get_scene"]);
    expect(result.turns).toBe(1);
    expect(fake.events.indexOf("interrupt")).toBeLessThan(fake.events.indexOf("abort"));
});

test("reports_cancelled_without_starting_when_cancelled_before_the_start", async () => {
    const fake = fakeClaudeCode({ messages: [initMessage(SIX_TOOLS), resultMessage({})] });
    const request = new AbortController();
    request.abort();

    const result = await runAgent({ ...agentInput(), signal: request.signal }, fake.runQuery);

    expect(result.outcome).toBe("cancelled");
    expect(fake.options()).toBeUndefined();
});

function agentInput(): AgentInput {
    return {
        rules: "the rules",
        content: [
            {
                type: "image",
                source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
            },
            { type: "text", text: "make a bar chart" },
        ],
        sessionStore: FAKE_STORE,
        resume: undefined,
        model: "sonnet",
        signal: new AbortController().signal,
    };
}

function initMessage(tools: string[]): object {
    return { type: "system", subtype: "init", model: "claude-sonnet-5-5", tools };
}

function toolUseMessage(name: string): object {
    return {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_use", id: `call-${name}`, name, input: {} }] },
    };
}

// Claude Code 2.1.332 tags every API error frame with is_api_error_message; `fields` adds to or
// overrides that, e.g. { is_api_error_message: undefined } for a CLI that does not tag them
function assistantErrorMessage(error: string, text = "API error", fields: object = {}): object {
    return {
        type: "assistant",
        parent_tool_use_id: null,
        error,
        is_api_error_message: true,
        message: { content: [{ type: "text", text }] },
        ...fields,
    };
}

// Claude Code's notice that an API call failed and will be retried
function apiRetryMessage(error: string, status: number | null): object {
    return {
        type: "system",
        subtype: "api_retry",
        attempt: 1,
        max_retries: 10,
        retry_delay_ms: 500,
        error_status: status,
        error,
    };
}

function resultMessage(fields: object): object {
    return {
        type: "result",
        subtype: "success",
        is_error: false,
        num_turns: 1,
        result: "ok",
        usage: { cache_read_input_tokens: 1200 },
        ...fields,
    };
}

// Plays the SDK's side of a query: reads the prompt stream on its own like the SDK does, and
// starts the messages only once the user message has arrived
function fakeClaudeCode(script: Script) {
    const events: string[] = [];
    const paused = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    let options: Options | undefined;
    let sentMessage: SDKUserMessage | undefined;

    const runQuery = ((params: Parameters<typeof query>[0]) => {
        options = params.options;
        const abortSignal = params.options?.abortController?.signal;
        abortSignal?.addEventListener("abort", () => {
            events.push("abort");
            stopped.resolve();
        });

        const messageArrived = Promise.withResolvers<boolean>();
        const promptRead = (async () => {
            for await (const message of params.prompt as AsyncIterable<SDKUserMessage>) {
                events.push("sent");
                sentMessage = message;
                messageArrived.resolve(true);
            }
            events.push("input closed");
            messageArrived.resolve(false);
        })();

        async function* stream() {
            if (script.startError) {
                throw new Error(script.startError);
            }

            const hasMessage = await messageArrived.promise;
            if (!hasMessage) {
                return;
            }

            yield* script.messages ?? [];
            if (script.pauseUntilStopped) {
                paused.resolve();
                await stopped.promise;
                yield* script.afterStop ?? [];
            }

            if (script.thenThrow) {
                throw new Error(script.thenThrow);
            }

            // The real stream ends only after the input closes
            await promptRead;
        }

        return Object.assign(stream(), {
            async initializationResult() {
                events.push("initialization");
                if (script.startError) {
                    throw new Error(script.startError);
                }
                return { claude_code_version: script.initializeVersion };
            },
            async mcpServerStatus() {
                events.push("mcp status");
                return [{ name: "canvas", status: script.canvasStatus ?? "connected" }];
            },
            async interrupt() {
                events.push("interrupt");
                stopped.resolve();
                return undefined;
            },
        }) as unknown as Query;
    }) as typeof query;

    return {
        runQuery,
        events,
        paused: paused.promise,
        options: () => options,
        sentContent: () => sentMessage?.message.content,
    };
}
