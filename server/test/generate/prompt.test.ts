import { expect, test } from "bun:test";

import { buildPrompt } from "../../src/generate/prompt.ts";

const reminderText = await Bun.file(new URL("../../prompts/reminder.txt", import.meta.url)).text();

test("puts_the_screenshot_request_and_selection_in_the_content", () => {
    const prompt = buildPrompt({
        request: "make a bar chart",
        selectedIds: ["a1", "b2"],
        screenshot: "iVBORw0KGgo=",
    });

    expect(prompt.content).toEqual([
        {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
        },
        { type: "text", text: "make a bar chart" },
        { type: "text", text: 'The user selected these element ids: ["a1","b2"]' },
        { type: "text", text: reminderText },
    ]);
});

test("keeps_the_rules_the_same_whatever_the_request", () => {
    const first = buildPrompt({ request: "make a table", selectedIds: ["a1"], screenshot: "AAAA" });
    const second = buildPrompt({ request: "", selectedIds: [], screenshot: undefined });

    expect(first.rules).toBe(second.rules);
    expect(first.rules).toContain("get_scene");
    expect(first.rules).not.toContain("make a table");
});

test("uses_the_no_request_text_when_the_request_is_empty_or_blank", async () => {
    const noRequestText = await Bun.file(
        new URL("../../prompts/no-request.txt", import.meta.url),
    ).text();

    const prompt = buildPrompt({ request: "  \n", selectedIds: [], screenshot: undefined });

    expect(prompt.content).toEqual([
        { type: "text", text: noRequestText },
        { type: "text", text: "The user has nothing selected." },
        { type: "text", text: reminderText },
    ]);
});

test("ends_the_content_with_the_reminder_with_or_without_a_request", () => {
    const typed = buildPrompt({ request: "what is this?", selectedIds: [], screenshot: undefined });
    const blank = buildPrompt({ request: "", selectedIds: ["a1"], screenshot: undefined });

    expect(typed.content.at(-1)).toEqual({ type: "text", text: reminderText });
    expect(blank.content.at(-1)).toEqual({ type: "text", text: reminderText });
});
