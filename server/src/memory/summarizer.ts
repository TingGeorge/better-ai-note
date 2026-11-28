import {
    query,
    type SDKMessage,
    type SDKResultMessage,
    type SessionStoreEntry,
} from "@anthropic-ai/claude-agent-sdk";
// Imported as text, so `bun build --compile` puts it inside the program
import summarizerRules from "../../prompts/summarizer.txt" with { type: "text" };
import { claudeCodeProcess, noteClaudeCodeVersion } from "../claude-code.ts";

const MODEL = "haiku";
// A hung call would keep the next request waiting; it then fails and is tried after the next round
const TIMEOUT_MS = 60_000;
// ponytail: one tool call or result can be a whole scene (get_scene, add_elements); cut so the
// dropped rounds of a big note still fit one Haiku call. Raise it if summaries miss drawings.
const MAX_LINE_CHARS = 2_000;
const REQUIRED_LABELS = ["Preferences:", "Topic:", "Unfinished work:"];

// The blocks of a message this file reads
type ContentBlock = {
    type?: unknown;
    text?: unknown;
    name?: unknown;
    input?: unknown;
    content?: unknown;
};

/**
 * Asks Haiku for one new summary of the old summary (the entries before the first round) and the
 * dropped rounds, rendered as text. One turn, no tools, no session saved, nothing of the user's
 * own settings. Throws when Claude Code fails, times out, or the summary lacks one of the three
 * parts it must always keep; the messages quote none of the conversation (they reach the log).
 * Tests pass a fake `runQuery` (the SDK's query()) and a short `timeoutMs`.
 */
export async function writeSummary(
    oldSummary: SessionStoreEntry[],
    droppedRounds: SessionStoreEntry[][],
    { runQuery = query, timeoutMs = TIMEOUT_MS } = {},
): Promise<string> {
    const claudeCode = claudeCodeProcess();
    if (!claudeCode) {
        throw new Error("CLAUDE_CODE_PATH is not set");
    }

    const rounds = droppedRounds.map(
        (round, index) => `## Round ${index + 1}\n${renderEntries(round)}`,
    );
    const prompt =
        `<old_summary>\n${renderEntries(oldSummary) || "none"}\n</old_summary>\n\n` +
        `<rounds>\n${rounds.join("\n\n")}\n</rounds>\n\nWrite the new summary.`;

    const abortController = new AbortController();
    let hasTimedOut = false;
    const timer = setTimeout(() => {
        hasTimedOut = true;
        abortController.abort();
    }, timeoutMs);
    let result: SDKResultMessage | undefined;
    try {
        const messages = runQuery({
            prompt,
            options: {
                ...claudeCode,
                settingSources: [],
                settings: { autoMemoryEnabled: false },
                systemPrompt: summarizerRules,
                model: MODEL,
                tools: [],
                strictMcpConfig: true,
                permissionMode: "dontAsk",
                maxTurns: 1,
                persistSession: false,
                abortController,
            },
        });
        result = await firstResult(messages);
    } catch (error) {
        // The abort surfaces as "Claude Code process aborted by user"
        if (hasTimedOut) {
            throw new Error(`The Summarizer gave no answer within ${timeoutMs} ms`);
        }

        throw error;
    } finally {
        clearTimeout(timer);
    }

    if (hasTimedOut) {
        throw new Error(`The Summarizer gave no answer within ${timeoutMs} ms`);
    }

    if (result === undefined || result.subtype !== "success" || result.is_error) {
        const what =
            result === undefined ? "no result" : `${result.subtype}, is_error ${result.is_error}`;
        throw new Error(`The Summarizer failed: ${what}`);
    }

    const summary = result.result.trim();
    const missing = REQUIRED_LABELS.filter((label) => !summary.includes(label));
    if (missing.length > 0) {
        throw new Error(`The Summarizer's text has no ${missing.join(", ")}`);
    }

    return summary;
}

// Reads the whole run; notes the version its init message reports, so the compaction's log line
// names the version this run used
async function firstResult(
    messages: AsyncIterable<SDKMessage>,
): Promise<SDKResultMessage | undefined> {
    let result: SDKResultMessage | undefined;
    for await (const message of messages) {
        if (message.type === "system" && message.subtype === "init") {
            noteClaudeCodeVersion(message.claude_code_version);
        }
        if (message.type === "result") {
            result ??= message;
        }
    }

    return result;
}

// One line per text, tool call, tool result and image; thinking and bookkeeping are left out
function renderEntries(entries: SessionStoreEntry[]): string {
    const lines: string[] = [];
    for (const entry of entries) {
        const isMessage = entry.type === "user" || entry.type === "assistant";
        const content = (entry.message as { content?: unknown } | undefined)?.content;
        if (!isMessage || content === undefined) {
            continue;
        }

        const blocks: ContentBlock[] =
            typeof content === "string"
                ? [{ type: "text", text: content }]
                : (content as ContentBlock[]);
        for (const block of blocks) {
            if (block.type === "text") {
                lines.push(`${entry.type}: ${block.text}`);
            }
            if (block.type === "image") {
                lines.push(`${entry.type}: [image]`);
            }
            if (block.type === "tool_use") {
                lines.push(cut(`tool call ${block.name} ${JSON.stringify(block.input)}`));
            }
            if (block.type === "tool_result") {
                lines.push(cut(`tool result: ${toolResultText(block.content)}`));
            }
        }
    }

    return lines.join("\n");
}

function toolResultText(content: unknown): string {
    if (!Array.isArray(content)) {
        return String(content);
    }

    const parts = content as ContentBlock[];
    return parts
        .map((part) => (part.type === "text" ? String(part.text) : `[${part.type}]`))
        .join(" ");
}

function cut(line: string): string {
    if (line.length <= MAX_LINE_CHARS) {
        return line;
    }

    return `${line.slice(0, MAX_LINE_CHARS)}… (${line.length - MAX_LINE_CHARS} more characters)`;
}
