// What the real app costs (macOS CI only; it moves the mouse over the frontmost app, with a note
// open in Invic: see the header of ui-mac.test.mjs for how to open one; run after it): CPU time of
// the app and its WebKit processes while nobody touches it, while the mouse just moves over
// the canvas, while panning, on a small and on a big drawing; and whether the app keeps
// putting the traffic lights back. Prints a report; it doesn't fail the build.
// The big drawing is a note of its own, opened in the app and left again at the end.
//   INVIC_HOME=… EXCALIDRAW_APP_PATH=…/Invic.app node test/energy-mac.mjs
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const HOME = process.env.INVIC_HOME;
const APP = process.env.EXCALIDRAW_APP_PATH;
const SECONDS = Number(process.env.SAMPLE_SECONDS ?? 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
const osa = (script) => execFileSync("osascript", ["-e", script]).toString().trim();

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

// Compiled once, so starting it doesn't count as part of a sample.
const MOUSE = join(process.env.RUNNER_TEMP ?? tmpdir(), "mouse-bin");
execFileSync(
    "swiftc",
    ["-O", fileURLToPath(new URL("./mouse.swift", import.meta.url)), "-o", MOUSE],
    { stdio: "inherit" },
);

/** CPU seconds so far of the app and every WebKit helper process, by pid. */
async function cpuTimes() {
    const out = {};
    for (const line of (await run("ps", ["-A", "-o", "pid=,time=,comm="])).stdout.split("\n")) {
        const m = line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);
        if (!m || !/Invic|WebKit/.test(m[3])) {
            continue;
        }
        const [min, sec] = m[2].split(":");
        out[m[1]] = { name: m[3].split("/").pop(), cpu: Number(min) * 60 + Number(sec) };
    }
    return out;
}

let powermetrics = true;
/** Activity Monitor's "Energy Impact" per process over the sample, when powermetrics works here. */
async function energyImpact(ms) {
    if (!powermetrics) {
        return sleep(ms).then(() => null);
    }
    try {
        const { stdout } = await run(
            "sudo",
            [
                "-n",
                "powermetrics",
                "--samplers",
                "tasks",
                "--show-process-energy",
                "-i",
                String(ms),
                "-n",
                "1",
            ],
            { maxBuffer: 1 << 24 },
        );
        const lines = stdout.split("\n");
        const header = lines.find((l) => /^Name\s+ID/.test(l));
        return [header, ...lines.filter((l) => /Invic|WebKit|^ALL_TASKS/.test(l))].filter(Boolean);
    } catch (e) {
        console.log(`  (powermetrics not available: ${String(e.message).split("\n")[0]})`);
        powermetrics = false;
        return null;
    }
}

async function measure(label, action) {
    const win0 = await bridge("window_info");
    const t0 = await cpuTimes();
    const [energy] = await Promise.all([energyImpact(SECONDS * 1000), action?.(SECONDS)]);
    const t1 = await cpuTimes();
    const win1 = await bridge("window_info");
    console.log(`\n=== ${label} (${SECONDS} s)`);
    let total = 0;
    for (const [pid, p] of Object.entries(t1)) {
        const used = p.cpu - (t0[pid]?.cpu ?? p.cpu);
        total += used;
        console.log(
            `  ${p.name.padEnd(32)} ${(used * 1000).toFixed(0).padStart(6)} ms CPU (${((used / SECONDS) * 100).toFixed(1)}% of a core)`,
        );
    }
    console.log(
        `  ${"all together".padEnd(32)} ${(total * 1000).toFixed(0).padStart(6)} ms CPU (${((total / SECONDS) * 100).toFixed(1)}% of a core)`,
    );
    console.log(
        `  traffic lights: ${win1.trafficLightPasses - win0.trafficLightPasses} passes, ` +
            `${win1.trafficLightMoves - win0.trafficLightMoves} moves`,
    );
    if (energy) {
        console.log(energy.map((l) => `  | ${l}`).join("\n"));
    }
}

const mouse = (...args) => run(MOUSE, args.map(String));

osa('tell application "Invic" to activate');
await sleep(1500);
const win = await bridge("window_info");
// the middle of the canvas, below the title bar row, in screen points
const x1 = win.x + win.width * 0.3,
    x2 = win.x + win.width * 0.7;
const y1 = win.y + win.height * 0.35,
    y2 = win.y + win.height * 0.75;
const hover = (s) => mouse("hover", x1, y1, x2, y2, s);
const scroll = (s) => mouse("scroll", (x1 + x2) / 2, (y1 + y2) / 2, s);
const rest = () => mouse("click", win.x + win.width / 2, win.y + 26).then(() => sleep(3000)); // key window, nothing selected

async function scenarios(what) {
    await rest();
    await measure(`${what}: idle, mouse resting on the canvas`);
    await measure(`${what}: mouse moving over the canvas (no buttons)`, hover);
    await sleep(2000);
    await measure(`${what}: idle again after moving the mouse`);
    await measure(`${what}: panning with two fingers`, scroll);
    await sleep(2000);
    await bridge("zoom_to_fit");
    await sleep(1000);
}

console.log(
    "elements:",
    (await bridge("status")).elementCount,
    "window",
    win.width,
    "×",
    win.height,
);
await scenarios("small drawing");

/** Opens a note folder in the app, as Finder does, and waits until its drawing shows. */
async function openNote(folder, elementCount) {
    execFileSync("open", ["-a", APP, folder]);
    const drawing = `/${basename(folder)}.excalidraw`;
    for (let i = 0; i < 200; i++) {
        const isShown = (await bridge("window_info")).files[0]?.endsWith(drawing);
        if (isShown && (await bridge("status")).elementCount === elementCount) {
            return;
        }
        await sleep(100);
    }
    throw new Error(`${folder} did not open with ${elementCount} elements`);
}

/** The fields every element of a saved drawing has, besides its own. */
const saved = (fields) => ({
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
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
    ...fields,
});

// A big drawing: 1000 elements, 400 shapes with labels, arrows and wavy lines. The canvas tools
// only work during an AI request, so it is a note of its own, written as a file.
const elements = [];
for (let i = 0; i < 400; i++) {
    const x = (i % 25) * 160;
    const y = Math.floor(i / 25) * 120;
    const text = `node ${i}`;
    elements.push(
        saved({
            id: `energy-${i}`,
            type: ["rectangle", "ellipse", "diamond"][i % 3],
            x,
            y,
            width: 120,
            height: 70,
            boundElements: [{ type: "text", id: `energy-${i}-label` }],
        }),
        saved({
            id: `energy-${i}-label`,
            type: "text",
            x: x + 30,
            y: y + 22.5,
            width: 60,
            height: 25,
            text,
            originalText: text,
            fontSize: 20,
            fontFamily: 5,
            lineHeight: 1.25,
            autoResize: true,
            textAlign: "center",
            verticalAlign: "middle",
            containerId: `energy-${i}`,
        }),
    );
}
const line = (fields) =>
    saved({ lastCommittedPoint: null, startBinding: null, endBinding: null, ...fields });
for (let i = 0; i < 150; i++) {
    elements.push(
        line({
            id: `energy-arrow-${i}`,
            type: "arrow",
            x: (i % 25) * 160 + 120,
            y: Math.floor(i / 25) * 120 + 35,
            width: 40,
            height: 0,
            points: [
                [0, 0],
                [40, 0],
            ],
            startArrowhead: null,
            endArrowhead: "arrow",
        }),
    );
}
for (let i = 0; i < 50; i++) {
    const points = Array.from({ length: 40 }, (_, k) => [k * 3, Math.sin(k / 4) * 20]);
    elements.push(
        line({
            id: `energy-line-${i}`,
            type: "line",
            x: (i % 10) * 150,
            y: 2000 + Math.floor(i / 10) * 80,
            width: 117,
            height: 40,
            points,
            startArrowhead: null,
            endArrowhead: null,
        }),
    );
}
const firstNote = dirname(win.files[0]);
const firstCount = (await bridge("status")).elementCount;
const bigNote = join(process.env.RUNNER_TEMP ?? tmpdir(), "notes", "energy-big");
mkdirSync(bigNote, { recursive: true });
const scene = { type: "excalidraw", version: 2, source: "energy-mac.mjs", elements, appState: {} };
writeFileSync(join(bigNote, "energy-big.excalidraw"), JSON.stringify({ ...scene, files: {} }));
await openNote(bigNote, elements.length);
await sleep(2000);
console.log("\nelements:", (await bridge("status")).elementCount);
await scenarios("big drawing");

osa('tell application "Finder" to activate');
await sleep(2000);
await measure("big drawing: window behind Finder, idle");
await measure("big drawing: behind Finder, mouse moving over where the canvas shows", hover);
osa('tell application "Invic" to activate');

// Leave the app as the next steps expect it
await openNote(firstNote, firstCount);
await sleep(1000);
console.log("\nelements:", (await bridge("status")).elementCount);
