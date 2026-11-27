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
// Elements are handled structurally, as in bridge.ts.
type El = any;

/**
 * The elements this request locked, with the versionNonce of their locked copy. Elements the user
 * had locked themselves are not in it and stay locked.
 */
const locked = new Map<string, number>();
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
  relock(api);

  stopGuard = api.onChange((elements, appState) => guard(api, elements, appState.selectedElementIds));
}

/** Releases the lock; the elements are as they were, the same version included. */
export function unlockAfterRequest(api: Api) {
  stopGuard?.();
  stopGuard = undefined;
  if (!locked.size) {
    return;
  }

  const elements = api
    .getSceneElementsIncludingDeleted()
    .map((e) => (locked.has(e.id) ? { ...e, locked: false } : e));
  locked.clear();
  api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
}

/** Another drawing replaced the canvas: its elements were never locked by this request. */
export function forgetRequestLock() {
  stopGuard?.();
  stopGuard = undefined;
  locked.clear();
}

/** The lock is not part of the drawing: this is what gets saved (⌘S, the recovery copy). */
export function withoutRequestLock(elements: readonly El[]): El[] {
  return elements.map((e) => (locked.has(e.id) ? { ...e, locked: false } : e));
}

/**
 * Excalidraw still has ways to reach a locked element:
 * - "Unlock" / "Unlock all elements" in the context menu, and right-click selects it: lock it
 *   again and take it out of the selection.
 * - The user's own ⌘Z (or an arrow bound to it) changes it while it is locked, so Excalidraw's undo
 *   snapshot now holds a copy with `locked: true`, which a later ⌘Z would bring back. Such an
 *   element is released for good, with a new version so the snapshot gets the unlocked copy. The
 *   user changed it, so the draft drops the AI's change to it anyway (draft.ts, conflict rule).
 */
function guard(api: Api, elements: readonly El[], selectedElementIds: Record<string, true>) {
  const touched = elements.filter((e) => locked.has(e.id) && e.locked && e.versionNonce !== locked.get(e.id));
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

  api.updateScene({ elements, appState: { selectedElementIds }, captureUpdate: CaptureUpdateAction.NEVER });
}
