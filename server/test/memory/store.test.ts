import { afterAll, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { SessionKey, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { openStore, readMemoryFile, rewriteMemoryFile } from "../../src/memory/store.ts";

const SESSION = "2962d32b-1e70-4c87-aa63-9ce9196e65cf";
const KEY: SessionKey = {
    projectKey: "any-project",
    sessionId: SESSION,
};

const createdFolders: string[] = [];

afterAll(async () => {
    for (const folder of createdFolders) {
        await rm(folder, { recursive: true, force: true });
    }
});

test("starts_blank_when_the_memory_file_is_missing", async () => {
    const folder = await newNoteFolder();

    const memory = await openStore(folder);

    expect(memory.resume).toBeUndefined();
    expect(await memory.sessionStore.load(KEY)).toBeNull();
    expect(await Bun.file(`${folder}/memory.jsonl`).exists()).toBe(false);
});

test("loads_back_what_was_appended_and_resumes_that_session", async () => {
    const folder = await newNoteFolder();
    const first = await openStore(folder);
    const entries = [
        message("u1", "user"),
        { type: "last-prompt", sessionId: SESSION },
        message("a1", "assistant"),
    ];

    await first.sessionStore.append(KEY, entries.slice(0, 2));
    await first.sessionStore.append(KEY, entries.slice(2));
    const reopened = await openStore(folder);

    expect(reopened.resume).toBe(SESSION);
    expect(await reopened.sessionStore.load(KEY)).toEqual(entries);
    expect(await reopened.sessionStore.load({ ...KEY, sessionId: "another-session" })).toBeNull();
    expect(first.hasFailedWrite()).toBe(false);
});

test("ignores_a_batch_the_sdk_sends_again", async () => {
    const folder = await newNoteFolder();
    const memory = await openStore(folder);

    await memory.sessionStore.append(KEY, [message("u1", "user")]);
    await memory.sessionStore.append(KEY, [message("u1", "user"), message("a1", "assistant")]);

    const uuids = (await memory.sessionStore.load(KEY))?.map((entry) => entry.uuid);
    expect(uuids).toEqual(["u1", "a1"]);
});

test("refuses_entries_of_another_session", async () => {
    const folder = await newNoteFolder();
    const memory = await openStore(folder);
    await memory.sessionStore.append(KEY, [message("u1", "user")]);

    const otherKey = { ...KEY, sessionId: "another-session" };
    const append = memory.sessionStore.append(otherKey, [message("u2", "user")]);

    await expect(append).rejects.toThrow("belongs to session");
});

test("starts_blank_when_a_request_stopped_before_the_conversation_began", async () => {
    const folder = await newNoteFolder();
    const bookkeeping = [
        { type: "session-owner", sessionId: SESSION },
        { type: "queue-operation", sessionId: SESSION },
    ];
    await writeMemory(folder, bookkeeping);

    const memory = await openStore(folder);
    await memory.sessionStore.append({ ...KEY, sessionId: "new-session" }, [message("u1", "user")]);

    expect(memory.resume).toBeUndefined();
    expect((await readMemory(folder)).map((entry) => entry.uuid)).toEqual(["u1"]);
});

test("drops_a_last_line_cut_off_by_a_crash_and_appends_after_it", async () => {
    const folder = await newNoteFolder();
    const first = message("u1", "user");
    await Bun.write(
        `${folder}/memory.jsonl`,
        `${JSON.stringify(first)}\n{"type":"user","uuid":"a1","mess`,
    );

    const memory = await openStore(folder);
    await memory.sessionStore.append(KEY, [message("a1", "assistant")]);

    expect(memory.resume).toBe(SESSION);
    expect((await readMemory(folder)).map((entry) => entry.uuid)).toEqual(["u1", "a1"]);
});

test("round_trips_a_multi_megabyte_image_line", async () => {
    const folder = await newNoteFolder();
    const data = Buffer.alloc(6 * 1024 * 1024, 7).toString("base64");
    const screenshot = {
        ...message("u1", "user"),
        message: {
            role: "user",
            content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }],
        },
    };
    const memory = await openStore(folder);

    await memory.sessionStore.append(KEY, [screenshot]);
    const loaded = await (await openStore(folder)).sessionStore.load(KEY);

    expect(loaded).toEqual([screenshot]);
});

test("cuts_a_failed_append_back_so_the_retry_leaves_no_broken_line", async () => {
    const folder = await newNoteFolder();
    const memory = await openStore(folder);
    await memory.sessionStore.append(KEY, [message("u1", "user")]);
    const realAppend = fs.appendFile;
    const failingAppend = spyOn(fs, "appendFile").mockImplementationOnce(async (path, data) => {
        // Half of the line reaches the disk, then the disk is full
        await realAppend(path, String(data).slice(0, 20));
        throw new Error("ENOSPC: no space left on device");
    });

    const failed = memory.sessionStore.append(KEY, [message("a1", "assistant")]);
    await expect(failed).rejects.toThrow("ENOSPC");
    failingAppend.mockRestore();
    await memory.sessionStore.append(KEY, [message("a1", "assistant")]);

    const reopened = await openStore(folder);
    expect((await reopened.sessionStore.load(KEY))?.map((entry) => entry.uuid)).toEqual([
        "u1",
        "a1",
    ]);
    expect(memory.hasFailedWrite()).toBe(true);
});

// Files written before our own compaction: the SDK compacted them itself and reads them from the
// last boundary on, so they are opened as they are
test("opens_and_resumes_an_old_file_with_sdk_compactions_without_changing_it", async () => {
    const folder = await newNoteFolder();
    const first = [
        message("u1", "user"),
        message("a1", "assistant"),
        ...autoCompaction("1", ["a1"]),
    ];
    const second = [
        message("u2", "user"),
        ...autoCompaction("2", ["u2"]),
        message("a2", "assistant"),
    ];

    await expectFileUnchangedByOpen(folder, [...first, ...second]);

    const memory = await openStore(folder);
    expect(memory.resume).toBe(SESSION);
    expect(await memory.sessionStore.load(KEY)).toEqual([...first, ...second]);
});

test("rewrites_to_one_summary_entry_and_the_kept_rounds_as_the_sdk_wrote_them", async () => {
    const folder = await newNoteFolder();
    const dropped = [message("u1", "user"), message("a1", "assistant")];
    const kept = [
        { ...message("u2", "user"), parentUuid: "a1" },
        { type: "last-prompt", sessionId: SESSION },
        { ...message("a2", "assistant"), parentUuid: "u2" },
    ];
    await writeMemory(folder, [{ type: "session-owner", sessionId: SESSION }, ...dropped, ...kept]);
    const before = await readMemoryFile(folder);

    const mark = { invicLastKeptUuid: "a2" };
    await rewriteMemoryFile(folder, { before, summary: "Topic: cats", keptRounds: [kept], mark });

    const [summary, ...rest] = await readMemory(folder);
    expect(summary).toEqual({
        type: "user",
        uuid: expect.any(String),
        parentUuid: null,
        sessionId: SESSION,
        message: {
            role: "user",
            content: [{ type: "text", text: expect.stringContaining("\n\nTopic: cats") }],
        },
        invicLastKeptUuid: "a2",
    });
    expect(rest).toEqual([{ ...kept[0]!, parentUuid: summary!.uuid }, kept[2]!]);
    expect((await openStore(folder)).resume).toBe(SESSION);
});

test("refuses_to_rewrite_a_file_that_changed_since_it_was_read", async () => {
    const folder = await newNoteFolder();
    await writeMemory(folder, [message("u1", "user")]);
    const before = await readMemoryFile(folder);
    await writeMemory(folder, [message("u1", "user"), message("a1", "assistant")]);
    const changed = await Bun.file(`${folder}/memory.jsonl`).text();

    const keptRounds = [[message("u1", "user")]];

    const rewrite = rewriteMemoryFile(folder, { before, summary: "x", keptRounds, mark: {} });

    await expect(rewrite).rejects.toThrow("changed while its memory was being organized");
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(changed);
});

test("a_failed_rewrite_leaves_the_file_and_no_temporary_file", async () => {
    const folder = await newNoteFolder();
    await writeMemory(folder, [message("u1", "user"), message("a1", "assistant")]);
    const before = await readMemoryFile(folder);
    const failingRename = spyOn(fs, "rename").mockImplementationOnce(async () => {
        throw new Error("EIO: i/o error");
    });

    const keptRounds = [[message("a1", "assistant")]];
    const rewrite = rewriteMemoryFile(folder, { before, summary: "x", keptRounds, mark: {} });
    await expect(rewrite).rejects.toThrow("EIO");
    failingRename.mockRestore();

    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before.text);
    expect(await Bun.file(`${folder}/memory.jsonl.tmp`).exists()).toBe(false);
});

test("opening_removes_a_temporary_file_left_by_a_kill", async () => {
    const folder = await newNoteFolder();
    await writeMemory(folder, [message("u1", "user")]);
    await Bun.write(`${folder}/memory.jsonl.tmp`, "half a rewrite");

    await openStore(folder);

    expect(await Bun.file(`${folder}/memory.jsonl.tmp`).exists()).toBe(false);
    expect((await readMemory(folder)).map((entry) => entry.uuid)).toEqual(["u1"]);
});

test("refuses_and_keeps_a_file_in_a_format_it_does_not_know", async () => {
    const folder = await newNoteFolder();
    const unknown =
        '{"kind":"turn","text":"from a future Claude Code"}\n{"kind":"turn","text":"more"}\n';
    await Bun.write(`${folder}/memory.jsonl`, unknown);

    const opening = openStore(folder);

    await expect(opening).rejects.toThrow("format this version of Invic does not know");
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(unknown);
});

test("refuses_and_keeps_messages_that_come_without_a_uuid", async () => {
    const folder = await newNoteFolder();
    const { uuid: _uuid, ...withoutUuid } = message("u1", "user");
    const text = `${JSON.stringify(withoutUuid)}\n`;
    await Bun.write(`${folder}/memory.jsonl`, text);

    await expect(openStore(folder)).rejects.toThrow("format this version of Invic does not know");
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(text);
});

test("refuses_a_line_that_is_not_an_object_with_a_clear_error", async () => {
    const folder = await newNoteFolder();
    const text = `null\n${JSON.stringify(message("u1", "user"))}\n`;
    await Bun.write(`${folder}/memory.jsonl`, text);

    const opening = openStore(folder);

    await expect(opening).rejects.toThrow("Line 1 of");
    await expect(openStore(folder)).rejects.toThrow("is not a JSON object");
    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(text);
});

async function newNoteFolder(): Promise<string> {
    const folder = await mkdtemp(`${tmpdir()}/invic-memory-`);
    createdFolders.push(folder);
    return folder;
}

function message(uuid: string, type: "user" | "assistant"): SessionStoreEntry {
    return {
        type,
        uuid,
        sessionId: SESSION,
        message: { role: type, content: `text of ${uuid}` },
    };
}

function compactSummary(uuid: string, boundaryUuid: string): SessionStoreEntry {
    return {
        ...message(uuid, "user"),
        parentUuid: boundaryUuid,
        isCompactSummary: true,
    };
}

function attachment(uuid: string): SessionStoreEntry {
    return {
        type: "attachment",
        uuid,
        sessionId: SESSION,
    };
}

// The rows Claude Code 2.1.332 wrote for one auto-compaction, numbered n: boundary, a bookkeeping
// line without a uuid, two attachments (session context, date), then the summary the boundary
// names in anchorUuid
function autoCompaction(n: string, preservedUuids: string[]): SessionStoreEntry[] {
    const boundary = {
        type: "system",
        subtype: "compact_boundary",
        uuid: `b${n}`,
        parentUuid: null,
        logicalParentUuid: preservedUuids.at(-1),
        sessionId: SESSION,
        compactMetadata: {
            trigger: "auto",
            preTokens: 67679,
            postTokens: 2699,
            cumulativeDroppedTokens: 64980,
            preservedSegment: {
                headUuid: preservedUuids[0],
                anchorUuid: `s${n}`,
                tailUuid: preservedUuids.at(-1),
            },
            preservedMessages: {
                anchorUuid: `s${n}`,
                uuids: preservedUuids,
                allUuids: preservedUuids,
            },
        },
    };
    const bookkeeping = { type: "data-flow-records", sessionId: SESSION };
    const context = { ...attachment(`c${n}`), parentUuid: `b${n}` };
    const date = { ...attachment(`d${n}`), parentUuid: `c${n}` };
    return [boundary, bookkeeping, context, date, compactSummary(`s${n}`, `d${n}`)];
}

async function expectFileUnchangedByOpen(
    folder: string,
    entries: SessionStoreEntry[],
): Promise<void> {
    await writeMemory(folder, entries);
    const before = await Bun.file(`${folder}/memory.jsonl`).text();

    await openStore(folder);

    expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before);
}

async function writeMemory(folder: string, entries: SessionStoreEntry[]): Promise<void> {
    await Bun.write(
        `${folder}/memory.jsonl`,
        entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
    );
}

async function readMemory(folder: string): Promise<SessionStoreEntry[]> {
    const text = await Bun.file(`${folder}/memory.jsonl`).text();
    return text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line));
}
