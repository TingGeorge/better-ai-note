import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

// Imported as text, so `bun build --compile` puts them inside the program
import noRequestText from "../../prompts/no-request.txt" with { type: "text" };
import reminderText from "../../prompts/reminder.txt" with { type: "text" };
import rulesText from "../../prompts/rules.txt" with { type: "text" };

type UserMessageParam = Extract<SDKUserMessage["message"], { role: "user" }>;
type MessageContent = Exclude<UserMessageParam["content"], string>;

export type PromptInput = {
    request: string;
    selectedIds: string[];
    // Base64 PNG of the canvas at the moment the user asked
    screenshot?: string;
};

/**
 * `rules` is the fixed system prompt, the same text on every request so the prompt cache hits.
 * Everything that belongs to this request goes into `content`, the user message.
 */
export function buildPrompt({ request, selectedIds, screenshot }: PromptInput): {
    rules: string;
    content: MessageContent;
} {
    const content: MessageContent = [];

    // Image first: Claude Code sends images ahead of text anyway (seen in the 2026-11-28 experiment)
    if (screenshot) {
        content.push({
            type: "image",
            source: {
                type: "base64",
                media_type: "image/png",
                data: screenshot,
            },
        });
    }

    const hasNoRequest = request.trim() === "";
    content.push({ type: "text", text: hasNoRequest ? noRequestText : request });

    // JSON keeps ids unambiguous even if one contains a comma or a space
    const selection =
        selectedIds.length === 0
            ? "The user has nothing selected."
            : `The user selected these element ids: ${JSON.stringify(selectedIds)}`;
    content.push({ type: "text", text: selection });

    // Last, next to the request: the history can outweigh the system prompt, and the rules must
    // stay the same text on every request for the prompt cache
    content.push({ type: "text", text: reminderText });

    return { rules: rulesText, content };
}
