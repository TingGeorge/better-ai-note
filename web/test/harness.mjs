// Runs the built page (dist/) in headless Chromium the way the Mac app hosts
// it: a fake `window.webkit.messageHandlers.native` records what the page
// sends, and `call()` drives `window.excalidrawBridge` like the app does.
// Any request that leaves the local server is recorded, to prove the page
// works offline.

import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".wasm": "application/wasm",
};

/** The shell's state (web/src/shell.tsx) when a test doesn't give one: a note is open, so the canvas shows. */
const TEST_NOTE_ROW = {
    name: "test-note",
    path: "/Users/me/Desktop/test-note",
    location: "~/Desktop",
    editedAt: Date.now(),
};
export const NOTE_OPEN = {
    note: { name: "test-note", path: "/Users/me/Desktop/test-note", location: "~/Desktop" },
    recentNotes: [TEST_NOTE_ROW],
    project: { name: "Desktop", path: "/Users/me/Desktop", notes: [TEST_NOTE_ROW] },
    claudeCode: { state: "found", path: "/Users/me/.local/bin/claude" },
};

/**
 * `locale`: the browser's locale (Chromium's default when absent), e.g. for 12- or 24-hour times.
 * `inject`: the session is set as window.__invicSession before the page runs, as the app does
 * (otherwise the page fetches it). `shellOnly`: the page's script is never loaded, so only
 * index.html's startup shell shows (no "ready" to wait for). `requests`: the paths the page asked for.
 * `sidebarClosed`: most tests measure the canvas at the window's full width, so the sidebar (open by
 * default) starts closed, as if the user had closed it; false leaves the page's own default.
 * `viewport`: the window's size, 1280 × 800 when absent.
 */
export async function startHarness({
    session = null,
    init,
    locale,
    inject = false,
    shellOnly = false,
    sidebarClosed = true,
    viewport = { width: 1280, height: 800 },
} = {}) {
    // The library is served apart, as the app does (never in the session)
    const { library = null, ...rest } = session ?? {};
    const served = { shellState: NOTE_OPEN, ...rest };
    const requests = [];
    const server = createServer(async (req, res) => {
        const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
        requests.push(path);
        if (path === "/__native__/session") {
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(JSON.stringify(served));
        }
        if (path === "/__native__/library") {
            // What the page saved last, as Store.saveLibrary keeps it; the session's before that
            const saved = messages.filter((m) => m.type === "library").at(-1);
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(saved ? saved.items : JSON.stringify(library));
        }
        const file = normalize(join(DIST, path === "/" ? "index.html" : path));
        if (!file.startsWith(DIST)) {
            return res.writeHead(403).end();
        }
        try {
            await stat(file);
            res.writeHead(200, {
                "content-type": TYPES[extname(file)] ?? "application/octet-stream",
            });
            res.end(await readFile(file));
        } catch {
            res.writeHead(404).end();
        }
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;

    const browser = await chromium.launch({
        executablePath:
            process.env.PW_CHROMIUM ||
            (process.env.PLAYWRIGHT_BROWSERS_PATH ? "/opt/pw-browsers/chromium" : undefined),
    });
    const page = await browser.newPage({ viewport, locale });
    // PW_CPU_THROTTLE=4: the page's CPU that many times slower, like a busy CI runner, to shake
    // out timing-sensitive tests on a fast Mac
    if (process.env.PW_CPU_THROTTLE) {
        const cdp = await page.context().newCDPSession(page);
        const rate = Number(process.env.PW_CPU_THROTTLE);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    }
    const external = [];
    await page.route("**/*", (route) => {
        const url = route.request().url();
        if (shellOnly && url.endsWith(".js")) {
            return route.abort();
        }
        if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) {
            return route.continue();
        }
        external.push(url);
        return route.abort();
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const messages = [];
    await page.exposeFunction("__recordNative", (msg) => messages.push(msg));
    await page.addInitScript(() => {
        window.webkit = {
            messageHandlers: { native: { postMessage: (m) => window.__recordNative(m) } },
        };
    });
    if (sidebarClosed) {
        // Only when nothing is stored: a choice made in the test survives a reload
        await page.addInitScript(() => {
            if (localStorage.getItem("invic.sidebarOpen") === null) {
                localStorage.setItem("invic.sidebarOpen", "false");
            }
        });
    }
    if (inject) {
        await page.addInitScript((s) => (window.__invicSession = s), served);
    }
    if (init) {
        await page.addInitScript(init);
    }
    await page.goto(`${origin}/index.html`);
    if (!shellOnly) {
        await waitFor(
            () => messages.some((m) => m.type === "ready"),
            20000,
            "page never posted ready",
        );
    }

    async function call(method, params = {}) {
        const raw = await page.evaluate(
            ([m, p]) => window.excalidrawBridge.handle(m, p),
            [method, JSON.stringify(params)],
        );
        return JSON.parse(raw);
    }
    async function close() {
        await browser.close();
        server.close();
    }
    return { page, call, messages, external, errors, origin, requests, close };
}

/**
 * Waits until what `selector` matches has finished its enter animations (ai.css, dialogs.css), so
 * it is measured where it comes to rest. Endless ones (spinners, the shimmer) are not waited for.
 */
export async function settled(page, selector) {
    await page.evaluate(async (s) => {
        const animations = document.querySelector(s)?.getAnimations({ subtree: true }) ?? [];
        const ending = animations.filter(
            (a) => a.effect.getComputedTiming().iterations !== Infinity,
        );
        await Promise.all(ending.map((a) => a.finished.catch(() => {})));
    }, selector);
}

export async function waitFor(fn, ms = 5000, what = "condition") {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await fn()) {
            return;
        }
        await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${what}`);
}
