// Experiment for part 5: the AI's changes go into a draft and land on the canvas all at once.
// Drives the built page (web/dist) in headless Chromium through the same bridge the Mac app uses;
// the user's edits are real mouse and keyboard input. No app, no model.
//
//   cd web && bun run build && PW_CHROMIUM=<path to Chrome> node ../docs/experiments/draft-apply.mjs
//
// Answers, with what it prints:
//   Q1  tool calls during a request change only the draft, not the canvas;
//   Q2  applying the draft keeps the user's own edits, and what happens on a conflict;
//   Q3  the whole apply is one undo step (and redo), the user's edits keep their own steps;
//   Q4  an image rendered from the draft equals one rendered from the canvas with the same content.
// Plus: the lock is invisible to the saved data, the scene version and the undo history.
import { callInRequest } from "../../web/test/fake-app.mjs";
import { startHarness, waitFor } from "../../web/test/harness.mjs";

const h = await startHarness();
const p = h.page;
const results = [];

function check(label, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}

async function bridge(method, params = {}) {
  const res = await h.call(method, params);
  if (!res.ok) {
    throw new Error(`${method}: ${res.error}`);
  }
  return res.result;
}

/** The real canvas, as autosave writes it: get_scene_json reads the canvas, never the draft. */
async function canvas() {
  const { json } = await bridge("get_scene_json");
  const elements = JSON.parse(json).elements;
  return { json, live: elements.filter((e) => !e.isDeleted), byId: Object.fromEntries(elements.map((e) => [e.id, e])) };
}

/**
 * What the user sees of the canvas: the elements without their bookkeeping (undo / redo bump
 * versions). Excalidraw re-routes bound arrows on redo (half a pixel) and reorders boundElements,
 * so arrow geometry and that order are left out too.
 */
function content(scene) {
  const comparable = scene.live.map(({ version, versionNonce, updated, index, ...rest }) => {
    const boundElements = rest.boundElements?.map((b) => b.id).sort() ?? null;
    if (rest.type === "arrow") {
      const { x, width, height, points, ...arrow } = rest;
      return { ...arrow, boundElements };
    }
    return { ...rest, boundElements };
  });
  return JSON.stringify(comparable);
}

/** Which elements' content differs between two canvas states, and in which fields. */
function diff(a, b) {
  const out = [];
  for (const id of new Set([...Object.keys(a.byId), ...Object.keys(b.byId)])) {
    const [x, y] = [a.byId[id], b.byId[id]];
    if (!x || !y) {
      out.push(`${id} only in ${x ? "first" : "second"}`);
      continue;
    }
    const fields = Object.keys({ ...x, ...y }).filter(
      (k) =>
        !["version", "versionNonce", "updated", "index"].includes(k) &&
        JSON.stringify(x[k]) !== JSON.stringify(y[k]),
    );
    if (fields.length) {
      out.push(`${id}: ${fields.map((k) => `${k} ${JSON.stringify(x[k])} -> ${JSON.stringify(y[k])}`).join(", ")}`);
    }
  }
  return out.join("; ");
}

/** serializeAsJSON leaves deleted elements out. */
const isGone = (element) => !element || element.isDeleted;
const sceneVersion = async () => (await bridge("diagnostics")).sceneVersion;
const sends = () => h.messages.filter((m) => m.type === "aiSend");
const editState = () => h.messages.filter((m) => m.type === "editState").at(-1);
const exists = (selector) => p.evaluate((s) => !!document.querySelector(s), selector);

async function ask(text) {
  const before = sends().length;
  await p.click(".ai-floating-button").catch(() => p.click(".ai-button"));
  await p.keyboard.type(text);
  await p.keyboard.press("Enter");
  await waitFor(() => sends().length > before, 10000, "aiSend");
}

async function drag(from, to) {
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(...to, { steps: 8 });
  await p.mouse.up();
}

const box = (id, x, y, w = 100, hgt = 80, extra = {}) => ({
  type: "rectangle", id, x, y, width: w, height: hgt, backgroundColor: "#a5d8ff", fillStyle: "solid", ...extra,
});

// Setup: five boxes, drawn at 100% zoom with no scroll, so screen = scene coordinates.
//   a: handed to the AI (selected when asking), the AI recolours it
//   u: the user moves it during the request, the AI does not touch it
//   c: the AI recolours and moves it, the user moves it too        -> conflict
//   d: the AI recolours it, the user deletes it                     -> conflict
//   e: the AI deletes it
const setup = await callInRequest(h, "add_elements", {
  zoom_to_fit: false,
  elements: [
    box("a", 100, 100, 200, 100),
    box("u", 400, 100),
    box("c", 600, 100),
    box("d", 800, 100),
    box("e", 100, 400),
  ],
});
if (!setup.ok) {
  throw new Error(setup.error);
}
await bridge("mark_saved");
const undosBefore = editState()?.canUndo;

console.log("\n== Request 1: tools during the request, the user edits meanwhile");
await p.mouse.click(200, 150);
await waitFor(() => exists(".ai-floating-button"), 3000, "a selected");
const versionBefore = await sceneVersion();
const before = await canvas();
await ask("Recolour the selection, add a box and a diagram");
check("the lock is drawn (.ai-locked) and the selection is gone",
  (await exists(".ai-locked")) && !(await exists(".ai-floating-button")));
check("locking does not change the scene version (no dirty, no autosave, no undo step)",
  (await sceneVersion()) === versionBefore);
check("the lock is not in the saved data", !(await canvas()).json.includes('"locked": true'));

// The AI's tools
const draftScene = await bridge("get_scene");
check("get_scene reads the draft: 5 elements",
  draftScene.elementCount === 5, `elementCount ${draftScene.elementCount}`);
check("the draft holds the elements unlocked", draftScene.elements.every((e) => !e.locked));
await bridge("add_elements", { zoom_to_fit: false, elements: [box("n1", 100, 600)] });
await bridge("update_elements", {
  updates: [
    { id: "a", backgroundColor: "#ffc9c9" },
    { id: "c", backgroundColor: "#ffc9c9", x: 650 },
    { id: "d", backgroundColor: "#ffc9c9" },
  ],
});
await bridge("delete_elements", { ids: ["e"] });
const mermaid = await bridge("add_mermaid", { definition: "flowchart LR\n  P --> Q", zoom_to_fit: false });
const draftNow = await bridge("get_scene");
check("get_scene sees the AI's own changes",
  draftNow.elements.some((e) => e.id === "n1") && !draftNow.elements.some((e) => e.id === "e"));
const during = await canvas();
check(
  "Q1: the canvas is unchanged while the tools ran (same saved JSON, same scene version)",
  during.json === before.json && (await sceneVersion()) === versionBefore,
);
check("Q1: no n1, no mermaid, e not deleted, a not recoloured on the canvas",
  isGone(during.byId.n1) && mermaid.created.every((m) => isGone(during.byId[m.id])) && !isGone(during.byId.e) &&
  during.byId.a.backgroundColor === "#a5d8ff");

// Lock against the user: click, ⌘A, box selection never pick up `a`
await p.mouse.click(200, 150);
const afterClick = (await bridge("get_scene")).selectedElementIds;
await p.keyboard.press("Meta+a");
const afterSelectAll = (await bridge("get_scene")).selectedElementIds;
await p.keyboard.press("Escape");
await drag([60, 60], [340, 240]);
const afterBox = (await bridge("get_scene")).selectedElementIds;
await p.mouse.click(1100, 700);
check("lock: a click on `a` does not select it", !afterClick.includes("a"), JSON.stringify(afterClick));
check("lock: ⌘A leaves `a` out",
  !afterSelectAll.includes("a") && afterSelectAll.length > 0, JSON.stringify(afterSelectAll));
check("lock: box selection around `a` leaves it out", !afterBox.includes("a"), JSON.stringify(afterBox));

// The user's own edits: move u, move c, delete d
const asksBefore = h.messages.filter((m) => m.type === "autosave").length;
await drag([450, 140], [450, 300]);
await drag([650, 140], [650, 300]);
await p.mouse.click(850, 140);
await p.keyboard.press("Delete");
await p.mouse.click(1100, 700);
const userEdited = await canvas();
check("the user's edits reached the canvas",
  userEdited.byId.u.y > 200 && userEdited.byId.c.y > 200 && isGone(userEdited.byId.d));
// The page asks the shell to save ("autosave", 2 s after the edits); the shell writes what
// get_scene_json gives
await waitFor(() => h.messages.filter((m) => m.type === "autosave").length > asksBefore, 8000, "autosave");
const written = await canvas();
check("the lock is not in what autosave writes during the request",
  written.byId.u.y > 200 && !written.json.includes('"locked": true'));

console.log("\n== Done: the draft is applied");
await bridge("ai_result", { status: "done", message: "Recoloured, added a box and a diagram." });
const applied = await canvas();
const mermaidIds = mermaid.created.map((m) => m.id);
check("the AI's changes landed: n1, mermaid, a recoloured, e deleted",
  !isGone(applied.byId.n1) && mermaidIds.every((id) => !isGone(applied.byId[id])) &&
  applied.byId.a.backgroundColor === "#ffc9c9" && isGone(applied.byId.e));
check("Q2: the user's edit to an element the AI did not touch survives (u moved)", applied.byId.u.y > 200);
check("Q2 conflict: c keeps the user's move; the AI's recolour + move of c is dropped",
  applied.byId.c.y > 200 && applied.byId.c.x === userEdited.byId.c.x && applied.byId.c.backgroundColor === "#a5d8ff");
check("Q2 conflict: d stays deleted (the AI's recolour of d is dropped)", isGone(applied.byId.d));
check("no element is left locked", Object.values(applied.byId).every((e) => !e.locked));
check("the toast offers Undo",
  (await p.evaluate(() => document.querySelector(".ai-toast-action")?.textContent)) === "Undo");

console.log("\n== Q3: undo / redo");
await bridge("edit", { action: "undo" });
const undone = await canvas();
check("Q3: one ⌘Z removes the whole AI change (n1, mermaid gone, a back, e back)",
  isGone(undone.byId.n1) && mermaidIds.every((id) => isGone(undone.byId[id])) &&
  undone.byId.a.backgroundColor === "#a5d8ff" && !isGone(undone.byId.e));
check("Q3: …and leaves the user's edits (u and c moved, d deleted)",
  undone.byId.u.y > 200 && undone.byId.c.y > 200 && isGone(undone.byId.d));
check("Q3: nothing locked after undo", Object.values(undone.byId).every((e) => !e.locked));
await bridge("edit", { action: "redo" });
const redone = await canvas();
check("Q3: redo puts the whole AI change back", content(redone) === content(applied), diff(applied, redone));
check("Q3: nothing locked after redo", Object.values(redone.byId).every((e) => !e.locked));
// Further ⌘Z walk back through the user's own steps (Excalidraw also records selection changes as
// steps), one at a time, without the AI's change coming back.
const trace = [];
let steps = 0;
let state = redone;
while (steps < 12 && !(state.byId.u.y === 100 && state.byId.c.y === 100 && !isGone(state.byId.d))) {
  await bridge("edit", { action: "undo" });
  steps += 1;
  state = await canvas();
  const ai = isGone(state.byId.n1) ? "AI out" : "AI in";
  trace.push(`${ai} u.y=${state.byId.u.y} c.y=${state.byId.c.y} d=${isGone(state.byId.d) ? "deleted" : "back"}`);
}
console.log(`      after redo, ⌘Z by ⌘Z:\n        ${trace.join("\n        ")}`);
check("Q3: the first ⌘Z after redo takes out the AI's change again",
  trace[0]?.startsWith("AI out") && trace[0].includes("d=deleted"));
const stepOf = (text) => trace.findIndex((t) => t.includes(text));
check("Q3: the user's delete and each move come undone at their own ⌘Z; the AI's change stays out",
  trace.every((t) => t.startsWith("AI out")) &&
    new Set([stepOf("d=back"), stepOf("c.y=100"), stepOf("u.y=100")]).size === 3);
for (let i = 0; i < steps; i++) {
  await bridge("edit", { action: "redo" });
}
check(`Q3: redo ×${steps} is back to the applied state`, content(await canvas()) === content(applied));
console.log(`      (undo was ${undosBefore ? "" : "not "}available before the request)`);

console.log("\n== Q4: draft render vs canvas render");
await p.mouse.click(1100, 700);
await ask("Add a box");
const green = box("n2", 400, 600, 100, 80, { backgroundColor: "#b2f2bb" });
await bridge("add_elements", { zoom_to_fit: false, elements: [green] });
const fromDraft = await bridge("export_image", { format: "png", scale: 1 });
const svgFromDraft = await bridge("export_image", { format: "svg" });
await bridge("ai_result", { status: "done", message: "Added." });
// A new request's draft starts as the canvas's own element objects: it renders what the canvas holds.
await ask("Look");
const fromCanvas = await bridge("export_image", { format: "png", scale: 1 });
const svgFromCanvas = await bridge("export_image", { format: "svg" });
await bridge("ai_result", { status: "done", message: "Looked." });
check("Q4: PNG rendered from the draft == PNG rendered after it landed (byte for byte)",
  fromDraft.base64 === fromCanvas.base64,
  `${fromDraft.width}x${fromDraft.height} vs ${fromCanvas.width}x${fromCanvas.height}`);
check("Q4: same for SVG", svgFromDraft.text === svgFromCanvas.text);
check("a text-only answer offers no Undo",
  (await p.evaluate(() => document.querySelector(".ai-toast-action"))) === null);

console.log("\n== Cancel and errors throw the draft away");
await p.mouse.click(450, 340);
await waitFor(() => exists(".ai-floating-button"), 3000, "u selected");
const beforeCancel = await canvas();
const versionBeforeCancel = await sceneVersion();
await ask("Change it");
await bridge("add_elements", { zoom_to_fit: false, elements: [box("n3", 700, 600)] });
await bridge("update_elements", { updates: [{ id: "u", backgroundColor: "#ffc9c9" }] });
await bridge("ai_result", { error: "cancelled" });
const afterCancel = await canvas();
check("cancel: the canvas is exactly as before (saved JSON and scene version)",
  afterCancel.json === beforeCancel.json && (await sceneVersion()) === versionBeforeCancel);
check("cancel: the selection is back (floating AI button shown)", await exists(".ai-floating-button"));
const late = await h.call("add_elements", { elements: [box("late", 0, 0)] });
check("a tool call after the result is refused", !late.ok && /No AI request is running/.test(late.error), late.error);
check("cancel: the canvas is still unchanged after the late call", (await canvas()).json === beforeCancel.json);

console.log("\n== Ways around the lock (Excalidraw's own context menu)");
await ask("Try to unlock");
const menuOnLocked = async () => {
  await p.mouse.click(450, 340, { button: "right" });
  await waitFor(() => exists(".context-menu"), 3000, "context menu");
  return p.evaluate(() => [...document.querySelectorAll(".context-menu [data-testid]")].map((e) => e.dataset.testid));
};
const items = await menuOnLocked();
console.log(`      right-click on the locked element: ${items.join(", ")}`);
if (items.includes("deleteSelectedElements")) {
  await p.click('.context-menu [data-testid="deleteSelectedElements"]');
  const uAfter = (await canvas()).byId.u;
  check("the menu's Delete on the locked element deletes nothing", !isGone(uAfter));
}
await p.keyboard.press("Escape");
await p.mouse.click(1100, 700, { button: "right" });
await waitFor(() => exists(".context-menu"), 3000, "context menu");
const canvasItems = await p.evaluate(() =>
  [...document.querySelectorAll(".context-menu [data-testid]")].map((e) => e.dataset.testid));
console.log(`      right-click on empty canvas: ${canvasItems.join(", ")}`);
if (canvasItems.includes("unlockAllElements")) {
  await p.click('.context-menu [data-testid="unlockAllElements"]');
}
await p.keyboard.press("Escape");
await p.mouse.click(450, 340);
const stillLocked = !(await bridge("get_scene")).selectedElementIds.includes("u");
check("after Unlock / Unlock all from the menu the element is locked again (a click does not select it)", stillLocked);
await bridge("ai_result", { error: "agent_failed", message: "x" });
const afterFailed = await canvas();
check("failed: nothing locked, canvas unchanged except what the menu did",
  Object.values(afterFailed.byId).every((e) => !e.locked));
check("the menu attempts left the canvas content as before", content(afterFailed) === content(beforeCancel));
console.log(`      saved JSON byte-equal too: ${afterFailed.json === beforeCancel.json}`);

check("no page errors", h.errors.length === 0, h.errors.join(" | "));
await h.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
