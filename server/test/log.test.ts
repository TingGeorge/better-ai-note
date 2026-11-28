import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type LogEntry, logResponse } from "../src/log.ts";

const logDir = await mkdtemp(join(tmpdir(), "invic-log-test-"));
const originalLogDir = Bun.env.LOG_DIR;
Bun.env.LOG_DIR = logDir;

afterAll(async () => {
    // Assigning undefined would store the string "undefined"
    if (originalLogDir === undefined) {
        delete Bun.env.LOG_DIR;
    } else {
        Bun.env.LOG_DIR = originalLogDir;
    }

    await rm(logDir, { recursive: true });
});

test("appends_one_line_per_request_to_todays_file_with_the_fields_in_order", async () => {
    const today = new Date().toISOString().slice(0, 10);

    await logResponse(entry("first"));
    await logResponse(entry("second"));

    const lines = (await Bun.file(join(logDir, `${today}.jsonl`)).text()).trimEnd().split("\n");
    const first = JSON.parse(lines[0] ?? "");
    expect(lines).toHaveLength(2);
    expect(Object.keys(first)).toEqual([
        "time",
        "endpoint",
        "request",
        "selectedCount",
        "hasScreenshot",
        "toolsUsed",
        "turns",
        "durationMs",
        "model",
        "claudeCodeVersion",
        "cacheReadInputTokens",
        "outcome",
        "message",
    ]);
    expect(first.request).toBe("first");
    expect(first.claudeCodeVersion).toBe("2.1.332");
    expect(JSON.parse(lines[1] ?? "").request).toBe("second");
});

test("writes_an_agent_failed_lines_reason_between_its_outcome_and_message", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const failed: LogEntry = {
        ...entry("failed"),
        outcome: "agent_failed",
        reason: "overloaded",
        message: "API Error: 529",
    };

    await logResponse(failed);

    const lines = (await Bun.file(join(logDir, `${today}.jsonl`)).text()).trimEnd().split("\n");
    const last = JSON.parse(lines.at(-1) ?? "");
    expect(Object.keys(last).slice(-3)).toEqual(["outcome", "reason", "message"]);
    expect(last.reason).toBe("overloaded");
});

test("writes_null_when_no_claude_code_version_is_known", async () => {
    const today = new Date().toISOString().slice(0, 10);

    await logResponse({ ...entry("no version"), claudeCodeVersion: null });

    const lines = (await Bun.file(join(logDir, `${today}.jsonl`)).text()).trimEnd().split("\n");
    const last = JSON.parse(lines.at(-1) ?? "");
    expect(last).toHaveProperty("claudeCodeVersion", null);
});

test("never_writes_fields_the_entry_type_does_not_have", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const withScreenshot = { ...entry("with screenshot"), screenshot: "iVBORw0KGgo=" };

    await logResponse(withScreenshot);

    const text = await Bun.file(join(logDir, `${today}.jsonl`)).text();
    expect(text).not.toContain("iVBORw0KGgo=");
});

test("deletes_only_its_own_files_older_than_30_days", async () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const todayStart = Date.parse(new Date().toISOString().slice(0, 10));
    const dayName = (daysAgo: number) =>
        new Date(todayStart - daysAgo * dayMs).toISOString().slice(0, 10);
    await Bun.write(join(logDir, `${dayName(31)}.jsonl`), "old\n");
    await Bun.write(join(logDir, `${dayName(30)}.jsonl`), "kept\n");
    await Bun.write(join(logDir, "2000-01-01.txt"), "not ours\n");

    await logResponse(entry("prune"));

    const names = await readdir(logDir);
    expect(names).not.toContain(`${dayName(31)}.jsonl`);
    expect(names).toContain(`${dayName(30)}.jsonl`);
    expect(names).toContain("2000-01-01.txt");
});

test("throws_when_LOG_DIR_is_not_set", async () => {
    delete Bun.env.LOG_DIR;

    const logging = logResponse(entry("lost"));

    await expect(logging).rejects.toThrow("LOG_DIR");
    Bun.env.LOG_DIR = logDir;
});

function entry(request: string): LogEntry {
    return {
        endpoint: "/generate",
        request,
        selectedCount: 2,
        hasScreenshot: true,
        toolsUsed: ["mcp__canvas__get_scene"],
        turns: 2,
        durationMs: 5100,
        model: "claude-sonnet-5-5",
        claudeCodeVersion: "2.1.332",
        cacheReadInputTokens: 1200,
        outcome: "done",
        message: "I added a bar chart.",
    };
}
