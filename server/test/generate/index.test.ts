import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noteClaudeCodeVersion } from "../../src/claude-code.ts";
import type { AgentInput, AgentResult } from "../../src/generate/agent.ts";
import { generate } from "../../src/generate/index.ts";
import type { Ending } from "../../src/generate/types.ts";
import { compactAfterRound, openMemory } from "../../src/memory/index.ts";

const SESSION = "2962d32b-1e70-4c87-aa63-9ce9196e65cf";

const noteFolder = await mkdtemp(join(tmpdir(), "generate-note-"));
const createdFolders = [noteFolder];
const originalLogDir = Bun.env.LOG_DIR;
let logDir = "";

beforeEach(async () => {
    logDir = await mkdtemp(join(tmpdir(), "generate-logs-"));
    createdFolders.push(logDir);
    Bun.env.LOG_DIR = logDir;
});

afterAll(async () => {
    // Setting undefined would store the string "undefined"
    if (originalLogDir === undefined) {
        delete Bun.env.LOG_DIR;
    } else {
        Bun.env.LOG_DIR = originalLogDir;
    }

    for (const folder of createdFolders) {
        await rm(folder, { recursive: true, force: true });
    }
});

test("answers_done_with_the_agents_message_and_passes_the_prompt_memory_model_and_signal", async () => {
    const fake = fakeAgent(agentResult({ outcome: "done", message: "I added a bar chart." }));
    const request = postGenerate(validBody());

    const response = await generate(request, fake.run);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "done", message: "I added a bar chart." });
    const input = fake.inputs[0]!;
    expect(input.resume).toBeUndefined();
    expect(typeof input.sessionStore.append).toBe("function");
    expect(input.model).toBe("haiku");
    expect(input.signal).toBe(request.signal);
    expect(input.rules.length).toBeGreaterThan(0);
    expect(JSON.stringify(input.content)).toContain("make a bar chart");
});

test("resumes_the_conversation_kept_in_the_notes_memory_file", async () => {
    const folder = await newNoteFolder([{ type: "user", uuid: "u1", sessionId: SESSION }]);
    const fake = fakeAgent(agentResult());

    await generate(postGenerate(body({ noteFolder: folder })), fake.run);

    expect(fake.inputs[0]?.resume).toBe(SESSION);
});

test("answers_agent_failed_without_running_the_agent_when_the_memory_file_is_broken", async () => {
    const folder = await newNoteFolder([]);
    await Bun.write(join(folder, "memory.jsonl"), "{broken\n{}\n");
    const fake = fakeAgent(agentResult());

    const response = await generate(postGenerate(body({ noteFolder: folder })), fake.run);

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
        error: "agent_failed",
        reason: "memory_open",
        message: expect.stringMatching(/^The memory of this note could not be opened/),
    });
    expect(fake.inputs).toEqual([]);
});

test("compacts_the_memory_in_the_background_after_the_round", async () => {
    const folder = await newNoteFolder(fifteenRounds());
    const originalPath = Bun.env.CLAUDE_CODE_PATH;
    delete Bun.env.CLAUDE_CODE_PATH;
    const fake = fakeAgent(agentResult());

    const response = await generate(postGenerate(body({ noteFolder: folder })), fake.run);
    // The next open waits for the compaction the answer left running
    await openMemory(folder, { signal: new AbortController().signal, onCompactionWait: () => {} });
    restoreEnv("CLAUDE_CODE_PATH", originalPath);

    // Without Claude Code the Summarizer fails, which shows that it was asked
    expect(response.status).toBe(200);
    const memoryLine = (await readLogLines()).find((line) => line.endpoint === "memory");
    expect(memoryLine).toMatchObject({
        outcome: "compaction_failed",
        message: "CLAUDE_CODE_PATH is not set",
    });
});

// Six small rounds: a finished round does not compact them, a request refused for credits does
test("compacts_the_memory_after_a_request_refused_for_needing_usage_credits", async () => {
    const folder = await newNoteFolder(fifteenRounds().slice(0, 12));
    const originalPath = Bun.env.CLAUDE_CODE_PATH;
    delete Bun.env.CLAUDE_CODE_PATH;
    const refused = {
        outcome: "agent_failed",
        reason: "needs_credits",
        message: "credits",
    } as const;

    await generate(postGenerate(body({ noteFolder: folder })), fakeAgent(agentResult(refused)).run);
    await openMemory(folder, { signal: new AbortController().signal, onCompactionWait: () => {} });
    restoreEnv("CLAUDE_CODE_PATH", originalPath);

    // Without Claude Code the Summarizer fails, which shows that it was asked
    const memoryLine = (await readLogLines()).find((line) => line.endpoint === "memory");
    expect(memoryLine).toMatchObject({ outcome: "compaction_failed", roundsBefore: 6 });
});

test.each(["overloaded", "server_error", "crashed"] as const)(
    "does_not_compact_six_rounds_after_a_request_that_failed_with_%s",
    async (reason) => {
        const folder = await newNoteFolder(fifteenRounds().slice(0, 12));
        const failed = { outcome: "agent_failed", reason, message: "failed" } as const;

        await generate(
            postGenerate(body({ noteFolder: folder })),
            fakeAgent(agentResult(failed)).run,
        );
        await openMemory(folder, {
            signal: new AbortController().signal,
            onCompactionWait: () => {},
        });

        const memoryLine = (await readLogLines()).find((line) => line.endpoint === "memory");
        expect(memoryLine).toBeUndefined();
    },
);

test("a_cancel_while_waiting_for_a_compaction_answers_cancelled_without_running_the_agent", async () => {
    const folder = await newNoteFolder(fifteenRounds());
    const summaryMayEnd = Promise.withResolvers<void>();
    const memory = await openMemory(folder, {
        signal: new AbortController().signal,
        onCompactionWait: () => {},
    });
    const compacting = compactAfterRound(memory, "round_done", async () => {
        await summaryMayEnd.promise;
        throw new Error("not needed here");
    });
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const fake = fakeAgent(agentResult());
    const client = new AbortController();

    const answering = generate(postGenerate(body({ noteFolder: folder }), client.signal), fake.run);
    await Bun.sleep(20);
    client.abort();
    const response = await answering;
    summaryMayEnd.resolve();
    await compacting;
    stderr.mockRestore();

    expect(response.status).toBe(499);
    expect(await response.json()).toMatchObject({ error: "cancelled" });
    expect(fake.inputs).toEqual([]);
});

test.each([
    ["the body is not JSON", "{not json"],
    ["the body is not an object", "[1, 2]"],
    ["request is missing", body({ request: undefined })],
    ["request is not a string", body({ request: 3 })],
    ["noteFolder is missing", body({ noteFolder: undefined })],
    ["noteFolder is relative", body({ noteFolder: "Notes/Statistics HW" })],
    ["noteFolder does not exist", body({ noteFolder: "/no/such/note folder" })],
    ["selectedIds is missing", body({ selectedIds: undefined })],
    ["selectedIds holds a number", body({ selectedIds: ["a1", 2] })],
    ["screenshot is not base64", body({ screenshot: "not base64!" })],
    ["screenshot is empty", body({ screenshot: "" })],
    ["model is missing", body({ model: undefined })],
    ["model is not one of the three", body({ model: "gpt-4" })],
])("answers_bad_request_when_%s", async (_case, rawBody) => {
    const fake = fakeAgent(agentResult());

    const response = await generate(postGenerate(rawBody), fake.run);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "bad_request" });
    expect(fake.inputs).toEqual([]);
    const lines = await readLogLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
        endpoint: "/generate",
        outcome: "bad_request",
        toolsUsed: [],
    });
});

test("accepts_an_empty_request_and_no_screenshot", async () => {
    const fake = fakeAgent(agentResult());

    const response = await generate(
        postGenerate(body({ request: "", screenshot: undefined })),
        fake.run,
    );

    expect(response.status).toBe(200);
    expect(fake.inputs).toHaveLength(1);
});

test("answers_busy_while_another_request_runs_and_takes_requests_again_after_it", async () => {
    const firstMayEnd = Promise.withResolvers<void>();
    const slow = fakeAgent(agentResult(), firstMayEnd.promise);
    const fast = fakeAgent(agentResult());

    const first = generate(postGenerate(validBody()), slow.run);
    await slow.started;
    const second = await generate(postGenerate(validBody()), fast.run);
    firstMayEnd.resolve();
    const firstResponse = await first;
    const third = await generate(postGenerate(validBody()), fast.run);

    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: "busy" });
    expect(firstResponse.status).toBe(200);
    expect(third.status).toBe(200);
    expect(fast.inputs).toHaveLength(1);
    const outcomes = (await readLogLines()).map((line) => line.outcome);
    expect(outcomes.sort()).toEqual(["busy", "done", "done"]);
});

test("answers_agent_failed_in_json_and_logs_it_when_the_run_throws", async () => {
    async function crashingRun(): Promise<AgentResult> {
        throw new Error("query() threw at once");
    }

    const response = await generate(postGenerate(validBody()), crashingRun);
    const afterCrash = await generate(postGenerate(validBody()), fakeAgent(agentResult()).run);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
        error: "agent_failed",
        reason: "crashed",
        message: "The agent crashed: query() threw at once",
    });
    expect(afterCrash.status).toBe(200);
    const lines = await readLogLines();
    expect(lines.map((line) => line.outcome).sort()).toEqual(["agent_failed", "done"]);
});

test("passes_the_agents_failure_reason_to_the_answer_and_logs_it_with_the_message", async () => {
    const fake = fakeAgent(
        agentResult({ outcome: "agent_failed", reason: "overloaded", message: "API Error: 529" }),
    );

    const response = await generate(postGenerate(validBody()), fake.run);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
        error: "agent_failed",
        reason: "overloaded",
        message: "API Error: 529",
    });
    const [line] = await readLogLines();
    expect(line).toMatchObject({
        outcome: "agent_failed",
        reason: "overloaded",
        message: "API Error: 529",
    });
});

test.each([
    ["claude_code_unavailable", 503],
    ["unexpected_tools", 500],
    ["usage_limit", 429],
    ["cancelled", 499],
] as const)("answers_%s_with_http_%d", async (outcome, status) => {
    const fake = fakeAgent(agentResult({ outcome, message: "what went wrong" }));

    const response = await generate(postGenerate(validBody()), fake.run);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: outcome, message: "what went wrong" });
});

test("writes_one_log_line_with_the_request_and_the_agents_counts", async () => {
    const fake = fakeAgent(
        agentResult(
            { outcome: "done", message: "Done." },
            {
                toolsUsed: ["mcp__canvas__get_scene"],
                turns: 2,
                cacheReadInputTokens: 900,
                model: "claude-haiku-5-5",
            },
        ),
    );

    await generate(postGenerate(validBody()), fake.run);

    const lines = await readLogLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
        endpoint: "/generate",
        request: "make a bar chart",
        selectedCount: 2,
        hasScreenshot: true,
        toolsUsed: ["mcp__canvas__get_scene"],
        turns: 2,
        model: "claude-haiku-5-5",
        cacheReadInputTokens: 900,
        outcome: "done",
        message: "Done.",
    });
    expect(lines[0]?.durationMs).toBeGreaterThanOrEqual(0);
});

test("the_log_line_names_the_claude_code_version_the_run_reported", async () => {
    const fake = fakeAgent(agentResult({ outcome: "done", message: "Done." }));
    async function reportingRun(input: AgentInput): Promise<AgentResult> {
        noteClaudeCodeVersion("9.1.0-generate");
        return fake.run(input);
    }

    await generate(postGenerate(validBody()), reportingRun);

    const [line] = await readLogLines();
    expect(line?.claudeCodeVersion).toBe("9.1.0-generate");
});

test("a_bad_request_line_names_the_last_reported_claude_code_version", async () => {
    noteClaudeCodeVersion("9.4.0-before-bad-request");
    const fake = fakeAgent(agentResult());

    await generate(postGenerate(body({ model: undefined })), fake.run);

    const [line] = await readLogLines();
    expect(line).toMatchObject({
        outcome: "bad_request",
        claudeCodeVersion: "9.4.0-before-bad-request",
    });
});

test("a_busy_line_names_the_last_reported_claude_code_version", async () => {
    noteClaudeCodeVersion("9.4.1-before-busy");
    const firstMayEnd = Promise.withResolvers<void>();
    const slow = fakeAgent(agentResult(), firstMayEnd.promise);

    const first = generate(postGenerate(validBody()), slow.run);
    await slow.started;
    await generate(postGenerate(validBody()), fakeAgent(agentResult()).run);
    firstMayEnd.resolve();
    await first;

    const busyLine = (await readLogLines()).find((line) => line.outcome === "busy");
    expect(busyLine?.claudeCodeVersion).toBe("9.4.1-before-busy");
});

test("still_answers_when_the_log_line_cannot_be_written", async () => {
    delete Bun.env.LOG_DIR;
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const fake = fakeAgent(agentResult({ outcome: "done", message: "Done." }));

    const response = await generate(postGenerate(validBody()), fake.run);
    const printed = stderr.mock.calls.map((call) => String(call[0]));
    stderr.mockRestore();

    expect(response.status).toBe(200);
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain("LOG_DIR is not set");
});

test("cancels_the_agent_when_the_client_disconnects_and_logs_it", async () => {
    const fake = fakeAgentThatWaitsForCancel();
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: (request) => generate(request, fake.run),
    });
    const client = new AbortController();

    const sent = fetch(server.url, { method: "POST", body: validBody(), signal: client.signal });
    sent.catch(() => undefined);
    await fake.started;
    client.abort();
    const result = await fake.ended;
    await waitFor(async () => (await readLogLines()).length === 1);
    await server.stop(true);

    expect(result.outcome).toBe("cancelled");
    expect((await readLogLines())[0]?.outcome).toBe("cancelled");
});

// A stand-in for runAgent: records its input, waits for `holdUntil`, then returns `result`
function fakeAgent(result: AgentResult, holdUntil?: Promise<void>) {
    const inputs: AgentInput[] = [];
    const started = Promise.withResolvers<void>();

    async function run(input: AgentInput): Promise<AgentResult> {
        inputs.push(input);
        started.resolve();
        await holdUntil;
        return result;
    }

    return { run, inputs, started: started.promise };
}

// Like runAgent on a long run: ends only when the request's signal fires
function fakeAgentThatWaitsForCancel() {
    const started = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<AgentResult>();

    async function run(input: AgentInput): Promise<AgentResult> {
        started.resolve();
        await new Promise((resolve) =>
            input.signal.addEventListener("abort", resolve, { once: true }),
        );
        const result = agentResult({ outcome: "cancelled", message: "The request was cancelled" });
        ended.resolve(result);
        return result;
    }

    return { run, started: started.promise, ended: ended.promise };
}

// Typed as an Ending, so an agent_failed result without its reason does not compile
function agentResult(
    ending: Ending = { outcome: "done", message: "ok" },
    counts: Partial<Omit<AgentResult, keyof Ending>> = {},
): AgentResult {
    return {
        toolsUsed: [],
        turns: 1,
        cacheReadInputTokens: 0,
        model: "claude-haiku-5-5",
        ...counts,
        ...ending,
    };
}

function validBody(): string {
    return body({});
}

// The valid body with some fields replaced; undefined leaves a field out
function body(changes: Record<string, unknown>): string {
    return JSON.stringify({
        request: "make a bar chart",
        noteFolder,
        selectedIds: ["a1", "b2"],
        screenshot: "iVBORw0KGgo=",
        model: "haiku",
        ...changes,
    });
}

function postGenerate(rawBody: string, signal?: AbortSignal): Request {
    return new Request("http://127.0.0.1/generate", { method: "POST", body: rawBody, signal });
}

async function newNoteFolder(entries: object[]): Promise<string> {
    const folder = await mkdtemp(join(tmpdir(), "generate-note-"));
    createdFolders.push(folder);
    await Bun.write(
        join(folder, "memory.jsonl"),
        entries.map((line) => `${JSON.stringify(line)}\n`).join(""),
    );
    return folder;
}

// A memory file of 15 small rounds, so the next finished round compacts it
function fifteenRounds(): object[] {
    return Array.from({ length: 15 }, (_, i) => [
        {
            type: "user",
            uuid: `u${i}`,
            promptId: `p${i}`,
            sessionId: SESSION,
            message: { role: "user", content: "hi" },
        },
        {
            type: "assistant",
            uuid: `a${i}`,
            sessionId: SESSION,
            message: { role: "assistant", content: "hello" },
        },
    ]).flat();
}

// Assigning undefined to Bun.env stores the string "undefined", so an unset variable is deleted
function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) {
        delete Bun.env[name];
    } else {
        Bun.env[name] = value;
    }
}

async function readLogLines(): Promise<Record<string, unknown>[]> {
    const lines: Record<string, unknown>[] = [];
    for (const name of await readdir(logDir)) {
        const text = await Bun.file(join(logDir, name)).text();
        for (const line of text.split("\n").filter(Boolean)) {
            lines.push(JSON.parse(line));
        }
    }

    return lines;
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
    for (let attempt = 0; attempt < 50; attempt++) {
        if (await condition()) {
            return;
        }

        await Bun.sleep(20);
    }

    throw new Error("Waited 1 s for a condition that never came true");
}
