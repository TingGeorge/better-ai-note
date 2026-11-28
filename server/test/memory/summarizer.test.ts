import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Options, query, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { lastReportedClaudeCodeVersion, noteClaudeCodeVersion } from "../../src/claude-code.ts";
import { writeSummary } from "../../src/memory/summarizer.ts";

const GOOD_SUMMARY =
    "Preferences: blue arrows\nTopic: a cat\nUnfinished work: none\nEarlier requests: drew a cat";
const originalEnv = {
    CLAUDE_CODE_PATH: Bun.env.CLAUDE_CODE_PATH,
    ACCESS_TOKEN: Bun.env.ACCESS_TOKEN,
    STT_API_KEY: Bun.env.STT_API_KEY,
};

beforeAll(() => {
    Bun.env.CLAUDE_CODE_PATH = "/fake/claude";
    Bun.env.ACCESS_TOKEN = "server-secret";
    Bun.env.STT_API_KEY = "stt-secret";
});

afterAll(() => {
    for (const [name, value] of Object.entries(originalEnv)) {
        // Assigning undefined would store the string "undefined"
        if (value === undefined) {
            delete Bun.env[name];
        } else {
            Bun.env[name] = value;
        }
    }
});

test("asks_haiku_once_with_no_tools_no_session_and_the_rounds_as_text", async () => {
    const fake = fakeQuery({ subtype: "success", is_error: false, result: `  ${GOOD_SUMMARY}\n` });
    const oldSummary = [
        { type: "user", uuid: "s", message: { role: "user", content: "Topic: earlier" } },
    ];
    const round: SessionStoreEntry[] = [
        {
            type: "user",
            message: {
                role: "user",
                content: [
                    {
                        type: "image",
                        source: { type: "base64", media_type: "image/png", data: "iVBOR" },
                    },
                    { type: "text", text: "Draw a cat" },
                ],
            },
        },
        { type: "attachment", uuid: "t" },
        {
            type: "assistant",
            message: {
                role: "assistant",
                content: [
                    { type: "thinking", thinking: "hmm" },
                    {
                        type: "tool_use",
                        id: "x",
                        name: "mcp__canvas__add_elements",
                        input: { elements: ["c".repeat(5_000)] },
                    },
                ],
            },
        },
        {
            type: "user",
            message: {
                role: "user",
                content: [
                    {
                        type: "tool_result",
                        tool_use_id: "x",
                        content: [{ type: "text", text: "added 1" }, { type: "image" }],
                    },
                ],
            },
        },
    ];

    const summary = await writeSummary(oldSummary, [round], { runQuery: fake.runQuery });

    expect(summary).toBe(GOOD_SUMMARY);
    const { prompt, options } = fake.calls[0]!;
    expect(options).toMatchObject({
        pathToClaudeCodeExecutable: "/fake/claude",
        cwd: process.cwd(),
        settingSources: [],
        settings: { autoMemoryEnabled: false },
        model: "haiku",
        tools: [],
        strictMcpConfig: true,
        permissionMode: "dontAsk",
        maxTurns: 1,
        persistSession: false,
    });
    const isSecret = (name: string) => name === "ACCESS_TOKEN" || name.startsWith("STT_");
    const secrets = Object.keys(options.env ?? {}).filter(isSecret);
    expect(secrets).toEqual([]);
    expect(prompt).toContain("<old_summary>\nuser: Topic: earlier\n</old_summary>");
    expect(prompt).toContain(
        "## Round 1\nuser: [image]\nuser: Draw a cat\ntool call mcp__canvas__add_elements",
    );
    expect(prompt).toContain("more characters)\ntool result: added 1 [image]");
    expect(prompt).not.toContain("hmm");
});

test("fails_when_the_summary_lacks_a_part_it_must_keep", async () => {
    const fake = fakeQuery({ subtype: "success", is_error: false, result: "Topic: a cat" });

    const summarizing = writeSummary([], [[]], { runQuery: fake.runQuery });

    await expect(summarizing).rejects.toThrow("has no Preferences:, Unfinished work:");
});

test("fails_when_claude_code_reports_an_error", async () => {
    const fake = fakeQuery({ subtype: "success", is_error: true, result: "model_not_found" });

    await expect(writeSummary([], [[]], { runQuery: fake.runQuery })).rejects.toThrow(
        "The Summarizer failed",
    );
});

test("says_it_timed_out_when_claude_code_gives_no_answer_in_time", async () => {
    // Like Claude Code when the abort comes: the stream ends with this error
    const silent = ((params: { options: Options }) =>
        (async function* () {
            const signal = params.options.abortController?.signal;
            await new Promise((resolve) => signal?.addEventListener("abort", resolve));
            throw new Error("Claude Code process aborted by user");
        })()) as unknown as typeof query;

    const summarizing = writeSummary([], [[]], { runQuery: silent, timeoutMs: 50 });

    await expect(summarizing).rejects.toThrow("The Summarizer gave no answer within 50 ms");
});

test("notes_the_claude_code_version_its_init_message_reports", async () => {
    noteClaudeCodeVersion("9.2.0-earlier-run");
    const reporting = (() =>
        (async function* () {
            yield { type: "system", subtype: "init", claude_code_version: "9.2.1-summarizer" };
            yield { type: "result", subtype: "success", is_error: false, result: GOOD_SUMMARY };
        })()) as unknown as typeof query;

    await writeSummary([], [[]], { runQuery: reporting });

    expect(lastReportedClaudeCodeVersion()).toBe("9.2.1-summarizer");
});

// Plays back one result message and records what query() was given
function fakeQuery(result: object) {
    const calls: { prompt: string; options: Options }[] = [];
    const runQuery = ((params: { prompt: string; options: Options }) => {
        calls.push(params);
        return (async function* () {
            yield { type: "result", ...result };
        })();
    }) as unknown as typeof query;

    return { runQuery, calls };
}
