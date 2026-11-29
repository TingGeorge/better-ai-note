import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { noteClaudeCodeVersion } from "../../src/claude-code.ts";
import { transcribe } from "../../src/transcribe/index.ts";

type ReceivedUpload = {
    pathname: string;
    query: string;
    authorization: string | null;
    fileName: string;
    fileBytes: string;
    model: unknown;
};

const API_KEY = "test-stt-key-123";
const AUDIO_BYTES = "FAKE-AUDIO-BYTES";
const ENV_NAMES = ["STT_BASE_URL", "STT_API_KEY", "STT_MODEL", "LOG_DIR"] as const;

const originalEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, Bun.env[name]]));
const createdFolders: string[] = [];
let logDir = "";

// A local stand-in for an OpenAI-compatible speech-to-text service
const received: ReceivedUpload[] = [];
let fakeAnswer = (): Response | Promise<Response> => Response.json({ text: "make this a table" });
// Resolves when the fake has the whole upload, for the disconnect test
let fakeReceived = Promise.withResolvers<void>();
const fakeStt = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
        const form = await request.formData();
        const file = form.get("file");
        received.push({
            pathname: new URL(request.url).pathname,
            query: new URL(request.url).search,
            authorization: request.headers.get("Authorization"),
            fileName: file instanceof File ? file.name : "",
            fileBytes: file instanceof File ? await file.text() : "",
            model: form.get("model"),
        });
        fakeReceived.resolve();
        return fakeAnswer();
    },
});

beforeEach(async () => {
    logDir = await mkdtemp(join(tmpdir(), "transcribe-logs-"));
    createdFolders.push(logDir);
    Bun.env.LOG_DIR = logDir;
    Bun.env.STT_BASE_URL = `http://127.0.0.1:${fakeStt.port}/v1`;
    Bun.env.STT_API_KEY = API_KEY;
    Bun.env.STT_MODEL = "whisper-1";
    received.length = 0;
    fakeAnswer = () => Response.json({ text: "make this a table" });
    fakeReceived = Promise.withResolvers<void>();
});

afterAll(async () => {
    fakeStt.stop(true);

    // Assigning undefined would store the string "undefined"
    for (const name of ENV_NAMES) {
        const original = originalEnv[name];
        if (original === undefined) {
            delete Bun.env[name];
        } else {
            Bun.env[name] = original;
        }
    }

    for (const folder of createdFolders) {
        await rm(folder, { recursive: true, force: true });
    }
});

test("answers_the_text_and_sends_file_model_and_key_to_the_stt_service", async () => {
    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "make this a table" });
    expect(received).toEqual([
        {
            pathname: "/v1/audio/transcriptions",
            query: "",
            authorization: `Bearer ${API_KEY}`,
            fileName: "recording.m4a",
            fileBytes: AUDIO_BYTES,
            model: "whisper-1",
        },
    ]);
});

test("accepts_a_base_url_with_a_trailing_slash", async () => {
    Bun.env.STT_BASE_URL = `http://127.0.0.1:${fakeStt.port}/v1/`;

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(200);
    expect(received[0]?.pathname).toBe("/v1/audio/transcriptions");
});

test.each([
    ["/v1/audio/transcriptions", ""],
    ["/v1/audio/transcriptions/", ""],
    ["/v1/audio/transcriptions?api-version=x", "?api-version=x"],
    ["/v1?api-version=x", "?api-version=x"],
])("accepts_the_full_endpoint_or_a_query_in_the_base_url_%s", async (path, query) => {
    Bun.env.STT_BASE_URL = `http://127.0.0.1:${fakeStt.port}${path}`;

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(200);
    expect(received[0]?.pathname).toBe("/v1/audio/transcriptions");
    expect(received[0]?.query).toBe(query);
});

test("logs_one_line_with_the_words_but_never_the_audio_or_the_key", async () => {
    await transcribe(postAudio(audioForm()));

    const [line, ...others] = await readLogLines();
    expect(others).toEqual([]);
    expect(line).toMatchObject({
        endpoint: "/transcribe",
        request: "make this a table",
        selectedCount: 0,
        hasScreenshot: false,
        toolsUsed: [],
        turns: null,
        model: "whisper-1",
        cacheReadInputTokens: null,
        outcome: "done",
        message: "",
    });
    const logText = JSON.stringify(line);
    expect(logText).not.toContain(AUDIO_BYTES);
    expect(logText).not.toContain(API_KEY);
});

// A recording runs no Claude Code, so its line names the last version a run reported
test("the_log_line_names_the_last_reported_claude_code_version", async () => {
    noteClaudeCodeVersion("9.5.0-before-recording");

    await transcribe(postAudio(audioForm()));

    const [line] = await readLogLines();
    expect(line).toMatchObject({ claudeCodeVersion: "9.5.0-before-recording" });
});

test.each(["STT_BASE_URL", "STT_API_KEY", "STT_MODEL"] as const)(
    "answers_stt_not_configured_when_%s_is_missing",
    async (name) => {
        delete Bun.env[name];

        const response = await transcribe(postAudio(audioForm()));

        expect(response.status).toBe(503);
        const body = (await response.json()) as { error: string; message: string };
        expect(body.error).toBe("stt_not_configured");
        expect(body.message).toContain(name);
        expect(received).toEqual([]);
        expect(await readLogLines()).toMatchObject([{ outcome: "stt_not_configured" }]);
    },
);

test.each([
    [
        "the body is not multipart",
        () => new Request("http://x/transcribe", { method: "POST", body: "{}" }),
    ],
    ["audio is missing", () => postAudio(new FormData())],
    ["audio is a text field", () => postAudio(formWith("audio", "not a file"))],
    ["audio has an empty file name", () => postRawMultipart('name="audio"; filename=""', "ABC")],
    ["audio is empty", () => postAudio(audioForm(""))],
    ["audio is over 25 MB", () => postAudio(audioForm("x".repeat(25 * 1024 * 1024 + 1)))],
])("answers_bad_request_when_%s", async (_case, makeRequest) => {
    const response = await transcribe(makeRequest());

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "bad_request" });
    expect(received).toEqual([]);
    expect(await readLogLines()).toMatchObject([{ outcome: "bad_request", request: "" }]);
});

test("answers_stt_failed_with_the_status_and_without_the_key_when_the_service_refuses", async () => {
    fakeAnswer = () =>
        Response.json({ error: { message: `Incorrect API key: ${API_KEY}` } }, { status: 401 });

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(502);
    const responseText = await response.text();
    expect(JSON.parse(responseText)).toMatchObject({ error: "stt_failed" });
    expect(responseText).toContain("HTTP 401");
    expect(responseText).not.toContain(API_KEY);
    const lines = await readLogLines();
    expect(lines).toMatchObject([{ outcome: "stt_failed", request: "" }]);
    expect(JSON.stringify(lines)).not.toContain(API_KEY);
});

test("keeps_a_key_with_a_line_break_out_of_the_answer_and_the_log", async () => {
    // Bun cannot send it as a header and quotes the whole header in its error
    const brokenKey = "sk-ab\ncd";
    Bun.env.STT_API_KEY = brokenKey;

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(502);
    const responseText = await response.text();
    expect(JSON.parse(responseText)).toMatchObject({ error: "stt_failed" });
    expect(JSON.parse(responseText).message).not.toContain(brokenKey);
    const lines = (await readLogLines()) as { message: string }[];
    expect(lines).toMatchObject([{ outcome: "stt_failed" }]);
    expect(lines[0]?.message).not.toContain(brokenKey);
});

test("never_puts_the_base_urls_user_name_or_password_in_the_message", async () => {
    Bun.env.STT_BASE_URL = `http://someone:hunter2@127.0.0.1:${fakeStt.port}/v1`;
    fakeAnswer = () => new Response("nope", { status: 500 });

    const response = await transcribe(postAudio(audioForm()));

    const body = (await response.json()) as { error: string; message: string };
    expect(body.error).toBe("stt_failed");
    expect(body.message).toContain(`127.0.0.1:${fakeStt.port}`);
    expect(body.message).not.toContain("hunter2");
});

test("cuts_the_services_error_detail_to_500_characters", async () => {
    fakeAnswer = () => new Response("x".repeat(2000), { status: 500 });

    const response = await transcribe(postAudio(audioForm()));

    const body = (await response.json()) as { error: string; message: string };
    expect(body.message).toContain("HTTP 500");
    expect(body.message).toContain("x".repeat(500));
    expect(body.message).not.toContain("x".repeat(501));
});

test.each([
    ["JSON without text", () => Response.json({ transcript: "hi" })],
    ["text that is not a string", () => Response.json({ text: 42 })],
    ["a body that is not JSON", () => new Response("<html>oops</html>")],
])("answers_stt_failed_when_the_service_answers_%s", async (_case, answer) => {
    fakeAnswer = answer;

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "stt_failed" });
});

test("answers_stt_failed_when_the_service_cannot_be_reached", async () => {
    const stopped = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = stopped.port;
    stopped.stop(true);
    Bun.env.STT_BASE_URL = `http://127.0.0.1:${port}/v1`;

    const response = await transcribe(postAudio(audioForm()));

    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string; message: string };
    expect(body.error).toBe("stt_failed");
    expect(body.message).toContain("failed before it answered");
});

test("still_answers_when_the_log_line_cannot_be_written", async () => {
    delete Bun.env.LOG_DIR;
    const stderr = spyOn(console, "error").mockImplementation(() => {});

    const response = await transcribe(postAudio(audioForm()));
    const printed = stderr.mock.calls.map((call) => String(call[0]));
    stderr.mockRestore();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "make this a table" });
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain("LOG_DIR is not set");
});

test("logs_cancelled_when_the_client_disconnects_while_the_service_works", async () => {
    // The fake holds its answer until the test ends
    const released = Promise.withResolvers<Response>();
    fakeAnswer = () => released.promise;
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: transcribe });
    const client = new AbortController();

    const sent = fetch(server.url, { method: "POST", body: audioForm(), signal: client.signal });
    sent.catch(() => undefined);
    await fakeReceived.promise;
    client.abort();
    await waitFor(async () => (await readLogLines()).length === 1);
    released.resolve(Response.json({ text: "too late" }));
    await server.stop(true);

    expect(await readLogLines()).toMatchObject([{ outcome: "cancelled", request: "" }]);
});

test("logs_cancelled_when_the_client_disconnects_during_the_upload", async () => {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: transcribe });
    const client = new AbortController();
    // Half a multipart body that never ends
    const partHeader = 'Content-Disposition: form-data; name="audio"; filename="recording.m4a"';
    const halfBody = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(`--B\r\n${partHeader}\r\n\r\npartial`));
        },
    });

    const sent = fetch(server.url, {
        method: "POST",
        body: halfBody,
        headers: { "Content-Type": "multipart/form-data; boundary=B" },
        signal: client.signal,
    });
    sent.catch(() => undefined);
    await Bun.sleep(100);
    client.abort();
    await waitFor(async () => (await readLogLines()).length === 1);
    await server.stop(true);

    expect(await readLogLines()).toMatchObject([{ outcome: "cancelled" }]);
    expect(received).toEqual([]);
});

function audioForm(bytes = AUDIO_BYTES): FormData {
    const form = new FormData();
    form.set("audio", new File([bytes], "recording.m4a", { type: "audio/mp4" }));
    return form;
}

function formWith(name: string, value: string): FormData {
    const form = new FormData();
    form.set(name, value);
    return form;
}

// For parts FormData cannot build, such as filename=""
function postRawMultipart(disposition: string, content: string): Request {
    const body = `--B\r\nContent-Disposition: form-data; ${disposition}\r\n\r\n${content}\r\n--B--\r\n`;
    const headers = { "Content-Type": "multipart/form-data; boundary=B" };
    return new Request("http://127.0.0.1/transcribe", { method: "POST", body, headers });
}

function postAudio(form: FormData): Request {
    return new Request("http://127.0.0.1/transcribe", { method: "POST", body: form });
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!(await condition())) {
        if (Date.now() > deadline) {
            throw new Error("Timed out waiting for the log line");
        }

        await Bun.sleep(10);
    }
}

async function readLogLines(): Promise<unknown[]> {
    const names = await readdir(logDir);
    const lines: unknown[] = [];
    for (const name of names) {
        const text = await Bun.file(join(logDir, name)).text();
        for (const line of text.trimEnd().split("\n")) {
            lines.push(JSON.parse(line));
        }
    }

    return lines;
}
