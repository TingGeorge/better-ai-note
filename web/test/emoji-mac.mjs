// Emoji on the canvas stay sharp when zoomed in (macOS CI only: it clicks the real app's menus;
// needs a note open in Invic, see the header of ui-mac.test.mjs for how to open one).
// WebKit draws a colour emoji from the bitmap that fits the font size before the canvas is
// scaled, so a zoomed-in emoji came out blurry while the letters next to it were sharp.
// Opens a note holding a text with an emoji, zooms onto it and takes a screenshot
// (emoji-zoom.png) to look at: nothing measures the sharpness. Then opens the first note again.
//   INVIC_HOME=… EXCALIDRAW_APP_PATH=…/Invic.app node test/emoji-mac.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const HOME = process.env.INVIC_HOME;
const APP = process.env.EXCALIDRAW_APP_PATH;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function bridge(method, params = {}) {
    return new Promise((resolve, reject) => {
        const sock = connect(join(HOME, "bridge.sock"), () =>
            sock.write(`${JSON.stringify({ id: 1, method, params })}\n`),
        );
        let buf = "";
        sock.on("data", (d) => {
            buf += d;
            if (!buf.includes("\n")) {
                return;
            }
            sock.end();
            const reply = JSON.parse(buf);
            reply.ok ? resolve(reply.result) : reject(new Error(reply.error));
        });
        sock.on("error", reject);
    });
}

/** Opens a note folder in the app, as Finder does, and waits until its drawing shows. */
async function openNote(folder, elementCount) {
    execFileSync("open", ["-a", APP, folder]);
    const drawing = `/${basename(folder)}.excalidraw`;
    for (let i = 0; i < 100; i++) {
        const isShown = (await bridge("window_info")).files[0]?.endsWith(drawing);
        if (isShown && (await bridge("status")).elementCount === elementCount) {
            return;
        }
        await sleep(100);
    }
    throw new Error(`${folder} did not open with ${elementCount} elements`);
}

// The canvas tools (add_elements, …) only work during an AI request, so the text comes in a note
// of its own, written as a file the way the app saves one.
const firstNote = dirname((await bridge("window_info")).files[0]);
const firstCount = (await bridge("status")).elementCount;
const emojiNote = join(process.env.RUNNER_TEMP ?? tmpdir(), "notes", "emoji-check");
mkdirSync(emojiNote, { recursive: true });
const text = "🔒 private repo 🙂";
const element = {
    id: "emoji-check",
    type: "text",
    x: 0,
    y: 0,
    width: 190,
    height: 25,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: [],
    updated: 1,
    link: null,
    locked: false,
    text,
    originalText: text,
    fontSize: 20,
    fontFamily: 5,
    lineHeight: 1.25,
    autoResize: true,
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
};
const scene = {
    type: "excalidraw",
    version: 2,
    source: "emoji-mac.mjs",
    elements: [element],
    appState: {},
    files: {},
};
writeFileSync(join(emojiNote, "emoji-check.excalidraw"), JSON.stringify(scene));
await openNote(emojiNote, 1);

execFileSync("osascript", ["-e", 'tell application "Invic" to activate']);
await sleep(1000);
await bridge("zoom_to_fit", { element_ids: ["emoji-check"] }); // centred, at 100% at most
// View › Zoom In until the canvas is scaled 4× or more, like the 268% that showed it
const zoomIn =
    'tell application "System Events" to tell process "Invic" to click menu item "Zoom In" of menu "View" of menu bar item "View" of menu bar 1';
for (let i = 0; i < 60 && (await bridge("diagnostics")).zoom < 4; i++) {
    execFileSync("osascript", ["-e", zoomIn]);
    await sleep(100);
}
await sleep(1500);
const zoom = (await bridge("diagnostics")).zoom;
console.log("zoom", zoom);
if (zoom < 4) {
    throw new Error(`could not zoom in (zoom ${zoom})`);
}
if (process.env.RUNNER_TEMP) {
    execFileSync("screencapture", ["-x", join(process.env.RUNNER_TEMP, "emoji-zoom.png")]);
}

// Leave the app as the next steps expect it
await openNote(firstNote, firstCount);
