// While the AI works, the elements handed to it are locked against the user's edits (Figma Canvas 7,
// component "Canvas / Locked selection"); the rest of the canvas stays editable.
//
// The lock is Excalidraw's own `locked` flag, because only that keeps an element out of clicks,
// box and ⌘A selection and the eraser. It is set on copies that keep `version` and `versionNonce`:
// Excalidraw's store, undo history and scene version all look at those, so the lock never becomes
// an undo step, never marks the note edited and never makes the draft (draft.ts) think the element
// changed. It is taken out again wherever the scene is serialised (withoutRequestLock).
// Experiment: docs/experiments/draft-apply.mjs.
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

type Api = ExcalidrawImperativeAPI;
// biome-ignore lint/suspicious/noExplicitAny: elements are handled structurally, as in bridge.ts
type El = any;

/**
 * The elements this request locked, with the versionNonce of their locked copy. Elements the user
 * had locked themselves are not in it and stay locked.
 */
const locked = new Map<string, number>();
/** Every element on the canvas when the lock was set; a newer one carrying the lock is a copy. */
let idsAtLock = new Set<string>();
let stopGuard: (() => void) | undefined;

export function lockForRequest(api: Api, ids: string[]) {
    const wanted = new Set(ids);
    const lockable = api.getSceneElements().filter((e) => wanted.has(e.id) && !e.locked);
    if (!lockable.length) {
        return;
    }

    // They were the selection: deselected, so no handles and no properties panel for them.
    api.updateScene({
        appState: { selectedElementIds: {}, selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.NEVER,
    });
    for (const element of lockable) {
        locked.set(element.id, element.versionNonce);
    }
    idsAtLock = new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id));
    relock(api);

    stopGuard = api.onChange((elements, appState) =>
        guard(api, elements, appState.selectedElementIds),
    );
}

/**
 * Releases the lock; the elements are as they were, the same version included. Returns the ids
 * that stayed locked the whole request (the user could not change them; see applyDraft).
 */
export function unlockAfterRequest(api: Api): string[] {
    stopGuard?.();
    stopGuard = undefined;
    const stillLocked = [...locked.keys()];
    if (!locked.size) {
        return stillLocked;
    }

    const elements = api
        .getSceneElementsIncludingDeleted()
        .map((e) => (locked.has(e.id) ? { ...e, locked: false } : e));
    locked.clear();
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    return stillLocked;
}

/** Another drawing replaced the canvas: its elements were never locked by this request. */
export function forgetRequestLock() {
    stopGuard?.();
    stopGuard = undefined;
    locked.clear();
}

/** The lock is not part of the drawing: this is what gets saved (autosave, ⌘S, the recovery copy). */
export function withoutRequestLock(elements: readonly El[]): El[] {
    return elements.map((e) => (locked.has(e.id) ? { ...e, locked: false } : e));
}

/** Excalidraw's clipboard text (⌘C, ⌘X) without the request's lock; any other text as it is. */
export function clipboardWithoutRequestLock(text: string): string {
    let data: { type?: unknown; elements?: unknown } | null;
    try {
        data = JSON.parse(text);
    } catch {
        // Plain text, not Excalidraw's clipboard JSON: nothing to strip.
        return text;
    }

    if (data?.type !== "excalidraw/clipboard" || !Array.isArray(data.elements)) {
        return text;
    }
    return JSON.stringify({ ...data, elements: withoutRequestLock(data.elements) });
}

/**
 * Excalidraw still has ways to reach a locked element:
 * - "Unlock" / "Unlock all elements" in the context menu, and right-click selects it: lock it
 *   again and take it out of the selection.
 * - The user's own ⌘Z (or an arrow bound to it) changes it while it is locked, so Excalidraw's undo
 *   snapshot now holds a copy with `locked: true`, which a later ⌘Z would bring back. Such an
 *   element is released for good, with a new version so the snapshot gets the unlocked copy. The
 *   user changed it, so the draft drops the AI's change to it anyway (draft.ts, conflict rule).
 * - Duplicating or pasting a frame copies its locked children with the lock. Such copies are
 *   released the same way. ponytail: this also unlocks a copy of an element the user had locked
 *   themselves (made during a request); telling them apart would need the copy's source.
 */
function guard(api: Api, elements: readonly El[], selectedElementIds: Record<string, true>) {
    const touched = elements.filter((e) => {
        const changedWhileLocked = locked.has(e.id) && e.versionNonce !== locked.get(e.id);
        const copyWithTheLock = !idsAtLock.has(e.id);
        return e.locked && (changedWhileLocked || copyWithTheLock);
    });
    if (touched.length) {
        const released = new Set(touched.map((e) => e.id));
        for (const id of released) {
            locked.delete(id);
        }
        const next = api
            .getSceneElementsIncludingDeleted()
            .map((e) => (released.has(e.id) ? newElementWith(e, { locked: false }) : e));
        api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
    }

    const unlocked = elements.some((e) => locked.has(e.id) && !e.locked);
    const selected = [...locked.keys()].some((id) => selectedElementIds[id]);
    if (unlocked || selected) {
        relock(api);
    }
}

function relock(api: Api) {
    const elements = api.getSceneElementsIncludingDeleted().map((e) => {
        if (!locked.has(e.id) || e.locked) {
            return e;
        }
        locked.set(e.id, e.versionNonce);
        return { ...e, locked: true };
    });
    const selectedElementIds = { ...api.getAppState().selectedElementIds };
    for (const id of locked.keys()) {
        delete selectedElementIds[id];
    }

    api.updateScene({
        elements,
        appState: { selectedElementIds },
        captureUpdate: CaptureUpdateAction.NEVER,
    });
}
