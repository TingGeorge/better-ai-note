// Stands in for the Mac app on Linux: listens on the bridge socket like the
// Swift app does, applies the same rules (agents only work on an open drawing
// and can't open or save files), and forwards canvas operations to the real
// page running in headless Chromium. openFile() and save() play the user's
// part (File > Open, ⌘S).

import { readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { startHarness, waitFor } from "./harness.mjs";

const ANYTIME = new Set(["ping", "diagnostics", "status"]);
/** The page runs these only inside an AI request (web/src/draft.ts). */
const AI_TOOLS = new Set([
    "get_scene",
    "add_elements",
    "add_mermaid",
    "update_elements",
    "delete_elements",
    "export_image",
]);
const FORWARDED = new Set([...ANYTIME, ...AI_TOOLS, "clear_canvas", "zoom_to_fit"]);

/** The bridge as the app drives it: the AI's tools inside a request, everything else directly. */
export function callAsApp(h, method, params) {
    return AI_TOOLS.has(method) ? callInRequest(h, method, params) : h.call(method, params);
}

/**
 * Runs one canvas tool inside its own AI request (opened, then answered "done"), so the tool's
 * change lands on the canvas as one undo step. For page tests that set up a drawing.
 * Returns the bridge's raw answer ({ ok, result } or { ok: false, error }).
 * ponytail: one call at a time (it drives the page's AI input); callers await each call.
 */
export async function callInRequest(h, method, params) {
    await openRequest(h);
    let answer;
    try {
        answer = await h.call(method, params);
    } finally {
        await h.call("ai_result", { status: "done", message: "Done." });
    }
    // After the `finally`: a tool call that threw keeps its own error, not this wait's timeout.
    // The input stays open after a result: a set-up step closes it, so the keyboard is the canvas's.
    await waitFor(
        () => h.page.evaluate(() => !!document.querySelector(".ai-toast")),
        3000,
        "toast",
    );
    if (await h.page.evaluate(() => !!document.querySelector(".ai-input"))) {
        await h.page.press(".ai-input textarea", "Escape");
        // Two frames for React to finish closing it, so the next call doesn't race that render.
        await h.page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
    }
    return answer;
}

/**
 * Plays the user asking the AI: the page sends the one aiSend that opens its draft. The page has
 * no other way in, so this is the AI button and Enter in its input.
 */
async function openRequest(h) {
    const sends = () => h.messages.filter((m) => m.type === "aiSend").length;
    const before = sends();
    if (!(await h.page.evaluate(() => !!document.querySelector(".ai-input")))) {
        await h.page.click(".ai-button");
    }
    await h.page.fill(".ai-input textarea", "test request");
    await h.page.press(".ai-input textarea", "Enter");
    await waitFor(() => sends() > before, 20000, "aiSend");
}

export async function startFakeApp(home) {
    const h = await startHarness();
    const doc = { file: null };
    const dirty = () => h.messages.filter((m) => m.type === "dirty").at(-1)?.value ?? false;

    async function handle(method, params) {
        if (!FORWARDED.has(method)) {
            throw new Error(`unknown method "${method}"`);
        }
        if (!ANYTIME.has(method) && !doc.file) {
            throw new Error(
                "No drawing is open in Invic. Ask the user to create a new note (File > New Note…) or open one in the app, then try again.",
            );
        }
        // The app relays the AI's tools during a request: openFile() opens one, as if the user asked.
        const res = await h.call(method, params);
        if (!res.ok) {
            throw new Error(res.error);
        }
        if (method === "get_scene") {
            return { ...res.result, file: doc.file, dirty: dirty() };
        }
        return res.result;
    }

    const socketPath = join(home, "bridge.sock");
    await rm(socketPath, { force: true });
    const server = createServer((sock) => {
        let buf = "";
        // Decode as a stream: a UTF-8 character split across two chunks stays whole
        sock.setEncoding("utf8");
        sock.on("data", async (chunk) => {
            buf += chunk;
            for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
                const line = buf.slice(0, nl);
                buf = buf.slice(nl + 1);
                const { id, method, params } = JSON.parse(line);
                try {
                    sock.write(
                        `${JSON.stringify({
                            id,
                            ok: true,
                            result: await handle(method, params ?? {}),
                        })}\n`,
                    );
                } catch (e) {
                    sock.write(`${JSON.stringify({ id, ok: false, error: e.message })}\n`);
                }
            }
        });
    });
    await new Promise((r) => server.listen(socketPath, r));
    return {
        harness: h,
        /**
         * The user opens a file (File > Open…) and asks the AI something: the request stays open, so
         * the agent's tool calls all work on its draft, as in the app.
         */
        async openFile(path) {
            const res = await h.call("load_scene_json", { json: await readFile(path, "utf8") });
            if (!res.ok) {
                throw new Error(res.error);
            }
            doc.file = path;
            await openRequest(h);
        },
        /** The AI's request ends ("done", its draft lands), the app saves (⌘S or autosave), and the user asks again. */
        async save() {
            await h.call("ai_result", { status: "done", message: "Done." });
            const res = await h.call("get_scene_json");
            await writeFile(doc.file, res.result.json);
            await h.call("mark_saved", { key: res.result.key });
            await openRequest(h);
        },
        async close() {
            server.close();
            await h.close();
        },
    };
}
