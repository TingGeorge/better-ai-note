import { afterAll, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { noteClaudeCodeVersion } from "../../src/claude-code.ts";
import { compactAfterRound, openMemory } from "../../src/memory/index.ts";

const SESSION = "2962d32b-1e70-4c87-aa63-9ce9196e65cf";
const SUMMARY =
    "Preferences: none\nTopic: cats\nUnfinished work: none\nEarlier requests: drew cats";

const logDir = await mkdtemp(join(tmpdir(), "memory-logs-"));
const createdFolders = [logDir];
const originalLogDir = Bun.env.LOG_DIR;

beforeEach(async () => {
    Bun.env.LOG_DIR = logDir;
    for (const name of await readdir(logDir)) {
        await rm(join(logDir, name));
    }
});

afterAll(async () => {
    // Assigning undefined would store the string "undefined"
    if (originalLogDir === undefined) {
        delete Bun.env.LOG_DIR;
    } else {
        Bun.env.LOG_DIR = originalLogDir;
    }

    for (const folder of createdFolders) {
        await rm(folder, { recursive: true, force: true });
    }
});

test("compacts_fifteen_rounds_into_a_summary_and_the_newest_five_and_logs_it", async () => {
    const folder = await noteWith([
        { type: "session-owner", sessionId: SESSION },
        ...rounds(1, 15),
    ]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(1);
    expect(summarizer.calls[0]!.head).toEqual([{ type: "session-owner", sessionId: SESSION }]);
    expect(summarizer.calls[0]!.dropped).toEqual(
        Array.from({ length: 10 }, (_, i) => round(i + 1)),
    );
    const [summary, ...kept] = await readMemory(folder);
    expect(summary!.parentUuid).toBeNull();
    expect(JSON.stringify(summary!.message)).toContain("Topic: cats");
    const keptAsWritten = rounds(11, 15).filter((line) => line.uuid !== undefined);
    expect(kept).toEqual([
        { ...keptAsWritten[0]!, parentUuid: summary!.uuid },
        ...keptAsWritten.slice(1),
    ]);
    expect(await readLog()).toEqual([
        expect.objectContaining({
            endpoint: "memory",
            outcome: "compacted",
            roundsBefore: 15,
            roundsAfter: 5,
            contextTokens: 15_000,
            message: "",
        }),
    ]);
});

test("does_not_call_the_summarizer_when_there_is_nothing_to_drop", async () => {
    const fewRounds = await noteWith(rounds(1, 14));
    const fewButHuge = await noteWith([...rounds(1, 2), ...round(3, 300_000)]);
    const summarizer = fakeSummarizer();
    const before = await Bun.file(`${fewButHuge}/memory.jsonl`).text();

    await compactAfterRound(await open(fewRounds), "round_done", summarizer.summarize);
    await compactAfterRound(await open(fewButHuge), "round_done", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(0);
    expect(await Bun.file(`${fewButHuge}/memory.jsonl`).text()).toBe(before);
    expect(await readLog()).toEqual([]);
});

test("leaves_the_file_byte_identical_and_logs_when_the_summarizer_fails", async () => {
    const folder = await noteWith(rounds(1, 15));
    const before = await Bun.file(`${folder}/memory.jsonl`).text();

    await compactAfterRound(await open(folder), "round_done", async () => {
        throw new Error("Haiku is down");
    });

    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before);
    expect(await readLog()).toEqual([
        expect.objectContaining({
            outcome: "compaction_failed",
            roundsBefore: 15,
            message: "Haiku is down",
        }),
    ]);
});

test("the_compaction_log_line_names_the_version_the_summarizer_reported", async () => {
    noteClaudeCodeVersion("9.3.0-earlier-run");
    const folder = await noteWith(rounds(1, 15));
    async function reportingSummarizer(): Promise<string> {
        noteClaudeCodeVersion("9.3.1-summarizer");
        return SUMMARY;
    }

    await compactAfterRound(await open(folder), "round_done", reportingSummarizer);

    expect(await readLog()).toEqual([
        expect.objectContaining({
            outcome: "compacted",
            claudeCodeVersion: "9.3.1-summarizer",
        }),
    ]);
});

test("does_not_compact_after_a_round_the_sdk_could_not_write", async () => {
    const folder = await noteWith(rounds(1, 15));
    const memory = await open(folder);
    const summarizer = fakeSummarizer();

    await compactAfterRound(
        { ...memory, hasFailedWrite: () => true },
        "round_done",
        summarizer.summarize,
    );

    expect(summarizer.calls).toHaveLength(0);
});

test("a_request_waits_for_a_running_compaction_and_says_so", async () => {
    const folder = await noteWith(rounds(1, 15));
    const summarizer = fakeSummarizer();
    summarizer.hold();
    const compacting = compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    const waits: boolean[] = [];
    let opened = false;

    const opening = openMemory(folder, {
        signal: new AbortController().signal,
        onCompactionWait: (isWaiting) => waits.push(isWaiting),
    });
    opening.then(() => {
        opened = true;
    });
    await Bun.sleep(50);
    expect([waits, opened]).toEqual([[true], false]);
    summarizer.release();
    const memory = await opening;
    await compacting;

    expect(waits).toEqual([true, false]);
    expect(memory.resume).toBe(SESSION);
    expect(await memory.sessionStore.load({ projectKey: "p", sessionId: SESSION })).toHaveLength(
        1 + 5 * 2,
    );
});

test("a_cancel_ends_the_wait_for_a_compaction", async () => {
    const folder = await noteWith(rounds(1, 15));
    const summarizer = fakeSummarizer();
    summarizer.hold();
    const compacting = compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    const cancel = new AbortController();
    const waits: boolean[] = [];

    const opening = openMemory(folder, {
        signal: cancel.signal,
        onCompactionWait: (isWaiting) => waits.push(isWaiting),
    });
    while (waits.length === 0) {
        await Bun.sleep(5);
    }
    cancel.abort();
    const failure = await opening.catch((error: Error) => error);
    summarizer.release();
    await compacting;

    expect(String(failure)).toContain("cancelled while the note's memory was being organized");
    expect(waits).toEqual([true, false]);
});

test("opens_without_waiting_when_no_compaction_runs", async () => {
    const folder = await noteWith(rounds(1, 2));
    const waits: boolean[] = [];

    const memory = await openMemory(folder, {
        signal: new AbortController().signal,
        onCompactionWait: (isWaiting) => waits.push(isWaiting),
    });

    expect(waits).toEqual([]);
    expect(memory.resume).toBe(SESSION);
});

test("a_request_during_the_short_check_waits_without_being_told", async () => {
    const folder = await noteWith(rounds(1, 2));
    const summarizer = fakeSummarizer();
    const waits: boolean[] = [];

    const compacting = compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    const memory = await openMemory(folder, {
        signal: new AbortController().signal,
        onCompactionWait: (isWaiting) => waits.push(isWaiting),
    });
    await compacting;

    expect(waits).toEqual([]);
    expect(memory.resume).toBe(SESSION);
});

// Usage kept from before a rewrite must not count: the next round may make no model call at all
test("after_a_250k_compaction_a_cancelled_round_does_not_compact_again", async () => {
    const growing = Array.from({ length: 10 }, (_, i) => round(i + 1, (i + 1) * 26_000)).flat();
    const folder = await noteWith(growing);
    const summarizer = fakeSummarizer();
    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    const cancelled = { ...entry("user", "u11", "a10"), promptId: "p11" };
    await appendFile(`${folder}/memory.jsonl`, `${JSON.stringify(cancelled)}\n`);

    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(1);
    expect(summarizer.calls[0]!.dropped).toHaveLength(5);
    expect((await readLog()).map((line) => line.roundsBefore)).toEqual([10]);
});

// Six rounds at 192K: neither 15 rounds nor 250K, but the next request went over 200K
test("a_request_refused_for_needing_usage_credits_compacts_and_drops_the_refused_request", async () => {
    const sixRounds = Array.from({ length: 6 }, (_, i) => round(i + 1, (i + 1) * 32_000)).flat();
    const folder = await noteWith([...sixRounds, ...refusedRound(7)]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(1);
    expect(summarizer.calls[0]!.dropped).toEqual([round(1, 32_000)]);
    const [, ...kept] = await readMemory(folder);
    expect(kept.map((line) => line.uuid)).toEqual([
        "u2",
        "a2",
        "u3",
        "a3",
        "u4",
        "a4",
        "u5",
        "a5",
        "u6",
        "a6",
    ]);
    expect(await readLog()).toEqual([
        expect.objectContaining({ outcome: "compacted", roundsBefore: 6, roundsAfter: 5 }),
    ]);
});

// The refusal's entry may come without apiError: it is still the newest round, so it is dropped
test("a_credits_refusal_without_its_api_error_field_still_drops_the_refused_request", async () => {
    const sixRounds = Array.from({ length: 6 }, (_, i) => round(i + 1, (i + 1) * 32_000)).flat();
    // JSON leaves out an undefined field
    const unmarked = refusedRound(7).map((line) => ({ ...line, apiError: undefined }));
    const folder = await noteWith([...sixRounds, ...unmarked]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls.map((call) => call.dropped)).toEqual([[round(1, 32_000)]]);
    const [, ...kept] = await readMemory(folder);
    expect(kept.map((line) => line.uuid)).not.toContain("a7");
    expect(await readLog()).toEqual([
        expect.objectContaining({ outcome: "compacted", roundsBefore: 6, roundsAfter: 5 }),
    ]);
});

// Only a credits refusal drops a request: a round that ended in another API error stays a round
test("a_round_that_ended_overloaded_is_kept_by_the_compaction_after_it", async () => {
    const overloaded = {
        ...entry("assistant", "a15", "u15"),
        isApiErrorMessage: true,
        error: "server_error",
    };
    const prompt = { ...entry("user", "u15", "a14"), promptId: "p15" };
    const folder = await noteWith([...rounds(1, 14), prompt, overloaded]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);

    expect(summarizer.calls.map((call) => call.dropped.length)).toEqual([10]);
    const kept = await readMemory(folder);
    expect(kept.at(-1)?.uuid).toBe("a15");
});

// Five rounds would still hold 205K (under 250K, so a finished round would keep them): keep four
test("a_request_refused_for_needing_usage_credits_keeps_what_fits_under_200k", async () => {
    const sixRounds = Array.from({ length: 6 }, (_, i) => round(i + 1, (i + 1) * 41_000)).flat();
    const folder = await noteWith([...sixRounds, ...refusedRound(7)]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls[0]!.dropped).toHaveLength(2);
    expect(await readLog()).toEqual([
        expect.objectContaining({ outcome: "compacted", roundsBefore: 6, roundsAfter: 4 }),
    ]);
});

// Three rounds are the fewest a compaction keeps, so there is nothing left to drop
test("a_request_refused_for_needing_usage_credits_with_three_rounds_logs_that_it_cannot_shrink", async () => {
    const threeRounds = Array.from({ length: 3 }, (_, i) => round(i + 1, (i + 1) * 66_000)).flat();
    const folder = await noteWith([...threeRounds, ...refusedRound(4)]);
    const summarizer = fakeSummarizer();
    const before = await Bun.file(`${folder}/memory.jsonl`).text();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(0);
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before);
    expect(await readLog()).toEqual([
        expect.objectContaining({
            outcome: "compaction_failed",
            roundsBefore: 3,
            roundsAfter: 3,
            message: expect.stringContaining("cannot shrink"),
        }),
    ]);
});

// The retry after "cannot shrink" is refused too: neither refused request becomes a round
test("a_second_credits_refusal_after_cannot_shrink_still_cannot_shrink_and_leaves_the_file", async () => {
    const threeRounds = Array.from({ length: 3 }, (_, i) => round(i + 1, (i + 1) * 66_000)).flat();
    const folder = await noteWith([...threeRounds, ...refusedRound(4)]);
    const summarizer = fakeSummarizer();
    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);
    await appendFile(`${folder}/memory.jsonl`, toLines(refusedRound(5)));
    const before = await Bun.file(`${folder}/memory.jsonl`).text();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(0);
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before);
    expect((await readLog()).at(-1)).toEqual(
        expect.objectContaining({
            outcome: "compaction_failed",
            roundsBefore: 3,
            message: expect.stringContaining("cannot shrink"),
        }),
    );
});

// The first refusal's compaction failed, so its refused request is still in the file
test("a_credits_refusal_after_a_failed_compaction_drops_both_refused_requests", async () => {
    const sixRounds = Array.from({ length: 6 }, (_, i) => round(i + 1, (i + 1) * 32_000)).flat();
    const folder = await noteWith([...sixRounds, ...refusedRound(7)]);
    await compactAfterRound(await open(folder), "needs_credits", async () => {
        throw new Error("Haiku is down");
    });
    await appendFile(`${folder}/memory.jsonl`, toLines(refusedRound(8)));
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls.map((call) => call.dropped)).toEqual([[round(1, 32_000)]]);
    const [, ...kept] = await readMemory(folder);
    expect(kept.map((line) => line.uuid)).toEqual([
        "u2",
        "a2",
        "u3",
        "a3",
        "u4",
        "a4",
        "u5",
        "a5",
        "u6",
        "a6",
    ]);
});

test("logs_once_when_the_file_has_messages_but_no_rounds", async () => {
    const withoutPromptIds = [entry("user", "u1", "x"), entry("assistant", "a1", "u1")];
    const folder = await noteWith(withoutPromptIds);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);
    await compactAfterRound(await open(folder), "needs_credits", summarizer.summarize);

    expect(summarizer.calls).toHaveLength(0);
    expect(await readLog()).toEqual([
        expect.objectContaining({
            outcome: "compaction_failed",
            message: expect.stringContaining("no rounds"),
        }),
    ]);
});

test("logs_the_note_by_its_folder_name_only", async () => {
    const folder = await noteWith(rounds(1, 15));

    await compactAfterRound(await open(folder), "round_done", async () => {
        throw new Error(`could not write ${folder}/memory.jsonl`);
    });

    const [line] = await readLog();
    expect(line?.message).toBe(`could not write ${basename(folder)}/memory.jsonl`);
});

// A file from before our own compaction: the SDK compacted it in the middle of request p0
test("compacts_an_old_file_with_an_sdk_compaction_and_leaves_no_boundary", async () => {
    const sdkCompaction = [
        { ...round(0)[0]! },
        {
            type: "system",
            subtype: "compact_boundary",
            uuid: "b0",
            parentUuid: null,
            sessionId: SESSION,
        },
        { ...entry("user", "s0", "b0"), promptId: "p0", isCompactSummary: true },
        entry("assistant", "r0", "s0"),
    ];
    const folder = await noteWith([...sdkCompaction, ...rounds(1, 15)]);
    const summarizer = fakeSummarizer();

    await compactAfterRound(await open(folder), "round_done", summarizer.summarize);

    expect(summarizer.calls[0]!.head).toEqual(sdkCompaction);
    const rewritten = await readMemory(folder);
    expect(rewritten.some((line) => line.subtype === "compact_boundary")).toBe(false);
    expect(rewritten).toHaveLength(1 + 5 * 2);
});

function open(folder: string) {
    return openMemory(folder, { signal: new AbortController().signal, onCompactionWait: () => {} });
}

// Round n: the prompt (promptId pn), a bookkeeping line, the reply; the reply's call sees n * 1000
// tokens unless `context` says otherwise
function round(n: number, context = n * 1_000): SessionStoreEntry[] {
    const prompt = { ...entry("user", `u${n}`, `a${n - 1}`), promptId: `p${n}` };
    const reply = entry("assistant", `a${n}`, `u${n}`);
    const message = reply.message as Record<string, unknown>;
    message.id = `m${n}`;
    message.usage = {
        input_tokens: 2,
        cache_read_input_tokens: context - 2,
        cache_creation_input_tokens: 0,
    };
    return [prompt, { type: "last-prompt", sessionId: SESSION }, reply];
}

// Request n as Claude Code writes one it refused: the prompt, its API error message (no usage) and
// a system entry after it, as Claude Code writes one after some errors (seen in a CLI transcript)
function refusedRound(n: number): SessionStoreEntry[] {
    const prompt = { ...entry("user", `u${n}`, `a${n - 1}`), promptId: `p${n}` };
    const apiError = {
        ...entry("assistant", `a${n}`, `u${n}`),
        isApiErrorMessage: true,
        error: "rate_limit",
        apiError: "long_context_credits_required",
    };
    const turnDuration = {
        type: "system",
        subtype: "turn_duration",
        uuid: `t${n}`,
        sessionId: SESSION,
    };
    return [prompt, apiError, turnDuration];
}

function rounds(from: number, to: number): SessionStoreEntry[] {
    const entries: SessionStoreEntry[] = [];
    for (let n = from; n <= to; n += 1) {
        entries.push(...round(n));
    }

    return entries;
}

function entry(type: "user" | "assistant", uuid: string, parentUuid: string): SessionStoreEntry {
    return {
        type,
        uuid,
        parentUuid,
        sessionId: SESSION,
        message: { role: type, content: `text of ${uuid}` },
    };
}

function fakeSummarizer() {
    const calls: { head: SessionStoreEntry[]; dropped: SessionStoreEntry[][] }[] = [];
    let held: PromiseWithResolvers<void> | undefined;
    async function summarize(
        head: SessionStoreEntry[],
        dropped: SessionStoreEntry[][],
    ): Promise<string> {
        calls.push({ head, dropped });
        await held?.promise;
        return SUMMARY;
    }

    return {
        summarize,
        calls,
        hold: () => {
            held = Promise.withResolvers<void>();
        },
        release: () => held?.resolve(),
    };
}

async function noteWith(entries: SessionStoreEntry[]): Promise<string> {
    const folder = await mkdtemp(join(tmpdir(), "memory-note-"));
    createdFolders.push(folder);
    await Bun.write(
        `${folder}/memory.jsonl`,
        entries.map((line) => `${JSON.stringify(line)}\n`).join(""),
    );
    return folder;
}

function toLines(entries: SessionStoreEntry[]): string {
    return entries.map((line) => `${JSON.stringify(line)}\n`).join("");
}

async function readMemory(folder: string): Promise<SessionStoreEntry[]> {
    const text = await Bun.file(`${folder}/memory.jsonl`).text();
    return text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line));
}

async function readLog(): Promise<Record<string, unknown>[]> {
    const lines: Record<string, unknown>[] = [];
    for (const name of await readdir(logDir)) {
        const text = await Bun.file(join(logDir, name)).text();
        lines.push(
            ...text
                .split("\n")
                .filter(Boolean)
                .map((line) => JSON.parse(line)),
        );
    }

    return lines;
}
