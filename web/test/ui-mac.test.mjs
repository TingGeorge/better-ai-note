// Clicks the real Mac app with real mouse events (macOS CI only: it sends keys and clicks to the
// frontmost app): the title bar (40 pt, Figma "App / Title bar") sits on the design's grid, the
// tools under it work, the Library button opens the library, and the empty parts of the
// title bar row drag the window.
// Needs a note open in the app, with a few shapes on its canvas: write a note folder whose
// drawing (`<folder>/<folder name>.excalidraw`) has some elements, then `open -a …/Invic.app
// <folder>`. The bridge's canvas tools (add_elements, get_scene, …) only work during an AI
// request (web/src/draft.ts), so the shapes must be in the file and the tests edit with the Edit
// menu; status, diagnostics, window_info and zoom_to_fit work at any time.
//   INVIC_HOME=… EXCALIDRAW_APP_PATH=…/Invic.app node --test test/ui-mac.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOME = process.env.INVIC_HOME;
const APP = process.env.EXCALIDRAW_APP_PATH;
const MOUSE = fileURLToPath(new URL("./mouse.swift", import.meta.url));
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

const mouse = (...args) =>
    execFileSync("swift", [MOUSE, ...args.map(String)], { stdio: "inherit" });
const osa = (script) => execFileSync("osascript", ["-e", script]).toString().trim();
const inApp = (script) =>
    osa(`tell application "System Events" to tell process "Invic"\n${script}\nend tell`);
const menuItem = (menu, item) =>
    `menu item "${item}" of menu "${menu}" of menu bar item "${menu}" of menu bar 1`;
/** Opens a menu of the menu bar (so it's validated), reads it, closes it. */
function readMenu(menu, what) {
    inApp(`click menu bar item "${menu}" of menu bar 1`);
    try {
        return inApp(what);
    } finally {
        osa('tell application "System Events" to key code 53');
    }
}
const clickMenu = (menu, item) => inApp(`click ${menuItem(menu, item)}`);
const shot = (name) =>
    process.env.RUNNER_TEMP &&
    execFileSync("screencapture", ["-x", join(process.env.RUNNER_TEMP, `${name}.png`)]);
const count = async () => (await bridge("status")).elementCount;
async function waitUntil(fn, ms, what) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await fn()) {
            return;
        }
        await sleep(100);
    }
    assert.fail(`timed out: ${what}`);
}
const centre = (win, r) => [win.x + r.x + r.width / 2, win.y + r.y + r.height / 2];

test("title bar row of the drawing window", {
    skip: !(HOME && APP) && "needs the Mac app",
}, async (t) => {
    execFileSync("open", ["-a", APP]); // bring it to the front
    await sleep(1500);
    const win = await bridge("window_info");
    const d = await bridge("diagnostics");
    assert.ok(win.visible, "drawing window is showing");
    assert.equal(win.visibleWindows, 1, "the start screen is not showing next to the drawing");
    for (const k of ["toolbar", "rectangleTool", "menu", "library"]) {
        assert.ok(d.rects[k], `${k} is on screen`);
    }
    console.log("window", win, "toolbar", d.rects.toolbar);

    await t.test("the title bar and the canvas's top row are on Figma's grid", () => {
        const near = (a, b, what) =>
            assert.ok(Math.abs(a - b) <= 1, `${what}: ${a}, expected ${b}`);
        // the title bar: traffic lights, sidebar toggle 14 pt after them, gear 10 pt from the right
        near(win.trafficLights[0][0], 14, "traffic lights from the left edge");
        near(
            d.rects.sidebarToggle.x - win.trafficLightsEnd,
            14,
            "gap traffic lights → sidebar toggle",
        );
        near(d.rects.sidebarToggle.y, 6, "sidebar toggle top (28 pt, centred in the 40 pt row)");
        near(d.rects.settings.y, 6, "gear top");
        near(
            win.width - (d.rects.settings.x + d.rects.settings.width),
            10,
            "gear from the right edge",
        );
        // under it, the canvas's controls: 36 pt tall, 12 pt under the title bar, 16 pt from the edges
        for (const k of ["toolbar", "actions"]) {
            near(d.rects[k].y, 52, `${k} top`);
            near(d.rects[k].height, 36, `${k} height`);
        }
        near(d.rects.menu.y, 54, "menu button top (a 32 pt button in its 36 pt island)");
        near(d.rects.menu.height, 32, "menu button height");
        near(
            win.width - (d.rects.actions.x + d.rects.actions.width),
            16,
            "Library from the right edge",
        );
    });

    await t.test("clicking a tool in that row selects it", async () => {
        mouse("click", ...centre(win, d.rects.rectangleTool));
        await sleep(500);
        assert.equal((await bridge("diagnostics")).activeTool, "rectangle");
    });

    await t.test("the Library button opens the library; its × closes it", async () => {
        mouse("click", ...centre(win, d.rects.library));
        await sleep(700);
        const open = await bridge("diagnostics");
        assert.equal(open.sidebarOpen, true);
        assert.ok(open.rects.sidebarClose, "close button on screen");
        mouse("click", ...centre(win, open.rects.sidebarClose));
        await sleep(700);
        assert.equal((await bridge("diagnostics")).sidebarOpen, false);
    });

    await t.test("the empty part of the title bar row drags the window", async () => {
        // between the sidebar toggle and the title
        const x =
            win.x + (d.rects.sidebarToggle.x + d.rects.sidebarToggle.width + d.rects.title.x) / 2;
        const y = win.y + 20;

        // Small enough that the window stays on the runner's 1024 × 768 screen and above the
        // Dock: macOS holds a dragged window back at the screen's edge (a drag of (120, 60) from
        // here moved it only (84, 60), on both runners)
        mouse("drag", x, y, x + 30, y + 50);
        await sleep(700);
        const moved = await bridge("window_info");
        assert.ok(
            Math.abs(moved.x - win.x - 30) <= 6 && Math.abs(moved.y - win.y - 50) <= 6,
            `window moved to ${moved.x},${moved.y} from ${win.x},${win.y}`,
        );
        inApp(`set position of front window to {${win.x}, ${win.y}}`); // back for the screenshots
        await sleep(500);
    });

    await t.test("Edit menu works on the canvas (H3)", async () => {
        const n = await count();
        assert.ok(n > 0, "the open note has shapes (see the header)");
        clickMenu("Edit", "Select All");
        await sleep(500);
        const enabled = readMenu(
            "Edit",
            `get {name of menu item 1, enabled of menu item "Copy", enabled of menu item "Undo"} of menu "Edit" of menu bar item "Edit" of menu bar 1`,
        );
        console.log("Edit menu (undo title, copy enabled, undo enabled):", enabled);
        assert.match(
            enabled,
            /^Undo, true, /,
            "the first item says just “Undo”, and Copy is enabled with a selection",
        );
        clickMenu("Edit", "Copy");
        await sleep(500);
        assert.match(
            execFileSync("pbpaste").toString(),
            /excalidraw\/clipboard/,
            "Copy put the shapes on the system pasteboard",
        );
        clickMenu("Edit", "Paste");
        await waitUntil(async () => (await count()) === 2 * n, 4000, "menu Paste added one copy");
        osa('tell application "System Events" to keystroke "v" using command down');
        await waitUntil(async () => (await count()) === 3 * n, 4000, "⌘V added one more copy");
        await sleep(800);
        assert.equal(await count(), 3 * n, "⌘V pasted exactly once");
        shot("edit-pasted");
        clickMenu("Edit", "Undo");
        await waitUntil(
            async () => (await count()) === 2 * n,
            4000,
            "menu Undo removed the last paste",
        );
        clickMenu("Edit", "Undo");
        await waitUntil(
            async () => (await count()) === n,
            4000,
            "menu Undo removed the first paste",
        );
    });

    await t.test("File > Export Image… opens the export dialog (M10, L2)", async () => {
        clickMenu("File", "Export Image…");
        await waitUntil(
            async () => (await bridge("diagnostics")).openDialog === "imageExport",
            4000,
            "export dialog",
        );
        const d = await bridge("diagnostics");
        const noteFolder = basename(dirname(win.files[0]));
        assert.equal(d.exportName, noteFolder, "exports are named after the note folder");
        assert.match(d.dialogText, /Dark mode/, "WebKit gets the Dark mode switch too (L4)");
        shot("export-dialog");
        osa('tell application "System Events" to key code 53');
        await waitUntil(
            async () => (await bridge("diagnostics")).openDialog === null,
            4000,
            "export dialog closed",
        );
    });

    /** All three traffic lights stay centred in the 40 pt row, 14 pt from the left, evenly
     * spaced and not clipped (H2, M5). */
    async function assertLightsInRow(what) {
        for (const delay of [0, 150, 400, 1000]) {
            await sleep(delay);
            const w = await bridge("window_info");
            const lights = w.trafficLights;
            const detail = `${what}: ${JSON.stringify(lights)}\n${w.trafficLightViews}`;
            assert.equal(lights.length, 3, detail);
            assert.ok(
                Math.abs(lights[0][0] - 14) <= 1,
                `close button not 14 pt from the left — ${detail}`,
            );
            const spacing = lights[1][0] - lights[0][0];
            assert.ok(
                Math.abs(lights[2][0] - lights[1][0] - spacing) <= 1 && spacing > 10,
                `uneven spacing — ${detail}`,
            );
            for (const [i, [, middle, shown]] of lights.entries()) {
                assert.ok(
                    Math.abs(middle - 20) <= 1,
                    `button ${i} centred at ${middle} — ${detail}`,
                );
                assert.ok(shown > 0.99, `button ${i} clipped (${shown}) — ${detail}`);
            }
        }
    }

    await t.test(
        "traffic lights stay put while editing and saving (bug: green button jumps)",
        async () => {
            console.log(`traffic light views:\n${(await bridge("window_info")).trafficLightViews}`);
            await assertLightsInRow("start");

            // The edit: one more copy of the shapes, through the Edit menu (subtest 5 checks it)
            const before = await count();
            clickMenu("Edit", "Select All");
            await sleep(500);
            clickMenu("Edit", "Copy");
            await sleep(500);
            clickMenu("Edit", "Paste");
            await waitUntil(
                async () => {
                    const status = await bridge("status");
                    return status.dirty && status.elementCount === 2 * before;
                },
                4000,
                "drawing edited",
            );
            await assertLightsInRow("edited");

            // Autosave may save before ⌘S does (2 s after the edit), so this does not tell which
            // of the two saved it
            osa('tell application "System Events" to keystroke "s" using command down');
            await waitUntil(
                async () => !(await bridge("status")).dirty,
                4000,
                "saved (by ⌘S or autosave)",
            );
            await assertLightsInRow("saved");
            clickMenu("Edit", "Select All"); // the properties panel appears
            await assertLightsInRow("shapes selected");
            osa('tell application "System Events" to key code 53');
            await assertLightsInRow("selection cleared");
        },
    );

    await t.test("traffic lights stay put: dark mode, light mode, resizing (H2, M5)", async () => {
        await assertLightsInRow("start");
        const chooseTheme = (choice) =>
            inApp(
                `click menu item "${choice}" of menu "Theme" of menu item "Theme" of menu "View" of menu bar item "View" of menu bar 1`,
            );
        chooseTheme("Dark");
        await waitUntil(
            async () => (await bridge("window_info")).appearance === "dark",
            4000,
            "dark window",
        );
        await assertLightsInRow("dark mode");
        shot("canvas-dark");
        chooseTheme("Light");
        await waitUntil(
            async () => (await bridge("window_info")).appearance === "light",
            4000,
            "light window",
        );
        await assertLightsInRow("light mode");
        chooseTheme("System"); // as it was: the runner's macOS is light
        const before = await bridge("window_info");
        inApp(`set size of front window to {1100, 720}`);
        await assertLightsInRow("resized");
        inApp(`set size of front window to {700, 400}`);
        await sleep(500);
        const small = await bridge("window_info");
        assert.ok(
            small.width >= 960 && small.height >= 600,
            `minimum size ${small.width}×${small.height} (M1)`,
        );
        await assertLightsInRow("smallest size");
        shot("canvas-small");
        inApp(`set size of front window to {${before.width}, ${before.height}}`);
        await sleep(500);
    });

    // Settings is a panel in the page, not a window. The accessibility tree doesn't show it; the
    // bridge's diagnostics say when it is open. Besides that, it is checked by what it does:
    // Export Image… does not open behind it, and ⌘W closes it rather than the note.
    await t.test(
        "Settings… opens the settings panel; ⌘W closes it, not the note (L2)",
        async () => {
            clickMenu("Invic", "Settings…");
            await waitUntil(
                async () => (await bridge("diagnostics")).settingsOpen,
                10000,
                "the settings panel opens",
            );
            shot("settings");
            clickMenu("File", "Export Image…");
            await sleep(1000);
            assert.equal(
                (await bridge("diagnostics")).openDialog,
                null,
                "the export dialog stays shut while the Settings panel is up",
            );

            osa('tell application "System Events" to keystroke "w" using command down');
            await waitUntil(
                async () => !(await bridge("diagnostics")).settingsOpen,
                10000,
                "the settings panel closes",
            );
            const after = await bridge("window_info");
            assert.ok(after.visible, "⌘W left the window showing");
            assert.deepEqual(after.files, win.files, "⌘W left the note open");

            clickMenu("File", "Export Image…");
            await waitUntil(
                async () => (await bridge("diagnostics")).openDialog === "imageExport",
                4000,
                "the export dialog opens once the panel is closed",
            );
            osa('tell application "System Events" to key code 53');
            await waitUntil(
                async () => (await bridge("diagnostics")).openDialog === null,
                4000,
                "export dialog closed",
            );
        },
    );
});
