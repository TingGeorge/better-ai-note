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
