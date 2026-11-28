import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

// No field can hold an image, audio or the access token, so none of them can reach the log
export type LogEntry = {
    endpoint: string;
    request: string;
    selectedCount: number;
    hasScreenshot: boolean;
    toolsUsed: string[];
    turns: number | null;
    durationMs: number;
    model: string;
    // e.g. "2.1.332" (claude-code.ts lastReportedClaudeCodeVersion); null when no run has reported one
    claudeCodeVersion: string | null;
    cacheReadInputTokens: number | null;
    // The AI's final words, or what went wrong
    message: string;
} & (
    | {
          outcome: "agent_failed";
          // Why it failed (generate/types.ts FailureReason)
          reason: string;
      }
    | {
          // "done" or an error kind; only an agent_failed line has a reason
          outcome: string;
          reason?: undefined;
      }
);

// One compaction of a note's memory (memory/index.ts), so how often it runs and fails can be seen
export type CompactionLogEntry = {
    // "compacted" or "compaction_failed"
    outcome: string;
    roundsBefore: number;
    roundsAfter: number;
    // The conversation's size before the compaction
    contextTokens: number;
    durationMs: number;
    // Like LogEntry's
    claudeCodeVersion: string | null;
    // What went wrong; "" when it worked
    message: string;
};

const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// One file per day, e.g. 2026-11-28.jsonl
const LOG_FILE_NAME = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/**
 * Appends one JSON line for a finished request to today's file in LOG_DIR, then deletes the
 * files older than 30 days. Throws when LOG_DIR is unset or the folder cannot be written.
 */
export async function logResponse(entry: LogEntry): Promise<void> {
    const logDir = Bun.env.LOG_DIR;
    if (!logDir) {
        throw new Error("LOG_DIR is not set, so the response log cannot be written");
    }

    // ponytail: days are UTC days, like the time field, so a new file starts at 08:00 in Taiwan
    const now = new Date();
    const today = now.toISOString().slice(0, 10);

    // Fields in the order of backend-architecture.html section 7 plus reason and claudeCodeVersion,
    // pending the doc update in docs/設計文件差異.md B5; copied one by one so that nothing else a
    // caller passes along ends up in the file
    const line = JSON.stringify({
        time: now.toISOString(),
        endpoint: entry.endpoint,
        request: entry.request,
        selectedCount: entry.selectedCount,
        hasScreenshot: entry.hasScreenshot,
        toolsUsed: entry.toolsUsed,
        turns: entry.turns,
        durationMs: entry.durationMs,
        model: entry.model,
        claudeCodeVersion: entry.claudeCodeVersion,
        cacheReadInputTokens: entry.cacheReadInputTokens,
        outcome: entry.outcome,
        reason: entry.reason,
        message: entry.message,
    });

    await appendLine(logDir, today, line);
}

/** Like logResponse, for a compaction: its own line with endpoint "memory". */
export async function logCompaction(entry: CompactionLogEntry): Promise<void> {
    const logDir = Bun.env.LOG_DIR;
    if (!logDir) {
        throw new Error("LOG_DIR is not set, so the response log cannot be written");
    }

    const now = new Date();
    const today = now.toISOString().slice(0, 10);

    // Copied one by one, like logResponse
    const line = JSON.stringify({
        time: now.toISOString(),
        endpoint: "memory",
        outcome: entry.outcome,
        roundsBefore: entry.roundsBefore,
        roundsAfter: entry.roundsAfter,
        contextTokens: entry.contextTokens,
        durationMs: entry.durationMs,
        claudeCodeVersion: entry.claudeCodeVersion,
        message: entry.message,
    });

    await appendLine(logDir, today, line);
}

async function appendLine(logDir: string, today: string, line: string): Promise<void> {
    await mkdir(logDir, { recursive: true });
    await appendFile(join(logDir, `${today}.jsonl`), `${line}\n`);
    await deleteOldLogs(logDir, today);
}

// Age comes from the file name, and only files named like ours are touched: a wrong LOG_DIR
// must never cost the user other files
async function deleteOldLogs(logDir: string, today: string): Promise<void> {
    const oldestKept = Date.parse(today) - KEEP_DAYS * DAY_MS;

    for (const name of await readdir(logDir)) {
        const day = LOG_FILE_NAME.exec(name)?.[1];
        if (day === undefined) {
            continue;
        }

        if (Date.parse(day) < oldestKept) {
            // force: another request may have deleted it a moment ago
            await rm(join(logDir, name), { force: true });
        }
    }
}
