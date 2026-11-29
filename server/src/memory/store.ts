import { appendFile, open, rename, rm, stat, truncate } from "node:fs/promises";
import type { SessionKey, SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

const MEMORY_FILE = "memory.jsonl";

// Put before the Summarizer's text in the memory, so the model knows what the first entry is
const SUMMARY_HEADING =
    "Summary of the earlier requests on this note (older rounds were condensed into it):";

export type Memory = {
    sessionStore: SessionStore;
    // The conversation to resume; undefined while the note has no memory yet
    resume: string | undefined;
    noteFolder: string;
    // True once the SDK's write of this request into the file failed (even if a retry worked)
    hasFailedWrite: () => boolean;
};

// The file as it was read, so a rewrite can tell that nothing changed it in between
export type MemoryFile = {
    text: string;
    entries: SessionStoreEntry[];
};

// A note keeps its memory in one file: the SDK conversation record, one entry per line, images
// included as they are. The conversation id is read from the entries, so no second file is needed.
// Claude Code writes the entries and updates itself, so their format is not ours: whatever this
// file does not recognise is left exactly as it is.
export async function openStore(noteFolder: string): Promise<Memory> {
    const path = `${noteFolder}/${MEMORY_FILE}`;

    // A temporary file left by a kill during a rewrite holds conversation, and note folders get shared
    await rm(temporaryPathOf(path), { force: true });

    const text = await readText(path);
    const entries = parseEntries(text, path);
    const hasConversation = entries.some((entry) => entry.uuid !== undefined);
    const kept = hasConversation ? entries : blankIfOnlyBookkeeping(entries, path);

    // Rewrite the file when something was dropped or an append was cut off before its newline
    const isCutOff = text !== "" && !text.endsWith("\n");
    if (kept.length !== entries.length || isCutOff) {
        await replaceFile(path, toLines(kept));
    }

    const lastWithSession = kept.findLast((entry) => typeof entry.sessionId === "string");
    const resume = lastWithSession?.sessionId as string | undefined;
    let sessionId = resume;
    const seenUuids = new Set(kept.map((entry) => entry.uuid));
    let hasFailedWrite = false;

    // What the file holds, so load() need not read and parse it again
    const inFile = [...kept];

    const sessionStore: SessionStore = {
        async append(key: SessionKey, batch: SessionStoreEntry[]): Promise<void> {
            // ponytail: tools are [] so there are no subagents; their transcripts would need their own file
            if (key.subpath) {
                hasFailedWrite = true;
                throw new Error(
                    `Memory in ${path} has no place for subagent transcript ${key.subpath}`,
                );
            }

            sessionId ??= key.sessionId;
            if (key.sessionId !== sessionId) {
                hasFailedWrite = true;
                throw new Error(
                    `Memory in ${path} belongs to session ${sessionId}, not ${key.sessionId}`,
                );
            }

            // The SDK retries a failed batch, and uuid is its idempotency key
            const fresh = batch.filter(
                (entry) => entry.uuid === undefined || !seenUuids.has(entry.uuid),
            );
            if (fresh.length === 0) {
                return;
            }

            try {
                await appendWhole(path, toLines(fresh));
            } catch (error) {
                hasFailedWrite = true;
                throw error;
            }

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

    return {
        sessionStore,
        resume,
        noteFolder,
        hasFailedWrite: () => hasFailedWrite,
    };
}

/** The memory file as it is now, parsed as openStore does, for a compaction; nothing is written. */
export async function readMemoryFile(noteFolder: string): Promise<MemoryFile> {
    const path = `${noteFolder}/${MEMORY_FILE}`;
    const text = await readText(path);
    return { text, entries: parseEntries(text, path) };
}

/**
 * Replaces the file with one summary entry and the kept rounds as the SDK wrote them: the summary
 * is a plain user entry starting the chain (parentUuid null, the note's sessionId), the first kept
 * entry points to it, and lines without a uuid (bookkeeping) are left out. Measured in
 * docs/experiments/self-compaction.ts ("bare"). `mark` is put on the summary entry as it is (see
 * rewriteMark in rounds.ts). Throws, leaving the file as it was, when the file changed since
 * `before` was read.
 */
export async function rewriteMemoryFile(
    noteFolder: string,
    rewrite: {
        before: MemoryFile;
        summary: string;
        keptRounds: SessionStoreEntry[][];
        mark: Record<string, string>;
    },
): Promise<void> {
    const path = `${noteFolder}/${MEMORY_FILE}`;
    const kept = rewrite.keptRounds.flat().filter((entry) => entry.uuid !== undefined);
    const [firstKept, ...restKept] = kept;
    const sessionId = kept.findLast((entry) => typeof entry.sessionId === "string")?.sessionId;
    if (firstKept === undefined || sessionId === undefined) {
        throw new Error(`${path}: the rounds to keep have no conversation entries`);
    }

    const summary: SessionStoreEntry = {
        type: "user",
        uuid: crypto.randomUUID(),
        parentUuid: null,
        sessionId,
        message: {
            role: "user",
            content: [{ type: "text", text: `${SUMMARY_HEADING}\n\n${rewrite.summary}` }],
        },
        ...rewrite.mark,
    };
    const entries = [summary, { ...firstKept, parentUuid: summary.uuid }, ...restKept];

    // Nothing else writes the file during a compaction (a request waits for it); this makes sure
    if ((await readText(path)) !== rewrite.before.text) {
        throw new Error(
            `${path} changed while its memory was being organized; it was left as it is`,
        );
    }

    await replaceFile(path, toLines(entries));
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
        } catch {
            // Quitting the app in the middle of an append leaves a broken last line: that entry is lost
            const isLastLine = index === lines.length - 1;
            if (isLastLine) {
                continue;
            }

            // No parser detail: it would quote the conversation into logs
            throw new Error(`Line ${index + 1} of ${path} is not JSON`);
        }

        const isObject = typeof entry === "object" && entry !== null && !Array.isArray(entry);
        if (!isObject) {
            throw new Error(`Line ${index + 1} of ${path} is not a JSON object`);
        }

        entries.push(entry as SessionStoreEntry);
    }

    return entries;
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

// A write that fails halfway would leave a broken line, and the SDK's retry would append after
// it, so the broken line would end up in the middle of the file where openStore refuses it.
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
    const temporaryPath = temporaryPathOf(path);
    try {
        const file = await open(temporaryPath, "w");
        try {
            await file.writeFile(text);
            await file.datasync();
        } finally {
            await file.close();
        }

        await rename(temporaryPath, path);
    } catch (error) {
        // It holds conversation, and note folders get shared
        await rm(temporaryPath, { force: true });
        throw error;
    }
}

function temporaryPathOf(path: string): string {
    return `${path}.tmp`;
}

function toLines(entries: SessionStoreEntry[]): string {
    return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}
