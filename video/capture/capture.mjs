// Captures the real Invic page (web/dist, the same page the Mac app shows) as high-resolution
// frames for the launch video. Run from the repo:  node video/capture/capture.mjs
// Only the app window is captured: there is no desktop in headless Chromium.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { callAsApp } from "../../web/test/fake-app.mjs";
import { startHarness } from "../../web/test/harness.mjs";

const OUT = fileURLToPath(new URL("../public/app/", import.meta.url));
const ASSETS = fileURLToPath(new URL("./assets/", import.meta.url));

const WINDOW = { width: 1440, height: 900 };
// Source pixels per CSS pixel: the tightest push-in shows a CSS pixel about 2.8 video pixels wide
// at 1080p. For a 4K render, raise this to 6 and capture again.
const PIXEL_RATIO = 3;
const REQUEST_TEXT = "Turn this into a table and a bar chart";
const DRAG_FRAMES = 36;
// The AI input's enter animation (ai-rise, --dur-base), stepped at the video's 60 fps
const INPUT_OPEN_FRAMES = 18;
const VIDEO_FPS = 60;
// What sending sets off: the input closes, the selection locks, the working pill rises
const SEND_FRAMES = 52;

const NOTE_FOLDER = "/Users/ada/Documents/Astronomy 101";
const NOTE_NAMES = ["How long is a day", "Kepler's laws", "Moon phases", "Telescope log", "Midterm review"];

await mkdir(OUT, { recursive: true });
const scene = await buildNoteScene();
const manifest = await captureDemo(scene);
await writeFile(`${OUT}manifest.json`, JSON.stringify(manifest, null, 2));
console.log("captured", Object.keys(manifest));

/** The user's note: drawn with the app's own tools on the real page, then read back as a scene. */
async function buildNoteScene() {
    const h = await startHarness({ viewport: WINDOW, inject: true });
    const answer = await callAsApp(h, "add_elements", {
        elements: [
            { type: "text", id: "title", x: 270, y: 96, text: "How long is a day?", fontSize: 36 },
            {
                type: "text",
                id: "subtitle",
                x: 272,
                y: 148,
                text: "Astronomy 101 - rotation periods",
                fontSize: 20,
                strokeColor: "#868e96",
            },
            {
                type: "text",
                id: "caption",
                x: 272,
                y: 392,
                text: "Saturn, seen by Cassini (NASA)",
                fontSize: 16,
                strokeColor: "#868e96",
            },
            {
                type: "text",
                id: "data",
                x: 272,
                y: 452,
                text: "one full spin, in hours\nJupiter 9.9     Saturn 10.7\nNeptune 16.1    Uranus 17.2\nEarth 24.0      Mars 24.6",
                fontSize: 24,
            },
            {
                type: "rectangle",
                id: "idea",
                x: 700,
                y: 200,
                width: 300,
                height: 130,
                backgroundColor: "#fff3bf",
                strokeColor: "#f08c00",
                label: { text: "Idea: the giant planets\nspin the fastest. Why?", fontSize: 20 },
            },
        ],
    });
    if (!answer.ok) {
        throw new Error(`add_elements failed: ${answer.error}`);
    }

    const saved = await h.call("get_scene_json");
    await h.close();
    const sceneJson = JSON.parse(saved.result.json);

    // The photo is pasted into the note: an image element plus its file, as Excalidraw stores it
    const photo = await readFile(`${ASSETS}saturn-nasa-public-domain.jpg`);
    sceneJson.files = {
        saturn: {
            id: "saturn",
            mimeType: "image/jpeg",
            dataURL: `data:image/jpeg;base64,${photo.toString("base64")}`,
            created: 1,
        },
    };
    sceneJson.elements.push({
        ...sceneJson.elements.find((e) => e.type === "rectangle"),
        type: "image",
        id: "photo",
        x: 272,
        y: 196,
        width: 380,
        height: 184,
        strokeColor: "transparent",
        backgroundColor: "transparent",
        roundness: { type: 3 },
        boundElements: null,
        status: "saved",
        fileId: "saturn",
        scale: [1, 1],
        crop: null,
        index: null,
    });
    return sceneJson;
}

async function captureDemo(scene) {
    const noteRows = NOTE_NAMES.map((name, i) => ({
        name,
        path: `${NOTE_FOLDER}/${name}`,
        location: "~/Documents/Astronomy 101",
        editedAt: new Date().setHours(10, 24, 0, 0) - i * 26 * 3600 * 1000,
    }));
    const shellState = {
        note: { name: NOTE_NAMES[0], path: noteRows[0].path, location: noteRows[0].location },
        recentNotes: noteRows,
        project: { name: "Astronomy 101", path: NOTE_FOLDER, notes: noteRows },
        claudeCode: { state: "found", path: "/Users/ada/.local/bin/claude" },
    };
    const h = await startHarness({
        viewport: WINDOW,
        inject: true,
        sidebarClosed: true,
        session: { scene, theme: "light", dirty: false, shellState },
    });
    const { page } = h;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...WINDOW, deviceScaleFactor: PIXEL_RATIO, mobile: false });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);

    const shoot = async (name, clip) => {
        const params = { format: "png" };
        if (clip) {
            params.clip = { ...clip, scale: 1 };
        }
        const shot = await cdp.send("Page.captureScreenshot", params);
        await writeFile(`${OUT}${name}.png`, Buffer.from(shot.data, "base64"));
    };
    const nextFrame = () =>
        page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const canvas = await page.evaluate(() => {
        const r = document.querySelector("canvas.interactive").getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    const view = (await h.call("diagnostics")).result;
    // Scene point -> window point (zoom is 100%)
    const toWindow = (x, y) => ({ x: canvas.x + x + view.scrollX, y: canvas.y + y + view.scrollY });

    await shoot("idle");

    // Drag a selection box around the data, eased so equal frame steps look like a hand
    const from = toWindow(252, 434);
    const to = toWindow(636, 590);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const dragPoints = [];
    for (let i = 1; i <= DRAG_FRAMES; i++) {
        const t = i / DRAG_FRAMES;
        const eased = 1 - (1 - t) ** 3;
        const x = from.x + (to.x - from.x) * eased;
        const y = from.y + (to.y - from.y) * eased;
        await page.mouse.move(x, y);
        await nextFrame();
        // Whole window: the properties panel appears on the left while the box is still being dragged
        await shoot(`drag-${String(i).padStart(2, "0")}`);
        dragPoints.push({ x, y });
    }
    await page.mouse.up();
    await page.waitForTimeout(700);
    await shoot("selected");

    // The caret blinks on Chromium's own clock, so it is hidden here and drawn by the video
    await page.addStyleTag({ content: ".ai-input textarea { caret-color: transparent !important; }" });
    const floating = await rectOf(page, ".ai-floating-button");

    // The input's own enter animation, frame by frame: animations start frozen, then are stepped
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.click(".ai-floating-button");
    await page.waitForSelector(".ai-input textarea");
    await stepAnimations(page, INPUT_OPEN_FRAMES, (i) => shoot(`open-${String(i).padStart(2, "0")}`));
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.waitForTimeout(700);
    await shoot("input-open");

    const input = await rectOf(page, ".ai-input");
    const inputClip = { x: input.x - 24, y: input.y - 24, width: input.width + 48, height: input.height + 60 };
    const carets = [await caretOf(page)];
    for (let i = 0; i < REQUEST_TEXT.length; i++) {
        await page.keyboard.type(REQUEST_TEXT[i]);
        await nextFrame();
        await shoot(`type-${String(i + 1).padStart(2, "0")}`, inputClip);
        carets.push(await caretOf(page));
    }
    const send = await rectOf(page, ".ai-send");

    // Sending: the page posts aiSend and shows its own working state (no server needed for that)
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.keyboard.press("Enter");
    await page.waitForSelector(".ai-pill");
    await stepAnimations(page, SEND_FRAMES, (i) => shoot(`send-${String(i).padStart(2, "0")}`));
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.waitForTimeout(700);
    await shoot("working");

    if (h.errors.length > 0) {
        throw new Error(`page errors: ${h.errors.join("; ")}`);
    }
    await h.close();
    return {
        window: WINDOW,
        pixelRatio: PIXEL_RATIO,
        canvas,
        drag: { from, points: dragPoints },
        floating,
        input,
        inputClip,
        carets,
        send,
        requestText: REQUEST_TEXT,
    };
}

/**
 * Plays the page's frozen CSS animations one video frame at a time, calling `shoot(i)` on each.
 * Endless ones (the spinner) loop on the same clock.
 */
async function stepAnimations(page, frames, shoot) {
    for (let i = 0; i < frames; i++) {
        await page.evaluate((ms) => {
            for (const animation of document.getAnimations()) {
                const timing = animation.effect.getComputedTiming();
                const isEndless = timing.iterations === Number.POSITIVE_INFINITY;
                animation.currentTime = isEndless ? ms : Math.min(ms, timing.endTime);
            }
        }, (i * 1000) / VIDEO_FPS);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await shoot(i);
    }
}

async function rectOf(page, selector) {
    return page.evaluate((s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    }, selector);
}

/** Where the text caret is: measured from the field's own font, since the real one is hidden. */
async function caretOf(page) {
    return page.evaluate(() => {
        const field = document.querySelector(".ai-input textarea");
        const style = getComputedStyle(field);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ctx.letterSpacing = style.letterSpacing;
        const r = field.getBoundingClientRect();
        const lineHeight = Number.parseFloat(style.lineHeight);
        const top = r.y + Number.parseFloat(style.paddingTop);
        return {
            x: r.x + Number.parseFloat(style.paddingLeft) + ctx.measureText(field.value).width,
            y: top,
            height: lineHeight,
            color: style.color,
        };
    });
}
