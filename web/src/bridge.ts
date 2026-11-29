// window.excalidrawBridge: the operations the Mac app (and through it the MCP
// server) can run on the canvas. Every call takes and returns JSON strings:
//   handle("add_elements", '{"elements":[...]}') -> '{"ok":true,"result":{...}}'
//                                                 or '{"ok":false,"error":"..."}'
// The AI's canvas tools (get_scene, add_elements, add_mermaid, update_elements, delete_elements,
// export_image) work on the running request's draft (draft.ts), never on the canvas itself; the
// draft lands on the canvas as one undo step when the request is done.

import {
    CaptureUpdateAction,
    convertToExcalidrawElements,
    exportToBlob,
    exportToSvg,
    FONT_FAMILY,
    getCommonBounds,
    getSceneVersion,
    loadFromBlob,
    newElementWith,
    restoreAppState,
    restoreElements,
    serializeAsJSON,
} from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { type Draft, discardDrafts, noteDraftChange, requireDraft } from "./draft";
import { clipboardWithoutRequestLock, forgetRequestLock, withoutRequestLock } from "./lock";
import { postNative } from "./native";
import {
    CANCEL_AI_REQUEST_EVENT,
    closePanel,
    isPanelOpen,
    openSettings,
    TOGGLE_AI_INPUT_EVENT,
} from "./panels";

type Api = ExcalidrawImperativeAPI;
// biome-ignore lint/suspicious/noExplicitAny: elements are handled structurally; updateScene validates them
type El = any;
// biome-ignore lint/suspicious/noExplicitAny: a tool call's JSON params, each op checks the fields it reads
type Params = Record<string, any>;

// ---------------------------------------------------------------------------
// Document state (saved vs. dirty), shared with App.tsx

export const doc = {
    /** sceneKey of what the note's file holds (at the last open or save); null until the first onChange. */
    savedKey: null as string | null,
    dirty: false,
    /** Counts the drawings loaded, so that a save which ends after the next one loaded says nothing about it. */
    generation: 0,
};

export function setDirty(value: boolean) {
    if (doc.dirty !== value) {
        doc.dirty = value;
        postNative({ type: "dirty", value });
        window.dispatchEvent(new CustomEvent("dirty", { detail: value }));
    }
}

/** `key`: what was saved (get_scene_json gave it); edits made since then keep the note edited. */
function markSaved(api: Api, key = sceneKey(api)) {
    // The save of a drawing that another one has replaced meanwhile
    if (!key.startsWith(`${doc.generation}|`)) {
        return;
    }

    doc.savedKey = key;
    setDirty(sceneKey(api) !== key);
    // Edits made while the shell wrote the file are saved after the next pause
    unsavedSince = undefined;
    scheduleAutosave();
}

/**
 * The drawing just loaded (or emptied) is what the file holds. `appState` is the one it was
 * restored with: in this same task getAppState() still gives the previous drawing's (React applies
 * the new one later), so a key built from it would mark the note edited and save it again.
 */
function markLoaded(api: Api, appState: FileAppState) {
    doc.savedKey = sceneKey(api, appState);
    setDirty(false);
    unsavedSince = undefined;
    scheduleAutosave();
}

// ---------------------------------------------------------------------------
// Autosave: the shell writes the note's drawing once editing pauses

/** The parts of appState the note's file keeps that sceneKey looks at. */
type FileAppState = Pick<
    AppState,
    "viewBackgroundColor" | "gridModeEnabled" | "gridSize" | "gridStep"
>;

/**
 * What tells that the note's file is behind: the elements, the images and the parts of appState
 * the file keeps (Excalidraw's export keys). Not the theme, scrolling or the selection, which the
 * file does not hold, so they never write it.
 */
function sceneKey(api: Api, s: FileAppState = api.getAppState()) {
    return [
        doc.generation,
        getSceneVersion(api.getSceneElementsIncludingDeleted()),
        Object.keys(api.getFiles()).length,
        s.viewBackgroundColor,
        s.gridModeEnabled,
        s.gridSize,
        s.gridStep,
    ].join("|");
}

/**
 * "autosave" goes to the shell once the drawing has not changed for 2 s (each save serializes the
 * whole drawing, so not at every stroke); the shell answers with get_scene_json, writes the file
 * and calls mark_saved. Switching notes, closing, quitting and sleep save at once (the shell).
 * Someone who keeps editing without such a pause is saved anyway once the first unsaved change is
 * 30 s old, so a crash loses at most about that much.
 */
const AUTOSAVE_DELAY = 2000;
const AUTOSAVE_MAX_WAIT = 30_000;

let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
let lastChangeKey = "";
/** When the oldest change not yet asked to be saved was made; undefined while there is none. */
let unsavedSince: number | undefined;

/**
 * Every onChange: "— Edited" while the file is behind, and the save once editing pauses.
 * `sessionDirty`: the drawing the page started with is not what the file holds.
 */
export function noteSceneChange(api: Api, sessionDirty: boolean) {
    const key = sceneKey(api);
    doc.savedKey ??= sessionDirty ? "" : key;
    setDirty(key !== doc.savedKey);
    // Scrolling, zooming and selecting are no edit: the pause goes on
    if (key === lastChangeKey) {
        return;
    }

    lastChangeKey = key;
    scheduleAutosave();
}

function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = undefined;
    if (!doc.dirty) {
        unsavedSince = undefined;
        return;
    }

    unsavedSince ??= Date.now();
    // Edits that go on without a pause: ask now instead of waiting for one
    if (Date.now() - unsavedSince >= AUTOSAVE_MAX_WAIT) {
        askForSave();
        return;
    }

    autosaveTimer = setTimeout(askForSave, AUTOSAVE_DELAY);
}

function askForSave() {
    autosaveTimer = undefined;
    // The next 30 s count from this ask, not from the change that has just been asked for
    unsavedSince = Date.now();
    postNative({ type: "autosave" });
}

/**
 * The library is shared by all windows: a change here goes to the app, which passes it on to
 * the other windows (set_library). What came from the app isn't sent back to it. Excalidraw
 * stamps items with a new version and time whenever it loads them, so libraries are compared by
 * what the user can change: the items, their names and status, the shapes in them.
 */
let lastLibrary: string | null = null;

type LibraryItem = { id?: string; status?: string; name?: string; elements?: { id?: string }[] };
const libraryKey = (items: readonly unknown[]) =>
    JSON.stringify(
        (items as LibraryItem[]).map((i) => [
            i.id,
            i.status,
            i.name ?? null,
            (i.elements ?? []).map((e) => e.id),
        ]),
    );

export function saveLibrary(items: readonly unknown[]) {
    const key = libraryKey(items);
    if (key === lastLibrary) {
        return;
    }
    lastLibrary = key;
    // "Add to library" on a frame copies its children, a locked one with the request's lock.
    // ponytail: only the saved library is cleaned; the page's own copy keeps the lock until reload.
    const saved = (items as LibraryItem[]).map((item) => {
        return item.elements ? { ...item, elements: withoutRequestLock(item.elements) } : item;
    });
    postNative({ type: "library", items: JSON.stringify(saved) });
}

function setLibrary(api: Api, p: Params) {
    const items = JSON.parse(p.items);
    if (!Array.isArray(items)) {
        throw new Error("`items` must be a JSON array");
    }
    lastLibrary = libraryKey(items);
    api.updateLibrary({ libraryItems: items, merge: false });
    return {};
}

// ---------------------------------------------------------------------------
// Helpers

const r1 = (n: number) => Math.round(n * 10) / 10;
const BINDABLE = new Set([
    "rectangle",
    "ellipse",
    "diamond",
    "text",
    "image",
    "frame",
    "magicframe",
    "embeddable",
    "iframe",
]);
const ARROW_GAP = 6;
/** The elements Excalidraw lets hold a label (its isTextBindableContainer). */
const LABEL_CONTAINERS = new Set(["rectangle", "ellipse", "diamond", "arrow"]);
const FRAMES = new Set(["frame", "magicframe"]);
/** Excalidraw's own space between a label and its shape's outline (BOUND_TEXT_PADDING). */
const BOUND_TEXT_PADDING = 5;
/** Space between a frame and its children when its size is worked out from them, as Excalidraw does. */
const FRAME_PADDING = 10;
/** The style a label can have of its own; update_elements takes these in `label`. */
const LABEL_STYLE = [
    "fontSize",
    "fontFamily",
    "strokeColor",
    "opacity",
    "textAlign",
    "verticalAlign",
];
/** get_scene lists positions and sizes to 0.1 px and angles to 1e-4 rad: less is no change. */
const LISTING_PRECISION = 0.05;
const ANGLE_PRECISION = 5e-5;

// What add_elements makes when a field is left out (Excalidraw's newElement and
// convertToExcalidrawElements, 0.18.1). get_scene lists only the fields that differ, so its output
// stays small and still means the same when given back to add_elements.
// ponytail: fontFamily 1 (Virgil, from old drawings) is listed as 1, which add_elements reads as
// Excalifont; there is no way to ask add_elements for Virgil.
const STYLE_DEFAULTS: Params = {
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    roundness: null,
};
const TEXT_DEFAULTS: Params = {
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    textAlign: "left",
    verticalAlign: "top",
};
/** A label's strokeColor and opacity default to its shape's, so those are added per shape. */
const LABEL_DEFAULTS: Params = {
    ...TEXT_DEFAULTS,
    textAlign: "center",
    verticalAlign: "middle",
};
const ARROW_DEFAULTS: Params = {
    startArrowhead: null,
    endArrowhead: "arrow",
};

function randomId() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let id = "";
    for (let i = 0; i < 20; i++) {
        id += chars[Math.floor(Math.random() * chars.length)];
    }
    return id;
}

function commit(api: Api, elements: El[]) {
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

function liveElements(api: Api): El[] {
    return api.getSceneElements() as El[];
}

function draftElements(draft: Draft): El[] {
    return draft.elements.filter((e) => !e.isDeleted);
}

function boundTextOf(el: El, byId: Map<string, El>): El | undefined {
    const ref = el.boundElements?.find((b: El) => b.type === "text");
    const t = ref && byId.get(ref.id);
    return t && !t.isDeleted ? t : undefined;
}

/** Refuses a shape's label as an element of its own: arrows and frames take its shape instead. */
function refuseLabel(e: El | undefined, byId: Map<string, El>) {
    const container = e?.type === "text" && e.containerId ? byId.get(e.containerId) : undefined;
    if (container && !container.isDeleted) {
        throw new Error(`"${e.id}" is the label of "${container.id}"; use "${container.id}"`);
    }
}

/** Whether `given` is `current` as get_scene lists it (to 0.1 px): a number, or arrays of them. */
function listsAs(given: unknown, current: unknown): boolean {
    if (typeof given === "number" && typeof current === "number") {
        return Math.abs(given - current) < LISTING_PRECISION;
    }
    if (Array.isArray(given) && Array.isArray(current) && given.length === current.length) {
        return given.every((value, i) => listsAs(value, current[i]));
    }
    return false;
}

function center(e: El): [number, number] {
    return [e.x + e.width / 2, e.y + e.height / 2];
}

/** Point just outside `e`'s outline on the line from its centre towards (tx, ty). */
function edgePoint(e: El, tx: number, ty: number, gap: number): [number, number] {
    const [cx, cy] = center(e);
    const dx = tx - cx;
    const dy = ty - cy;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const hw = Math.max(e.width / 2, 1);
    const hh = Math.max(e.height / 2, 1);
    let t: number;
    if (e.type === "ellipse") {
        t = 1 / Math.sqrt((ux / hw) ** 2 + (uy / hh) ** 2);
    } else if (e.type === "diamond") {
        t = 1 / (Math.abs(ux) / hw + Math.abs(uy) / hh);
    } else {
        t = Math.min(ux ? hw / Math.abs(ux) : Infinity, uy ? hh / Math.abs(uy) : Infinity);
    }
    return [cx + ux * (t + gap), cy + uy * (t + gap)];
}

/** Straight arrow geometry from the outline of `a` to the outline of `b`. */
function route(a: El, b: El) {
    const [ax, ay] = center(a);
    const [bx, by] = center(b);
    const s = edgePoint(a, bx, by, ARROW_GAP);
    const e = edgePoint(b, ax, ay, ARROW_GAP);
    const dx = e[0] - s[0];
    const dy = e[1] - s[1];
    return {
        x: s[0],
        y: s[1],
        points: [
            [0, 0],
            [dx, dy],
        ],
        width: Math.abs(dx),
        height: Math.abs(dy),
    };
}

/** `arrow`'s geometry with one end moved onto the outline of `target`, facing the point next to it. */
function moveEndOnto(arrow: El, end: "start" | "end", target: El) {
    const absolute = arrow.points.map((p: number[]) => [arrow.x + p[0], arrow.y + p[1]]);
    const last = absolute.length - 1;
    const index = end === "start" ? 0 : last;
    const [nextX, nextY] = absolute[end === "start" ? 1 : last - 1];
    absolute[index] = edgePoint(target, nextX, nextY, ARROW_GAP);

    const [x, y] = absolute[0];
    const points = absolute.map((p: number[]) => [p[0] - x, p[1] - y]);
    return { x, y, points, ...sizeFromPoints(points) };
}

function sizeFromPoints(points: number[][]) {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Where a label sits on an arrow: its middle point / middle of its middle segment. */
function linearMidpoint(a: El): [number, number] {
    const p = a.points as number[][];
    if (p.length % 2 === 1) {
        const m = p[(p.length - 1) / 2];
        return [a.x + m[0], a.y + m[1]];
    }
    const m1 = p[p.length / 2 - 1];
    const m2 = p[p.length / 2];
    return [a.x + (m1[0] + m2[0]) / 2, a.y + (m1[1] + m2[1]) / 2];
}

/** Re-centre a label inside its (possibly moved/resized) container; grows shapes that became too small. */
function layoutBoundText(text: El, container: El): { text: El; container: El } {
    if (container.type === "arrow" || container.type === "line") {
        const [mx, my] = linearMidpoint(container);
        return { text: { ...text, x: mx - text.width / 2, y: my - text.height / 2 }, container };
    }
    let factor = 1;
    if (container.type === "ellipse") {
        factor = Math.SQRT2;
    } else if (container.type === "diamond") {
        factor = 2;
    }
    const needed = text.height * factor + 10;
    if (container.height < needed) {
        container = { ...container, height: needed };
    }

    // Placed as Excalidraw's computeBoundTextPosition places it: in the box its getContainerCoords,
    // getBoundTextMaxWidth and getBoundTextMaxHeight give (smaller in round and pointed shapes).
    const { width, height } = container;
    let left = container.x + BOUND_TEXT_PADDING;
    let top = container.y + BOUND_TEXT_PADDING;
    let boxWidth = width - 2 * BOUND_TEXT_PADDING;
    let boxHeight = height - 2 * BOUND_TEXT_PADDING;
    if (container.type === "ellipse") {
        left += (width / 2) * (1 - Math.SQRT1_2);
        top += (height / 2) * (1 - Math.SQRT1_2);
        boxWidth = Math.round((width / 2) * Math.SQRT2) - 2 * BOUND_TEXT_PADDING;
        boxHeight = Math.round((height / 2) * Math.SQRT2) - 2 * BOUND_TEXT_PADDING;
    }
    if (container.type === "diamond") {
        left += width / 4;
        top += height / 4;
        boxWidth = Math.round(width / 2) - 2 * BOUND_TEXT_PADDING;
        boxHeight = Math.round(height / 2) - 2 * BOUND_TEXT_PADDING;
    }
    let x = left + (boxWidth - text.width) / 2;
    let y = top + (boxHeight - text.height) / 2;
    if (text.textAlign === "left") {
        x = left;
    }
    if (text.textAlign === "right") {
        x = left + boxWidth - text.width;
    }
    if (text.verticalAlign === "top") {
        y = top;
    }
    if (text.verticalAlign === "bottom") {
        y = top + boxHeight - text.height;
    }
    return { text: { ...text, x, y }, container };
}

/** `e`'s fields whose value is not the one in `defaults`. */
function differing(e: El, defaults: Params): Params {
    const fields: Params = {};
    for (const [key, value] of Object.entries(defaults)) {
        // JSON: roundness is an object
        if (JSON.stringify(e[key]) !== JSON.stringify(value)) {
            fields[key] = e[key];
        }
    }
    return fields;
}

/** An element as get_scene and the tools' results list it: in the form add_elements takes. */
function summarize(e: El, byId: Map<string, El>) {
    const s: Params = {
        id: e.id,
        type: e.type,
        x: r1(e.x),
        y: r1(e.y),
        width: r1(e.width),
        height: r1(e.height),
    };
    // Radians: to one decimal would be up to 3° off, and given back it would turn the element
    if (e.angle) {
        s.angle = Math.round(e.angle * 1e4) / 1e4;
    }
    Object.assign(s, differing(e, STYLE_DEFAULTS));
    if (e.type === "text") {
        s.text = e.originalText ?? e.text;
        Object.assign(s, differing(e, TEXT_DEFAULTS));
    }
    const label = boundTextOf(e, byId);
    if (label) {
        const labelDefaults = { ...LABEL_DEFAULTS, strokeColor: e.strokeColor, opacity: e.opacity };
        s.label = {
            id: label.id,
            text: label.originalText ?? label.text,
            ...differing(label, labelDefaults),
        };
    }
    if (e.type === "arrow" || e.type === "line") {
        s.points = e.points.map((p: number[]) => [r1(p[0]), r1(p[1])]);
        if (e.startBinding) {
            s.start = { id: e.startBinding.elementId };
        }
        if (e.endBinding) {
            s.end = { id: e.endBinding.elementId };
        }
        if (e.type === "arrow") {
            Object.assign(s, differing(e, ARROW_DEFAULTS));
        }
    }
    const arrows = e.boundElements?.filter((b: El) => b.type === "arrow").map((b: El) => b.id);
    if (arrows?.length) {
        s.arrowIds = arrows;
    }
    if (e.groupIds?.length) {
        s.groupIds = e.groupIds;
    }
    if (e.frameId) {
        s.frameId = e.frameId;
    }
    if (e.type === "frame" || e.type === "magicframe") {
        s.name = e.name;
    }
    if (e.type === "image") {
        s.fileId = e.fileId;
    }
    if (e.link) {
        s.link = e.link;
    }
    if (e.locked) {
        s.locked = true;
    }
    return s;
}

function sceneBounds(elements: El[]) {
    if (!elements.length) {
        return null;
    }
    const [minX, minY, maxX, maxY] = getCommonBounds(elements);
    return { x: r1(minX), y: r1(minY), width: r1(maxX - minX), height: r1(maxY - minY) };
}

function createdSummary(elements: El[]) {
    const byId = new Map(elements.map((e) => [e.id, e]));
    return elements
        .filter((e) => !(e.type === "text" && e.containerId && byId.has(e.containerId)))
        .map((e) => summarize(e, byId));
}

function zoomToFit(api: Api, target?: El[]) {
    api.scrollToContent(target?.length ? target : undefined, {
        fitToContent: true,
        animate: false,
    });
}

export function bytesToBase64(bytes: Uint8Array) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
}

// ---------------------------------------------------------------------------
// Operations

function getScene(api: Api, p: Params) {
    const live = draftElements(requireDraft());
    const byId = new Map(live.map((e) => [e.id, e]));
    const appState = api.getAppState();
    const elements = live
        .filter((e) => !(e.type === "text" && e.containerId && byId.has(e.containerId)))
        .map((e) => summarize(e, byId));
    return {
        elementCount: elements.length,
        bounds: sceneBounds(live),
        selectedElementIds: Object.keys(appState.selectedElementIds).filter(
            (k) => appState.selectedElementIds[k],
        ),
        viewBackgroundColor: appState.viewBackgroundColor,
        theme: appState.theme,
        ...(p.include_elements === false ? {} : { elements }),
    };
}

function isReference(end: El) {
    return end && typeof end === "object" && typeof end.id === "string" && end.type === undefined;
}

/** "1 = hand-drawn" means Excalifont, not the old Virgil: Excalifont falls back to a hand-drawn
 * Chinese/Japanese font (Xiaolai), Virgil falls back to the system sans-serif. */
function handDrawnFont(fontFamily: unknown) {
    return fontFamily === 1 ? FONT_FAMILY.Excalifont : fontFamily;
}

/** Excalidraw's font names by id, e.g. 3 -> "Cascadia". */
const FONT_NAMES = new Map<unknown, string>(
    Object.entries(FONT_FAMILY).map(([name, id]) => [id, name]),
);
/** How long loadFonts waits for the fonts before measuring anyway. */
const FONT_LOAD_TIMEOUT_MS = 3000;

/**
 * Loads the fonts these texts are drawn in, for their characters. Excalidraw measures a text in
 * whatever font is loaded at that moment, and loads a font only once the canvas draws with it: a
 * text in a font not loaded yet, or with characters outside its loaded subsets (CJK), is measured in
 * a fallback and comes out too narrow. `fontFamily` undefined is Excalidraw's default font.
 * ponytail: a tool call waiting here could be overtaken by a later one sent before it answered;
 * assumes the agent sends the tools that write (not read-only) one at a time, as add_mermaid
 * already did (not verified in the SDK). Upgrade: run the draft-writing ops in one chain.
 */
async function loadFonts(texts: { fontFamily?: unknown; text?: unknown }[]) {
    // One load per font, for all the characters drawn in it
    const charsByFont = new Map<string, Set<string>>();
    for (const { fontFamily = FONT_FAMILY.Excalifont, text } of texts) {
        const name = FONT_NAMES.get(fontFamily);
        if (!name || typeof text !== "string" || !text) {
            continue;
        }

        // The fallbacks Excalidraw draws with (getFontFamilyFallbacks): the hand-drawn font's Chinese
        // and Japanese characters are in Xiaolai.
        const fallbacks =
            fontFamily === FONT_FAMILY.Excalifont
                ? 'Xiaolai, "Segoe UI Emoji"'
                : '"Segoe UI Emoji"';
        const font = `16px "${name}", ${fallbacks}`;
        const chars = charsByFont.get(font) ?? new Set<string>();
        for (const char of text) {
            chars.add(char);
        }
        charsByFont.set(font, chars);
    }

    const loads = [...charsByFont].map(([font, chars]) =>
        document.fonts.load(font, [...chars].join("")).catch((e) => {
            // Drawn in a fallback then, as before; a font file missing must not stop the drawing.
            console.error(`font ${font} did not load`, e);
        }),
    );
    // ponytail: a font that takes longer than this (a request that never answers) is given up on
    // and the text measured in a fallback, as before this wait existed. Upgrade: remeasure the
    // texts once it loads.
    const givenUp = new Promise((resolve) => setTimeout(resolve, FONT_LOAD_TIMEOUT_MS));
    await Promise.race([Promise.all(loads), givenUp]);
}

/** The texts of these skeletons, their labels and inline arrow ends, in the font each is converted in. */
function skeletonTexts(skeletons: El[]) {
    const texts: { fontFamily?: unknown; text?: unknown }[] = [];
    for (const s of skeletons) {
        for (const t of [s, s?.label, s?.start, s?.end]) {
            if (t && typeof t === "object") {
                texts.push({ fontFamily: handDrawnFont(t.fontFamily), text: t.text });
            }
        }
    }
    return texts;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: checks and converts skeletons top to bottom
async function addElements(_api: Api, p: Params) {
    const skeletons: El[] = p.elements;
    if (!Array.isArray(skeletons) || skeletons.length === 0) {
        throw new Error("`elements` must be a non-empty array");
    }
    const draft = requireDraft();
    await loadFonts(skeletonTexts(skeletons));
    const sceneAll = draft.elements;
    const live = new Map(draftElements(draft).map((e) => [e.id, e]));
    const usedIds = new Set(sceneAll.map((e) => e.id));
    const frames: { id: string; skeleton: El; children: unknown[] }[] = [];
    for (const s of skeletons) {
        if (!s || typeof s !== "object" || typeof s.type !== "string") {
            throw new Error(
                "every element needs a string `type` (rectangle, ellipse, diamond, text, arrow, line, frame)",
            );
        }
        // A label's id is kept too (get_scene lists it), so it must be just as unique.
        for (const id of [s.id, s.label?.id]) {
            if (id === undefined) {
                continue;
            }
            if (typeof id !== "string" || !id) {
                throw new Error("`id` must be a non-empty string");
            }
            if (usedIds.has(id)) {
                throw new Error(`id "${id}" is already used on the canvas or in this batch`);
            }
            usedIds.add(id);
        }
        if (s.type === "text" && typeof s.text !== "string") {
            throw new Error("text elements need `text`");
        }
        s.fontFamily = handDrawnFont(s.fontFamily);
        if (s.label && typeof s.label === "object") {
            s.label.fontFamily = handDrawnFont(s.label.fontFamily);
        }

        // Every element gets an id here: they are found again after the conversion, and put back in
        // the order given.
        if (s.id === undefined) {
            s.id = randomId();
        }

        // The children are put in the frame below, not by Excalidraw's conversion: it throws for a
        // child that is already on the canvas.
        if (s.type === "frame") {
            frames.push({
                id: s.id,
                skeleton: s,
                children: Array.isArray(s.children) ? s.children : [],
            });
            s.children = [];
        }
    }

    // Arrows that point at elements by id are laid out after the shapes exist,
    // so they can be routed edge-to-edge (and can target existing elements).
    const deferred = skeletons.filter(
        (s) => s.type === "arrow" && (isReference(s.start) || isReference(s.end)),
    );
    const first = skeletons.filter((s) => !deferred.includes(s));
    const firstEls: El[] = first.length
        ? convertToExcalidrawElements(first, { regenerateIds: false })
        : [];
    const firstById = new Map(firstEls.map((e) => [e.id, e]));

    // The conversion takes a text's x, y as the point its alignment hangs on (the middle for
    // "center"); here they are its top-left corner, as get_scene lists them.
    for (const s of first) {
        const text = s.type === "text" ? firstById.get(s.id) : undefined;
        if (text && typeof s.x === "number") {
            text.x = s.x;
        }
        if (text && typeof s.y === "number") {
            text.y = s.y;
        }
    }
    const known = new Map<string, El>([...live, ...firstById]);

    const pending: { id: string; startId?: string; endId?: string }[] = [];
    const second: El[] = [];
    for (const s of deferred) {
        const startId = isReference(s.start) ? s.start.id : undefined;
        const endId = isReference(s.end) ? s.end.id : undefined;
        if ((s.start && !startId) || (s.end && !endId)) {
            throw new Error(
                "an arrow can't mix a reference ({id}) with an inline shape ({type}); add the shape first and reference it by id",
            );
        }
        for (const id of [startId, endId]) {
            if (!id) {
                continue;
            }
            const target = known.get(id);
            if (!target) {
                throw new Error(
                    `arrow ${s.id ? `"${s.id}" ` : ""}references unknown element "${id}"`,
                );
            }
            if (!BINDABLE.has(target.type)) {
                throw new Error(`arrows can't attach to a ${target.type} ("${id}")`);
            }
            refuseLabel(target, known);
        }
        const { start, end, ...rest } = s;
        const id = s.id;
        let geometry: Params = {};
        const explicit =
            typeof s.x === "number" && typeof s.y === "number" && Array.isArray(s.points);
        if (!explicit) {
            if (!startId || !endId) {
                throw new Error("an arrow bound at only one end needs explicit x, y and points");
            }
            if (startId === endId) {
                throw new Error(
                    "an arrow from an element to itself needs explicit x, y and points",
                );
            }
            geometry = route(known.get(startId), known.get(endId));
        }
        second.push({ ...rest, ...geometry, id, type: "arrow" });
        pending.push({ id, startId, endId });
    }
    const secondEls: El[] = second.length
        ? convertToExcalidrawElements(second, { regenerateIds: false })
        : [];

    const created = new Map<string, El>([...firstEls, ...secondEls].map((e) => [e.id, e]));

    // A label looks like its shape: its opacity (unless it has its own), group and lock, which
    // Excalidraw's conversion leaves at their defaults.
    const skeletonById = new Map(skeletons.map((s) => [s.id, s]));
    for (const e of created.values()) {
        const shape = e.containerId ? created.get(e.containerId) : undefined;
        if (!shape) {
            continue;
        }
        const ownOpacity = skeletonById.get(shape.id)?.label?.opacity;
        const lookLikeShape = {
            opacity: ownOpacity ?? shape.opacity,
            groupIds: shape.groupIds,
            locked: shape.locked,
        };
        created.set(e.id, { ...e, ...lookLikeShape });
    }
    const extraBound = new Map<string, El[]>();
    for (const b of pending) {
        let arrow = created.get(b.id);
        for (const [end, targetId] of [
            ["startBinding", b.startId],
            ["endBinding", b.endId],
        ] as const) {
            if (!targetId) {
                continue;
            }
            arrow = { ...arrow, [end]: { elementId: targetId, focus: 0, gap: ARROW_GAP } };
            const ref = { id: b.id, type: "arrow" };
            const target = created.get(targetId);
            if (target) {
                created.set(targetId, {
                    ...target,
                    boundElements: [...(target.boundElements ?? []), ref],
                });
            } else {
                extraBound.set(targetId, [...(extraBound.get(targetId) ?? []), ref]);
            }
        }
        created.set(b.id, arrow);
    }

    // Frames: a frame's `children` and an element's own `frameId` (as get_scene lists it) both put
    // the element in the frame, and its label with it, as Excalidraw's addElementsToFrame does.
    const memberships: [string, unknown][] = [];
    for (const e of created.values()) {
        if (e.frameId) {
            memberships.push([e.id, e.frameId]);
        }
    }
    for (const frame of frames) {
        for (const child of frame.children) {
            memberships.push([String(child), frame.id]);
        }
    }
    const framed = new Map<string, string>(); // element already on the canvas -> its new frame
    const lookup = new Map<string, El>([...live, ...created]);
    for (const [id, frameId] of memberships) {
        const frame = typeof frameId === "string" ? lookup.get(frameId) : undefined;
        if (!frame || !FRAMES.has(frame.type)) {
            throw new Error(`"${id}" can't be put in "${frameId}": that is not a frame`);
        }
        const child = lookup.get(id);
        if (!child) {
            throw new Error(`frame "${frameId}" lists unknown element "${id}"`);
        }
        refuseLabel(child, lookup);
        if (FRAMES.has(child.type)) {
            throw new Error(`a frame can't be inside another frame ("${id}")`);
        }

        for (const member of [child, boundTextOf(child, lookup)]) {
            if (member && created.has(member.id)) {
                created.set(member.id, { ...created.get(member.id), frameId });
            } else if (member) {
                framed.set(member.id, frameId as string);
            }
        }
    }

    // A frame given no x, y, width or height fits its children, as in Excalidraw's conversion.
    for (const { id, skeleton } of frames) {
        const inFrame = (e: El) => !e.isDeleted && (framed.get(e.id) ?? e.frameId) === id;
        const [minX, minY, maxX, maxY] = getCommonBounds(
            [...created.values(), ...sceneAll].filter(inFrame),
        );
        const given = (key: string, computed: number) =>
            typeof skeleton[key] === "number" ? skeleton[key] : computed;
        const geometry = {
            x: given("x", minX - FRAME_PADDING),
            y: given("y", minY - FRAME_PADDING),
            width: given("width", maxX - minX + 2 * FRAME_PADDING),
            height: given("height", maxY - minY + 2 * FRAME_PADDING),
        };
        if (!Object.values(geometry).every(Number.isFinite)) {
            throw new Error(`frame "${id}" needs children, or x, y, width and height`);
        }
        created.set(id, { ...created.get(id), ...geometry });
    }

    const existing = sceneAll.map((e) => {
        const patch: Params = {};
        const bound = extraBound.get(e.id);
        if (bound) {
            patch.boundElements = [...(e.boundElements ?? []), ...bound];
        }
        if (framed.has(e.id)) {
            patch.frameId = framed.get(e.id);
        }
        return Object.keys(patch).length ? newElementWith(e, patch) : e;
    });

    // Back to front in the order given: the arrows converted second go back to their place. A label
    // stays just above its shape; a shape made for an arrow's inline end goes on top.
    const rank = new Map(skeletons.map((s, i) => [s.id, i]));
    const rankOf = (e: El) => rank.get(e.id) ?? rank.get(e.containerId) ?? skeletons.length;
    const newEls = [...created.values()].sort((a, b) => rankOf(a) - rankOf(b));
    draft.elements = [...existing, ...newEls];
    return { created: createdSummary(newEls) };
}

async function addMermaid(_api: Api, p: Params) {
    const draft = requireDraft();
    if (typeof p.definition !== "string" || !p.definition.trim()) {
        throw new Error("`definition` is required");
    }
    const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
    const fontSize = typeof p.font_size === "number" ? p.font_size : 16;
    let parsed: Awaited<ReturnType<typeof parseMermaidToExcalidraw>>;
    try {
        parsed = await parseMermaidToExcalidraw(p.definition, {
            themeVariables: { fontSize: `${fontSize}px` },
        });
    } catch (e) {
        throw new Error(`Mermaid parse error: ${e instanceof Error ? e.message : e}`);
    }
    await loadFonts(skeletonTexts(parsed.elements));
    let els: El[] = convertToExcalidrawElements(parsed.elements, { regenerateIds: true });
    const live = draftElements(draft);
    if (live.length && els.length) {
        // Put the new diagram to the right of whatever is already on the canvas.
        const [, minY, maxX] = getCommonBounds(live);
        const [nMinX, nMinY] = getCommonBounds(els);
        const dx = maxX + 120 - nMinX;
        const dy = minY - nMinY;
        els = els.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }));
    }
    if (parsed.files) {
        Object.assign(draft.files, parsed.files);
    }
    draft.elements = [...draft.elements, ...els];
    return { created: createdSummary(els), bounds: sceneBounds(els) };
}

const UPDATABLE = [
    "x",
    "y",
    "width",
    "height",
    "angle",
    "strokeColor",
    "backgroundColor",
    "fillStyle",
    "strokeWidth",
    "strokeStyle",
    "roughness",
    "opacity",
    "roundness",
    "fontSize",
    "fontFamily",
    "textAlign",
    "verticalAlign",
    "link",
    "locked",
    "startArrowhead",
    "endArrowhead",
    "points",
    "name",
    "groupIds",
];

/**
 * What update_elements may measure: each update's new text and the text it restyles, in each font
 * the update gives or that text has. A font loaded that ends up unused does no harm.
 */
function updateTexts(updates: Params[], elements: El[]) {
    const byId = new Map(elements.map((e) => [e.id, e]));
    const texts: { fontFamily?: unknown; text?: unknown }[] = [];
    for (const u of updates) {
        const el = byId.get(u?.id);
        const current = el?.type === "text" ? el : el && boundTextOf(el, byId);
        const given = u?.text ?? u?.label?.text ?? u?.label;
        const text = [given, current?.originalText].filter((t) => typeof t === "string").join("");
        const givenFonts = [u?.fontFamily, u?.label?.fontFamily].filter((f) => f !== undefined);
        const fonts = givenFonts.map(handDrawnFont);
        if (current) {
            fonts.push(current.fontFamily);
        }
        // A new label given no font is in Excalidraw's default one (undefined)
        if (!fonts.length) {
            fonts.push(undefined);
        }
        for (const fontFamily of fonts) {
            texts.push({ fontFamily, text });
        }
    }
    return texts;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: applies the updates field by field, top to bottom
async function updateElements(_api: Api, p: Params) {
    const updates: Params[] = p.updates;
    if (!Array.isArray(updates) || updates.length === 0) {
        throw new Error("`updates` must be a non-empty array");
    }
    const draft = requireDraft();
    await loadFonts(updateTexts(updates, draft.elements));
    const all = draft.elements;
    const cur = new Map<string, El>(all.map((e) => [e.id, e]));
    const touched = new Set<string>();
    const put = (id: string, patch: Params) => {
        cur.set(id, { ...cur.get(id), ...patch });
        touched.add(id);
    };
    const moved = new Map<string, [number, number]>();
    const explicitlyPlaced = new Set<string>();
    const relayout = new Set<string>(); // containers whose label must be re-centred
    const refreshText = new Set<string>(); // text elements whose size must be recomputed
    const addedLabels: string[] = []; // labels made for shapes that had none
    const attached = new Map<string, ("start" | "end")[]>(); // arrows given a new element to an end

    for (const u of updates) {
        let el = u && typeof u.id === "string" ? cur.get(u.id) : undefined;
        if (!el || el.isDeleted) {
            throw new Error(`no element with id "${u?.id}"`);
        }
        refuseLabel(el, cur);

        // `label` may be the text, or an object as get_scene lists it: the text and the label's style.
        let newText = "text" in u ? u.text : u.label;
        if (newText && typeof newText === "object") {
            newText = newText.text;
        }
        const labelObject = u.label && typeof u.label === "object" ? u.label : undefined;
        const labelStyle: Params = {};
        const currentLabel = el.type !== "text" ? boundTextOf(el, cur) : undefined;
        for (const k of LABEL_STYLE) {
            // A value the label already has is no change (a listed Virgil, 1, would become Excalifont).
            const unchanged = !!currentLabel && labelObject?.[k] === currentLabel[k];
            if (labelObject && k in labelObject && !unchanged) {
                labelStyle[k] = k === "fontFamily" ? handDrawnFont(labelObject[k]) : labelObject[k];
            }
        }
        if (newText !== undefined && typeof newText !== "string") {
            throw new Error("`text` must be a string");
        }
        if (typeof newText === "string" && !newText.trim()) {
            newText = "";
        }

        const patch: Params = {};
        for (const k of UPDATABLE) {
            if (k in u) {
                patch[k] = u[k];
            }
        }

        // Fields given back as get_scene listed them are no change and keep their exact value: rounded,
        // a shape would move a little and its arrows would be routed again; a listed Virgil font (1)
        // would become Excalifont.
        for (const k of Object.keys(patch)) {
            const asListed =
                k === "angle"
                    ? Math.abs(patch.angle - el.angle) < ANGLE_PRECISION
                    : listsAs(patch[k], el[k]);
            if (asListed || JSON.stringify(patch[k]) === JSON.stringify(el[k])) {
                delete patch[k];
            }
        }
        if ("fontFamily" in patch) {
            patch.fontFamily = handDrawnFont(patch.fontFamily);
        }

        const canHoldLabel =
            el.type === "text" || LABEL_CONTAINERS.has(el.type) || !!boundTextOf(el, cur);
        if (newText !== undefined && !canHoldLabel) {
            if (el.type === "frame" || el.type === "magicframe") {
                throw new Error(
                    `"${el.id}" is a frame: set its title with \`name\` instead of \`text\``,
                );
            }
            const article = /^[aeiou]/.test(el.type) ? "an" : "a";
            throw new Error(
                `${article} ${el.type} ("${el.id}") can't hold a label; add a separate text element instead`,
            );
        }
        const styleWithoutLabel = el.type === "text" || (!newText && !boundTextOf(el, cur));
        if (Object.keys(labelStyle).length && styleWithoutLabel) {
            throw new Error(
                `"${el.id}" has no label to style: give label.text to add one (a text element is styled directly)`,
            );
        }

        if ("frameId" in u) {
            const frame = u.frameId === null ? undefined : cur.get(u.frameId);
            const isFrame = !!frame && !frame.isDeleted && FRAMES.has(frame.type);
            if (u.frameId !== null && !isFrame) {
                throw new Error(`frameId "${u.frameId}" is not a frame`);
            }
            if (FRAMES.has(el.type)) {
                throw new Error(`a frame can't be inside another frame ("${el.id}")`);
            }
            patch.frameId = u.frameId;
        }

        // start / end: {id} attaches that end of an arrow to an element, null detaches it. Each side of
        // the binding is updated (the arrow's binding, the elements' boundElements), as add_elements
        // and delete_elements do.
        const ends = (["start", "end"] as const).filter((end) => end in u);
        if (ends.length && el.type !== "arrow") {
            throw new Error(`only arrows have a start and an end ("${el.id}" is a ${el.type})`);
        }
        if (ends.length && el.elbowed) {
            throw new Error(`"${el.id}" is an elbow arrow: its ends can't be attached here`);
        }
        for (const end of ends) {
            const key = end === "start" ? "startBinding" : "endBinding";
            const otherKey = end === "start" ? "endBinding" : "startBinding";
            if (u[end] !== null && !isReference(u[end])) {
                throw new Error(`\`${end}\` must be {"id": "..."} or null`);
            }
            const oldId = el[key]?.elementId ?? null;
            const newId = u[end]?.id ?? null;
            if (newId === oldId) {
                continue;
            }

            const target = newId ? cur.get(newId) : undefined;
            if (newId && (!target || target.isDeleted)) {
                throw new Error(`arrow "${el.id}" references unknown element "${newId}"`);
            }
            if (target && !BINDABLE.has(target.type)) {
                throw new Error(`arrows can't attach to a ${target.type} ("${newId}")`);
            }
            refuseLabel(target, cur);

            put(el.id, { [key]: newId ? { elementId: newId, focus: 0, gap: ARROW_GAP } : null });
            el = cur.get(el.id);
            const old = oldId ? cur.get(oldId) : undefined;
            const oldStillBound = el[otherKey]?.elementId === oldId;
            if (old && !old.isDeleted && !oldStillBound) {
                put(oldId, {
                    boundElements: (old.boundElements ?? []).filter((b: El) => b.id !== el.id),
                });
            }
            const alreadyListed = (target?.boundElements ?? []).some((b: El) => b.id === el.id);
            if (target && !alreadyListed) {
                put(newId, {
                    boundElements: [...(target.boundElements ?? []), { id: el.id, type: "arrow" }],
                });
            }

            // Drawn to its new element below, unless this update places the arrow itself.
            const placesItself = "x" in patch || "y" in patch || "points" in patch;
            if (newId && !placesItself) {
                attached.set(el.id, [...(attached.get(el.id) ?? []), end]);
            }
        }
        // Checked once both ends are set: swapping them is fine.
        const onOneElement =
            !!el.startBinding && el.startBinding.elementId === el.endBinding?.elementId;
        if (attached.has(el.id) && onOneElement) {
            throw new Error(
                `arrow "${el.id}" from an element to itself needs explicit x, y and points`,
            );
        }

        // Text for a shape or arrow without a label becomes its label (as add_elements makes one), so
        // it moves with the shape. Built from the patched shape, so it gets the new colour, angle, font.
        const needsLabel = !!newText && el.type !== "text" && !boundTextOf(el, cur);
        if (needsLabel) {
            const shape = { ...el, ...patch };
            const skeleton: El = {
                type: "text",
                text: newText,
                x: shape.x,
                y: shape.y,
                containerId: el.id,
                textAlign: "center",
                verticalAlign: "middle",
                strokeColor: shape.strokeColor,
                // Same fields Excalidraw copies when the user types a label into a shape.
                angle: shape.angle,
                groupIds: shape.groupIds,
                frameId: shape.frameId,
                opacity: shape.opacity,
                // The draft holds no request lock, so this is the user's own lock on the shape.
                locked: shape.locked,
            };
            // Set here too, so the label gets the line height of its font as in add_elements.
            if ("fontSize" in patch) {
                skeleton.fontSize = patch.fontSize;
            }
            if ("fontFamily" in patch) {
                skeleton.fontFamily = patch.fontFamily;
            }
            Object.assign(skeleton, labelStyle);
            const [newLabel] = convertToExcalidrawElements([skeleton]);
            cur.set(newLabel.id, newLabel);
            addedLabels.push(newLabel.id);

            // A text ref left here points at a deleted label; boundTextOf reads only the first one.
            const otherRefs = (el.boundElements ?? []).filter((b: El) => b.type !== "text");
            put(el.id, { boundElements: [...otherRefs, { type: "text", id: newLabel.id }] });
            el = cur.get(el.id);
        }

        // A label's font is its own; its angle, group, frame, opacity and lock follow the shape's (as
        // in Excalidraw's own actions). Its own style in `label` wins over the shape's.
        const label = el.type !== "text" ? boundTextOf(el, cur) : undefined;
        const labelPatch: Params = {};
        for (const k of [
            "fontSize",
            "fontFamily",
            "angle",
            "groupIds",
            "frameId",
            "opacity",
            "locked",
        ]) {
            if (label && k in patch) {
                labelPatch[k] = patch[k];
            }
        }
        if (label) {
            Object.assign(labelPatch, labelStyle);
        }
        if (Object.keys(labelPatch).length) {
            put(label.id, labelPatch);
        }
        // Alignment and colour need no new size, but the label may sit elsewhere in its shape.
        if (Object.keys(labelStyle).length) {
            relayout.add(el.id);
        }
        if ("fontSize" in labelPatch || "fontFamily" in labelPatch) {
            refreshText.add(label.id);
            relayout.add(el.id);
            delete patch.fontSize;
            delete patch.fontFamily;
        }
        if ("points" in patch) {
            Object.assign(patch, sizeFromPoints(patch.points));
        }
        const dx = "x" in patch ? patch.x - el.x : 0;
        const dy = "y" in patch ? patch.y - el.y : 0;
        put(el.id, patch);
        if ("x" in patch || "y" in patch) {
            explicitlyPlaced.add(el.id);
        }
        if (dx || dy) {
            moved.set(el.id, [dx, dy]);
        }
        if ("width" in patch || "height" in patch || "points" in patch) {
            relayout.add(el.id);
        }

        if (newText !== undefined) {
            const target = el.type === "text" ? el : boundTextOf(el, cur);

            // Only empty text for a shape without a label has no target: there is nothing to change. The
            // same text is no change, except in a label just made, which is wrapped to its shape here.
            const textChanged =
                !!target && (needsLabel || (target.originalText ?? target.text) !== newText);
            if (textChanged) {
                put(target.id, { text: newText, originalText: newText });
                refreshText.add(target.id);
                if (target.containerId) {
                    relayout.add(target.containerId);
                }
            }
        }
        if (el.type === "text" && ("fontSize" in patch || "fontFamily" in patch)) {
            refreshText.add(el.id);
        }
    }

    // Arrows follow the shapes they are attached to (shape id -> how far it moved). Returns the
    // arrows that changed.
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one pass over the moved shapes and their arrows
    const followShapes = (shifts: Map<string, [number, number]>) => {
        const arrowShift = new Map<string, { start?: [number, number]; end?: [number, number] }>();
        for (const [id, [dx, dy]] of shifts) {
            for (const ref of cur.get(id).boundElements ?? []) {
                if (ref.type !== "arrow" || explicitlyPlaced.has(ref.id)) {
                    continue;
                }
                const a = cur.get(ref.id);
                if (!a || a.isDeleted) {
                    continue;
                }
                const s = arrowShift.get(a.id) ?? {};
                if (a.startBinding?.elementId === id) {
                    s.start = [dx, dy];
                }
                if (a.endBinding?.elementId === id) {
                    s.end = [dx, dy];
                }
                arrowShift.set(a.id, s);
            }
        }
        const changedArrows: string[] = [];
        for (const [id, s] of arrowShift) {
            const a = cur.get(id);
            const startEl = a.startBinding && cur.get(a.startBinding.elementId);
            const endEl = a.endBinding && cur.get(a.endBinding.elementId);
            const [sdx, sdy] = s.start ?? [0, 0];
            const [edx, edy] = s.end ?? [0, 0];
            if (a.points.length === 2 && startEl && endEl && startEl.id !== endEl.id) {
                put(id, route(startEl, endEl));
            } else if (sdx || sdy || edx || edy) {
                const last = a.points.length - 1;
                const points = a.points.map((pt: number[], i: number) => {
                    if (i === 0) {
                        return [0, 0];
                    }
                    if (i === last) {
                        return [pt[0] + edx - sdx, pt[1] + edy - sdy];
                    }
                    return [pt[0] - sdx, pt[1] - sdy];
                });
                put(id, { x: a.x + sdx, y: a.y + sdy, points, ...sizeFromPoints(points) });
            } else {
                continue;
            }
            changedArrows.push(id);
        }
        return changedArrows;
    };

    // What is in a moved frame moves with it, as when the user drags the frame. The children count as
    // placed, so an arrow among them moves along whole instead of following its shapes twice.
    // Arrows go last: one moves whole only when what it is attached to moved the same way; one
    // attached to something that stays is left to follow its shapes below, so it stays attached.
    // ponytail: such an arrow keeps its bends, and a free end, where they were. Upgrade: shift those
    // by the frame's move first.
    for (const [frameId, [dx, dy]] of [...moved]) {
        if (!FRAMES.has(cur.get(frameId).type)) {
            continue;
        }
        const children = [...cur.values()].filter((child) => {
            return (
                child.frameId === frameId &&
                !child.isDeleted &&
                !child.containerId &&
                !explicitlyPlaced.has(child.id)
            );
        });
        children.sort((a, b) => Number(a.type === "arrow") - Number(b.type === "arrow"));
        for (const child of children) {
            const ends = [child.startBinding, child.endBinding].filter(Boolean);
            const movesWhole = ends.every((b: El) => {
                const shift = moved.get(b.elementId);
                return !!shift && shift[0] === dx && shift[1] === dy;
            });
            if (!movesWhole) {
                continue;
            }
            put(child.id, { x: child.x + dx, y: child.y + dy });
            moved.set(child.id, [dx, dy]);
            explicitlyPlaced.add(child.id);
        }
    }

    // Labels follow their shapes; arrows follow the shapes they are attached to.
    for (const id of moved.keys()) {
        const label = boundTextOf(cur.get(id), cur);
        if (label && !explicitlyPlaced.has(label.id)) {
            relayout.add(id);
        }
    }
    for (const id of followShapes(moved)) {
        if (boundTextOf(cur.get(id), cur)) {
            relayout.add(id);
        }
    }

    // An arrow given a new element to an end is drawn to it: a straight one bound at both ends is
    // routed edge to edge as add_elements does; otherwise only that end moves, and bends are kept.
    for (const [id, ends] of attached) {
        const a = cur.get(id);
        const startEl = a.startBinding && cur.get(a.startBinding.elementId);
        const endEl = a.endBinding && cur.get(a.endBinding.elementId);
        if (a.points.length === 2 && startEl && endEl && startEl.id !== endEl.id) {
            put(id, route(startEl, endEl));
        } else {
            for (const end of ends) {
                put(id, moveEndOnto(cur.get(id), end, end === "start" ? startEl : endEl));
            }
        }
        relayout.add(id);
    }

    // Resize changed texts (wrapping labels to their container), then centre labels.
    if (refreshText.size) {
        const subset: El[] = [];
        for (const id of refreshText) {
            const t = cur.get(id);
            subset.push(t);
            if (t.containerId && cur.get(t.containerId)) {
                subset.push(cur.get(t.containerId));
            }
        }
        // refreshDimensions is skipped unless repairBindings is set (Excalidraw 0.18.1). The repairs
        // only touch the restored copies, and only text and size are copied back from them.
        const restored = restoreElements(subset, null, {
            refreshDimensions: true,
            repairBindings: true,
        }) as El[];
        for (const e of restored) {
            if (refreshText.has(e.id)) {
                put(e.id, { text: e.text, width: e.width, height: e.height, x: e.x, y: e.y });
            }
        }
    }
    const grown = new Map<string, [number, number]>();
    for (const id of relayout) {
        const container = cur.get(id);
        const label = container && boundTextOf(container, cur);
        if (!label) {
            continue;
        }
        const res = layoutBoundText(label, container);
        put(label.id, res.text);
        if (res.container !== container) {
            put(id, { height: res.container.height });
            grown.set(id, [0, 0]);
        }
    }

    // A shape that grew to fit its label has new edges: its arrows are routed again.
    // ponytail: only straight arrows bound at both ends are re-routed; a bent arrow or one bound at
    // one end keeps its end where it was. Upgrade: move that end to edgePoint of the grown shape.
    for (const id of followShapes(grown)) {
        const arrow = cur.get(id);
        const label = boundTextOf(arrow, cur);
        if (label) {
            put(label.id, layoutBoundText(label, arrow).text);
        }
    }

    const strip = ({ version, versionNonce, updated, ...rest }: El) => rest;
    const changed = all.map((e) =>
        touched.has(e.id) ? newElementWith(e, strip(cur.get(e.id))) : e,
    );
    const next = [...changed, ...addedLabels.map((id) => cur.get(id))];
    draft.elements = next;
    const byId = new Map(next.map((e) => [e.id, e]));
    return { updated: updates.map((u) => summarize(byId.get(u.id), byId)) };
}

function deleteElements(_api: Api, p: Params) {
    const ids: string[] = p.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
        throw new Error("`ids` must be a non-empty array");
    }
    const draft = requireDraft();
    const all = draft.elements;
    const byId = new Map(all.map((e) => [e.id, e]));
    const doomed = new Set<string>();
    for (const id of ids) {
        const el = byId.get(id);
        if (!el || el.isDeleted) {
            throw new Error(`no element with id "${id}"`);
        }
        doomed.add(id);
        const label = boundTextOf(el, byId);
        if (label) {
            doomed.add(label.id);
        }
    }
    const next = all.map((e) => {
        if (doomed.has(e.id)) {
            return newElementWith(e, { isDeleted: true });
        }
        const patch: Params = {};
        if (e.startBinding && doomed.has(e.startBinding.elementId)) {
            patch.startBinding = null;
        }
        if (e.endBinding && doomed.has(e.endBinding.elementId)) {
            patch.endBinding = null;
        }
        // What was in a deleted frame stays, out of the frame, as Excalidraw's own delete leaves it.
        if (e.frameId && doomed.has(e.frameId)) {
            patch.frameId = null;
        }
        if (e.boundElements?.some((b: El) => doomed.has(b.id))) {
            patch.boundElements = e.boundElements.filter((b: El) => !doomed.has(b.id));
        }
        return Object.keys(patch).length ? newElementWith(e, patch) : e;
    });
    draft.elements = next;
    return { deleted: [...doomed] };
}

function clearCanvas(api: Api) {
    const all = api.getSceneElementsIncludingDeleted() as El[];
    const count = all.filter((e) => !e.isDeleted).length;
    commit(
        api,
        all.map((e) => (e.isDeleted ? e : newElementWith(e, { isDeleted: true }))),
    );
    return { deleted: count };
}

async function exportImage(api: Api, p: Params) {
    const format = p.format ?? "png";
    if (format !== "png" && format !== "svg") {
        throw new Error('`format` must be "png" or "svg"');
    }
    const draft = requireDraft();
    let elements = draftElements(draft);
    if (Array.isArray(p.element_ids) && p.element_ids.length) {
        const ids = new Set<string>(p.element_ids);
        elements = elements.filter(
            (e) => ids.has(e.id) || (e.containerId && ids.has(e.containerId)),
        );
    }
    if (!elements.length) {
        throw new Error("nothing to export: the canvas (or selection) is empty");
    }
    const appState = {
        ...api.getAppState(),
        exportBackground: p.background ?? true,
        exportWithDarkMode: p.dark_mode ?? false,
        exportEmbedScene: false,
    };
    const files = { ...api.getFiles(), ...draft.files };
    const exportPadding = typeof p.padding === "number" ? p.padding : 20;
    if (format === "svg") {
        const svg = await exportToSvg({ elements, appState, files, exportPadding });
        return {
            mimeType: "image/svg+xml",
            text: svg.outerHTML,
            width: Math.round(Number(svg.getAttribute("width"))),
            height: Math.round(Number(svg.getAttribute("height"))),
        };
    }
    const wanted = typeof p.scale === "number" && p.scale > 0 ? p.scale : 1;
    let size = { width: 0, height: 0 };
    const blob = await exportToBlob({
        elements,
        appState,
        files,
        exportPadding,
        mimeType: "image/png",
        getDimensions: (w: number, h: number) => {
            // Stay under WebKit's maximum canvas area.
            const fit =
                typeof p.max_size === "number" && p.max_size > 0
                    ? p.max_size / Math.max(w, h, 1)
                    : Infinity;
            const scale = Math.min(wanted, fit, Math.sqrt(16_000_000 / Math.max(w * h, 1)));
            size = { width: Math.round(w * scale), height: Math.round(h * scale) };
            return { ...size, scale };
        },
    });
    return {
        mimeType: "image/png",
        base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
        ...size,
    };
}

async function loadSceneJson(api: Api, p: Params) {
    if (typeof p.json !== "string") {
        throw new Error("`json` is required");
    }
    const data = await loadFromBlob(
        new Blob([p.json], { type: "application/json" }),
        api.getAppState(),
        api.getSceneElementsIncludingDeleted(),
    );
    // Its texts are drawn in their fonts from the first frame. Excalidraw loads the fonts of the
    // drawing it starts with, not of one given to updateScene, and redraws text in a font that
    // loads later only when the browser fires "loadingdone", which Safari may not do.
    const shown: El[] = data.elements.filter((e) => !e.isDeleted);
    await loadFonts(shown);
    // A running request's draft and lock belong to the drawing being replaced. Only now: a file
    // that does not load leaves that drawing, still locked, on the canvas.
    discardDrafts();
    forgetRequestLock();
    api.updateScene({
        elements: data.elements,
        appState: data.appState,
        captureUpdate: CaptureUpdateAction.NEVER,
    });
    api.addFiles(Object.values(data.files));
    doc.generation++;
    api.history.clear();
    zoomToFit(api);
    if (p.dirty) {
        // Restored changes: saved after the pause, like any edit
        doc.savedKey = "";
        setDirty(true);
        unsavedSince = undefined;
        scheduleAutosave();
    } else {
        markLoaded(api, data.appState);
    }
    return { elementCount: liveElements(api).length };
}

function newScene(api: Api) {
    discardDrafts();
    forgetRequestLock();
    api.resetScene();
    doc.generation++;
    api.history.clear();
    // resetScene's appState is Excalidraw's default one
    markLoaded(api, restoreAppState({}, null));
    return {};
}

function diagnostics(api: Api) {
    const faces = [...document.fonts];
    const canvas = document.querySelector<HTMLCanvasElement>("canvas.excalidraw__canvas.static");
    const cssWidth = canvas?.getBoundingClientRect().width;
    return {
        isSecureContext: window.isSecureContext,
        userAgent: navigator.userAgent,
        assetPath: window.EXCALIDRAW_ASSET_PATH,
        fontsStatus: document.fonts.status,
        loadedFonts: [...new Set(faces.filter((f) => f.status === "loaded").map((f) => f.family))],
        dirty: doc.dirty,
        sceneVersion: getSceneVersion(api.getSceneElementsIncludingDeleted()),
        activeTool: api.getAppState().activeTool.type,
        zoom: api.getAppState().zoom.value,
        scrollX: api.getAppState().scrollX,
        scrollY: api.getAppState().scrollY,
        // true while zooming draws from cached bitmaps (pinchZoom.ts)
        zoomFromCache: api.getAppState().shouldCacheIgnoreZoom,
        // Compare the canvas backing scale with the screen's to catch blurry text in the act.
        devicePixelRatio: window.devicePixelRatio,
        canvasBackingRatio:
            canvas && cssWidth ? Number((canvas.width / cssWidth).toFixed(3)) : null,
        visibilityState: document.visibilityState,
        // what exported images are named after, and whether they export dark
        exportName: api.getAppState().name,
        exportWithDarkMode: api.getAppState().exportWithDarkMode,
        openDialog: api.getAppState().openDialog?.name ?? null,
        dialogText:
            // biome-ignore lint/performance/useDomNodeTextContent: tests read the dialog's text as shown
            (document.querySelector(".Modal") as HTMLElement | null)?.innerText.slice(0, 400) ??
            null,
        sidebarOpen: !!document.querySelector(".default-sidebar"),
        settingsOpen: !!document.querySelector('.panel-overlay[data-panel="settings"]'),
        // Where things are on screen, for UI tests that click them.
        rects: Object.fromEntries(
            Object.entries({
                toolbar: ".App-toolbar",
                rectangleTool: '.ToolIcon:has([data-testid="toolbar-rectangle"])',
                menu: ".main-menu-trigger",
                library: ".mac-top-actions .mac-library",
                sidebarClose: '[data-testid="sidebar-close"]',
                actions: ".mac-top-actions",
                title: ".titlebar-title",
                sidebarToggle: ".titlebar-sidebar-toggle",
                settings: ".titlebar-settings",
            }).map(([k, sel]) => {
                const r = document.querySelector(sel)?.getBoundingClientRect();
                return [k, r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null];
            }),
        ),
    };
}

/** The tools that write the AI's draft: after each, the loading placeholder follows (ai.tsx). */
const DRAFT_TOOLS = new Set(["add_elements", "add_mermaid", "update_elements", "delete_elements"]);

const ops: Record<string, (api: Api, p: Params) => unknown> = {
    ping: () => ({ ready: true }),
    diagnostics,
    get_scene: getScene,
    add_elements: addElements,
    add_mermaid: addMermaid,
    update_elements: updateElements,
    delete_elements: deleteElements,
    clear_canvas: clearCanvas,
    export_image: exportImage,
    zoom_to_fit: (api, p) => {
        const ids = Array.isArray(p.element_ids) ? new Set(p.element_ids) : null;
        zoomToFit(api, ids ? liveElements(api).filter((e) => ids.has(e.id)) : undefined);
        return {};
    },
    // Used by the Mac app itself:
    get_scene_json: (api) => ({
        json: serializeAsJSON(
            withoutRequestLock(api.getSceneElements()),
            api.getAppState(),
            api.getFiles(),
            "local",
        ),
        key: sceneKey(api),
    }),
    load_scene_json: loadSceneJson,
    new_scene: newScene,
    mark_saved: (api, p) => {
        markSaved(api, typeof p.key === "string" ? p.key : undefined);
        return {};
    },
    status: (api) => ({ dirty: doc.dirty, elementCount: liveElements(api).length }),
    edit: editCommand,
    view: viewCommand,
    open_export_dialog: (api) => {
        // Not behind a Settings or Setup check panel.
        if (!isPanelOpen()) {
            api.updateScene({ appState: { openDialog: { name: "imageExport" } } });
        }
        return {};
    },
    set_mac_appearance: (api, p) => {
        themeState.macAppearance = p.appearance;
        if (themeState.preference === "system") {
            setThemePreference(api, "system");
        }
        return {};
    },
    set_theme_preference: (api, p) => {
        setThemePreference(api, p.preference);
        // Settings' Theme control follows, also when the canvas keeps its look (read by dialogs.tsx)
        window.dispatchEvent(new Event("theme-preference"));
        return {};
    },
    set_library: setLibrary,
    toggle_library: (api) => {
        if (!isPanelOpen()) {
            api.toggleSidebar({ name: "default", tab: "library" });
        }
        return {};
    },
    set_document_info: (api, p) => {
        document.documentElement.classList.toggle("mac-fullscreen", !!p.fullscreen);
        // Excalidraw names exported images after the drawing ("uiux_test.png").
        if (typeof p.name === "string" && api.getAppState().name !== p.name) {
            api.updateScene({
                appState: { name: p.name },
                captureUpdate: CaptureUpdateAction.NEVER,
            });
        }
        if (typeof p.trafficLightsEnd === "number") {
            document.documentElement.style.setProperty(
                "--mac-traffic-lights-end",
                `${p.trafficLightsEnd}px`,
            );
        }
        return {};
    },
    /** Home or the open note, the recent notes, Claude Code's state (read by shell.tsx). */
    set_shell_state: (_api, p) => {
        window.dispatchEvent(new CustomEvent("shell-state", { detail: p }));
        return {};
    },
    /** The answer to the page's aiSend (see the AI messages in native.ts). */
    ai_result: (_api, p) => {
        window.dispatchEvent(new CustomEvent("ai-result", { detail: p }));
        return {};
    },
    /** From the server: the running request waits for the note's memory (read by ai.tsx). */
    memory_status: (_api, p) => {
        window.dispatchEvent(new CustomEvent("memory-status", { detail: p }));
        return {};
    },
    /**
     * Ask AI… (⌘J): opens the AI input, or closes it. Nothing while a request runs, a panel is up,
     * or no note is open (Home covers the canvas, App.tsx).
     */
    toggle_ai_input: () => {
        const isAtHome = document.querySelector(".home") !== null;
        if (!isPanelOpen() && !isAtHome) {
            window.dispatchEvent(new Event(TOGGLE_AI_INPUT_EVENT));
        }
        return {};
    },
    /** Stop AI Request (⌘.): cancels the running request, as its Cancel button does; else nothing. */
    cancel_ai_request: () => {
        window.dispatchEvent(new Event(CANCEL_AI_REQUEST_EVENT));
        return {};
    },
    /**
     * File > Close asks this first: a Settings or Setup check panel up closes, as Escape does, and
     * the note stays. `closed` false: none was up (or the launch Setup check, which may not close).
     */
    close_panel: () => ({ closed: closePanel() }),
    /** Invic > Settings… (⌘,). */
    open_settings: () => {
        openSettings();
        return {};
    },
    /** The answer to the page's testSpeechToText (read by dialogs.tsx). */
    stt_test_result: (_api, p) => {
        window.dispatchEvent(new CustomEvent("stt-test-result", { detail: p }));
        return {};
    },
    /** Voice input, read by ai.tsx (see the voice messages at the top of CanvasController.swift). */
    voice_started: (_api, p) => dispatchVoice("voice_started", p),
    voice_level: (_api, p) => dispatchVoice("voice_level", p),
    voice_transcribing: (_api, p) => dispatchVoice("voice_transcribing", p),
    voice_result: (_api, p) => dispatchVoice("voice_result", p),
};

function dispatchVoice(kind: string, params: Params) {
    window.dispatchEvent(new CustomEvent("voice", { detail: { kind, params } }));
    return {};
}

// ---------------------------------------------------------------------------
// Edit and View menu commands (the app's menu bar drives the canvas through these)

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** Presses a key combination on the canvas, exactly as Excalidraw's shortcuts expect. */
function pressKey(
    key: string,
    code: string,
    mods: { cmd?: boolean; shift?: boolean; alt?: boolean } = {},
) {
    const target = document.querySelector(".excalidraw-container") ?? document;
    target.dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            code,
            metaKey: !!mods.cmd && isMac,
            ctrlKey: !!mods.cmd && !isMac,
            shiftKey: !!mods.shift,
            altKey: !!mods.alt,
            bubbles: true,
            cancelable: true,
        }),
    );
}

/**
 * A text field (Excalidraw's text editor, a search box…) has the keyboard. Not the AI input's field
 * with nothing typed in it: the Edit commands then act on the canvas (the owner's decision).
 */
function isEditingText() {
    const a = document.activeElement as HTMLElement | null;
    if (!a) {
        return false;
    }
    if (isEmptyAiField(a)) {
        return false;
    }
    if (a.isContentEditable || a.tagName === "TEXTAREA") {
        return true;
    }
    return (
        a.tagName === "INPUT" &&
        !["checkbox", "radio", "range", "button", "submit"].includes((a as HTMLInputElement).type)
    );
}

function isEmptyAiField(element: Element | null): element is HTMLTextAreaElement {
    return (
        element instanceof HTMLTextAreaElement &&
        element.matches(".ai-input textarea") &&
        element.value === ""
    );
}

let lastPointer: [number, number] = [-1, -1];
document.addEventListener("pointermove", (e) => (lastPointer = [e.clientX, e.clientY]), {
    capture: true,
    passive: true,
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/**
 * Undo / Redo / Cut / Copy / Paste / Select All from the menu bar. While a text field has
 * the keyboard, the app lets WebKit do it (`native: true`); otherwise the canvas does it.
 * Copy and Cut return what Excalidraw put on the clipboard for the app to place on the
 * system pasteboard; Paste gets the pasteboard's text / image from the app.
 */
async function editCommand(_api: Api, p: Params) {
    if (isEditingText()) {
        return { native: true };
    }
    // Paste stays in the AI input's empty field: the user often pastes a question there. The app
    // then runs WebKit's own paste (`native`) even though editState.textEditing is false.
    if (p.action === "paste" && isEmptyAiField(document.activeElement)) {
        return { native: true };
    }
    // A Settings or Setup check panel covers the canvas: the menu must not change the drawing behind it.
    if (isPanelOpen()) {
        return { native: true };
    }
    // The AI input's empty field: the command goes to the canvas, and the keyboard back to the field
    // after it, so the next question can be typed.
    const emptyAiField = isEmptyAiField(document.activeElement) ? document.activeElement : null;
    // The AI input has the keyboard outside its text field (the Stop button while recording): the
    // menu does nothing, so it neither reaches the canvas nor pulls the focus out of the input.
    if (!emptyAiField && document.activeElement?.closest(".ai-input")) {
        return {};
    }
    // Excalidraw only takes clipboard events while it has the focus…
    const container = document.querySelector<HTMLElement>(".excalidraw-container");
    if (container && !container.contains(document.activeElement)) {
        container.focus({ preventScroll: true });
    }
    try {
        return await runEditCommand(p);
    } finally {
        emptyAiField?.focus({ preventScroll: true });
    }
}

async function runEditCommand(p: Params) {
    switch (p.action) {
        case "undo":
            pressKey("z", "KeyZ", { cmd: true });
            return {};
        case "redo":
            pressKey("z", "KeyZ", { cmd: true, shift: true });
            return {};
        case "selectAll":
            pressKey("a", "KeyA", { cmd: true });
            return {};
        case "copy":
        case "cut": {
            // Excalidraw writes with navigator.clipboard.writeText when it can, else into the event's
            // clipboardData; catch both and hand the text to the app (the page can't reach the
            // system pasteboard without a click in it).
            const data = new DataTransfer();
            const clipboard = navigator.clipboard as
                | (Clipboard & { writeText: Clipboard["writeText"] })
                | undefined;
            if (clipboard) {
                Object.defineProperty(clipboard, "writeText", {
                    configurable: true,
                    value: async (text: string) => data.setData("text/plain", text),
                });
            }
            try {
                document.dispatchEvent(
                    new ClipboardEvent(p.action, {
                        clipboardData: data,
                        bubbles: true,
                        cancelable: true,
                    }),
                );
                await tick(60); // Excalidraw fills the clipboard asynchronously
            } finally {
                if (clipboard) {
                    Reflect.deleteProperty(clipboard, "writeText");
                }
            }
            // The request's lock is not part of what the user copies.
            const copied = data.types.map((t) => [t, clipboardWithoutRequestLock(data.getData(t))]);
            return { clipboard: Object.fromEntries(copied) };
        }
        case "paste": {
            // …and pastes where the pointer is, if that's over the canvas; else in the middle of the view.
            const [x, y] = lastPointer;
            if (!(document.elementFromPoint(x, y) instanceof HTMLCanvasElement)) {
                document.dispatchEvent(
                    new PointerEvent("pointermove", {
                        clientX: window.innerWidth / 2,
                        clientY: window.innerHeight / 2,
                    }),
                );
            }
            const data = new DataTransfer();
            if (typeof p.text === "string") {
                data.setData("text/plain", p.text);
            }
            if (typeof p.image === "string") {
                const bytes = Uint8Array.from(atob(p.image), (c) => c.charCodeAt(0));
                data.items.add(new File([bytes], "image.png", { type: "image/png" }));
            }
            document.dispatchEvent(
                new ClipboardEvent("paste", {
                    clipboardData: data,
                    bubbles: true,
                    cancelable: true,
                }),
            );
            await tick(60);
            return {};
        }
        default:
            throw new Error(`unknown edit action "${p.action}"`);
    }
}

/**
 * Tells the app what the Edit menu can do: Undo / Redo follow Excalidraw's own buttons, Cut /
 * Copy need a selection, and while a text field has the keyboard WebKit's own text editing
 * commands take over.
 */
export function watchEditState(api: Api) {
    let last = "";
    const send = () => {
        const disabled = (id: string) =>
            !!document.querySelector(`[data-testid="${id}"]`)?.hasAttribute("disabled");
        const state = {
            textEditing: isEditingText(),
            canUndo: !disabled("button-undo"),
            canRedo: !disabled("button-redo"),
            hasSelection: Object.values(api.getAppState().selectedElementIds ?? {}).some(Boolean),
        };
        const text = JSON.stringify(state);
        if (text !== last) {
            last = text;
            postNative({ type: "editState", ...state });
        }
    };
    let pending = false;
    const schedule = () => {
        if (pending) {
            return;
        }
        pending = true;
        queueMicrotask(() => {
            pending = false;
            send();
        });
    };
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", () => setTimeout(send));
    // Typing the first letter in the AI input, or deleting the last, moves the Edit menu between the
    // text and the canvas (isEditingText).
    document.addEventListener("input", schedule);
    api.onChange(schedule);
    new MutationObserver(schedule).observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled"],
    });
    send();
}

/** View menu: the same actions as Excalidraw's own shortcuts. */
function viewCommand(api: Api, p: Params) {
    switch (p.action) {
        case "zoomIn":
            pressKey("=", "Equal", { cmd: true });
            break;
        case "zoomOut":
            pressKey("-", "Minus", { cmd: true });
            break;
        case "actualSize":
            pressKey("0", "Digit0", { cmd: true });
            break;
        case "zoomToFit":
            pressKey("!", "Digit1", { shift: true });
            break;
        case "toggleTheme": {
            const theme = api.getAppState().theme === "dark" ? "light" : "dark";
            setThemePreference(api, theme);
            postNative({ type: "themePreference", value: theme });
            break;
        }
        case "toggleLibrary":
            if (!isPanelOpen()) {
                api.toggleSidebar({ name: "default", tab: "library" });
            }
            break;
        // View > Show / Hide Sidebar (⌃⌘S): the title bar's own toggle (shell.tsx). Home has none
        // (the shell also disables the item there): nothing happens.
        case "toggleSidebar":
            if (!isPanelOpen()) {
                document.querySelector<HTMLButtonElement>(".titlebar-sidebar-toggle")?.click();
            }
            break;
        default:
            throw new Error(`unknown view action "${p.action}"`);
    }
    return {};
}

// ---------------------------------------------------------------------------
// Appearance: follow the system, or always light / dark (Settings, View menu)

/** The Mac's look: the shell's word (set_mac_appearance) when it has said since the last System, else
    the media query. Right after a pinned Light / Dark goes back to System the query can still answer
    with the pinned look. */
const systemDark = () =>
    themeState.macAppearance
        ? themeState.macAppearance === "dark"
        : (window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
export const themeState = {
    preference: "system" as string,
    macAppearance: null as string | null,
};

/** `api` is null before Excalidraw is there: the page follows now, the canvas when it is ready. */
export function setThemePreference(api: Api | null, preference: string) {
    themeState.preference = preference === "light" || preference === "dark" ? preference : "system";
    if (themeState.preference !== "system") {
        // The Mac may change while the window is pinned: the shell says again when it un-pins
        themeState.macAppearance = null;
    }
    let theme = themeState.preference;
    if (theme === "system") {
        theme = systemDark() ? "dark" : "light";
    }
    setPageTheme(theme);
    if (api && api.getAppState().theme !== theme) {
        api.updateScene({
            appState: { theme: theme as "light" | "dark" },
            captureUpdate: CaptureUpdateAction.NEVER,
        });
    }
}

/** The whole page shows the canvas's theme: the CSS tokens switch on <html data-theme> (index.html sets
    it first, before React). */
export function setPageTheme(theme: string) {
    const root = document.documentElement;
    if (root.dataset.theme === theme) {
        return;
    }

    // All at once: a card fading its background would flash the old theme on the new page.
    // Off until the frame after the switch (one requestAnimationFrame runs before that frame's
    // styles are worked out, so the fades would still start).
    root.dataset.themeSwitching = "";
    root.dataset.theme = theme;
    requestAnimationFrame(() =>
        requestAnimationFrame(() => {
            delete root.dataset.themeSwitching;
        }),
    );
}

export function watchSystemAppearance(api: Api) {
    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
        if (themeState.preference !== "system") {
            return;
        }

        // Under System the query is the Mac's look as it changes
        themeState.macAppearance = event.matches ? "dark" : "light";
        setThemePreference(api, "system");
    });
}

/** How the canvas background looks on screen (dark theme inverts it like Excalidraw's CSS filter). */
export function displayedBackground(hex: string, theme: string): string {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) {
        return theme === "dark" ? "#121212" : "#ffffff";
    }
    let [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
    if (theme === "dark") {
        // invert(93%) then hue-rotate(180deg), as in Excalidraw's --theme-filter
        [r, g, b] = [r, g, b].map((c) => 0.93 * (1 - c) + 0.07 * c);
        [r, g, b] = [
            -0.574 * r + 1.43 * g + 0.144 * b,
            0.426 * r + 0.43 * g + 0.144 * b,
            0.426 * r + 1.43 * g - 0.856 * b,
        ];
    }
    const hex2 = (c: number) =>
        Math.round(Math.min(1, Math.max(0, c)) * 255)
            .toString(16)
            .padStart(2, "0");
    return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

export function installBridge(api: Api) {
    window.excalidrawBridge = {
        async handle(method: string, params: string) {
            try {
                const op = ops[method];
                if (!op) {
                    throw new Error(`unknown method "${method}"`);
                }
                const result = await op(api, params ? JSON.parse(params) : {});
                if (DRAFT_TOOLS.has(method)) {
                    noteDraftChange();
                }
                return JSON.stringify({ ok: true, result: result ?? {} });
            } catch (e) {
                const error = e instanceof Error ? e.message : String(e);
                return JSON.stringify({ ok: false, error });
            }
        },
    };
}
