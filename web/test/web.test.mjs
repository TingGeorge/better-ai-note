// End-to-end tests of the bridge operations in the real built page.
// Run: bun run build && bun run test
import assert from "node:assert/strict";
import { test } from "node:test";
import { callAsApp } from "./fake-app.mjs";
import { startHarness, waitFor } from "./harness.mjs";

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
  await waitFor(() => h.page.evaluate(() => !!document.querySelector(".ai-input")), 3000, "AI input");

  assert.equal(await h.page.evaluate(() => document.documentElement.lang), "en");
  assert.equal(await h.page.evaluate(() => document.querySelector(".ai-input input").placeholder), "Ask AI…");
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
          { type: "rectangle", id: "a", x: 0, y: 0, width: 200, height: 80, label: { text: "Start" }, backgroundColor: "#a5d8ff" },
          { type: "ellipse", id: "b", x: 400, y: 0, width: 160, height: 100, label: { text: "End" } },
          { type: "arrow", id: "ab", start: { id: "a" }, end: { id: "b" }, label: { text: "go" } },
          { type: "text", id: "note", x: 0, y: 200, text: "hello 你好" },
        ],
      }),
    );
    assert.deepEqual(res.created.map((e) => e.id).sort(), ["a", "ab", "b", "note"]);
    const scene = ok(await callAsApp(h, "get_scene"));
    const byId = Object.fromEntries(scene.elements.map((e) => [e.id, e]));
    assert.equal(byId.a.label, "Start");
    assert.equal(byId.b.label, "End");
    assert.equal(byId.ab.label, "go");
    assert.equal(byId.ab.start, "a");
    assert.equal(byId.ab.end, "b");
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
          { type: "diamond", id: "c", x: 400, y: 250, width: 160, height: 120, label: { text: "Check?" } },
          { type: "arrow", id: "bc", start: { id: "b" }, end: { id: "c" } },
        ],
      }),
    );
    const byId = Object.fromEntries(ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]));
    assert.equal(byId.bc.start, "b");
    assert.deepEqual(byId.b.arrowIds.sort(), ["ab", "bc"]);
  });

  await t.test("rejects bad input", async () => {
    const dup = await callAsApp(h, "add_elements", { elements: [{ type: "rectangle", id: "a", x: 0, y: 0 }] });
    assert.equal(dup.ok, false);
    assert.match(dup.error, /already used/);
    const missing = await callAsApp(h, "add_elements", { elements: [{ type: "arrow", start: { id: "nope" }, end: { id: "a" } }] });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /unknown element "nope"/);
    const unknown = await h.call("does_not_exist");
    assert.match(unknown.error, /unknown method/);
    assert.equal(ok(await callAsApp(h, "get_scene")).elementCount, 6, "failed calls change nothing");
  });

  await t.test("update: move a shape, arrows and label follow; change label text", async () => {
    const before = Object.fromEntries(ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]));
    ok(await callAsApp(h, "update_elements", { updates: [{ id: "a", x: 0, y: 300 }, { id: "b", label: "Finish line", backgroundColor: "#ffc9c9" }] }));
    const after = Object.fromEntries(ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]));
    assert.equal(after.a.y, 300);
    assert.notDeepEqual(after.ab.points, before.ab.points, "arrow re-routed");
    assert.ok(after.ab.y > before.ab.y, "arrow start moved down with a");
    assert.equal(after.b.label, "Finish line");
    assert.equal(after.b.backgroundColor, "#ffc9c9");
    const json = JSON.parse(ok(await h.call("get_scene_json")).json);
    const rect = json.elements.find((e) => e.id === "a");
    const text = json.elements.find((e) => e.containerId === "a");
    assert.ok(text.y > rect.y && text.y + text.height < rect.y + rect.height, "label is inside the moved rectangle");
    const bLabel = json.elements.find((e) => e.containerId === "b");
    assert.equal(bLabel.originalText, "Finish line");
  });

  await t.test("mermaid", async () => {
    const before = ok(await callAsApp(h, "get_scene"));
    const res = ok(
      await callAsApp(h, "add_mermaid", {
        definition: "flowchart LR\n  A[Plan] --> B{Works?}\n  B -->|yes| C[Ship]\n  B -->|no| A",
      }),
    );
    assert.ok(res.created.length >= 5, `created ${res.created.length}`);
    assert.ok(res.bounds.x > before.bounds.x + before.bounds.width, "placed right of existing content");
    const labels = ok(await callAsApp(h, "get_scene")).elements.map((e) => e.label).filter(Boolean);
    for (const l of ["Plan", "Works?", "Ship"]) assert.ok(labels.includes(l), `missing ${l}`);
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
    const byId = Object.fromEntries(ok(await callAsApp(h, "get_scene")).elements.map((e) => [e.id, e]));
    assert.equal(byId.c, undefined);
    assert.equal(byId.bc.end, undefined);
    assert.equal(byId.bc.start, "b");
  });

  await t.test("dirty tracking and save/load round trip", async () => {
    await waitFor(() => h.messages.some((m) => m.type === "dirty" && m.value === true), 3000, "dirty=true");
    ok(await h.call("mark_saved"));
    assert.equal(h.messages.filter((m) => m.type === "dirty").at(-1).value, false);
    const json = ok(await h.call("get_scene_json")).json;
    const count = ok(await callAsApp(h, "get_scene")).elementCount;
    ok(await h.call("clear_canvas"));
    assert.equal(ok(await callAsApp(h, "get_scene")).elementCount, 0);
    await waitFor(() => h.messages.filter((m) => m.type === "dirty").at(-1).value === true, 3000, "dirty after clear");
    ok(await h.call("load_scene_json", { json }));
    assert.equal(ok(await callAsApp(h, "get_scene")).elementCount, count);
    assert.equal(h.messages.filter((m) => m.type === "dirty").at(-1).value, false);
    assert.equal(ok(await h.call("status")).dirty, false);
  });

  await t.test("autosave", async () => {
    await waitFor(() => h.messages.some((m) => m.type === "autosave"), 6000, "autosave");
    const last = h.messages.filter((m) => m.type === "autosave").at(-1);
    assert.equal(JSON.parse(last.scene).type, "excalidraw");
    assert.ok(["light", "dark"].includes(last.theme));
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
    await waitFor(() => h.page.evaluate(() => !!document.querySelector(".default-sidebar")), 3000, "library sidebar");
    ok(await h.call("toggle_library"));
    assert.equal(await h.page.evaluate(() => document.body.innerText.includes("AI agent connected")), false);
    // no number badges or hint line in the macOS look
    assert.equal(await h.page.evaluate(() => getComputedStyle(document.querySelector(".ToolIcon__keybinding")).display), "none");
  });

  await t.test("title bar row: file name, Library button, clickable areas", async () => {
    ok(await h.call("set_document_info", { name: "flow", folder: "~/Desktop" }));
    await waitFor(() => h.page.evaluate(() => document.querySelector(".mac-title .name")?.textContent === "flow"), 3000, "title");
    ok(await h.call("set_document_info", { name: "flow", folder: "~/Desktop", trafficLightsEnd: 70 }));
    await new Promise((r) => setTimeout(r, 300));
    const { rects } = ok(await h.call("diagnostics"));
    // three frosted groups: [menu button + file name] [tools] [Library + Export]
    for (const k of ["title", "toolbar", "actions"]) {
      assert.equal(rects[k].y, 8, `${k} top`);
      assert.equal(rects[k].height, 36, `${k} height`);
    }
    assert.equal(rects.title.x, 82, "12 pt after the traffic lights");
    assert.deepEqual([rects.menu.x - rects.title.x, rects.menu.y, rects.menu.width, rects.menu.height], [2, 10, 32, 32],
      "the menu button is a 32 pt button inside the group, like the tools");
    assert.ok(rects.toolbar.x - (rects.title.x + rects.title.width) >= 12, "at least 12 pt before the tools");
    const icons = await h.page.evaluate(() =>
      [".main-menu-trigger svg", ".mac-library svg", ".mac-export svg", '.App-toolbar .ToolIcon__icon svg'].map((s) => {
        const svg = document.querySelector(s);
        const r = svg.getBoundingClientRect();
        const stroke = parseFloat(getComputedStyle(svg.querySelector("path, line")).strokeWidth);
        return [r.width, Math.round((stroke * r.width / svg.viewBox.baseVal.width) * 100) / 100];
      }));
    assert.deepEqual(icons, [[16, 1], [16, 1], [16, 1], [16, 1]], "every icon in the row: 16 pt, 1 pt lines");
    assert.equal(1280 - (rects.actions.x + rects.actions.width), 16, "16 pt from the right edge");
    const holes = h.messages.filter((m) => m.type === "titlebarHoles").at(-1).rects;
    assert.ok(holes.some(([x, y, w, hgt]) => y === 8 && hgt === 36 && w > 300), "toolbar reported as clickable");
    assert.ok(holes.every(([, y]) => y < 52));
    await h.page.evaluate(() => document.querySelector(".mac-top-actions .mac-library").click());
    await waitFor(() => h.page.evaluate(() => (document.querySelector(".default-sidebar")?.innerText ?? "").includes("No items added yet")), 3000, "library content");
    await h.page.evaluate(() => document.querySelector(".mac-top-actions .mac-library").click());
    await waitFor(() => h.page.evaluate(() => !document.querySelector(".default-sidebar")), 3000, "library closed");
    ok(await h.call("set_document_info", { fullscreen: true }));
    assert.equal(await h.page.evaluate(() => document.documentElement.classList.contains("mac-fullscreen")), true);
    ok(await h.call("set_document_info", { name: "flow", folder: "~/Desktop", fullscreen: false }));
  });

  await t.test("thumbnail export respects max_size", async () => {
    const png = ok(await callAsApp(h, "export_image", { format: "png", max_size: 200 }));
    assert.ok(Math.max(png.width, png.height) <= 200, `${png.width}x${png.height}`);
  });

  await t.test("offline: nothing was fetched from the internet", () => {
    assert.deepEqual(h.external, []);
    assert.deepEqual(h.errors, []);
  });
});

test("restores the saved session", async (t) => {
  const scene = {
    type: "excalidraw",
    version: 2,
    elements: [
      { id: "r1", type: "rectangle", x: 10, y: 10, width: 100, height: 50, angle: 0, strokeColor: "#1e1e1e",
        backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1,
        opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 3, versionNonce: 1,
        isDeleted: false, boundElements: null, updated: 1, link: null, locked: false },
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
  assert.equal(appearance.background, "#1e1900", "matches the pixel Excalidraw draws for #fff9db in dark mode");
  assert.equal(s.viewBackgroundColor, "#fff9db");
  assert.equal(await h.page.evaluate(() => document.documentElement.lang), "en");
  // dirty: true from the session survives until the next save
  ok(await callAsApp(h, "add_elements", { elements: [{ type: "text", x: 0, y: 100, text: "x" }] }));
  await waitFor(() => h.messages.some((m) => m.type === "dirty" && m.value === true), 3000, "dirty");
  assert.deepEqual(h.external, []);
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
  ok(await h.call("set_document_info", { name: "uiux_test", folder: "~/Desktop", trafficLightsEnd: 70 }));
  ok(await callAsApp(h, "add_elements", { elements: [
    { type: "rectangle", id: "r", x: 0, y: 0, width: 200, height: 90, label: { text: "Box 你好" } },
    { type: "ellipse", id: "e", x: 320, y: 0, width: 160, height: 90 },
    { type: "arrow", id: "a", start: { id: "r" }, end: { id: "e" } },
  ] }));
  const count = async () => ok(await h.call("status")).elementCount;

  await t.test("menu: Mac shortcut symbols, an icon on every item, headings aligned (L1, L7)", async () => {
    await p.click(".main-menu-trigger");
    await wait(300);
    const menu = await p.evaluate(() => ({
      shortcuts: [...document.querySelectorAll(".dropdown-menu-item__shortcut")].map((e) => e.textContent),
      noIcon: [...document.querySelectorAll(".dropdown-menu-item")].filter((e) => !e.querySelector("svg")).map((e) => e.textContent),
      heading: document.querySelector('[data-testid="canvas-background-label"]')?.getBoundingClientRect().x
        + parseFloat(getComputedStyle(document.querySelector('[data-testid="canvas-background-label"]')).paddingLeft),
      text: document.querySelector(".dropdown-menu-item__text")?.getBoundingClientRect().x,
      icon: document.querySelector(".dropdown-menu-item__icon")?.getBoundingClientRect().x,
    }));
    assert.ok(menu.shortcuts.includes("⌘N") && menu.shortcuts.includes("⇧⌘S"), menu.shortcuts.join(" "));
    assert.ok(menu.shortcuts.every((s) => !/Ctrl|Cmd|Shift|Alt|Option|\+/.test(s)), menu.shortcuts.join(" "));
    assert.deepEqual(menu.noIcon, []);
    assert.ok(Math.abs(menu.heading - menu.icon) <= 1, `heading ${menu.heading}, icons ${menu.icon}`);
    await esc();
  });

  await t.test("command palette opens, with Mac key caps and no stray close button (H1)", async () => {
    await p.mouse.move(640, 500);
    await p.keyboard.press("ControlOrMeta+/");
    await waitFor(() => p.evaluate(() => !!document.querySelector(".command-palette-dialog")), 3000, "palette");
    await wait(300);
    const palette = await p.evaluate(() => ({
      keys: [...document.querySelectorAll(".command-palette-dialog .shortcut-key")].map((e) => e.textContent),
      close: !!document.querySelector(".Modal:has(.command-palette-dialog) .mac-dialog-close, .command-palette-dialog .mac-dialog-close"),
      items: [...document.querySelectorAll(".command-palette-dialog .command-item")].map((e) => e.textContent),
    }));
    assert.ok(palette.keys.length > 5);
    assert.ok(palette.keys.every((k) => !/^(Ctrl|Cmd|Shift|Alt)$/.test(k)), palette.keys.join(" "));
    assert.equal(palette.close, false);
    assert.ok(palette.items.some((i) => i.startsWith("Save As")), "the app's own commands are in it");
    await esc();
  });

  await t.test("dialogs: a close button, Help starts on it, room under the title bar (M3, M11, L3)", async () => {
    await p.keyboard.press("Shift+?");
    await waitFor(() => p.evaluate(() => !!document.querySelector(".HelpDialog")), 3000, "help");
    await wait(300);
    const help = await p.evaluate(() => ({
      focus: document.activeElement?.className,
      top: document.querySelector(".Modal__content").getBoundingClientRect().top,
      keys: [...document.querySelectorAll(".HelpDialog__key")].map((e) => e.textContent),
    }));
    assert.equal(help.focus, "mac-dialog-close");
    assert.ok(help.top >= 60, `dialog top ${help.top}`);
    assert.ok(help.keys.every((k) => !/^(Ctrl|Cmd|Shift|Alt|Option)$/.test(k)), help.keys.join(" "));
    await p.click(".mac-dialog-close");
    await waitFor(() => p.evaluate(() => !document.querySelector(".HelpDialog")), 3000, "help closed");
    await p.click(".mac-export");
    await waitFor(() => p.evaluate(() => !!document.querySelector(".ImageExportModal")), 3000, "export dialog");
    assert.ok(await p.evaluate(() => !!document.querySelector(".Modal__content .mac-dialog-close")));
    await p.click(".mac-dialog-close");
    await waitFor(() => p.evaluate(() => !document.querySelector(".ImageExportModal")), 3000, "export closed");
  });

  await t.test("exported files are named after the drawing (M2)", async () => {
    assert.equal(ok(await h.call("diagnostics")).exportName, "uiux_test");
  });

  await t.test("properties panel on the 16 pt edge; Align first when several are selected (M6, M8)", async () => {
    await p.mouse.click(640, 700);
    await p.keyboard.press("ControlOrMeta+a");
    await wait(400);
    const panel = await p.evaluate(() => {
      const col = document.querySelector(".App-menu__left");
      const first = [...col.querySelectorAll(".panelColumn > *")]
        .filter((e) => e.getClientRects().length)
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
      return { x: col.getBoundingClientRect().x, first: first.querySelector("legend, h3")?.textContent };
    });
    assert.equal(panel.x, 16);
    assert.equal(panel.first, "Align");
  });

  await t.test("right-click menu: 13 px text, Mac shortcuts (M12)", async () => {
    await p.mouse.click(640, 600, { button: "right" });
    await waitFor(() => p.evaluate(() => !!document.querySelector(".context-menu")), 3000, "context menu");
    const menu = await p.evaluate(() => ({
      size: getComputedStyle(document.querySelector(".context-menu-item__label")).fontSize,
      shortcuts: [...document.querySelectorAll(".context-menu-item__shortcut")].map((e) => e.textContent).filter(Boolean),
    }));
    assert.equal(menu.size, "13px");
    assert.ok(menu.shortcuts.every((s) => !/Ctrl|Cmd|Shift|Alt|Option|\+/.test(s)), menu.shortcuts.join(" "));
    await esc();
  });

  await t.test("more tools: the Generate heading lines up with the items (L8)", async () => {
    await p.click(".App-toolbar__extra-tools-trigger");
    await wait(300);
    const x = await p.evaluate(() => {
      const g = [...document.querySelectorAll(".dropdown-menu-container div")].find((d) => d.textContent === "Generate");
      const icon = document.querySelector(".dropdown-menu-container .dropdown-menu-item__icon");
      return [g.getBoundingClientRect().x + parseFloat(getComputedStyle(g).paddingLeft), icon.getBoundingClientRect().x];
    });
    assert.ok(Math.abs(x[0] - x[1]) <= 1, `heading ${x[0]}, icons ${x[1]}`);
    await esc();
  });

  await t.test("tooltips on icon buttons (M7)", async () => {
    await p.mouse.click(640, 700);
    await p.hover('.ToolIcon:has([data-testid="toolbar-rectangle"])');
    await waitFor(() => p.evaluate(() => document.querySelector(".mac-tooltip")?.style.opacity === "1"), 3000, "tooltip");
    assert.match(await p.evaluate(() => document.querySelector(".mac-tooltip").textContent), /Rectangle — R/);
    for (const sel of [".main-menu-trigger", ".mac-library", ".mac-export", ".App-toolbar__extra-tools-trigger"]) {
      assert.ok(await p.evaluate((s) => !!document.querySelector(s)?.dataset.macTip, sel), `${sel} has a tooltip`);
    }
    await p.mouse.move(640, 700);
  });

  await t.test("no-arrowhead button is not drawn as disabled (L11)", async () => {
    await p.mouse.click(640, 700);
    await p.mouse.click(660, 400); // the arrow
    await waitFor(() => p.evaluate(() => !!document.querySelector(".iconSelectList")), 3000, "arrowheads");
    const opacity = await p.evaluate(() => getComputedStyle(document.querySelector('.iconSelectList svg g[opacity="0.3"]')).opacity);
    assert.ok(Number(opacity) >= 0.8, `opacity ${opacity}`);
    await p.mouse.click(640, 700);
  });

  await t.test("the file name never runs under the tools (M1)", async () => {
    await p.setViewportSize({ width: 960, height: 600 });
    await wait(400);
    const r = await p.evaluate(() => ({
      title: document.querySelector(".mac-title").getBoundingClientRect(),
      hidden: document.querySelector(".mac-title").classList.contains("mac-hidden"),
      toolbar: document.querySelector(".App-toolbar").getBoundingClientRect(),
    }));
    assert.ok(r.hidden || r.title.right <= r.toolbar.left - 8, `title ends ${r.title.right}, tools start ${r.toolbar.left}`);
    await p.setViewportSize({ width: 1280, height: 800 });
    await wait(300);
  });

  await t.test("Edit menu on the canvas: select all, copy, paste, undo (H3)", async () => {
    await p.mouse.click(640, 700);
    const before = await count();
    ok(await h.call("edit", { action: "selectAll" }));
    await wait(200);
    await waitFor(() => h.messages.filter((m) => m.type === "editState").at(-1)?.hasSelection, 3000, "selection reported");
    const copied = ok(await h.call("edit", { action: "copy" }));
    const text = copied.clipboard["text/plain"];
    assert.match(text, /"type":\s*"excalidraw\/clipboard"/);
    await p.mouse.move(640, 600);
    ok(await h.call("edit", { action: "paste", text }));
    await waitFor(async () => (await count()) === before * 2, 3000, `pasted (${await count()} of ${before * 2})`);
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
    await waitFor(() => h.messages.filter((m) => m.type === "editState").at(-1)?.textEditing === true, 3000, "typing reported");
    await p.evaluate(() => document.getElementById("probe").remove());
    await waitFor(() => h.messages.filter((m) => m.type === "editState").at(-1)?.textEditing === false, 3000, "typing done");
  });

  await t.test("View menu: zoom and dark mode; export follows the theme (L2, L4)", async () => {
    ok(await h.call("view", { action: "actualSize" }));
    await wait(200);
    const z0 = await p.evaluate(() => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent);
    ok(await h.call("view", { action: "zoomIn" }));
    await wait(200);
    const z1 = await p.evaluate(() => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent);
    assert.notEqual(z0, z1, `zoom ${z0} -> ${z1}`);
    ok(await h.call("view", { action: "actualSize" }));
    await wait(200);
    assert.equal(await p.evaluate(() => document.querySelector(".zoom-actions .reset-zoom-button")?.textContent), "100%");
    ok(await h.call("view", { action: "toggleTheme" }));
    await waitFor(() => h.messages.some((m) => m.type === "themePreference" && m.value === "dark"), 3000, "preference sent");
    const s = ok(await callAsApp(h, "get_scene"));
    assert.equal(s.theme, "dark");
    await waitFor(async () => ok(await h.call("diagnostics")).exportWithDarkMode === true, 3000, "dark export");
    ok(await h.call("set_theme_preference", { preference: "light" }));
    await waitFor(async () => ok(await callAsApp(h, "get_scene")).theme === "light", 3000, "light again");
  });

  await t.test("agents' hand-drawn text uses Excalifont (Chinese falls back to Xiaolai) (L10)", async () => {
    const res = ok(await callAsApp(h, "add_elements", { elements: [{ type: "text", id: "zh", x: 0, y: 300, text: "你好 hello", fontFamily: 1 }] }));
    const el = JSON.parse(ok(await h.call("get_scene_json")).json).elements.find((e) => e.id === "zh");
    assert.equal(el.fontFamily, 5, JSON.stringify(res));
  });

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
  const rect = (sel) => p.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
  // The canvas itself (status), not the AI's draft.
  const count = async () => ok(await h.call("status")).elementCount;
  const pngSize = (base64) => {
    const bytes = Buffer.from(base64, "base64");
    assert.equal(bytes.subarray(1, 4).toString(), "PNG", "screenshot is a PNG");
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  /** The colour of one pixel of a PNG (base64), as "#rrggbb". */
  const pngPixel = (base64, x, y) =>
    p.evaluate(async ([data, x, y]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    }, [base64, x, y]);
  const toast = async () => ({
    message: await text(".ai-toast-message"),
    action: await text(".ai-toast-action"),
  });
  const ask = async (request) => {
    await p.click(".ai-button");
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
    p.evaluate((key) => document.querySelector(".ai-input input").dispatchEvent(
      new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true })), key);

  await t.test("the toolbar's AI button opens the input; nothing selected: centred, no chip, Send disabled",
    async () => {
    assert.equal(await exists(".App-toolbar .ai-button"), true, "AI button is in the toolbar");
    assert.equal(await exists('[role="status"]'), true, "the live region is there before anything happens");
    await p.click(".ai-button");
    await waitFor(() => exists(".ai-input"), 3000, "input");
    const input = await p.evaluate(() => ({
      placeholder: document.querySelector(".ai-input input").placeholder,
      label: document.querySelector(".ai-input input").getAttribute("aria-label"),
      expanded: document.querySelector(".ai-button").getAttribute("aria-expanded"),
      chip: !!document.querySelector(".ai-chip"),
      sendDisabled: document.querySelector(".ai-send").disabled,
      focused: document.activeElement === document.querySelector(".ai-input input"),
      centre: (() => {
        const r = document.querySelector(".ai-input").getBoundingClientRect();
        return [r.x + r.width / 2, 800 - r.bottom, r.width, r.height];
      })(),
    }));
    assert.deepEqual(input, {
      placeholder: "Ask AI…",
      label: "Ask AI",
      expanded: "true",
      chip: false,
      sendDisabled: true,
      focused: true,
      centre: [640, 12, 460, 44],
    });
    await p.keyboard.type("   ");
    assert.equal(await p.evaluate(() => document.querySelector(".ai-send").disabled), true, "blank text can't be sent");
    await p.click(".ai-icon-button[aria-label='Voice input']");
    assert.equal(await exists(".ai-input"), true, "the microphone does nothing yet");
    const focused = await p.evaluate(() => document.activeElement.tagName);
    assert.equal(focused, "INPUT", "clicking it keeps the text field focused");
    // Escape that cancels an input method's candidate doesn't close the input
    await pressComposing("Escape");
    await wait(200);
    assert.equal(await exists(".ai-input"), true);
    await p.keyboard.press("Escape");
    await waitFor(async () => !(await exists(".ai-input")), 3000, "closed with Escape");
    assert.equal(await p.evaluate(() => document.querySelector(".ai-button").getAttribute("aria-expanded")), "false");
  });

  await t.test("an empty canvas with nothing selected still sends a screenshot of the view", async () => {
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
    assert.deepEqual(pngSize(sent.screenshot), [1280, 800], "the visible canvas");
    assert.equal(await text(".ai-pill-label"), "AI is working…");
    assert.equal(await exists(".ai-input"), false);
    assert.equal(await exists(".ai-placeholder"), false, "no placeholder without handed-over elements");
    const busy = await answer({ error: "busy", message: "another request is running" });
    assert.deepEqual(busy, { message: "The AI is still working on another request.", action: null });
    assert.equal(await exists(".ai-pill"), false);
    const inLiveRegion = await p.evaluate(() => !!document.querySelector('[role="status"] .ai-toast'));
    assert.equal(inLiveRegion, true, "in the live region");
  });

  ok(await callAsApp(h, "add_elements", { zoom_to_fit: false, elements: [
    {
      type: "rectangle", id: "box", x: 200, y: 300, width: 200, height: 100,
      backgroundColor: "#a5d8ff", fillStyle: "solid",
    },
  ] }));
  const select = async () => {
    await p.mouse.click(300, 350);
    await waitFor(() => exists(".ai-floating-button"), 3000, "floating AI button");
  };

  await t.test("typing in the input doesn't reach the canvas", async () => {
    await p.mouse.click(700, 600);
    await p.click(".ai-button");
    await p.keyboard.type("r2 x");
    await p.keyboard.press("Backspace");
    assert.equal(ok(await h.call("diagnostics")).activeTool, "selection");
    assert.equal(await count(), 1);
    assert.equal(await p.evaluate(() => document.querySelector(".ai-input input").value), "r2 ");
    await p.fill(".ai-input input", "");
    await p.click(".ai-button");
    await waitFor(async () => !(await exists(".ai-input")), 3000, "toggled closed");
  });

  await t.test("keys reach the canvas again once the input closes", async () => {
    await select();
    await p.click(".ai-floating-button");
    await waitFor(() => exists(".ai-input"), 3000, "input");
    await p.click(".ai-chip");
    const focused = await p.evaluate(() => document.activeElement.tagName);
    assert.equal(focused, "INPUT", "clicking the chip keeps the field focused");
    await p.keyboard.press("Escape");
    await waitFor(async () => !(await exists(".ai-input")), 3000, "closed");
    await p.keyboard.press("Delete");
    await waitFor(async () => (await count()) === 0, 3000, "Delete reached the canvas");
    ok(await h.call("edit", { action: "undo" }));
    await waitFor(async () => (await count()) === 1, 3000, "box back");
  });

  await t.test("with a selection: floating button, input under it with the chip, send with ids and a cropped picture",
    async () => {
    await select();
    const button = await rect(".ai-floating-button");
    // 8 pt right of the selection outline (4 pt outside the box), 36 pt above its top
    assert.deepEqual([button.x, button.y, button.width], [400 + 4 + 8, 300 - 4 - 36, 28]);
    await p.click(".ai-floating-button");
    await waitFor(() => exists(".ai-input"), 3000, "input");
    const input = await p.evaluate(() => ({
      chip: document.querySelector(".ai-chip")?.textContent,
      placeholder: document.querySelector(".ai-input input").placeholder,
      rect: (({ x, y }) => [x, y])(document.querySelector(".ai-input").getBoundingClientRect()),
    }));
    assert.deepEqual(input, {
      chip: "1 selected",
      placeholder: "Ask AI about the selection…",
      rect: [196, 400 + 4 + 12],
    });
    assert.equal(await exists(".ai-floating-button"), false, "the input takes the floating button's place");
    // Excalidraw's properties panel covers the input where they overlap
    const panel = await rect(".App-menu__left");
    assert.ok(panel.right > 206 && panel.bottom > 430, `panel ${JSON.stringify(panel)}`);
    assert.equal(await p.evaluate(() => !!document.elementFromPoint(206, 430).closest(".App-menu__left")), true);
    // keys typed in the input never reach the selected box
    await p.keyboard.press("Delete");
    await p.keyboard.press("Backspace");
    await p.keyboard.type("v");
    assert.equal(await count(), 1, "the box is still there");
    assert.equal(ok(await h.call("diagnostics")).activeTool, "selection");
    await p.fill(".ai-input input", "");
    await p.keyboard.type("Make it blue");
    await p.click(".ai-send");
    await waitFor(() => sends().at(-1)?.request === "Make it blue", 5000, "aiSend");
    const sent = sends().at(-1);
    assert.deepEqual([sent.request, sent.selectedIds], ["Make it blue", ["box"]]);
    const [w, h2] = pngSize(sent.screenshot);
    // the box plus 40 on each side (and Excalidraw's stroke)
    assert.ok(Math.abs(w - 280) <= 4 && Math.abs(h2 - 180) <= 4, `${w}x${h2}`);
    assert.equal(await pngPixel(sent.screenshot, 140, 90), "#a5d8ff", "the box in the middle");
    assert.equal(await pngPixel(sent.screenshot, 5, 5), "#ffffff", "the margin around it");
    const focused = await p.evaluate(() => document.activeElement.classList.contains("excalidraw-container"));
    assert.equal(focused, true, "keyboard back on the canvas");
  });

  await t.test("working: pill, placeholder under the handed-over box; Cancel waits for the app's answer", async () => {
    assert.equal(await text(".ai-pill-label"), "AI is working…");
    const placeholder = await rect(".ai-placeholder");
    assert.deepEqual([placeholder.x, placeholder.y, placeholder.width, placeholder.height], [200, 400 + 33, 362, 180]);
    await p.click(".ai-button");
    await wait(200);
    assert.equal(await exists(".ai-input"), false, "no second request while one runs");
    await p.click(".ai-pill-cancel");
    await waitFor(() => h.messages.some((m) => m.type === "aiCancel"), 3000, "aiCancel");
    assert.equal(await exists(".ai-pill"), true, "still working until the app answers");
    const cancelled = await answer({ error: "cancelled" });
    assert.deepEqual(cancelled, { message: "Cancelled. Nothing on the canvas was changed.", action: null });
    assert.equal(await exists(".ai-placeholder"), false);
  });

  await t.test("failed, Try Again sends the same request; done shows the reply, clears the selection, Undo undoes",
    async () => {
    await select();
    await p.click(".ai-floating-button");
    await p.keyboard.type("Add a title");
    await p.keyboard.press("Enter");
    await waitFor(() => sends().at(-1)?.request === "Add a title", 5000, "aiSend");
    const sentBefore = sends().length;
    const failed = await answer({ error: "agent_failed", message: "The agent stopped after 12 steps." });
    assert.deepEqual(failed, { message: "The AI request failed", action: "Try Again" });
    await p.click(".ai-toast-action");
    await waitFor(() => sends().length === sentBefore + 1, 5000, "sent again");
    assert.deepEqual([sends().at(-1).request, sends().at(-1).selectedIds], ["Add a title", ["box"]]);
    // what the AI's tools would do meanwhile
    const title = { type: "text", id: "title", x: 200, y: 250, text: "Title" };
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [title] }));
    const done = await answer({ status: "done", message: "I added a title above the box." });
    assert.deepEqual(done, { message: "I added a title above the box.", action: "Undo" });
    await waitFor(() => h.messages.filter((m) => m.type === "editState").at(-1)?.hasSelection === false, 3000,
      "nothing selected (Figma Canvas 8)");
    assert.equal(await exists(".ai-floating-button"), false);
    await p.click(".ai-toast-action");
    await waitFor(async () => (await count()) === 1, 3000, "undone");
    assert.equal(await exists(".ai-toast"), false);
  });

  await t.test("Undo only when the AI changed the canvas, and only until the next change", async () => {
    await ask("What is this?");
    const textOnly = await answer({ status: "done", message: "It is a blue box." });
    assert.deepEqual(textOnly, { message: "It is a blue box.", action: null }, "a text-only answer has no Undo");

    await ask("Add a circle");
    const circle = { type: "ellipse", x: 500, y: 300, width: 80, height: 80 };
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [circle] }));
    assert.equal((await answer({ status: "done", message: "I added a circle." })).action, "Undo");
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
  });

  await t.test("every failure kind has its toast; a malformed answer counts as agent_failed", async () => {
    const expected = [
      [{ error: "bad_request", message: "x" }, "The AI request failed", null],
      [{ error: "claude_code_unavailable", message: "x" }, "Claude Code isn’t ready", "Open Setup"],
      [{ error: "usage_limit", message: "x" }, "You’ve reached your Claude usage limit. Try again later.", null],
      [{ error: "unexpected_tools" }, "The AI was given tools Invic doesn’t allow. Update Invic.", null],
      [null, "The AI request failed", "Try Again"],
      [5, "The AI request failed", "Try Again"],
      [{ status: "done" }, "The AI request failed", "Try Again"],
      [{ error: "no_such_kind" }, "The AI request failed", "Try Again"],
    ];
    for (const [result, message, action] of expected) {
      await ask(`request ${JSON.stringify(result)}`);
      assert.deepEqual(await answer(result), { message, action }, JSON.stringify(result));
    }
    await p.click(".ai-button");
    assert.equal(await exists(".ai-toast"), false, "opening the input clears the toast");
    await p.keyboard.press("Escape");
  });

  await t.test("the floating button stays in the window and is a clickable place in the title bar row", async () => {
    ok(await callAsApp(h, "update_elements", { updates: [{ id: "box", x: 600 }] }));
    await p.mouse.click(700, 600);
    await p.mouse.click(700, 350);
    await waitFor(() => exists(".ai-floating-button"), 3000, "floating AI button");
    // the user drags the box to the top edge: the button follows, and is clamped
    await p.mouse.move(700, 350);
    await p.mouse.down();
    await p.mouse.move(700, 90, { steps: 8 });
    await p.mouse.up();
    await waitFor(async () => (await rect(".ai-floating-button")).y === 16, 3000, "clamped to the top");
    const { x } = await rect(".ai-floating-button");
    assert.equal(x, 800 + 4 + 8);
    await waitFor(() => {
      const holes = h.messages.filter((m) => m.type === "titlebarHoles").at(-1)?.rects ?? [];
      return holes.some(([hx, hy, hw, hh]) => hx === x && hy === 16 && hw === 28 && hh === 28);
    }, 3000, "floating button reported as clickable");
    await p.mouse.click(900, 600);
    ok(await callAsApp(h, "update_elements", { updates: [{ id: "box", x: 200, y: 300 }] }));
  });

  await t.test("nothing selected: the screenshot is what is on screen, also after scrolling and zooming", async () => {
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
    assert.deepEqual(pngSize(sent.screenshot), [1280, 800]);
    assert.equal(await pngPixel(sent.screenshot, 300, 250), "#a5d8ff", "the box where it is on screen");
    assert.equal(await pngPixel(sent.screenshot, 300, 350), "#ffffff", "not where it was before scrolling");
    await answer({ status: "done", message: "It is a blue box." });
    // zoomed in, the picture keeps the detail on screen (not the canvas units)
    ok(await h.call("view", { action: "zoomIn" }));
    ok(await h.call("view", { action: "zoomIn" }));
    await wait(300);
    assert.ok(ok(await h.call("diagnostics")).zoom > 1.1);
    sent = await ask("And now?");
    const [w, h2] = pngSize(sent.screenshot);
    assert.ok(Math.abs(w - 1280) <= 1 && Math.abs(h2 - 800) <= 1, `${w}x${h2}`);
    await answer({ status: "done", message: "Still a blue box." });
    ok(await h.call("view", { action: "actualSize" }));
  });

  await t.test("Cancel while the screenshot is taken: nothing is sent", async () => {
    await p.mouse.click(700, 700);
    await p.click(".ai-button");
    await p.keyboard.type("Never mind");
    const before = sends().length;
    // Enter starts the request; Cancel is pressed before the screenshot is ready
    await p.evaluate(() => {
      const input = document.querySelector(".ai-input input");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await p.evaluate(() => document.querySelector(".ai-pill-cancel").click());
    await waitFor(() => exists(".ai-toast"), 3000, "toast");
    assert.deepEqual(await toast(), { message: "Cancelled. Nothing on the canvas was changed.", action: null });
    assert.equal(sends().length, before, "no aiSend");
    assert.ok(h.messages.filter((m) => m.type === "aiCancel").length >= 2);
  });

  await t.test("a result nobody waits for is ignored", async () => {
    await p.click(".ai-button");
    await p.keyboard.press("Escape");
    ok(await h.call("ai_result", { status: "done", message: "late" }));
    await wait(200);
    assert.equal(await exists(".ai-toast"), false);
  });

  await t.test("offline and no page errors", () => {
    assert.deepEqual(h.external, []);
    assert.deepEqual(h.errors, []);
  });
});

// The AI's draft (draft.ts) and the lock on the handed-over elements (lock.ts). The user's edits are
// real mouse and keyboard input; at 100% zoom with no scroll, screen = canvas coordinates.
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
    if (await exists(".ai-floating-button")) {
      await p.click(".ai-floating-button");
    } else {
      await p.click(".ai-button");
    }
    await p.keyboard.type(request);
    await p.keyboard.press("Enter");
    await waitFor(() => sends().length > before, 5000, `aiSend "${request}"`);
  };
  const answer = async (result) => {
    ok(await h.call("ai_result", result));
    await waitFor(() => exists(".ai-toast"), 3000, "toast");
  };
  const select = async (x, y) => {
    await p.mouse.click(x, y);
    await waitFor(() => exists(".ai-floating-button"), 3000, `selected at ${x},${y}`);
  };
  const drag = async ([x1, y1], [x2, y2]) => {
    await p.mouse.move(x1, y1);
    await p.mouse.down();
    await p.mouse.move(x2, y2, { steps: 8 });
    await p.mouse.up();
  };
  const box = (id, x, y) => ({
    type: "rectangle", id, x, y, width: 100, height: 80, backgroundColor: "#a5d8ff", fillStyle: "solid",
  });

  const boxes = [box("a", 100, 100), box("u", 300, 100), box("c", 500, 100)];
  ok(await callAsApp(h, "add_elements", { zoom_to_fit: false, elements: boxes }));
  await p.mouse.click(900, 600);

  await t.test("the tools refuse to run when no request is open", async () => {
    const res = await h.call("add_elements", { elements: [box("x", 0, 0)] });
    assert.equal(res.ok, false);
    assert.match(res.error, /No AI request is running/);
    assert.equal((await saved()).byId.x, undefined);
  });

  await t.test("during a request the tools change only the draft; done applies it as one undo step, redo too",
    async () => {
    await select(150, 140);
    const before = await saved();
    await ask("Recolour it and add one");
    ok(await h.call("update_elements", { updates: [{ id: "a", backgroundColor: "#ffc9c9" }] }));
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box("n", 100, 300)] }));
    ok(await h.call("delete_elements", { ids: ["c"] }));
    const draft = ok(await h.call("get_scene"));
    assert.deepEqual(draft.elements.map((e) => e.id).sort(), ["a", "n", "u"], "the AI sees its own changes");
    assert.equal((await saved()).json, before.json, "the canvas is unchanged");

    await answer({ status: "done", message: "Done." });
    const after = await saved();
    assert.equal(after.byId.a.backgroundColor, "#ffc9c9");
    assert.ok(after.byId.n && !after.byId.c, "added and deleted");
    ok(await h.call("edit", { action: "undo" }));
    const undone = await saved();
    assert.equal(undone.byId.a.backgroundColor, "#a5d8ff", "one ⌘Z takes out the whole change");
    assert.ok(!undone.byId.n && undone.byId.c);
    ok(await h.call("edit", { action: "redo" }));
    const redone = await saved();
    assert.equal(redone.byId.a.backgroundColor, "#ffc9c9", "redo puts it all back");
    assert.ok(redone.byId.n && !redone.byId.c);
    // back to a, u (and n) for the next tests
    ok(await h.call("edit", { action: "undo" }));
    await p.mouse.click(900, 600);
  });

  await t.test("the Done toast's Undo takes out the whole AI change", async () => {
    await ask("Two boxes");
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box("t1", 100, 300)] }));
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box("t2", 300, 300)] }));
    await answer({ status: "done", message: "Added two boxes." });
    assert.ok((await saved()).byId.t2);
    await p.click(".ai-toast-action");
    await waitFor(async () => !(await saved()).byId.t1, 3000, "both undone");
    assert.equal((await saved()).byId.t2, undefined);
  });

  await t.test("error and cancel throw the draft away: the canvas, its version and the selection are as before",
    async () => {
    for (const result of [{ error: "cancelled" }, { error: "agent_failed", message: "x" }, { error: "busy" }]) {
      await select(350, 140);
      const before = await saved();
      const versionBefore = await version();
      await ask(`try ${result.error}`);
      ok(await h.call("update_elements", { updates: [{ id: "u", backgroundColor: "#ffc9c9" }] }));
      ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box(`n-${result.error}`, 500, 300)] }));
      await answer(result);
      assert.equal((await saved()).json, before.json, `${result.error}: canvas unchanged`);
      assert.equal(await version(), versionBefore, `${result.error}: not even a version bump`);
      assert.equal(await exists(".ai-floating-button"), true, `${result.error}: the selection is back`);
      const late = await h.call("add_elements", { elements: [box("late", 0, 0)] });
      assert.equal(late.ok, false, `${result.error}: a tool call after the result is refused`);
      await p.mouse.click(900, 600);
    }
  });

  await t.test("a user edit during the request survives the apply; on a conflict the user's version wins",
    async () => {
    await select(150, 140);
    await ask("Move them");
    ok(await h.call("update_elements", {
      updates: [{ id: "a", x: 120 }, { id: "u", backgroundColor: "#ffc9c9", y: 120 }],
    }));
    // the user moves u (which the AI also changed) and draws a new box
    await drag([350, 140], [350, 440]);
    await p.keyboard.press("r");
    await drag([600, 500], [660, 560]);
    await p.mouse.click(900, 650);
    const userEdited = await saved();
    await answer({ status: "done", message: "Moved." });
    const after = await saved();
    assert.equal(after.byId.a.x, 120, "the AI's change to a (locked, untouched by the user) landed");
    assert.equal(after.byId.u.y, userEdited.byId.u.y, "u keeps the user's move");
    assert.equal(after.byId.u.backgroundColor, "#a5d8ff", "the AI's change to u is dropped as a whole");
    const drawn = Object.values(after.byId).filter((e) => !["a", "u", "c"].includes(e.id));
    assert.equal(drawn.length, 1, "the user's new box is still there");
    ok(await h.call("edit", { action: "undo" }));
    const undone = await saved();
    assert.equal(undone.byId.a.x, 100, "⌘Z takes out the AI's change");
    assert.equal(undone.byId.u.y, userEdited.byId.u.y, "…and leaves the user's own edits");
    assert.equal(Object.keys(undone.byId).length, 4, "a, u, c and the user's box");
  });

  await t.test("the handed-over elements are locked and drawn as locked while the AI works; never in the saved data",
    async () => {
    await p.mouse.click(900, 650);
    await select(150, 140);
    const versionBefore = await version();
    ok(await h.call("mark_saved"));
    await ask("Lock test");
    assert.equal(await exists(".ai-locked .ai-lock-badge"), true, "outline and lock badge");
    assert.equal(await exists(".App-menu__left .panelColumn"), false, "no properties panel");
    const locked = await p.evaluate(() => document.querySelector(".ai-locked").getBoundingClientRect().toJSON());
    assert.deepEqual([locked.x, locked.y, locked.width, locked.height], [96, 96, 108, 88], "4 px outside the element");
    // nothing about the lock in what is saved, the recovery copy, the version or the dirty flag
    assert.equal((await saved()).json.includes('"locked": true'), false);
    assert.equal(ok(await h.call("get_autosave")).scene.includes('"locked": true'), false);
    assert.equal(await version(), versionBefore, "locking is not a change of the scene");
    assert.equal(ok(await h.call("status")).dirty, false, "the lock doesn't make the note edited");
    assert.equal(ok(await h.call("get_scene")).elements.find((e) => e.id === "a").locked, undefined,
      "the AI's view has no lock");
    // a click, ⌘A and the eraser leave it alone; the rest of the canvas stays editable
    await p.mouse.click(150, 140);
    assert.deepEqual(ok(await h.call("get_scene")).selectedElementIds, []);
    await p.keyboard.press("ControlOrMeta+a");
    assert.ok(!ok(await h.call("get_scene")).selectedElementIds.includes("a"), "⌘A leaves it out");
    await p.keyboard.press("Escape");
    await p.keyboard.press("e");
    await drag([110, 140], [190, 140]);
    await p.keyboard.press("v");
    assert.ok((await saved()).byId.a, "the eraser can't remove it");
    await p.mouse.click(150, 140, { button: "right" });
    await waitFor(() => exists(".context-menu"), 3000, "context menu");
    await p.click('.context-menu [data-testid="deleteSelectedElements"]');
    assert.ok((await saved()).byId.a, "Delete from the context menu can't remove it");
    await p.mouse.click(900, 650, { button: "right" });
    await waitFor(() => exists(".context-menu"), 3000, "context menu");
    await p.click('.context-menu [data-testid="unlockAllElements"]');
    await p.mouse.click(150, 140);
    assert.deepEqual(ok(await h.call("get_scene")).selectedElementIds, [], "Unlock all doesn't free it");
    await answer({ status: "done", message: "Nothing to do." });
  });

  await t.test("Cancel before the request went out also releases the lock and keeps the canvas", async () => {
    await p.mouse.click(900, 650);
    await select(150, 140);
    const before = await saved();
    await p.click(".ai-floating-button");
    await p.keyboard.type("Never mind");
    // Enter starts the request; Cancel is pressed before the screenshot is ready
    await p.evaluate(() => {
      const input = document.querySelector(".ai-input input");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await p.evaluate(() => document.querySelector(".ai-pill-cancel").click());
    await waitFor(() => exists(".ai-toast"), 3000, "toast");
    assert.equal(await exists(".ai-locked"), false);
    assert.equal(await exists(".ai-floating-button"), true, "the selection is back");
    assert.equal((await saved()).json, before.json);
    assert.equal((await h.call("get_scene")).ok, false, "no draft left open");
  });

  await t.test("the user's own ⌘Z on a locked element never brings the lock back later", async () => {
    await p.mouse.click(900, 650);
    await drag([150, 140], [150, 200]);
    await p.mouse.click(900, 650);
    await select(150, 200);
    await ask("undo under the lock");
    for (let i = 0; i < 5 && (await saved()).byId.a.y !== 100; i++) {
      ok(await h.call("edit", { action: "undo" }));
    }
    ok(await h.call("update_elements", { updates: [{ id: "a", backgroundColor: "#b2f2bb" }] }));
    await answer({ status: "done", message: "Green." });
    assert.equal((await saved()).byId.a.backgroundColor, "#a5d8ff", "the user changed it: the AI's change is dropped");
    await p.mouse.click(900, 650);
    await drag([150, 140], [250, 140]);
    for (const action of ["undo", "redo", "undo", "undo", "redo", "redo"]) {
      ok(await h.call("edit", { action }));
      assert.equal(Object.values((await saved()).byId).some((e) => e.locked), false, `after ${action}`);
    }
    ok(await h.call("edit", { action: "undo" }));
    await p.mouse.click(900, 650);
  });

  await t.test("a result in the middle of a drag waits for it: the drag lands whole and keeps its own ⌘Z", async () => {
    await ask("add while dragging");
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box("m", 700, 500)] }));
    const uY = (await saved()).byId.u.y;
    await p.mouse.move(350, uY + 40);
    await p.mouse.down();
    await p.mouse.move(350, uY + 140, { steps: 5 });
    ok(await h.call("ai_result", { status: "done", message: "Added m." }));
    assert.equal(await exists(".ai-pill"), true, "still working until the drag ends");
    await p.mouse.move(350, uY + 190, { steps: 3 });
    await p.mouse.up();
    await waitFor(() => exists(".ai-toast"), 3000, "toast");
    assert.equal((await saved()).byId.u.y, uY + 150, "the whole drag");
    assert.ok((await saved()).byId.m);
    ok(await h.call("edit", { action: "undo" }));
    assert.ok(!(await saved()).byId.m, "⌘Z takes out the AI's change");
    assert.equal((await saved()).byId.u.y, uY + 150, "…not the drag");
    ok(await h.call("edit", { action: "undo" }));
    assert.equal((await saved()).byId.u.y, uY, "the drag is its own step");
  });

  await t.test("the Done toast drops Undo once the user selects something (that is an undo step too)", async () => {
    await p.mouse.click(900, 650);
    await ask("one more");
    ok(await h.call("add_elements", { zoom_to_fit: false, elements: [box("k", 700, 500)] }));
    await answer({ status: "done", message: "Added k." });
    assert.equal(await p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent), "Undo");
    await p.mouse.click(150, 140);
    await waitFor(async () => (await p.evaluate(() => document.querySelector(".ai-toast-action"))) === null, 3000,
      "Undo dropped");
    ok(await h.call("edit", { action: "undo" }));
    ok(await h.call("edit", { action: "undo" }));
    await p.mouse.click(900, 650);
  });

  await t.test("the lock is released on every kind of result", async () => {
    for (const result of [{ status: "done", message: "ok" }, { error: "cancelled" }, { error: "usage_limit" }, null]) {
      await p.mouse.click(900, 650);
      await select(150, 140);
      await ask(`release on ${JSON.stringify(result)}`);
      assert.equal(await exists(".ai-locked"), true);
      await answer(result);
      assert.equal(await exists(".ai-locked"), false, JSON.stringify(result));
      assert.equal((await saved()).byId.a.locked, false, JSON.stringify(result));
      await p.mouse.click(900, 650);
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
  assert.equal(await p.evaluate(() => Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "filter")?.get?.name ?? ""), "get");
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
  assert.deepEqual(pixel.slice(0, 3).map((v) => Math.abs(v - 18) <= 1), [true, true, true], `white became ${pixel}`);
  ok(await callAsApp(h, "add_elements", { elements: [{ type: "rectangle", x: 0, y: 0, width: 100, height: 60 }] }));
  ok(await h.call("set_theme_preference", { preference: "dark" }));
  ok(await h.call("open_export_dialog"));
  await waitFor(() => p.evaluate(() => !!document.querySelector(".ImageExportModal")), 3000, "export dialog");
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
  ok(await callAsApp(h, "add_elements", { elements: [{ type: "rectangle", x: 0, y: 0, width: 200, height: 80, label: { text: "流程" } }] }));
  /** requestAnimationFrame calls during `ms`: 0 means the page lets the Mac idle. */
  const frameRequests = (ms) =>
    p.evaluate((ms) => new Promise((resolve) => {
      const raf = window.requestAnimationFrame;
      let n = 0;
      window.requestAnimationFrame = (cb) => (n++, raf(cb));
      setTimeout(() => {
        window.requestAnimationFrame = raf;
        resolve(n);
      }, ms);
    }), ms);

  await t.test("the page sleeps when nothing moves", async () => {
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(await frameRequests(1000), 0);
  });

  await t.test("the laser pointer still draws its trail, then the page sleeps again", async () => {
    await p.mouse.click(640, 600);
    await p.keyboard.press("k");
    await p.mouse.move(500, 500);
    await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(500 + i * 20, 500 + i * 5);
    const trail = await p.evaluate(() => [...document.querySelectorAll(".excalidraw svg path")].some((e) => (e.getAttribute("d") ?? "").length > 20));
    await p.mouse.up();
    assert.ok(trail, "laser trail drawn");
    await p.keyboard.press("Escape");
    await p.keyboard.press("v");
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await frameRequests(1000), 0);
  });

  await t.test("pinch: one zoom step per frame, sharp again when the fingers rest or lift", async () => {
    await p.mouse.move(640, 400);
    const r = await p.evaluate(async () => {
      const diag = async () => JSON.parse(await window.excalidrawBridge.handle("diagnostics", "")).result;
      const frame = () => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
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
      for (const scale of [1.1, 1.2, 1.3, 1.4, 1.5]) fire("gesturechange", scale); // one frame's worth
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
    assert.ok(Math.abs(r.moving.zoom - r.start * 1.5) < 0.01, `zoom ${r.moving.zoom} from ${r.start}`);
    assert.equal(r.moving.zoomFromCache, true, "cached bitmaps while moving");
    assert.equal(r.resting.zoomFromCache, false, "sharp when the fingers rest");
    assert.ok(Math.abs(r.lifted.zoom - r.start * 1.6) < 0.01, `zoom ${r.lifted.zoom} from ${r.start}`);
    assert.equal(r.lifted.zoomFromCache, false, "sharp when the fingers lift");
  });

  await t.test("recovery copy: after a pause of a few seconds, or right away when the window loses focus", async () => {
    await new Promise((r) => setTimeout(r, 3500)); // let earlier changes be written
    const count = () => h.messages.filter((m) => m.type === "autosave").length;
    const before = count();
    ok(await callAsApp(h, "add_elements", { elements: [{ type: "ellipse", x: 300, y: 0, width: 100, height: 100 }] }));
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(count(), before, "not written during a short pause");
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    await waitFor(() => count() === before + 1, 1000, "autosave on blur");
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(count(), before + 1, "nothing new to write");
  });

  assert.deepEqual(h.errors, []);
});

// WebKit stretches a colour emoji's bitmap when the canvas is scaled (blurry when zoomed in), so
// text with an emoji is drawn at its on-screen size with the scale taken out (canvasEmoji.ts).
test("emoji drawn at their on-screen size", async (t) => {
  const h = await startHarness();
  t.after(() => h.close());
  const r = await h.page.evaluate(() => {
    const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d");
    const pixels = (ctx) => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.join();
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
    return { same: pixels(a) === pixels(b), drawn: pixels(a) !== pixels(canvas(400, 200)), before, after, plain: pixels(c) !== pixels(canvas(400, 200)) };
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
    id: "lib-1", status: "unpublished", created: 1,
    elements: [{ id: "r", type: "rectangle", x: 0, y: 0, width: 40, height: 30, angle: 0, strokeColor: "#1e1e1e",
      backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100,
      groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false,
      boundElements: null, updated: 1, link: null, locked: false }],
  };
  const posted = () => h.messages.filter((m) => m.type === "library").length;
  await new Promise((r) => setTimeout(r, 500));
  const before = posted();
  ok(await h.call("set_library", { items: JSON.stringify([item]) }));
  ok(await h.call("toggle_library"));
  await waitFor(() => h.page.evaluate(() => document.querySelectorAll(".library-unit").length > 0), 5000, "library item shown");
  assert.equal(posted(), before, "not sent back to the app");
  assert.deepEqual(h.errors, []);
});
