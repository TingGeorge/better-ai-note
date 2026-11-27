import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentInput, AgentResult } from "./agent.ts";
import { generate } from "./index.ts";

const noteFolder = await mkdtemp(join(tmpdir(), "generate-note-"));
const createdFolders = [noteFolder];
const originalLogDir = Bun.env.LOG_DIR;
let logDir = "";

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "generate-logs-"));
  createdFolders.push(logDir);
  Bun.env.LOG_DIR = logDir;
});

afterAll(async () => {
  // Setting undefined would store the string "undefined"
  if (originalLogDir === undefined) {
    delete Bun.env.LOG_DIR;
  } else {
    Bun.env.LOG_DIR = originalLogDir;
  }

  for (const folder of createdFolders) {
    await rm(folder, { recursive: true, force: true });
  }
});

test("answers_done_with_the_agents_message_and_passes_the_prompt_folder_model_and_signal", async () => {
  const fake = fakeAgent(agentResult({ outcome: "done", message: "I added a bar chart." }));
  const request = postGenerate(validBody());

  const response = await generate(request, fake.run);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "done", message: "I added a bar chart." });
  const input = fake.inputs[0]!;
  expect(input.noteFolder).toBe(noteFolder);
  expect(input.model).toBe("haiku");
  expect(input.signal).toBe(request.signal);
  expect(input.rules.length).toBeGreaterThan(0);
  expect(JSON.stringify(input.content)).toContain("make a bar chart");
});

test.each([
  ["the body is not JSON", "{not json"],
  ["the body is not an object", "[1, 2]"],
  ["request is missing", body({ request: undefined })],
  ["request is not a string", body({ request: 3 })],
  ["noteFolder is missing", body({ noteFolder: undefined })],
  ["noteFolder is relative", body({ noteFolder: "Notes/Statistics HW" })],
  ["noteFolder does not exist", body({ noteFolder: "/no/such/note folder" })],
  ["selectedIds is missing", body({ selectedIds: undefined })],
  ["selectedIds holds a number", body({ selectedIds: ["a1", 2] })],
  ["screenshot is not base64", body({ screenshot: "not base64!" })],
  ["screenshot is empty", body({ screenshot: "" })],
  ["model is missing", body({ model: undefined })],
  ["model is not one of the three", body({ model: "gpt-4" })],
])("answers_bad_request_when_%s", async (_case, rawBody) => {
  const fake = fakeAgent(agentResult({ outcome: "done" }));

  const response = await generate(postGenerate(rawBody), fake.run);

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: "bad_request" });
  expect(fake.inputs).toEqual([]);
  const lines = await readLogLines();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ endpoint: "/generate", outcome: "bad_request", toolsUsed: [] });
});

test("accepts_an_empty_request_and_no_screenshot", async () => {
  const fake = fakeAgent(agentResult({ outcome: "done" }));

  const response = await generate(postGenerate(body({ request: "", screenshot: undefined })), fake.run);

  expect(response.status).toBe(200);
  expect(fake.inputs).toHaveLength(1);
});

test("answers_busy_while_another_request_runs_and_takes_requests_again_after_it", async () => {
  const firstMayEnd = Promise.withResolvers<void>();
  const slow = fakeAgent(agentResult({ outcome: "done" }), firstMayEnd.promise);
  const fast = fakeAgent(agentResult({ outcome: "done" }));

  const first = generate(postGenerate(validBody()), slow.run);
  await slow.started;
  const second = await generate(postGenerate(validBody()), fast.run);
  firstMayEnd.resolve();
  const firstResponse = await first;
  const third = await generate(postGenerate(validBody()), fast.run);

  expect(second.status).toBe(409);
  expect(await second.json()).toMatchObject({ error: "busy" });
  expect(firstResponse.status).toBe(200);
  expect(third.status).toBe(200);
  expect(fast.inputs).toHaveLength(1);
  const outcomes = (await readLogLines()).map((line) => line.outcome);
  expect(outcomes.sort()).toEqual(["busy", "done", "done"]);
});

test("answers_agent_failed_in_json_and_logs_it_when_the_run_throws", async () => {
  async function crashingRun(): Promise<AgentResult> {
    throw new Error("query() threw at once");
  }

  const response = await generate(postGenerate(validBody()), crashingRun);
  const afterCrash = await generate(postGenerate(validBody()), fakeAgent(agentResult({})).run);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "agent_failed",
    message: "The agent crashed: query() threw at once",
  });
  expect(afterCrash.status).toBe(200);
  const lines = await readLogLines();
  expect(lines.map((line) => line.outcome).sort()).toEqual(["agent_failed", "done"]);
});

test.each([
  ["claude_code_unavailable", 503],
  ["unexpected_tools", 500],
  ["usage_limit", 429],
  ["agent_failed", 500],
  ["cancelled", 499],
] as const)("answers_%s_with_http_%d", async (outcome, status) => {
  const fake = fakeAgent(agentResult({ outcome, message: "what went wrong" }));

  const response = await generate(postGenerate(validBody()), fake.run);

  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: outcome, message: "what went wrong" });
});

test("writes_one_log_line_with_the_request_and_the_agents_counts", async () => {
  const fake = fakeAgent(
    agentResult({
      outcome: "done",
      message: "Done.",
      toolsUsed: ["mcp__canvas__get_scene"],
      turns: 2,
      cacheReadInputTokens: 900,
      model: "claude-haiku-5-5",
    }),
  );

  await generate(postGenerate(validBody()), fake.run);

  const lines = await readLogLines();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({
    endpoint: "/generate",
    request: "make a bar chart",
    selectedCount: 2,
    hasScreenshot: true,
    toolsUsed: ["mcp__canvas__get_scene"],
    turns: 2,
    model: "claude-haiku-5-5",
    cacheReadInputTokens: 900,
    outcome: "done",
    message: "Done.",
  });
  expect(lines[0]?.durationMs).toBeGreaterThanOrEqual(0);
});

test("still_answers_when_the_log_line_cannot_be_written", async () => {
  delete Bun.env.LOG_DIR;
  const stderr = spyOn(console, "error").mockImplementation(() => {});
  const fake = fakeAgent(agentResult({ outcome: "done", message: "Done." }));

  const response = await generate(postGenerate(validBody()), fake.run);
  const printed = stderr.mock.calls.map((call) => String(call[0]));
  stderr.mockRestore();

  expect(response.status).toBe(200);
  expect(printed).toHaveLength(1);
  expect(printed[0]).toContain("LOG_DIR is not set");
});

test("cancels_the_agent_when_the_client_disconnects_and_logs_it", async () => {
  const fake = fakeAgentThatWaitsForCancel();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: (request) => generate(request, fake.run),
  });
  const client = new AbortController();

  const sent = fetch(server.url, { method: "POST", body: validBody(), signal: client.signal });
  sent.catch(() => undefined);
  await fake.started;
  client.abort();
  const result = await fake.ended;
  await waitFor(async () => (await readLogLines()).length === 1);
  await server.stop(true);

  expect(result.outcome).toBe("cancelled");
  expect((await readLogLines())[0]?.outcome).toBe("cancelled");
});

// A stand-in for runAgent: records its input, waits for `holdUntil`, then returns `result`
function fakeAgent(result: AgentResult, holdUntil?: Promise<void>) {
  const inputs: AgentInput[] = [];
  const started = Promise.withResolvers<void>();

  async function run(input: AgentInput): Promise<AgentResult> {
    inputs.push(input);
    started.resolve();
    await holdUntil;
    return result;
  }

  return { run, inputs, started: started.promise };
}

// Like runAgent on a long run: ends only when the request's signal fires
function fakeAgentThatWaitsForCancel() {
  const started = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<AgentResult>();

  async function run(input: AgentInput): Promise<AgentResult> {
    started.resolve();
    await new Promise((resolve) => input.signal.addEventListener("abort", resolve, { once: true }));
    const result = agentResult({ outcome: "cancelled", message: "The request was cancelled" });
    ended.resolve(result);
    return result;
  }

  return { run, started: started.promise, ended: ended.promise };
}

function agentResult(fields: Partial<AgentResult>): AgentResult {
  return {
    outcome: "done",
    message: "ok",
    toolsUsed: [],
    turns: 1,
    cacheReadInputTokens: 0,
    model: "claude-haiku-5-5",
    ...fields,
  };
}

function validBody(): string {
  return body({});
}

// The valid body with some fields replaced; undefined leaves a field out
function body(changes: Record<string, unknown>): string {
  return JSON.stringify({
    request: "make a bar chart",
    noteFolder,
    selectedIds: ["a1", "b2"],
    screenshot: "iVBORw0KGgo=",
    model: "haiku",
    ...changes,
  });
}

function postGenerate(rawBody: string): Request {
  return new Request("http://127.0.0.1/generate", { method: "POST", body: rawBody });
}

async function readLogLines(): Promise<Record<string, unknown>[]> {
  const lines: Record<string, unknown>[] = [];
  for (const name of await readdir(logDir)) {
    const text = await Bun.file(join(logDir, name)).text();
    for (const line of text.split("\n").filter(Boolean)) {
      lines.push(JSON.parse(line));
    }
  }

  return lines;
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await condition()) {
      return;
    }

    await Bun.sleep(20);
  }

  throw new Error("Waited 1 s for a condition that never came true");
}
