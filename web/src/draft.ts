// The AI's draft: while a request runs, the canvas tools (bridge.ts) read and write a copy of the
// scene instead of the canvas. On "done" the draft's changes land on the canvas in one undo step;
// on any failure or Cancel the draft is thrown away and the canvas is untouched.
// Experiment: docs/experiments/draft-apply.mjs.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

type Api = ExcalidrawImperativeAPI;
// Elements are handled structurally, as in bridge.ts.
type El = any;

export type Draft = {
  /** The scene the tools work on, deleted elements included (like getSceneElementsIncludingDeleted). */
  elements: El[];
  /** Images the tools added (mermaid); they go to the canvas with the elements. */
  files: Record<string, BinaryFileData>;
  /** The canvas when the request started: element object and versionNonce by id. */
  base: Map<string, { element: El; versionNonce: number }>;
  /** A tool asked to zoom to the result (add_elements / add_mermaid with zoom_to_fit). */
  zoomOnApply: boolean;
};

let current: Draft | null = null;

export function openDraft(api: Api) {
  const elements = [...api.getSceneElementsIncludingDeleted()];
  const base = new Map(elements.map((e) => [e.id, { element: e, versionNonce: e.versionNonce }]));
  current = { elements, files: {}, base, zoomOnApply: false };
}

/**
 * The draft of the running request. The tools take it once, before they await anything, so a
 * tool that finishes after the request ended writes into a draft nobody applies.
 */
export function requireDraft(): Draft {
  if (!current) {
    throw new Error("No AI request is running: the canvas tools only work while the AI answers a request.");
  }
  return current;
}

/** Ends the request's draft and returns it (null if none was open). */
export function closeDraft(): Draft | null {
  const draft = current;
  current = null;
  return draft;
}

/**
 * Puts the draft's changes on the canvas in one updateScene, which Excalidraw records as one undo
 * step. Only what the tools changed is applied, onto the canvas as it is now, so the user's own
 * edits during the request stay.
 *
 * Conflict rule: an element the user changed or deleted during the request keeps the user's
 * version, and the AI's change to it is dropped. "Changed" means its versionNonce moved since the
 * request started; for a new element it means the id appeared on the canvas meanwhile.
 * ponytail: per element, so a dropped change can leave the AI's other changes half-connected
 * (an arrow the AI bound to a shape the user then moved); the upgrade is rebinding after apply.
 *
 * Returns whether anything landed on the canvas.
 */
export function applyDraft(api: Api, draft: Draft): boolean {
  const live = api.getSceneElementsIncludingDeleted();
  const liveNonce = new Map(live.map((e) => [e.id, e.versionNonce]));

  // The tools replace the objects they change; untouched elements are still the canvas's own.
  const accepted = new Map<string, El>();
  for (const element of draft.elements) {
    const before = draft.base.get(element.id);
    if (before?.element === element) {
      continue;
    }

    const userChangedIt = before?.versionNonce !== liveNonce.get(element.id);
    if (userChangedIt) {
      continue;
    }

    accepted.set(element.id, element);
  }
  if (!accepted.size) {
    return false;
  }

  const updated = live.map((e) => accepted.get(e.id) ?? e);
  const added = [...accepted.values()].filter((e) => !liveNonce.has(e.id));
  const files = Object.values(draft.files);
  if (files.length) {
    api.addFiles(files);
  }

  api.updateScene({ elements: [...updated, ...added], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  if (draft.zoomOnApply) {
    api.scrollToContent(undefined, { fitToContent: true, animate: false });
  }

  return true;
}
