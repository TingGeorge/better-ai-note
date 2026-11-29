// End-to-end tests of the bridge operations in the real built page.
// Run: bun run build && bun run test
import assert from "node:assert/strict";
import { test } from "node:test";
import { callAsApp } from "./fake-app.mjs";
import { NOTE_OPEN, settled, startHarness, waitFor } from "./harness.mjs";

const ok = (res) => {
    assert.equal(res.ok, true, `bridge error: ${res.error}`);
    return res.result;
};

test("interface language is always English", async (t) => {
    const h = await startHarness({
        init: () => {
            window.__NATIVE_LANG__ = "zh-Hant-TW";
            Object.defineProperty(navigator, "languages", { get: () => ["zh-Hant-TW"] });
        },
    });
    t.after(() => h.close());

    await h.page.click(".ai-button");
    await waitFor(
        () => h.page.evaluate(() => !!document.querySelector(".ai-input")),
        3000,
        "AI input",
    );

    assert.equal(await h.page.evaluate(() => document.documentElement.lang), "en");
    assert.equal(
        await h.page.evaluate(() => document.querySelector(".ai-input textarea").placeholder),
        "Ask AI…",
    );
});

test("bridge operations", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());

    await t.test("ready and empty", async () => {
        const scene = ok(await callAsApp(h, "get_scene"));
        assert.equal(scene.elementCount, 0);
        assert.equal(scene.bounds, null);
    });

    await t.test("add shapes, labels and arrows by id", async () => {
        const res = ok(
            await callAsApp(h, "add_elements", {
                elements: [
                    {
                        type: "rectangle",
                        id: "a",
                        x: 0,
                        y: 0,
                        width: 200,
                        height: 80,
                        label: { text: "Start" },
                        backgroundColor: "#a5d8ff",
                    },
                    {
                        type: "ellipse",
                        id: "b",
                        x: 400,
                        y: 0,
                        width: 160,
                        height: 100,
                        label: { text: "End" },
                    },
                    {
                        type: "arrow",
                        id: "ab",
                        start: { id: "a" },
                        end: { id: "b" },
                        label: { text: "go" },
                    },
                    { type: "text", id: "note", x: 0, y: 200, text: "hello 你好" },
                ],
            }),
        );
        assert.deepEqual(res.created.map((e) => e.id).sort(), ["a", "ab", "b", "note"]);
        const scene = ok(await callAsApp(h, "get_scene"));
        const byId = Object.fromEntries(scene.elements.map((e) => [e.id, e]));
        assert.equal(byId.a.label.text, "Start");
        assert.equal(byId.b.label.text, "End");
        assert.equal(byId.ab.label.text, "go");
        assert.deepEqual(byId.ab.start, { id: "a" });
        assert.deepEqual(byId.ab.end, { id: "b" });
        assert.deepEqual(byId.a.arrowIds, ["ab"]);
        assert.deepEqual(byId.b.arrowIds, ["ab"]);
        // routed from the right edge of a to the left edge of b
        assert.ok(byId.ab.x > 200 && byId.ab.x < 215, `arrow starts at ${byId.ab.x}`);
        assert.ok(byId.ab.x + byId.ab.points[1][0] < 400, "arrow ends before b");
        assert.equal(byId.note.text, "hello 你好");
        assert.equal(scene.elementCount, 4); // bound labels are folded into their containers
    });

    await t.test("arrow to an element from an earlier call", async () => {
        ok(
            await callAsApp(h, "add_elements", {
                elements: [
                    {
                        type: "diamond",
                        id: "c",
                        x: 400,
                        y: 250,
                        width: 160,
                        height: 120,
                        label: { text: "Check?" },
                    },
                    { type: "arrow", id: "bc", start: { id: "b" }, end: { id: "c" } },
                ],
            }),
        );
        const byId = Object.fromEntries(
            ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]),
        );
        assert.deepEqual(byId.bc.start, { id: "b" });
        assert.deepEqual(byId.b.arrowIds.sort(), ["ab", "bc"]);
    });

    await t.test("rejects bad input", async () => {
        const dup = await callAsApp(h, "add_elements", {
            elements: [{ type: "rectangle", id: "a", x: 0, y: 0 }],
        });
        assert.equal(dup.ok, false);
        assert.match(dup.error, /already used/);
        const missing = await callAsApp(h, "add_elements", {
            elements: [{ type: "arrow", start: { id: "nope" }, end: { id: "a" } }],
        });
        assert.equal(missing.ok, false);
        assert.match(missing.error, /unknown element "nope"/);
        const unknown = await h.call("does_not_exist");
        assert.match(unknown.error, /unknown method/);
        assert.equal(
            ok(await callAsApp(h, "get_scene")).elementCount,
            6,
            "failed calls change nothing",
        );
    });

    await t.test("update: move a shape, arrows and label follow; change label text", async () => {
        const before = Object.fromEntries(
            ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]),
        );
        ok(
            await callAsApp(h, "update_elements", {
                updates: [
                    { id: "a", x: 0, y: 300 },
                    { id: "b", label: "Finish line", backgroundColor: "#ffc9c9" },
                ],
            }),
        );
        const after = Object.fromEntries(
            ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]),
        );
        assert.equal(after.a.y, 300);
        assert.notDeepEqual(after.ab.points, before.ab.points, "arrow re-routed");
        assert.ok(after.ab.y > before.ab.y, "arrow start moved down with a");
        assert.equal(after.b.label.text, "Finish line");
        assert.equal(after.b.backgroundColor, "#ffc9c9");
        const json = JSON.parse(ok(await h.call("get_scene_json")).json);
        const rect = json.elements.find((e) => e.id === "a");
        const text = json.elements.find((e) => e.containerId === "a");
        assert.ok(
            text.y > rect.y && text.y + text.height < rect.y + rect.height,
            "label is inside the moved rectangle",
        );
        const bLabel = json.elements.find((e) => e.containerId === "b");
        assert.equal(bLabel.originalText, "Finish line");
    });

    await t.test("mermaid", async () => {
        const before = ok(await callAsApp(h, "get_scene"));
        const res = ok(
            await callAsApp(h, "add_mermaid", {
                definition:
                    "flowchart LR\n  A[Plan] --> B{Works?}\n  B -->|yes| C[Ship]\n  B -->|no| A",
            }),
        );
        assert.ok(res.created.length >= 5, `created ${res.created.length}`);
        assert.ok(
            res.bounds.x > before.bounds.x + before.bounds.width,
            "placed right of existing content",
        );
        const labels = ok(await callAsApp(h, "get_scene"))
            .elements.map((e) => e.label?.text)
            .filter(Boolean);
        for (const l of ["Plan", "Works?", "Ship"]) {
            assert.ok(labels.includes(l), `missing ${l}`);
        }
        const bad = await callAsApp(h, "add_mermaid", { definition: "flowchart LR\n A --> " });
        assert.equal(bad.ok, false);
    });

    await t.test("export png and svg", async () => {
        const png = ok(await callAsApp(h, "export_image", { format: "png", scale: 2 }));
        assert.equal(png.mimeType, "image/png");
        const bytes = Buffer.from(png.base64, "base64");
        assert.equal(bytes.subarray(1, 4).toString(), "PNG");
        assert.equal(bytes.readUInt32BE(16), png.width);
        assert.ok(png.width > 500, `width ${png.width}`);
        const svg = ok(await callAsApp(h, "export_image", { format: "svg", element_ids: ["a"] }));
        assert.match(svg.text, /^<svg/);
        assert.match(svg.text, /Start/);
        assert.match(svg.text, /@font-face/, "fonts are embedded in the SVG");
        const empty = await callAsApp(h, "export_image", { element_ids: ["zzz"] });
        assert.equal(empty.ok, false);
    });

    await t.test("delete unbinds arrows", async () => {
        ok(await callAsApp(h, "delete_elements", { ids: ["c"] }));
        const byId = Object.fromEntries(
            ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]),
        );
        assert.equal(byId.c, undefined);
        assert.equal(byId.bc.end, undefined);
        assert.deepEqual(byId.bc.start, { id: "b" });
    });

    await t.test("dirty tracking and save/load round trip", async () => {
        await waitFor(
            () => h.messages.some((m) => m.type === "dirty" && m.value === true),
            3000,
            "dirty=true",
        );
        ok(await h.call("mark_saved"));
        assert.equal(h.messages.filter((m) => m.type === "dirty").at(-1).value, false);
        const json = ok(await h.call("get_scene_json")).json;
        const count = ok(await callAsApp(h, "get_scene")).elementCount;
        ok(await h.call("clear_canvas"));
        assert.equal(ok(await callAsApp(h, "get_scene")).elementCount, 0);
        await waitFor(
            () => h.messages.filter((m) => m.type === "dirty").at(-1).value === true,
            3000,
            "dirty after clear",
        );
        ok(await h.call("load_scene_json", { json }));
        assert.equal(ok(await callAsApp(h, "get_scene")).elementCount, count);
        assert.equal(h.messages.filter((m) => m.type === "dirty").at(-1).value, false);
        assert.equal(ok(await h.call("status")).dirty, false);
    });

    await t.test("fonts load locally", async () => {
        const d = ok(await h.call("diagnostics"));
        assert.ok(d.loadedFonts.includes("Excalifont"), `loaded: ${d.loadedFonts}`);
        assert.ok(d.loadedFonts.includes("Xiaolai"), "CJK handwriting font for 你好");
    });

    await t.test("window appearance, library toggle; no agent indicator any more", async () => {
        const appearance = h.messages.filter((m) => m.type === "appearance").at(-1);
        assert.deepEqual(appearance, { type: "appearance", theme: "light", background: "#ffffff" });
        ok(await h.call("toggle_library"));
        await waitFor(
            () => h.page.evaluate(() => !!document.querySelector(".default-sidebar")),
            3000,
            "library sidebar",
        );
        ok(await h.call("toggle_library"));
        assert.equal(
            await h.page.evaluate(() => document.body.innerText.includes("AI agent connected")),
            false,
        );
        // no number badges or hint line in the macOS look
        assert.equal(
            await h.page.evaluate(
                () => getComputedStyle(document.querySelector(".ToolIcon__keybinding")).display,
            ),
            "none",
        );
    });

    await t.test(
        "title bar and the canvas's top row: Figma's grid, Library button, clickable areas",
        async () => {
            ok(
                await h.call("set_document_info", {
                    name: "flow",
                    folder: "~/Desktop",
                    trafficLightsEnd: 66,
                }),
            );
            await new Promise((r) => setTimeout(r, 300));
            const { rects } = ok(await h.call("diagnostics"));
            // App / Title bar: 40 pt; the toggle 14 pt after the traffic lights (14 + 52), the gear 10 pt from the right
            assert.deepEqual(Object.values(rects.sidebarToggle), [80, 6, 28, 28], "sidebar toggle");
            assert.deepEqual(
                Object.values(rects.settings),
                [1280 - 10 - 28, 6, 28, 28],
                "settings gear",
            );
            assert.equal(
                Math.round(rects.title.x + rects.title.width / 2),
                640,
                "title centred in the window",
            );
            // the canvas's floating controls: 36 pt tall, 12 pt under the title bar, 16 pt from the edges
            for (const k of ["toolbar", "actions"]) {
                assert.equal(rects[k].y, 52, `${k} top`);
                assert.equal(rects[k].height, 36, `${k} height`);
            }
            assert.deepEqual(
                [rects.menu.x, rects.menu.y, rects.menu.width, rects.menu.height],
                [18, 54, 32, 32],
                "the menu button is a 32 pt button in a 36 pt island at 16, 52",
            );
            const icons = await h.page.evaluate(() =>
                [
                    ".main-menu-trigger svg",
                    ".mac-library svg",
                    ".App-toolbar .ToolIcon__icon svg",
                ].map((s) => {
                    const svg = document.querySelector(s);
                    const r = svg.getBoundingClientRect();
                    const stroke = parseFloat(
                        getComputedStyle(svg.querySelector("path, line")).strokeWidth,
                    );
                    return [
                        r.width,
                        Math.round(((stroke * r.width) / svg.viewBox.baseVal.width) * 100) / 100,
                    ];
                }),
            );
            assert.deepEqual(
                icons,
                [
                    [16, 1],
                    [16, 1],
                    [16, 1],
                ],
                "every icon in the row: 16 pt, 1 pt lines",
            );
            assert.equal(
                1280 - (rects.actions.x + rects.actions.width),
                16,
                "16 pt from the right edge",
            );
            assert.deepEqual(
                await h.page.evaluate(() =>
                    [...document.querySelectorAll(".mac-top-actions button")].map((b) =>
                        b.getAttribute("aria-label"),
                    ),
                ),
                ["Library"],
                "only Library at the top right",
            );
            // only the title bar's own buttons are clickable places in its row
            await waitFor(
                () => {
                    const holes =
                        h.messages.filter((m) => m.type === "titlebarHoles").at(-1)?.rects ?? [];
                    return (
                        JSON.stringify(holes) ===
                        JSON.stringify([
                            [80, 6, 28, 28],
                            [1242, 6, 28, 28],
                        ])
                    );
                },
                3000,
                "the toggle and the gear as the title bar's holes",
            );
            await h.page.evaluate(() =>
                document.querySelector(".mac-top-actions .mac-library").click(),
            );
            await waitFor(
                () =>
                    h.page.evaluate(() =>
                        (document.querySelector(".default-sidebar")?.innerText ?? "").includes(
                            "No items added yet",
                        ),
                    ),
                3000,
                "library content",
            );
            await h.page.evaluate(() =>
                document.querySelector(".mac-top-actions .mac-library").click(),
            );
            await waitFor(
                () => h.page.evaluate(() => !document.querySelector(".default-sidebar")),
                3000,
                "library closed",
            );
            ok(await h.call("set_document_info", { fullscreen: true }));
            assert.equal(
                await h.page.evaluate(() =>
                    document.documentElement.classList.contains("mac-fullscreen"),
                ),
                true,
            );
            // full screen has no traffic lights: the toggle moves to the edge, and the shell is told
            await waitFor(
                () =>
                    (h.messages.filter((m) => m.type === "titlebarHoles").at(-1)?.rects ?? []).some(
                        (r) => r.join() === "14,6,28,28",
                    ),
                3000,
                "toggle at 14 in full screen",
            );
            ok(
                await h.call("set_document_info", {
                    name: "flow",
                    folder: "~/Desktop",
                    fullscreen: false,
                }),
            );
        },
    );

    await t.test("thumbnail export respects max_size", async () => {
        const png = ok(await callAsApp(h, "export_image", { format: "png", max_size: 200 }));
        assert.ok(Math.max(png.width, png.height) <= 200, `${png.width}x${png.height}`);
    });

    await t.test("offline: nothing was fetched from the internet", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

test("an opened note's fonts are loaded before its first frame is drawn", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const json = JSON.stringify({
        type: "excalidraw",
        version: 2,
        elements: [
            {
                type: "text",
                id: "code",
                x: 0,
                y: 0,
                width: 144,
                height: 25,
                text: "const x = 1;",
                originalText: "const x = 1;",
                fontSize: 20,
                fontFamily: 3,
            },
        ],
        appState: {},
        files: {},
    });

    // Read in the same task as the load, before any frame: Excalidraw redraws text in a font that
    // loads later only when the browser fires "loadingdone", which Safari may not do, so the first
    // frame must already have the code font.
    const statuses = await h.page.evaluate(async (note) => {
        await window.excalidrawBridge.handle("load_scene_json", JSON.stringify({ json: note }));
        return [...document.fonts].filter((f) => f.family === "Cascadia").map((f) => f.status);
    }, json);

    assert.ok(statuses.length > 0, "Excalidraw registers Cascadia");
    assert.deepEqual(
        statuses,
        statuses.map(() => "loaded"),
    );
});

test("update_elements measures a text in a font nothing has used yet in that font", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const text = "measured in Nunito";
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "text", id: "a", x: 0, y: 0, text }],
        }),
    );

    // Nunito (6) is loaded by nothing before this update; the copy is added once it is
    ok(await callAsApp(h, "update_elements", { updates: [{ id: "a", fontFamily: 6 }] }));
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "text", id: "b", x: 0, y: 100, text, fontFamily: 6 }],
        }),
    );
    const byId = Object.fromEntries(
        ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]),
    );

    assert.equal(byId.a.width, byId.b.width);
});

test("update: text for a shape without a label becomes its label and moves with it", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const centre = (e) => [Math.round(e.x + e.width / 2), Math.round(e.y + e.height / 2)];
    const elements = async () => JSON.parse(ok(await h.call("get_scene_json")).json).elements;
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                { type: "ellipse", id: "o", x: 0, y: 0, width: 160, height: 100 },
                {
                    type: "arrow",
                    id: "a",
                    x: 0,
                    y: 300,
                    points: [
                        [0, 0],
                        [200, 0],
                    ],
                },
                { type: "line", id: "l", x: 0, y: 400 },
            ],
        }),
    );

    ok(
        await callAsApp(h, "update_elements", {
            updates: [
                { id: "o", text: "hi" },
                { id: "a", text: "go" },
            ],
        }),
    );

    const added = await elements();
    const label = added.find((e) => e.containerId === "o");
    assert.equal(label.type, "text");
    assert.equal(label.originalText, "hi");
    assert.deepEqual(added.find((e) => e.id === "o").boundElements, [
        { type: "text", id: label.id },
    ]);
    assert.deepEqual(
        centre(label),
        centre(added.find((e) => e.id === "o")),
        "the new label is centred",
    );
    assert.equal(
        added.find((e) => e.containerId === "a")?.originalText,
        "go",
        "an arrow gets a label too",
    );

    ok(await callAsApp(h, "update_elements", { updates: [{ id: "o", x: 300, y: 200 }] }));

    const moved = await elements();
    const ellipse = moved.find((e) => e.id === "o");
    assert.equal(ellipse.x, 300);
    assert.deepEqual(
        centre(moved.find((e) => e.id === label.id)),
        centre(ellipse),
        "the label moved with the ellipse",
    );

    // a line can't hold a label in Excalidraw: the AI is told so instead
    const refused = await callAsApp(h, "update_elements", { updates: [{ id: "l", text: "no" }] });
    assert.match(refused.error, /can't hold a label/);
    const refusedEmpty = await callAsApp(h, "update_elements", {
        updates: [{ id: "l", text: "" }],
    });
    assert.match(refusedEmpty.error, /can't hold a label/);

    // A long label wraps and grows its shape exactly as add_elements does for the same text and shape,
    // also with a fontSize (and the add_elements label form) in the same update.
    const long = "a long label that has to wrap";
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                {
                    type: "rectangle",
                    id: "made",
                    x: 600,
                    y: 0,
                    width: 100,
                    height: 60,
                    label: { text: long },
                },
                { type: "rectangle", id: "narrow", x: 800, y: 0, width: 100, height: 60 },
                {
                    type: "rectangle",
                    id: "madeBig",
                    x: 600,
                    y: 300,
                    width: 100,
                    height: 60,
                    label: { text: long, fontSize: 36 },
                },
                { type: "rectangle", id: "big", x: 800, y: 300, width: 100, height: 60 },
            ],
        }),
    );

    ok(
        await callAsApp(h, "update_elements", {
            updates: [
                { id: "narrow", text: long },
                {
                    id: "big",
                    label: { text: long },
                    fontSize: 36,
                    strokeColor: "#e03131",
                    angle: 0.5,
                },
            ],
        }),
    );

    const wrapped = await elements();
    const shape = (id) => wrapped.find((e) => e.id === id);
    const labelOf = (id) => wrapped.find((e) => e.containerId === id);
    const size = (e) => [Math.round(e.width), Math.round(e.height)];
    for (const [mine, theirs] of [
        ["narrow", "made"],
        ["big", "madeBig"],
    ]) {
        assert.equal(labelOf(mine).text, labelOf(theirs).text, `${mine} wraps like add_elements`);
        assert.deepEqual(
            size(labelOf(mine)),
            size(labelOf(theirs)),
            `${mine}'s label has add_elements' size`,
        );
        assert.deepEqual(size(shape(mine)), size(shape(theirs)), `${mine} grew like add_elements`);
    }
    assert.ok(shape("narrow").height > 60, "the shape grew to fit its label");
    assert.equal(labelOf("big").fontSize, 36);
    assert.equal(
        labelOf("big").strokeColor,
        "#e03131",
        "the label takes the colour set in the same update",
    );
    assert.equal(labelOf("big").angle, 0.5, "and the angle");

    // An arrow attached to a shape that grows to fit its new label stays on that shape's edge.
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                { type: "rectangle", id: "top", x: 0, y: 600, width: 100, height: 60 },
                { type: "rectangle", id: "bottom", x: 0, y: 900, width: 100, height: 60 },
                { type: "arrow", id: "down", start: { id: "top" }, end: { id: "bottom" } },
            ],
        }),
    );

    ok(await callAsApp(h, "update_elements", { updates: [{ id: "top", text: long }] }));

    const routed = await elements();
    const top = routed.find((e) => e.id === "top");
    const arrow = routed.find((e) => e.id === "down");
    assert.ok(top.height > 60, "the shape grew");
    assert.equal(
        Math.round(arrow.y),
        Math.round(top.y + top.height + 6),
        "the arrow starts ARROW_GAP (6) below the grown edge",
    );
});

test("canvas tools: get_scene in add_elements' form, label style, arrow ends, frames", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const drawn = async () => JSON.parse(ok(await h.call("get_scene_json")).json).elements;
    const saved = async () => Object.fromEntries((await drawn()).map((e) => [e.id, e]));
    const listed = async () =>
        Object.fromEntries(ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]));
    const labelOf = (byId, id) => Object.values(byId).find((e) => e.containerId === id);
    const refs = (e) => (e.boundElements ?? []).map((b) => b.id).sort();
    const update = (updates) => callAsApp(h, "update_elements", { updates });
    const box = (id, x, y) => ({ type: "rectangle", id, x, y, width: 100, height: 80 });
    const centre = (e) => [e.x + e.width / 2, e.y + e.height / 2];
    const distance = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
    const absolute = (a) => a.points.map(([x, y]) => [Math.round(a.x + x), Math.round(a.y + y)]);

    await t.test(
        "get_scene lists only the style that is not the default, labels with their id, ends as {id}",
        async () => {
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        {
                            type: "rectangle",
                            id: "plain",
                            x: 0,
                            y: 0,
                            width: 120,
                            height: 60,
                            label: { text: "P" },
                        },
                        {
                            type: "rectangle",
                            id: "styled",
                            x: 300,
                            y: 0,
                            width: 160,
                            height: 100,
                            strokeColor: "#1971c2",
                            backgroundColor: "#a5d8ff",
                            fillStyle: "hachure",
                            strokeWidth: 4,
                            strokeStyle: "dashed",
                            roughness: 0,
                            opacity: 50,
                            roundness: { type: 3 },
                            label: {
                                text: "S",
                                fontSize: 28,
                                fontFamily: 3,
                                strokeColor: "#e03131",
                                textAlign: "left",
                                verticalAlign: "top",
                            },
                        },
                        {
                            type: "text",
                            id: "note",
                            x: 0,
                            y: 200,
                            text: "hello",
                            textAlign: "center",
                            fontFamily: 2,
                        },
                        {
                            type: "arrow",
                            id: "link",
                            start: { id: "plain" },
                            end: { id: "styled" },
                            startArrowhead: "dot",
                            endArrowhead: null,
                        },
                    ],
                }),
            );

            const byId = await listed();
            const canvas = await saved();

            assert.deepEqual(Object.keys(byId.plain).sort(), [
                "arrowIds",
                "height",
                "id",
                "label",
                "type",
                "width",
                "x",
                "y",
            ]);
            assert.deepEqual(byId.plain.label, { id: labelOf(canvas, "plain").id, text: "P" });
            const { id, type, x, y, width, height, label, arrowIds, ...style } = byId.styled;
            assert.deepEqual(style, {
                strokeColor: "#1971c2",
                backgroundColor: "#a5d8ff",
                fillStyle: "hachure",
                strokeWidth: 4,
                strokeStyle: "dashed",
                roughness: 0,
                opacity: 50,
                roundness: { type: 3 },
            });
            assert.deepEqual(label, {
                id: labelOf(canvas, "styled").id,
                text: "S",
                fontSize: 28,
                fontFamily: 3,
                strokeColor: "#e03131",
                textAlign: "left",
                verticalAlign: "top",
            });
            assert.deepEqual(
                byId.note,
                {
                    id: "note",
                    type: "text",
                    x: 0,
                    y: 200,
                    width: byId.note.width,
                    height: byId.note.height,
                    text: "hello",
                    fontFamily: 2,
                    textAlign: "center",
                },
                "a centred text is listed, and drawn, at the x, y it was given",
            );
            assert.deepEqual([byId.link.start, byId.link.end], [{ id: "plain" }, { id: "styled" }]);
            assert.equal(byId.link.startArrowhead, "dot");
            assert.equal(byId.link.endArrowhead, null);
            const labels = new Set(
                Object.values(canvas)
                    .filter((e) => e.containerId)
                    .map((e) => e.id),
            );
            const order = (await drawn()).filter((e) => !labels.has(e.id)).map((e) => e.id);
            assert.deepEqual(Object.keys(byId), order, "back to front");
        },
    );

    await t.test("update_elements: label as an object sets the label's style", async () => {
        ok(
            await update([
                {
                    id: "plain",
                    label: {
                        fontSize: 36,
                        strokeColor: "#2f9e44",
                        textAlign: "right",
                        verticalAlign: "bottom",
                    },
                },
            ]),
        );

        let canvas = await saved();
        const text = labelOf(canvas, "plain");
        assert.equal(text.originalText, "P", "the text stays");
        assert.deepEqual(
            [text.fontSize, text.strokeColor, text.textAlign, text.verticalAlign],
            [36, "#2f9e44", "right", "bottom"],
        );
        const shape = canvas.plain;
        assert.equal(
            Math.round(text.x + text.width),
            Math.round(shape.x + shape.width - 5),
            "right-aligned inside the padding",
        );
        assert.equal(
            Math.round(text.y + text.height),
            Math.round(shape.y + shape.height - 5),
            "at the bottom",
        );
        assert.equal((await listed()).plain.label.fontSize, 36);

        ok(await update([{ id: "plain", label: "Q" }]));
        canvas = await saved();
        assert.equal(labelOf(canvas, "plain").originalText, "Q", "a string is still the text");
        assert.equal(labelOf(canvas, "plain").fontSize, 36, "and keeps the style");

        ok(await callAsApp(h, "add_elements", { elements: [box("bare", 600, 0)] }));
        const refused = await update([{ id: "bare", label: { strokeColor: "#e03131" } }]);
        assert.match(refused.error, /no label to style/);
        ok(
            await update([
                { id: "bare", label: { text: "B", strokeColor: "#e03131", textAlign: "left" } },
            ]),
        );
        canvas = await saved();
        const made = labelOf(canvas, "bare");
        assert.deepEqual(
            [made.originalText, made.strokeColor, made.textAlign],
            ["B", "#e03131", "left"],
            "a new label takes the style",
        );
        assert.equal(Math.round(made.x), 600 + 5, "left-aligned inside the padding");
    });

    await t.test(
        "update_elements: start and end attach an arrow elsewhere or detach it, one undo step each",
        async () => {
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        box("a1", 0, 600),
                        box("a2", 300, 600),
                        box("a3", 300, 800),
                        {
                            type: "arrow",
                            id: "a12",
                            start: { id: "a1" },
                            end: { id: "a2" },
                            label: { text: "go" },
                        },
                        {
                            type: "arrow",
                            id: "bent",
                            x: 50,
                            y: 686,
                            points: [
                                [0, 0],
                                [150, 100],
                                [300, 0],
                            ],
                            start: { id: "a1" },
                            end: { id: "a2" },
                        },
                    ],
                }),
            );
            const before = await saved();

            ok(await update([{ id: "a12", end: { id: "a3" } }]));

            let canvas = await saved();
            assert.equal(canvas.a12.endBinding.elementId, "a3");
            assert.deepEqual(refs(canvas.a2), ["bent"], "the old end lets go of it");
            assert.deepEqual(refs(canvas.a3), ["a12"]);
            const end = absolute(canvas.a12).at(-1);
            assert.ok(
                distance(end, centre(canvas.a3)) < distance(end, centre(canvas.a2)),
                "drawn to a3",
            );
            const goLabel = labelOf(canvas, "a12");
            const [from, to] = absolute(canvas.a12);
            assert.ok(
                distance(centre(goLabel), [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]) < 2,
                "its label moved along",
            );

            ok(await h.call("edit", { action: "undo" }));
            canvas = await saved();
            assert.equal(canvas.a12.endBinding.elementId, "a2", "one ⌘Z undoes it");
            assert.deepEqual(refs(canvas.a2), ["a12", "bent"]);
            assert.deepEqual(refs(canvas.a3), []);
            // Excalidraw's undo fits a re-bound arrow to its shapes itself, so it may end a pixel off.
            const undoneEnd = absolute(canvas.a12).at(-1);
            assert.ok(
                distance(undoneEnd, absolute(before.a12).at(-1)) < 2,
                `back on a2: ${undoneEnd}`,
            );

            const bound = canvas.a12;
            ok(await update([{ id: "a12", start: null }]));
            canvas = await saved();
            assert.equal(canvas.a12.startBinding, null);
            assert.deepEqual(refs(canvas.a1), ["bent"]);
            assert.deepEqual(
                [canvas.a12.x, canvas.a12.y, canvas.a12.points],
                [bound.x, bound.y, bound.points],
                "a detached arrow stays where it is",
            );

            // Giving back what get_scene lists changes nothing; a bent arrow keeps its bends.
            // (Excalidraw's own undo above re-fitted this bent arrow, as it does after any AI step that
            // touched a shape it is bound to, so it is compared with what it is now.)
            const listedBent = (await listed()).bent;
            const unbent = (await saved()).bent;
            ok(await update([{ id: "bent", start: listedBent.start, end: listedBent.end }]));
            assert.deepEqual((await saved()).bent.points, unbent.points);
            ok(await update([{ id: "bent", end: { id: "a3" } }]));
            const bent = (await saved()).bent;
            assert.deepEqual(
                absolute(bent).slice(0, 2),
                absolute(unbent).slice(0, 2),
                "the start and the bend stay",
            );
            const bentEnd = absolute(bent).at(-1);
            assert.ok(
                distance(bentEnd, centre(canvas.a3)) < 60,
                `the end moved onto a3: ${bentEnd}`,
            );

            assert.match((await update([{ id: "a1", start: { id: "a2" } }])).error, /only arrows/);
            assert.match(
                (await update([{ id: "a12", end: { id: "nope" } }])).error,
                /unknown element "nope"/,
            );
            assert.match((await update([{ id: "a12", end: "a2" }])).error, /must be/);
        },
    );

    await t.test(
        "frames: children already on the canvas, frameId, moving a frame moves them, deleting it keeps them",
        async () => {
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        { type: "rectangle", id: "k1", x: 0, y: 1000, width: 100, height: 60 },
                        {
                            type: "rectangle",
                            id: "k2",
                            x: 200,
                            y: 1000,
                            width: 100,
                            height: 60,
                            label: { text: "K" },
                        },
                        { type: "rectangle", id: "k3", x: 400, y: 1000, width: 100, height: 60 },
                        { type: "arrow", id: "kk", start: { id: "k1" }, end: { id: "k2" } },
                    ],
                }),
            );

            ok(
                await callAsApp(h, "add_elements", {
                    elements: [{ type: "frame", id: "fr", children: ["k1", "k2"], name: "Group" }],
                }),
            );

            let canvas = await saved();
            const k2Label = labelOf(canvas, "k2").id;
            assert.deepEqual(
                [canvas.k1.frameId, canvas.k2.frameId, canvas[k2Label].frameId, canvas.k3.frameId],
                ["fr", "fr", "fr", null],
            );
            const { x, y, width, height } = canvas.fr;
            assert.deepEqual(
                [x, y, width, height].map(Math.round),
                [-10, 990, 320, 80],
                "the frame fits its children",
            );
            assert.equal((await listed()).k1.frameId, "fr");

            assert.match((await update([{ id: "k3", frameId: "k1" }])).error, /not a frame/);
            ok(await update([{ id: "k3", frameId: "fr" }]));
            assert.equal((await saved()).k3.frameId, "fr");

            const before = await saved();
            ok(await update([{ id: "fr", x: before.fr.x + 100, y: before.fr.y + 50 }]));
            canvas = await saved();
            for (const id of ["k1", "k2", "k3", k2Label, "kk"]) {
                const shift = [canvas[id].x - before[id].x, canvas[id].y - before[id].y].map(
                    Math.round,
                );
                assert.deepEqual(shift, [100, 50], `${id} moved with the frame`);
            }

            // A new element joins an existing frame by its frameId, as get_scene lists it; its label too.
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        {
                            type: "rectangle",
                            id: "k4",
                            x: 150,
                            y: 1100,
                            width: 60,
                            height: 30,
                            frameId: "fr",
                            label: { text: "4" },
                        },
                    ],
                }),
            );
            canvas = await saved();
            assert.deepEqual([canvas.k4.frameId, labelOf(canvas, "k4").frameId], ["fr", "fr"]);
            const notAFrame = await callAsApp(h, "add_elements", {
                elements: [{ type: "rectangle", id: "k5", x: 0, y: 0, frameId: "k1" }],
            });
            assert.match(notAFrame.error, /not a frame/);

            // Excalidraw's own delete (actionDeleteSelected, 0.18.1) keeps a frame's children and takes them out of it.
            ok(await callAsApp(h, "delete_elements", { ids: ["fr"] }));
            canvas = await saved();
            assert.equal(canvas.fr, undefined);
            for (const id of ["k1", "k2", "k3", "k4", k2Label, labelOf(canvas, "k4").id]) {
                assert.equal(canvas[id].frameId, null, `${id} is kept, out of the frame`);
            }
        },
    );

    await t.test("no page errors", () => {
        assert.deepEqual(h.errors, []);
    });
});

test("canvas tools: label ids, echoing get_scene, z-order, label opacity, arrow ends, frames", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const drawn = async () => JSON.parse(ok(await h.call("get_scene_json")).json).elements;
    const saved = async () => Object.fromEntries((await drawn()).map((e) => [e.id, e]));
    const listing = async () => ok(await callAsApp(h, "get_scene")).elements;
    const labelOf = (byId, id) => Object.values(byId).find((e) => e.containerId === id);
    const add = (elements) => callAsApp(h, "add_elements", { elements });
    const update = (updates) => callAsApp(h, "update_elements", { updates });
    const box = (id, x, y) => ({ type: "rectangle", id, x, y, width: 100, height: 80 });
    const geometry = (e) => ({
        x: e.x,
        y: e.y,
        width: e.width,
        height: e.height,
        points: e.points,
        start: e.startBinding,
        end: e.endBinding,
    });
    // A copy of listed elements: new ids (the labels' too), moved down by `dy`
    const copyOf = (id) => `copy-${id}`;
    const copies = (listed, dy) =>
        listed.map((e) => {
            const copy = { ...e, id: copyOf(e.id), y: e.y + dy };
            if (e.label) {
                copy.label = { ...e.label, id: copyOf(e.label.id) };
            }
            for (const end of ["start", "end"]) {
                if (e[end]) {
                    copy[end] = { id: copyOf(e[end].id) };
                }
            }
            if (e.frameId) {
                copy.frameId = copyOf(e.frameId);
            }
            delete copy.arrowIds;
            return copy;
        });

    await t.test(
        "a label's id is refused as a target, a frame child or an element to update",
        async () => {
            ok(
                await add([
                    { ...box("lab-box", 0, 0), label: { text: "hi" } },
                    box("lab-other", 300, 0),
                ]),
            );
            const labelId = (await listing()).find((e) => e.id === "lab-box").label.id;
            const named = /is the label of "lab-box"; use "lab-box"/;

            const arrow = await add([
                {
                    type: "arrow",
                    id: "lab-arrow",
                    start: { id: "lab-other" },
                    end: { id: labelId },
                },
            ]);
            const child = await add([
                { type: "frame", id: "lab-frame", children: [labelId], name: "F" },
            ]);
            const restyled = await update([{ id: labelId, fontSize: 40 }]);
            ok(
                await add([
                    {
                        type: "arrow",
                        id: "lab-ok",
                        start: { id: "lab-other" },
                        end: { id: "lab-box" },
                    },
                ]),
            );
            const rebound = await update([{ id: "lab-ok", end: { id: labelId } }]);

            for (const refused of [arrow, child, restyled, rebound]) {
                assert.match(refused.error ?? "", named);
            }
            const canvas = await saved();
            assert.deepEqual(
                canvas[labelId].boundElements ?? [],
                [],
                "nothing is bound to the label",
            );
            assert.equal(canvas[labelId].frameId, null);
        },
    );

    await t.test(
        "giving get_scene's listing back to update_elements leaves the drawing as it was",
        async () => {
            ok(
                await add([
                    { ...box("echo-p", 100.04, 500.03), label: { text: "P" } },
                    {
                        type: "ellipse",
                        id: "echo-q",
                        x: 400.07,
                        y: 520.02,
                        width: 130,
                        height: 90,
                        label: { text: "Q" },
                    },
                    {
                        type: "arrow",
                        id: "echo-a",
                        start: { id: "echo-p" },
                        end: { id: "echo-q" },
                        label: { text: "to" },
                    },
                    {
                        type: "text",
                        id: "echo-t",
                        x: 0.03,
                        y: 700.04,
                        text: "centred",
                        textAlign: "center",
                    },
                    box("echo-in", 620.03, 520.01),
                    {
                        type: "frame",
                        id: "echo-f",
                        x: 600.04,
                        y: 500.04,
                        width: 300,
                        height: 200,
                        name: "F",
                        children: ["echo-in"],
                    },
                ]),
            );
            const before = await saved();
            const listed = (await listing()).filter((e) => e.id.startsWith("echo-"));

            ok(await update(listed));

            const after = await saved();
            for (const [id, e] of Object.entries(before)) {
                assert.deepEqual(geometry(after[id]), geometry(e), `${id} is unchanged`);
            }
        },
    );

    await t.test(
        "add_elements keeps the given order back to front, in a round trip too",
        async () => {
            const order = ["z-p", "z-q", "z-a", "z-cover"];

            ok(
                await add([
                    box("z-p", 0, 900),
                    box("z-q", 300, 900),
                    { type: "arrow", id: "z-a", start: { id: "z-p" }, end: { id: "z-q" } },
                    { ...box("z-cover", 150, 900), backgroundColor: "#ffc9c9", fillStyle: "solid" },
                ]),
            );
            const listed = (await listing()).filter((e) => order.includes(e.id));
            ok(await add(copies(listed, 300)));

            const ids = (await drawn()).map((e) => e.id);
            assert.deepEqual(
                ids.filter((id) => order.includes(id)),
                order,
                "the arrow stays under the filled shape",
            );
            assert.deepEqual(
                ids.filter((id) => id.startsWith("copy-z-")),
                order.map(copyOf),
                "and so does its copy",
            );
        },
    );

    await t.test(
        "a label's opacity, groupIds and lock: listed, kept in a round trip, changed with its shape",
        async () => {
            ok(
                await add([
                    {
                        ...box("op-faint", 0, 1300),
                        opacity: 40,
                        groupIds: ["op-group"],
                        locked: true,
                        label: { text: "faint" },
                    },
                    { ...box("op-hidden", 300, 1300), label: { text: "hidden", opacity: 0 } },
                ]),
            );
            const listed = (await listing()).filter((e) => e.id.startsWith("op-"));
            const byId = Object.fromEntries(listed.map((e) => [e.id, e]));
            ok(await add(copies(listed, 300)));

            const canvas = await saved();
            assert.equal(
                byId["op-faint"].label.opacity,
                undefined,
                "listed only when it differs from its shape's",
            );
            assert.equal(byId["op-hidden"].label.opacity, 0);
            for (const id of ["op-faint", copyOf("op-faint")]) {
                const label = labelOf(canvas, id);
                assert.deepEqual(
                    [label.opacity, label.groupIds, label.locked],
                    [40, ["op-group"], true],
                    `${id}'s label`,
                );
            }
            for (const id of ["op-hidden", copyOf("op-hidden")]) {
                assert.equal(labelOf(canvas, id).opacity, 0, `${id}'s label stays hidden`);
            }

            ok(
                await update([
                    { id: "op-faint", opacity: 70 },
                    { id: "op-hidden", label: { opacity: 50 } },
                ]),
            );
            const changed = await saved();
            assert.equal(
                labelOf(changed, "op-faint").opacity,
                70,
                "the shape's opacity applies to its label",
            );
            assert.equal(labelOf(changed, "op-hidden").opacity, 50);
        },
    );

    await t.test(
        "an arrow's end attached to the element at its other end is refused; swapping the ends is not",
        async () => {
            ok(
                await add([
                    box("self-p", 0, 1900),
                    box("self-q", 300, 1900),
                    { type: "arrow", id: "self-a", start: { id: "self-p" }, end: { id: "self-q" } },
                ]),
            );

            const refused = await update([{ id: "self-a", end: { id: "self-p" } }]);
            ok(await update([{ id: "self-a", start: { id: "self-q" }, end: { id: "self-p" } }]));

            assert.match(refused.error ?? "", /needs explicit x, y and points/);
            const arrow = (await saved())["self-a"];
            assert.deepEqual(
                [arrow.startBinding.elementId, arrow.endBinding.elementId],
                ["self-q", "self-p"],
            );
            assert.ok(arrow.width > 100, `still drawn between the two: ${arrow.width}`);
        },
    );

    await t.test(
        "moving a frame re-routes an arrow from inside it to a shape outside, which stays attached",
        async () => {
            ok(
                await add([
                    box("fm-in", 0, 2300),
                    box("fm-out", 400, 2300),
                    { type: "arrow", id: "fm-a", start: { id: "fm-in" }, end: { id: "fm-out" } },
                ]),
            );
            ok(await add([{ type: "frame", id: "fm-f", children: ["fm-in", "fm-a"], name: "F" }]));
            const before = await saved();

            ok(await update([{ id: "fm-f", x: before["fm-f"].x, y: before["fm-f"].y + 300 }]));

            const after = await saved();
            const arrow = after["fm-a"];
            const [startX, startY] = [arrow.x, arrow.y];
            const [endX, endY] = [
                arrow.x + arrow.points.at(-1)[0],
                arrow.y + arrow.points.at(-1)[1],
            ];
            // Within ARROW_GAP (6) and a little of the shape's box
            const near = (e, [x, y]) =>
                x > e.x - 8 && x < e.x + e.width + 8 && y > e.y - 8 && y < e.y + e.height + 8;
            assert.ok(
                near(after["fm-out"], [endX, endY]),
                `the end stays on fm-out: ${[endX, endY]}`,
            );
            assert.equal(
                after["fm-in"].y,
                before["fm-in"].y + 300,
                "the shape inside moved with the frame",
            );
            assert.ok(
                near(after["fm-in"], [startX, startY]),
                `the start moved with it: ${[startX, startY]}`,
            );
        },
    );

    await t.test(
        "a label set right or bottom in an ellipse or diamond sits where Excalidraw puts it",
        async () => {
            const corner = { textAlign: "right", verticalAlign: "bottom" };
            ok(
                await add([
                    {
                        type: "ellipse",
                        id: "al-e",
                        x: 300,
                        y: 2700,
                        width: 200,
                        height: 160,
                        label: { text: "e", ...corner },
                    },
                    {
                        type: "diamond",
                        id: "al-d",
                        x: 600,
                        y: 2700,
                        width: 200,
                        height: 160,
                        label: { text: "d", ...corner },
                    },
                ]),
            );
            const placedByExcalidraw = await saved();

            const red = { strokeColor: "#e03131" };
            ok(
                await update([
                    { id: "al-e", label: red },
                    { id: "al-d", label: red },
                ]),
            );

            const relaidOut = await saved();
            for (const id of ["al-e", "al-d"]) {
                const [was, is] = [labelOf(placedByExcalidraw, id), labelOf(relaidOut, id)];
                const samePlace = Math.abs(is.x - was.x) < 0.01 && Math.abs(is.y - was.y) < 0.01;
                assert.ok(samePlace, `${id}: ${[was.x, was.y]} -> ${[is.x, is.y]}`);
            }
        },
    );

    await t.test(
        "a loaded drawing given back to update_elements: Virgil, fine angles and labels stay",
        async () => {
            const common = {
                isDeleted: false,
                groupIds: [],
                frameId: null,
                link: null,
                locked: false,
                roundness: null,
            };
            const text = { fontSize: 20, fontFamily: 1, lineHeight: 1.25, verticalAlign: "top" };
            const scene = {
                type: "excalidraw",
                version: 2,
                source: "test",
                appState: {},
                files: {},
                elements: [
                    {
                        ...common,
                        id: "vr",
                        type: "rectangle",
                        x: 0.03,
                        y: 0,
                        width: 200,
                        height: 100,
                        angle: 0.52361,
                        boundElements: [{ type: "text", id: "vr-label" }],
                    },
                    {
                        ...common,
                        ...text,
                        id: "vr-label",
                        type: "text",
                        x: 75,
                        y: 37.5,
                        width: 50,
                        height: 25,
                        angle: 0.52361,
                        text: "hello",
                        originalText: "hello",
                        textAlign: "center",
                        verticalAlign: "middle",
                        containerId: "vr",
                        autoResize: true,
                    },
                    {
                        ...common,
                        ...text,
                        id: "vt",
                        type: "text",
                        x: 0,
                        y: 300,
                        width: 200,
                        height: 50,
                        angle: 0,
                        text: "a long text that\nwraps",
                        originalText: "a long text that wraps",
                        textAlign: "left",
                        containerId: null,
                        autoResize: false,
                    },
                ],
            };
            ok(await h.call("load_scene_json", { json: JSON.stringify(scene) }));
            const versionless = (e) => {
                const { version, versionNonce, updated, ...rest } = e;
                return rest;
            };
            const before = (await drawn()).map(versionless);

            ok(await update(await listing()));

            assert.deepEqual((await drawn()).map(versionless), before);
        },
    );

    await t.test("no page errors", () => {
        assert.deepEqual(h.errors, []);
    });
});

test("restores the saved session", async (t) => {
    const scene = {
        type: "excalidraw",
        version: 2,
        elements: [
            {
                id: "r1",
                type: "rectangle",
                x: 10,
                y: 10,
                width: 100,
                height: 50,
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
                version: 3,
                versionNonce: 1,
                isDeleted: false,
                boundElements: null,
                updated: 1,
                link: null,
                locked: false,
            },
        ],
        appState: { viewBackgroundColor: "#fff9db" },
        files: {},
    };
    const h = await startHarness({ session: { scene, theme: "dark", dirty: true, library: null } });
    t.after(() => h.close());
    const s = ok(await callAsApp(h, "get_scene"));
    assert.equal(s.elementCount, 1);
    assert.equal(s.elements[0].id, "r1");
    assert.equal(s.theme, "dark");
    const appearance = h.messages.filter((m) => m.type === "appearance").at(-1);
    assert.equal(
        appearance.background,
        "#1e1900",
        "matches the pixel Excalidraw draws for #fff9db in dark mode",
    );
    assert.equal(s.viewBackgroundColor, "#fff9db");
    assert.equal(await h.page.evaluate(() => document.documentElement.lang), "en");
    // dirty: true from the session survives until the next save
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "text", x: 0, y: 100, text: "x" }],
        }),
    );
    await waitFor(
        () => h.messages.some((m) => m.type === "dirty" && m.value === true),
        3000,
        "dirty",
    );
    assert.deepEqual(h.external, []);
});

// The first screen at launch: index.html's startup shell, painted before the page's script runs,
// must look exactly like what React then renders in its place (App.tsx, shell.tsx); the app's
// injected session (window.__invicSession) picks Home or the note being opened.
test("startup shell and session", async (t) => {
    const note = (name, location) => ({
        name,
        path: `/Users/me/${name}`,
        location,
        editedAt: Date.now(),
    });
    const recentNotes = [note("Trip plan", "~/Documents"), note("Q4 budget", "~/Documents/Work")];
    const checking = { state: "checking" };
    const home = { note: null, recentNotes, claudeCode: checking };
    const opening = { name: "Trip plan", path: "/Users/me/Trip plan", location: "~/Documents" };
    const project = { name: "me", path: "/Users/me", notes: recentNotes };
    const launching = { ...home, opening, project };
    const sidebarRemembered = () => localStorage.setItem("invic.sidebarOpen", "true");

    /** Box, text and look of each selector's first element (null when there is none). */
    const layout = (page, selectors) =>
        page.evaluate(
            (sels) =>
                sels.map((sel) => {
                    const e = document.querySelector(sel);
                    if (!e) {
                        return [sel, null];
                    }
                    const r = e.getBoundingClientRect();
                    const s = getComputedStyle(e);
                    return [
                        sel,
                        {
                            box: [r.x, r.y, r.width, r.height],
                            // the shell's markup is indented: only the letters count
                            text: e.textContent.replace(/\s+/g, ""),
                            look: [
                                s.color,
                                s.backgroundColor,
                                s.boxShadow,
                                s.fontFamily,
                                s.fontSize,
                                s.fontWeight,
                                s.lineHeight,
                                s.letterSpacing,
                            ],
                        },
                    ];
                }),
            selectors,
        );
    /** Where each selector's first element starts and how wide it is (its height follows its content). */
    const topLeft = (page, selectors) =>
        page.evaluate(
            (sels) =>
                sels.map((sel) => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return [sel, r.x, r.y, r.width];
                }),
            selectors,
        );
    /** The pixels of one part of the window, CSS animations (the spinner) held at their start. */
    const pixels = async (page, sel) => {
        await page.waitForFunction(() => [...document.images].every((img) => img.complete));
        const clip = await page.evaluate(
            (s) => document.querySelector(s).getBoundingClientRect().toJSON(),
            sel,
        );
        return page.screenshot({ clip, animations: "disabled" });
    };
    /** The shell alone (the page's script never loads), then the mounted page, with the same session. */
    const both = async (options) => {
        const shell = await startHarness({ ...options, inject: true, shellOnly: true });
        const mounted = await startHarness({ ...options, inject: true });
        t.after(() => shell.close());
        t.after(() => mounted.close());
        return [shell, mounted];
    };
    const barParts = [
        ".titlebar",
        ".titlebar-sidebar-toggle",
        ".titlebar-title",
        ".titlebar-settings",
        ".statusbar",
        ".statusbar-path",
        ".statusbar-claude-code",
    ];

    // Home shows 5 recent notes and "View all (N)" for more, or a line when there are none
    const sixNotes = [
        "Trip plan",
        "Q4 budget",
        "Lecture 7 — sorting",
        "Reading list",
        "Ideas",
        "Old one",
    ].map((name, i) => note(name, `~/Documents/Folder ${i}`));
    const homeCases = ["light", "dark"].flatMap((theme) =>
        [
            ["two notes", recentNotes],
            ["six notes", sixNotes],
            ["no notes", []],
        ].map(([label, notes]) => [theme, label, notes]),
    );
    for (const [theme, label, notes] of homeCases) {
        await t.test(
            `Home, ${label}, ${theme} theme: the shell draws all of Home where React draws it`,
            async () => {
                const [shell, mounted] = await both({
                    session: { shellState: { ...home, recentNotes: notes }, theme },
                });
                const parts = [
                    ...barParts,
                    ".home",
                    ".home-column",
                    ".home-brand",
                    ".home-brand img",
                    ".home-card",
                    ".home-card + .home-card",
                    ".home-card-shortcut",
                    ".home-recent",
                    ".home-recent-header",
                    ".home-view-all",
                    ".home-recent-empty",
                    ".home-recent-row",
                    ".home-recent-row + .home-recent-row",
                    ".home-recent-row:last-child",
                    ".home-recent-name",
                    ".home-recent-path",
                ];
                const rows = (page) =>
                    page.evaluate(() =>
                        [...document.querySelectorAll(".home-recent-row")].map((e) => e.innerText),
                    );

                assert.equal(
                    await shell.page.evaluate(() => !!document.querySelector(".shell[inert]")),
                    true,
                    "the shell shows",
                );
                assert.equal(
                    await mounted.page.evaluate(() => !!document.querySelector(".shell[inert]")),
                    false,
                    "React replaced it",
                );
                assert.deepEqual(
                    await layout(shell.page, parts),
                    await layout(mounted.page, parts),
                );
                assert.equal(
                    await shell.page.evaluate(
                        () => !!document.querySelector(".titlebar-sidebar-toggle"),
                    ),
                    false,
                    "Home has no sidebar toggle from the first frame",
                );
                assert.deepEqual(await rows(shell.page), await rows(mounted.page));
                for (const part of [
                    ".titlebar",
                    ".statusbar",
                    ".home-brand",
                    ".home-actions",
                    ".home-recent",
                ]) {
                    assert.ok(
                        (await pixels(shell.page, part)).equals(await pixels(mounted.page, part)),
                        `${part} looks the same`,
                    );
                }
                const icon = (page) =>
                    page.evaluate(
                        () =>
                            new URL(document.querySelector(".home-brand img").currentSrc).pathname,
                    );
                assert.equal(
                    await icon(shell.page),
                    await icon(mounted.page),
                    "the same icon file",
                );
                const pageTheme = (page) =>
                    page.evaluate(() => document.documentElement.dataset.theme);
                assert.equal(await pageTheme(shell.page), theme, "the shell in the theme");
                assert.equal(await pageTheme(mounted.page), theme, "the page in the theme");
            },
        );
    }

    for (const theme of ["light", "dark"]) {
        await t.test(
            `launched into a note, sidebar remembered open, ${theme} theme: the note's canvas frame, no Home`,
            async () => {
                const [shell, mounted] = await both({
                    session: { shellState: launching, theme },
                    init: sidebarRemembered,
                });
                const parts = [
                    ...barParts,
                    ".home",
                    ".shell-sidebar-label",
                    ".shell-sidebar-action",
                    ".shell-sidebar-action + .shell-sidebar-action",
                ];
                const frames = [".shell-sidebar", ".shell-content"];

                const shellLayout = await layout(shell.page, parts);
                assert.deepEqual(shellLayout, await layout(mounted.page, parts));
                assert.deepEqual(
                    await topLeft(shell.page, frames),
                    await topLeft(mounted.page, frames),
                );
                assert.equal(shellLayout.find(([sel]) => sel === ".home")[1], null);
                const text = (sel) =>
                    shell.page.evaluate((s) => document.querySelector(s).textContent, sel);
                assert.equal(await text(".titlebar-title"), "Trip plan");
                assert.equal(await text(".statusbar-path"), "~/Documents");
                for (const part of [".titlebar", ".statusbar", ".shell-sidebar-label"]) {
                    assert.ok(
                        (await pixels(shell.page, part)).equals(await pixels(mounted.page, part)),
                        `${part} looks the same`,
                    );
                }
                // In the theme, the shell as the page: the window's colour and the sidebar's text
                const looks = (page) =>
                    page.evaluate(() => [
                        document.documentElement.dataset.theme,
                        getComputedStyle(document.querySelector(".titlebar")).backgroundColor,
                        getComputedStyle(document.querySelector(".shell-sidebar-label")).color,
                    ]);
                const expected =
                    theme === "dark"
                        ? ["dark", "rgb(30, 30, 32)", "rgb(232, 232, 237)"]
                        : ["light", "rgb(255, 255, 255)", "rgb(27, 27, 31)"];
                assert.deepEqual(await looks(shell.page), expected, "the shell in the theme");
                assert.deepEqual(await looks(mounted.page), expected, "the page in the theme");
            },
        );
    }

    await t.test(
        "launched into a note, no choice stored: the sidebar open from the first frame",
        async () => {
            const [shell, mounted] = await both({
                session: { shellState: launching },
                sidebarClosed: false,
            });
            const frames = [".titlebar-sidebar-toggle", ".shell-sidebar", ".shell-content"];

            assert.deepEqual(
                await topLeft(shell.page, frames),
                await topLeft(mounted.page, frames),
            );
            const toggleActive = (page) =>
                page.evaluate(() =>
                    document.querySelector(".titlebar-sidebar-toggle").classList.contains("active"),
                );
            assert.equal(await toggleActive(shell.page), true, "the shell's toggle pressed");
            assert.equal(await toggleActive(mounted.page), true, "the page's toggle pressed");
        },
    );

    // The sidebar lists the open note's project (Figma "Project sidebar"): the header with its name,
    // the first page of notes (or up to the open note's), Show more, the hairline when scrolled
    const lectures = (count) =>
        Array.from({ length: count }, (_, i) => ({
            name: `Lecture ${i + 1}`,
            path: `/Users/me/Lectures/Lecture ${i + 1}`,
            location: "~/Lectures",
            editedAt: Date.now() - i * 7 * 3_600_000,
        }));
    const projectCases = [
        { label: "40 notes, the open one first", count: 40, open: 0, rows: 10, more: true },
        {
            label: "40 notes, the open one #17, a short window",
            count: 40,
            open: 16,
            height: 600,
            rows: 20,
            more: true,
            scrolled: true,
        },
        {
            label: "a long name, dark",
            name: "2026 Q4 Planning and Budget Review",
            count: 4,
            open: 0,
            theme: "dark",
            rows: 4,
            fade: true,
        },
        { label: "only this note", count: 1, open: 0, rows: 1 },
    ];
    for (const c of projectCases) {
        await t.test(
            `launched into a note, the project sidebar, ${c.label}: the shell draws it as React does`,
            async () => {
                const notes = lectures(c.count);
                const project = { name: c.name ?? "Lectures", path: "/Users/me/Lectures", notes };
                const [shell, mounted] = await both({
                    session: {
                        shellState: { ...home, opening: notes[c.open], project },
                        theme: c.theme ?? "light",
                    },
                    init: sidebarRemembered,
                    viewport: { width: 1280, height: c.height ?? 800 },
                });
                const parts = [
                    ".shell-sidebar",
                    ".shell-sidebar-label",
                    ".shell-sidebar-project",
                    ".shell-sidebar-project-name",
                    ".shell-sidebar-list",
                    ".shell-sidebar-row",
                    ".shell-sidebar-row.selected",
                    ".shell-sidebar-more",
                    ".shell-sidebar-date",
                ];
                const state = (page) =>
                    page.evaluate(() => ({
                        rows: [...document.querySelectorAll(".shell-sidebar-list > *")].map(
                            (e) => e.innerText,
                        ),
                        sidebar: document.querySelector(".shell-sidebar").className,
                        name: document.querySelector(".shell-sidebar-project").className,
                        scrollTop: document.querySelector(".shell-sidebar-list").scrollTop,
                    }));

                const shellState = await state(shell.page);

                assert.deepEqual(
                    await layout(shell.page, parts),
                    await layout(mounted.page, parts),
                );
                assert.deepEqual(shellState, await state(mounted.page));
                // The selected row's rounded corners are anti-aliased a shade apart in headless
                // Chromium (the mounted page rasterizes differently); its colour is in `layout`
                for (const page of [shell.page, mounted.page]) {
                    await page.addStyleTag({
                        content: ".shell-sidebar-row.selected { background: none !important; }",
                    });
                }
                assert.ok(
                    (await pixels(shell.page, ".shell-sidebar")).equals(
                        await pixels(mounted.page, ".shell-sidebar"),
                    ),
                    "the sidebar looks the same",
                );
                // and what the design shows
                assert.equal(shellState.rows.length, c.rows + (c.more ? 1 : 0));
                assert.equal(shellState.rows.at(-1) === "Show more", c.more === true);
                assert.equal(shellState.sidebar.includes("scrolled"), c.scrolled === true);
                assert.equal(shellState.scrollTop > 0, c.scrolled === true);
                assert.equal(shellState.name.includes("fade-end"), c.fade === true);
            },
        );
    }

    await t.test(
        "launched into a note with the dark theme: the canvas frame is Excalidraw's dark canvas",
        async () => {
            const [shell, mounted] = await both({
                session: { shellState: launching, theme: "dark" },
            });
            const middle = { x: 640, y: 420, width: 1, height: 1 };

            const shellPixel = await shell.page.screenshot({ clip: middle });
            const mountedPixel = await mounted.page.screenshot({ clip: middle });

            assert.equal(
                await shell.page.evaluate(
                    () => getComputedStyle(document.querySelector(".shell-canvas")).backgroundColor,
                ),
                "rgb(18, 18, 18)",
            );
            assert.ok(shellPixel.equals(mountedPixel), "the same colour as the mounted canvas");
        },
    );

    /**
     * Records every frame from the first paint on: whether the canvas's middle looks dark, whether
     * Excalidraw's "Loading scene…" shows, and Excalidraw's theme once it is there.
     */
    const recordCanvasFrames = () => {
        window.__canvasFrames = [];
        const looksDark = () => {
            const lightness = ([r, g, b]) => (r + g + b) / 3;
            const canvas = document.querySelector("canvas.excalidraw__canvas.static");
            const pixel = canvas
                ?.getContext("2d")
                .getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
            if (pixel && pixel[3] === 255) {
                // The dark theme inverts the canvas with a CSS filter
                const inverted = getComputedStyle(canvas).filter !== "none";
                return inverted ? lightness(pixel) > 127 : lightness(pixel) < 128;
            }

            // Nothing drawn there yet: the canvas frame's background shows, or the first opaque one
            // behind it (walked up, not hit-tested: the startup shell is inert)
            for (let e = document.querySelector(".shell-canvas"); e; e = e.parentElement) {
                const bg = getComputedStyle(e)
                    .backgroundColor.match(/[\d.]+/g)
                    .map(Number);
                if (bg.length === 3 || bg[3] === 1) {
                    return lightness(bg) < 128;
                }
            }
            return null;
        };
        const tick = () => {
            // Before the stylesheet applies nothing is painted (it blocks rendering)
            const styled = getComputedStyle(document.querySelector(".shell")).display === "flex";
            const excalidraw = document.querySelector(".excalidraw");
            let theme = null;
            if (excalidraw) {
                theme = excalidraw.classList.contains("theme--dark") ? "dark" : "light";
            }
            if (styled) {
                window.__canvasFrames.push({
                    dark: looksDark(),
                    loading: [...document.querySelectorAll(".LoadingMessage")].some(
                        (e) => e.getClientRects().length > 0,
                    ),
                    theme,
                });
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    };

    for (const theme of ["light", "dark"]) {
        await t.test(
            `launched into a note, ${theme} theme: the canvas keeps its colour until Excalidraw is ready`,
            async () => {
                const h = await startHarness({
                    session: { shellState: launching, theme },
                    inject: true,
                    init: recordCanvasFrames,
                });
                t.after(() => h.close());

                // A little past "ready", for what changes then
                await new Promise((r) => setTimeout(r, 300));
                const frames = await h.page.evaluate(() => window.__canvasFrames);

                assert.ok(frames.length > 5, `frames recorded: ${frames.length}`);
                assert.deepEqual(
                    frames.filter((f) => f.dark !== (theme === "dark")),
                    [],
                    "the canvas never changes colour",
                );
                assert.deepEqual(
                    frames.filter((f) => f.loading),
                    [],
                    "no loading message",
                );
                assert.deepEqual(
                    frames.filter((f) => f.theme !== null && f.theme !== theme),
                    [],
                    "Excalidraw in its theme from the start",
                );
            },
        );
    }

    await t.test("the app's injected session is used as is: no fetch", async () => {
        const h = await startHarness({ session: { shellState: home }, inject: true });
        t.after(() => h.close());

        assert.equal(h.requests.includes("/__native__/session"), false);
        assert.deepEqual(
            await h.page.evaluate(() =>
                [...document.querySelectorAll(".home-recent-name")].map((e) => e.textContent),
            ),
            ["Trip plan", "Q4 budget"],
        );
    });

    await t.test("the library is fetched apart from the session, which is read once", async () => {
        const item = {
            id: "lib-1",
            status: "unpublished",
            created: 1,
            elements: [
                {
                    id: "r",
                    type: "rectangle",
                    x: 0,
                    y: 0,
                    width: 40,
                    height: 30,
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
                    boundElements: null,
                    updated: 1,
                    link: null,
                    locked: false,
                },
            ],
        };
        const h = await startHarness({
            session: { shellState: home, library: [item] },
            inject: true,
        });
        t.after(() => h.close());

        ok(await h.call("toggle_library"));
        await waitFor(
            () => h.page.evaluate(() => document.querySelectorAll(".library-unit").length > 0),
            5000,
            "library item shown",
        );

        assert.equal(h.requests.includes("/__native__/library"), true);
        assert.equal(
            await h.page.evaluate(() => "__invicSession" in window),
            false,
            "the injected session is used up",
        );
        // Startup never writes the library back (an empty one would replace the saved one)
        assert.deepEqual(
            h.messages.filter((m) => m.type === "library"),
            [],
        );
    });

    await t.test("two library adds in a row: the saved library keeps both", async () => {
        const h = await startHarness({
            session: { shellState: NOTE_OPEN, library: [] },
            inject: true,
        });
        t.after(() => h.close());
        const saved = () => h.messages.filter((m) => m.type === "library");
        const addShapeToLibrary = async (id) => {
            ok(await callAsApp(h, "clear_canvas"));
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [{ id, type: "rectangle", x: 0, y: 0, width: 120, height: 80 }],
                }),
            );
            ok(await callAsApp(h, "zoom_to_fit"));
            ok(await h.call("edit", { action: "selectAll" }));
            const before = saved().length;
            // The middle of the canvas, where zoom_to_fit put the shape
            await h.page.mouse.click(640, 420, { button: "right" });
            await waitFor(
                () => h.page.evaluate(() => !!document.querySelector(".context-menu")),
                3000,
                "context menu",
            );
            await h.page.click('.context-menu [data-testid="addToLibrary"]');
            await waitFor(() => saved().length > before, 3000, `library saved with ${id}`);
        };

        await addShapeToLibrary("first");
        await addShapeToLibrary("second");

        const items = JSON.parse(saved().at(-1).items);
        assert.deepEqual(items.map((item) => item.elements[0].id).sort(), ["first", "second"]);
    });

    await t.test("without an injected session (outside the app) the page fetches it", async () => {
        const h = await startHarness({ session: { shellState: home } });
        t.after(() => h.close());

        assert.equal(h.requests.includes("/__native__/session"), true);
        assert.equal(
            await h.page.evaluate(() => document.querySelectorAll(".home-recent-row").length),
            2,
        );
    });

    /**
     * Records the frames that showed Home, from before the first paint on: whose Home (the startup
     * shell's has an id) and whether the page was still being read. Shown, not just there: the
     * startup shell's markup has Home, unseen until its script has removed it.
     */
    const recordHomeFrames = () => {
        window.__homeFrames = [];
        const tick = () => {
            const shown = document.querySelector(".home");
            if (shown?.checkVisibility({ visibilityProperty: true })) {
                window.__homeFrames.push({ id: shown.id, readyState: document.readyState });
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    };
    const frames = () => new Promise((r) => setTimeout(r, 200));

    await t.test("launched into a note: the app's order of messages never shows Home", async () => {
        const h = await startHarness({
            session: { shellState: launching },
            inject: true,
            init: recordHomeFrames,
        });
        t.after(() => h.close());
        const scene = { type: "excalidraw", version: 2, elements: [], appState: {}, files: {} };

        ok(await h.call("set_shell_state", launching));
        ok(await h.call("load_scene_json", { json: JSON.stringify(scene) }));
        ok(await h.call("set_shell_state", { ...home, note: opening, opening: null }));
        await frames();

        assert.deepEqual(await h.page.evaluate(() => window.__homeFrames), []);
        assert.equal(
            await h.page.evaluate(() => document.querySelector(".titlebar-title").textContent),
            "Trip plan",
        );
        // The canvas has the keyboard, as when a note opens from Home: shortcuts work without a click
        assert.equal(
            await h.page.evaluate(() =>
                document.activeElement?.classList.contains("excalidraw-container"),
            ),
            true,
        );
    });

    await t.test("launched into a note that does not open: Home after all", async () => {
        const h = await startHarness({ session: { shellState: launching }, inject: true });
        t.after(() => h.close());

        ok(await h.call("set_shell_state", { ...home, opening: null }));
        await frames();

        assert.equal(await h.page.evaluate(() => !!document.querySelector(".home")), true);
        assert.equal(
            await h.page.evaluate(() => document.querySelector(".titlebar-title").textContent),
            "Invic",
        );
    });
});

// Dark mode (Figma page "Dark mode"): one theme for the whole page, the canvas's. The colours are the
// Tokens collection's Dark mode and the values Figma sets on the dark copies; text stays readable.
test("dark mode", async (t) => {
    /** Computed colour (or other property) of each [selector, property] pair, null when absent. */
    const looks = (page, pairs) =>
        page.evaluate(
            (ps) =>
                ps.map(([sel, prop]) => {
                    const e = document.querySelector(sel);
                    return e ? getComputedStyle(e)[prop] : null;
                }),
            pairs,
        );
    const rgb = (hex) => {
        const n = Number.parseInt(hex.slice(1), 16);
        return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
    };
    /** WCAG contrast of two "rgb(r, g, b)" colours. */
    const contrast = (a, b) => {
        const luminance = (c) => {
            const [r, g, bl] = c
                .match(/[\d.]+/g)
                .slice(0, 3)
                .map((v) => {
                    const s = Number(v) / 255;
                    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
                });
            return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
        };
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };
    /** [text selector, the selector of the surface it is on]: at least 4.5:1. */
    const readable = async (page, pairs) => {
        for (const [text, surface] of pairs) {
            const [fg, bg] = await looks(page, [
                [text, "color"],
                [surface, "backgroundColor"],
            ]);
            assert.ok(contrast(fg, bg) >= 4.5, `${text} ${fg} on ${bg}: ${contrast(fg, bg)}`);
        }
    };
    const home = (theme) =>
        startHarness({
            session: {
                theme,
                shellState: {
                    note: null,
                    recentNotes: [
                        {
                            name: "Trip plan",
                            path: "/Users/me/Trip plan",
                            location: "~/Documents",
                            editedAt: Date.now(),
                        },
                    ],
                    claudeCode: { state: "found", path: "/Users/me/.local/bin/claude" },
                },
            },
        });
    const homeParts = [
        [".shell", "backgroundColor"],
        [".titlebar-title", "color"],
        [".home-card", "backgroundColor"],
        [".home-card-shortcut", "color"],
        [".home-recent-header", "color"],
        [".home-recent-path", "color"],
        [".statusbar-claude-code", "color"],
        [".statusbar-dot", "backgroundColor"],
    ];

    await t.test(
        "hover and press in dark: a note row and ＋, hover a step short of pressed",
        async () => {
            const second = {
                ...NOTE_OPEN.recentNotes[0],
                name: "second",
                path: "/Users/me/Desktop/second",
            };
            const notes = [...NOTE_OPEN.recentNotes, second];
            const h = await startHarness({
                session: {
                    theme: "dark",
                    shellState: { ...NOTE_OPEN, project: { ...NOTE_OPEN.project, notes } },
                },
                sidebarClosed: false,
            });
            t.after(() => h.close());
            const p = h.page;
            const row = ".shell-sidebar-row:not(.selected)";
            const plus = ".shell-sidebar-action";
            // The row's hover and press are its inset shadow (shell.css); ＋'s are its background
            const fills = () =>
                p.evaluate(
                    ([r, a]) => [
                        getComputedStyle(document.querySelector(r)).boxShadow.match(
                            /rgba?\([^)]*\)/,
                        )[0],
                        getComputedStyle(document.querySelector(a)).backgroundColor,
                    ],
                    [row, plus],
                );
            // The fades run to their end (a fixed wait is not always enough on a busy CI runner)
            const settle = async () => {
                await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
                await settled(p, ".shell");
            };
            const hover = rgb("#2b2b2e");
            const active = rgb("#38383c");
            const none = "rgba(0, 0, 0, 0)";

            await p.hover(row);
            await settle();
            assert.deepEqual(await fills(), [hover, none], "row hovered");
            await p.mouse.down();
            assert.deepEqual(await fills(), [active, none], "row pressed");
            await p.mouse.move(640, 500);
            await p.mouse.up();

            await p.hover(plus);
            await settle();
            assert.deepEqual(await fills(), [none, hover], "＋ hovered");
            await p.mouse.down();
            assert.deepEqual(await fills(), [none, active], "＋ pressed");
            await p.mouse.move(640, 500);
            await p.mouse.up();
            await settle();
            assert.deepEqual(await fills(), [none, none], "left");
        },
    );

    await t.test("Home in dark: the dark tokens, readable", async () => {
        const h = await home("dark");
        t.after(() => h.close());

        assert.equal(await h.page.evaluate(() => document.documentElement.dataset.theme), "dark");
        assert.deepEqual(
            await looks(h.page, homeParts),
            [
                "#1e1e20",
                "#e8e8ed",
                "#2a2a2d",
                "#9898a2",
                "#9898a2",
                "#9898a2",
                "#adadb8",
                "#30d158",
            ].map(rgb),
        );
        await readable(h.page, [
            [".titlebar-title", ".shell"],
            [".home-card-shortcut", ".home-card"],
            [".home-recent-path", ".shell"],
            [".statusbar-claude-code", ".shell"],
        ]);
    });

    await t.test("Home in light: as it was", async () => {
        const h = await home("light");
        t.after(() => h.close());

        assert.deepEqual(
            await looks(h.page, homeParts),
            [
                "#ffffff",
                "#1b1b1f",
                "#f4f4f6",
                "#a0a0aa",
                "#a0a0aa",
                "#a0a0aa",
                "#6e6e78",
                "#30a46c",
            ].map(rgb),
        );
    });

    await t.test("the AI toast in dark: its surface, text and Try Again", async () => {
        const h = await startHarness({ session: { theme: "dark" } });
        t.after(() => h.close());

        await h.page.click(".ai-button");
        await h.page.keyboard.type("Draw a cat");
        await h.page.keyboard.press("Enter");
        await waitFor(() => h.messages.some((m) => m.type === "aiSend"), 5000, "aiSend");
        ok(await h.call("ai_result", { error: "agent_failed", message: "boom" }));
        await h.page.keyboard.press("Escape");
        await waitFor(() => h.page.$(".ai-toast:not([data-leaving])"), 3000, "toast");
        await settled(h.page, ".ai-toast");

        assert.deepEqual(
            await looks(h.page, [
                [".ai-toast", "backgroundColor"],
                [".ai-toast-message", "color"],
                [".ai-toast-action", "color"],
                [".ai-toast > svg:first-child", "stroke"],
            ]),
            ["#2c2c32", "#e8e8ed", "#8faeff", "#ff453a"].map(rgb),
        );
        await readable(h.page, [
            [".ai-toast-message", ".ai-toast"],
            [".ai-toast-action", ".ai-toast"],
        ]);
    });

    await t.test("Settings in dark: scrim, panel, buttons and the chosen theme", async () => {
        const h = await startHarness({ session: { theme: "dark" } });
        t.after(() => h.close());

        await h.page.click(".titlebar-settings");
        await waitFor(() => h.page.$(".panel"), 3000, "Settings open");
        await settled(h.page, ".panel-overlay");

        assert.deepEqual(
            await looks(h.page, [
                [".panel-overlay", "backgroundColor"],
                [".panel", "backgroundColor"],
                [".settings-block", "backgroundColor"],
                [".segmented", "backgroundColor"],
                ['.segmented-option[aria-pressed="true"]', "backgroundColor"],
                [".settings-row .button", "backgroundColor"],
                [".panel .field", "backgroundColor"],
                [".settings-row + .settings-row", "borderTopColor"],
            ]),
            [
                "rgba(0, 0, 0, 0.45)",
                ...[
                    "#1e1e20",
                    "#2a2a2d",
                    "#38383c",
                    "#505056",
                    "#38383c",
                    "#1e1e20",
                    "#3a3a3e",
                ].map(rgb),
            ],
        );
        assert.equal(
            await h.page.evaluate(
                () => document.querySelector('.segmented-option[aria-pressed="true"]').textContent,
            ),
            "Dark",
        );
        await readable(h.page, [
            [".panel-title", ".panel"],
            [".settings-group-label", ".panel"],
            ['.segmented-option:not([aria-pressed="true"])', ".segmented"],
            ['.segmented-option[aria-pressed="true"]', '.segmented-option[aria-pressed="true"]'],
            [".settings-path", ".settings-block"],
        ]);
    });

    await t.test("the selection is the app's blue, not Excalidraw's dark purple", async () => {
        const h = await startHarness({ session: { theme: "dark" } });
        t.after(() => h.close());

        ok(
            await callAsApp(h, "add_elements", {
                elements: [{ id: "r", type: "rectangle", x: 0, y: 0, width: 300, height: 200 }],
            }),
        );
        ok(await callAsApp(h, "zoom_to_fit"));
        ok(await h.call("edit", { action: "selectAll" }));
        await new Promise((r) => setTimeout(r, 300));
        // On screen, under the dark canvas filter: the band with the selection's bottom edge and its
        // two handles (the floating AI button, also blue, sits at the top right)
        const box = await h.page.evaluate(() => {
            const canvas = document.querySelector(".excalidraw canvas").getBoundingClientRect();
            return { x: canvas.x + 300, y: canvas.y + 400, width: 700, height: 160 };
        });
        const png = await h.page.screenshot({ clip: box });
        const found = await h.page.evaluate(async (data) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const canvas = new OffscreenCanvas(img.width, img.height);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            const px = ctx.getImageData(0, 0, img.width, img.height).data;
            let blue = 0;
            let purple = 0;
            for (let i = 0; i < px.length; i += 4) {
                const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
                if (b > 150 && g > r + 20) {
                    blue++;
                }
                if (b > 150 && r > g + 10) {
                    purple++;
                }
            }
            return { blue, purple };
        }, png.toString("base64"));

        assert.ok(found.blue > 20, `selection pixels in the app's blue: ${found.blue}`);
        assert.equal(found.purple, 0, "none in Excalidraw's purple");
    });

    await t.test("System follows the Mac's appearance as it changes", async () => {
        const h = await home(null);
        t.after(() => h.close());
        const pageTheme = () => h.page.evaluate(() => document.documentElement.dataset.theme);

        await h.page.emulateMedia({ colorScheme: "dark" });
        await waitFor(async () => (await pageTheme()) === "dark", 3000, "dark");
        assert.deepEqual(await looks(h.page, [[".shell", "backgroundColor"]]), [rgb("#1e1e20")]);
        await h.page.emulateMedia({ colorScheme: "light" });
        await waitFor(async () => (await pageTheme()) === "light", 3000, "light again");
    });

    // A media query's change event comes with the next frame: two frames later it has come
    const afterTwoFrames = (page) =>
        page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
    // The window was pinned to Dark, so the page's prefers-color-scheme still answers dark for a
    // moment after it goes back to System; the shell sends the Mac's own look (set_mac_appearance).
    await t.test("back to System from View > Theme: the Mac's look as the shell says", async () => {
        const h = await startHarness({ session: { theme: "dark" } });
        t.after(() => h.close());
        const pageTheme = () => h.page.evaluate(() => document.documentElement.dataset.theme);
        await h.page.emulateMedia({ colorScheme: "dark" });
        await afterTwoFrames(h.page);

        ok(await h.call("set_mac_appearance", { appearance: "light" }));
        assert.equal(await pageTheme(), "dark", "an explicit Dark stays");
        ok(await h.call("set_theme_preference", { preference: "system" }));
        assert.equal(await pageTheme(), "light", "System: the Mac's light");
        assert.deepEqual(await looks(h.page, [[".titlebar", "backgroundColor"]]), [rgb("#ffffff")]);

        // The Mac changes later: the media query, as before
        await h.page.emulateMedia({ colorScheme: "light" });
        await afterTwoFrames(h.page);
        await h.page.emulateMedia({ colorScheme: "dark" });
        await waitFor(async () => (await pageTheme()) === "dark", 3000, "the Mac's dark");
    });

    await t.test("back to System from Settings: the Mac's look as the shell answers", async () => {
        const h = await startHarness({ session: { theme: "dark" } });
        t.after(() => h.close());
        const pageTheme = () => h.page.evaluate(() => document.documentElement.dataset.theme);
        await h.page.emulateMedia({ colorScheme: "dark" });
        await afterTwoFrames(h.page);
        await h.page.click(".titlebar-settings");
        await waitFor(() => h.page.$(".panel"), 3000, "Settings open");

        await h.page.click('.segmented-option:text-is("System")');
        await waitFor(
            () => h.messages.some((m) => m.type === "themePreference" && m.value === "system"),
            3000,
            "System sent",
        );
        // The shell un-pins the window and answers with the Mac's look
        ok(await h.call("set_mac_appearance", { appearance: "light" }));

        assert.equal(await pageTheme(), "light");
        await waitFor(
            () => h.page.evaluate(() => !document.querySelector(".excalidraw.theme--dark")),
            3000,
            "the canvas light too",
        );
    });

    await t.test(
        "the Mac changed while the theme was Dark: back to System, no stale look",
        async () => {
            const h = await startHarness({ session: { theme: "light" } });
            t.after(() => h.close());
            const pageTheme = () => h.page.evaluate(() => document.documentElement.dataset.theme);
            ok(await h.call("set_mac_appearance", { appearance: "light" }));
            ok(await h.call("set_theme_preference", { preference: "dark" }));
            // The Mac turns dark (Auto) while the window is pinned to Dark
            await h.page.emulateMedia({ colorScheme: "dark" });
            await afterTwoFrames(h.page);
            await h.page.click(".titlebar-settings");
            await waitFor(() => h.page.$(".panel"), 3000, "Settings open");

            await h.page.click('.segmented-option:text-is("System")');

            assert.equal(await pageTheme(), "dark", "not the light the shell said before");
            ok(await h.call("set_mac_appearance", { appearance: "dark" }));
            assert.equal(await pageTheme(), "dark");
        },
    );

    await t.test("a theme switch at Home: no card fades from the old theme", async () => {
        const h = await home("light");
        t.after(() => h.close());

        const card = await h.page.evaluate(async () => {
            await window.excalidrawBridge.handle(
                "set_theme_preference",
                JSON.stringify({ preference: "dark" }),
            );
            const e = document.querySelector(".home-card");
            return {
                background: getComputedStyle(e).backgroundColor,
                fades: e.getAnimations().length,
            };
        });

        assert.deepEqual(card, { background: rgb("#2a2a2d"), fades: 0 });
    });

    await t.test("the window's colour: Home's at Home, the canvas's in a note", async () => {
        const h = await home("dark");
        t.after(() => h.close());
        const lastBackground = () =>
            h.messages.filter((m) => m.type === "appearance").at(-1)?.background;
        await waitFor(() => lastBackground(), 3000, "appearance sent");

        assert.equal(lastBackground(), "#1e1e20", "Home");
        ok(await h.call("set_shell_state", NOTE_OPEN));
        await waitFor(() => lastBackground() === "#121212", 3000, "the dark canvas in a note");
        ok(await h.call("set_shell_state", { ...NOTE_OPEN, note: null }));
        await waitFor(() => lastBackground() === "#1e1e20", 3000, "Home again");
    });

    await t.test(
        "Excalidraw's own theme switch is gone: ⌥⇧D leaves the app's theme alone",
        async () => {
            const h = await startHarness({ session: { theme: "light" } });
            t.after(() => h.close());

            await h.page.mouse.click(640, 420);
            await h.page.keyboard.press("Alt+Shift+D");
            await new Promise((r) => setTimeout(r, 300));

            const theme = await h.page.evaluate(() => ({
                page: document.documentElement.dataset.theme,
                canvasDark: !!document.querySelector(".excalidraw.theme--dark"),
            }));
            assert.deepEqual(theme, { page: "light", canvasDark: false });
            assert.deepEqual(
                h.messages.filter((m) => m.type === "themePreference"),
                [],
                "no preference sent",
            );
            assert.deepEqual(await looks(h.page, [[".titlebar", "backgroundColor"]]), [
                rgb("#ffffff"),
            ]);
        },
    );
});

// Figma "Canvas menu (round 2)" S1c–S5: the sidebar is open by default beside a note, its "Notes"
// header has New Note… and Open…, and Home has neither the sidebar nor its toggle.
test("sidebar open by default, its header buttons, none at Home", async (t) => {
    const h = await startHarness({ sidebarClosed: false });
    t.after(() => h.close());
    const p = h.page;
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    const box = (sel) =>
        p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
    const plus = '.shell-sidebar-action[aria-label="New Note…"]';
    const folder = '.shell-sidebar-action[aria-label="Open…"]';

    await t.test("open with no stored choice; the toggle shows it pressed", async () => {
        assert.equal(await p.evaluate(() => localStorage.getItem("invic.sidebarOpen")), null);
        assert.equal(await exists(".shell-sidebar"), true);
        assert.equal(
            await p.evaluate(() =>
                document.querySelector(".titlebar-sidebar-toggle").getAttribute("aria-pressed"),
            ),
            "true",
        );
    });

    await t.test(
        "the header's two 20 pt buttons, on the rows' right edge, centred on Notes",
        async () => {
            const [plusBox, folderBox, row, label] = await Promise.all(
                [plus, folder, ".shell-sidebar-row", ".shell-sidebar-label > span"].map(box),
            );

            assert.deepEqual(
                [plusBox.width, plusBox.height, folderBox.width, folderBox.height],
                [20, 20, 20, 20],
            );
            assert.equal(folderBox.right, row.right, "the folder ends where the rows end");
            assert.equal(folderBox.x - plusBox.right, 2, "2 pt apart");
            assert.equal(plusBox.y + 10, label.y + label.height / 2, "centred on the label");
            assert.equal(plusBox.y, 40 + 12, "the header keeps its 12 pt top padding");
        },
    );

    await t.test("tooltips and what they send", async () => {
        await p.hover(plus);
        await waitFor(
            () => p.evaluate(() => document.querySelector(".mac-tooltip")?.style.opacity === "1"),
            3000,
            "tooltip",
        );
        assert.equal(
            await p.evaluate(() => document.querySelector(".mac-tooltip").textContent),
            "New Note… (⌘N)",
        );
        assert.equal(
            await p.evaluate((s) => document.querySelector(s).dataset.macTip, folder),
            "Open… (⌘O)",
        );

        await p.click(plus);
        await p.click(folder);

        const menus = h.messages.filter((m) => m.type === "menu").map((m) => m.action);
        assert.deepEqual(menus, ["new", "open"]);
    });

    await t.test(
        "the canvas keeps the keyboard: after ＋ and a new note, after switching from a row",
        async () => {
            const activeTool = async () => ok(await h.call("diagnostics")).activeTool;
            const second = {
                name: "second",
                path: "/Users/me/Desktop/second",
                location: "~/Desktop",
                editedAt: Date.now(),
            };
            const both = [...NOTE_OPEN.recentNotes, second];
            const withSecond = {
                ...NOTE_OPEN,
                recentNotes: both,
                project: { ...NOTE_OPEN.project, notes: both },
            };

            // ＋, then the shell opens the new note
            await p.click(plus);
            ok(await h.call("set_shell_state", { ...withSecond, note: second }));
            const isShown = (name) =>
                p.evaluate(
                    (n) =>
                        document
                            .querySelector('.shell-sidebar-row[aria-current="page"]')
                            ?.textContent.startsWith(n),
                    name,
                );
            await waitFor(() => isShown("second"), 3000, "the new note");
            await p.keyboard.press("r");
            await waitFor(async () => (await activeTool()) === "rectangle", 3000, "R after ＋");
            await p.keyboard.press("v");
            await waitFor(async () => (await activeTool()) === "selection", 3000, "V");

            // a sidebar row, then the shell opens that note
            await p.click(".shell-sidebar-row:not(.selected)");
            ok(await h.call("set_shell_state", withSecond));
            await waitFor(() => isShown("test-note"), 3000, "the row's note");
            await p.keyboard.press("r");
            await waitFor(async () => (await activeTool()) === "rectangle", 3000, "R after a row");
            await p.keyboard.press("v");
        },
    );

    await t.test("a keyboard-focused header button still works with Space and Return", async () => {
        const before = h.messages.filter((m) => m.type === "menu").length;

        await p.focus(plus);
        await p.keyboard.press("Space");
        await p.focus(folder);
        await p.keyboard.press("Enter");

        const menus = h.messages.filter((m) => m.type === "menu").slice(before);
        assert.deepEqual(
            menus.map((m) => m.action),
            ["new", "open"],
        );
    });

    await t.test(
        "hover fills a note row and the gear with bg/hover and clears on leaving; none on the selected row or after Settings",
        async () => {
            const second = {
                ...NOTE_OPEN.recentNotes[0],
                name: "second",
                path: "/Users/me/Desktop/second",
            };
            const notes = [...NOTE_OPEN.recentNotes, second];
            ok(
                await h.call("set_shell_state", {
                    ...NOTE_OPEN,
                    project: { ...NOTE_OPEN.project, notes },
                }),
            );
            await waitFor(() => exists(".shell-sidebar-row:not(.selected)"), 3000, "a second row");
            // The hover layer (shell.css): the colour of the element's inset shadow
            const hoverFill = (sel) =>
                p.evaluate(
                    (s) =>
                        getComputedStyle(document.querySelector(s)).boxShadow.match(
                            /rgba?\([^)]*\)/,
                        )?.[0],
                    sel,
                );
            const tokenColour = (name) =>
                p.evaluate((n) => {
                    const probe = document.createElement("div");
                    probe.style.color = `var(${n})`;
                    document.body.append(probe);
                    const colour = getComputedStyle(probe).color;
                    probe.remove();
                    return colour;
                }, name);
            const hoverToken = await tokenColour("--color-bg-hover");
            const transparent = "rgba(0, 0, 0, 0)";
            // The fades (--dur-fast) run to their end: a fixed 250 ms was not always enough on a
            // busy CI runner. A frame first, so a fade the last move starts has started.
            const settle = async () => {
                await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
                await settled(p, ".shell");
            };
            const leave = async () => {
                await p.mouse.move(640, 500);
                await settle();
            };

            for (const sel of [".shell-sidebar-row:not(.selected)", ".titlebar-settings"]) {
                await leave();
                assert.equal(await hoverFill(sel), transparent, `${sel} at rest`);
                await p.hover(sel);
                await settle();
                assert.equal(await hoverFill(sel), hoverToken, `${sel} hovered`);
                await leave();
                assert.equal(await hoverFill(sel), transparent, `${sel} left`);
            }

            await p.hover(".shell-sidebar-row.selected");
            await settle();
            assert.equal(
                await hoverFill(".shell-sidebar-row.selected"),
                transparent,
                "selected: no hover",
            );

            // ＋: a background, not the layer; pressed it is bg/active, not the hover
            const background = (sel) =>
                p.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, sel);
            await p.hover(plus);
            await settle();
            assert.equal(await background(plus), hoverToken, "＋ hovered");
            await p.mouse.down();
            assert.equal(
                await background(plus),
                await tokenColour("--color-bg-active"),
                "＋ pressed",
            );
            await p.mouse.move(640, 500);
            await p.mouse.up();
            await settle();
            assert.equal(await background(plus), transparent, "＋ left");

            // Settings open: the gear's pressed look and no hover over it; closed: nothing stays
            await p.click(".titlebar-settings");
            await waitFor(() => exists(".panel"), 3000, "Settings");
            // The press's fill fades off over the pressed background: read it after
            await settle();
            const gear = () =>
                p.evaluate(
                    () =>
                        getComputedStyle(document.querySelector(".titlebar-settings"))
                            .backgroundColor,
                );
            assert.equal(await gear(), await tokenColour("--color-bg-active"));
            assert.equal(await hoverFill(".titlebar-settings"), transparent, "no hover while open");
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".panel")), 3000, "Settings closed");
            await leave();
            assert.deepEqual(
                [await gear(), await hoverFill(".titlebar-settings")],
                [transparent, transparent],
            );
        },
    );

    await t.test(
        "Home: no sidebar and no toggle; the next note has the sidebar again",
        async () => {
            const lastSidebar = () => h.messages.filter((m) => m.type === "sidebar").at(-1)?.open;

            ok(await h.call("set_shell_state", { ...NOTE_OPEN, note: null }));
            await waitFor(() => exists(".home"), 3000, "Home");
            assert.equal(await exists(".shell-sidebar"), false);
            assert.equal(await exists(".titlebar-sidebar-toggle"), false);
            await waitFor(
                () => lastSidebar() === false,
                3000,
                "View menu told: none shown at Home",
            );

            ok(await h.call("set_shell_state", NOTE_OPEN));
            await waitFor(() => exists(".shell-sidebar"), 3000, "sidebar back");
            assert.equal(await exists(".titlebar-sidebar-toggle"), true);
            await waitFor(() => lastSidebar() === true, 3000, "View menu told: shown again");
            assert.deepEqual(h.errors, []);
        },
    );
});

// The sidebar lists the open note's project (shell.tsx Sidebar; Figma "Project sidebar" P1–P5d, P4d)
test("the project sidebar: header, order, paging, fixed header, long names", async (t) => {
    const lectures = (count, folder = "Lectures") =>
        Array.from({ length: count }, (_, i) => ({
            name: `Lecture ${i + 1}`,
            path: `/Users/me/${folder}/Lecture ${i + 1}`,
            location: `~/${folder}`,
            editedAt: Date.now() - i * 7 * 3_600_000,
        }));
    const found = { state: "found", path: "/Users/me/.local/bin/claude" };
    const stateFor = (notes, open, name = "Lectures") => ({
        note: notes[open],
        recentNotes: [notes[open]],
        project: { name, path: notes[0].path.replace(/\/[^/]+$/, ""), notes },
        claudeCode: found,
    });
    const h = await startHarness({
        session: { shellState: stateFor(lectures(3), 0, "Algorithms") },
        sidebarClosed: false,
    });
    t.after(() => h.close());
    const p = h.page;
    const setState = async (state) => {
        ok(await h.call("set_shell_state", state));
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
    };
    const texts = (sel) =>
        p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent), sel);
    const rowCount = () => p.evaluate(() => document.querySelectorAll(".shell-sidebar-row").length);
    const hasMore = () => p.evaluate(() => !!document.querySelector(".shell-sidebar-more"));
    const box = (sel) =>
        p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await t.test("the header shows the project folder's name, 13 Semibold, primary", async () => {
        assert.deepEqual(await texts(".shell-sidebar-project"), ["Algorithms"]);
        const look = await p.evaluate(() => {
            const s = getComputedStyle(document.querySelector(".shell-sidebar-project"));
            return [s.fontSize, s.fontWeight, s.color];
        });
        assert.deepEqual(look, ["13px", "600", "rgb(27, 27, 31)"]);
        assert.equal(
            await p.evaluate(() => document.querySelector(".shell-sidebar").ariaLabel),
            "Algorithms",
            "the full name for VoiceOver",
        );
        assert.deepEqual(await texts(".shell-sidebar-name"), [
            "Lecture 1",
            "Lecture 2",
            "Lecture 3",
        ]);
        assert.deepEqual(await texts(".shell-sidebar-row.selected .shell-sidebar-name"), [
            "Lecture 1",
        ]);
        assert.equal(await hasMore(), false, "no Show more for 3 notes");
    });

    await t.test("rows keep the shell's order (last edited first) and follow it", async () => {
        const notes = lectures(3);
        // The open note was saved: the shell sends it first
        await setState(stateFor([notes[2], notes[0], notes[1]], 0));
        assert.deepEqual(await texts(".shell-sidebar-name"), [
            "Lecture 3",
            "Lecture 1",
            "Lecture 2",
        ]);
        assert.deepEqual(await texts(".shell-sidebar-row.selected .shell-sidebar-name"), [
            "Lecture 3",
        ]);
    });

    await t.test("10 notes, then Show more adds 10 each time and goes when all show", async () => {
        const notes = lectures(25);
        await setState(stateFor(notes, 0));
        assert.equal(await rowCount(), 10);
        assert.deepEqual(await texts(".shell-sidebar-more"), ["Show more"]);
        const more = await p.evaluate(() => {
            const s = getComputedStyle(document.querySelector(".shell-sidebar-more"));
            return [s.height, s.fontSize, s.fontWeight, s.color];
        });
        assert.deepEqual(more, ["28px", "13px", "400", "rgb(110, 110, 120)"]);
        const lastRow = await box(".shell-sidebar-row:nth-of-type(10)");
        assert.equal((await box(".shell-sidebar-more")).y, lastRow.bottom + 2, "a row below");

        await p.click(".shell-sidebar-more");
        assert.equal(await rowCount(), 20);
        assert.equal(await hasMore(), true);
        // From the keyboard: Show more goes, and the keyboard moves to the first row it revealed
        await p.focus(".shell-sidebar-more");
        await p.keyboard.press("Enter");
        assert.equal(await rowCount(), 25);
        assert.equal(await hasMore(), false, "all shown");
        assert.equal(
            await p.evaluate(
                () => document.activeElement.querySelector(".shell-sidebar-name")?.textContent,
            ),
            "Lecture 21",
        );

        // A save moves the open note to the top: nothing is taken away
        await setState(stateFor([notes[24], ...notes.slice(0, 24)], 0));
        assert.equal(await rowCount(), 25);
    });

    await t.test("another project starts again at 10", async () => {
        await setState(stateFor(lectures(25, "Seminars"), 0, "Seminars"));
        assert.deepEqual(await texts(".shell-sidebar-project"), ["Seminars"]);
        assert.equal(await rowCount(), 10);
    });

    await t.test("the open note #17 starts with 20 shown, in view", async () => {
        await setState(stateFor(lectures(40, "Courses"), 16, "Courses"));
        assert.equal(await rowCount(), 20);
        assert.equal(await hasMore(), true);
        const [row, list] = await Promise.all([
            box(".shell-sidebar-row.selected"),
            box(".shell-sidebar-list"),
        ]);
        assert.ok(row.top >= list.top && row.bottom <= list.bottom, "the open note is visible");
    });

    await t.test(
        "when a save moves the open note to the top, its row stays in view only if it was",
        async () => {
            await p.setViewportSize({ width: 1280, height: 600 });
            const notes = lectures(40, "Saves");
            // The open note is #31; `at(i)` puts it at index i, the others in order
            const open = notes[30];
            const others = notes.filter((n) => n !== open);
            const at = (i) => [...others.slice(0, i), open, ...others.slice(i)];
            const scrollTop = () =>
                p.evaluate(() => document.querySelector(".shell-sidebar-list").scrollTop);
            await setState(stateFor(at(30), 30, "Saves"));
            assert.ok((await scrollTop()) > 0, "scrolled down to the open note");

            await setState(stateFor(at(0), 0, "Saves"));
            assert.equal(await scrollTop(), 0, "followed to the top");

            // The user scrolls the open note out of view; the next move leaves the list alone
            await setState(stateFor(at(30), 30, "Saves"));
            assert.ok((await scrollTop()) > 0, "followed down again");
            await p.evaluate(() => {
                document.querySelector(".shell-sidebar-list").scrollTop = 0;
            });
            await waitFor(
                () => p.evaluate(() => !document.querySelector(".shell-sidebar.scrolled")),
                3000,
                "scrolled away",
            );
            const away = await scrollTop();
            await setState(stateFor(at(29), 29, "Saves"));
            assert.equal(await scrollTop(), away, "not pulled back");
            await p.setViewportSize({ width: 1280, height: 800 });
        },
    );

    await t.test(
        "the header stays while the list scrolls; a hairline only while scrolled",
        async () => {
            await p.setViewportSize({ width: 1280, height: 600 });
            await setState(stateFor(lectures(40, "Long"), 0, "Long"));
            await p.click(".shell-sidebar-more");
            await p.click(".shell-sidebar-more");
            const hairline = () =>
                p.evaluate(
                    () =>
                        getComputedStyle(document.querySelector(".shell-sidebar-label")).boxShadow,
                );
            // The second click scrolled the list to reach Show more (the hairline then comes with
            // the next frame's scroll event): back at the top, it goes again.
            await p.evaluate(() => {
                document.querySelector(".shell-sidebar-list").scrollTop = 0;
            });
            await waitFor(async () => (await hairline()) === "none", 3000, "no hairline at first");
            const header = await box(".shell-sidebar-label");
            assert.equal((await box(".shell-sidebar-list")).y, 40 + 38, "the list starts at 38");

            await p.evaluate(() => {
                document.querySelector(".shell-sidebar-list").scrollTop = 200;
            });
            await waitFor(async () => (await hairline()) !== "none", 3000, "hairline");

            assert.deepEqual(await box(".shell-sidebar-label"), header, "the header stays put");
            assert.equal(await hairline(), "rgb(230, 230, 234) 0px -1px 0px 0px inset");
            assert.equal(header.x, 0);
            assert.equal(header.width, 220, "the sidebar's full width");
            await p.evaluate(() => {
                document.querySelector(".shell-sidebar-list").scrollTop = 0;
            });
            await waitFor(
                async () => (await hairline()) === "none",
                3000,
                "no hairline at the top",
            );
            await p.setViewportSize({ width: 1280, height: 800 });
        },
    );

    const longName = "2026 Q4 Planning and Budget Review";
    const nameX = () =>
        p.evaluate(
            () =>
                new DOMMatrix(
                    getComputedStyle(document.querySelector(".shell-sidebar-project-name"))
                        .transform,
                ).m41,
        );
    const nameClass = () =>
        p.evaluate(() => document.querySelector(".shell-sidebar-project").className);

    await t.test("a name that fits never moves and has no fade", async () => {
        await setState(stateFor(lectures(3), 0, "Algorithms"));
        assert.equal(await nameClass(), "shell-sidebar-project");
        await p.hover(".shell-sidebar-project");
        await wait(1200);
        assert.equal(await nameX(), 0);
        await p.mouse.move(640, 400);
    });

    await t.test(
        "a long name runs to 8 pt before ＋, fades at its end, scrolls on hover",
        async () => {
            await setState(stateFor(lectures(3), 0, longName));
            const [name, plus] = await Promise.all([
                box(".shell-sidebar-project"),
                box('.shell-sidebar-action[aria-label="New Note…"]'),
            ]);
            assert.equal(plus.x - name.right, 8);
            assert.equal(name.x, 20);
            assert.equal(await nameClass(), "shell-sidebar-project fade-end");
            assert.equal(
                await p.evaluate(
                    () => document.querySelector(".shell-sidebar-project").dataset.macTip,
                ),
                undefined,
                "no tooltip while it can scroll",
            );
            const overflow = await p.evaluate(() => {
                const text = document.querySelector(".shell-sidebar-project-name");
                const clip = document.querySelector(".shell-sidebar-project");
                return text.getBoundingClientRect().width - clip.getBoundingClientRect().width;
            });

            await p.hover(".shell-sidebar-project");
            await wait(300);
            assert.equal(await nameX(), 0, "still during the first 500 ms");
            await waitFor(async () => (await nameX()) < 0, 1500, "scrolling");
            // The slide starts at once, the fade with React's next render
            await waitFor(
                async () => (await nameClass()).endsWith("fade-both"),
                1000,
                "both faded",
            );
            // ~30 px/s to the end, which then shows, faded only at the start
            await waitFor(
                async () => (await nameClass()).includes("fade-start"),
                (overflow / 30) * 1000 + 1500,
                "at the end",
            );
            assert.ok(Math.abs((await nameX()) + overflow) < 0.5, "its end is in view");
            // the pause, then back to the start
            await waitFor(async () => (await nameClass()).endsWith("fade-end"), 2500, "back");
            assert.equal(await nameX(), 0);

            // Leaving while it scrolls eases it back
            await p.mouse.move(640, 400);
            await p.hover(".shell-sidebar-project");
            await waitFor(async () => (await nameX()) < -5, 2500, "scrolling again");
            await p.mouse.move(640, 400);
            // The fade changes once the slide has finished, a moment after it reaches 0
            await waitFor(async () => (await nameClass()).endsWith("fade-end"), 2000, "eased back");
            assert.equal(await nameX(), 0);
        },
    );

    await t.test("Reduce Motion: no scrolling; the tooltip has the full name", async () => {
        await p.emulateMedia({ reducedMotion: "reduce" });
        await p.hover(".shell-sidebar-project");
        await wait(1200);
        assert.equal(await nameX(), 0);
        assert.equal(
            await p.evaluate(() => document.querySelector(".shell-sidebar-project").dataset.macTip),
            longName,
        );
        await waitFor(
            () => p.evaluate(() => document.querySelector(".mac-tooltip")?.style.opacity === "1"),
            3000,
            "tooltip",
        );
        assert.equal(
            await p.evaluate(() => document.querySelector(".mac-tooltip").textContent),
            longName,
        );
        await p.mouse.move(640, 400);
        await setState(stateFor(lectures(3), 0, "Algorithms"));
        assert.equal(
            await p.evaluate(() => document.querySelector(".shell-sidebar-project").dataset.macTip),
            undefined,
            "a name that fits needs none",
        );
        await p.emulateMedia({ reducedMotion: "no-preference" });
    });

    await t.test("a row opens its note: openRecentNote with the row's path", async () => {
        await p.click(".shell-sidebar-row:nth-of-type(2)");
        assert.deepEqual(h.messages.filter((m) => m.type === "openRecentNote").at(-1), {
            type: "openRecentNote",
            path: "/Users/me/Lectures/Lecture 2",
        });
        assert.deepEqual(h.errors, []);
    });
});

// The screens around the canvas (shell.tsx): Home, title bar, status bar, sidebar, driven by the
// shell's set_shell_state (contract: mac/Sources/ExcalidrawApp/CanvasController.swift).
test("the screens around the canvas", async (t) => {
    const note = (name, location, editedAt) => ({
        name,
        path: `/Users/me/${name}`,
        location,
        editedAt,
    });
    const recent = [
        note("ai-note-test", "~/Desktop", Date.now()),
        note("Trip plan", "~/Documents/Notes", Date.now() - 86_400_000),
        note("Q4 budget", "~/Documents/Work", Date.now() - 8 * 86_400_000),
        note("Lecture 7 — sorting", "~/Documents/School/Algorithms", Date.now() - 16 * 86_400_000),
        note("Reading list", "~/Documents/Notes", Date.now() - 29 * 86_400_000),
        note("Old one", "~/Desktop", Date.now() - 400 * 86_400_000),
    ];
    const found = { state: "found", path: "/Users/me/.local/bin/claude" };
    const atHome = { note: null, recentNotes: [], claudeCode: found };
    // The sidebar lists the open note's project: here these notes, as if all in one folder
    const inProject = (notes) => ({ name: "me", path: "/Users/me", notes });
    // en-GB: a 24-hour clock, as in Figma's "14:05"
    const h = await startHarness({ session: { shellState: atHome }, locale: "en-GB" });
    t.after(() => h.close());
    const p = h.page;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    const texts = (sel) =>
        p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent), sel);
    const rect = async (sel) => {
        await settled(p, sel);
        return p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
    };
    const sent = (type) => h.messages.filter((m) => m.type === type);
    /** A saved drawing with one solid rectangle, as load_scene_json takes it. */
    const sceneWith = (x, y, width, height) =>
        JSON.stringify({
            type: "excalidraw",
            version: 2,
            appState: {},
            files: {},
            elements: [
                {
                    id: "shape",
                    type: "rectangle",
                    x,
                    y,
                    width,
                    height,
                    angle: 0,
                    strokeColor: "#1e1e1e",
                    backgroundColor: "#a5d8ff",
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
                    boundElements: null,
                    updated: 1,
                    link: null,
                    locked: false,
                },
            ],
        });
    /** Where the blue fill starts and ends along one row of the window (null: nowhere). */
    const blueSpan = async (y) => {
        const png = (await p.screenshot({ clip: { x: 0, y, width: 1280, height: 1 } })).toString(
            "base64",
        );
        return p.evaluate(async (data) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const canvas = Object.assign(document.createElement("canvas"), {
                width: img.width,
                height: 1,
            });
            canvas.getContext("2d").drawImage(img, 0, 0);
            const pixels = canvas.getContext("2d").getImageData(0, 0, img.width, 1).data;
            const blue = [];
            for (let x = 0; x < img.width; x++) {
                const [r, g, b] = pixels.slice(x * 4, x * 4 + 3);
                if (Math.abs(r - 0xa5) < 8 && Math.abs(g - 0xd8) < 8 && Math.abs(b - 0xff) < 8) {
                    blue.push(x);
                }
            }
            return blue.length ? [blue[0], blue.at(-1)] : null;
        }, png);
    };
    const holes = () => sent("titlebarHoles").at(-1)?.rects ?? [];
    const setState = async (state) => {
        ok(await h.call("set_shell_state", state));
        await wait(100);
    };
    /** The colour of one pixel on screen, as "#rrggbb". */
    const screenPixel = async (x, y) => {
        const png = (await p.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString(
            "base64",
        );
        return p.evaluate(async (data) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
            canvas.getContext("2d").drawImage(img, 0, 0);
            const [r, g, b] = canvas.getContext("2d").getImageData(0, 0, 1, 1).data;
            return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
        }, png);
    };

    await t.test("Home 1 from the session: brand, the two cards, no recent notes yet", async () => {
        assert.equal(await exists(".home"), true);
        assert.deepEqual(await texts(".titlebar-title-group"), ["Invic"]);
        assert.deepEqual(await texts(".home-brand"), ["Invic"]);
        assert.deepEqual(await texts(".home-card-label"), ["New Note…⌘N", "Open…⌘O"]);
        assert.deepEqual(await texts(".home-recent-header"), ["Recent notes"]);
        assert.deepEqual(await texts(".home-recent-empty"), [
            "No notes yet. Notes you create or open will show up here.",
        ]);
        // Figma Home 1: a 400 pt column, 300 from the window's top, centred
        const column = await rect(".home-column");
        assert.equal(column.width, 400);
        assert.equal(column.x, (1280 - 400) / 2);
        assert.equal((await rect(".home-brand")).y, 300);
        assert.equal(
            await exists(".shell-canvas[inert]"),
            true,
            "the canvas underneath takes no keys or clicks",
        );
        assert.equal(
            await p.evaluate(() => document.querySelector(".statusbar-path").textContent),
            "",
            "no location",
        );
        assert.equal(await exists(".shell-sidebar"), false);
        assert.equal(await exists(".titlebar-sidebar-toggle"), false, "Home has no sidebar toggle");
        const title = await rect(".titlebar-title");
        assert.equal(Math.round(title.x + title.width / 2), 640, "the title still centred");
        assert.equal(
            await p.evaluate(() => document.activeElement.className),
            "home",
            "Home has the keyboard",
        );
    });

    await t.test(
        "opened outside the app (no shell state in the session): Home, Claude Code being checked",
        async () => {
            const bare = await startHarness({ session: { shellState: undefined } });
            try {
                assert.equal(
                    await bare.page.evaluate(() => !!document.querySelector(".home")),
                    true,
                );
                assert.equal(
                    await bare.page.evaluate(
                        () => document.querySelector(".statusbar-claude-code").textContent,
                    ),
                    "Checking Claude Code…",
                );
            } finally {
                await bare.close();
            }
        },
    );

    await t.test(
        "title bar holes follow set_document_info alone: traffic lights' end, full screen",
        async () => {
            // the toggle is only beside a note
            await setState({ ...atHome, note: recent[0] });
            ok(await h.call("set_document_info", { trafficLightsEnd: 100 }));
            await waitFor(
                () => holes().some((r) => r.join() === "114,6,28,28"),
                3000,
                "toggle 14 after the traffic lights",
            );
            ok(await h.call("set_document_info", { trafficLightsEnd: 100, fullscreen: true }));
            await waitFor(
                () => holes().some((r) => r.join() === "14,6,28,28"),
                3000,
                "toggle at 14 in full screen",
            );
            ok(await h.call("set_document_info", { trafficLightsEnd: 66, fullscreen: false }));
            await waitFor(() => holes().some((r) => r.join() === "80,6,28,28"), 3000, "back at 80");
            assert.equal((await rect(".titlebar-sidebar-toggle")).x, 80);
            await setState(atHome);
            await waitFor(
                () => holes().every((r) => r.join() !== "80,6,28,28"),
                3000,
                "Home: no toggle among the holes",
            );
        },
    );

    await t.test(
        "the hand-drawn font loads at start (Home replaced the welcome screen that loaded it)",
        async () => {
            await waitFor(
                () => p.evaluate(() => document.fonts.check("20px Excalifont")),
                5000,
                "Excalifont",
            );
        },
    );

    await t.test("the cards send New Note… and Open…", async () => {
        await p.click(".home-card:nth-child(1)");
        await p.click(".home-card:nth-child(2)");
        assert.deepEqual(
            sent("menu").map((m) => m.action),
            ["new", "open"],
        );
    });

    await t.test(
        "Home 2: five recent notes, View all (N) shows the rest, a row opens its note",
        async () => {
            await setState({ ...atHome, recentNotes: recent });
            assert.deepEqual(
                await texts(".home-recent-name"),
                recent.slice(0, 5).map((n) => n.name),
            );
            assert.deepEqual(
                await texts(".home-recent-path"),
                recent.slice(0, 5).map((n) => n.location),
            );
            assert.deepEqual(await texts(".home-view-all"), ["View all (6)"]);
            // the row's pressed background reaches 8 px past the column; its text stays on the column's edges
            const [row, name, path, header] = await Promise.all(
                [
                    ".home-recent-row",
                    ".home-recent-name",
                    ".home-recent-path",
                    ".home-recent-header",
                ].map(rect),
            );
            assert.deepEqual([row.x, row.right], [header.x - 8, header.right + 8]);
            assert.deepEqual([name.x, path.right], [header.x, header.right]);
            const label = await p.evaluate(() =>
                document.querySelector(".home-recent-row").getAttribute("aria-label"),
            );
            assert.equal(label, "ai-note-test, ~/Desktop", "read as name, then location");
            await p.click(".home-view-all");
            assert.deepEqual(
                await texts(".home-recent-name"),
                recent.map((n) => n.name),
            );
            assert.equal(await exists(".home-view-all"), false);
            await p.click(".home-recent-row:nth-of-type(2)");
            assert.deepEqual(sent("openRecentNote").at(-1), {
                type: "openRecentNote",
                path: "/Users/me/Trip plan",
            });
        },
    );

    await t.test(
        "opening a note: the drawing loads under Home, at the canvas's real size; then the canvas shows",
        async () => {
            // Home keeps the canvas laid out, so the shell's load_scene_json fits the drawing to the real view
            assert.deepEqual(
                Object.values(await rect(".excalidraw")).slice(0, 4),
                [0, 40, 1280, 734],
            );
            const scene = {
                type: "excalidraw",
                version: 2,
                appState: {},
                files: {},
                elements: [
                    {
                        id: "far",
                        type: "rectangle",
                        x: 3000,
                        y: 2000,
                        width: 400,
                        height: 200,
                        angle: 0,
                        strokeColor: "#1e1e1e",
                        backgroundColor: "#a5d8ff",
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
                        boundElements: null,
                        updated: 1,
                        link: null,
                        locked: false,
                    },
                ],
            };
            ok(await h.call("load_scene_json", { json: JSON.stringify(scene) }));
            await setState({ note: recent[0], recentNotes: recent, claudeCode: found });
            assert.equal(await exists(".home"), false);
            assert.equal(await exists(".shell-canvas[inert]"), false);
            await wait(300);
            assert.equal(
                await screenPixel(640, 40 + 367),
                "#a5d8ff",
                "the drawing is in the middle of the canvas",
            );
            assert.equal(
                await p.evaluate(() =>
                    document.activeElement.classList.contains("excalidraw-container"),
                ),
                true,
                "the canvas has the keyboard",
            );
        },
    );

    await t.test(
        "title bar: the note's name, and “— Edited” while it has unsaved changes",
        async () => {
            assert.deepEqual(await texts(".titlebar-title-group > *"), ["ai-note-test"]);
            await p.mouse.click(640, 600);
            await p.keyboard.press("r");
            await p.mouse.move(300, 300);
            await p.mouse.down();
            await p.mouse.move(360, 350, { steps: 4 });
            await p.mouse.up();
            await waitFor(
                async () => (await texts(".titlebar-edited")).length === 1,
                3000,
                "edited mark",
            );
            assert.deepEqual(await texts(".titlebar-title-group > *"), [
                "ai-note-test",
                "— Edited",
            ]);
            ok(await h.call("mark_saved"));
            await waitFor(
                async () => (await texts(".titlebar-edited")).length === 0,
                3000,
                "saved: no mark",
            );
        },
    );

    await t.test(
        "another note starts without the last note's AI toast; a late answer is ignored",
        async () => {
            await p.click(".ai-button");
            await p.keyboard.type("Hello");
            await p.keyboard.press("Enter");
            await waitFor(() => sent("aiSend").at(-1)?.request === "Hello", 5000, "aiSend");
            ok(await h.call("ai_result", { status: "done", message: "Hi." }));
            await waitFor(() => exists(".ai-toast"), 3000, "toast on the first note");
            // the shell opens another note: the drawing first, then the state that names it
            ok(await h.call("load_scene_json", { json: sceneWith(0, 0, 200, 100) }));
            await setState({ note: recent[1], recentNotes: recent, claudeCode: found });
            assert.equal(await exists(".ai-toast"), false);
            // a request still running is answered after the switch: nobody waits for it any more
            await p.click(".ai-button");
            await p.keyboard.type("Still there?");
            await p.keyboard.press("Enter");
            await waitFor(() => sent("aiSend").at(-1)?.request === "Still there?", 5000, "aiSend");
            ok(await h.call("load_scene_json", { json: sceneWith(0, 0, 200, 100) }));
            await setState({ note: recent[0], recentNotes: recent, claudeCode: found });
            assert.equal(await exists(".ai-pill"), false, "the new note is not busy");
            ok(await h.call("ai_result", { error: "cancelled" }));
            await wait(200);
            assert.equal(await exists(".ai-toast"), false, "the late cancelled answer is ignored");
        },
    );

    await t.test(
        "status bar: the note's location; Claude Code ready, checking, not ready",
        async () => {
            assert.deepEqual(await texts(".statusbar-path"), ["~/Desktop"]);
            const states = [
                ["found", "Claude Code ready", ".statusbar-dot"],
                ["checking", "Checking Claude Code…", ".statusbar-spinner"],
                ["not_found", "Claude Code not ready", ".statusbar-claude-code svg"],
                ["not_signed_in", "Claude Code not ready", ".statusbar-claude-code svg"],
            ];
            for (const [state, text, icon] of states) {
                await setState({
                    note: recent[0],
                    recentNotes: recent,
                    claudeCode: { state, path: null, version: "2.1.332" },
                });
                assert.deepEqual(await texts(".statusbar-claude-code"), [text], state);
                assert.equal(await exists(icon), true, `${state}: ${icon}`);
            }
            // the gear and the status open the page's own panels (part 7): nothing goes to the shell
            const before = h.messages.length;
            await p.click(".titlebar-settings");
            assert.equal(await exists('.panel-overlay[data-panel="settings"]'), true);
            await p.keyboard.press("Escape");
            await p.click(".statusbar-claude-code");
            assert.equal(await exists('.panel-overlay[data-panel="setup"]'), true);
            await p.keyboard.press("Escape");
            assert.equal(await exists(".panel-overlay"), false);
            const toShell = h.messages
                .slice(before)
                .filter((m) => m.type === "menu" || m.type === "openRecentNote");
            assert.deepEqual(toShell, []);
        },
    );

    await t.test(
        "sidebar: closed (the harness's stored choice); the toggle opens it beside the canvas and is remembered",
        async () => {
            assert.equal(await exists(".shell-sidebar"), false);
            await p.click(".titlebar-sidebar-toggle");
            assert.equal(
                await p.evaluate(() =>
                    document.querySelector(".titlebar-sidebar-toggle").getAttribute("aria-pressed"),
                ),
                "true",
            );
            const sidebar = await rect(".shell-sidebar");
            assert.deepEqual(
                [sidebar.x, sidebar.y, sidebar.width, sidebar.height],
                [0, 40, 220, 734],
            );
            await waitFor(
                async () => (await rect(".excalidraw")).x === 220,
                3000,
                "the canvas beside it",
            );
            assert.equal((await rect(".excalidraw")).width, 1280 - 220);
            const toolbar = await rect(".App-toolbar");
            assert.equal(
                toolbar.x + toolbar.width / 2,
                220 + (1280 - 220) / 2,
                "the toolbar centred in the canvas",
            );
            assert.equal(await p.evaluate(() => localStorage.getItem("invic.sidebarOpen")), "true");
            // the toggle is still a clickable place in the title bar row
            await waitFor(
                () =>
                    (sent("titlebarHoles").at(-1)?.rects ?? []).some(
                        (r) => r.join() === "80,6,28,28",
                    ),
                3000,
                "toggle reported",
            );
            const readies = sent("ready").length;
            await p.reload();
            await waitFor(() => sent("ready").length > readies, 20000, "reloaded");
            await setState({
                note: recent[0],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.equal(await exists(".shell-sidebar"), true, "still open after a reload");
        },
    );

    await t.test(
        "sidebar rows: the open note marked; another row opens; the header's ＋ and folder send New and Open",
        async () => {
            assert.deepEqual(await texts(".shell-sidebar-label"), ["me"], "the project's name");
            assert.deepEqual(
                await texts(".shell-sidebar-name"),
                recent.map((n) => n.name),
            );
            assert.deepEqual(await texts(".shell-sidebar-row.selected .shell-sidebar-name"), [
                "ai-note-test",
            ]);
            assert.equal(await exists(".shell-sidebar-open-other"), false, "no Open Other… row");
            const opened = sent("openRecentNote").length;
            await p.click(".shell-sidebar-row.selected");
            assert.equal(sent("openRecentNote").length, opened, "the open note is already shown");
            await p.click(".shell-sidebar-row:nth-of-type(2)");
            assert.deepEqual(sent("openRecentNote").at(-1), {
                type: "openRecentNote",
                path: "/Users/me/Trip plan",
            });
            // the clicked row is marked at once, before the shell answers; the open note stays the current page
            assert.deepEqual(await texts(".shell-sidebar-row.selected .shell-sidebar-name"), [
                "Trip plan",
            ]);
            assert.deepEqual(
                await texts('.shell-sidebar-row[aria-current="page"] .shell-sidebar-name'),
                ["ai-note-test"],
            );
            // no answer (the shell ignored the click): the mark goes back after 1.5 s
            await waitFor(
                async () =>
                    (await texts(".shell-sidebar-row.selected .shell-sidebar-name")).join() ===
                    "ai-note-test",
                2500,
                "the mark back on the open note",
            );
            // a state push about something else (the same note open) keeps the mark on the clicked row
            const marked = () => texts(".shell-sidebar-row.selected .shell-sidebar-name");
            await p.click(".shell-sidebar-row:nth-of-type(2)");
            await setState({
                note: recent[0],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: { ...found, version: "2.1.333" },
            });
            assert.deepEqual(await marked(), ["Trip plan"], "an unrelated push keeps the mark");
            // the clicked note left the list: the mark goes back to the open note
            await setState({
                note: recent[0],
                recentNotes: recent.filter((n) => n !== recent[1]),
                project: inProject(recent.filter((n) => n !== recent[1])),
                claudeCode: found,
            });
            assert.deepEqual(await marked(), ["ai-note-test"], "the clicked note left the list");
            await setState({
                note: recent[0],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.deepEqual(
                await marked(),
                ["ai-note-test"],
                "back in the list, not marked again",
            );
            // the clicked note opens: the mark and the current page are on it
            await p.click(".shell-sidebar-row:nth-of-type(2)");
            await setState({
                note: recent[1],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.deepEqual(await marked(), ["Trip plan"]);
            assert.deepEqual(
                await texts('.shell-sidebar-row[aria-current="page"] .shell-sidebar-name'),
                ["Trip plan"],
            );
            await setState({
                note: recent[0],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.deepEqual(await marked(), ["ai-note-test"], "the next note's own mark");
            const menus = sent("menu").length;
            await p.click('.shell-sidebar-action[aria-label="New Note…"]');
            await p.click('.shell-sidebar-action[aria-label="Open…"]');
            assert.deepEqual(
                sent("menu")
                    .slice(menus)
                    .map((m) => m.action),
                ["new", "open"],
            );
        },
    );

    await t.test(
        "another note opened: its name in the title, its row marked; a note missing from the list",
        async () => {
            await setState({
                note: recent[1],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.deepEqual(await texts(".titlebar-title"), ["Trip plan"]);
            assert.deepEqual(await texts(".shell-sidebar-row.selected .shell-sidebar-name"), [
                "Trip plan",
            ]);
            assert.deepEqual(await texts(".statusbar-path"), ["~/Documents/Notes"]);
            // the open note's folder was deleted meanwhile, so the shell left it out of the list
            await setState({
                note: note("Gone", "~/Desktop", Date.now()),
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
            assert.deepEqual(await texts(".titlebar-title"), ["Gone"]);
            assert.deepEqual(await texts(".shell-sidebar-row.selected"), [], "no row marked");
            assert.deepEqual(
                await texts(".shell-sidebar-name"),
                recent.map((n) => n.name),
            );
            await setState({
                note: recent[0],
                recentNotes: recent,
                project: inProject(recent),
                claudeCode: found,
            });
        },
    );

    await t.test(
        "beside the sidebar, the AI input with nothing selected is centred on the canvas",
        async () => {
            await p.click(".ai-button");
            await waitFor(() => exists(".ai-input"), 3000, "input");
            const input = await rect(".ai-input");
            assert.deepEqual(
                [input.x + input.width / 2, 800 - 26 - input.bottom],
                [220 + (1280 - 220) / 2, 12],
            );
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");
        },
    );

    await t.test("the AI's islands move with the canvas when the sidebar closes", async () => {
        // (the reload above started from an empty drawing)
        const scene = {
            type: "excalidraw",
            version: 2,
            appState: {},
            files: {},
            elements: [
                {
                    id: "box",
                    type: "rectangle",
                    x: 0,
                    y: 0,
                    width: 400,
                    height: 200,
                    angle: 0,
                    strokeColor: "#1e1e1e",
                    backgroundColor: "#a5d8ff",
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
                    boundElements: null,
                    updated: 1,
                    link: null,
                    locked: false,
                },
            ],
        };
        ok(await h.call("load_scene_json", { json: JSON.stringify(scene) }));
        await wait(300);
        await p.mouse.click(220 + (1280 - 220) / 2, 40 + 367);
        await waitFor(() => exists(".ai-floating-button"), 3000, "selected");
        const open = await rect(".ai-floating-button");
        await p.click(".titlebar-sidebar-toggle");
        await waitFor(
            async () => (await rect(".ai-floating-button")).x === open.x - 220,
            3000,
            "moved with the canvas",
        );
        assert.equal((await rect(".ai-floating-button")).y, open.y);
        await p.keyboard.press("Escape");
        await p.click(".titlebar-sidebar-toggle");
        await waitFor(() => exists(".shell-sidebar"), 3000, "open again");
    });

    await t.test("the sidebar's dates: today the time, Yesterday, this year, older", async () => {
        await p.clock.setFixedTime(new Date(2026, 10, 28, 16, 30));
        const at = (...date) => new Date(...date).getTime();
        const dated = [
            note("a", "~", at(2026, 10, 28, 14, 5)),
            note("b", "~", at(2026, 10, 28, 9, 5)),
            note("c", "~", at(2026, 10, 27, 23, 59)),
            note("d", "~", at(2026, 10, 20, 8, 0)),
            note("e", "~", at(2026, 0, 1, 0, 0)),
            note("f", "~", at(2025, 10, 20, 12, 0)),
            note("g", "~", NaN),
        ];
        await setState({
            note: dated[0],
            recentNotes: dated,
            project: inProject(dated),
            claudeCode: found,
        });
        // en-GB (this harness): 24-hour
        assert.deepEqual(await texts(".shell-sidebar-date"), [
            "14:05",
            "9:05",
            "Yesterday",
            "Nov 20",
            "Jan 1",
            "Nov 20, 2025",
            "",
        ]);
    });

    await t.test(
        "with a 12-hour clock (en-US) today's time is written the 12-hour way",
        async () => {
            const edited = { ...NOTE_OPEN.note, editedAt: new Date(2026, 10, 28, 14, 5).getTime() };
            const us = await startHarness({
                session: {
                    shellState: {
                        ...NOTE_OPEN,
                        recentNotes: [edited],
                        project: inProject([edited]),
                    },
                },
                locale: "en-US",
            });
            try {
                await us.page.clock.setFixedTime(new Date(2026, 10, 28, 16, 30));
                await us.page.click(".titlebar-sidebar-toggle");
                ok(
                    await us.call("set_shell_state", {
                        ...NOTE_OPEN,
                        recentNotes: [edited],
                        project: inProject([edited]),
                    }),
                );
                await waitFor(
                    () => us.page.evaluate(() => !!document.querySelector(".shell-sidebar-date")),
                    3000,
                    "sidebar",
                );
                const time = await us.page.evaluate(
                    () => document.querySelector(".shell-sidebar-date").textContent,
                );
                assert.match(time, /^2:05\sPM$/);
            } finally {
                await us.close();
            }
        },
    );

    await t.test(
        "closing the note shows Home again; the sidebar is only beside a note",
        async () => {
            await setState({ ...atHome, recentNotes: recent });
            assert.equal(await exists(".home"), true);
            assert.equal(await exists(".shell-sidebar"), false);
            assert.deepEqual(await texts(".titlebar-title-group"), ["Invic"]);
            assert.equal(await exists(".titlebar-sidebar-toggle"), false, "no toggle at Home");
            assert.equal(
                await p.evaluate(() => localStorage.getItem("invic.sidebarOpen")),
                "true",
                "still remembered",
            );
            assert.equal(
                await p.evaluate(() => document.activeElement.className),
                "home",
                "the keyboard is on Home, not lost",
            );
        },
    );

    await t.test(
        "a note opened from Home with the sidebar remembered open is fitted to the canvas beside it",
        async () => {
            // under Home the canvas already has the width it will have beside the sidebar
            const canvas = await rect(".excalidraw");
            assert.deepEqual([canvas.x, canvas.width], [220, 1280 - 220]);
            ok(await h.call("load_scene_json", { json: sceneWith(0, 0, 3000, 200) }));
            await setState({ note: recent[0], recentNotes: recent, claudeCode: found });
            await wait(300);
            const y = Math.round(canvas.y + canvas.height / 2);
            const [first, last] = await blueSpan(y);
            assert.ok(
                first > 220 && last < 1280 - 1,
                `the whole drawing is in view: blue from ${first} to ${last}`,
            );
            // and at Home, View > Show / Hide Sidebar does nothing (the shell disables it there too)
            await setState({ ...atHome, recentNotes: recent });
            ok(await h.call("view", { action: "toggleSidebar" }));
            await wait(100);
            assert.equal(await p.evaluate(() => localStorage.getItem("invic.sidebarOpen")), "true");
            assert.equal((await rect(".excalidraw")).x, 220);
        },
    );

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// The items of the UI/UX report (H1, M2, M3, M6–M8, M11, M12, L1, L3, L4, L7–L11) and the
// page side of the Edit menu (H3).
test("macOS polish", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const esc = async () => {
        await p.keyboard.press("Escape");
        await wait(300);
    };
    ok(
        await h.call("set_document_info", {
            name: "uiux_test",
            folder: "~/Desktop",
            trafficLightsEnd: 70,
        }),
    );
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                {
                    type: "rectangle",
                    id: "r",
                    x: 0,
                    y: 0,
                    width: 200,
                    height: 90,
                    label: { text: "Box 你好" },
                },
                { type: "ellipse", id: "e", x: 320, y: 0, width: 160, height: 90 },
                { type: "arrow", id: "a", start: { id: "r" }, end: { id: "e" } },
            ],
        }),
    );
    // The AI's result no longer moves the view when it is in sight; the clicks below expect it fitted.
    ok(await h.call("zoom_to_fit"));
    const count = async () => ok(await h.call("status")).elementCount;

    await t.test(
        "menu: only the canvas's items, Mac shortcut symbols, an icon on every item, headings aligned (L1, L7)",
        async () => {
            await p.click(".main-menu-trigger");
            await wait(300);
            const menu = await p.evaluate(() => ({
                items: [...document.querySelectorAll(".dropdown-menu-item__text")].map(
                    (e) => e.textContent,
                ),
                shortcuts: [...document.querySelectorAll(".dropdown-menu-item__shortcut")].map(
                    (e) => e.textContent,
                ),
                noIcon: [...document.querySelectorAll(".dropdown-menu-item")]
                    .filter((e) => !e.querySelector("svg"))
                    .map((e) => e.textContent),
                heading:
                    document
                        .querySelector('[data-testid="canvas-background-label"]')
                        ?.getBoundingClientRect().x +
                    parseFloat(
                        getComputedStyle(
                            document.querySelector('[data-testid="canvas-background-label"]'),
                        ).paddingLeft,
                    ),
                text: document.querySelector(".dropdown-menu-item__text")?.getBoundingClientRect()
                    .x,
                icon: document.querySelector(".dropdown-menu-item__icon")?.getBoundingClientRect()
                    .x,
            }));
            // Figma "Canvas menu (round 2)" M2: notes are in the sidebar and the File menu, the
            // theme in Settings and View > Theme
            assert.deepEqual(menu.items, [
                "Export image...",
                "Command palette",
                "Find on canvas",
                "Help",
                "Reset the canvas",
            ]);
            assert.ok(menu.shortcuts.includes("⇧⌘E"), menu.shortcuts.join(" "));
            assert.ok(!menu.shortcuts.includes("⇧⌘S"), "no Save As: a note is a folder");
            assert.ok(
                menu.shortcuts.every((s) => !/Ctrl|Cmd|Shift|Alt|Option|\+/.test(s)),
                menu.shortcuts.join(" "),
            );
            assert.deepEqual(menu.noIcon, []);
            assert.ok(
                Math.abs(menu.heading - menu.icon) <= 1,
                `heading ${menu.heading}, icons ${menu.icon}`,
            );
            await esc();
        },
    );

    await t.test(
        "command palette opens, with Mac key caps and no stray close button (H1)",
        async () => {
            await p.mouse.move(640, 500);
            await p.keyboard.press("ControlOrMeta+/");
            await waitFor(
                () => p.evaluate(() => !!document.querySelector(".command-palette-dialog")),
                3000,
                "palette",
            );
            await wait(300);
            const palette = await p.evaluate(() => ({
                keys: [...document.querySelectorAll(".command-palette-dialog .shortcut-key")].map(
                    (e) => e.textContent,
                ),
                close: !!document.querySelector(
                    ".Modal:has(.command-palette-dialog) .mac-dialog-close, .command-palette-dialog .mac-dialog-close",
                ),
                items: [...document.querySelectorAll(".command-palette-dialog .command-item")].map(
                    (e) => e.textContent,
                ),
            }));
            assert.ok(palette.keys.length > 5);
            assert.ok(
                palette.keys.every((k) => !/^(Ctrl|Cmd|Shift|Alt)$/.test(k)),
                palette.keys.join(" "),
            );
            assert.equal(palette.close, false);
            assert.ok(
                palette.items.some((i) => i.startsWith("New Note…")),
                "the app's own commands are in it",
            );
            assert.ok(
                !palette.items.some((i) => i.startsWith("Save As")),
                "no Save As: a note is a folder",
            );
            assert.ok(
                !palette.items.some((i) => /theme|dark mode|light mode/i.test(i)),
                `the theme is the app's, not Excalidraw's: ${palette.items.join(" | ")}`,
            );
            await esc();
        },
    );

    await t.test(
        "dialogs: a close button, Help starts on it, room under the title bar (M3, M11, L3)",
        async () => {
            await p.keyboard.press("Shift+?");
            await waitFor(
                () => p.evaluate(() => !!document.querySelector(".HelpDialog")),
                3000,
                "help",
            );
            await wait(300);
            const help = await p.evaluate(() => ({
                focus: document.activeElement?.className,
                top: document.querySelector(".Modal__content").getBoundingClientRect().top,
                keys: [...document.querySelectorAll(".HelpDialog__key")].map((e) => e.textContent),
            }));
            assert.equal(help.focus, "mac-dialog-close");
            const themeRows = await p.evaluate(() =>
                [...document.querySelectorAll(".HelpDialog__shortcut")]
                    .filter((row) => row.textContent.includes("Toggle light/dark theme"))
                    .map((row) => getComputedStyle(row).display),
            );
            assert.deepEqual(themeRows, ["none"], "no ⌥⇧D row: the theme is the app's");
            const links = await p.evaluate(() =>
                [...document.querySelectorAll(".HelpDialog__header a")]
                    .filter((a) => getComputedStyle(a).display !== "none")
                    .map((a) => [a.textContent, a.href, !!a.querySelector("svg")]),
            );
            assert.deepEqual(
                links,
                [
                    [
                        "Found an issue? Submit",
                        "https://github.com/TingGeorge/better-ai-note/issues",
                        true,
                    ],
                ],
                "only our issues link: no Documentation, blog or YouTube",
            );
            assert.ok(help.top >= 60, `dialog top ${help.top}`);
            assert.ok(
                help.keys.every((k) => !/^(Ctrl|Cmd|Shift|Alt|Option)$/.test(k)),
                help.keys.join(" "),
            );
            await p.click(".mac-dialog-close");
            await waitFor(
                () => p.evaluate(() => !document.querySelector(".HelpDialog")),
                3000,
                "help closed",
            );
            await p.click(".main-menu-trigger");
            await p.click('[data-testid="image-export-button"]');
            await waitFor(
                () => p.evaluate(() => !!document.querySelector(".ImageExportModal")),
                3000,
                "export dialog",
            );
            assert.ok(
                await p.evaluate(
                    () => !!document.querySelector(".Modal__content .mac-dialog-close"),
                ),
            );
            await p.click(".mac-dialog-close");
            await waitFor(
                () => p.evaluate(() => !document.querySelector(".ImageExportModal")),
                3000,
                "export closed",
            );
        },
    );

    await t.test("exported files are named after the drawing (M2)", async () => {
        assert.equal(ok(await h.call("diagnostics")).exportName, "uiux_test");
    });

    await t.test(
        "properties panel on the 16 pt edge; Align first when several are selected (M6, M8)",
        async () => {
            await p.mouse.click(640, 700);
            await p.keyboard.press("ControlOrMeta+a");
            await wait(400);
            const panel = await p.evaluate(() => {
                const col = document.querySelector(".App-menu__left");
                const first = [...col.querySelectorAll(".panelColumn > *")]
                    .filter((e) => e.getClientRects().length)
                    .sort(
                        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
                    )[0];
                return {
                    x: col.getBoundingClientRect().x,
                    first: first.querySelector("legend, h3")?.textContent,
                };
            });
            assert.equal(panel.x, 16);
            assert.equal(panel.first, "Align");
        },
    );

    await t.test("right-click menu: 13 px text, Mac shortcuts (M12)", async () => {
        await p.mouse.click(640, 600, { button: "right" });
        await waitFor(
            () => p.evaluate(() => !!document.querySelector(".context-menu")),
            3000,
            "context menu",
        );
        const menu = await p.evaluate(() => ({
            size: getComputedStyle(document.querySelector(".context-menu-item__label")).fontSize,
            shortcuts: [...document.querySelectorAll(".context-menu-item__shortcut")]
                .map((e) => e.textContent)
                .filter(Boolean),
        }));
        assert.equal(menu.size, "13px");
        assert.ok(
            menu.shortcuts.every((s) => !/Ctrl|Cmd|Shift|Alt|Option|\+/.test(s)),
            menu.shortcuts.join(" "),
        );
        await esc();
    });

    await t.test("more tools: the Generate heading lines up with the items (L8)", async () => {
        await p.click(".App-toolbar__extra-tools-trigger");
        await wait(300);
        const x = await p.evaluate(() => {
            const g = [...document.querySelectorAll(".dropdown-menu-container div")].find(
                (d) => d.textContent === "Generate",
            );
            const icon = document.querySelector(
                ".dropdown-menu-container .dropdown-menu-item__icon",
            );
            return [
                g.getBoundingClientRect().x + parseFloat(getComputedStyle(g).paddingLeft),
                icon.getBoundingClientRect().x,
            ];
        });
        assert.ok(Math.abs(x[0] - x[1]) <= 1, `heading ${x[0]}, icons ${x[1]}`);
        await esc();
    });

    await t.test("tooltips on icon buttons (M7)", async () => {
        await p.mouse.click(640, 700);
        await p.hover('.ToolIcon:has([data-testid="toolbar-rectangle"])');
        await waitFor(
            () => p.evaluate(() => document.querySelector(".mac-tooltip")?.style.opacity === "1"),
            3000,
            "tooltip",
        );
        assert.match(
            await p.evaluate(() => document.querySelector(".mac-tooltip").textContent),
            /Rectangle — R/,
        );
        for (const sel of [
            ".main-menu-trigger",
            ".mac-library",
            ".App-toolbar__extra-tools-trigger",
        ]) {
            assert.ok(
                await p.evaluate((s) => !!document.querySelector(s)?.dataset.macTip, sel),
                `${sel} has a tooltip`,
            );
        }
        await p.mouse.move(640, 700);
    });

    await t.test("no-arrowhead button is not drawn as disabled (L11)", async () => {
        await p.mouse.click(640, 700);
        await p.mouse.click(660, 400); // the arrow
        await waitFor(
            () => p.evaluate(() => !!document.querySelector(".iconSelectList")),
            3000,
            "arrowheads",
        );
        const opacity = await p.evaluate(
            () =>
                getComputedStyle(document.querySelector('.iconSelectList svg g[opacity="0.3"]'))
                    .opacity,
        );
        assert.ok(Number(opacity) >= 0.8, `opacity ${opacity}`);
        await p.mouse.click(640, 700);
    });

    await t.test(
        "a long note name is cut short in the title bar, never under its buttons (M1)",
        async () => {
            const name =
                "A very long note name that goes on and on about the quarterly budget and the trip plan";
            ok(
                await h.call("set_shell_state", {
                    ...NOTE_OPEN,
                    note: { ...NOTE_OPEN.note, name },
                }),
            );
            await p.setViewportSize({ width: 960, height: 600 });
            await wait(400);
            const r = await p.evaluate(() => ({
                title: document.querySelector(".titlebar-title").getBoundingClientRect().toJSON(),
                text: document.querySelector(".titlebar-title").textContent,
                toggle: document
                    .querySelector(".titlebar-sidebar-toggle")
                    .getBoundingClientRect()
                    .toJSON(),
                gear: document.querySelector(".titlebar-settings").getBoundingClientRect().toJSON(),
            }));
            assert.equal(r.text, name);
            assert.ok(
                r.title.left >= r.toggle.right && r.title.right <= r.gear.left,
                JSON.stringify(r),
            );
            const cut = await p.evaluate(() => {
                const title = document.querySelector(".titlebar-title");
                return (
                    title.scrollWidth > title.clientWidth &&
                    getComputedStyle(title).textOverflow === "ellipsis"
                );
            });
            assert.ok(cut, "the name is cut short with an ellipsis");
            ok(await h.call("set_shell_state", NOTE_OPEN));
            await p.setViewportSize({ width: 1280, height: 800 });
            await wait(300);
        },
    );

    await t.test("Edit menu on the canvas: select all, copy, paste, undo (H3)", async () => {
        await p.mouse.click(640, 700);
        const before = await count();
        ok(await h.call("edit", { action: "selectAll" }));
        await wait(200);
        await waitFor(
            () => h.messages.filter((m) => m.type === "editState").at(-1)?.hasSelection,
            3000,
            "selection reported",
        );
        const copied = ok(await h.call("edit", { action: "copy" }));
        const text = copied.clipboard["text/plain"];
        assert.match(text, /"type":\s*"excalidraw\/clipboard"/);
        await p.mouse.move(640, 600);
        ok(await h.call("edit", { action: "paste", text }));
        await waitFor(
            async () => (await count()) === before * 2,
            3000,
            `pasted (${await count()} of ${before * 2})`,
        );
        const state = h.messages.filter((m) => m.type === "editState").at(-1);
        assert.equal(state.canUndo, true);
        ok(await h.call("edit", { action: "undo" }));
        await waitFor(async () => (await count()) === before, 3000, "undone");
        ok(await h.call("edit", { action: "redo" }));
        await waitFor(async () => (await count()) === before * 2, 3000, "redone");
        ok(await h.call("edit", { action: "undo" }));
        await waitFor(async () => (await count()) === before, 3000, "undone again");
    });

    await t.test("Edit menu while typing: WebKit's own text editing (H3)", async () => {
        await p.evaluate(() => {
            const input = document.createElement("textarea");
            input.id = "probe";
            document.body.appendChild(input);
            input.focus();
        });
        assert.deepEqual(ok(await h.call("edit", { action: "copy" })), { native: true });
        await waitFor(
            () => h.messages.filter((m) => m.type === "editState").at(-1)?.textEditing === true,
            3000,
            "typing reported",
        );
        await p.evaluate(() => document.getElementById("probe").remove());
        await waitFor(
            () => h.messages.filter((m) => m.type === "editState").at(-1)?.textEditing === false,
            3000,
            "typing done",
        );
    });

    await t.test("View menu: zoom and dark mode; export follows the theme (L2, L4)", async () => {
        ok(await h.call("view", { action: "actualSize" }));
        await wait(200);
        const z0 = await p.evaluate(
            () => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent,
        );
        ok(await h.call("view", { action: "zoomIn" }));
        await wait(200);
        const z1 = await p.evaluate(
            () => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent,
        );
        assert.notEqual(z0, z1, `zoom ${z0} -> ${z1}`);
        ok(await h.call("view", { action: "actualSize" }));
        await wait(200);
        assert.equal(
            await p.evaluate(
                () => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent,
            ),
            "100%",
        );
        ok(await h.call("view", { action: "toggleTheme" }));
        await waitFor(
            () => h.messages.some((m) => m.type === "themePreference" && m.value === "dark"),
            3000,
            "preference sent",
        );
        const s = ok(await callAsApp(h, "get_scene"));
        assert.equal(s.theme, "dark");
        await waitFor(
            async () => ok(await h.call("diagnostics")).exportWithDarkMode === true,
            3000,
            "dark export",
        );
        ok(await h.call("set_theme_preference", { preference: "light" }));
        await waitFor(
            async () => ok(await callAsApp(h, "get_scene")).theme === "light",
            3000,
            "light again",
        );
    });

    await t.test(
        "agents' hand-drawn text uses Excalifont (Chinese falls back to Xiaolai) (L10)",
        async () => {
            const res = ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        { type: "text", id: "zh", x: 0, y: 300, text: "你好 hello", fontFamily: 1 },
                    ],
                }),
            );
            const el = JSON.parse(ok(await h.call("get_scene_json")).json).elements.find(
                (e) => e.id === "zh",
            );
            assert.equal(el.fontFamily, 5, JSON.stringify(res));
        },
    );

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// The AI flow (ai.tsx): the page posts one aiSend to the app and shows the app's ai_result.
test("AI requests", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const sends = () => h.messages.filter((m) => m.type === "aiSend");
    const text = (sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    const rect = async (sel) => {
        await settled(p, sel);
        return p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
    };
    // The canvas itself (status), not the AI's draft.
    const count = async () => ok(await h.call("status")).elementCount;
    const pngSize = (base64) => {
        const bytes = Buffer.from(base64, "base64");
        assert.equal(bytes.subarray(1, 4).toString(), "PNG", "screenshot is a PNG");
        return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    };
    /** The colour of one pixel of a PNG (base64), as "#rrggbb". */
    const pngPixel = (base64, x, y) =>
        p.evaluate(
            async ([data, x, y]) => {
                const img = new Image();
                img.src = `data:image/png;base64,${data}`;
                await img.decode();
                const canvas = Object.assign(document.createElement("canvas"), {
                    width: img.width,
                    height: img.height,
                });
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0);
                const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
                return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
            },
            [base64, x, y],
        );
    const toast = async () => ({
        message: await text(".ai-toast-message"),
        action: await text(".ai-toast-action"),
    });
    /**
     * Opens the input, or puts the keyboard back in the one the last result left open, with what
     * is in it selected (a failed or cancelled request stays there): typing replaces it.
     */
    const openInput = async () => {
        if (await exists(".ai-input")) {
            await p.click(".ai-input textarea");
            await p.keyboard.press("ControlOrMeta+a");
        } else {
            await p.click(".ai-button");
        }
    };
    const ask = async (request) => {
        await openInput();
        await p.keyboard.type(request);
        await p.keyboard.press("Enter");
        await waitFor(() => sends().at(-1)?.request === request, 5000, `aiSend "${request}"`);
        return sends().at(-1);
    };
    const answer = async (result) => {
        ok(await h.call("ai_result", result));
        await waitFor(() => exists(".ai-toast"), 3000, "toast");
        return toast();
    };
    const pressComposing = (key) =>
        p.evaluate(
            (key) =>
                document
                    .querySelector(".ai-input textarea")
                    .dispatchEvent(
                        new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true }),
                    ),
            key,
        );
    // The canvas starts under the 40 pt title bar: scrolled up by as much, screen = canvas coordinates.
    await p.mouse.move(640, 400);
    await p.mouse.wheel(0, 40);
    await new Promise((r) => setTimeout(r, 300));

    await t.test(
        "the toolbar's AI button opens the input; nothing selected: centred, no chip, Send disabled",
        async () => {
            assert.equal(
                await exists(".App-toolbar .ai-button"),
                true,
                "AI button is in the toolbar",
            );
            assert.equal(
                await exists('[role="status"]'),
                true,
                "the live region is there before anything happens",
            );
            await p.click(".ai-button");
            await waitFor(() => exists(".ai-input"), 3000, "input");
            await settled(p, ".ai-input");
            const input = await p.evaluate(() => ({
                placeholder: document.querySelector(".ai-input textarea").placeholder,
                label: document.querySelector(".ai-input textarea").getAttribute("aria-label"),
                expanded: document.querySelector(".ai-button").getAttribute("aria-expanded"),
                chip: !!document.querySelector(".ai-chip"),
                sendDisabled: document.querySelector(".ai-send").disabled,
                focused: document.activeElement === document.querySelector(".ai-input textarea"),
                centre: (() => {
                    const r = document.querySelector(".ai-input").getBoundingClientRect();
                    return [r.x + r.width / 2, 800 - 26 - r.bottom, r.width, r.height];
                })(),
            }));
            assert.deepEqual(input, {
                placeholder: "Ask AI…",
                label: "Ask AI",
                expanded: "true",
                chip: false,
                sendDisabled: true,
                focused: true,
                centre: [640, 12, 460, 44], // 12 pt above the status bar
            });
            await p.keyboard.type("   ");
            assert.equal(
                await p.evaluate(() => document.querySelector(".ai-send").disabled),
                true,
                "blank text can't be sent",
            );
            await p.click(".ai-icon-button[aria-label='Voice input']");
            assert.equal(await exists(".ai-input"), true, "the microphone keeps the input open");
            const focused = await p.evaluate(() => document.activeElement.tagName);
            assert.equal(focused, "TEXTAREA", "clicking it keeps the text field focused");
            // Escape that cancels an input method's candidate doesn't close the input
            await pressComposing("Escape");
            await wait(200);
            assert.equal(await exists(".ai-input"), true);
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".ai-input")), 3000, "closed with Escape");
            assert.equal(
                await p.evaluate(() =>
                    document.querySelector(".ai-button").getAttribute("aria-expanded"),
                ),
                "false",
            );
        },
    );

    await t.test(
        "an empty canvas with nothing selected still sends a screenshot of the view",
        async () => {
            await p.click(".ai-button");
            await p.keyboard.type("Draw a cat");
            // Enter that confirms an input method's candidate is not a send
            await pressComposing("Enter");
            await wait(200);
            assert.equal(sends().length, 0);
            await p.keyboard.press("Enter");
            await waitFor(() => sends().length === 1, 5000, "aiSend");
            const sent = sends()[0];
            assert.deepEqual([sent.request, sent.selectedIds], ["Draw a cat", []]);
            assert.deepEqual(
                pngSize(sent.screenshot),
                [1280, 800 - 40 - 26],
                "the visible canvas (between the bars)",
            );
            assert.equal(await text(".ai-pill-label"), "AI is working…");
            assert.equal(await exists(".ai-input"), false);
            assert.equal(
                await exists(".ai-placeholder"),
                false,
                "no placeholder without handed-over elements",
            );
            const busy = await answer({ error: "busy", message: "another request is running" });
            assert.deepEqual(busy, {
                message: "The AI is still working on another request.",
                action: null,
            });
            assert.equal(await exists(".ai-pill"), false);
            const inLiveRegion = await p.evaluate(
                () => !!document.querySelector('[role="status"] .ai-toast'),
            );
            assert.equal(inLiveRegion, true, "in the live region");
        },
    );

    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                {
                    type: "rectangle",
                    id: "box",
                    x: 200,
                    y: 300,
                    width: 200,
                    height: 100,
                    backgroundColor: "#a5d8ff",
                    fillStyle: "solid",
                },
            ],
        }),
    );
    /** A selection shows the floating AI button, or the chip in the input the last result left open. */
    const showsSelection = async () =>
        (await exists(".ai-floating-button")) || (await exists(".ai-chip"));
    const select = async () => {
        await p.mouse.click(300, 350);
        await waitFor(showsSelection, 3000, "selected");
    };

    await t.test("typing in the input doesn't reach the canvas", async () => {
        await p.mouse.click(700, 600);
        await openInput();
        await p.keyboard.type("r2 x");
        await p.keyboard.press("Backspace");
        assert.equal(ok(await h.call("diagnostics")).activeTool, "selection");
        assert.equal(await count(), 1);
        assert.equal(
            await p.evaluate(() => document.querySelector(".ai-input textarea").value),
            "r2 ",
        );
        await p.fill(".ai-input textarea", "");
        await p.click(".ai-button");
        await waitFor(async () => !(await exists(".ai-input")), 3000, "toggled closed");
    });

    await t.test("keys reach the canvas again once the input closes", async () => {
        await select();
        await p.click(".ai-floating-button");
        await waitFor(() => exists(".ai-input"), 3000, "input");
        await p.click(".ai-chip");
        const focused = await p.evaluate(() => document.activeElement.tagName);
        assert.equal(focused, "TEXTAREA", "clicking the chip keeps the field focused");
        await p.keyboard.press("Escape");
        await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");
        await p.keyboard.press("Delete");
        await waitFor(async () => (await count()) === 0, 3000, "Delete reached the canvas");
        ok(await h.call("edit", { action: "undo" }));
        await waitFor(async () => (await count()) === 1, 3000, "box back");
    });

    await t.test(
        "the field wraps and grows to 5 lines, then scrolls; Shift+Enter is a new line, Enter sends",
        async () => {
            const field = () =>
                p.evaluate(() => {
                    const f = document.querySelector(".ai-input textarea");
                    return {
                        value: f.value,
                        scrolls: f.scrollHeight > f.clientHeight,
                        sideways: f.scrollWidth > f.clientWidth,
                    };
                });
            /** Types the lines with Shift+Enter between them; returns the input's height after each. */
            const typeLines = async (lines) => {
                const heights = [];
                for (const [i, line] of lines.entries()) {
                    if (i > 0) {
                        await p.keyboard.press("Shift+Enter");
                    }
                    await p.keyboard.type(line);
                    heights.push((await rect(".ai-input")).height);
                }
                return heights;
            };
            const sendsBefore = sends().length;

            // Nothing selected: centred at the bottom, it grows up (the bottom stays)
            await p.mouse.click(700, 600);
            await p.click(".ai-button");
            await waitFor(() => exists(".ai-input"), 3000, "input");
            const oneLine = await rect(".ai-input");
            assert.equal(oneLine.height, 44);
            await p.keyboard.type("Draw a flow chart of the sign-up steps ".repeat(3));
            const wrapped = await rect(".ai-input");
            assert.ok(wrapped.height > 44, `long text wraps: ${wrapped.height}`);
            assert.equal((wrapped.height - 44) % 18, 0, "whole lines of 18 pt");
            assert.equal(wrapped.bottom, oneLine.bottom, "centred: it grows up");
            assert.equal((await field()).sideways, false, "no sideways scroll");

            await p.fill(".ai-input textarea", "");
            const heights = await typeLines(["1", "2", "3", "4", "5", "6", "7"]);
            assert.deepEqual(
                heights,
                [44, 62, 80, 98, 116, 116, 116],
                "1 to 5 lines, then no more",
            );
            assert.deepEqual(await field(), {
                value: "1\n2\n3\n4\n5\n6\n7",
                scrolls: true,
                sideways: false,
            });
            assert.equal((await rect(".ai-input")).bottom, oneLine.bottom);
            assert.equal(sends().length, sendsBefore, "Shift+Enter doesn't send");

            // Pasted text keeps its new lines; ⌥Enter is a new line too (the Mac's way where Return
            // sends); ⌘Enter sends it as it is, like Enter
            await p.fill(".ai-input textarea", "");
            await p.keyboard.insertText("First line\nSecond line");
            assert.equal((await rect(".ai-input")).height, 62);
            await p.keyboard.press("Alt+Enter");
            await p.keyboard.type("Third");
            assert.equal((await field()).value, "First line\nSecond line\nThird");
            assert.equal(sends().length, sendsBefore, "⌥Enter doesn't send");
            await p.keyboard.press("ControlOrMeta+Enter");
            await waitFor(() => sends().length === sendsBefore + 1, 5000, "aiSend");
            assert.equal(sends().at(-1).request, "First line\nSecond line\nThird");
            await answer({ status: "done", message: "Done." });
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");

            // Under a selection the top stays, so the selection stays in sight: it grows down
            await select();
            await p.click(".ai-floating-button");
            await waitFor(() => exists(".ai-input"), 3000, "input");
            await typeLines(["1", "2", "3", "4", "5"]);
            const underSelection = await rect(".ai-input");
            assert.deepEqual(
                [underSelection.top, underSelection.height],
                [400 + 4 + 12, 116],
                "12 pt under the selection outline, 5 lines",
            );
            // G3: the chip by the first line, Send by the last
            const chip = await rect(".ai-chip");
            const send = await rect(".ai-send");
            assert.deepEqual(
                [chip.top - underSelection.top, underSelection.bottom - send.bottom],
                [10, 6],
            );
            await p.fill(".ai-input textarea", "");
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");
        },
    );

    await t.test(
        "with a selection: floating button, input under it with the chip, send with ids and a cropped picture",
        async () => {
            await select();
            const button = await rect(".ai-floating-button");
            // 8 pt right of the selection outline (4 pt outside the box), 36 pt above its top
            assert.deepEqual([button.x, button.y, button.width], [400 + 4 + 8, 300 - 4 - 36, 28]);
            await p.click(".ai-floating-button");
            await waitFor(() => exists(".ai-input"), 3000, "input");
            await settled(p, ".ai-input");
            const input = await p.evaluate(() => ({
                chip: document.querySelector(".ai-chip")?.textContent,
                placeholder: document.querySelector(".ai-input textarea").placeholder,
                rect: (({ x, y }) => [x, y])(
                    document.querySelector(".ai-input").getBoundingClientRect(),
                ),
            }));
            assert.deepEqual(input, {
                chip: "1 selected",
                placeholder: "Ask AI about the selection…",
                rect: [196, 400 + 4 + 12],
            });
            assert.equal(
                await exists(".ai-floating-button"),
                false,
                "the input takes the floating button's place",
            );
            // Excalidraw's properties panel covers the input where they overlap
            const panel = await rect(".App-menu__left");
            assert.ok(panel.right > 206 && panel.bottom > 430, `panel ${JSON.stringify(panel)}`);
            assert.equal(
                await p.evaluate(
                    () => !!document.elementFromPoint(206, 430).closest(".App-menu__left"),
                ),
                true,
            );
            // keys typed in the input never reach the selected box
            await p.keyboard.press("Delete");
            await p.keyboard.press("Backspace");
            await p.keyboard.type("v");
            assert.equal(await count(), 1, "the box is still there");
            assert.equal(ok(await h.call("diagnostics")).activeTool, "selection");
            await p.fill(".ai-input textarea", "");
            await p.keyboard.type("Make it blue");
            await p.click(".ai-send");
            await waitFor(() => sends().at(-1)?.request === "Make it blue", 5000, "aiSend");
            const sent = sends().at(-1);
            assert.deepEqual([sent.request, sent.selectedIds], ["Make it blue", ["box"]]);
            const [w, h2] = pngSize(sent.screenshot);
            // the box plus 40 on each side (and Excalidraw's stroke)
            assert.ok(Math.abs(w - 280) <= 4 && Math.abs(h2 - 180) <= 4, `${w}x${h2}`);
            assert.equal(
                await pngPixel(sent.screenshot, 140, 90),
                "#a5d8ff",
                "the box in the middle",
            );
            assert.equal(await pngPixel(sent.screenshot, 5, 5), "#ffffff", "the margin around it");
            const focused = await p.evaluate(() =>
                document.activeElement.classList.contains("excalidraw-container"),
            );
            assert.equal(focused, true, "keyboard back on the canvas");
        },
    );

    await t.test(
        "working: the pill, no placeholder before the AI draws; Cancel waits for the app's answer",
        async () => {
            assert.equal(await text(".ai-pill-label"), "AI is working…");
            assert.equal(await exists(".ai-locked"), true, "the veil on the handed-over box");
            assert.equal(await exists(".ai-placeholder"), false, "no guess where the result goes");
            await p.click(".ai-button");
            await wait(200);
            assert.equal(await exists(".ai-input"), false, "no second request while one runs");
            await p.click(".ai-pill-cancel");
            await waitFor(() => h.messages.some((m) => m.type === "aiCancel"), 3000, "aiCancel");
            assert.equal(await exists(".ai-pill"), true, "still working until the app answers");
            const cancelled = await answer({ error: "cancelled" });
            assert.deepEqual(cancelled, {
                message: "Cancelled. Nothing on the canvas was changed.",
                action: null,
            });
            assert.equal(await exists(".ai-locked:not([data-leaving])"), false);
            assert.equal(await exists(".ai-placeholder"), false, "a request that drew nothing");
            // the veil's copy dissolves (ai.css, 180 ms)
            await waitFor(async () => !(await exists(".ai-locked")), 1000, "the veil gone");
        },
    );

    await t.test(
        "memory_status: the pill reads Organizing memory… only while the request waits for it",
        async () => {
            ok(await h.call("memory_status", { organizing: true }));
            await ask("Wait for the memory");
            assert.equal(
                await text(".ai-pill-label"),
                "AI is working…",
                "ignored before the request, normal label first",
            );
            ok(await h.call("memory_status", { organizing: true }));
            await waitFor(
                async () => (await text(".ai-pill-label")) === "Organizing memory…",
                3000,
                "organizing label",
            );
            ok(await h.call("memory_status", { organizing: false }));
            await waitFor(
                async () => (await text(".ai-pill-label")) === "AI is working…",
                3000,
                "working label again",
            );
            ok(await h.call("memory_status", { organizing: true }));
            await waitFor(
                async () => (await text(".ai-pill-label")) === "Organizing memory…",
                3000,
                "organizing again",
            );
            const cancels = () => h.messages.filter((m) => m.type === "aiCancel").length;
            const cancelsBefore = cancels();
            await p.click(".ai-pill-cancel");
            await waitFor(
                () => cancels() === cancelsBefore + 1,
                3000,
                "Cancel still works while organizing",
            );
            await answer({ error: "cancelled" });
            await ask("The next request");
            assert.equal(
                await text(".ai-pill-label"),
                "AI is working…",
                "a new request starts with the working label",
            );
            await answer({ error: "cancelled" });
        },
    );

    await t.test(
        "failed, Try Again sends the same request; done shows the reply, clears the selection, Undo undoes",
        async () => {
            await select();
            await openInput();
            await p.keyboard.type("Add a title");
            await p.keyboard.press("Enter");
            await waitFor(() => sends().at(-1)?.request === "Add a title", 5000, "aiSend");
            const sentBefore = sends().length;
            const failed = await answer({
                error: "agent_failed",
                reason: "crashed",
                message: "The agent crashed: boom",
            });
            assert.deepEqual(failed, {
                message: "The AI stopped unexpectedly.",
                action: "Try Again",
            });
            await p.click(".ai-toast-action");
            await waitFor(() => sends().length === sentBefore + 1, 5000, "sent again");
            assert.deepEqual(
                [sends().at(-1).request, sends().at(-1).selectedIds],
                ["Add a title", ["box"]],
            );
            // what the AI's tools would do meanwhile
            const title = { type: "text", id: "title", x: 200, y: 250, text: "Title" };
            ok(await h.call("add_elements", { elements: [title] }));
            const done = await answer({
                status: "done",
                message: "I added a title above the box.",
            });
            assert.deepEqual(done, { message: "I added a title above the box.", action: "Undo" });
            await waitFor(
                () =>
                    h.messages.filter((m) => m.type === "editState").at(-1)?.hasSelection === false,
                3000,
                "nothing selected (Figma Canvas 8)",
            );
            assert.equal(await exists(".ai-floating-button"), false);
            await p.click(".ai-toast-action");
            await waitFor(async () => (await count()) === 1, 3000, "undone");
            assert.equal(await exists(".ai-toast:not([data-leaving])"), false);
            // its copy leaves (ai.css, 120 ms)
            await waitFor(async () => !(await exists(".ai-toast")), 1000, "the toast gone");
        },
    );

    await t.test(
        "a toast that goes leaves a copy for its exit: never read, never in the way, then removed",
        async () => {
            await ask("Add a dot");
            const dot = {
                type: "ellipse",
                id: "undone-dot",
                x: 600,
                y: 200,
                width: 20,
                height: 20,
            };
            ok(await h.call("add_elements", { zoom_to_fit: false, elements: [dot] }));
            assert.equal(
                (await answer({ status: "done", message: "I added a dot." })).action,
                "Undo",
            );
            await settled(p, ".ai-toast");
            const copy = await p.evaluate(async () => {
                document.querySelector(".ai-toast-action").click();
                await new Promise((r) => requestAnimationFrame(r));
                const toast = document.querySelector(".ai-toast");
                const r = toast.getBoundingClientRect();
                const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                return {
                    leaving: toast.hasAttribute("data-leaving"),
                    ariaHidden: toast.getAttribute("aria-hidden"),
                    inert: toast.inert,
                    pointerEvents: getComputedStyle(toast).pointerEvents,
                    animations: toast.getAnimations().map((a) => a.animationName),
                    withId: !!toast.querySelector("[id]"),
                    clickGoesThrough: !hit?.closest(".ai-toast"),
                };
            });
            assert.deepEqual(copy, {
                leaving: true,
                ariaHidden: "true",
                inert: true,
                pointerEvents: "none",
                animations: ["ai-toast-out"],
                withId: false,
                clickGoesThrough: true,
            });
            await waitFor(
                async () => !(await exists(".ai-toast")),
                1000,
                "the copy removed after its exit",
            );
            await waitFor(async () => (await count()) === 1, 3000, "undone");
        },
    );

    await t.test(
        "Reduce Motion: the toast and the input only fade in; nothing moves, scales or blurs",
        async () => {
            // The toast at the bottom (the input closed), then the input opened again: each at its first frame.
            const firstFrames = async () => {
                await ask("Say hi");
                await answer({ status: "done", message: "Hi." });
                // Escape in the same evaluate as the reading: on a slow machine the toast's enter
                // animation could be over (and gone) by the next round trip
                return p.evaluate(async () => {
                    const escapeKey = new KeyboardEvent("keydown", {
                        key: "Escape",
                        bubbles: true,
                    });
                    document.querySelector(".ai-input textarea").dispatchEvent(escapeKey);
                    await new Promise((r) => requestAnimationFrame(r));
                    if (document.querySelector(".ai-input")) {
                        throw new Error("Escape did not close the input");
                    }
                    const firstFrame = (el) => {
                        const animations = el.getAnimations();
                        for (const a of animations) {
                            a.pause();
                            a.currentTime = 0;
                        }
                        const { opacity, transform, filter } = getComputedStyle(el);
                        for (const a of animations) {
                            a.play();
                        }
                        return { opacity, transform, filter };
                    };
                    const toast = firstFrame(document.querySelector(".ai-toast"));
                    document.querySelector(".ai-button").click();
                    await new Promise((r) => requestAnimationFrame(r));
                    return { toast, input: firstFrame(document.querySelector(".ai-input")) };
                });
            };

            assert.deepEqual(
                await firstFrames(),
                {
                    toast: {
                        opacity: "0",
                        transform: "matrix(0.96, 0, 0, 0.96, 0, 0)",
                        filter: "blur(2px)",
                    },
                    input: { opacity: "0", transform: "matrix(1, 0, 0, 1, 0, 4)", filter: "none" },
                },
                "the motion this test would catch",
            );
            await p.emulateMedia({ reducedMotion: "reduce" });
            try {
                assert.deepEqual(await firstFrames(), {
                    toast: { opacity: "0", transform: "none", filter: "none" },
                    input: { opacity: "0", transform: "none", filter: "none" },
                });
            } finally {
                await p.emulateMedia({ reducedMotion: null });
            }
        },
    );

    await t.test(
        "the centred input opening where the toast is takes its place at once: no copy over it",
        async () => {
            await ask("Say hi");
            await answer({ status: "done", message: "Hi." });
            await p.keyboard.press("Escape");
            await waitFor(
                async () => !(await exists(".ai-input")),
                3000,
                "input closed, the toast at the bottom",
            );
            await settled(p, ".ai-toast");
            const opened = await p.evaluate(async () => {
                let copies = 0;
                const observer = new MutationObserver(() => {
                    copies += document.querySelectorAll(".ai-toast[data-leaving]").length;
                });
                observer.observe(document.body, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                });
                document.querySelector(".ai-button").click();
                await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                observer.disconnect();
                return { centred: !!document.querySelector(".ai-input.centred"), copies };
            });
            assert.deepEqual(opened, { centred: true, copies: 0 });
        },
    );

    await t.test(
        "a toast that has come in keeps no transform or filter (blurry text in WebKit), and moving " +
            "to the bottom does not play its enter again",
        async () => {
            await ask("Say hi");
            await answer({ status: "done", message: "Hi." });
            await settled(p, ".ai-toast");
            await p.keyboard.press("Escape");
            await waitFor(
                async () => !(await exists(".ai-input")),
                3000,
                "input closed, the toast at the bottom",
            );
            const toast = await p.evaluate(() => {
                const el = document.querySelector(".ai-toast");
                const { transform, filter } = getComputedStyle(el);
                return {
                    animations: el.getAnimations().map((a) => a.animationName),
                    transform,
                    filter,
                };
            });
            assert.deepEqual(toast, { animations: [], transform: "none", filter: "none" });
            await p.click(".ai-button");
        },
    );

    await t.test(
        "after a result the input stays open and focused under the toast: ask again without the AI button",
        async () => {
            await ask("Add a square");
            const square = {
                type: "rectangle",
                id: "square",
                x: 500,
                y: 300,
                width: 60,
                height: 60,
            };
            ok(await h.call("add_elements", { elements: [square] }));
            assert.equal(
                (await answer({ status: "done", message: "I added a square." })).action,
                "Undo",
            );

            const input = await p.evaluate(() => ({
                focused: document.activeElement === document.querySelector(".ai-input textarea"),
                value: document.querySelector(".ai-input textarea").value,
                expanded: document.querySelector(".ai-button").getAttribute("aria-expanded"),
            }));
            assert.deepEqual(
                input,
                { focused: true, value: "", expanded: "true" },
                "open, focused, empty for the next question",
            );
            // nothing is selected after a done result: the input is centred at the bottom, the toast 12 pt above it
            assert.equal((await rect(".ai-input")).top - (await rect(".ai-toast")).bottom, 12);
            await p.keyboard.type("Now make it red");
            assert.equal(
                (await toast()).action,
                "Undo",
                "typing in the input is not a canvas change: Undo stays",
            );
            const sentBefore = sends().length;
            await p.keyboard.press("Enter");
            await waitFor(() => sends().length === sentBefore + 1, 5000, "the second aiSend");
            assert.equal(sends().at(-1).request, "Now make it red");
            assert.equal(await exists(".ai-pill"), true);
            assert.equal(await exists(".ai-toast"), false, "the working pill replaces the toast");
            assert.equal(
                await exists(".ai-input"),
                false,
                "the input closes while the request runs",
            );
            await answer({ status: "done", message: "It is red." });
        },
    );

    await t.test(
        "the input open and empty: the Edit menu acts on the canvas; with text in it, on the text",
        async () => {
            const lastEditState = () => h.messages.filter((m) => m.type === "editState").at(-1);
            const fieldIsFocused = () =>
                p.evaluate(
                    () => document.activeElement === document.querySelector(".ai-input textarea"),
                );
            assert.equal(await fieldIsFocused(), true);
            await waitFor(
                () => lastEditState()?.textEditing === false,
                3000,
                "the app routes ⌘Z to the canvas",
            );
            for (let i = 0; i < 6 && (await count()) > 1; i++) {
                ok(await h.call("edit", { action: "undo" }));
                await wait(100);
            }
            await waitFor(async () => (await count()) === 1, 3000, "⌘Z took the AI's square out");
            assert.equal(
                await fieldIsFocused(),
                true,
                "the keyboard is back in the field for the next question",
            );
            assert.deepEqual(
                ok(await h.call("edit", { action: "paste", text: "hello" })),
                { native: true },
                "paste stays in the empty field",
            );

            await p.keyboard.type("x");
            await waitFor(
                () => lastEditState()?.textEditing === true,
                3000,
                "typed text: the app lets WebKit do ⌘Z",
            );
            assert.deepEqual(ok(await h.call("edit", { action: "undo" })), { native: true });
            await p.keyboard.press("Backspace");
            await waitFor(
                () => lastEditState()?.textEditing === false,
                3000,
                "empty again: back to the canvas",
            );
        },
    );

    await t.test(
        "Undo only when the AI changed the canvas, and only until the next change",
        async () => {
            await ask("What is this?");
            const textOnly = await answer({ status: "done", message: "It is a blue box." });
            assert.deepEqual(
                textOnly,
                { message: "It is a blue box.", action: null },
                "a text-only answer has no Undo",
            );

            await ask("Add a circle");
            const circle = { type: "ellipse", x: 500, y: 300, width: 80, height: 80 };
            ok(await h.call("add_elements", { elements: [circle] }));
            assert.equal(
                (await answer({ status: "done", message: "I added a circle." })).action,
                "Undo",
            );
            await p.keyboard.press("Escape");
            await waitFor(async () => !(await exists(".ai-input")), 3000, "input closed");
            assert.equal(
                (await toast()).action,
                "Undo",
                "closing the input keeps the toast and its Undo",
            );
            // the user draws something: Undo would now undo that, so it goes away
            await p.keyboard.press("r");
            await p.mouse.move(700, 450);
            await p.mouse.down();
            await p.mouse.move(750, 500, { steps: 5 });
            await p.mouse.up();
            await waitFor(async () => (await toast()).action === null, 3000, "Undo dropped");
            assert.equal(await text(".ai-toast-message"), "I added a circle.");
            assert.equal(await count(), 3);
            for (let i = 0; i < 6 && (await count()) > 1; i++) {
                ok(await h.call("edit", { action: "undo" }));
                await wait(100);
            }
            await waitFor(async () => (await count()) === 1, 3000, "cleaned up");
        },
    );

    await t.test(
        "a tool key on the canvas during the request: after it only the toast, the next key reaches the canvas",
        async () => {
            await ask("Think about it");
            await p.keyboard.press("r");
            assert.equal(
                ok(await h.call("diagnostics")).activeTool,
                "rectangle",
                "the canvas took the key",
            );
            await answer({ status: "done", message: "Thought about it." });
            assert.equal(await exists(".ai-input"), false, "the input doesn't take the keyboard");
            await p.keyboard.press("v");
            assert.equal(
                ok(await h.call("diagnostics")).activeTool,
                "selection",
                "the next key reached the canvas",
            );
        },
    );

    const dot = { type: "ellipse", id: "dot", x: 900, y: 200, width: 20, height: 20 };

    await t.test(
        "a click on the canvas closes the empty input and keeps the toast; typed text keeps the input open",
        async () => {
            await ask("Add a dot");
            ok(await h.call("add_elements", { elements: [dot] }));
            await answer({ status: "done", message: "I added a dot." });
            await p.keyboard.type("x");
            await p.mouse.click(900, 600);
            assert.equal(await exists(".ai-input"), true, "typed text keeps the input open");
            await p.fill(".ai-input textarea", "");
            await p.mouse.click(900, 600);
            await waitFor(async () => !(await exists(".ai-input")), 3000, "the empty input closed");
            assert.deepEqual(
                await toast(),
                { message: "I added a dot.", action: "Undo" },
                "the toast and its Undo stay",
            );
            await p.click(".ai-toast-action");
            await waitFor(async () => (await count()) === 1, 3000, "undone");
        },
    );

    await t.test(
        "keyboard on the toast: Undo keeps the keyboard in the input, Escape closes the input",
        async () => {
            const fieldIsFocused = () =>
                p.evaluate(
                    () => document.activeElement === document.querySelector(".ai-input textarea"),
                );
            await ask("Add a dot");
            // a new id: the undone dot is still in the scene, deleted
            ok(await h.call("add_elements", { elements: [{ ...dot, id: "dot2" }] }));
            await answer({ status: "done", message: "I added a dot." });
            await p.focus(".ai-toast-action");
            await p.keyboard.press("Enter");
            await waitFor(async () => (await count()) === 1, 3000, "undone");
            assert.equal(await exists(".ai-input"), true);
            assert.equal(
                await fieldIsFocused(),
                true,
                "the keyboard is back in the field, not on the page",
            );

            await ask("Fail");
            await answer({ error: "agent_failed" });
            await p.focus(".ai-toast-action");
            await p.keyboard.press("Escape");
            await waitFor(
                async () => !(await exists(".ai-input")),
                3000,
                "Escape on the toast's button closed the input",
            );
            assert.equal((await toast()).action, "Try Again", "the toast stays");
        },
    );

    await t.test("Cancel from the keyboard: the input opens again with the keyboard", async () => {
        const cancels = () => h.messages.filter((m) => m.type === "aiCancel").length;
        await ask("Stop this");
        const cancelsBefore = cancels();
        await p.focus(".ai-pill-cancel");
        await p.keyboard.press("Enter");
        await waitFor(() => cancels() === cancelsBefore + 1, 3000, "aiCancel");
        await answer({ error: "cancelled" });
        const focused = await p.evaluate(
            () => document.activeElement === document.querySelector(".ai-input textarea"),
        );
        assert.equal(focused, true);
    });

    await t.test("a long toast under the input never covers it", async () => {
        await ask("Add a box low on the canvas");
        // right of where the toasts go, low enough that the input under it reaches a long toast
        const low = {
            type: "rectangle",
            id: "low",
            x: 1050,
            y: 605,
            width: 100,
            height: 50,
            backgroundColor: "#a5d8ff",
            fillStyle: "solid",
        };
        ok(await h.call("add_elements", { elements: [low] }));
        const message =
            "I added a box near the bottom of the canvas, to the right of everything else. ".repeat(
                4,
            );
        await answer({ status: "done", message: message.trim() });
        // typed text keeps the input open while the box is selected: the input moves under it
        await p.keyboard.type("x");
        await p.mouse.click(1100, 630);
        const isUnderBox = async () => Math.abs((await rect(".ai-input")).top - (655 + 4 + 12)) < 1;
        await waitFor(isUnderBox, 3000, "input under the box");
        const toastBox = await rect(".ai-toast");
        const inputBox = await rect(".ai-input");
        assert.ok(toastBox.height > 36, `the message wraps: ${toastBox.height}`);
        const overlaps = toastBox.bottom > inputBox.top && toastBox.top < inputBox.bottom;
        assert.equal(
            overlaps,
            false,
            `toast ${JSON.stringify(toastBox)}, input ${JSON.stringify(inputBox)}`,
        );

        // Growing: down while there is room, then up, its bottom 16 pt inside the canvas (774);
        // the toast moves with it. Filled: the click on the box left the keyboard on the canvas.
        await p.fill(".ai-input textarea", "x\n2");
        assert.deepEqual(
            (({ top, height }) => [top, height])(await rect(".ai-input")),
            [655 + 4 + 12, 62],
            "room below: the top stays",
        );
        await p.fill(".ai-input textarea", "x\n2\n3\n4\n5");
        const grown = await rect(".ai-input");
        assert.deepEqual(
            [grown.height, grown.bottom],
            [116, 800 - 26 - 16],
            "no room: it grows up",
        );
        const toastNow = await rect(".ai-toast");
        assert.ok(
            toastNow.bottom <= grown.top || toastNow.top >= grown.bottom,
            `toast ${JSON.stringify(toastNow)}, grown input ${JSON.stringify(grown)}`,
        );
        await p.fill(".ai-input textarea", "");
        await p.click(".ai-button");
        await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");
        await p.keyboard.press("Delete");
        await waitFor(async () => (await count()) === 1, 3000, "the low box deleted");
    });

    await t.test(
        "every failure kind has its toast; a malformed answer counts as agent_failed",
        async () => {
            const expected = [
                [{ error: "bad_request", message: "x" }, "The AI request failed.", null],
                [
                    { error: "claude_code_unavailable", message: "x" },
                    "Claude Code isn’t ready",
                    "Open Setup",
                ],
                [
                    { error: "usage_limit", message: "x" },
                    "You’ve reached your Claude usage limit. Try again later.",
                    null,
                ],
                [
                    { error: "unexpected_tools" },
                    "The AI was given tools Invic doesn’t allow. Update Invic.",
                    null,
                ],
                [null, "The AI request failed.", "Try Again"],
                [5, "The AI request failed.", "Try Again"],
                [{ status: "done" }, "Done.", null],
                [{ error: "no_such_kind" }, "The AI request failed.", "Try Again"],
            ];
            for (const [result, message, action] of expected) {
                await ask(`request ${JSON.stringify(result)}`);
                assert.deepEqual(await answer(result), { message, action }, JSON.stringify(result));
            }
            await p.click(".ai-button");
            await waitFor(
                async () => !(await exists(".ai-input")),
                3000,
                "the AI button closes the input",
            );
            assert.equal(await exists(".ai-toast"), true, "the toast stays");
            await p.click(".ai-button");
            assert.equal(
                await exists(".ai-toast:not([data-leaving])"),
                false,
                "opening the input again clears the toast",
            );
            // its copy, if any, is gone (none when the centred input takes the toast's place)
            await waitFor(async () => !(await exists(".ai-toast")), 1000, "the toast's copy gone");
            await p.keyboard.press("Escape");
        },
    );

    await t.test("the floating button stays in the canvas, under the title bar", async () => {
        ok(await callAsApp(h, "update_elements", { updates: [{ id: "box", x: 600 }] }));
        await p.mouse.click(700, 600);
        await p.mouse.click(700, 350);
        await waitFor(() => exists(".ai-floating-button"), 3000, "floating AI button");
        // the user drags the box to the top edge: the button follows, and is clamped
        await p.mouse.move(700, 350);
        await p.mouse.down();
        await p.mouse.move(700, 90, { steps: 8 });
        await p.mouse.up();
        await waitFor(
            async () => (await rect(".ai-floating-button")).y === 40 + 16,
            3000,
            "clamped to the canvas's top",
        );
        const { x } = await rect(".ai-floating-button");
        assert.equal(x, 800 + 4 + 8);
        await p.mouse.click(900, 600);
        ok(await callAsApp(h, "update_elements", { updates: [{ id: "box", x: 200, y: 300 }] }));
    });

    await t.test(
        "nothing selected: the screenshot is what is on screen, also after scrolling and zooming",
        async () => {
            await p.mouse.move(700, 600);
            await p.mouse.wheel(0, 100);
            await wait(300);
            // the box moved up by 100: selecting it there shows the floating button 100 higher
            await p.mouse.click(300, 250);
            await waitFor(() => exists(".ai-floating-button"), 3000, "floating AI button");
            assert.equal((await rect(".ai-floating-button")).y, 200 - 40);
            await p.mouse.click(900, 600);
            await waitFor(async () => !(await exists(".ai-floating-button")), 3000, "deselected");
            let sent = await ask("What is this?");
            assert.deepEqual(sent.selectedIds, []);
            assert.deepEqual(pngSize(sent.screenshot), [1280, 734]);
            // the picture starts at the canvas's top, 40 under the window's
            assert.equal(
                await pngPixel(sent.screenshot, 300, 250 - 40),
                "#a5d8ff",
                "the box where it is on screen",
            );
            assert.equal(
                await pngPixel(sent.screenshot, 300, 350 - 40),
                "#ffffff",
                "not where it was before scrolling",
            );
            await answer({ status: "done", message: "It is a blue box." });
            // zoomed in, the picture keeps the detail on screen (not the canvas units)
            ok(await h.call("view", { action: "zoomIn" }));
            ok(await h.call("view", { action: "zoomIn" }));
            await wait(300);
            assert.ok(ok(await h.call("diagnostics")).zoom > 1.1);
            sent = await ask("And now?");
            const [w, h2] = pngSize(sent.screenshot);
            assert.ok(Math.abs(w - 1280) <= 1 && Math.abs(h2 - 734) <= 1, `${w}x${h2}`);
            await answer({ status: "done", message: "Still a blue box." });
            ok(await h.call("view", { action: "actualSize" }));
        },
    );

    await t.test("Cancel while the screenshot is taken: nothing is sent", async () => {
        await p.mouse.click(900, 600);
        await openInput();
        await p.keyboard.type("Never mind");
        const before = sends().length;
        // Enter starts the request; Cancel is pressed before the screenshot is ready. In one
        // evaluate: between two round trips the screenshot can be done and aiSend gone, and then
        // the Cancel is the app's to answer.
        await p.evaluate(async () => {
            const input = document.querySelector(".ai-input textarea");
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            // React draws the pill in a microtask; the screenshot needs tasks
            await Promise.resolve();
            document.querySelector(".ai-pill-cancel").click();
        });
        await waitFor(() => exists(".ai-toast"), 3000, "toast");
        assert.deepEqual(await toast(), {
            message: "Cancelled. Nothing on the canvas was changed.",
            action: null,
        });
        assert.equal(sends().length, before, "no aiSend");
        assert.ok(h.messages.filter((m) => m.type === "aiCancel").length >= 2);
    });

    await t.test("a result nobody waits for is ignored", async () => {
        // the last result's toast and input are cleared first: the AI button closes, opens, Escape closes
        await p.click(".ai-button");
        await p.click(".ai-button");
        await p.keyboard.press("Escape");
        await waitFor(
            async () => !(await exists(".ai-toast")),
            1000,
            "the cleared toast's copy gone",
        );
        ok(await h.call("ai_result", { status: "done", message: "late" }));
        await p.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        assert.equal(await exists(".ai-toast"), false);
    });

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// Voice input in the AI input (ai.tsx). The shell's messages are sent by hand, as the comment at the
// top of CanvasController.swift describes them.
test("Voice input", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    const text = (sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
    const focusIn = (sel) => p.evaluate((s) => !!document.activeElement?.matches(s), sel);
    const posted = (type) => h.messages.filter((m) => m.type === type);
    const until = (fn, what) => waitFor(fn, 3000, what);
    /** For messages the page must ignore: nothing to wait for, so two frames for React to render. */
    const settle = () =>
        p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shell = async (kind, params) => ok(await h.call(kind, params));
    const count = async () => ok(await h.call("status")).elementCount;
    const rect = async (sel) => {
        await settled(p, sel);
        return p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
    };
    const outline = (sel) =>
        p.evaluate((s) => getComputedStyle(document.querySelector(s)).outlineStyle, sel);
    const field = () =>
        p.evaluate(() => {
            const f = document.querySelector(".ai-input textarea");
            if (!f) {
                return null;
            }
            return {
                value: f.value,
                placeholder: f.placeholder,
                readOnly: f.readOnly,
                focused: document.activeElement === f,
                caret: f.selectionStart,
            };
        });
    const buttons = () =>
        p.evaluate(() => ({
            mic: document.querySelector(".ai-input [aria-label='Voice input']")?.disabled ?? null,
            send: document.querySelector(".ai-input .ai-send")?.disabled ?? null,
        }));
    const toast = async () => ({
        message: await text(".ai-toast-message"),
        action: await text(".ai-toast-action"),
    });
    const openInput = async () => {
        await p.click(".ai-button");
        await until(() => exists(".ai-input"), "input");
    };
    const closeInput = async () => {
        await p.keyboard.press("Escape");
        await until(async () => !(await exists(".ai-input")), "input closed");
    };
    const selectBox = async () => {
        await p.mouse.click(300, 350);
        await until(() => exists(".ai-floating-button"), "box selected");
        await p.click(".ai-floating-button");
        await until(() => exists(".ai-input"), "input");
    };
    /** Clicks the microphone; returns the id of the voiceStart it posted. */
    const clickMic = async () => {
        const before = posted("voiceStart").length;
        await p.click(".ai-input [aria-label='Voice input']");
        await until(() => posted("voiceStart").length === before + 1, "voiceStart");
        return posted("voiceStart").at(-1).id;
    };
    const startRecording = async () => {
        const id = await clickMic();
        await shell("voice_started", { id, maxSeconds: 300 });
        await until(() => exists(".ai-waveform"), "recording");
        return id;
    };
    const showsToast = (message) =>
        until(async () => (await text(".ai-toast-message")) === message, message);
    /** The shell's side of a whole dictation, up to the result. */
    const dictate = async (result) => {
        const id = await startRecording();
        await p.click(".ai-stop");
        await until(() => posted("voiceStop").at(-1)?.id === id, "voiceStop");
        await shell("voice_transcribing", { id });
        await until(async () => (await field())?.readOnly === true, "transcribing");
        await shell("voice_result", { id, ...result });
        await until(async () => (await field())?.readOnly === false, "result");
        return id;
    };
    // The canvas starts under the 40 pt title bar: scrolled up by as much, screen = canvas coordinates.
    await p.mouse.move(640, 400);
    await p.mouse.wheel(0, 40);
    // ponytail: no scroll position to wait on; the other groups wait the same 300 ms.
    await new Promise((r) => setTimeout(r, 300));
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                {
                    type: "rectangle",
                    id: "box",
                    x: 200,
                    y: 300,
                    width: 200,
                    height: 100,
                    backgroundColor: "#a5d8ff",
                    fillStyle: "solid",
                },
            ],
        }),
    );

    await t.test(
        "the microphone posts voiceStart with a new id and is disabled; no recording UI before voice_started",
        async () => {
            await selectBox();
            const id = await clickMic();
            assert.ok(Number.isInteger(id), `id ${id}`);
            assert.deepEqual(await buttons(), { mic: true, send: true });
            assert.equal(
                await exists(".ai-waveform"),
                false,
                "not recording yet: the permission dialog may be up",
            );
            assert.equal((await field()).focused, true, "the field keeps the keyboard");
            // a click on the disabled microphone starts nothing and keeps the field focused
            const mic = await rect(".ai-input [aria-label='Voice input']");
            await p.mouse.click(mic.x + 16, mic.y + 16);
            await settle();
            assert.equal(posted("voiceStart").length, 1);
            assert.equal((await field()).focused, true);

            await shell("voice_started", { id, maxSeconds: 300 });
            await until(() => exists(".ai-waveform"), "recording");
            const recording = await p.evaluate(() => ({
                field: !!document.querySelector(".ai-input textarea"),
                chip: document.querySelector(".ai-chip")?.textContent,
                dot: !!document.querySelector(".ai-recording-dot"),
                timer: document.querySelector(".ai-timer")?.textContent,
                stop: document.querySelector(".ai-stop")?.getAttribute("aria-label"),
                mic: !!document.querySelector(".ai-input [aria-label='Voice input']"),
                send: !!document.querySelector(".ai-send"),
                focused: document.activeElement === document.querySelector(".ai-stop"),
            }));
            assert.deepEqual(
                recording,
                {
                    field: false,
                    chip: "1 selected",
                    dot: true,
                    timer: "0:00",
                    stop: "Stop recording",
                    mic: false,
                    send: false,
                    focused: true,
                },
                "the labelled Stop button has the keyboard",
            );
            assert.equal(
                await outline(".ai-stop"),
                "none",
                "no focus ring after a click (Figma Canvas 5)",
            );
        },
    );

    await t.test(
        "while recording, keys and Edit menu commands don't reach the selected box",
        async () => {
            await p.keyboard.press("Delete");
            await p.keyboard.press("Backspace");
            await p.keyboard.type("rx");
            for (const action of ["cut", "selectAll", "undo"]) {
                assert.deepEqual(
                    ok(await h.call("edit", { action })),
                    {},
                    `${action} does nothing`,
                );
            }
            await settle();
            assert.equal(await count(), 1, "the box is still there");
            assert.equal(
                ok(await h.call("diagnostics")).activeTool,
                "selection",
                "r did not pick the rectangle tool",
            );
            assert.equal(await focusIn(".ai-stop"), true, "the keyboard stays on Stop");
            assert.equal(await exists(".ai-waveform"), true);
            assert.equal(await text(".ai-chip"), "1 selected", "the box is still selected");
        },
    );

    await t.test(
        "voice_level draws one bar per level, newest kept; the timer shows whole seconds",
        async () => {
            const id = posted("voiceStart").at(-1).id;
            await shell("voice_level", { id, level: 0, seconds: 0.1 });
            await shell("voice_level", { id, level: 0.5, seconds: 0.2 });
            await shell("voice_level", { id, level: 1, seconds: 7.93 });
            await until(async () => (await text(".ai-timer")) === "0:07", "0:07");
            const bars = await p.evaluate(() => {
                const waveform = document.querySelector(".ai-waveform");
                const spans = [...waveform.children];
                return {
                    heights: spans.slice(0, 4).map((s) => s.getBoundingClientRect().height),
                    idle: spans.filter((s) => s.classList.contains("idle")).length,
                    count: spans.length,
                    fits: Math.floor((waveform.clientWidth + 2) / 4),
                };
            });
            assert.deepEqual(
                bars.heights,
                [4, 15, 26, 3],
                "level 0..1 is 4..26 px, then the flat bars not yet recorded",
            );
            assert.equal(bars.count, bars.fits, "as many bars as fit");
            assert.equal(bars.idle, bars.count - 3);
            await shell("voice_level", { id, level: 0.2, seconds: 65.99 });
            await until(async () => (await text(".ai-timer")) === "1:05", "1:05");

            // More levels than the page keeps (200), quiet ones first: the loud last ones fill the waveform.
            await p.evaluate(
                ([id, quiet, loud]) => {
                    for (let i = 0; i < quiet + loud; i++) {
                        const level = i < quiet ? 0 : 1;
                        window.excalidrawBridge.handle(
                            "voice_level",
                            JSON.stringify({ id, level, seconds: 66 }),
                        );
                    }
                },
                [id, 250, bars.count],
            );
            await until(
                () =>
                    p.evaluate(
                        () => document.querySelector(".ai-waveform > span").offsetHeight === 26,
                    ),
                "full",
            );
            const full = await p.evaluate(() =>
                [...document.querySelectorAll(".ai-waveform > span")].map((s) => s.offsetHeight),
            );
            assert.equal(full.length, bars.count, "the timer's digits keep their width");
            assert.deepEqual([...new Set(full)], [26], "only the newest bars, all recorded");
        },
    );

    await t.test(
        "Space on Stop posts voiceStop with the same id; transcribing shows V1 and nothing can be sent",
        async () => {
            const id = posted("voiceStart").at(-1).id;
            await p.keyboard.press("Space");
            await until(() => posted("voiceStop").length === 1, "voiceStop");
            assert.deepEqual(posted("voiceStop")[0], { type: "voiceStop", id });
            assert.equal(
                await exists(".ai-waveform"),
                true,
                "recording until the shell says otherwise",
            );

            await shell("voice_transcribing", { id });
            await until(async () => (await field())?.readOnly === true, "transcribing");
            const transcribing = await field();
            assert.deepEqual(
                [transcribing.value, transcribing.placeholder, transcribing.focused],
                ["", "Turning your voice into text…", true],
            );
            assert.deepEqual(await buttons(), { mic: true, send: true });
            const sent = posted("aiSend").length;
            await p.keyboard.press("Enter");
            await settle();
            assert.equal(posted("aiSend").length, sent);
        },
    );

    await t.test(
        "the text lands in the field, caret at the end, is announced, and is not sent",
        async () => {
            const id = posted("voiceStart").at(-1).id;
            const spoken = "Add a table with due dates below the list";
            const sent = posted("aiSend").length;
            await shell("voice_result", { id, text: ` ${spoken} ` });
            await until(async () => (await field()).value === spoken, "text in the field");
            assert.deepEqual(await field(), {
                value: spoken,
                placeholder: "Ask AI about the selection…",
                readOnly: false,
                focused: true,
                caret: spoken.length,
            });
            assert.deepEqual(await buttons(), { mic: false, send: false });
            assert.equal(
                await text('[role="status"] .ai-visually-hidden'),
                `Added from your voice: ${spoken}`,
            );
            await settle();
            assert.equal(posted("aiSend").length, sent, "the user sends it");

            // a late copy of the same recording's answers changes nothing
            await shell("voice_result", { id, text: "late" });
            await shell("voice_transcribing", { id });
            await settle();
            assert.equal((await field()).value, spoken);
            assert.equal((await field()).readOnly, false);
        },
    );

    await t.test(
        "dictation joins typed text with one space, none next to Chinese or Japanese; no speech changes nothing",
        async () => {
            const cases = [
                ["Make it ", "blue", "Make it blue"],
                ["Make it blue", "", "Make it blue"],
                ["Make it.", "Then bigger", "Make it. Then bigger"],
                ["你好，", "世界", "你好，世界"],
                ["把它改成", "blue", "把它改成blue"],
                ["Draw", "一個圓", "Draw一個圓"],
                ["青い", "まる", "青いまる"],
                ["Line one\n", "line two", "Line one\nline two"],
            ];
            for (const [typed, spoken, joined] of cases) {
                await p.fill(".ai-input textarea", typed);
                await dictate({ text: spoken });
                assert.equal((await field()).value, joined, `${typed} + ${spoken}`);
            }
            // Past 5 lines the field shows the end of what was dictated
            await p.fill(".ai-input textarea", "A line\n".repeat(6));
            await dictate({ text: "and the last words of a long request" });
            const scroll = await p.evaluate(() => {
                const f = document.querySelector(".ai-input textarea");
                return { top: f.scrollTop, end: f.scrollHeight - f.clientHeight };
            });
            assert.ok(scroll.end > 0, "it scrolls");
            assert.equal(scroll.top, scroll.end);
            // typing still never reaches the canvas
            await p.keyboard.type(" r");
            await p.keyboard.press("Backspace");
            await p.keyboard.press("Backspace");
            assert.equal(ok(await h.call("diagnostics")).activeTool, "selection");
            assert.equal(await count(), 1);
            await p.fill(".ai-input textarea", "");
        },
    );

    await t.test(
        "a recording the user clicked away from takes the keyboard back on a click; Escape cancels",
        async () => {
            const id = await startRecording();
            await p.mouse.click(900, 200);
            await until(async () => !(await focusIn(".ai-stop")), "focus on the canvas");
            await until(
                async () => (await text(".ai-chip")) === null,
                "nothing selected: the input is centred",
            );
            const waveform = await rect(".ai-waveform");
            await p.mouse.click(waveform.x + 40, waveform.y + 14);
            assert.equal(await focusIn(".ai-stop"), true);
            await closeInput();
            assert.deepEqual(posted("voiceCancel").at(-1), { type: "voiceCancel", id });
        },
    );

    /** Transcribing up to the result: the spinner, the wait's sweep and the field's fade-in. */
    const transcribingLooks = async () => {
        await openInput();
        const boxes = async () => {
            await settled(p, ".ai-input");
            return {
                field: await rect(".ai-field"),
                mic: await rect(".ai-input [aria-label='Voice input']"),
            };
        };
        const before = await boxes();
        const id = await startRecording();
        await shell("voice_transcribing", { id });
        await until(async () => (await field())?.readOnly === true, "transcribing");
        const during = await p.evaluate(() => {
            const names = (el) => (el?.getAnimations() ?? []).map((a) => a.animationName);
            const wait = document.querySelector(".ai-transcribing-text");
            const mic = document.querySelector(".ai-input [aria-label='Voice input']");
            const input = document.querySelector(".ai-input textarea");
            return {
                spinner: names(mic.querySelector(".ai-mic-spinner")),
                micGlyph: mic.querySelectorAll("svg").length,
                waitText: wait?.textContent ?? null,
                waitHidden: wait?.getAttribute("aria-hidden") ?? null,
                sweep: names(wait),
                sweepRunning: wait?.getAnimations()[0]?.playState ?? null,
                waitBackground: wait ? getComputedStyle(wait).backgroundImage !== "none" : null,
                fieldOpacity: getComputedStyle(input).opacity,
            };
        });
        const boxesDuring = await boxes();
        await p.evaluate(() => {
            window.fadeRan = null;
            const input = document.querySelector(".ai-input textarea");
            input.addEventListener("transitionrun", (e) => {
                window.fadeRan = e.propertyName;
            });
        });
        await shell("voice_result", { id, text: "Make it blue" });
        await until(async () => (await field())?.readOnly === false, "result");
        // transition events are sent with the next frame
        await settle();
        const after = await p.evaluate(() => {
            const input = document.querySelector(".ai-input textarea");
            const style = getComputedStyle(input);
            return {
                spinner: !!document.querySelector(".ai-mic-spinner"),
                waitText: !!document.querySelector(".ai-transcribing-text"),
                fade: `${style.transitionProperty} ${style.transitionDuration}`,
                fadeRan: window.fadeRan,
            };
        });
        const boxesAfter = await boxes();
        await p.fill(".ai-input textarea", "");
        await closeInput();
        return { before, during, boxesDuring, after, boxesAfter };
    };

    await t.test(
        "transcribing: a spinner in the microphone, the wait sweeps, the text fades in; nothing moves",
        async () => {
            const looks = await transcribingLooks();
            assert.deepEqual(looks.during, {
                spinner: ["ai-spin"],
                micGlyph: 1,
                waitText: "Turning your voice into text…",
                waitHidden: "true",
                sweep: ["ai-text-shimmer"],
                sweepRunning: "running",
                waitBackground: true,
                fieldOpacity: "0",
            });
            assert.deepEqual(looks.after, {
                spinner: false,
                waitText: false,
                fade: "opacity 0.15s",
                fadeRan: "opacity",
            });
            assert.deepEqual(looks.boxesDuring, looks.before, "the same place while transcribing");
            assert.deepEqual(looks.boxesAfter, looks.before, "and after");
        },
    );

    await t.test("Reduce Motion: the wait is still text, the text appears at once", async () => {
        await p.emulateMedia({ reducedMotion: "reduce" });
        try {
            const looks = await transcribingLooks();
            assert.deepEqual(looks.during.spinner, ["ai-spin"], "the spinner still turns");
            assert.deepEqual(looks.during.sweep, [], "no sweep");
            assert.equal(looks.during.waitBackground, false);
            assert.equal(looks.after.fade, "none 0s", "no fade");
            assert.equal(looks.after.fadeRan, null);
        } finally {
            await p.emulateMedia({ reducedMotion: null });
        }
    });

    await t.test(
        "Escape before voice_started, and the AI button while transcribing, post voiceCancel",
        async () => {
            await openInput();
            const early = await clickMic();
            await closeInput();
            assert.deepEqual(posted("voiceCancel").at(-1), { type: "voiceCancel", id: early });

            await openInput();
            assert.equal(await exists(".ai-waveform"), false, "the plain input again");
            assert.deepEqual(await buttons(), { mic: false, send: true });
            const id = await startRecording();
            assert.ok(id > early, "a new id for every voiceStart");
            await shell("voice_transcribing", { id });
            await until(async () => (await field())?.readOnly === true, "transcribing");
            await p.click(".ai-button");
            await until(async () => !(await exists(".ai-input")), "closed");
            assert.deepEqual(posted("voiceCancel").at(-1), { type: "voiceCancel", id });
        },
    );

    await t.test(
        "focus stays where the user moved it when voice_started or the text arrives",
        async () => {
            await openInput();
            const id = await clickMic();
            await p.mouse.click(900, 200);
            await until(() => focusIn(".excalidraw-container"), "the canvas has the keyboard");
            await shell("voice_started", { id, maxSeconds: 300 });
            await until(() => exists(".ai-waveform"), "recording");
            await settle();
            assert.equal(
                await focusIn(".excalidraw-container"),
                true,
                "voice_started leaves the keyboard on the canvas",
            );
            await shell("voice_transcribing", { id });
            await until(async () => (await field())?.readOnly === true, "transcribing");
            await settle();
            assert.equal(
                await focusIn(".excalidraw-container"),
                true,
                "so does the field coming back",
            );

            // the user starts writing text on the canvas meanwhile
            await p.mouse.dblclick(900, 200);
            await until(() => focusIn("textarea"), "editing text on the canvas");
            await p.keyboard.type("Hi");
            await shell("voice_result", { id, text: "Make it blue" });
            await until(async () => (await field()).value === "Make it blue", "text in the field");
            await settle();
            assert.equal(
                await focusIn("textarea"),
                true,
                "the text being edited keeps the keyboard",
            );
            await p.keyboard.type("!");
            assert.equal(await p.evaluate(() => document.activeElement.value), "Hi!");
            await p.mouse.click(900, 500);
            await until(async () => (await count()) === 2, "the text element is on the canvas");
            ok(await h.call("edit", { action: "undo" }));
            await until(async () => (await count()) === 1, "text removed again");
            await p.click(".ai-button");
            await until(async () => !(await exists(".ai-input")), "closed");
        },
    );

    await t.test(
        "from the keyboard: Tab, Enter on the microphone; Stop gets the keyboard with a focus ring",
        async () => {
            await openInput();
            await p.keyboard.press("Tab");
            assert.equal(await focusIn(".ai-input [aria-label='Voice input']"), true);
            const before = posted("voiceStart").length;
            await p.keyboard.press("Enter");
            await until(
                () => posted("voiceStart").length === before + 1,
                "voiceStart from the keyboard",
            );
            await until(
                () => focusIn(".ai-input textarea"),
                "the field has the keyboard while the microphone is disabled",
            );
            const id = posted("voiceStart").at(-1).id;
            await shell("voice_started", { id, maxSeconds: 300 });
            await until(() => focusIn(".ai-stop"), "Stop focused");
            assert.notEqual(await outline(".ai-stop"), "none");
            await closeInput();
            assert.deepEqual(posted("voiceCancel").at(-1), { type: "voiceCancel", id });
        },
    );

    await t.test(
        "a stale voice_started or voice_level is answered with voiceCancel; a stale result is ignored",
        async () => {
            const stale = posted("voiceStart").at(-1).id;
            const before = posted("voiceCancel").length;
            await shell("voice_started", { id: stale, maxSeconds: 300 });
            await shell("voice_level", { id: stale, level: 0.5, seconds: 1 });
            await until(() => posted("voiceCancel").length === before + 2, "two voiceCancel");
            assert.deepEqual(posted("voiceCancel").slice(before), [
                { type: "voiceCancel", id: stale },
                { type: "voiceCancel", id: stale },
            ]);
            assert.equal(await exists(".ai-input"), false, "nothing shows");

            await openInput();
            const typed = (await field()).value;
            const current = await clickMic();
            await shell("voice_started", { id: stale, maxSeconds: 300 });
            await until(() => posted("voiceCancel").length === before + 3, "voiceCancel");
            assert.deepEqual(posted("voiceCancel").at(-1), { type: "voiceCancel", id: stale });
            await shell("voice_result", { id: stale, text: "from an old recording" });
            await shell("voice_result", { id: stale, error: "stt_failed", message: "x" });
            await shell("voice_started", { id: "x", maxSeconds: 300 });
            await settle();
            assert.equal(
                posted("voiceCancel").length,
                before + 3,
                "no answer to a message without a whole-number id",
            );
            assert.equal(
                await exists(".ai-waveform"),
                false,
                "the current recording has not started",
            );
            assert.equal((await field()).value, typed);
            assert.equal(await exists(".ai-toast"), false);
            await shell("voice_result", { id: current, error: "cancelled", message: "cancelled" });
            await until(async () => (await buttons()).mic === false, "recording over");
            assert.equal(await exists(".ai-toast"), false, "cancelled just ends the recording");
            await closeInput();
        },
    );

    await t.test(
        "recording_failed during a recording brings the field back with its toast",
        async () => {
            await openInput();
            const id = await startRecording();
            await shell("voice_result", {
                id,
                error: "recording_failed",
                message: "the microphone was unplugged",
            });
            await showsToast("Couldn’t record your voice.");
            assert.deepEqual(await toast(), {
                message: "Couldn’t record your voice.",
                action: "Try Again",
            });
            assert.equal(await exists(".ai-waveform"), false);
            assert.equal((await field()).focused, true, "the keyboard back in the field");
            assert.equal((await buttons()).mic, false, "the microphone can be used again");
            await closeInput();
            assert.equal(await exists(".ai-toast"), false, "the toast goes with the input");
        },
    );

    await t.test(
        "each failure keeps the input open with its toast; its button does what it says",
        async () => {
            await selectBox();
            const fail = async (error, message) => {
                const id = await clickMic();
                await shell("voice_result", { id, error, message: "detail for the log" });
                await showsToast(message);
                assert.equal(await exists(".ai-input"), true, "the input stays open");
                return id;
            };

            await fail("microphone_denied", "Invic can’t use the microphone.");
            assert.equal(await text(".ai-toast-action"), "Open System Settings");
            await p.click(".ai-toast-action");
            await until(
                () => posted("openMicrophoneSettings").length === 1,
                "openMicrophoneSettings",
            );
            assert.equal(await exists(".ai-toast"), false);
            assert.equal((await field()).focused, true, "the field keeps the keyboard");

            const failed = await fail("stt_failed", "Couldn’t turn your voice into text.");
            assert.equal(await text(".ai-toast-action"), "Try Again");
            await p.click(".ai-toast-action");
            await until(
                () => posted("voiceStart").at(-1).id > failed,
                "recording again with a new id",
            );
            assert.equal(await exists(".ai-toast"), false);
            await shell("voice_result", {
                id: posted("voiceStart").at(-1).id,
                error: "no_such_kind",
                message: "x",
            });
            await showsToast("Couldn’t turn your voice into text.");

            await fail("stt_not_configured", "Voice input needs a speech-to-text key.");
            assert.equal(await text(".ai-toast-action"), "Open Settings");
            await p.click(".ai-toast-action");
            await until(
                () =>
                    p.evaluate(
                        () =>
                            document.querySelector(".panel-overlay")?.dataset.panel === "settings",
                    ),
                "Settings open",
            );
            await p.keyboard.press("Escape");
            await until(async () => !(await exists(".panel-overlay")), "Settings closed");
            assert.equal(await exists(".ai-toast"), false);
            assert.equal(
                await p.evaluate(() => document.activeElement?.tagName),
                "TEXTAREA",
                "back in the field: Escape closes it",
            );
            await closeInput();
        },
    );

    await t.test(
        "the toast moves above the input only when the input reaches its place",
        async () => {
            const failAndMeasure = async () => {
                const id = await clickMic();
                await shell("voice_result", { id, error: "stt_failed", message: "x" });
                await showsToast("Couldn’t turn your voice into text.");
                await settled(p, ".ai-input");
                await settled(p, ".ai-toast");
                const [input, shown] = await p.evaluate(() =>
                    [".ai-input", ".ai-toast"].map((s) =>
                        document.querySelector(s).getBoundingClientRect().toJSON(),
                    ),
                );
                await closeInput();
                return { input, shown };
            };

            // a selection high on the screen: the toast at the bottom, as in V2–V4
            await selectBox();
            let { input, shown } = await failAndMeasure();
            assert.equal(shown.bottom, 800 - 42);
            assert.ok(input.bottom < shown.top);

            // nothing selected: the input is centred at the bottom
            await p.mouse.click(900, 600);
            await openInput();
            ({ input, shown } = await failAndMeasure());
            assert.equal(input.top - shown.bottom, 12);

            // a selection low on the screen: the input is held inside the canvas, at the bottom. The
            // user drags it there: an AI result that low would be scrolled clear of the input.
            await p.mouse.move(300, 350);
            await p.mouse.down();
            await p.mouse.move(300, 740, { steps: 8 });
            await p.mouse.up();
            await p.mouse.click(900, 600);
            await p.mouse.click(300, 720);
            await until(() => exists(".ai-floating-button"), "low box selected");
            await p.click(".ai-floating-button");
            await until(() => exists(".ai-input"), "input");
            ({ input, shown } = await failAndMeasure());
            assert.equal(input.top, 774 - 16 - 44, "clamped into the canvas");
            assert.equal(input.top - shown.bottom, 12);
            ok(
                await callAsApp(h, "update_elements", {
                    updates: [{ id: "box", y: 300, height: 100 }],
                }),
            );
            await p.mouse.click(900, 600);
        },
    );

    await t.test(
        "opening Settings or the Setup check cancels a recording; the input stays open",
        async () => {
            await openInput();
            for (const opener of [".titlebar-settings", ".statusbar-claude-code"]) {
                const id = await startRecording();
                await p.click(opener);
                await until(() => exists(".panel-overlay"), `panel from ${opener}`);
                await until(() => posted("voiceCancel").at(-1)?.id === id, "voiceCancel");
                assert.equal(await exists(".ai-waveform"), false);
                await p.keyboard.press("Escape");
                await until(async () => !(await exists(".panel-overlay")), "panel closed");
                assert.equal(await exists(".ai-input"), true);
                assert.equal((await buttons()).mic, false);
            }
            await p.click(".ai-input textarea");
            await closeInput();
        },
    );

    await t.test(
        "a note switch during a recording posts voiceCancel; the next note's panel uses new ids",
        async () => {
            await openInput();
            const id = await startRecording();
            const other = { name: "other", path: "/Users/me/Desktop/other", location: "~/Desktop" };
            ok(await h.call("set_shell_state", { ...NOTE_OPEN, note: other }));
            await until(() => posted("voiceCancel").at(-1)?.id === id, "voiceCancel");
            assert.equal(await exists(".ai-input"), false);

            // the old recording's late messages: a live microphone is stopped again, a result is ignored
            const before = posted("voiceCancel").length;
            await shell("voice_level", { id, level: 0.5, seconds: 3 });
            await until(
                () => posted("voiceCancel").length === before + 1,
                "voiceCancel for the old id",
            );
            assert.equal(posted("voiceCancel").at(-1).id, id);
            await shell("voice_result", { id, text: "from the old note" });
            await settle();

            await openInput();
            assert.equal((await field()).value, "", "nothing from the old note");
            const next = await clickMic();
            assert.ok(next > id, `new panel's id ${next} after ${id}`);
            await closeInput();
        },
    );

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// The AI's draft (draft.ts) and the lock on the handed-over elements (lock.ts). The user's edits are
// real mouse and keyboard input; at 100% zoom with no scroll, screen = canvas coordinates moved down by
// the 40 pt title bar (titlebarHeight).
// The experiment behind it: docs/experiments/draft-apply.mjs.
test("AI draft and lock", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const sends = () => h.messages.filter((m) => m.type === "aiSend");
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    /** The canvas as ⌘S saves it (deleted elements are left out); never the draft. */
    const saved = async () => {
        const { json } = ok(await h.call("get_scene_json"));
        return { json, byId: Object.fromEntries(JSON.parse(json).elements.map((e) => [e.id, e])) };
    };
    const version = async () => ok(await h.call("diagnostics")).sceneVersion;
    const ask = async (request) => {
        const before = sends().length;
        // the input the last result left open, else the floating button or the toolbar's
        if (await exists(".ai-input")) {
            await p.click(".ai-input textarea");
        } else if (await exists(".ai-floating-button")) {
            await p.click(".ai-floating-button");
        } else {
            await p.click(".ai-button");
        }
        await p.keyboard.type(request);
        await p.keyboard.press("Enter");
        await waitFor(() => sends().length > before, 5000, `aiSend "${request}"`);
    };
    // These tests work on the canvas after a result: the input it leaves open is closed (Escape), so
    // the keys they press reach the canvas, not the input's text field.
    const answer = async (result) => {
        ok(await h.call("ai_result", result));
        await waitFor(() => exists(".ai-toast"), 3000, "toast");
        if (await exists(".ai-input")) {
            await p.press(".ai-input textarea", "Escape");
        }
    };
    const titlebarHeight = 40;
    const click = (x, y, options) => p.mouse.click(x, y + titlebarHeight, options);
    /** A selection shows the floating AI button, or the chip in the input the last result left open. */
    const showsSelection = async () =>
        (await exists(".ai-floating-button")) || (await exists(".ai-chip"));
    const select = async (x, y) => {
        await click(x, y);
        await waitFor(showsSelection, 3000, `selected at ${x},${y}`);
    };
    const drag = async ([x1, y1], [x2, y2]) => {
        await p.mouse.move(x1, y1 + titlebarHeight);
        await p.mouse.down();
        await p.mouse.move(x2, y2 + titlebarHeight, { steps: 8 });
        await p.mouse.up();
    };
    const box = (id, x, y) => ({
        type: "rectangle",
        id,
        x,
        y,
        width: 100,
        height: 80,
        backgroundColor: "#a5d8ff",
        fillStyle: "solid",
    });

    const boxes = [box("a", 100, 100), box("u", 300, 100), box("c", 500, 100)];
    ok(await callAsApp(h, "add_elements", { elements: boxes }));
    await click(900, 600);

    await t.test("the tools refuse to run when no request is open", async () => {
        const res = await h.call("add_elements", { elements: [box("x", 0, 0)] });
        assert.equal(res.ok, false);
        assert.match(res.error, /No AI request is running/);
        assert.equal((await saved()).byId.x, undefined);
    });

    await t.test(
        "during a request the tools change only the draft; done applies it as one undo step, redo too",
        async () => {
            await select(150, 140);
            const before = await saved();
            await ask("Recolour it and add one");
            ok(
                await h.call("update_elements", {
                    updates: [{ id: "a", backgroundColor: "#ffc9c9" }],
                }),
            );
            ok(await h.call("add_elements", { elements: [box("n", 100, 300)] }));
            ok(await h.call("delete_elements", { ids: ["c"] }));
            const draft = ok(await h.call("get_scene"));
            assert.deepEqual(
                draft.elements.map((e) => e.id).sort(),
                ["a", "n", "u"],
                "the AI sees its own changes",
            );
            assert.equal((await saved()).json, before.json, "the canvas is unchanged");

            await answer({ status: "done", message: "Done." });
            const after = await saved();
            assert.equal(after.byId.a.backgroundColor, "#ffc9c9");
            assert.ok(after.byId.n && !after.byId.c, "added and deleted");
            ok(await h.call("edit", { action: "undo" }));
            const undone = await saved();
            assert.equal(
                undone.byId.a.backgroundColor,
                "#a5d8ff",
                "one ⌘Z takes out the whole change",
            );
            assert.ok(!undone.byId.n && undone.byId.c);
            ok(await h.call("edit", { action: "redo" }));
            const redone = await saved();
            assert.equal(redone.byId.a.backgroundColor, "#ffc9c9", "redo puts it all back");
            assert.ok(redone.byId.n && !redone.byId.c);
            // back to a, u (and n) for the next tests
            ok(await h.call("edit", { action: "undo" }));
            await click(900, 600);
        },
    );

    await t.test("the Done toast's Undo takes out the whole AI change", async () => {
        await ask("Two boxes");
        ok(await h.call("add_elements", { elements: [box("t1", 100, 300)] }));
        ok(await h.call("add_elements", { elements: [box("t2", 300, 300)] }));
        await answer({ status: "done", message: "Added two boxes." });
        assert.ok((await saved()).byId.t2);
        await p.click(".ai-toast-action");
        await waitFor(async () => !(await saved()).byId.t1, 3000, "both undone");
        assert.equal((await saved()).byId.t2, undefined);
    });

    await t.test(
        "error and cancel throw the draft away: the canvas, its version and the selection are as before",
        async () => {
            for (const result of [
                { error: "cancelled" },
                { error: "agent_failed", message: "x" },
                { error: "busy" },
            ]) {
                await select(350, 140);
                const before = await saved();
                const versionBefore = await version();
                await ask(`try ${result.error}`);
                ok(
                    await h.call("update_elements", {
                        updates: [{ id: "u", backgroundColor: "#ffc9c9" }],
                    }),
                );
                ok(
                    await h.call("add_elements", {
                        elements: [box(`n-${result.error}`, 500, 300)],
                    }),
                );
                await answer(result);
                assert.equal(
                    (await saved()).json,
                    before.json,
                    `${result.error}: canvas unchanged`,
                );
                assert.equal(
                    await version(),
                    versionBefore,
                    `${result.error}: not even a version bump`,
                );
                assert.equal(
                    await showsSelection(),
                    true,
                    `${result.error}: the selection is back`,
                );
                const late = await h.call("add_elements", { elements: [box("late", 0, 0)] });
                assert.equal(
                    late.ok,
                    false,
                    `${result.error}: a tool call after the result is refused`,
                );
                await click(900, 600);
            }
        },
    );

    await t.test(
        "a user edit during the request survives the apply; on a conflict the user's version wins",
        async () => {
            await select(150, 140);
            await ask("Move them");
            ok(
                await h.call("update_elements", {
                    updates: [
                        { id: "a", x: 120 },
                        { id: "u", backgroundColor: "#ffc9c9", y: 120 },
                    ],
                }),
            );
            // the user moves u (which the AI also changed) and draws a new box
            await drag([350, 140], [350, 440]);
            await p.keyboard.press("r");
            await drag([600, 500], [660, 560]);
            await click(900, 650);
            const userEdited = await saved();
            await answer({ status: "done", message: "Moved." });
            const after = await saved();
            assert.equal(
                after.byId.a.x,
                120,
                "the AI's change to a (locked, untouched by the user) landed",
            );
            assert.equal(after.byId.u.y, userEdited.byId.u.y, "u keeps the user's move");
            assert.equal(
                after.byId.u.backgroundColor,
                "#a5d8ff",
                "the AI's change to u is dropped as a whole",
            );
            const drawn = Object.values(after.byId).filter((e) => !["a", "u", "c"].includes(e.id));
            assert.equal(drawn.length, 1, "the user's new box is still there");
            ok(await h.call("edit", { action: "undo" }));
            const undone = await saved();
            assert.equal(undone.byId.a.x, 100, "⌘Z takes out the AI's change");
            assert.equal(undone.byId.u.y, userEdited.byId.u.y, "…and leaves the user's own edits");
            assert.equal(Object.keys(undone.byId).length, 4, "a, u, c and the user's box");
        },
    );

    await t.test(
        "the handed-over elements are locked and drawn as locked while the AI works; never in the saved data",
        async () => {
            await click(900, 650);
            await select(150, 140);
            const versionBefore = await version();
            ok(await h.call("mark_saved"));
            await ask("Lock test");
            assert.equal(await exists(".ai-locked .ai-lock-badge"), true, "outline and lock badge");
            assert.equal(
                await exists(".App-menu__left .panelColumn"),
                false,
                "no properties panel",
            );
            const locked = await p.evaluate(() =>
                document.querySelector(".ai-locked").getBoundingClientRect().toJSON(),
            );
            assert.deepEqual(
                [locked.x, locked.y, locked.width, locked.height],
                [96, 96 + titlebarHeight, 108, 88],
                "4 px outside the element",
            );
            // nothing about the lock in what is saved, the version, the dirty flag or an autosave
            const autosaves = h.messages.filter((m) => m.type === "autosave").length;
            assert.equal((await saved()).json.includes('"locked": true'), false);
            assert.equal(await version(), versionBefore, "locking is not a change of the scene");
            assert.equal(
                ok(await h.call("status")).dirty,
                false,
                "the lock doesn't make the note edited",
            );
            await new Promise((r) => setTimeout(r, 2500));
            assert.equal(
                h.messages.filter((m) => m.type === "autosave").length,
                autosaves,
                "the lock is never saved",
            );
            assert.equal(
                ok(await h.call("get_scene")).elements.find((e) => e.id === "a").locked,
                undefined,
                "the AI's view has no lock",
            );
            // a click, ⌘A and the eraser leave it alone; the rest of the canvas stays editable
            await click(150, 140);
            assert.deepEqual(ok(await h.call("get_scene")).selectedElementIds, []);
            await p.keyboard.press("ControlOrMeta+a");
            assert.ok(
                !ok(await h.call("get_scene")).selectedElementIds.includes("a"),
                "⌘A leaves it out",
            );
            await p.keyboard.press("Escape");
            await p.keyboard.press("e");
            await drag([110, 140], [190, 140]);
            await p.keyboard.press("v");
            assert.ok((await saved()).byId.a, "the eraser can't remove it");
            await click(150, 140, { button: "right" });
            await waitFor(() => exists(".context-menu"), 3000, "context menu");
            await p.click('.context-menu [data-testid="deleteSelectedElements"]');
            assert.ok((await saved()).byId.a, "Delete from the context menu can't remove it");
            ok(
                await h.call("update_elements", {
                    updates: [{ id: "a", backgroundColor: "#ffd8a8" }],
                }),
            );
            await click(900, 650, { button: "right" });
            await waitFor(() => exists(".context-menu"), 3000, "context menu");
            await p.click('.context-menu [data-testid="unlockAllElements"]');
            await click(150, 140);
            assert.deepEqual(
                ok(await h.call("get_scene")).selectedElementIds,
                [],
                "Unlock all doesn't free it",
            );
            await answer({ status: "done", message: "Orange." });
            assert.equal(
                (await saved()).byId.a.backgroundColor,
                "#ffd8a8",
                "Unlock all doesn't cost the AI's change",
            );
            ok(await h.call("edit", { action: "undo" }));
            assert.equal((await saved()).byId.a.backgroundColor, "#a5d8ff");
        },
    );

    await t.test(
        "Cancel before the request went out also releases the lock and keeps the canvas",
        async () => {
            await click(900, 650);
            await select(150, 140);
            const before = await saved();
            await p.click(".ai-floating-button");
            await p.keyboard.type("Never mind");
            // Enter starts the request; Cancel is pressed while the screenshot is held back (its PNG
            // encode waits until Cancel was clicked), so the order never depends on timing.
            const cancelled = await p.evaluate(async () => {
                const toBlob = HTMLCanvasElement.prototype.toBlob;
                let release;
                const cancelClicked = new Promise((resolve) => (release = resolve));
                HTMLCanvasElement.prototype.toBlob = function (...args) {
                    cancelClicked.then(() => toBlob.apply(this, args));
                };
                try {
                    const input = document.querySelector(".ai-input textarea");
                    input.dispatchEvent(
                        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
                    );
                    while (!document.querySelector(".ai-pill-cancel")) {
                        await new Promise((r) => requestAnimationFrame(r));
                    }
                    document.querySelector(".ai-pill-cancel").click();
                    return true;
                } finally {
                    HTMLCanvasElement.prototype.toBlob = toBlob;
                    release();
                }
            });
            assert.equal(cancelled, true);
            await waitFor(() => exists(".ai-toast"), 3000, "toast");
            assert.equal(await exists(".ai-locked:not([data-leaving])"), false);
            // its copy lifts (ai.css, 180 ms)
            await waitFor(async () => !(await exists(".ai-locked")), 1000, "the veil gone");
            assert.equal(await showsSelection(), true, "the selection is back");
            assert.equal((await saved()).json, before.json);
            assert.equal((await h.call("get_scene")).ok, false, "no draft left open");
        },
    );

    await t.test(
        "the user's own ⌘Z on a locked element never brings the lock back later",
        async () => {
            await click(900, 650);
            await drag([150, 140], [150, 200]);
            await click(900, 650);
            await select(150, 200);
            await ask("undo under the lock");
            for (let i = 0; i < 5 && (await saved()).byId.a.y !== 100; i++) {
                ok(await h.call("edit", { action: "undo" }));
            }
            ok(
                await h.call("update_elements", {
                    updates: [{ id: "a", backgroundColor: "#b2f2bb" }],
                }),
            );
            await answer({ status: "done", message: "Green." });
            assert.equal(
                (await saved()).byId.a.backgroundColor,
                "#a5d8ff",
                "the user changed it: the AI's change is dropped",
            );
            await click(900, 650);
            await drag([150, 140], [250, 140]);
            for (const action of ["undo", "redo", "undo", "undo", "redo", "redo"]) {
                ok(await h.call("edit", { action }));
                assert.equal(
                    Object.values((await saved()).byId).some((e) => e.locked),
                    false,
                    `after ${action}`,
                );
            }
            ok(await h.call("edit", { action: "undo" }));
            await click(900, 650);
        },
    );

    await t.test(
        "a result in the middle of a drag waits for it: the drag lands whole and keeps its own ⌘Z",
        async () => {
            await ask("add while dragging");
            ok(await h.call("add_elements", { elements: [box("m", 700, 500)] }));
            const uY = (await saved()).byId.u.y;
            await p.mouse.move(350, titlebarHeight + uY + 40);
            await p.mouse.down();
            await p.mouse.move(350, titlebarHeight + uY + 140, { steps: 5 });
            ok(await h.call("ai_result", { status: "done", message: "Added m." }));
            assert.equal(await exists(".ai-pill"), true, "still working until the drag ends");
            await p.mouse.move(350, titlebarHeight + uY + 190, { steps: 3 });
            await p.mouse.up();
            await waitFor(() => exists(".ai-toast"), 3000, "toast");
            assert.equal(
                await exists(".ai-input"),
                false,
                "the user was dragging: the input doesn't take the keyboard",
            );
            assert.equal((await saved()).byId.u.y, uY + 150, "the whole drag");
            assert.ok((await saved()).byId.m);
            ok(await h.call("edit", { action: "undo" }));
            assert.ok(!(await saved()).byId.m, "⌘Z takes out the AI's change");
            assert.equal((await saved()).byId.u.y, uY + 150, "…not the drag");
            ok(await h.call("edit", { action: "undo" }));
            assert.equal((await saved()).byId.u.y, uY, "the drag is its own step");
        },
    );

    await t.test(
        "the Done toast drops Undo once the user selects something (that is an undo step too)",
        async () => {
            await click(900, 650);
            await ask("one more");
            ok(await h.call("add_elements", { elements: [box("k", 700, 500)] }));
            await answer({ status: "done", message: "Added k." });
            assert.equal(
                await p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent),
                "Undo",
            );
            await click(150, 140);
            await waitFor(
                async () =>
                    (await p.evaluate(() => document.querySelector(".ai-toast-action"))) === null,
                3000,
                "Undo dropped",
            );
            ok(await h.call("edit", { action: "undo" }));
            ok(await h.call("edit", { action: "undo" }));
            await click(900, 650);
        },
    );

    await t.test("the lock is released on every kind of result", async () => {
        for (const result of [
            { status: "done", message: "ok" },
            { error: "cancelled" },
            { error: "usage_limit" },
            null,
        ]) {
            await click(900, 650);
            await select(150, 140);
            await ask(`release on ${JSON.stringify(result)}`);
            assert.equal(await exists(".ai-locked"), true);
            await answer(result);
            assert.equal(
                await exists(".ai-locked:not([data-leaving])"),
                false,
                JSON.stringify(result),
            );
            // its copy lifts (ai.css, 180 ms)
            await waitFor(
                async () => !(await exists(".ai-locked")),
                1000,
                `the veil gone ${JSON.stringify(result)}`,
            );
            assert.equal((await saved()).byId.a.locked, false, JSON.stringify(result));
            await click(900, 650);
            await select(150, 140);
        }
        // ⌘Z after an apply never brings the lock back
        await ask("change a");
        ok(await h.call("update_elements", { updates: [{ id: "a", backgroundColor: "#b2f2bb" }] }));
        await answer({ status: "done", message: "Green." });
        ok(await h.call("edit", { action: "undo" }));
        assert.equal((await saved()).byId.a.locked, false, "after undo");
        ok(await h.call("edit", { action: "redo" }));
        assert.equal((await saved()).byId.a.locked, false, "after redo");
    });

    await t.test(
        "done without a final message still lands the AI's work, with the text Done.",
        async () => {
            await click(900, 650);
            await ask("silent");
            ok(await h.call("add_elements", { elements: [box("q", 700, 500)] }));
            await answer({ status: "done", message: "" });
            assert.ok((await saved()).byId.q);
            assert.equal(
                await p.evaluate(() => document.querySelector(".ai-toast-message").textContent),
                "Done.",
            );
            assert.equal(
                await p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent),
                "Undo",
            );
            await p.click(".ai-toast-action");
            await waitFor(async () => !(await saved()).byId.q, 3000, "undone");
        },
    );

    await t.test(
        "a change that changes nothing makes no undo step: ⌘Z stays the user's",
        async () => {
            await click(900, 650);
            // the user's own step: draw a box
            await p.keyboard.press("r");
            await drag([600, 500], [660, 560]);
            await click(900, 650);
            const before = await saved();
            const versionBefore = await version();
            await ask("give a the colour it already has");
            ok(
                await h.call("update_elements", {
                    updates: [{ id: "a", backgroundColor: before.byId.a.backgroundColor }],
                }),
            );
            ok(await h.call("add_elements", { elements: [box("gone", 700, 300)] }));
            ok(await h.call("delete_elements", { ids: ["gone"] }));
            await answer({ status: "done", message: "a is blue." });
            assert.equal(
                await p.evaluate(() => document.querySelector(".ai-toast-action")),
                null,
                "no Undo",
            );
            assert.equal(await version(), versionBefore, "nothing applied");
            assert.equal((await saved()).json, before.json);
            // ⌘Z walks back the user's own steps (the deselect, then the box); there is no AI step on top
            for (
                let i = 0;
                i < 3 &&
                Object.keys((await saved()).byId).length === Object.keys(before.byId).length;
                i++
            ) {
                ok(await h.call("edit", { action: "undo" }));
            }
            assert.equal(
                Object.keys((await saved()).byId).length,
                Object.keys(before.byId).length - 1,
                "the user's box",
            );
        },
    );

    await t.test(
        "a dropped change takes its partners with it: label and container, arrow and shape",
        async () => {
            await click(900, 650);
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        { ...box("lb", 100, 300), width: 200, label: { text: "Hi" } },
                        box("s", 400, 300),
                        box("t", 600, 300),
                    ],
                }),
            );
            await click(900, 650);
            await ask("delete lb and connect s to t");
            ok(await h.call("delete_elements", { ids: ["lb"] }));
            ok(
                await h.call("add_elements", {
                    elements: [{ type: "arrow", id: "st", start: { id: "s" }, end: { id: "t" } }],
                }),
            );
            // the user edits the label of lb and moves s
            // (no floating AI button while the AI works: the selection is read from the scene)
            await click(120, 310);
            await waitFor(
                async () => ok(await h.call("get_scene")).selectedElementIds.includes("lb"),
                3000,
                "lb selected",
            );
            await p.keyboard.press("Enter");
            await waitFor(() => exists("textarea.excalidraw-wysiwyg"), 3000, "label editor");
            await p.keyboard.press("End");
            await p.keyboard.type("!");
            await p.keyboard.press("Escape");
            await click(900, 650);
            await drag([450, 340], [450, 440]);
            await click(900, 650);
            await answer({ status: "done", message: "Done." });
            const after = await saved();
            const label = Object.values(after.byId).find((e) => e.containerId === "lb");
            assert.ok(after.byId.lb, "the container stays: its label was the user's");
            assert.equal(label?.text, "Hi!", "with the user's label in it");
            assert.equal(
                after.byId.st,
                undefined,
                "the arrow to the shape the user moved is dropped",
            );
            assert.ok(
                !(after.byId.t.boundElements ?? []).some((b) => b.id === "st"),
                "…and its other end too",
            );
            assert.ok(!(after.byId.s.boundElements ?? []).some((b) => b.id === "st"));
        },
    );

    await t.test(
        "an arrow attached elsewhere and a deleted frame are dropped whole when the user changed a partner",
        async () => {
            await click(900, 650);
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        box("o1", 800, 100),
                        box("o2", 1000, 100),
                        box("o3", 1000, 250),
                        { type: "arrow", id: "oa", start: { id: "o1" }, end: { id: "o2" } },
                        box("fc", 850, 480),
                        {
                            type: "frame",
                            id: "ff",
                            x: 800,
                            y: 450,
                            width: 300,
                            height: 150,
                            name: "Frame",
                            children: ["fc"],
                        },
                    ],
                }),
            );
            await click(900, 650);
            await ask("attach oa to o3 and delete the frame");
            ok(await h.call("update_elements", { updates: [{ id: "oa", end: { id: "o3" } }] }));
            ok(await h.call("delete_elements", { ids: ["ff"] }));
            // the user moves o3 and renames the frame
            await drag([1050, 290], [1050, 360]);
            await click(900, 650);
            await p.dblclick('[id$="-frame-name-ff"]');
            await waitFor(() => exists('[id$="-frame-name-ff"] input'), 3000, "frame name editor");
            await p.keyboard.type("Mine");
            await p.keyboard.press("Enter");
            await answer({ status: "done", message: "Done." });
            const after = await saved();
            assert.equal(
                after.byId.oa.endBinding.elementId,
                "o2",
                "the arrow stays on o2: the user moved o3",
            );
            assert.ok(after.byId.o2.boundElements.some((b) => b.id === "oa"));
            assert.ok(!(after.byId.o3.boundElements ?? []).some((b) => b.id === "oa"));
            assert.equal(after.byId.ff.name, "Mine", "the frame the user renamed stays");
            assert.equal(after.byId.fc.frameId, "ff", "…with what is in it");
        },
    );

    await t.test(
        "the lock never leaks: copies of a locked element in a frame, the clipboard; the user's own lock stays",
        async () => {
            await click(900, 650);
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        box("in", 150, 480),
                        {
                            type: "frame",
                            id: "fr",
                            x: 100,
                            y: 450,
                            width: 220,
                            height: 150,
                            name: "F",
                            children: ["in"],
                        },
                        box("mine", 400, 480),
                    ],
                }),
            );
            // the user locks "mine" themselves
            await select(450, 520);
            await click(450, 520, { button: "right" });
            await waitFor(() => exists(".context-menu"), 3000, "context menu");
            await p.click('.context-menu [data-testid="toggleElementLock"]');
            assert.equal((await saved()).byId.mine.locked, true);
            // it stays selected after Lock: hand it over; it is still locked after the request
            await ask("look at mine");
            assert.deepEqual(sends().at(-1).selectedIds, ["mine"]);
            await answer({ status: "done", message: "Looked." });
            assert.equal(
                (await saved()).byId.mine.locked,
                true,
                "the user's own lock stays after the request",
            );
            await click(900, 650);
            await select(200, 520);
            await ask("look at it");
            const beforeCopies = (await saved()).byId;
            // box-select the frame with its locked child, add it to the library, duplicate it, copy it
            await drag([60, 420], [360, 640]);
            await click(300, 580, { button: "right" });
            await waitFor(() => exists(".context-menu"), 3000, "context menu");
            await p.click('.context-menu [data-testid="addToLibrary"]');
            await waitFor(
                () => h.messages.some((m) => m.type === "library" && m.items.includes('"fr"')),
                3000,
                "library",
            );
            const library = h.messages.filter((m) => m.type === "library").at(-1).items;
            assert.equal(
                /"locked":\s*true/.test(library),
                false,
                "nothing locked in the saved library",
            );
            await drag([60, 420], [360, 640]);
            await p.keyboard.press("ControlOrMeta+d");
            const { clipboard } = ok(await h.call("edit", { action: "copy" }));
            assert.equal(
                /"locked":\s*true/.test(clipboard["text/plain"] ?? ""),
                false,
                "nothing locked on the clipboard",
            );
            const copies = Object.values((await saved()).byId).filter(
                (e) => !(e.id in beforeCopies),
            );
            assert.ok(copies.length >= 2, "the frame and its child were duplicated");
            assert.ok(
                copies.every((e) => !e.locked),
                "the copies are not locked",
            );
            await click(900, 650);
            await answer({ status: "done", message: "Looked." });
            const notMine = (state) => Object.values(state.byId).filter((e) => e.id !== "mine");
            const after = await saved();
            assert.equal(after.byId.mine.locked, true, "the user's own lock stays");
            assert.ok(
                notMine(after).every((e) => !e.locked),
                "no other lock",
            );
            for (const action of ["undo", "undo", "redo", "redo"]) {
                ok(await h.call("edit", { action }));
                assert.ok(
                    notMine(await saved()).every((e) => !e.locked),
                    `after ${action}`,
                );
            }
        },
    );

    /** The view once an eased scroll has come to rest: the same twice, 250 ms apart. */
    const restingView = async () => {
        const read = async () => {
            const { scrollX, scrollY, zoom, zoomFromCache } = ok(await h.call("diagnostics"));
            return { scrollX, scrollY, zoom, zoomFromCache };
        };
        let last = await read();
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 250));
            const now = await read();
            const isResting = !now.zoomFromCache && JSON.stringify(now) === JSON.stringify(last);
            if (isResting) {
                return now;
            }
            last = now;
        }
        throw new Error("the view never came to rest");
    };
    /** A canvas rectangle on screen at the current view (the sidebar is closed: no left offset). */
    const onScreen = async ({ x, y, width, height }) => {
        const { scrollX, scrollY, zoom } = ok(await h.call("diagnostics"));
        return {
            left: (x + scrollX) * zoom,
            top: (y + scrollY) * zoom + titlebarHeight,
            right: (x + width + scrollX) * zoom,
            bottom: (y + height + scrollY) * zoom + titlebarHeight,
        };
    };
    const placeholderBox = () =>
        p.evaluate(() => {
            const el = document.querySelector(".ai-placeholder:not([data-leaving])");
            if (!el) {
                return null;
            }
            const { left, top, right, bottom } = el.getBoundingClientRect();
            return {
                left,
                top,
                right,
                bottom,
                pointerEvents: getComputedStyle(el).pointerEvents,
                compact: el.classList.contains("compact"),
            };
        });
    /** Waits until the placeholder lies on `expected` (a screen rectangle), within half a pixel. */
    const placeholderOn = (expected, what) =>
        waitFor(
            async () => {
                const shown = await placeholderBox();
                return (
                    !!shown &&
                    ["left", "top", "right", "bottom"].every(
                        (side) => Math.abs(shown[side] - expected[side]) < 0.5,
                    )
                );
            },
            3000,
            what,
        );
    /** Scrolls the canvas with the mouse wheel, as a user pans, and waits for the view to rest. */
    const pan = async (dx, dy) => {
        await p.mouse.move(640, 400);
        await p.mouse.wheel(dx, dy);
        return restingView();
    };

    await t.test(
        "the placeholder: none until the AI draws, then over what it drew, never in the way",
        async () => {
            ok(
                await callAsApp(h, "add_elements", {
                    elements: [
                        box("gone", 700, 300),
                        box("keep", 900, 300),
                        {
                            type: "arrow",
                            id: "to-gone",
                            start: { id: "keep" },
                            end: { id: "gone" },
                        },
                    ],
                }),
            );
            await select(150, 140);
            await ask("draw below it");
            assert.equal(await exists(".ai-locked"), true, "the veil is on");
            assert.equal(await placeholderBox(), null, "no placeholder before the AI draws");

            // the arrow bound to it is unbound: a change, but not one that shows
            ok(await h.call("delete_elements", { ids: ["gone"] }));
            await new Promise((r) => setTimeout(r, 300));
            assert.equal(await placeholderBox(), null, "a delete alone shows none");

            ok(await h.call("add_elements", { elements: [box("drawn", 100, 420)] }));
            await placeholderOn(
                await onScreen({ x: 100, y: 420, width: 100, height: 80 }),
                "the placeholder over the drawn box",
            );
            const shown = await placeholderBox();
            assert.equal(shown.pointerEvents, "none");
            assert.equal(shown.compact, true, "80 high: no room for the rows, only the outline");

            ok(await h.call("add_elements", { elements: [box("drawn2", 400, 420)] }));
            await placeholderOn(
                await onScreen({ x: 100, y: 420, width: 400, height: 80 }),
                "the placeholder grown over both",
            );

            const panned = await pan(0, 60);
            await placeholderOn(
                await onScreen({ x: 100, y: 420, width: 400, height: 80 }),
                "the placeholder moved with the canvas",
            );

            await answer({ status: "done", message: "Added." });
            assert.ok((await saved()).byId.drawn, "the result landed");
            assert.deepEqual(await restingView(), panned, "panned meanwhile: the view stays");
            await pan(0, -60);
            await click(900, 650);
        },
    );

    await t.test(
        "a cancelled request's placeholder does not come back with the next one",
        async () => {
            await click(900, 650);
            await ask("draw, then cancel");
            ok(await h.call("add_elements", { elements: [box("cancelled", 500, 420)] }));
            await waitFor(async () => !!(await placeholderBox()), 3000, "the placeholder");
            await answer({ error: "cancelled" });
            await ask("the next request");
            assert.equal(await placeholderBox(), null, "nothing drawn yet");
            await answer({ error: "cancelled" });
        },
    );

    await t.test("a result half out of sight is scrolled wholly into view at the end", async () => {
        const before = await restingView();
        const { width, height } = await p.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
        }));
        // Half past the right edge of the canvas
        const x = (width - 50) / before.zoom - before.scrollX;
        await ask("half out of sight");
        ok(await h.call("add_elements", { elements: [box("half", x, 300)] }));
        await answer({ status: "done", message: "Added." });
        const after = await restingView();
        assert.equal(after.zoom, before.zoom, "fits: no zoom");
        assert.notEqual(after.scrollX, before.scrollX, "the view moved");
        assert.ok(
            Math.abs(after.scrollY - before.scrollY) < 0.5,
            "only as far as needed: not up or down",
        );
        const shown = await onScreen({ x, y: 300, width: 100, height: 80 });
        const toolbarBottom = await p.evaluate(
            () => document.querySelector(".App-toolbar").getBoundingClientRect().bottom,
        );
        // Clear of the toolbar, and of the input and toast above the 26 px status bar
        assert.ok(
            shown.left >= 0 &&
                shown.right <= width &&
                shown.top >= toolbarBottom &&
                shown.bottom <= height - 26 - 104,
            `wholly in sight: ${JSON.stringify(shown)}`,
        );
        // the view back where it was, for the next tests
        await p.mouse.move(640, 400);
        await p.mouse.wheel((after.scrollX - before.scrollX) * after.zoom, 0);
        await waitFor(
            async () => Math.abs((await restingView()).scrollX - before.scrollX) < 0.5,
            5000,
            "the view back",
        );
    });

    await t.test("a result wholly in sight leaves the view where it is", async () => {
        const before = await restingView();
        const middle = {
            x: 640 / before.zoom - before.scrollX,
            y: 360 / before.zoom - before.scrollY,
        };
        await ask("in the middle");
        ok(await h.call("add_elements", { elements: [box("middle", middle.x, middle.y)] }));
        await answer({ status: "done", message: "Added." });
        assert.deepEqual(await restingView(), before);
    });

    await t.test(
        "the view stays when the result is in sight, and moves to it only when it is not",
        async () => {
            await click(900, 650);
            const zoom = ok(await h.call("diagnostics")).zoom;
            await ask("in sight");
            ok(await h.call("add_elements", { elements: [box("near", 700, 120)] }));
            await answer({ status: "done", message: "Added." });
            assert.equal(ok(await h.call("diagnostics")).zoom, zoom, "no zoom");
            await select(150, 140);
            await click(900, 650);
            await ask("far away");
            ok(await h.call("add_elements", { elements: [box("far", 5000, 5000)] }));
            await answer({ status: "done", message: "Added far away." });
            assert.equal((await restingView()).zoom, zoom, "still no zoom");
            // the view moved to it
            const far = await onScreen({ x: 5000, y: 5000, width: 100, height: 80 });
            await p.mouse.click((far.left + far.right) / 2, (far.top + far.bottom) / 2);
            await waitFor(() => exists(".ai-floating-button"), 3000, "the far box is in view");
        },
    );

    // The canvas is 800 - 40 (title bar) - 26 (status bar) = 734 high; the input and the toast
    // above it cover its bottom 104 px once a result lands.
    const canvasHeight = 734;
    const coveredBottom = 104;

    await t.test(
        "a result cut off by the input at the bottom moves up just clear of it, with the margin",
        async () => {
            await click(900, 650);
            const before = await restingView();
            // its bottom 10 px into the covered strip
            const bottom = canvasHeight - coveredBottom + 10;
            const scene = {
                x: 600 / before.zoom - before.scrollX,
                y: (bottom - 80 * before.zoom) / before.zoom - before.scrollY,
            };
            await ask("near the bottom");
            ok(await h.call("add_elements", { elements: [box("low", scene.x, scene.y)] }));
            await answer({ status: "done", message: "Added." });
            const after = await restingView();
            assert.equal(after.zoom, before.zoom);
            assert.ok(Math.abs(after.scrollX - before.scrollX) < 0.5, "not sideways");
            const shown = await onScreen({ ...scene, width: 100, height: 80 });
            assert.ok(
                Math.abs(shown.bottom - titlebarHeight - (canvasHeight - coveredBottom - 24)) < 0.5,
                `24 px above the covered strip: ${JSON.stringify(shown)}`,
            );
        },
    );

    await t.test("no scroll at the end when the user panned during the request", async () => {
        await click(900, 650);
        const before = await restingView();
        // half past the right edge, as in the scroll test
        const x = (1280 - 50) / before.zoom - before.scrollX;
        await ask("half out of sight, but the user pans");
        ok(await h.call("add_elements", { elements: [box("panned", x, 300)] }));
        const panned = await pan(0, 30);
        await answer({ status: "done", message: "Added." });
        assert.deepEqual(await restingView(), panned);
    });

    await t.test(
        "zoomed out: a small result keeps the zoom (never zoomed in); a big one zooms out",
        async () => {
            await click(900, 650);
            for (let i = 0; i < 10 && ok(await h.call("diagnostics")).zoom > 0.51; i++) {
                ok(await h.call("view", { action: "zoomOut" }));
                await restingView();
            }
            const before = await restingView();
            assert.ok(Math.abs(before.zoom - 0.5) < 0.01, `zoom ${before.zoom}`);

            const x = (1280 - 25) / before.zoom - before.scrollX;
            await ask("small, half out of sight");
            ok(await h.call("add_elements", { elements: [box("small", x, 300)] }));
            await answer({ status: "done", message: "Added." });
            const afterSmall = await restingView();
            assert.equal(afterSmall.zoom, before.zoom, "never zoomed in");
            const small = await onScreen({ x, y: 300, width: 100, height: 80 });
            assert.ok(small.right <= 1280, `in sight: ${JSON.stringify(small)}`);

            await click(900, 650);
            const big = {
                type: "rectangle",
                id: "big",
                x: 640 / afterSmall.zoom - afterSmall.scrollX,
                y: 0,
                width: 4000,
                height: 3000,
            };
            await ask("too big for the view");
            ok(await h.call("add_elements", { elements: [big] }));
            await answer({ status: "done", message: "Added." });
            const afterBig = await restingView();
            assert.ok(afterBig.zoom < afterSmall.zoom, `zoomed out: ${afterBig.zoom}`);
            const shown = await onScreen(big);
            assert.ok(
                shown.left >= 0 &&
                    shown.right <= 1280 &&
                    shown.bottom - titlebarHeight <= canvasHeight - coveredBottom,
                `wholly in sight: ${JSON.stringify(shown)}`,
            );

            // back to 100 %, without the big box, for the next tests
            ok(await h.call("edit", { action: "undo" }));
            ok(await h.call("view", { action: "actualSize" }));
            await restingView();
        },
    );

    await t.test("another drawing replacing the canvas ends the request's hold on it", async () => {
        const other = JSON.stringify({
            type: "excalidraw",
            version: 2,
            source: "test",
            elements: [],
            appState: {},
            files: {},
        });
        await click(900, 650);
        await ask("replaced during the request");
        ok(await h.call("add_elements", { elements: [box("lost", 100, 100)] }));
        ok(await h.call("load_scene_json", { json: other }));
        assert.equal(
            (await h.call("add_elements", { elements: [box("late", 0, 0)] })).ok,
            false,
            "draft gone",
        );
        await answer({ status: "done", message: "Added." });
        assert.deepEqual(
            Object.keys((await saved()).byId),
            [],
            "nothing landed in the other drawing",
        );
        assert.equal(await p.evaluate(() => document.querySelector(".ai-toast-action")), null);

        // replaced while the apply waits for the user's drag (a box selection) to end
        await ask("replaced while waiting");
        ok(await h.call("add_elements", { elements: [box("lost2", 400, 100)] }));
        await p.mouse.move(900, 600);
        await p.mouse.down();
        await p.mouse.move(800, 500, { steps: 3 });
        ok(await h.call("ai_result", { status: "done", message: "Added." }));
        ok(await h.call("ai_result", { status: "done", message: "Twice." }));
        ok(await h.call("load_scene_json", { json: other }));
        await p.mouse.up();
        await waitFor(() => exists(".ai-toast"), 3000, "toast");
        assert.deepEqual(Object.keys((await saved()).byId), [], "the waiting apply was dropped");
        assert.equal(
            await p.evaluate(() => document.querySelector(".ai-toast-message").textContent),
            "Added.",
            "the first result ends the request; the second is ignored",
        );
    });

    await t.test(
        "a note switch during a request: the veil and placeholder don't dissolve over the new drawing",
        async () => {
            // The same drawing loaded again: same ids, same view, so only the switch itself can tell.
            const one = JSON.stringify({
                type: "excalidraw",
                version: 2,
                source: "test",
                appState: {},
                files: {},
                elements: [
                    {
                        ...box("same", 0, 0),
                        angle: 0,
                        strokeColor: "#1e1e1e",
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
                        boundElements: null,
                        updated: 1,
                        link: null,
                        locked: false,
                    },
                ],
            });
            ok(await h.call("load_scene_json", { json: one }));
            await select(640, 367);
            await ask("switched during the request");
            ok(await h.call("add_elements", { elements: [box("drawn", 300, 300)] }));
            await waitFor(() => exists(".ai-placeholder"), 3000, "the placeholder");
            ok(await h.call("load_scene_json", { json: one }));
            await p.evaluate(() => {
                window.leavingCopies = 0;
                new MutationObserver(() => {
                    window.leavingCopies += document.querySelectorAll(
                        ".ai-placeholder[data-leaving], .ai-locked[data-leaving]",
                    ).length;
                }).observe(document.body, { childList: true, subtree: true });
            });
            await answer({ error: "cancelled" });
            await p.evaluate(
                () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
            );
            assert.equal(await p.evaluate(() => window.leavingCopies), 0);
        },
    );

    await t.test(
        "a file that does not load leaves the request's lock and draft as they were",
        async () => {
            await select(640, 367);
            await ask("a broken file arrives");
            ok(await h.call("add_elements", { elements: [box("kept", 300, 0)] }));
            const broken = await h.call("load_scene_json", { json: "{ not a drawing" });
            assert.equal(broken.ok, false);
            assert.equal(
                (await saved()).byId.same.locked,
                false,
                "what autosave writes holds no lock",
            );
            ok(await h.call("add_elements", { elements: [box("later", 500, 0)] }));
            await answer({ status: "done", message: "Added." });
            const after = await saved();
            assert.ok(after.byId.kept && after.byId.later, "the draft landed");
            assert.equal(after.byId.same.locked, false, "unlocked after the request");
        },
    );

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// WebKit has no canvas filters: the page brings its own, so the export dialog still offers
// "Dark mode" and dark PNGs come out dark (L4).
test("dark export without canvas filters (WebKit)", async (t) => {
    const h = await startHarness({ init: () => delete CanvasRenderingContext2D.prototype.filter });
    t.after(() => h.close());
    const p = h.page;
    assert.equal(
        await p.evaluate(
            () =>
                Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "filter")?.get
                    ?.name ?? "",
        ),
        "get",
    );
    const pixel = await p.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 4;
        const ctx = canvas.getContext("2d");
        ctx.filter = "invert(93%) hue-rotate(180deg)";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 4, 4);
        const img = new Image();
        img.src = canvas.toDataURL("image/png");
        await img.decode();
        const out = document.createElement("canvas");
        out.width = out.height = 4;
        const o = out.getContext("2d");
        o.drawImage(img, 0, 0);
        return [...o.getImageData(1, 1, 1, 1).data];
    });
    assert.deepEqual(
        pixel.slice(0, 3).map((v) => Math.abs(v - 18) <= 1),
        [true, true, true],
        `white became ${pixel}`,
    );
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "rectangle", x: 0, y: 0, width: 100, height: 60 }],
        }),
    );
    ok(await h.call("set_theme_preference", { preference: "dark" }));
    ok(await h.call("open_export_dialog"));
    await waitFor(
        () => p.evaluate(() => !!document.querySelector(".ImageExportModal")),
        3000,
        "export dialog",
    );
    await new Promise((r) => setTimeout(r, 500));
    const dialog = await p.evaluate(() => ({
        text: document.querySelector(".ImageExportModal").innerText,
        preview: getComputedStyle(document.querySelector(".ImageExportModal canvas")).filter,
    }));
    assert.match(dialog.text, /Dark mode/);
    assert.match(dialog.preview, /invert/);
    assert.deepEqual(h.errors, []);
});

// Smooth and light on the Mac: an idle page that sleeps, trackpad pinch (Safari's gesture
// events) that draws from cached bitmaps, a recovery copy that isn't rewritten on every pause.
test("smooth and light", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    ok(
        await callAsApp(h, "add_elements", {
            elements: [
                { type: "rectangle", x: 0, y: 0, width: 200, height: 80, label: { text: "流程" } },
            ],
        }),
    );
    /** requestAnimationFrame calls during `ms`: 0 means the page lets the Mac idle. */
    const frameRequests = (ms) =>
        p.evaluate(
            (ms) =>
                new Promise((resolve) => {
                    const raf = window.requestAnimationFrame;
                    let n = 0;
                    window.requestAnimationFrame = (cb) => {
                        n++;
                        return raf(cb);
                    };
                    setTimeout(() => {
                        window.requestAnimationFrame = raf;
                        resolve(n);
                    }, ms);
                }),
            ms,
        );

    await t.test("the page sleeps when nothing moves", async () => {
        await new Promise((r) => setTimeout(r, 1000));
        assert.equal(await frameRequests(1000), 0);
    });

    await t.test(
        "the laser pointer still draws its trail, then the page sleeps again",
        async () => {
            await p.mouse.click(640, 600);
            await p.keyboard.press("k");
            await p.mouse.move(500, 500);
            await p.mouse.down();
            for (let i = 1; i <= 10; i++) {
                await p.mouse.move(500 + i * 20, 500 + i * 5);
            }
            const trail = await p.evaluate(() =>
                [...document.querySelectorAll(".excalidraw svg path")].some(
                    (e) => (e.getAttribute("d") ?? "").length > 20,
                ),
            );
            await p.mouse.up();
            assert.ok(trail, "laser trail drawn");
            await p.keyboard.press("Escape");
            await p.keyboard.press("v");
            await new Promise((r) => setTimeout(r, 1500));
            assert.equal(await frameRequests(1000), 0);
        },
    );

    await t.test(
        "pinch: one zoom step per frame, sharp again when the fingers rest or lift",
        async () => {
            await p.mouse.move(640, 400);
            const r = await p.evaluate(async () => {
                const diag = async () =>
                    JSON.parse(await window.excalidrawBridge.handle("diagnostics", "")).result;
                const frame = () =>
                    new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
                const canvas = document.querySelector("canvas.interactive");
                let steps = 0;
                document.addEventListener("gesturechange", () => steps++);
                const fire = (type, scale) => {
                    const e = new Event(type, { bubbles: true, cancelable: true });
                    e.scale = scale;
                    canvas.dispatchEvent(e);
                };
                const start = (await diag()).zoom;
                fire("gesturestart", 1);
                for (const scale of [1.1, 1.2, 1.3, 1.4, 1.5]) {
                    fire("gesturechange", scale); // one frame's worth
                }
                const sameFrame = steps;
                await frame();
                const moving = await diag();
                const stepsAfterFrame = steps;
                await new Promise((f) => setTimeout(f, 300));
                const resting = await diag();
                fire("gesturechange", 1.6);
                fire("gestureend", 1.6); // lifted before the next frame: the last step still counts
                await frame();
                const lifted = await diag();
                return { start, sameFrame, stepsAfterFrame, moving, resting, lifted };
            });
            assert.equal(r.sameFrame, 0, "no zoom step before the frame");
            assert.equal(r.stepsAfterFrame, 1, "one zoom step for the frame");
            assert.ok(
                Math.abs(r.moving.zoom - r.start * 1.5) < 0.01,
                `zoom ${r.moving.zoom} from ${r.start}`,
            );
            assert.equal(r.moving.zoomFromCache, true, "cached bitmaps while moving");
            assert.equal(r.resting.zoomFromCache, false, "sharp when the fingers rest");
            assert.ok(
                Math.abs(r.lifted.zoom - r.start * 1.6) < 0.01,
                `zoom ${r.lifted.zoom} from ${r.start}`,
            );
            assert.equal(r.lifted.zoomFromCache, false, "sharp when the fingers lift");
        },
    );

    assert.deepEqual(h.errors, []);
});

// Autosave (bridge.ts): the page asks the shell to save once the drawing stops changing; the shell
// answers with get_scene_json, writes the file and calls mark_saved with the key it got.
// The page's clock is Playwright's: time still flows, and `pause` jumps it forward, so the 2 s and
// 30 s waits take no real time and the gaps between edits stay far from the 2 s line.
test("autosave: the shell is asked to save 2 s after the drawing last changed", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    await h.page.clock.install();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    /** `ms` of page time, then a moment for the page's messages to arrive here. */
    const pause = async (ms) => {
        await h.page.clock.fastForward(ms);
        await sleep(200);
    };
    const asks = () => h.messages.filter((m) => m.type === "autosave").length;
    /** "— Edited" shown, even for a moment. */
    const editedFlags = () => h.messages.filter((m) => m.type === "dirty" && m.value).length;
    const dirty = async () => ok(await h.call("status")).dirty;
    let edits = 0;
    const edit = async () => {
        edits++;
        ok(await h.call("edit", { action: "paste", text: `edit ${edits}` }));
        await waitFor(dirty, 3000, "edited");
    };
    const shellSaves = async () =>
        ok(await h.call("mark_saved", { key: ok(await h.call("get_scene_json")).key }));
    // All four keys, so nothing is taken over from the drawing shown before (Excalidraw's restore
    // keeps the shown value of a key the file leaves out)
    const plain = {
        viewBackgroundColor: "#ffffff",
        gridModeEnabled: false,
        gridSize: 20,
        gridStep: 5,
    };
    const coloured = {
        viewBackgroundColor: "#fff3bf",
        gridModeEnabled: true,
        gridSize: 20,
        gridStep: 5,
    };
    // What a note can hold that might change by itself after loading: CJK text (fonts load late), a
    // label bound to its shape, an image
    const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const noteWith = (appState) =>
        JSON.stringify({
            type: "excalidraw",
            version: 2,
            elements: [
                {
                    type: "text",
                    id: "t",
                    x: 0,
                    y: 0,
                    width: 120,
                    height: 25,
                    text: "流程 你好",
                    originalText: "流程 你好",
                    fontSize: 20,
                    fontFamily: 5,
                },
                {
                    type: "rectangle",
                    id: "r",
                    x: 0,
                    y: 100,
                    width: 200,
                    height: 80,
                    boundElements: [{ id: "l", type: "text" }],
                },
                {
                    type: "text",
                    id: "l",
                    x: 50,
                    y: 125,
                    width: 100,
                    height: 25,
                    text: "標籤",
                    originalText: "標籤",
                    fontSize: 20,
                    fontFamily: 5,
                    containerId: "r",
                    textAlign: "center",
                    verticalAlign: "middle",
                },
                {
                    type: "image",
                    id: "i",
                    x: 300,
                    y: 0,
                    width: 40,
                    height: 40,
                    fileId: "f1",
                    status: "saved",
                },
            ],
            appState,
            files: {
                f1: {
                    id: "f1",
                    mimeType: "image/png",
                    dataURL: `data:image/png;base64,${png}`,
                    created: 1,
                },
            },
        });
    const opensClean = async (json, what) => {
        const before = asks();
        const flagged = editedFlags();
        ok(await h.call("load_scene_json", { json }));
        await pause(3000);
        assert.equal(asks(), before, `${what}: no ask`);
        assert.equal(await dirty(), false, `${what}: not edited`);
        assert.equal(editedFlags(), flagged, `${what}: no “— Edited” flash`);
    };
    await h.page.mouse.click(640, 500);

    // The canvas starts plain, so the first note's grid and colour differ from what was shown
    await t.test(
        "opening a note and leaving it alone writes nothing, whatever background and grid it has",
        async () => {
            await opensClean(
                noteWith(coloured),
                "a coloured note with grid after the plain canvas",
            );
            await opensClean(noteWith(plain), "a plain note after a coloured one");
            await opensClean(noteWith(coloured), "a coloured one again");
        },
    );

    await t.test("closing a coloured note leaves the empty canvas clean", async () => {
        const before = asks();
        const flagged = editedFlags();
        ok(await h.call("new_scene"));
        await pause(3000);
        assert.equal(asks(), before);
        assert.equal(await dirty(), false);
        assert.equal(editedFlags(), flagged, "no “— Edited” flash");
        ok(await h.call("load_scene_json", { json: noteWith(plain) }));
    });

    await t.test("one ask, 2 s after the last change; none during the pause", async () => {
        const before = asks();
        await edit();
        await pause(1000);
        await edit();
        await pause(1000);
        assert.equal(asks(), before, "the second change started the pause again");
        await pause(1500);
        await waitFor(() => asks() === before + 1, 2000, "autosave 2 s after the last change");
        assert.deepEqual(h.messages.filter((m) => m.type === "autosave").at(-1), {
            type: "autosave",
        });
        await pause(3000);
        assert.equal(asks(), before + 1, "nothing changed since: asked once");
    });

    await t.test("the shell's save clears “— Edited” and the pending ask", async () => {
        await edit();
        await shellSaves();
        assert.equal(await dirty(), false);
        const before = asks();
        await pause(3000);
        assert.equal(asks(), before, "saved already");
    });

    await t.test(
        "edits that never pause are asked for once the first of them is 30 s old",
        async () => {
            // One edit each second of page time (plus the real time the edit takes, well under 1 s)
            const editForSeconds = async (seconds) => {
                for (let i = 0; i < seconds; i++) {
                    await edit();
                    await h.page.clock.fastForward(1000);
                }
                await sleep(200);
            };
            const before = asks();
            await editForSeconds(20);
            assert.equal(asks(), before, "no pause yet, and not 30 s");
            await editForSeconds(14);
            assert.equal(asks(), before + 1, "asked once after 30 s, without a pause");
            // The next 30 s count from that ask: the edits after it are not asked for at every stroke
            await editForSeconds(5);
            assert.equal(asks(), before + 1);
            await shellSaves();
        },
    );

    await t.test(
        "an edit made while the shell wrote the file stays edited and is asked for next",
        async () => {
            await edit();
            const { key } = ok(await h.call("get_scene_json"));
            ok(await h.call("edit", { action: "paste", text: "while saving" }));
            const before = asks();
            ok(await h.call("mark_saved", { key }));
            assert.equal(await dirty(), true);
            await pause(2500);
            await waitFor(() => asks() === before + 1, 2000, "autosave for the later edit");
            await shellSaves();
        },
    );

    await t.test(
        "a save that ends after another drawing was loaded says nothing about it",
        async () => {
            await edit();
            const { key } = ok(await h.call("get_scene_json"));
            ok(await h.call("load_scene_json", { json: noteWith(coloured) }));
            const before = asks();
            ok(await h.call("mark_saved", { key }));
            assert.equal(await dirty(), false, "the note just opened is not edited");
            await pause(3000);
            assert.equal(asks(), before, "and not asked for");
        },
    );

    await t.test("the theme and zoom are not in the file: no ask, not edited", async () => {
        await shellSaves();
        const before = asks();
        ok(await h.call("view", { action: "toggleTheme" }));
        ok(await h.call("view", { action: "zoomIn" }));
        await pause(3500);
        assert.equal(asks(), before);
        assert.equal(await dirty(), false);
    });

    assert.deepEqual(h.errors, []);
});

// WebKit stretches a colour emoji's bitmap when the canvas is scaled (blurry when zoomed in), so
// text with an emoji is drawn at its on-screen size with the scale taken out (canvasEmoji.ts).
test("emoji drawn at their on-screen size", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const r = await h.page.evaluate(() => {
        const canvas = (w, h) =>
            Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext(
                "2d",
            );
        const pixels = (ctx) =>
            ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.join();
        // Excalidraw's way: element font size, canvas scaled by zoom × pixel ratio, rotated too
        const a = canvas(400, 200);
        a.translate(20, 10);
        a.rotate(0.1);
        a.scale(5, 5);
        a.font = "20px sans-serif";
        a.fillStyle = "#1e1e1e";
        a.textBaseline = "top";
        const before = { font: a.font, t: a.getTransform().toString() };
        a.fillText("🔒 repo", 2, 3);
        const after = { font: a.font, t: a.getTransform().toString() };
        // by hand: 100 px font, no scale in the transform, the position scaled
        const b = canvas(400, 200);
        b.translate(20, 10);
        b.rotate(0.1);
        b.font = "100px sans-serif";
        b.fillStyle = "#1e1e1e";
        b.textBaseline = "top";
        b.fillText("🔒 repo", 10, 15);
        // without an emoji nothing changes (this build's Chromium draws both the same anyway)
        const c = canvas(400, 200);
        c.scale(5, 5);
        c.font = "20px sans-serif";
        c.fillText("repo", 2, 3);
        return {
            same: pixels(a) === pixels(b),
            drawn: pixels(a) !== pixels(canvas(400, 200)),
            before,
            after,
            plain: pixels(c) !== pixels(canvas(400, 200)),
        };
    });
    assert.ok(r.drawn, "something was drawn");
    assert.ok(r.same, "same pixels as drawing at 100 px without the scale");
    assert.deepEqual(r.after, r.before, "font and transform restored");
    assert.ok(r.plain, "text without emoji still drawn");
    assert.deepEqual(h.errors, []);
});

// The library is shared by all windows: the app passes one window's change on to the others
// (set_library), and a window doesn't send what it got back to the app.
test("library shared between windows", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const item = {
        id: "lib-1",
        status: "unpublished",
        created: 1,
        elements: [
            {
                id: "r",
                type: "rectangle",
                x: 0,
                y: 0,
                width: 40,
                height: 30,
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
                boundElements: null,
                updated: 1,
                link: null,
                locked: false,
            },
        ],
    };
    const posted = () => h.messages.filter((m) => m.type === "library").length;
    await new Promise((r) => setTimeout(r, 500));
    const before = posted();
    ok(await h.call("set_library", { items: JSON.stringify([item]) }));
    ok(await h.call("toggle_library"));
    await waitFor(
        () => h.page.evaluate(() => document.querySelectorAll(".library-unit").length > 0),
        5000,
        "library item shown",
    );
    assert.equal(posted(), before, "not sent back to the app");
    assert.deepEqual(h.errors, []);
});

// Part 7: the Settings and Setup check panels (dialogs.tsx). The shell's side is the comment at the
// top of mac/Sources/ExcalidrawApp/CanvasController.swift; here the test plays the shell.
const panelClaudeCode = (state, extra = {}) => ({
    state,
    path: "/Users/me/.local/bin/claude",
    displayPath: "~/.local/bin/claude",
    version: "2.1.332",
    signedIn: true,
    minimumVersion: "2.1.332",
    ...extra,
});
const NOT_FOUND = { path: null, displayPath: null, version: null, signedIn: null };
const panelSettings = (extra = {}) => ({
    model: "sonnet",
    sttBaseURL: "https://api.openai.com/v1",
    sttModel: "whisper-1",
    sttApiKey: "set",
    ...extra,
});
const panelShellState = (cc = panelClaudeCode("found"), s = panelSettings()) => ({
    ...NOTE_OPEN,
    claudeCode: cc,
    settings: s,
});

/** Helpers over one harness page for the panel tests. */
function panelHelpers(h) {
    const p = h.page;
    const exists = (sel) => p.evaluate((s) => !!document.querySelector(s), sel);
    const panel = () =>
        p.evaluate(() => document.querySelector(".panel-overlay")?.dataset.panel ?? null);
    /** Two frames: React has drawn what the last message changed. */
    const drawn = () =>
        p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return {
        p,
        exists,
        panel,
        drawn,
        texts: (sel) =>
            p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent), sel),
        sent: (type) => h.messages.filter((m) => m.type === type),
        focusInPanel: () =>
            p.evaluate(
                () => !!document.querySelector(".panel-overlay")?.contains(document.activeElement),
            ),
        activeTool: async () => ok(await h.call("diagnostics")).activeTool,
        setState: async (state) => {
            ok(await h.call("set_shell_state", state));
            await drawn();
        },
        openSettings: async () => {
            await p.click(".titlebar-settings");
            await waitFor(async () => (await panel()) === "settings", 3000, "Settings open");
        },
        openSetup: async () => {
            await p.click(".statusbar-claude-code");
            await waitFor(async () => (await panel()) === "setup", 3000, "Setup open");
        },
        close: async () => {
            await p.keyboard.press("Escape");
            await waitFor(async () => (await panel()) === null, 3000, "panel closed");
        },
        fill: async (field, text) => {
            await p.click(`#settings-${field}`);
            await p.keyboard.press("ControlOrMeta+a");
            await p.keyboard.type(text);
        },
        fieldValue: (field) =>
            p.evaluate((f) => document.querySelector(`#settings-${f}`).value, field),
    };
}

test("Settings and Setup check panels", async (t) => {
    const h = await startHarness({ session: { shellState: panelShellState(), theme: "light" } });
    t.after(() => h.close());
    const {
        p,
        exists,
        panel,
        drawn,
        texts,
        sent,
        focusInPanel,
        activeTool,
        setState,
        openSettings,
        openSetup,
        close,
        fill,
        fieldValue,
    } = panelHelpers(h);
    const claudeCode = panelClaudeCode;
    const settings = panelSettings;
    const shellState = panelShellState;

    await t.test(
        "the gear opens Settings: a labelled modal dialog, focus inside, the gear pressed",
        async () => {
            await openSettings();
            await settled(p, ".panel-overlay");
            const dialog = await p.evaluate(() => {
                const d = document.querySelector(".panel-overlay");
                return {
                    tag: d.tagName,
                    modal: d.matches(":modal"),
                    label: document.getElementById(d.getAttribute("aria-labelledby")).textContent,
                    panel: d.querySelector(".panel").getBoundingClientRect().toJSON(),
                    gear: getComputedStyle(document.querySelector(".titlebar-settings"))
                        .backgroundColor,
                };
            });
            assert.equal(dialog.tag, "DIALOG");
            assert.equal(dialog.modal, true);
            assert.equal(dialog.label, "Settings");
            assert.deepEqual([dialog.panel.width, dialog.panel.height], [800, 584]);
            assert.equal(dialog.gear, "rgb(236, 236, 240)");
            assert.equal(await focusInPanel(), true);
            assert.deepEqual(await texts(".settings-group-label"), [
                "Appearance",
                "Claude Code",
                "Voice input· Voice needs its own speech-to-text key.",
            ]);
            assert.deepEqual(await texts(".settings-label > :first-child"), [
                "Theme",
                "Status",
                "Location",
                "Model",
                "API base URL",
                "API key",
                "Model",
            ]);
            // the two "Model" controls have their own names
            const names = await p.evaluate(() => [
                document.querySelector(".segmented[aria-label='Claude Code model']") !== null,
                document.querySelector("#settings-sttModel").getAttribute("aria-label"),
            ]);
            assert.deepEqual(names, [true, "Speech-to-text model"]);
        },
    );

    await t.test(
        "Escape closes; focus goes back to the gear; Tab never leaves the panel",
        async () => {
            for (let i = 0; i < 15; i++) {
                await p.keyboard.press("Tab");
                assert.equal(await focusInPanel(), true, `Tab ${i}`);
            }
            for (let i = 0; i < 15; i++) {
                await p.keyboard.press("Shift+Tab");
                assert.equal(await focusInPanel(), true, `Shift+Tab ${i}`);
            }
            await close();
            assert.equal(
                await p.evaluate(() =>
                    document.activeElement.classList.contains("titlebar-settings"),
                ),
                true,
            );
        },
    );

    await t.test(
        "the gear looks pressed exactly while Settings is open, also opened and closed fast",
        async () => {
            // The class, the background and the hover layer (shell.css's inset shadow)
            const gearLook = () =>
                p.evaluate(() => {
                    const gear = document.querySelector(".titlebar-settings");
                    const style = getComputedStyle(gear);
                    return [
                        gear.classList.contains("active"),
                        style.backgroundColor,
                        style.boxShadow,
                    ];
                });
            const noLayer = "rgba(0, 0, 0, 0) 0px 0px 0px 100px inset";
            const pressed = [true, "rgb(236, 236, 240)", noLayer];
            const rest = [false, "rgba(0, 0, 0, 0)", noLayer];
            const openSetupButton = '.panel button:text-is("Open Setup")';

            // Settings has Open Setup (Settings 3) while Claude Code is missing
            await setState(shellState(claudeCode("not_found", NOT_FOUND)));
            // As fast as the page lets the pointer and keys go: each step lands as soon as the panel is up
            for (let i = 0; i < 6; i++) {
                await p.click(".titlebar-settings");
                await p.click(".panel-close");
                await p.click(".titlebar-settings");
                await p.keyboard.press("Escape");
                await p.click(".titlebar-settings");
                await p.mouse.click(200, 400);
                // Invic > Settings… (⌘,), then the swap to the Setup check
                ok(await h.call("open_settings"));
                await p.click(openSetupButton);
                await waitFor(async () => (await panel()) === "setup", 3000, "swapped to Setup");
                await p.keyboard.press("Escape");
            }
            await p.mouse.move(640, 500);
            await new Promise((r) => setTimeout(r, 250));
            assert.equal(await panel(), null);
            assert.deepEqual(await gearLook(), rest, "closed: the gear at rest");

            await openSettings();
            assert.deepEqual(await gearLook(), pressed, "Settings open from the gear");
            await p.click(openSetupButton);
            await waitFor(async () => (await panel()) === "setup", 3000, "swapped to Setup");
            assert.deepEqual(await gearLook(), rest, "the Setup check is not Settings");
            await close();
            ok(await h.call("open_settings"));
            await waitFor(async () => (await panel()) === "settings", 3000, "open_settings");
            assert.deepEqual(await gearLook(), pressed, "Settings open from the menu");
            await close();
            assert.deepEqual(await gearLook(), rest);
            await setState(shellState());
        },
    );

    await t.test(
        "the close button and the scrim close it; the canvas behind is inert",
        async () => {
            await openSettings();
            await p.click(".panel-close");
            assert.equal(await panel(), null);
            await openSettings();
            // a press on the canvas behind lands on the scrim
            await p.mouse.click(200, 400);
            assert.equal(await panel(), null);
        },
    );

    await t.test(
        "the close button and the scrim send what was typed; Escape drops it",
        async () => {
            const before = sent("settings").length;
            await openSettings();
            await fill("sttModel", "by-close-button");
            await p.click(".panel-close");
            assert.equal(await panel(), null);
            assert.deepEqual(sent("settings").at(-1), {
                type: "settings",
                sttModel: "by-close-button",
            });
            await openSettings();
            await fill("sttModel", "by-scrim");
            await p.mouse.click(200, 400);
            assert.equal(await panel(), null);
            assert.deepEqual(sent("settings").at(-1), { type: "settings", sttModel: "by-scrim" });
            await openSettings();
            await fill("sttModel", "dropped");
            await close();
            assert.equal(sent("settings").length, before + 2);
            await setState(shellState());
        },
    );

    await t.test(
        "the shell's open_settings, the status bar and the AI toast's Open Setup open the panels",
        async () => {
            ok(await h.call("open_settings"));
            await waitFor(async () => (await panel()) === "settings", 3000, "open_settings");
            await close();
            await openSetup();
            assert.equal(await exists(".panel-close"), false, "Setup has no close button");
            await close();

            await p.click(".ai-button");
            await p.keyboard.type("hello");
            await p.keyboard.press("Enter");
            await waitFor(() => sent("aiSend").length === 1, 5000, "aiSend");
            ok(await h.call("ai_result", { error: "claude_code_unavailable", message: "x" }));
            await waitFor(() => exists(".ai-toast-action"), 3000, "toast");
            await p.click(".ai-toast-action");
            await waitFor(async () => (await panel()) === "setup", 3000, "toast's Open Setup");
            await close();
            // the toast (the opener) is gone: the canvas has the keyboard
            assert.equal(
                await p.evaluate(() =>
                    document.activeElement.classList.contains("excalidraw-container"),
                ),
                true,
            );
        },
    );

    await t.test(
        "the shell hears whether a panel is up (for ⌘W); View menu commands leave the page behind alone",
        async () => {
            const panelUp = () => sent("panel").at(-1)?.open;
            const pressed = (group) =>
                p.evaluate(
                    (g) =>
                        document.querySelector(`[aria-label="${g}"] [aria-pressed="true"]`)
                            .textContent,
                    group,
                );
            assert.equal(panelUp(), false, "said at start");
            await openSettings();
            await waitFor(() => panelUp() === true, 3000, "Settings up");

            // View > Show Sidebar while Settings is up: the sidebar behind stays as it was
            const sidebarBefore = await exists(".shell-sidebar");
            ok(await h.call("view", { action: "toggleSidebar" }));
            await drawn();
            assert.equal(await exists(".shell-sidebar"), sidebarBefore);

            // View > Theme while Settings is up: its Theme control follows, also when the canvas
            // keeps its look (System on a light Mac after Light)
            await p.click('[aria-label="Theme"] >> text=Light');
            ok(await h.call("set_theme_preference", { preference: "system" }));
            await waitFor(
                async () => (await pressed("Theme")) === "System",
                3000,
                "Theme control follows View > Theme",
            );

            await close();
            await waitFor(() => panelUp() === false, 3000, "Settings gone");
            // As the session has it, for the tests after this one
            ok(await h.call("set_theme_preference", { preference: "light" }));
        },
    );

    await t.test(
        "Settings 3's Open Setup swaps Settings for the Setup check; a later problem opens nothing",
        async () => {
            await setState(shellState(claudeCode("not_found", NOT_FOUND)));
            assert.equal(
                await panel(),
                null,
                "found at launch, a problem later: only the status bar says so",
            );
            await openSettings();
            assert.deepEqual(await texts(".settings-label > :first-child"), [
                "Theme",
                "Status",
                "API base URL",
                "API key",
                "Model",
            ]);
            assert.deepEqual(await texts(".settings-hint"), [
                "AI features are off until Claude Code is installed and signed in.",
            ]);
            const entered = () =>
                p.evaluate(() => document.querySelector(".panel-overlay").dataset.enter);
            assert.equal(
                await entered(),
                "open",
                "Settings opened over the page: the scrim fades in, the panel settles",
            );
            await p.click('.panel button:text-is("Open Setup")');
            await waitFor(async () => (await panel()) === "setup", 3000, "Setup");
            assert.equal(await entered(), "swap", "swapped for Settings: the panel only fades in");
            await close();
            assert.equal(
                await p.evaluate(() =>
                    document.activeElement.classList.contains("titlebar-settings"),
                ),
                true,
                "focus goes back to what opened the first panel",
            );
            await setState(shellState());
        },
    );

    await t.test(
        "Theme and Model; the chosen segment sends nothing; Choose Location…",
        async () => {
            await openSettings();
            const pressed = (group) =>
                p.evaluate(
                    (g) =>
                        document.querySelector(`[aria-label="${g}"] [aria-pressed="true"]`)
                            .textContent,
                    group,
                );
            assert.equal(await pressed("Theme"), "Light");
            assert.equal(await pressed("Claude Code model"), "Sonnet");

            const settingsBefore = sent("settings").length;
            const themeBefore = sent("themePreference").length;
            await p.click('[aria-label="Claude Code model"] >> text=Sonnet');
            await p.click('[aria-label="Theme"] >> text=Light');
            assert.equal(sent("settings").length, settingsBefore);
            assert.equal(sent("themePreference").length, themeBefore);

            await p.click('[aria-label="Claude Code model"] >> text=Opus');
            assert.deepEqual(sent("settings").at(-1), { type: "settings", model: "opus" });
            assert.equal(
                await pressed("Claude Code model"),
                "Sonnet",
                "drawn from the shell's state, not guessed",
            );
            await setState(shellState(claudeCode("found"), settings({ model: "opus" })));
            assert.equal(await pressed("Claude Code model"), "Opus");

            await p.click('[aria-label="Theme"] >> text=Dark');
            assert.deepEqual(sent("themePreference").at(-1), {
                type: "themePreference",
                value: "dark",
            });
            await waitFor(() => exists(".excalidraw.theme--dark"), 3000, "dark canvas");
            // the View menu's Toggle Theme while the panel is up: the control follows
            ok(await h.call("view", { action: "toggleTheme" }));
            await waitFor(
                async () => (await pressed("Theme")) === "Light",
                3000,
                "Theme control follows the menu",
            );
            assert.equal(await exists(".excalidraw.theme--dark"), false);

            await p.click('.panel button:text-is("Choose Location…")');
            assert.equal(sent("chooseClaudeCode").length, 1);
            await close();
            await setState(shellState());
        },
    );

    await t.test(
        "Voice input: a field is sent on Enter or when the focus leaves the fields, once",
        async () => {
            await openSettings();
            const before = sent("settings").length;
            await fill("sttModel", " whisper-2 ");
            assert.equal(sent("settings").length, before, "not per keystroke");
            await p.keyboard.press("Enter");
            assert.deepEqual(sent("settings").at(-1), { type: "settings", sttModel: "whisper-2" });
            await p.keyboard.press("Tab");
            assert.equal(sent("settings").length, before + 1, "Enter then blur sends once");
            assert.equal(
                await fieldValue("sttModel"),
                "whisper-2",
                "shown until the shell answers",
            );

            // the shell refuses it: its answer shows the old value again
            await setState(shellState());
            assert.equal(await fieldValue("sttModel"), "whisper-1");

            // a field left as it was sends nothing
            await p.click("#settings-sttBaseURL");
            await p.keyboard.press("Tab");
            assert.equal(sent("settings").length, before + 1);
            await close();
        },
    );

    await t.test(
        "a long URL scrolls sideways on one line; Enter and a paste add no newline",
        async () => {
            await openSettings();
            const longUrl = `https://stt.example.com/${"a".repeat(200)}`;
            const measure = () =>
                p.evaluate(() => {
                    const el = document.querySelector("#settings-sttBaseURL");
                    return {
                        scrollWidth: el.scrollWidth,
                        clientWidth: el.clientWidth,
                        scrollHeight: el.scrollHeight,
                        clientHeight: el.clientHeight,
                        overflowX: getComputedStyle(el).overflowX,
                        height: el.offsetHeight,
                        rowHeight: el.closest(".settings-row").offsetHeight,
                    };
                });
            const short = await measure();

            await fill("sttBaseURL", longUrl);
            const long = await measure();
            assert.ok(long.scrollWidth > long.clientWidth, "the field scrolls sideways");
            assert.ok(
                ["auto", "scroll"].includes(long.overflowX),
                "it has a horizontal scroll bar",
            );
            assert.ok(long.scrollHeight <= long.clientHeight, "one line: the text does not wrap");
            assert.equal(long.height, short.height, "one line: the field does not grow or wrap");
            assert.equal(long.rowHeight, short.rowHeight, "the row does not jump");

            // Enter commits as before and adds no newline; a paste with newlines becomes one line
            const before = sent("settings").length;
            await p.keyboard.press("Enter");
            assert.equal(sent("settings").length, before + 1, "Enter still saves");
            await p.evaluate(() => {
                const el = document.querySelector("#settings-sttBaseURL");
                el.focus();
                el.select();
                const data = new DataTransfer();
                data.setData("text/plain", "https://a.example.com/\r\nv1\n");
                el.dispatchEvent(
                    new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
                );
                document.execCommand("insertText", false, "https://a.example.com/\r\nv1\n");
            });
            assert.equal(await fieldValue("sttBaseURL"), "https://a.example.com/v1");
            await p.evaluate(() => {
                const el = document.querySelector("#settings-sttBaseURL");
                el.setSelectionRange(8, 8);
                document.execCommand("insertText", false, "x\ny");
            });
            assert.equal(await fieldValue("sttBaseURL"), "https://xya.example.com/v1");
            assert.equal(
                await p.evaluate(
                    () => document.querySelector("#settings-sttBaseURL").selectionStart,
                ),
                10,
                "the caret stays after the pasted text",
            );
            await p.keyboard.press("Enter");
            assert.equal(sent("settings").at(-1).sttBaseURL, "https://xya.example.com/v1");
            await close();
            await setState(shellState());
        },
    );

    await t.test(
        "a new URL and its key go in one message: by Tab, by clicking labels, key first, Enter",
        async () => {
            const url = "https://stt.example.com/v1";
            const sentSince = (n) => sent("settings").slice(n);
            await openSettings();

            let before = sent("settings").length;
            await fill("sttBaseURL", url);
            await p.keyboard.press("Tab");
            await p.keyboard.type("sk-tab");
            await p.keyboard.press("Tab");
            assert.deepEqual(sentSince(before), [], "still inside the Voice input fields");
            await p.keyboard.press("Tab");
            assert.deepEqual(sentSince(before), [
                { type: "settings", sttBaseURL: url, sttApiKey: "sk-tab" },
            ]);
            await setState(shellState());

            // key first, then the URL by clicking its label and the grey row: one message
            before = sent("settings").length;
            await fill("sttApiKey", "sk-label");
            await p.click('label[for="settings-sttBaseURL"]');
            assert.equal(
                await p.evaluate(() => document.activeElement.id),
                "settings-sttBaseURL",
                "the label focuses its field",
            );
            await p.keyboard.press("ControlOrMeta+a");
            await p.keyboard.type(url);
            const row = await p.evaluate(() =>
                document.querySelector(".settings-actions").getBoundingClientRect().toJSON(),
            );
            await p.mouse.click(row.x + 20, row.y + row.height / 2);
            assert.deepEqual(sentSince(before), [], "a press on the row keeps the edit going");
            await p.keyboard.press("Enter");
            assert.deepEqual(sentSince(before), [
                { type: "settings", sttBaseURL: url, sttApiKey: "sk-label" },
            ]);
            await setState(shellState(claudeCode("found"), settings({ sttBaseURL: url })));
            assert.equal(await fieldValue("sttApiKey"), "", "the key field is empty once sent");
            await close();
            await setState(shellState());
        },
    );

    await t.test(
        "the key: never sent empty, never kept in the page, refused keys are said so",
        async () => {
            await openSettings();
            const before = sent("settings").length;
            const attribute = () =>
                p.evaluate(() =>
                    document.querySelector("#settings-sttApiKey").getAttribute("value"),
                );
            assert.equal(await fieldValue("sttApiKey"), "", "the key never comes to the page");
            assert.equal(
                await p.evaluate(() => document.querySelector("#settings-sttApiKey").type),
                "password",
            );
            await fill("sttApiKey", "   ");
            await p.keyboard.press("Enter");
            assert.equal(sent("settings").length, before, "an empty key leaves the saved one");

            await fill("sttApiKey", "sk-secret-123");
            assert.notEqual(
                await attribute(),
                "sk-secret-123",
                "not copied into the DOM's value attribute",
            );
            await p.keyboard.press("Enter");
            assert.deepEqual(sent("settings").at(-1), {
                type: "settings",
                sttApiKey: "sk-secret-123",
            });
            assert.equal(await fieldValue("sttApiKey"), "", "emptied right after it was sent");
            assert.notEqual(await attribute(), "sk-secret-123");

            // the shell's rule, checked here: nothing is sent, the text stays, one line says why
            await fill("sttModel", "whisper-9");
            await fill("sttApiKey", "Bearer sk-1");
            await p.keyboard.press("Enter");
            assert.equal(sent("settings").length, before + 1, "neither the key nor the model went");
            assert.equal(await fieldValue("sttApiKey"), "Bearer sk-1");
            assert.deepEqual(await texts(".key-error"), ["A key can’t contain spaces."]);
            await p.click(".panel-close");
            assert.equal(await panel(), "settings", "the close button does not drop it silently");
            await p.keyboard.press("ControlOrMeta+a");
            await p.keyboard.type("sk-1");
            assert.equal(await exists(".key-error"), false, "typing again takes the line away");
            await p.keyboard.press("Enter");
            assert.deepEqual(sent("settings").at(-1), {
                type: "settings",
                sttModel: "whisper-9",
                sttApiKey: "sk-1",
            });
            await close();
            await setState(shellState());
        },
    );

    await t.test(
        "the key's three states: bullets (hidden from screen readers), T1's Not set, unreadable",
        async () => {
            await openSettings();
            const key = () =>
                p.evaluate(() => {
                    const field = document.querySelector("#settings-sttApiKey");
                    return {
                        placeholder: field.placeholder,
                        bullets: document.querySelector(".key-bullets")?.textContent ?? null,
                        description: document.getElementById(field.getAttribute("aria-describedby"))
                            .textContent,
                    };
                });
            const testDisabled = () =>
                p.evaluate(() => document.querySelector(".settings-actions .button").disabled);
            assert.deepEqual(await key(), {
                placeholder: "",
                bullets: "••••••••••••••••••••",
                description: "A key is saved. Type a new one to replace it.",
            });
            assert.equal(
                await p.evaluate(() =>
                    document.querySelector(".key-bullets").getAttribute("aria-hidden"),
                ),
                "true",
            );
            assert.equal(await testDisabled(), false);
            await setState(shellState(claudeCode("found"), settings({ sttApiKey: "not_set" })));
            assert.deepEqual(await key(), {
                placeholder: "Not set",
                bullets: null,
                description: "No key is saved.",
            });
            assert.equal(await testDisabled(), true);
            await fill("sttApiKey", "sk-typed");
            assert.equal(await testDisabled(), false, "a typed key can be tested");
            await setState(shellState(claudeCode("found"), settings({ sttApiKey: "unreadable" })));
            assert.match((await key()).placeholder, /can’t be read/);
            await close();
            await setState(shellState());
        },
    );

    await t.test(
        "Test: the fields first, then one test; pending until the answer; failure and success",
        async () => {
            await openSettings();
            const button = () =>
                p.evaluate(() => {
                    const b = document.querySelector(".settings-actions .button");
                    return { text: b.textContent, disabled: b.disabled };
                });
            const result = () =>
                p.evaluate(() => document.querySelector(".test-result").textContent);
            const before = h.messages.length;
            await fill("sttModel", "whisper-3");
            await p.click(".settings-actions .button");
            const order = h.messages
                .slice(before)
                .map((m) => m.type)
                .filter((type) => type !== "titlebarHoles" && type !== "editState");
            assert.deepEqual(order, ["settings", "testSpeechToText"]);
            assert.deepEqual(await button(), { text: "Testing…", disabled: true });
            // the guard itself, past the disabled button
            await p.evaluate(() => {
                const b = document.querySelector(".settings-actions .button");
                b.disabled = false;
                b.click();
            });
            assert.equal(
                sent("testSpeechToText").length,
                1,
                "a second Test while one runs is not sent",
            );

            // closing and opening again does not forget the running Test
            await close();
            await openSettings();
            assert.deepEqual(await button(), { text: "Testing…", disabled: true });

            const message =
                "Test failed: The speech-to-text service at api.openai.com answered HTTP 401: bad key";
            ok(await h.call("stt_test_result", { ok: false, message }));
            await waitFor(async () => (await result()) === message, 3000, "failure shown");
            assert.deepEqual(await button(), { text: "Test", disabled: false });
            const selectable = await p.evaluate(
                () => getComputedStyle(document.querySelector(".test-result")).userSelect,
            );
            assert.equal(selectable, "text");

            await p.click(".settings-actions .button");
            ok(await h.call("stt_test_result", { ok: true }));
            await waitFor(async () => (await result()) === "Test passed", 3000, "success shown");
            await close();
            await setState(shellState());
        },
    );

    await t.test("a Test answer is dropped when the settings changed while it ran", async () => {
        await openSettings();
        const result = () => p.evaluate(() => document.querySelector(".test-result").textContent);
        await p.click(".settings-actions .button");
        await fill("sttModel", "changed-meanwhile");
        await p.keyboard.press("Enter");
        ok(await h.call("stt_test_result", { ok: true }));
        await waitFor(
            async () =>
                (await p.evaluate(
                    () => document.querySelector(".settings-actions .button").textContent,
                )) === "Test",
            3000,
            "no longer pending",
        );
        assert.equal(await result(), "", "the answer was about the old settings");
        await close();
        await setState(shellState());
    });

    await t.test("the Setup check from each Claude Code state, an unknown one too", async () => {
        const rows = () =>
            p.evaluate(() =>
                [...document.querySelectorAll(".setup-row")].map((r) => [
                    r.classList[1],
                    r.querySelector(".setup-label").textContent,
                    r.querySelector(".setup-detail").textContent,
                ]),
            );
        const view = async () => ({
            title: await p.evaluate(() => document.querySelector(".panel-title").textContent),
            rows: await rows(),
            help: await p.evaluate(
                () => document.querySelector(".setup-command")?.textContent ?? null,
            ),
            buttons: await texts(".setup-buttons button"),
        });
        const notChecked = "Not checked yet";
        const cases = [
            [
                claudeCode("checking"),
                {
                    title: "Checking Claude Code…",
                    rows: [
                        ["checking", "Claude Code installed", "Looking for the claude program…"],
                        ["checking", "Signed in", "Checking sign-in…"],
                        ["checking", "Version", "Checking version…"],
                    ],
                    help: null,
                    buttons: [],
                },
            ],
            [
                claudeCode("not_found", NOT_FOUND),
                {
                    title: "Claude Code not found",
                    rows: [
                        ["failed", "Claude Code installed", "Not found in the usual locations"],
                        ["waiting", "Signed in", notChecked],
                        ["waiting", "Version", notChecked],
                    ],
                    help: "curl -fsSL https://claude.ai/install.sh | bash",
                    buttons: ["Choose Location…", "Check Again"],
                },
            ],
            [
                claudeCode("not_signed_in", { signedIn: false }),
                {
                    title: "Sign in to Claude Code",
                    rows: [
                        ["ok", "Claude Code installed", "~/.local/bin/claude"],
                        ["failed", "Signed in", "Not signed in"],
                        ["ok", "Version", "2.1.332"],
                    ],
                    help: "claude   →   /login",
                    buttons: ["Check Again"],
                },
            ],
            [
                claudeCode("version_too_old", { version: "2.1.200", signedIn: null }),
                {
                    title: "Update Claude Code",
                    rows: [
                        ["ok", "Claude Code installed", "~/.local/bin/claude"],
                        ["waiting", "Signed in", notChecked],
                        ["warning", "Version", "Found 2.1.200 · requires 2.1.332 or later"],
                    ],
                    help: "claude update",
                    buttons: ["Check Again"],
                },
            ],
            [
                claudeCode("found"),
                {
                    title: "Claude Code is ready",
                    rows: [
                        ["ok", "Claude Code installed", "~/.local/bin/claude"],
                        ["ok", "Signed in", "Using your Claude plan"],
                        ["ok", "Version", "2.1.332"],
                    ],
                    help: null,
                    buttons: ["Continue"],
                },
            ],
            [
                claudeCode("not_claude_code", {
                    displayPath: "~/Downloads/x",
                    version: null,
                    signedIn: null,
                }),
                {
                    title: "Claude Code not found",
                    rows: [
                        ["failed", "Claude Code installed", "The chosen file is not Claude Code"],
                        ["waiting", "Signed in", notChecked],
                        ["waiting", "Version", notChecked],
                    ],
                    help: "curl -fsSL https://claude.ai/install.sh | bash",
                    buttons: ["Choose Location…", "Check Again"],
                },
            ],
            [
                claudeCode("not_responding", { signedIn: null }),
                {
                    title: "Claude Code didn’t answer",
                    rows: [
                        ["ok", "Claude Code installed", "~/.local/bin/claude"],
                        ["failed", "Signed in", "Did not answer"],
                        ["ok", "Version", "2.1.332"],
                    ],
                    help: null,
                    buttons: ["Check Again"],
                },
            ],
            [
                claudeCode("something_new", { signedIn: null }),
                {
                    title: "Claude Code not ready",
                    rows: [
                        ["ok", "Claude Code installed", "~/.local/bin/claude"],
                        ["waiting", "Signed in", notChecked],
                        ["ok", "Version", "2.1.332"],
                    ],
                    help: null,
                    buttons: ["Check Again"],
                },
            ],
        ];
        await openSetup();
        assert.equal(
            await p.evaluate(() =>
                document.querySelector(".setup-explanation").getAttribute("role"),
            ),
            "status",
            "a new state is announced",
        );
        for (const [cc, expected] of cases) {
            await setState(shellState(cc));
            assert.deepEqual(await view(), expected, cc.state);
        }
        // the status in Settings for the same states
        await close();
        const status = async (cc) => {
            await setState(shellState(cc));
            await openSettings();
            const text = await p.evaluate(
                () =>
                    document.querySelector(".settings-row:nth-child(1) .settings-value")
                        .textContent,
            );
            const rowsShown = await texts(
                ".settings-group:nth-child(2) .settings-label > :first-child",
            );
            await close();
            return [text, rowsShown];
        };
        assert.deepEqual(await status(claudeCode("found")), [
            "Found · version 2.1.332 · signed in",
            ["Status", "Location", "Model"],
        ]);
        assert.deepEqual(await status(claudeCode("not_claude_code")), [
            "The chosen file is not Claude Code",
            ["Status", "Location"],
        ]);
        assert.deepEqual(await status(claudeCode("not_responding")), [
            "Not responding",
            ["Status", "Location"],
        ]);
        assert.deepEqual(await status(claudeCode("something_new")), [
            "Not ready",
            ["Status", "Location"],
        ]);
        await setState(shellState());
    });

    await t.test("Check Again, Choose Location… and Continue", async () => {
        await setState(shellState(claudeCode("not_found", NOT_FOUND)));
        await openSetup();
        const choose = sent("chooseClaudeCode").length;
        await p.click('.panel button:text-is("Choose Location…")');
        assert.equal(sent("chooseClaudeCode").length, choose + 1);
        await p.click('.panel button:text-is("Check Again")');
        assert.equal(sent("checkClaudeCode").length, 1);

        // the shell is checking: the buttons go, the keys stay with the panel
        await setState(shellState(claudeCode("checking")));
        assert.equal(await focusInPanel(), true, "focus did not fall to the page");
        await p.keyboard.press("r");
        assert.equal(await activeTool(), "selection", "the key did not reach the canvas");
        await setState(shellState(claudeCode("found")));
        await p.click('.panel button:text-is("Continue")');
        assert.equal(await panel(), null);
    });

    await t.test(
        "keys typed in a panel never reach the canvas; menu commands leave the canvas alone",
        async () => {
            await openSettings();
            await fill("sttModel", "r2 x");
            await p.keyboard.press("Backspace");
            assert.equal(await activeTool(), "selection");
            assert.equal(await fieldValue("sttModel"), "r2 ");
            assert.deepEqual(ok(await h.call("edit", { action: "undo" })), { native: true });
            ok(await h.call("open_export_dialog"));
            ok(await h.call("toggle_library"));
            await drawn();
            assert.equal(await exists(".Modal"), false, "no export dialog behind the panel");
            assert.equal(await exists(".layer-ui__library"), false, "no library behind the panel");
            await close();
            await p.mouse.click(700, 600);
            await p.keyboard.press("r");
            await waitFor(
                async () => (await activeTool()) === "rectangle",
                3000,
                "keys reach the canvas again",
            );
            await p.keyboard.press("v");
        },
    );

    await t.test(
        "the command palette: not opened behind a panel, closed when one opens",
        async () => {
            const palette = () => exists(".command-palette-dialog");
            const scene = async () => ok(await h.call("status")).elementCount;
            const elements = await scene();
            await openSettings();
            await p.click("#settings-sttModel");
            await p.keyboard.press("ControlOrMeta+/");
            await p.keyboard.press("ControlOrMeta+Shift+P");
            await p.keyboard.press("Enter");
            await drawn();
            assert.equal(await palette(), false);
            assert.equal(await scene(), elements, "the canvas is unchanged");
            assert.deepEqual(sent("menu"), [], "no command ran");
            await close();

            await p.mouse.click(700, 600);
            await p.keyboard.press("ControlOrMeta+/");
            await waitFor(palette, 3000, "the palette opens on the canvas");
            ok(await h.call("open_settings"));
            await waitFor(async () => (await panel()) === "settings", 3000, "Settings open");
            await waitFor(async () => !(await palette()), 3000, "the palette closed");
            await close();
        },
    );

    await t.test(
        "a window too small for the panel: equal margins, below the title bar row, the body scrolls",
        async () => {
            await p.setViewportSize({ width: 960, height: 600 });
            await openSettings();
            await settled(p, ".panel-overlay");
            const box = await p.evaluate(() => {
                const r = document.querySelector(".panel").getBoundingClientRect();
                const body = document.querySelector(".panel-body");
                return {
                    x: r.x,
                    y: r.y,
                    right: innerWidth - r.right,
                    bottom: innerHeight - r.bottom,
                    scrolls: body.scrollHeight > body.clientHeight,
                };
            });
            assert.ok(box.y >= 40, `panel top ${box.y}`);
            assert.ok(Math.abs(box.y - box.bottom) <= 1, `top ${box.y}, bottom ${box.bottom}`);
            assert.equal(box.scrolls, true);
            // the title bar row: the gear and the toggle stay holes; the rest drags the window, as beside a sheet
            await drawn();
            const holes = h.messages.filter((m) => m.type === "titlebarHoles").at(-1).rects;
            assert.deepEqual(
                holes.map(([, , w, hgt]) => [w, hgt]),
                [
                    [28, 28],
                    [28, 28],
                ],
                JSON.stringify(holes),
            );
            await close();
            await p.setViewportSize({ width: 1280, height: 800 });
        },
    );

    await t.test("offline and no page errors", () => {
        assert.deepEqual(h.external, []);
        assert.deepEqual(h.errors, []);
    });
});

// The owner's design: when Claude Code has a problem at launch, the Setup check opens by itself,
// has no close button and stays until Claude Code is found.
test("the Setup check at launch is no panel ⌘W closes", async () => {
    const h = await startHarness({
        session: { shellState: panelShellState(panelClaudeCode("not_found", NOT_FOUND)) },
    });
    try {
        const { panel, setState } = panelHelpers(h);
        const panelUp = () => h.messages.filter((m) => m.type === "panel").at(-1)?.open;
        await waitFor(async () => (await panel()) === "setup", 3000, "Setup at launch");
        assert.equal(panelUp(), false, "it may not be closed: ⌘W closes the note or the window");
        await setState(panelShellState(panelClaudeCode("found")));
        await waitFor(() => panelUp() === true, 3000, "found: now it may be closed");
    } finally {
        await h.close();
    }
});

test("the Setup check at launch", async (t) => {
    await t.test(
        "the session already says not found: it opens and only Continue closes it, once found",
        async () => {
            const h = await startHarness({
                session: { shellState: panelShellState(panelClaudeCode("not_found", NOT_FOUND)) },
            });
            try {
                const { p, panel, setState, openSettings } = panelHelpers(h);
                await waitFor(async () => (await panel()) === "setup", 3000, "Setup at launch");
                await p.keyboard.press("Escape");
                await p.mouse.click(100, 400);
                ok(await h.call("open_settings"));
                await setState(
                    panelShellState(panelClaudeCode("not_signed_in", { signedIn: false })),
                );
                assert.equal(
                    await panel(),
                    "setup",
                    "Escape, the scrim and Settings do not take it away",
                );
                await setState(panelShellState(panelClaudeCode("found")));
                assert.equal(await panel(), "setup", "found: it stays until Continue");
                await p.click('.panel button:text-is("Continue")');
                assert.equal(await panel(), null);
                // later problems only show in the status bar; opening it then closes normally
                await setState(panelShellState(panelClaudeCode("not_found", NOT_FOUND)));
                assert.equal(await panel(), null);
                await openSettings();
                await p.keyboard.press("Escape");
                assert.equal(await panel(), null);
                assert.deepEqual(h.errors, []);
            } finally {
                await h.close();
            }
        },
    );

    await t.test(
        "checking at launch, then a problem: it opens; checking, then found: it does not",
        async () => {
            const h = await startHarness({
                session: { shellState: panelShellState(panelClaudeCode("checking")) },
            });
            try {
                const { panel, setState } = panelHelpers(h);
                assert.equal(await panel(), null, "not while checking");
                await setState(
                    panelShellState(
                        panelClaudeCode("version_too_old", { version: "2.1.200", signedIn: null }),
                    ),
                );
                await waitFor(
                    async () => (await panel()) === "setup",
                    3000,
                    "Setup after the first check",
                );
            } finally {
                await h.close();
            }

            const fine = await startHarness({
                session: { shellState: panelShellState(panelClaudeCode("checking")) },
            });
            try {
                const { panel, setState } = panelHelpers(fine);
                await setState(panelShellState(panelClaudeCode("found")));
                await setState(panelShellState(panelClaudeCode("checking")));
                await setState(panelShellState(panelClaudeCode("not_found", NOT_FOUND)));
                assert.equal(await panel(), null, "a problem after the first check opens nothing");
            } finally {
                await fine.close();
            }
        },
    );
});

test("a failed or cancelled request goes back into the input, selected; done clears it", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const sends = () => h.messages.filter((m) => m.type === "aiSend");
    const field = () =>
        p.evaluate(() => {
            const input = document.querySelector(".ai-input textarea");
            return input
                ? {
                      value: input.value,
                      selected: [input.selectionStart, input.selectionEnd],
                      focused: document.activeElement === input,
                  }
                : null;
        });
    const answer = async (result) => {
        ok(await h.call("ai_result", result));
        await waitFor(async () => (await field()) !== null, 3000, "input open again");
    };

    await p.click(".ai-button");
    await p.keyboard.type("Draw a cat");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().length === 1, 5000, "aiSend");
    await answer({ error: "agent_failed", message: "boom" });
    assert.deepEqual(await field(), { value: "Draw a cat", selected: [0, 10], focused: true });
    await p.mouse.click(640, 300);
    await waitFor(
        async () => (await field()) === null,
        3000,
        "untouched: a canvas click closes it",
    );
    await p.click(".ai-button");
    assert.deepEqual(await field(), { value: "Draw a cat", selected: [0, 10], focused: true });

    await p.keyboard.press("Enter");
    await waitFor(() => sends().length === 2, 5000, "sent again with Enter");
    assert.equal(sends()[1].request, "Draw a cat");
    await answer({ error: "cancelled" });
    assert.deepEqual(await field(), { value: "Draw a cat", selected: [0, 10], focused: true });

    await p.keyboard.type("Draw a dog");
    assert.equal((await field()).value, "Draw a dog", "typing replaces it");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().length === 3, 5000, "aiSend");
    await answer({ status: "done", message: "Drew a dog." });
    assert.equal((await field()).value, "", "done: the field is empty for the next question");
});

test("Try Again sends the request as it is in the field; only one put back untouched counts as nothing typed", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const sends = () => h.messages.filter((m) => m.type === "aiSend");
    const field = () =>
        p.evaluate(() => {
            const input = document.querySelector(".ai-input textarea");
            return input
                ? { value: input.value, selected: [input.selectionStart, input.selectionEnd] }
                : null;
        });
    const fail = async () => {
        ok(await h.call("ai_result", { error: "agent_failed", message: "boom" }));
        await waitFor(async () => (await field()) !== null, 3000, "input open again");
    };

    await p.click(".ai-button");
    await p.keyboard.type("Draw a cat");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().length === 1, 5000, "aiSend");
    await fail();
    await p.keyboard.type("Draw a dog, a big one");
    await p.click(".ai-toast-action");
    await waitFor(() => sends().length === 2, 5000, "sent again");
    assert.equal(
        sends()[1].request,
        "Draw a dog, a big one",
        "the edited text, not the old request",
    );

    await fail();
    assert.deepEqual(await field(), { value: "Draw a dog, a big one", selected: [0, 21] });
    await p.keyboard.press("End");
    await p.keyboard.type(" please");
    await p.mouse.click(640, 300);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(
        (await field())?.value,
        "Draw a dog, a big one please",
        "edited: the user's text, a canvas click leaves it open",
    );
});

// The toast's time is counted on Playwright's clock, paused just before the result lands: the
// 4.5 s are counted from that instant, and only runFor moves them on.
async function toastClock(h) {
    const p = h.page;
    await p.clock.install();
    const sends = () => h.messages.filter((m) => m.type === "aiSend");
    const toast = () =>
        p.evaluate(() => {
            const shown = document.querySelector(".ai-toast:not([data-leaving])");
            return shown ? shown.querySelector(".ai-toast-message").textContent : null;
        });
    const inputOpen = () => p.evaluate(() => !!document.querySelector(".ai-input textarea"));
    /** `ms` of page time, then a moment for the page to render. */
    const pass = async (ms) => {
        await p.clock.runFor(ms);
        await new Promise((r) => setTimeout(r, 100));
    };
    /** Sends `request` from the input (time flowing), then lands `result` with the clock paused. */
    const ask = async (request, result) => {
        await p.clock.resume();
        if (!(await inputOpen())) {
            await p.click(".ai-button");
        }
        await p.keyboard.press("ControlOrMeta+a");
        await p.keyboard.type(request);
        await p.keyboard.press("Enter");
        await waitFor(() => sends().at(-1)?.request === request, 5000, "aiSend");
        await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100);
        ok(await h.call("ai_result", result));
        await waitFor(async () => (await toast()) !== null, 3000, "toast");
    };
    /** Only the toast: the input closed. */
    const closeInput = async () => {
        await p.keyboard.press("Escape");
        await waitFor(async () => !(await inputOpen()), 3000, "input closed");
    };
    const gone = () =>
        waitFor(async () => !(await p.$(".ai-toast")), 2000, "gone, its exit copy too");
    const pointAtToast = async () => {
        const box = await p.evaluate(() => {
            const r = document
                .querySelector(".ai-toast:not([data-leaving])")
                .getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await p.mouse.move(box.x, box.y);
    };
    return { p, sends, toast, inputOpen, pass, ask, closeInput, gone, pointAtToast };
}

test("a status toast goes by itself 4.5 s after it lands, not while hovered or in the background", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const { p, toast, inputOpen, pass, ask, closeInput, gone, pointAtToast } = await toastClock(h);
    const busyMessage = "The AI is still working on another request.";

    await ask("Draw a cat", { error: "busy", message: "another request is running" });
    await closeInput();
    assert.equal(await toast(), busyMessage);
    assert.equal(
        await p.evaluate(() => !!document.querySelector(".ai-toast").closest('[role="status"]')),
        true,
        "read out as it lands",
    );
    await pass(4499);
    assert.equal(await toast(), busyMessage, "still there just before 4.5 s");
    await pass(1);
    await gone();

    await ask("Draw a cat", { error: "busy" });
    await closeInput();
    await pointAtToast();
    await pass(10_000);
    assert.equal(await toast(), busyMessage, "kept while the pointer is on it");
    await p.mouse.move(640, 300);
    await pass(4499);
    assert.equal(await toast(), busyMessage, "the time starts again when the pointer leaves");
    await pass(1);
    await gone();

    await ask("Draw a cat", { error: "cancelled" });
    await closeInput();
    await pass(2000);
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    await pass(10_000);
    assert.notEqual(await toast(), null, "the window in the background: no time passes");
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await pass(4499);
    assert.notEqual(await toast(), null, "back in front: the full time again");
    await pass(1);
    await gone();

    await ask("Draw a cat", { error: "busy" });
    await closeInput();
    await p.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await pass(10_000);
    assert.equal(await toast(), busyMessage, "the window hidden: no time passes");
    await p.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await pass(4500);
    await gone();

    await ask("Draw a cat", { status: "done" });
    assert.equal(await inputOpen(), true, "the input open over the toast");
    assert.equal(await toast(), "Done.", "nothing changed: no Undo");
    await pass(4500);
    await gone();
    assert.equal(
        await inputOpen(),
        true,
        "the input stays open, with the toast gone from under it",
    );
});

test("failures that ask the user to act, Undo, and a reply that changed nothing stay; a reply goes with its Undo", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const { p, toast, pass, ask, closeInput, gone } = await toastClock(h);
    const action = () =>
        p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent ?? null);

    for (const result of [
        { error: "usage_limit" },
        { error: "unexpected_tools" },
        { error: "bad_request" },
    ]) {
        await ask("Draw a cat", result);
        await pass(60_000);
        assert.notEqual(await toast(), null, `${result.error} stays: it asks the user to act`);
        await closeInput();
    }

    await ask("Why is the sky blue?", { status: "done", message: "Light scatters." });
    await pass(60_000);
    assert.equal(await toast(), "Light scatters.", "the reply, shown nowhere else, stays");
    await closeInput();

    // The canvas tools wait on the page's timers: the clock runs again.
    await p.clock.resume();
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "rectangle", id: "r", x: 0, y: 0, width: 50, height: 50 }],
        }),
    );
    await p.click(".ai-button");
    await p.keyboard.type("Add a box");
    await p.keyboard.press("Enter");
    await waitFor(
        () => h.messages.filter((m) => m.type === "aiSend").at(-1)?.request === "Add a box",
        5000,
        "aiSend",
    );
    ok(await h.call("add_elements", { elements: [{ type: "ellipse", x: 100, y: 0 }] }));
    await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100);
    ok(await h.call("ai_result", { status: "done", message: "I added an ellipse." }));
    await waitFor(async () => (await toast()) !== null, 3000, "done toast");
    await closeInput();
    await pass(60_000);
    assert.equal(await action(), "Undo", "a toast with a button stays");

    // The next change on the canvas, here the selection: Undo goes, and the reply after it.
    await p.keyboard.press("ControlOrMeta+a");
    await waitFor(async () => (await action()) === null, 3000, "Undo gone");
    assert.equal(await toast(), "I added an ellipse.");
    await pass(4499);
    assert.equal(
        await toast(),
        "I added an ellipse.",
        "seen with its change, it goes like the others",
    );
    await pass(1);
    await gone();
});

// The toast becomes a new one when its Undo goes: no mouseenter comes for it, the pointer is
// already there. (One that lands under a still pointer gets a mouseenter a frame later in Chromium.)
test("a toast under the pointer keeps waiting when its Undo goes", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const { p, sends, toast, pass, closeInput, gone, pointAtToast } = await toastClock(h);
    const action = () =>
        p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent ?? null);

    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "rectangle", id: "r", x: 0, y: 0, width: 50, height: 50 }],
        }),
    );
    await p.click(".ai-button");
    await p.keyboard.type("Add a box");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().at(-1)?.request === "Add a box", 5000, "aiSend");
    ok(await h.call("add_elements", { elements: [{ type: "ellipse", x: 100, y: 0 }] }));
    await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100);
    ok(await h.call("ai_result", { status: "done", message: "I added an ellipse." }));
    await waitFor(async () => (await action()) === "Undo", 3000, "done toast");
    await closeInput();
    await pointAtToast();

    await p.keyboard.press("ControlOrMeta+a");
    await waitFor(async () => (await action()) === null, 3000, "Undo gone");
    await pass(10_000);
    assert.equal(await toast(), "I added an ellipse.", "the pointer is still on it");
    await p.mouse.move(640, 300);
    await pass(4499);
    assert.notEqual(await toast(), null, "the pointer left: the full time");
    await pass(1);
    await gone();
});

test("a status toast waits while Settings or the Setup check covers it", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const { p, sends, toast, pass, ask, closeInput, gone } = await toastClock(h);
    const panel = () =>
        p.evaluate(() => document.querySelector(".panel-overlay")?.dataset.panel ?? null);
    const busyMessage = "The AI is still working on another request.";

    await ask("Draw a cat", { error: "busy" });
    await closeInput();
    await pass(2000);
    ok(await h.call("open_settings"));
    await waitFor(async () => (await panel()) === "settings", 3000, "Settings");
    await pass(10_000);
    assert.equal(await toast(), busyMessage, "Settings opened over it: no time passes");
    // Settings' Open Setup swaps one panel for the other: still covered
    await p.evaluate(() =>
        window.dispatchEvent(new CustomEvent("open-panel", { detail: "setup" })),
    );
    await waitFor(async () => (await panel()) === "setup", 3000, "the Setup check");
    await pass(10_000);
    assert.equal(await toast(), busyMessage, "swapped for the Setup check: no time passes");
    ok(await h.call("close_panel"));
    await waitFor(async () => (await panel()) === null, 3000, "closed");
    await pass(4499);
    assert.equal(await toast(), busyMessage, "uncovered: the full time again");
    await pass(1);
    await gone();

    await p.clock.resume();
    await p.click(".ai-button");
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.type("Draw a dog");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().at(-1)?.request === "Draw a dog", 5000, "aiSend");
    ok(await h.call("open_settings"));
    await waitFor(async () => (await panel()) === "settings", 3000, "Settings");
    await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100);
    ok(await h.call("ai_result", { error: "cancelled" }));
    await waitFor(async () => (await toast()) !== null, 3000, "toast under Settings");
    await pass(10_000);
    assert.notEqual(await toast(), null, "landed under Settings: no time passes");
    ok(await h.call("close_panel"));
    await waitFor(async () => (await panel()) === null, 3000, "closed");
    await pass(4499);
    assert.notEqual(await toast(), null, "seen only now: the full time");
    await pass(1);
    await gone();
});

test("⌘. cancels a running AI request; the input opens again with it", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const cancels = () => h.messages.filter((m) => m.type === "aiCancel").length;

    await p.click(".ai-button");
    await p.keyboard.type("Draw a cat");
    await p.keyboard.press("Enter");
    await waitFor(() => h.messages.some((m) => m.type === "aiSend"), 5000, "aiSend");
    await p.keyboard.press("Meta+Period");
    await waitFor(() => cancels() === 1, 3000, "aiCancel");
    ok(await h.call("cancel_ai_request"));
    assert.equal(cancels(), 1, "the menu's Stop AI Request for the same press sends no second one");

    ok(await h.call("ai_result", { error: "cancelled" }));
    await waitFor(
        () => p.evaluate(() => !!document.querySelector(".ai-input textarea")),
        3000,
        "the input open again: ⌘. is not the user acting on the canvas",
    );
    assert.equal(
        await p.evaluate(() => document.querySelector(".ai-input textarea").value),
        "Draw a cat",
    );
});

test("the shell's Ask AI… (⌘J) and Stop AI Request menu items, and the AI button's tooltip", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const inputFocused = () =>
        p.evaluate(() => {
            const input = document.querySelector(".ai-input textarea");
            return input ? document.activeElement === input : null;
        });
    const cancels = () => h.messages.filter((m) => m.type === "aiCancel").length;

    assert.deepEqual(
        await p.evaluate(() => {
            const button = document.querySelector(".App-toolbar .ai-button");
            return [button.dataset.macTip, button.getAttribute("aria-keyshortcuts")];
        }),
        ["Ask AI (⌘J)", "Meta+J"],
    );

    const commandJPrevented = await p.evaluate(
        () =>
            !document.querySelector(".excalidraw-container").dispatchEvent(
                new KeyboardEvent("keydown", {
                    key: "j",
                    code: "KeyJ",
                    metaKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            ),
    );
    assert.equal(commandJPrevented, false, "⌘J on the canvas goes on to the shell's menu");

    ok(await h.call("toggle_ai_input"));
    await waitFor(async () => (await inputFocused()) === true, 3000, "input open, focused");
    ok(await h.call("toggle_ai_input"));
    await waitFor(async () => (await inputFocused()) === null, 3000, "input closed again");

    ok(await h.call("cancel_ai_request"));
    assert.equal(cancels(), 0, "nothing to cancel");
    ok(await h.call("toggle_ai_input"));
    await waitFor(async () => (await inputFocused()) === true, 3000, "input open");
    await p.keyboard.type("Draw a cat");
    await p.keyboard.press("Enter");
    await waitFor(() => h.messages.some((m) => m.type === "aiSend"), 5000, "aiSend");
    // ⌘J on the canvas meanwhile is not the user busy on it: the input still opens after
    await p.keyboard.press("Meta+j");
    ok(await h.call("cancel_ai_request"));
    assert.equal(cancels(), 1, "Stop AI Request cancels the running request");
    ok(await h.call("ai_result", { error: "cancelled" }));
    await waitFor(async () => (await inputFocused()) === true, 3000, "input open after it");
    await p.keyboard.press("Escape");

    ok(await h.call("open_settings"));
    await waitFor(
        () => p.evaluate(() => !!document.querySelector(".panel-overlay")),
        3000,
        "Settings",
    );
    ok(await h.call("toggle_ai_input"));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await inputFocused(), null, "not under Settings");

    const home = await startHarness({
        session: { shellState: { note: null, recentNotes: [], claudeCode: { state: "found" } } },
    });
    t.after(() => home.close());
    assert.equal(await home.page.evaluate(() => !!document.querySelector(".home")), true);
    ok(await home.call("toggle_ai_input"));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(
        await home.page.evaluate(() => !!document.querySelector(".ai-input")),
        false,
        "no note open: nothing to ask about",
    );
});

test("⌘W and File > Close with a panel up close the panel, not the note", async (t) => {
    const h = await startHarness({ session: { shellState: panelShellState(), theme: "light" } });
    t.after(() => h.close());
    const { p, panel, openSettings, openSetup } = panelHelpers(h);
    /** ⌘W on what has the keyboard; true when the page kept it from the shell's menu. */
    const commandW = (repeat = false) =>
        p.evaluate(
            (repeat) =>
                !(document.activeElement ?? document.body).dispatchEvent(
                    new KeyboardEvent("keydown", {
                        key: "w",
                        code: "KeyW",
                        metaKey: true,
                        repeat,
                        bubbles: true,
                        cancelable: true,
                    }),
                ),
            repeat,
        );

    await openSettings();
    assert.equal(await commandW(), true, "kept from the menu");
    await waitFor(async () => (await panel()) === null, 3000, "Settings closed");
    assert.equal(await commandW(true), true, "⌘W held: its repeats don't close the note");
    assert.equal(await commandW(true), true);
    await openSetup();
    assert.equal(await commandW(), true);
    await waitFor(async () => (await panel()) === null, 3000, "the Setup check closed");
    assert.equal(await commandW(), false, "no panel: ⌘W goes on to the menu");
    assert.equal(await commandW(true), false, "held with no panel closed by it: the menu's too");

    await openSettings();
    assert.deepEqual(ok(await h.call("close_panel")), { closed: true });
    await waitFor(async () => (await panel()) === null, 3000, "closed by File > Close");
    assert.deepEqual(ok(await h.call("close_panel")), { closed: false });

    const launch = await startHarness({
        session: { shellState: panelShellState(panelClaudeCode("not_found", NOT_FOUND)) },
    });
    t.after(() => launch.close());
    const required = panelHelpers(launch);
    await waitFor(async () => (await required.panel()) === "setup", 3000, "Setup at launch");
    assert.deepEqual(ok(await launch.call("close_panel")), { closed: false });
    const passedOn = await required.p.evaluate(() =>
        document.activeElement.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "w",
                metaKey: true,
                bubbles: true,
                cancelable: true,
            }),
        ),
    );
    assert.equal(passedOn, true, "the launch Setup check can't close: ⌘W goes on to the menu");
    assert.equal(await required.panel(), "setup");
});

test("the toolbar's More tools button has a name for VoiceOver", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());

    const trigger = await h.page.evaluate(() => {
        const button = document.querySelector(".App-toolbar__extra-tools-trigger");
        return [button.getAttribute("aria-label"), button.dataset.macTip];
    });
    assert.deepEqual(trigger, ["More tools", "More tools"]);
    const unnamed = await h.page.evaluate(() =>
        [...document.querySelectorAll("button[data-mac-tip]")]
            .filter((b) => !b.getAttribute("aria-label") && !b.textContent.trim())
            .map((b) => b.className),
    );
    assert.deepEqual(unnamed, [], "no button with a tooltip and no name");
});

test("agent_failed shows the text for its reason, never the message", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;
    const sends = () => h.messages.filter((m) => m.type === "aiSend").length;
    const shown = () =>
        p.evaluate(() => {
            const toast = document.querySelector(".ai-toast:not([data-leaving])");
            return toast
                ? [
                      toast.querySelector(".ai-toast-message").textContent,
                      toast.querySelector(".ai-toast-action")?.textContent ?? null,
                  ]
                : null;
        });
    // [reason, text, button]: every reason the server or the shell sends, then the fallbacks
    const cases = [
        ["unreachable", "Couldn’t reach the AI.", "Try Again"],
        ["server_error", "The AI server had a problem.", "Try Again"],
        ["timeout", "The AI took too long.", "Try Again"],
        ["overloaded", "The AI is busy right now. Try again in a moment.", "Try Again"],
        // The server shortens the note's memory when it can, so trying again can fit
        [
            "needs_credits",
            "This note’s conversation got too long for your plan. Invic shortens its memory when it can — try again. If it keeps happening, start a new note.",
            "Try Again",
        ],
        ["crashed", "The AI stopped unexpectedly.", "Try Again"],
        // It would stop at the same step cap again
        ["max_turns", "The AI stopped after too many steps.", null],
        ["memory_open", "Couldn’t open this note’s memory.", "Try Again"],
        ["memory_save", "Couldn’t save this request to the note’s memory.", "Try Again"],
        ["unknown", "The AI request failed.", "Try Again"],
        ["toString", "The AI request failed.", "Try Again"],
        [undefined, "The AI request failed.", "Try Again"],
    ];

    for (const [reason, text, action] of cases) {
        await p.click(".ai-button");
        await p.keyboard.press("ControlOrMeta+a");
        await p.keyboard.type("Draw a cat");
        const before = sends();
        await p.keyboard.press("Enter");
        await waitFor(() => sends() === before + 1, 5000, "aiSend");
        // The message is for the log only: a start the old page matched on changes nothing
        const message = "The agent stopped after 12 steps.";
        ok(await h.call("ai_result", { error: "agent_failed", reason, message }));
        await waitFor(async () => (await shown()) !== null, 3000, "toast");
        assert.deepEqual(await shown(), [text, action], String(reason));
        await p.keyboard.press("Escape");
    }
});

test("an error kind the page does not know, even toString, shows the agent_failed text", async (t) => {
    const h = await startHarness();
    t.after(() => h.close());
    const p = h.page;

    await p.click(".ai-button");
    await p.keyboard.type("Draw a cat");
    await p.keyboard.press("Enter");
    await waitFor(() => h.messages.some((m) => m.type === "aiSend"), 5000, "aiSend");
    ok(await h.call("ai_result", { error: "toString", message: "x" }));
    await waitFor(
        () => p.evaluate(() => document.querySelector(".ai-toast:not([data-leaving])") !== null),
        3000,
        "toast",
    );

    const shown = await p.evaluate(() => {
        const toast = document.querySelector(".ai-toast:not([data-leaving])");
        return [
            toast.querySelector(".ai-toast-message").textContent,
            toast.querySelector(".ai-toast-action")?.textContent ?? null,
        ];
    });
    assert.deepEqual(shown, ["The AI request failed.", "Try Again"]);
});

test("Setup check: Copy in the command's box; a checkmark for a moment", async (t) => {
    const h = await startHarness({ session: { shellState: panelShellState(), theme: "light" } });
    t.after(() => h.close());
    const { p, setState, openSetup, exists } = panelHelpers(h);
    const button = () =>
        p.evaluate(() => {
            const copy = document.querySelector(".setup-copy");
            const icons = { 2: "copy", 1: "check" };
            return {
                // icon/copy has two paths, icon/check one (Figma P2 / P2b)
                icon: icons[copy.querySelectorAll("svg path").length],
                label: copy.textContent,
                color: getComputedStyle(copy).color,
                accessibleName: copy.getAttribute("aria-label"),
                announced: document.querySelector('.setup-command-row [role="status"]').textContent,
            };
        });
    /** Figma P2: the box fills the row; Copy 26 × 26 inside it, 4 from its end, centred. */
    const layout = () =>
        p.evaluate(() => {
            const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
            const [row, box, copy] = [".setup-command-row", ".setup-command", ".setup-copy"].map(
                rect,
            );
            const text = getComputedStyle(document.querySelector(".setup-command-text"));
            return {
                boxFillsRow: box.left === row.left && box.width === row.width,
                boxHeight: box.height,
                copySize: [copy.width, copy.height],
                copyFromEnd: box.right - copy.right,
                copyCentred: copy.top - box.top === box.bottom - copy.bottom,
                oneLineCut: [text.whiteSpace, text.overflow, text.textOverflow],
                tip: document.querySelector(".setup-copy").dataset.macTip,
            };
        });

    // Something selected on the canvas: Excalidraw's own copy must not take the click's copy.
    ok(
        await callAsApp(h, "add_elements", {
            elements: [{ type: "rectangle", id: "r", x: 100, y: 300, width: 200, height: 100 }],
        }),
    );
    await p.mouse.click(200, 340);
    await waitFor(
        () => h.messages.filter((m) => m.type === "editState").at(-1)?.hasSelection === true,
        3000,
        "the rectangle selected",
    );
    await setState(panelShellState(panelClaudeCode("not_found", NOT_FOUND)));
    await openSetup();
    // Last on document: sees what every other copy listener did to the event.
    await p.evaluate(() => {
        window.__copied = [];
        document.addEventListener("copy", (e) =>
            window.__copied.push([document.getSelection().toString(), e.defaultPrevented]),
        );
        // What lands in the live region, as a screen reader is told of it
        window.__announced = [];
        new MutationObserver((records) => {
            for (const added of records.flatMap((r) => [...r.addedNodes])) {
                window.__announced.push(added.textContent);
            }
        }).observe(document.querySelector('.setup-command-row [role="status"]'), {
            childList: true,
            subtree: true,
        });
    });
    await settled(p, ".panel-overlay");
    assert.deepEqual(await layout(), {
        boxFillsRow: true,
        boxHeight: 34,
        copySize: [26, 26],
        copyFromEnd: 4,
        copyCentred: true,
        oneLineCut: ["pre", "hidden", "ellipsis"],
        tip: "Copy",
    });
    const before = await button();
    // text/secondary, no label
    assert.deepEqual(before, {
        icon: "copy",
        label: "",
        color: "rgb(110, 110, 120)",
        accessibleName: "Copy",
        announced: "",
    });
    // The tooltip shows above the panel (inside its <dialog>, in the top layer)
    await p.hover(".setup-copy");
    await waitFor(
        () =>
            p.evaluate(() => {
                const tip = document.querySelector(".panel-overlay .mac-tooltip");
                return tip?.textContent === "Copy" && getComputedStyle(tip).opacity === "1";
            }),
        3000,
        "tooltip Copy",
    );

    await p.click(".setup-copy");
    assert.deepEqual(await p.evaluate(() => window.__copied), [
        ["curl -fsSL https://claude.ai/install.sh | bash", false],
    ]);
    const after = await button();
    // A grey checkmark, not green; "Copied" only in the status
    assert.deepEqual(after, { ...before, icon: "check", announced: "Copied" });
    assert.equal(
        await p.evaluate(
            () => getComputedStyle(document.querySelector(".setup-copy")).backgroundColor,
        ),
        "rgb(236, 236, 240)",
        "bg/active under the pointer",
    );
    await p.click(".setup-copy");
    assert.deepEqual(
        await p.evaluate(() => window.__announced),
        ["Copied", "Copied"],
        "a second click is read out again",
    );
    await waitFor(async () => (await button()).icon === "copy", 3000, "the copy icon again");

    // Dark: the same, in the dark tokens
    ok(await h.call("set_theme_preference", { preference: "dark" }));
    await p.click(".setup-copy");
    assert.deepEqual(
        await p.evaluate(() => {
            const copy = getComputedStyle(document.querySelector(".setup-copy"));
            const box = getComputedStyle(document.querySelector(".setup-command"));
            return [copy.color, copy.backgroundColor, box.backgroundColor];
        }),
        ["rgb(173, 173, 184)", "rgb(56, 56, 60)", "rgb(42, 42, 45)"],
    );
    assert.equal((await button()).icon, "check");

    await setState(panelShellState(panelClaudeCode("not_signed_in", { signedIn: false })));
    assert.equal(await exists(".setup-copy"), false, "no Copy for claude → /login");
});
