// The memory module: a note's conversation in its memory.jsonl, kept to one summary plus the
// newest rounds by compacting it after a round.
// Design: docs/backend-architecture.html, section 4.
import { basename } from "node:path";
import { lastReportedClaudeCodeVersion } from "../claude-code.ts";
import { logCompaction } from "../log.ts";
import {
    contextTokens,
    rewriteMark,
    roundsToKeep,
    roundsToKeepUnderCreditsLimit,
    splitRounds,
    withoutRefusedRequests,
} from "./rounds.ts";
import { type Memory, openStore, readMemoryFile, rewriteMemoryFile } from "./store.ts";
import { writeSummary } from "./summarizer.ts";

export type { Memory } from "./store.ts";

// What ended the request: a round ("round_done", however it ended), or Claude Code refusing it for
// needing usage credits, which the note's memory cannot get out of on its own
export type CompactionTrigger = "round_done" | "needs_credits";

export type OpenOptions = {
    // The request's: a cancel ends the wait for a running compaction
    signal: AbortSignal;
    // Called with true when the request has to wait for a running compaction, and with false when
    // that wait is over (also when it ends by a cancel)
    onCompactionWait: (isWaiting: boolean) => void;
};

// The compaction that is running, if any: `checked` once it knows whether anything is due (then
// the Summarizer runs), `done` at its end. Requests run one at a time and a compaction starts only
// after one, so there is never more than one.
// ponytail: one for the whole server, like generate's isRunning: a request on another note waits
// for it too (seconds)
let compaction:
    | {
          checked: Promise<void>;
          done: Promise<void>;
      }
    | undefined;

// Notes whose file has messages but no rounds were logged once already (see compactAfterRound)
const loggedWithoutRounds = new Set<string>();

/**
 * Opens a note's memory for one request: the SDK store adapter and the conversation to resume.
 * Waits first while a compaction is still rewriting the file; onCompactionWait hears about it only
 * when the Summarizer is really running, not during the short check whether anything is due.
 * Throws when the file cannot be read or is in a format it does not know (the file is then left as
 * it is), or when the request is cancelled during the wait.
 */
export async function openMemory(noteFolder: string, options: OpenOptions): Promise<Memory> {
    const running = compaction;
    if (running !== undefined) {
        const cancelled = Promise.withResolvers<never>();
        const onAbort = () => {
            const message = "The request was cancelled while the note's memory was being organized";
            cancelled.reject(new Error(message));
        };

        options.signal.addEventListener("abort", onAbort, { once: true });
        if (options.signal.aborted) {
            onAbort();
        }

        let isWaitShown = false;
        try {
            await Promise.race([running.checked, cancelled.promise]);
            const isSummarizing = compaction === running;
            if (isSummarizing) {
                isWaitShown = true;
                options.onCompactionWait(true);
                await Promise.race([running.done, cancelled.promise]);
            }
        } finally {
            options.signal.removeEventListener("abort", onAbort);
            if (isWaitShown) {
                options.onCompactionWait(false);
            }
        }
    }

    return openStore(noteFolder);
}

/**
 * A request is finished: compacts the memory when it has 15 rounds or is over 250K tokens, in the
 * background (call it without await; the next openMemory waits for it). After "needs_credits" it
 * always compacts, to under 200K, and drops the refused requests at the end: a refused request adds
 * no usage, so neither rule would ever fire. Never throws: a failure leaves the file byte for byte as it was
 * and is logged, and the next round tries again. Does nothing when the SDK failed to write this
 * request into the file. `summarize` is writeSummary; tests pass a fake.
 */
export async function compactAfterRound(
    memory: Memory,
    trigger: CompactionTrigger,
    summarize = writeSummary,
): Promise<void> {
    if (memory.hasFailedWrite()) {
        return;
    }

    // Set before the first await, so a request that comes in now already waits for it
    const checked = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    compaction = {
        checked: checked.promise,
        done: done.promise,
    };

    const startedAt = Date.now();
    const folderName = basename(memory.noteFolder);
    let entry = {
        outcome: "compacted",
        roundsBefore: 0,
        roundsAfter: 0,
        contextTokens: 0,
        message: "",
    };
    try {
        const file = await readMemoryFile(memory.noteFolder);
        const split = splitRounds(file.entries);

        // A Claude Code that marks requests differently (no promptId) would leave every message in
        // the head: say so once per note instead of never compacting in silence (also after a
        // credits refusal, which would otherwise log "cannot shrink" every time)
        const hasMessages = file.entries.some(
            (line) => line.type === "user" && line.uuid !== undefined,
        );
        if (split.rounds.length === 0 && hasMessages) {
            if (loggedWithoutRounds.has(memory.noteFolder)) {
                return;
            }

            loggedWithoutRounds.add(memory.noteFolder);
            throw new Error(`The memory of ${folderName} has messages but no rounds (no promptId)`);
        }

        // Refused requests are neither kept nor summarized: the rewrite drops them
        const isCreditsRefusal = trigger === "needs_credits";
        const toCompact = isCreditsRefusal ? withoutRefusedRequests(split) : split;
        const { head, rounds } = toCompact;
        const keep = isCreditsRefusal
            ? roundsToKeepUnderCreditsLimit(toCompact)
            : roundsToKeep(toCompact);
        entry = {
            ...entry,
            roundsBefore: rounds.length,
            roundsAfter: Math.min(keep, rounds.length),
            contextTokens: contextTokens(toCompact),
        };

        // ponytail: a compaction keeps at least 3 rounds, so a note with 3 or fewer still over 200K
        // stays refused (the page still says its memory was shortened) and only this log line says
        // why. Upgrade path: summarize the kept rounds too, or tell the user to start a new note
        const cannotShrink = isCreditsRefusal && keep >= rounds.length;
        if (cannotShrink) {
            const refusal = `a request was refused for needing usage credits with ${rounds.length} rounds`;
            throw new Error(
                `The memory of ${folderName} cannot shrink: ${refusal}, and a compaction keeps 3`,
            );
        }

        if (keep >= rounds.length) {
            return;
        }

        checked.resolve();
        const keptRounds = rounds.slice(-keep);
        const summary = await summarize(head, rounds.slice(0, -keep));
        await rewriteMemoryFile(memory.noteFolder, {
            before: file,
            summary,
            keptRounds,
            mark: rewriteMark(keptRounds),
        });
    } catch (error) {
        // The log is for developers: no conversation, and the note by its folder name only
        const reason = error instanceof Error ? error.message : String(error);
        entry = {
            ...entry,
            outcome: "compaction_failed",
            message: reason.replaceAll(memory.noteFolder, folderName),
        };
    } finally {
        compaction = undefined;
        checked.resolve();
        done.resolve();
    }

    // A lost log line must not turn into an unhandled rejection: nobody awaits this function
    try {
        await logCompaction({
            ...entry,
            durationMs: Date.now() - startedAt,
            claudeCodeVersion: lastReportedClaudeCodeVersion(),
        });
    } catch (error) {
        console.error(`The log line for a compaction (${entry.outcome}) was not written: ${error}`);
    }
}
