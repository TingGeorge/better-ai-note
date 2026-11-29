// The AI's draft: while a request runs, the canvas tools (bridge.ts) read and write a copy of the
// scene instead of the canvas. On "done" the draft's changes land on the canvas in one undo step;
// on any failure or Cancel the draft is thrown away and the canvas is untouched.
// Experiment: docs/experiments/draft-apply.mjs.
import { CaptureUpdateAction, getCommonBounds } from "@excalidraw/excalidraw";
import type { BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

type Api = ExcalidrawImperativeAPI;
// biome-ignore lint/suspicious/noExplicitAny: elements are handled structurally, as in bridge.ts
type El = any;

export type Draft = {
    /** The scene the tools work on, deleted elements included (like getSceneElementsIncludingDeleted). */
    elements: El[];
    /** Images the tools added (mermaid); they go to the canvas with the elements. */
    files: Record<string, BinaryFileData>;
    /** The canvas when the request started: element object and versionNonce by id. */
    base: Map<string, { element: El; versionNonce: number }>;
    /** Another drawing replaced the canvas after the request ended: never apply it. */
    discarded: boolean;
};

/** Bookkeeping fields that change without the element looking any different. */
const BOOKKEEPING = new Set(["version", "versionNonce", "updated", "seed"]);
/** Fields by which an element points at another one: a pair is applied whole or not at all. */
const POINTERS = ["containerId", "frameId"];

let current: Draft | null = null;
/** Closed by a result, but its apply waits for the user's gesture to end (ai.tsx). */
let waiting: Draft | null = null;

export function openDraft(api: Api) {
    const elements = [...api.getSceneElementsIncludingDeleted()];
    const base = new Map(elements.map((e) => [e.id, { element: e, versionNonce: e.versionNonce }]));
    current = { elements, files: {}, base, discarded: false };
}

/**
 * The draft of the running request. The tools take it once, before they await anything, so a
 * tool that finishes after the request ended writes into a draft nobody applies.
 */
export function requireDraft(): Draft {
    if (!current) {
        throw new Error(
            "No AI request is running: the canvas tools only work while the AI answers a request.",
        );
    }
    return current;
}

/** Ends the request's draft and returns it (null if none was open). */
export function closeDraft(): Draft | null {
    const draft = current;
    current = null;
    waiting = draft;
    return draft;
}

/** Another drawing replaces the canvas: the running draft and one still waiting to apply are dropped. */
export function discardDrafts() {
    current = null;
    if (waiting) {
        waiting.discarded = true;
    }
    waiting = null;
}

/**
 * Puts the draft's changes on the canvas in one updateScene, which Excalidraw records as one undo
 * step. Only what the tools changed is applied, onto the canvas as it is now, so the user's own
 * edits during the request stay. A change that leaves an element looking the same (or an element
 * the AI added and deleted again) is not a change: with nothing left, nothing is applied and no
 * undo step is made, so ⌘Z still undoes the user's own last step.
 *
 * Conflict rule: an element the user changed or deleted during the request keeps the user's
 * version, and the AI's change to it is dropped. "Changed" means its versionNonce moved since the
 * request started; for a new element it means the id appeared on the canvas meanwhile. The AI's
 * changes that point at a dropped element (a label in its container, an arrow bound to it, an
 * element in its frame, and the other way round) are dropped with it, until nothing more changes,
 * so no pair is left half-applied.
 *
 * `stillLocked`: elements locked for the whole request (lock.ts). The user could not change them,
 * so their versionNonce is not checked ("Unlock all elements" gives them a new one).
 *
 * Returns whether anything landed on the canvas.
 */
export function applyDraft(api: Api, draft: Draft, stillLocked: string[]): boolean {
    if (waiting === draft) {
        waiting = null;
    }
    if (draft.discarded) {
        return false;
    }

    const live = api.getSceneElementsIncludingDeleted();
    const liveNonce = new Map(live.map((e) => [e.id, e.versionNonce]));
    const trusted = new Set(stillLocked);

    // The tools replace the objects they change; untouched elements are still the canvas's own.
    const accepted = new Map<string, El>();
    const dropped = new Set<string>();
    for (const element of draft.elements) {
        const before = draft.base.get(element.id);
        if (before?.element === element) {
            continue;
        }

        const addedAndDeleted = !before && element.isDeleted;
        const looksTheSame = !!before && sameContent(before.element, element);
        if (addedAndDeleted || looksTheSame) {
            continue;
        }

        const userChangedIt =
            !trusted.has(element.id) && before?.versionNonce !== liveNonce.get(element.id);
        if (userChangedIt) {
            dropped.add(element.id);
            continue;
        }

        accepted.set(element.id, element);
    }
    dropPartners(accepted, dropped, [...live, ...draft.elements]);
    if (!accepted.size) {
        return false;
    }

    const updated = live.map((e) => accepted.get(e.id) ?? e);
    const added = [...accepted.values()].filter((e) => !liveNonce.has(e.id));
    const files = Object.values(draft.files);
    if (files.length) {
        api.addFiles(files);
    }

    api.updateScene({
        elements: [...updated, ...added],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    showIfOffScreen(
        api,
        [...accepted.values()].filter((e) => !e.isDeleted),
    );
    return true;
}

function sameContent(a: El, b: El): boolean {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
        if (!BOOKKEEPING.has(key) && JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
            return false;
        }
    }
    return true;
}

/**
 * Drops the accepted changes that point at a dropped element, or that a dropped element points
 * at (in the AI's version or in the canvas's), repeated until nothing more is dropped.
 * `versions`: the canvas's elements and the draft's, so both versions of each one count. Both
 * versions of an accepted one too: a child the AI takes out of a frame the user changed points at
 * that frame only in the canvas's version, and a frame has no pointer back to its children.
 */
function dropPartners(accepted: Map<string, El>, dropped: Set<string>, versions: readonly El[]) {
    const pointersById = new Map<string, string[]>();
    for (const element of versions) {
        pointersById.set(element.id, [
            ...(pointersById.get(element.id) ?? []),
            ...pointersOf(element),
        ]);
    }

    let more = dropped.size > 0;
    while (more) {
        more = false;
        for (const id of accepted.keys()) {
            const pointers = pointersById.get(id);
            if (!pointers) {
                throw new Error(`accepted element "${id}" is not among the versions`);
            }
            const pointsAtDropped = pointers.some((target) => dropped.has(target));
            const droppedPointsAtIt = [...dropped].some((d) => pointersById.get(d)?.includes(id));
            if (pointsAtDropped || droppedPointsAtIt) {
                accepted.delete(id);
                dropped.add(id);
                more = true;
            }
        }
    }
}

function pointersOf(element: El | undefined): string[] {
    if (!element) {
        return [];
    }

    const ids: string[] = [];
    for (const key of POINTERS) {
        if (element[key]) {
            ids.push(element[key]);
        }
    }
    for (const binding of [element.startBinding, element.endBinding]) {
        if (binding?.elementId) {
            ids.push(binding.elementId);
        }
    }
    for (const bound of element.boundElements ?? []) {
        ids.push(bound.id);
    }
    return ids;
}

/**
 * Leaves the view alone when the user can see any of what changed; otherwise scrolls (at the same
 * zoom) to the changed elements. ponytail: centres them; a result bigger than the view is shown
 * cut off rather than zoomed out.
 */
function showIfOffScreen(api: Api, changed: El[]) {
    if (!changed.length) {
        return;
    }

    const { scrollX, scrollY, width, height, zoom } = api.getAppState();
    const view = {
        left: -scrollX,
        top: -scrollY,
        right: -scrollX + width / zoom.value,
        bottom: -scrollY + height / zoom.value,
    };
    const anyVisible = changed.some((element) => {
        const [x1, y1, x2, y2] = getCommonBounds([element]);
        return x2 >= view.left && x1 <= view.right && y2 >= view.top && y1 <= view.bottom;
    });
    if (!anyVisible) {
        api.scrollToContent(changed, { animate: false });
    }
}
