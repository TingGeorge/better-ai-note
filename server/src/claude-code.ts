// How the server starts the user's Claude Code: shared by the Agent (generate/agent.ts) and the
// Summarizer (memory/summarizer.ts), so both run the same program in the same environment.
import type { Options } from "@anthropic-ai/claude-agent-sdk";

export type ClaudeCodeProcess = Required<
    Pick<Options, "pathToClaudeCodeExecutable" | "cwd" | "env">
>;

/** The process options for query(); undefined when CLAUDE_CODE_PATH is not set. */
export function claudeCodeProcess(): ClaudeCodeProcess | undefined {
    const claudeCodePath = Bun.env.CLAUDE_CODE_PATH;
    if (!claudeCodePath) {
        return undefined;
    }

    return {
        pathToClaudeCodeExecutable: claudeCodePath,
        // Not import.meta.dir: after `bun build --compile` it is /$bunfs/root and claude fails to start
        cwd: process.cwd(),
        env: claudeCodeEnv(),
    };
}

// The version the last Claude Code run (the Agent's or the Summarizer's) reported in its init
// message or initialize answer, so every log line can name it without starting claude just to
// ask; null until a run has reported one.
// ponytail: a line with no run of its own (bad_request, busy, a recording), a compaction whose
// Summarizer failed before its init message, or a run that reported nothing, names the version of
// the last run that did, so right after an upgrade it can name the old one. Ceiling: the server
// never asks claude itself.
let lastReportedVersion: string | null = null;

/** Notes the version a run reported; a run that reported none keeps the last one. */
export function noteClaudeCodeVersion(version: string | undefined): void {
    if (typeof version === "string") {
        lastReportedVersion = version;
    }
}

export function lastReportedClaudeCodeVersion(): string | null {
    return lastReportedVersion;
}

// Claude Code gets the server's environment (PATH, HOME, …) without the server's secrets
function claudeCodeEnv(): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(Bun.env)) {
        const isServerSecret = name === "ACCESS_TOKEN" || name.startsWith("STT_");
        if (!isServerSecret) {
            env[name] = value;
        }
    }

    return env;
}
