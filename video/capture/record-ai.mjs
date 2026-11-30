// Runs ONE real AI request, the way the Mac app does, and records it:
//   the real page (web/dist)  <- socket ->  the real server (server/)  ->  Claude Code (the owner's plan)
// The page selects, asks and sends as a user would; the server's canvas tools reach the page over
// the same socket protocol the app speaks. Every tool call and the answer are written to
// capture/takes/<demo>-<take>.json, so the film can replay the take frame by frame for free.
//
//   node video/capture/record-ai.mjs <demo> <take> [model]
//
// Each run spends the owner's Claude usage. Keep the count in capture/takes/.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { startHarness, waitFor } from "../../web/test/harness.mjs";
import { DEMOS, sceneOf, sessionOf, WINDOW } from "./scenes.mjs";

const [demoName, take = "1", model = "opus"] = process.argv.slice(2);
const demo = DEMOS[demoName];
if (!demo) {
    throw new Error(`Unknown demo "${demoName}". One of: ${Object.keys(DEMOS).join(", ")}`);
}

// Not the running Invic app's folder, and short: a socket path holds 103 bytes at most
const HOME = fileURLToPath(new URL("../.invic/", import.meta.url));
const TAKES = fileURLToPath(new URL("./takes/", import.meta.url));
const SERVER = fileURLToPath(new URL("../../server/", import.meta.url));
const PORT = 39217;
const CLAUDE_CODE_PATH = process.env.CLAUDE_CODE_PATH ?? `${process.env.HOME}/.local/bin/claude`;
const GENERATE_TIMEOUT_MS = 8 * 60 * 1000;
/** The tools the app forwards to the page (web/test/fake-app.mjs keeps the same list). */
const FORWARDED = new Set([
    "ping",
    "diagnostics",
    "status",
    "get_scene",
    "add_elements",
    "add_mermaid",
    "update_elements",
    "delete_elements",
    "export_image",
    "clear_canvas",
    "zoom_to_fit",
]);

const takeName = `${demoName}-${take}`;
// A fresh note folder for every take: the server keeps the note's memory there
const noteFolder = `${HOME}notes/${takeName}-${Date.now()}`;
await mkdir(noteFolder, { recursive: true });
await mkdir(TAKES, { recursive: true });

const scene = await sceneOf(demoName);
const h = await startHarness({ viewport: WINDOW, inject: true, session: sessionOf(demoName, scene) });
const calls = [];
const socket = await listenAsApp(h, calls);
const token = randomBytes(32).toString("hex");
const server = await startServer(token);

let answer;
const startedAt = Date.now();
try {
    const sent = await askAsUser(h, demo);
    console.log(`asked: "${sent.request}" with ${sent.selectedIds.length} selected`);
    answer = await generate(token, sent);
    console.log(`answered in ${Math.round((Date.now() - startedAt) / 1000)} s: ${JSON.stringify(answer.body).slice(0, 300)}`);
    await h.call("ai_result", answer.body);
    await h.page.waitForTimeout(1500);
} finally {
    server.kill();
    socket.close();
}

const finalScene = JSON.parse((await h.call("get_scene_json")).result.json);
// Written before anything else can fail: a take costs usage
await writeFile(
    `${TAKES}${takeName}.json`,
    JSON.stringify({
        demo: demoName,
        model,
        request: demo.request,
        seconds: Math.round((Date.now() - startedAt) / 1000),
        status: answer.status,
        answer: answer.body,
        calls,
        finalScene: { ...finalScene, files: undefined },
    }),
);
await h.page.screenshot({ path: `${TAKES}${takeName}.png` });
await h.close();
console.log(`saved ${takeName}: ${calls.length} tool calls (${calls.map((call) => call.method).join(", ")})`);

/** The app's side of the canvas socket: one JSON object per line, forwarded to the page. */
async function listenAsApp(harness, recorded) {
    const path = `${HOME}bridge.sock`;
    await rm(path, { force: true });
    const listener = createServer((sock) => {
        let buffer = "";
        sock.setEncoding("utf8");
        sock.on("data", async (chunk) => {
            buffer += chunk;
            for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 1);
                const { id, method, params } = JSON.parse(line);
                const reply = await forward(harness, recorded, method, params ?? {});
                sock.write(`${JSON.stringify({ id, ...reply })}\n`);
            }
        });
    });
    await new Promise((resolve) => listener.listen(path, resolve));
    return listener;
}

async function forward(harness, recorded, method, params) {
    if (!FORWARDED.has(method)) {
        return { ok: false, error: `unknown method "${method}"` };
    }

    const reply = await harness.call(method, params);
    recorded.push({ method, params, ok: reply.ok, error: reply.error });
    if (!reply.ok) {
        return { ok: false, error: reply.error };
    }
    if (method === "get_scene") {
        return { ok: true, result: { ...reply.result, file: `${noteFolder}/note.excalidraw`, dirty: false } };
    }
    return { ok: true, result: reply.result };
}

async function startServer(accessToken) {
    const log = createWriteStream(`${HOME}server-${takeName}.log`);
    const child = spawn("bun", ["src/index.ts"], {
        cwd: SERVER,
        env: {
            ...process.env,
            ACCESS_TOKEN: accessToken,
            CLAUDE_CODE_PATH,
            INVIC_HOME: HOME.replace(/\/$/, ""),
            LOG_DIR: `${HOME}logs`,
            PORT: String(PORT),
        },
        stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.pipe(log);
    child.stderr.pipe(log);

    // Any answer means it is listening (without the token it answers 401)
    await waitFor(
        async () => {
            try {
                await fetch(`http://127.0.0.1:${PORT}/`);
                return true;
            } catch {
                return false;
            }
        },
        15000,
        "the server to listen",
    );
    return child;
}

/** Drags the selection box, opens the AI input, types the request and sends it. Returns the page's aiSend. */
async function askAsUser(harness, { select, request }) {
    const { page } = harness;
    const canvas = await page.evaluate(() => {
        const r = document.querySelector("canvas.interactive").getBoundingClientRect();
        return { x: r.x, y: r.y };
    });
    const view = (await harness.call("diagnostics")).result;
    const onWindow = ([x, y]) => [canvas.x + x + view.scrollX, canvas.y + y + view.scrollY];

    const [fromX, fromY] = onWindow(select.from);
    const [toX, toY] = onWindow(select.to);
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
    await page.click(".ai-floating-button");
    await page.fill(".ai-input textarea", request);
    await page.press(".ai-input textarea", "Enter");
    await waitFor(() => harness.messages.some((m) => m.type === "aiSend"), 20000, "the page's aiSend");
    return harness.messages.find((m) => m.type === "aiSend");
}

/** POST /generate with the body the Mac shell builds (CanvasController.swift). */
async function generate(accessToken, sent) {
    const body = { request: sent.request, noteFolder, selectedIds: sent.selectedIds, model };
    if (sent.screenshot) {
        body.screenshot = sent.screenshot.replace(/^data:image\/png;base64,/, "");
    }

    const response = await fetch(`http://127.0.0.1:${PORT}/generate`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
    });
    return { status: response.status, body: await response.json() };
}
