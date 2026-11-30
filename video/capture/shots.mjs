// The demos as performances: each one opens its note on the real page and plays the user's part
// at the film's exact frames, then replays a recorded AI take (capture/takes/) for the AI's part.
//
//   node video/capture/shots.mjs <shot> [<shot>...]

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DEMOS, sceneOf } from "./scenes.mjs";
import { atBar, openStage } from "./stage.mjs";

const OUT = fileURLToPath(new URL("../public/app/", import.meta.url));
const TAKES = fileURLToPath(new URL("./takes/", import.meta.url));
/** The AI's tools that change the canvas: the ones a replay has to repeat. */
const DRAWING_TOOLS = new Set(["add_elements", "add_mermaid", "update_elements", "delete_elements"]);
// An uneven rhythm, about 17 characters a second (Google's films type at 14 to 22)
const TYPING_RHYTHM = [3, 3, 4, 2, 3, 5, 3, 2, 4, 3];
const FAST_RHYTHM = [2, 2, 3, 1, 2, 3, 2, 1, 3, 2];
const EASE_OUT_CUBIC = [0.33, 1, 0.68, 1];
// A spoken sentence as microphone levels, one every tenth of a second: words, with gaps between
const SPEECH = [0.12, 0.55, 0.82, 0.6, 0.28, 0.5, 0.72, 0.35, 0.16, 0.42, 0.78, 0.92, 0.7, 0.48, 0.66, 0.5, 0.24, 0.1, 0.06, 0.05];

const SHOTS = {
    astronomy,
    computing,
    architecture,
    theme,
    // For the grid: only the moment each kind of result lands
    "astronomy-land": () => landing("astronomy", "astronomy-1"),
    "computing-land": () => landing("computing", "computing-1"),
    "architecture-land": () => landing("architecture", "architecture-1"),
    "learning-land": () => landing("learning", "learning-1"),
    "algebra-land": () => landing("algebra", "algebra-1"),
};

for (const name of process.argv.slice(2)) {
    const shot = SHOTS[name];
    if (!shot) {
        throw new Error(`Unknown shot "${name}". One of: ${Object.keys(SHOTS).join(", ")}`);
    }
    const manifest = await shot();
    console.log(`${name}: ${manifest.frames.length} frames, ${manifest.pictures} different pictures`, manifest.marks);
}

/** Demo 1: select the rotation data, ask for a table and a bar chart, and get them (bars 3.95 to 10.5). */
async function astronomy() {
    const demo = DEMOS.astronomy;
    const take = await takeOf("astronomy-1");
    const stage = await openStage({ demo: "astronomy", outDir: `${OUT}astronomy/`, startFrame: atBar(3.95) });

    await dragSelection(stage, demo.select, atBar(4.57));
    await pressAiButton(stage, atBar(5.27));
    await pointerLeaves(stage, atBar(6) - 2);
    await stage.until(atBar(6));
    stage.mark("typing");
    await type(stage, demo.request, TYPING_RHYTHM);
    await send(stage, atBar(7.5));
    await replayTake(stage, take, { drawAt: atBar(8.5), landAt: atBar(9.25) });
    await stage.until(atBar(10.5));
    await rememberResult(stage, "astronomy", take);
    return stage.finish();
}

/** Demo 2: select the dates, say "Make this a timeline", and the list becomes one (bars 11.5 to 16.5). */
async function computing() {
    const demo = DEMOS.computing;
    const take = await takeOf("computing-1");
    const stage = await openStage({ demo: "computing", outDir: `${OUT}computing/`, startFrame: atBar(11.5) });

    await dragSelection(stage, demo.select, atBar(12.05));
    await pressAiButton(stage, atBar(12.6));

    // The microphone: the shell's side of a dictation is played here (no speech-to-text runs)
    await pressOn(stage, ".ai-input [aria-label='Voice input']", atBar(12.95));
    const id = await posted(stage, "voiceStart");
    await stage.shell("voice_started", { id, maxSeconds: 300 });
    stage.mark("recording");
    const recordingFrom = stage.frame();
    const stopAt = atBar(14);
    const stopButton = await waitForRect(stage, ".ai-stop");
    const toStop = { frames: 30, from: stopAt - 34 };
    while (stage.frame() < stopAt) {
        const elapsed = stage.frame() - recordingFrom;
        if (elapsed % 6 === 0) {
            const level = SPEECH[Math.min(elapsed / 6, SPEECH.length - 1)];
            await stage.shell("voice_level", { id, level, seconds: elapsed / 60 });
        }
        if (stage.frame() === toStop.from) {
            await stage.pointerTo(stopButton.x + stopButton.width / 2, stopButton.y + stopButton.height / 2, toStop.frames);
        } else {
            await stage.tick();
        }
    }
    await stage.press();
    await stage.tick(2);
    await stage.release();
    await posted(stage, "voiceStop");
    await stage.shell("voice_transcribing", { id });
    stage.mark("transcribing");
    await stage.until(atBar(14.4));
    await stage.shell("voice_result", { id, text: demo.request });
    stage.mark("transcribed");

    await send(stage, atBar(14.75));
    await replayTake(stage, take, { drawAt: atBar(15.25), landAt: atBar(15.6) });
    await stage.until(atBar(16.5));
    await rememberResult(stage, "computing", take);
    return stage.finish();
}

/**
 * Demo 3: ask for an architecture diagram, undo it with one Cmd-Z, redo it, then treat it as your
 * own: drag a box, retype a label (bars 21 to 26).
 */
async function architecture() {
    const demo = DEMOS.architecture;
    const take = await takeOf("architecture-1");
    const stage = await openStage({ demo: "architecture", outDir: `${OUT}architecture/`, startFrame: atBar(21) });

    await dragSelection(stage, demo.select, atBar(21.35), 30);
    await pressAiButton(stage, atBar(21.9));
    await stage.until(atBar(22.05));
    stage.mark("typing");
    await type(stage, demo.request, FAST_RHYTHM);
    await send(stage, atBar(22.9));
    await replayTake(stage, take, { drawAt: atBar(23.2), landAt: atBar(23.5) });

    // The menu's Undo and Redo, as Cmd-Z and Shift-Cmd-Z reach the page in the app
    await stage.until(atBar(24));
    stage.mark("undo");
    await stage.shell("edit", { action: "undo" });
    await stage.until(atBar(24.5));
    stage.mark("redo");
    await stage.shell("edit", { action: "redo" });
    await rememberResult(stage, "architecture", take);

    // Drag the CDN box: its arrow follows
    const cdn = await boxOf(stage, take, "cdn");
    await stage.pointerTo(cdn.x + cdn.width / 2, cdn.y + cdn.height / 2, atBar(24.75) - stage.frame());
    stage.mark("drag");
    await stage.press();
    await stage.pointerTo(cdn.x + cdn.width / 2 + 64, cdn.y + cdn.height / 2 - 72, 30, EASE_OUT_CUBIC);
    await stage.release();

    // Double-click a label and retype it
    const queue = await boxOf(stage, take, "queue");
    await stage.pointerTo(queue.x + queue.width / 2, queue.y + queue.height / 2, atBar(25.25) - stage.frame());
    stage.mark("retype");
    await stage.doubleClick();
    await stage.tick(6);
    await stage.page.keyboard.press("ControlOrMeta+a");
    await type(stage, "Redis queue", TYPING_RHYTHM);
    await stage.tick(6);
    await stage.page.keyboard.press("Escape");
    // The page draws the label again one frame after its editor closes: that empty frame is not filmed
    await stage.tick(1, false);
    await stage.until(atBar(26));
    return stage.finish();
}

/**
 * Only the AI's part of a take, from "working" to the result. The asking is done before filming
 * starts, and the canvas is scrolled so the result will land in the middle of the view: the app
 * then leaves the view alone, as it does whenever the user has moved the canvas during a request.
 */
async function landing(name, takeName) {
    const demo = DEMOS[name];
    const take = await takeOf(takeName);
    const stage = await openStage({ demo: name, outDir: `${OUT}${name}-land/`, startFrame: 0 });

    await askUnfilmed(stage, demo);
    const added = await addedBy(name, take);
    const scroll = await stage.scroll();
    const canvas = stage.canvas;
    const offCentreX = added.x + added.width / 2 + scroll.x - (canvas.x + canvas.width / 2);
    const offCentreY = added.y + added.height / 2 + scroll.y - (canvas.y + canvas.height / 2);
    await stage.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    // The wheel's distance is divided by the emulated pixel ratio on its way to the page
    await stage.page.mouse.wheel(offCentreX * stage.pixelRatio, offCentreY * stage.pixelRatio);
    await stage.tick(20, false);
    await stage.page.mouse.move(1380, 860);

    await stage.tick(24);
    await replayTake(stage, take, { drawAt: stage.frame(), landAt: stage.frame() + 40 });
    await stage.tick(100);
    await rememberResult(stage, name, take);
    return stage.finish();
}

/** The astronomy note with its result and the sidebar open, in the light theme and then the dark one. */
async function theme() {
    const demo = DEMOS.astronomy;
    const take = await takeOf("astronomy-1");
    const stage = await openStage({ demo: "astronomy", outDir: `${OUT}theme/`, startFrame: 0, sidebarClosed: false });

    await askUnfilmed(stage, demo);
    for (const call of take.calls) {
        if (DRAWING_TOOLS.has(call.method) && call.ok) {
            await stage.tool(call.method, call.params);
        }
    }
    await stage.shell("ai_result", take.answer);
    // The canvas scrolls the result into view: let that finish before the first picture
    await stage.tick(150, false);
    await stage.page.mouse.move(1200, 300);

    await stage.tick(6);
    stage.remember("status", await stage.rectOf(".statusbar-claude-code"));
    await rememberResult(stage, "astronomy", take);
    stage.mark("dark");
    await stage.shell("set_theme_preference", { preference: "dark" });
    await stage.tick(12);
    return stage.finish();
}

async function takeOf(name) {
    return JSON.parse(await readFile(`${TAKES}${name}.json`, "utf8"));
}

/** The pointer comes over and drags a selection box, starting the drag at `startAt`. */
async function dragSelection(stage, select, startAt, approach = 44) {
    const [fromX, fromY] = stage.onWindow(select.from);
    const [toX, toY] = stage.onWindow(select.to);
    await stage.until(startAt - approach);
    await stage.pointerTo(fromX, fromY, approach - 3);
    await stage.until(startAt);
    await stage.press();
    await stage.pointerTo(toX, toY, 36, EASE_OUT_CUBIC);
    await stage.release();
    stage.mark("selected");
}

/** The pointer presses the AI button beside the selection at `clickAt`: the AI input opens. */
async function pressAiButton(stage, clickAt) {
    await stage.tick(6);
    // The pointer's tip lands a little inside the button, not on its centre
    await pressOn(stage, ".ai-floating-button", clickAt, { x: -3, y: -2 });
    stage.mark("inputOpen");
    await stage.tick(6);
    stage.remember("input", await stage.rectOf(".ai-input"));
}

/** The pointer goes to the middle of what `selector` matches and presses it at `at`. */
async function pressOn(stage, selector, at, offset = { x: 0, y: 0 }) {
    const rect = await waitForRect(stage, selector);
    await stage.pointerTo(rect.x + rect.width / 2 + offset.x, rect.y + rect.height / 2 + offset.y, at - 4 - stage.frame());
    await stage.until(at);
    await stage.press();
    await stage.tick(2);
    await stage.release();
}

/** Films until `selector` is on the page (at most a second) and returns its rectangle. */
async function waitForRect(stage, selector) {
    for (let i = 0; i < 60; i++) {
        if (await stage.page.$(selector)) {
            return stage.rectOf(selector);
        }
        await stage.tick();
    }
    throw new Error(`Nothing matches ${selector} after a second of film time`);
}

/** The pointer drifts away from the input, out of the close-up, and is there by `goneBy`. */
async function pointerLeaves(stage, goneBy) {
    await stage.tick(4);
    await stage.pointerTo(stage.mouse.x + 420, stage.mouse.y + 90, goneBy - stage.frame());
}

async function type(stage, text, rhythm) {
    for (let i = 0; i < text.length; i++) {
        await stage.page.keyboard.type(text[i]);
        // A little slower after a space
        await stage.tick(rhythm[i % rhythm.length] + (text[i] === " " ? 2 : 0));
    }
}

/** Return at `at`: the page takes its screenshot and posts aiSend, which opens the request the tools need. */
async function send(stage, at) {
    await stage.until(at);
    stage.mark("sent");
    await stage.page.keyboard.press("Enter");
    await posted(stage, "aiSend");
}

/** Films until the page has posted a message of this type (at most 2 s) and returns its id, if it has one. */
async function posted(stage, type) {
    const find = () => stage.harness.messages.findLast((message) => message.type === type);
    const before = stage.harness.messages.filter((message) => message.type === type).length;
    const isNew = () => stage.harness.messages.filter((message) => message.type === type).length > before || find();
    for (let i = 0; i < 120 && !isNew(); i++) {
        await stage.tick();
    }
    const message = find();
    if (!message) {
        throw new Error(`The page did not post ${type} within 2 s of film time`);
    }
    return message.id;
}

/** Selects, opens the AI input, types and sends, all before the shot's first picture. */
async function askUnfilmed(stage, demo) {
    const { page } = stage;
    const [fromX, fromY] = stage.onWindow(demo.select.from);
    const [toX, toY] = stage.onWindow(demo.select.to);
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    // One move per frame: the canvas handles the first pointer move of a frame and drops the rest
    for (let step = 1; step <= 8; step++) {
        await page.mouse.move(fromX + ((toX - fromX) * step) / 8, fromY + ((toY - fromY) * step) / 8);
        await stage.tick(1, false);
    }
    await page.mouse.up();
    await stage.tick(10, false);
    await page.click(".ai-floating-button");
    await stage.tick(20, false);
    await page.keyboard.type(demo.request);
    await page.keyboard.press("Enter");
    for (let i = 0; i < 240 && !stage.harness.messages.some((message) => message.type === "aiSend"); i++) {
        await stage.tick(1, false);
    }
    // Out of the picture: the pointer plays no part in these shots
    await page.mouse.move(1380, 860);
    stage.mouse.x = 1380;
    stage.mouse.y = 860;
    await stage.tick(30, false);
}

/** The AI's part of a recorded take: its drawing calls at `drawAt`, its answer at `landAt`. */
async function replayTake(stage, take, { drawAt, landAt }) {
    await stage.until(drawAt);
    stage.mark("drawing");
    for (const call of take.calls) {
        if (DRAWING_TOOLS.has(call.method) && call.ok) {
            await stage.tool(call.method, call.params);
            await stage.tick(8);
        }
    }
    await stage.until(landAt);
    stage.mark("landed");
    await stage.shell("ai_result", take.answer);
}

/** Where the take's result is in the window now, for the camera. */
async function rememberResult(stage, demoName, take) {
    const added = await addedBy(demoName, take);
    const scroll = await stage.scroll();
    stage.remember("result", { x: added.x + scroll.x, y: added.y + scroll.y, width: added.width, height: added.height });
}

/** The box around everything the AI added in a take, in scene coordinates. */
async function addedBy(demoName, take) {
    const before = new Set((await sceneOf(demoName)).elements.map((element) => element.id));
    const added = take.finalScene.elements.filter((element) => !before.has(element.id) && !element.isDeleted);
    const left = Math.min(...added.map((element) => element.x));
    const top = Math.min(...added.map((element) => element.y));
    const right = Math.max(...added.map((element) => element.x + element.width));
    const bottom = Math.max(...added.map((element) => element.y + element.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
}

/** One of the take's boxes, by the id the AI gave it, where it is in the window now. */
async function boxOf(stage, take, id) {
    const box = take.finalScene.elements.find((element) => element.id === id);
    const scroll = await stage.scroll();
    return { x: box.x + scroll.x, y: box.y + scroll.y, width: box.width, height: box.height };
}
