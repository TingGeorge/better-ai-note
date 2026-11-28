import { afterAll, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { SessionKey, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { openMemory } from "./memory.ts";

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

  const memory = await openMemory(folder);

  expect(memory.resume).toBeUndefined();
  expect(await memory.sessionStore.load(KEY)).toBeNull();
  expect(await Bun.file(`${folder}/memory.jsonl`).exists()).toBe(false);
});

test("loads_back_what_was_appended_and_resumes_that_session", async () => {
  const folder = await newNoteFolder();
  const first = await openMemory(folder);
  const entries = [
    message("u1", "user"),
    { type: "last-prompt", sessionId: SESSION },
    message("a1", "assistant"),
  ];

  await first.sessionStore.append(KEY, entries.slice(0, 2));
  await first.sessionStore.append(KEY, entries.slice(2));
  const reopened = await openMemory(folder);

  expect(reopened.resume).toBe(SESSION);
  expect(await reopened.sessionStore.load(KEY)).toEqual(entries);
  expect(await reopened.sessionStore.load({ ...KEY, sessionId: "another-session" })).toBeNull();
});

test("ignores_a_batch_the_sdk_sends_again", async () => {
  const folder = await newNoteFolder();
  const memory = await openMemory(folder);

  await memory.sessionStore.append(KEY, [message("u1", "user")]);
  await memory.sessionStore.append(KEY, [message("u1", "user"), message("a1", "assistant")]);

  const uuids = (await memory.sessionStore.load(KEY))?.map((entry) => entry.uuid);
  expect(uuids).toEqual(["u1", "a1"]);
});

test("refuses_entries_of_another_session", async () => {
  const folder = await newNoteFolder();
  const memory = await openMemory(folder);
  await memory.sessionStore.append(KEY, [message("u1", "user")]);

  const otherKey = { ...KEY, sessionId: "another-session" };
  const append = memory.sessionStore.append(otherKey, [message("u2", "user")]);

  await expect(append).rejects.toThrow("belongs to session");
});

test("drops_everything_before_the_last_summary_except_kept_messages", async () => {
  const folder = await newNoteFolder();
  const old = message("u1", "user");
  const kept = message("a1", "assistant");
  const boundary = compactBoundary("b1", ["a1"]);
  const summary = compactSummary("s1", "b1");
  const later = message("u2", "user");
  const header = { type: "session-owner", sessionId: SESSION };
  await writeMemory(folder, [header, old, kept, boundary, summary, later]);

  const memory = await openMemory(folder);

  const expected = [kept, boundary, summary, later];
  expect(memory.resume).toBe(SESSION);
  expect(await memory.sessionStore.load(KEY)).toEqual(expected);
  expect(await readMemory(folder)).toEqual(expected);
});

// Shaped like what Claude Code 2.1.332 wrote when it compacted by itself
// (docs/experiments/auto-compaction.ts): the kept messages are the last reply and the new request,
// and a bookkeeping line and two attachments sit between the boundary and the summary
test("drops_everything_before_an_automatic_summary_that_follows_attachments", async () => {
  const folder = await newNoteFolder();
  const old = message("u1", "user");
  const kept = [message("a1", "assistant"), message("u2", "user"), attachment("t2")];
  const compaction = autoCompaction("1", ["a1", "u2", "t2"]);
  const reply = message("a2", "assistant");
  await writeMemory(folder, [old, ...kept, ...compaction, reply]);

  await openMemory(folder);

  expect(await readMemory(folder)).toEqual([...kept, ...compaction, reply]);
});

test("trims_an_already_trimmed_file_to_its_second_compaction", async () => {
  const folder = await newNoteFolder();
  const first = [message("a1", "assistant"), ...autoCompaction("1", ["a1"])];
  const kept = [message("a2", "assistant"), message("u3", "user"), attachment("t3")];
  const second = autoCompaction("2", ["a2", "u3", "t3"]);
  const reply = message("a3", "assistant");
  await writeMemory(folder, [...first, ...kept, ...second, reply]);

  await openMemory(folder);

  expect(await readMemory(folder)).toEqual([...kept, ...second, reply]);
});

test("keeps_the_file_when_an_automatic_boundary_has_no_summary_yet", async () => {
  const folder = await newNoteFolder();
  const withoutSummary = autoCompaction("1", ["a1"]).slice(0, -1);
  const entries = [message("u1", "user"), message("a1", "assistant"), ...withoutSummary];

  await expectFileUnchangedByOpen(folder, entries);
});

test("keeps_the_file_when_a_second_compaction_has_no_summary_yet", async () => {
  const folder = await newNoteFolder();
  const first = [message("a1", "assistant"), ...autoCompaction("1", ["a1"])];
  const kept = [message("a2", "assistant"), message("u3", "user")];
  const secondWithoutSummary = autoCompaction("2", ["a2", "u3"]).slice(0, -1);
  const entries = [...first, ...kept, ...secondWithoutSummary];

  await expectFileUnchangedByOpen(folder, entries);
});

test("keeps_the_file_when_the_summary_is_not_the_one_the_boundary_names", async () => {
  const folder = await newNoteFolder();
  const withoutSummary = autoCompaction("1", ["a1"]).slice(0, -1);
  const straySummary = compactSummary("x1", "d1");
  const before = [message("u1", "user"), message("a1", "assistant")];
  const entries = [...before, ...withoutSummary, straySummary];

  await expectFileUnchangedByOpen(folder, entries);
});

test("keeps_the_file_when_the_named_summary_comes_before_the_boundary", async () => {
  const folder = await newNoteFolder();
  const [boundary, ...between] = autoCompaction("1", ["a1"]).slice(0, -1);
  const summary = compactSummary("s1", "d1");
  const before = [message("u1", "user"), message("a1", "assistant")];
  const entries = [...before, summary, boundary!, ...between];

  await expectFileUnchangedByOpen(folder, entries);
});

test("keeps_the_file_when_a_kept_message_is_missing_from_it", async () => {
  const folder = await newNoteFolder();
  const compaction = autoCompaction("1", ["a1", "u2"]);
  const entries = [message("u1", "user"), message("a1", "assistant"), ...compaction];

  await expectFileUnchangedByOpen(folder, entries);
});

test("keeps_the_file_when_the_summary_has_not_arrived", async () => {
  const folder = await newNoteFolder();
  const entries = [message("u1", "user"), compactBoundary("b1", [])];
  await writeMemory(folder, entries);

  await openMemory(folder);

  expect(await readMemory(folder)).toEqual(entries);
});

test("keeps_the_file_when_kept_messages_are_only_named_by_a_chain", async () => {
  const folder = await newNoteFolder();
  const boundary = {
    ...compactBoundary("b1", []),
    compactMetadata: { preservedSegment: { headUuid: "a1", anchorUuid: "s1", tailUuid: "a1" } },
  };
  const entries = [message("a1", "assistant"), boundary, compactSummary("s1", "b1")];
  await writeMemory(folder, entries);

  await openMemory(folder);

  expect(await readMemory(folder)).toEqual(entries);
});

test("starts_blank_when_a_request_stopped_before_the_conversation_began", async () => {
  const folder = await newNoteFolder();
  const bookkeeping = [
    { type: "session-owner", sessionId: SESSION },
    { type: "queue-operation", sessionId: SESSION },
  ];
  await writeMemory(folder, bookkeeping);

  const memory = await openMemory(folder);
  await memory.sessionStore.append({ ...KEY, sessionId: "new-session" }, [message("u1", "user")]);

  expect(memory.resume).toBeUndefined();
  expect((await readMemory(folder)).map((entry) => entry.uuid)).toEqual(["u1"]);
});

test("drops_a_last_line_cut_off_by_a_crash_and_appends_after_it", async () => {
  const folder = await newNoteFolder();
  const first = message("u1", "user");
  await Bun.write(`${folder}/memory.jsonl`, `${JSON.stringify(first)}\n{"type":"user","uuid":"a1","mess`);

  const memory = await openMemory(folder);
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
  const memory = await openMemory(folder);

  await memory.sessionStore.append(KEY, [screenshot]);
  const loaded = await (await openMemory(folder)).sessionStore.load(KEY);

  expect(loaded).toEqual([screenshot]);
});

test("cuts_a_failed_append_back_so_the_retry_leaves_no_broken_line", async () => {
  const folder = await newNoteFolder();
  const memory = await openMemory(folder);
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

  const reopened = await openMemory(folder);
  expect((await reopened.sessionStore.load(KEY))?.map((entry) => entry.uuid)).toEqual(["u1", "a1"]);
});

test("refuses_and_keeps_a_file_in_a_format_it_does_not_know", async () => {
  const folder = await newNoteFolder();
  const unknown = '{"kind":"turn","text":"from a future Claude Code"}\n{"kind":"turn","text":"more"}\n';
  await Bun.write(`${folder}/memory.jsonl`, unknown);

  const opening = openMemory(folder);

  await expect(opening).rejects.toThrow("format this version of Invic does not know");
  expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(unknown);
});

test("refuses_and_keeps_messages_that_come_without_a_uuid", async () => {
  const folder = await newNoteFolder();
  const { uuid: _uuid, ...withoutUuid } = message("u1", "user");
  const text = `${JSON.stringify(withoutUuid)}\n`;
  await Bun.write(`${folder}/memory.jsonl`, text);

  await expect(openMemory(folder)).rejects.toThrow("format this version of Invic does not know");
  expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(text);
});

test("refuses_a_line_that_is_not_an_object_with_a_clear_error", async () => {
  const folder = await newNoteFolder();
  const text = `null\n${JSON.stringify(message("u1", "user"))}\n`;
  await Bun.write(`${folder}/memory.jsonl`, text);

  const opening = openMemory(folder);

  await expect(opening).rejects.toThrow("Line 1 of");
  await expect(openMemory(folder)).rejects.toThrow("is not a JSON object");
  expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(text);
});

test("keeps_the_file_when_the_boundary_lists_kept_messages_in_an_unknown_shape", async () => {
  const folder = await newNoteFolder();
  const boundary = {
    ...compactBoundary("b1", []),
    compactMetadata: { preservedMessages: { keptIds: ["a1"] } },
  };
  const entries = [message("u1", "user"), message("a1", "assistant"), boundary, compactSummary("s1", "b1")];
  await writeMemory(folder, entries);

  await openMemory(folder);

  expect(await readMemory(folder)).toEqual(entries);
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

// Shaped like the boundary Claude Code 2.1.332 writes after /compact
function compactBoundary(uuid: string, preservedUuids: string[]): SessionStoreEntry {
  return {
    type: "system",
    subtype: "compact_boundary",
    uuid,
    parentUuid: null,
    sessionId: SESSION,
    compactMetadata: {
      trigger: "manual",
      preservedSegment: { headUuid: preservedUuids[0], anchorUuid: "s1", tailUuid: preservedUuids.at(-1) },
      preservedMessages: { anchorUuid: "s1", uuids: preservedUuids, allUuids: preservedUuids },
    },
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

  await openMemory(folder);

  expect(await Bun.file(`${folder}/memory.jsonl`).text()).toBe(before);
}

async function writeMemory(folder: string, entries: SessionStoreEntry[]): Promise<void> {
  await Bun.write(`${folder}/memory.jsonl`, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
}

async function readMemory(folder: string): Promise<SessionStoreEntry[]> {
  const text = await Bun.file(`${folder}/memory.jsonl`).text();
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
}
