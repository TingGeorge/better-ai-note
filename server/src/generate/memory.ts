import { appendFile, open, rename, stat, truncate } from "node:fs/promises";
import type { SessionKey, SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

const MEMORY_FILE = "memory.jsonl";

export type Memory = {
  sessionStore: SessionStore;
  // The conversation to resume; undefined while the note has no memory yet
  resume: string | undefined;
};

// The part of a compact boundary's metadata that says which older messages the SDK still reads
type CompactMetadata = {
  preservedSegment?: unknown;
  preservedMessages?: {
    // The summary this boundary belongs to
    anchorUuid?: unknown;
    uuids?: unknown;
    allUuids?: unknown;
  };
};

type PreservedMessages = {
  anchorUuid: string;
  uuids: string[];
  allUuids: string[];
};

// A note keeps its memory in one file: the SDK conversation record, one entry per line, images
// included as they are. The conversation id is read from the entries, so no second file is needed.
// Claude Code writes the entries and updates itself, so their format is not ours: whatever this
// file does not recognise is left exactly as it is.
export async function openMemory(noteFolder: string): Promise<Memory> {
  const path = `${noteFolder}/${MEMORY_FILE}`;
  const text = await readText(path);
  const entries = parseEntries(text, path);
  const kept = keptForResume(entries, path);

  // Rewrite the file when something was dropped or an append was cut off before its newline
  const isCutOff = text !== "" && !text.endsWith("\n");
  if (kept.length !== entries.length || isCutOff) {
    await replaceFile(path, toLines(kept));
  }

  const lastWithSession = kept.findLast((entry) => typeof entry.sessionId === "string");
  const resume = lastWithSession?.sessionId as string | undefined;
  let sessionId = resume;
  const seenUuids = new Set(kept.map((entry) => entry.uuid));

  // What the file holds, so load() need not read and parse it again
  const inFile = [...kept];

  const sessionStore: SessionStore = {
    async append(key: SessionKey, batch: SessionStoreEntry[]): Promise<void> {
      // ponytail: tools are [] so there are no subagents; their transcripts would need their own file
      if (key.subpath) {
        throw new Error(`Memory in ${path} has no place for subagent transcript ${key.subpath}`);
      }

      sessionId ??= key.sessionId;
      if (key.sessionId !== sessionId) {
        throw new Error(`Memory in ${path} belongs to session ${sessionId}, not ${key.sessionId}`);
      }

      // The SDK retries a failed batch, and uuid is its idempotency key
      const fresh = batch.filter((entry) => entry.uuid === undefined || !seenUuids.has(entry.uuid));
      if (fresh.length === 0) {
        return;
      }

      await appendWhole(path, toLines(fresh));
      for (const entry of fresh) {
        seenUuids.add(entry.uuid);
        inFile.push(entry);
      }
    },

    async load(key: SessionKey): Promise<SessionStoreEntry[] | null> {
      const isThisNote = !key.subpath && key.sessionId === sessionId;
      if (!isThisNote) {
        return null;
      }

      return [...inFile];
    },
  };

  return { sessionStore, resume };
}

async function readText(path: string): Promise<string> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return "";
  }

  return file.text();
}

function parseEntries(text: string, path: string): SessionStoreEntry[] {
  const lines = text.split("\n");
  const entries: SessionStoreEntry[] = [];
  for (const [index, line] of lines.entries()) {
    if (line === "") {
      continue;
    }

    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch (error) {
      // Quitting the app in the middle of an append leaves a broken last line: that entry is lost
      const isLastLine = index === lines.length - 1;
      if (isLastLine) {
        continue;
      }

      throw new Error(`Line ${index + 1} of ${path} is not JSON: ${error}`);
    }

    const isObject = typeof entry === "object" && entry !== null && !Array.isArray(entry);
    if (!isObject) {
      throw new Error(`Line ${index + 1} of ${path} is not a JSON object: ${line.slice(0, 100)}`);
    }

    entries.push(entry as SessionStoreEntry);
  }

  return entries;
}

// What the SDK reads back on resume, so the file holds only that.
// After a compaction the SDK starts at the last compact boundary: the summary after it, the
// later turns, and the older messages the boundary lists as kept. Nothing else before the boundary
// is sent to the model again, so it leaves the file and the file stays bounded.
// Measured in docs/experiments/memory-compaction.ts (/compact) and auto-compaction.ts (automatic)
// with Claude Code 2.1.332; any other shape is kept whole.
function keptForResume(entries: SessionStoreEntry[], path: string): SessionStoreEntry[] {
  const hasConversation = entries.some((entry) => entry.uuid !== undefined);
  if (!hasConversation) {
    return blankIfOnlyBookkeeping(entries, path);
  }

  const boundaryIndex = entries.findLastIndex(
    (entry) => entry.type === "system" && entry.subtype === "compact_boundary",
  );
  if (boundaryIndex <= 0) {
    return entries;
  }

  const preserved = preservedMessages(entries[boundaryIndex]!.compactMetadata);
  if (preserved === undefined) {
    return entries;
  }

  // The boundary names its summary (anchorUuid), as Claude Code itself checks. Not the summary's
  // parentUuid: after an auto-compaction two attachments (session context, date) sit in between.
  const hasItsSummary = entries
    .slice(boundaryIndex + 1)
    .some((entry) => entry.isCompactSummary === true && entry.uuid === preserved.anchorUuid);
  if (!hasItsSummary) {
    return entries;
  }

  // A kept message missing from the file (a batch that never arrived, say): Claude Code's own
  // trimmer refuses then, so this does too
  const uuidsInFile = new Set(entries.map((entry) => entry.uuid));
  const hasEveryKeptMessage = preserved.uuids.every((uuid) => uuidsInFile.has(uuid));
  if (!hasEveryKeptMessage) {
    return entries;
  }

  const keptUuids = new Set([...preserved.uuids, ...preserved.allUuids]);
  return entries.filter((entry, index) => index >= boundaryIndex || keptUuids.has(entry.uuid ?? ""));
}

// A request stopped before the conversation began leaves only bookkeeping lines without a uuid,
// and the SDK refuses to resume them ("No conversation found"), so that is a blank memory.
// Lines without a uuid that do not look like that (a message among them, say) are a format we do
// not know: refuse, keep them.
function blankIfOnlyBookkeeping(entries: SessionStoreEntry[], path: string): SessionStoreEntry[] {
  const isOnlyBookkeeping = entries.every(
    (entry) =>
      typeof entry.type === "string" &&
      typeof entry.sessionId === "string" &&
      entry.message === undefined,
  );
  if (!isOnlyBookkeeping) {
    throw new Error(
      `${path} is in a format this version of Invic does not know (no line has a uuid); ` +
        "it was left as it is",
    );
  }

  return [];
}

// The kept messages, but only when the metadata has the shape that was measured
// (preservedMessages with a string anchorUuid and string arrays uuids and allUuids);
// undefined means "do not trim"
function preservedMessages(compactMetadata: unknown): PreservedMessages | undefined {
  const preserved = (compactMetadata as CompactMetadata | undefined)?.preservedMessages;
  const isStringArray = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  const isMeasuredShape =
    typeof preserved?.anchorUuid === "string" &&
    isStringArray(preserved.uuids) &&
    isStringArray(preserved.allUuids);
  if (!isMeasuredShape) {
    return undefined;
  }

  return preserved as PreservedMessages;
}

// A write that fails halfway would leave a broken line, and the SDK's retry would append after
// it, so the broken line would end up in the middle of the file where openMemory refuses it.
// Cut the file back to its old size before passing the error on.
async function appendWhole(path: string, text: string): Promise<void> {
  const sizeBefore = await sizeOf(path);
  try {
    await appendFile(path, text);
  } catch (error) {
    await truncate(path, sizeBefore).catch((truncateError) => {
      throw new Error(`${path}: an append failed (${error}) and cutting it back failed too`, {
        cause: truncateError,
      });
    });
    throw error;
  }
}

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    const isMissing = (error as { code?: string }).code === "ENOENT";
    if (isMissing) {
      return 0;
    }

    throw error;
  }
}

// Write a new file, make sure it is on disk, then swap it in, so neither a crash nor a power cut
// halfway loses the memory.
// ponytail: on macOS fsync does not flush the drive's own cache (F_FULLFSYNC would), and the
// folder itself is not synced after the rename
async function replaceFile(path: string, text: string): Promise<void> {
  const temporaryPath = `${path}.tmp`;
  const file = await open(temporaryPath, "w");
  try {
    await file.writeFile(text);
    await file.datasync();
  } finally {
    await file.close();
  }

  await rename(temporaryPath, path);
}

function toLines(entries: SessionStoreEntry[]): string {
  return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}
