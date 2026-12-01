// Films the real Invic page (web/dist, the page the Mac app shows) one video frame at a time.
// The page's own clocks are frozen and advanced a sixtieth of a second per frame: its timers and
// redraws through Playwright's clock, its CSS animations through the Web Animations API. So what
// is filmed is the app's real behaviour, at the film's exact timing, however slow a screenshot is.
// Only the app window exists here: a headless page has no desktop around it.

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { startHarness } from "../../web/test/harness.mjs";
import { sceneOf, sessionOf, WINDOW } from "./scenes.mjs";

export const FPS = 60;
const BAR_SECONDS = (60 / 140) * 4;
/** The film frame of a position in bars, as video/src/timing.ts counts it. */
export const atBar = (bar) => Math.round(bar * BAR_SECONDS * FPS);

// Measured from Google's AI Mode film: slow in, very fast middle, long settle (video/src/timing.ts)
export const GLIDE = [0.616, 0.073, 0.029, 0.941];
export const EASE_OUT = [0.23, 1, 0.32, 1];

/**
 * Opens a demo's note on the page and returns the stage: every action on it advances film frames
 * and photographs each one. `startFrame` is the film frame of the first photograph.
 */
export async function openStage({ demo, outDir, startFrame, theme = "light", sidebarClosed = true, pixelRatio = 3 }) {
    await mkdir(outDir, { recursive: true });
    const scene = await sceneOf(demo);
    const h = await startHarness({
        viewport: WINDOW,
        inject: true,
        sidebarClosed,
        session: sessionOf(demo, scene, theme),
    });
    const { page } = h;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...WINDOW, deviceScaleFactor: pixelRatio, mobile: false });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.evaluate(() => document.fonts.ready);
    // The caret blinks on the browser's own clock, so it is hidden and drawn by the video
    await page.addStyleTag({ content: "textarea, input { caret-color: transparent !important; }" });
    await page.waitForTimeout(800);

    // From here the page's time only moves when a frame is filmed
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.clock.install();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);

    const canvas = await page.evaluate(() => {
        const r = document.querySelector("canvas.interactive").getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    const view = (await h.call("diagnostics")).result;

    const film = {
        frames: [],
        pointer: [],
        carets: [],
        clicks: [],
        marks: {},
        rects: {},
    };
    const pictures = new Map();
    const mouse = { x: 870, y: 470 };
    await page.mouse.move(mouse.x, mouse.y);

    const frame = () => startFrame + film.frames.length;

    let pageFrames = 0;

    /**
     * Moves page time on by `count` sixtieths of a second and films each one. `filmed: false`
     * passes the time without filming: for setting a scene up before the shot starts.
     */
    async function tick(count = 1, filmed = true) {
        for (let i = 0; i < count; i++) {
            const from = Math.round((pageFrames * 1000) / FPS);
            const to = Math.round(((pageFrames + 1) * 1000) / FPS);
            pageFrames += 1;
            await page.evaluate((ms) => {
                for (const animation of document.getAnimations()) {
                    animation.currentTime = (Number(animation.currentTime) || 0) + ms;
                }
            }, to - from);
            await page.clock.runFor(to - from);
            // Real time, for the page to finish rendering what that step set off
            await new Promise((resolve) => setTimeout(resolve, 12));
            if (filmed) {
                await photograph();
            }
        }
    }

    async function photograph() {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
        const bytes = Buffer.from(shot.data, "base64");
        const hash = createHash("sha1").update(bytes).digest("hex");
        if (!pictures.has(hash)) {
            pictures.set(hash, pictures.size);
            await writeFile(`${outDir}p${String(pictures.get(hash)).padStart(4, "0")}.png`, bytes);
        }
        film.frames.push(pictures.get(hash));
        film.pointer.push([round(mouse.x), round(mouse.y)]);
        film.carets.push(await caret(page));
    }

    /** Films up to (not including) the given film frame. */
    async function until(filmFrame) {
        if (filmFrame < frame()) {
            throw new Error(`Frame ${filmFrame} is already filmed (now at ${frame()})`);
        }
        await tick(filmFrame - frame());
    }

    /** Moves the pointer to a window point over `frames` frames. */
    async function pointerTo(x, y, frames, easing = GLIDE) {
        const from = { ...mouse };
        const ease = bezier(...easing);
        for (let i = 1; i <= frames; i++) {
            const t = ease(i / frames);
            mouse.x = from.x + (x - from.x) * t;
            mouse.y = from.y + (y - from.y) * t;
            await page.mouse.move(mouse.x, mouse.y);
            await tick();
        }
    }

    /** Scene point -> window point, at the zoom and scroll the note opened with. */
    const onWindow = ([x, y]) => [canvas.x + x + view.scrollX, canvas.y + y + view.scrollY];

    return {
        page,
        harness: h,
        canvas,
        pixelRatio,
        onWindow,
        frame,
        tick,
        until,
        pointerTo,
        mouse,
        mark(name) {
            film.marks[name] = frame();
        },
        /** Keeps a rectangle of the window for the video's camera to aim at. */
        remember(name, rect) {
            film.rects[name] = rect;
        },
        /** Where the view is now: the result of an AI request can scroll the canvas. */
        async scroll() {
            const now = (await h.call("diagnostics")).result;
            return { x: canvas.x + now.scrollX, y: canvas.y + now.scrollY };
        },
        async press() {
            film.clicks.push(frame());
            await page.mouse.down();
        },
        async release() {
            await page.mouse.up();
        },
        async doubleClick() {
            film.clicks.push(frame());
            await page.mouse.dblclick(mouse.x, mouse.y);
        },
        /** A canvas tool of the AI, inside the open request. Tools wait on the page's clock, so it runs meanwhile. */
        async tool(method, params) {
            await page.clock.resume();
            const answer = await h.call(method, params);
            await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
            if (!answer.ok) {
                throw new Error(`${method} failed: ${answer.error}`);
            }
            return answer.result;
        },
        /** A message from the shell to the page (voice states, the AI's answer). */
        async shell(method, params) {
            const answer = await h.call(method, params);
            if (!answer.ok) {
                throw new Error(`${method} failed: ${answer.error}`);
            }
            return answer.result;
        },
        async rectOf(selector) {
            return page.evaluate((s) => {
                const r = document.querySelector(s).getBoundingClientRect();
                return { x: r.x, y: r.y, width: r.width, height: r.height };
            }, selector);
        },
        async finish(extra = {}) {
            if (h.errors.length > 0) {
                throw new Error(`page errors: ${h.errors.join("; ")}`);
            }
            await h.close();
            const manifest = { window: WINDOW, pixelRatio, startFrame, pictures: pictures.size, ...film, ...extra };
            await writeFile(`${outDir}manifest.json`, JSON.stringify(manifest));
            return manifest;
        },
    };
}

const round = (value) => Math.round(value * 10) / 10;

/**
 * Where the text caret is, as [x, y, height, onCanvas], or null when nothing is being typed in.
 * Measured, since the real one is hidden. `onCanvas` is 1 in a label on the canvas (the caret has
 * the text's colour there) and 0 in the AI input.
 */
async function caret(page) {
    return page.evaluate(() => {
        const field = document.activeElement;
        const isAiInput = field?.matches(".ai-input textarea");
        const isLabel = field?.matches("textarea.excalidraw-wysiwyg");
        if (!isAiInput && !isLabel) {
            return null;
        }

        const style = getComputedStyle(field);
        const context = document.createElement("canvas").getContext("2d");
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        context.letterSpacing = style.letterSpacing;
        const typed = context.measureText(field.value).width;
        const r = field.getBoundingClientRect();
        const round = (value) => Math.round(value * 10) / 10;
        if (isAiInput) {
            const x = r.x + Number.parseFloat(style.paddingLeft) + typed;
            return [round(x), round(r.y + Number.parseFloat(style.paddingTop)), Number.parseFloat(style.lineHeight), 0];
        }

        // A label is one centred line: the caret stands after its last letter
        const x = style.textAlign === "center" ? r.x + (r.width + typed) / 2 : r.x + typed;
        return [round(x), round(r.y), round(r.height), 1];
    });
}

/** A CSS cubic-bezier as a function of time. */
function bezier(x1, y1, x2, y2) {
    const at = (a, b, t) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
    return (x) => {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 30; i++) {
            const mid = (low + high) / 2;
            if (at(x1, x2, mid) < x) {
                low = mid;
            } else {
                high = mid;
            }
        }
        return at(y1, y2, (low + high) / 2);
    };
}
