// The AI flow on the canvas: the AI button (in the toolbar, and next to the selection), the input
// it opens, and the working / done / failed states. The request goes to the Swift shell (see the AI
// messages in native.ts); the page never talks to the server. While it runs, the AI's tools work on
// a draft (draft.ts) and the elements handed to it are locked (lock.ts).
// Design: Figma Canvas 1–4 and 7–10, and the agent-drawn A1–A4 (docs/figma/README.md).
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToBlob,
  getCommonBounds,
  getSceneVersion,
} from "@excalidraw/excalidraw";
import type { ExcalidrawFrameElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { bytesToBase64 } from "./bridge";
import { applyDraft, closeDraft, openDraft, type Draft } from "./draft";
import { lockForRequest, unlockAfterRequest } from "./lock";
import { postNative, type AiErrorKind } from "./native";
import { openSetup } from "./panels";
import "./ai.css";

type Api = ExcalidrawImperativeAPI;

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/** What the AI UI follows on the canvas; read again on every canvas change. */
type CanvasView = {
  selectedIds: string[];
  /** The selected elements' bounds on screen, or null when nothing is selected. */
  selection: Box | null;
  /** The bounds on screen of the elements handed to the running request. */
  handedOver: Box | null;
  editingText: boolean;
  /** The canvas on screen: the window without the title bar, status bar and sidebar. */
  area: Box;
};

type Toast = {
  icon: "ai" | "error";
  message: string;
  action?: "undo" | "retry" | "setup";
};

type Phase =
  | { name: "idle" }
  | { name: "input" }
  | { name: "working"; ids: string[] }
  | { name: "toast"; toast: Toast };

type AiRequest = {
  text: string;
  ids: string[];
};

/** Excalidraw draws the selection outline 4 px outside the selected elements. */
const SELECTION_PADDING = 4;
/** Figma Canvas 2: the floating AI button sits 8 px right of the selection outline, 36 px above its top. */
const FLOATING_BUTTON_GAP_X = 8;
const FLOATING_BUTTON_RISE = 36;
/** Figma Canvas 3: the input sits 12 px under the selection outline. */
const INPUT_GAP = 12;
const INPUT_WIDTH = 460;
const INPUT_HEIGHT = 44;
const FLOATING_BUTTON_SIZE = 28;
/** Figma Canvas 7: the loading placeholder starts 33 px under the handed-over elements. */
const PLACEHOLDER_GAP = 33;
/** Keeps the input inside the canvas when the selection is near an edge. */
const WINDOW_MARGIN = 16;

/** Claude scales larger images down to this long edge anyway. */
const SCREENSHOT_MAX_SIZE = 1568;
/** Canvas units of surroundings around the selection in the screenshot. */
const SCREENSHOT_MARGIN = 40;

const TEXT = {
  ai: "AI",
  input: "Ask AI",
  placeholderWithSelection: "Ask AI about the selection…",
  placeholder: "Ask AI…",
  microphone: "Voice input",
  send: "Send",
  working: "AI is working…",
  cancel: "Cancel",
  actions: { undo: "Undo", retry: "Try Again", setup: "Open Setup" },
};

/** Failed requests. busy, usage_limit, unexpected_tools and cancelled are the agent-drawn A1–A4. */
const FAILURES: Record<AiErrorKind, Toast> = {
  agent_failed: { icon: "error", message: "The AI request failed", action: "retry" },
  // No design of its own: shown like agent_failed, without Try Again (it would fail the same way).
  bad_request: { icon: "error", message: "The AI request failed" },
  claude_code_unavailable: { icon: "error", message: "Claude Code isn’t ready", action: "setup" },
  busy: { icon: "error", message: "The AI is still working on another request." },
  usage_limit: { icon: "error", message: "You’ve reached your Claude usage limit. Try again later." },
  unexpected_tools: { icon: "error", message: "The AI was given tools Invic doesn’t allow. Update Invic." },
  cancelled: { icon: "ai", message: "Cancelled. Nothing on the canvas was changed." },
};

export function AiPanel({ api }: { api: Api }) {
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [draft, setDraft] = useState("");
  const [lastRequest, setLastRequest] = useState<AiRequest | null>(null);
  /** Cancel was pressed during the current request (it can be before the aiSend went out). */
  const cancelPressed = useRef(false);
  const view = useCanvasView(api, phase.name === "working" ? phase.ids : []);
  const toolbarRow = useToolbarRow();
  const isWorking = phase.name === "working";
  const offersUndo = phase.name === "toast" && phase.toast.action === "undo";

  // The shell's answer (see the AI messages in native.ts). Only a running request takes it.
  useEffect(() => {
    if (!isWorking) {
      return;
    }

    const handedOverIds = phase.name === "working" ? phase.ids : [];
    const onResult = (e: Event) => {
      // Exactly one result ends a request, even while its apply waits for a gesture.
      window.removeEventListener("ai-result", onResult);
      const toast = toastFor((e as CustomEvent<unknown>).detail);
      const done = toast.action === "undo";
      // Closed now, so no tool call reaches the draft while the apply waits for a gesture.
      const draft = closeDraft();
      afterGesture(api, () => {
        const changed = endRequest(api, draft, handedOverIds, done);
        if (done && !changed) {
          delete toast.action;
        }
        setPhase({ name: "toast", toast });
      });
    };
    window.addEventListener("ai-result", onResult);
    return () => window.removeEventListener("ai-result", onResult);
    // phase.ids does not change while the request runs.
  }, [api, isWorking]);

  // Undo stays only until the next change on the canvas, the selection included (Excalidraw makes
  // a selection change its own undo step); after that it would undo the user's step instead.
  useEffect(() => {
    if (!offersUndo) {
      return;
    }

    const versionAtResult = sceneVersion(api);
    const selectionAtResult = selectionKey(api);
    return api.onChange(() => {
      const unchanged = sceneVersion(api) === versionAtResult && selectionKey(api) === selectionAtResult;
      if (unchanged) {
        return;
      }
      setPhase((current) => {
        if (current.name !== "toast") {
          return current;
        }
        return { name: "toast", toast: { icon: current.toast.icon, message: current.toast.message } };
      });
    });
  }, [api, offersUndo]);

  // Excalidraw only takes keys while its container has the focus: give it back when the input
  // closes (Escape, Send, the AI button).
  const inputWasOpen = useRef(false);
  useEffect(() => {
    if (inputWasOpen.current && phase.name !== "input") {
      focusCanvas();
    }
    inputWasOpen.current = phase.name === "input";
  }, [phase.name]);

  const send = async (request: AiRequest) => {
    setLastRequest(request);
    setPhase({ name: "working", ids: request.ids });
    cancelPressed.current = false;
    // The draft is taken before the lock, so it holds the elements as they are, unlocked.
    openDraft(api);
    lockForRequest(api, request.ids);
    let screenshot: string;
    try {
      screenshot = await takeScreenshot(api, request.ids);
    } catch (e) {
      console.error("AI request: the screenshot failed", e);
      endRequest(api, closeDraft(), request.ids, false);
      setPhase({ name: "toast", toast: FAILURES.agent_failed });
      return;
    }

    // The app has nothing to cancel yet, so the page answers the Cancel itself.
    if (cancelPressed.current) {
      endRequest(api, closeDraft(), request.ids, false);
      setPhase({ name: "toast", toast: FAILURES.cancelled });
      return;
    }

    postNative({ type: "aiSend", request: request.text, selectedIds: request.ids, screenshot });
  };

  const cancel = () => {
    cancelPressed.current = true;
    postNative({ type: "aiCancel" });
  };

  const toggleInput = () => {
    // While a request runs there is nothing to open: the page sends one request at a time.
    if (phase.name === "working") {
      return;
    }
    setPhase(phase.name === "input" ? { name: "idle" } : { name: "input" });
  };

  const sendDraft = () => {
    const text = draft.trim();
    if (!text) {
      return;
    }
    setDraft("");
    send({ text, ids: view.selectedIds });
  };

  const runToastAction = (action: Toast["action"]) => {
    setPhase({ name: "idle" });
    if (action === "undo") {
      document.querySelector<HTMLButtonElement>('[data-testid="button-undo"]')?.click();
    }
    if (action === "retry" && lastRequest) {
      const existing = new Set(api.getSceneElements().map((e) => e.id));
      send({ text: lastRequest.text, ids: lastRequest.ids.filter((id) => existing.has(id)) });
    }
    if (action === "setup") {
      openSetup();
    }
  };

  const isResting = phase.name === "idle" || phase.name === "toast";
  const showFloatingButton = !!view.selection && !view.editingText && isResting;

  return (
    <>
      {toolbarRow &&
        createPortal(
          <>
            <div className="App-toolbar__divider" />
            <button
              className="ai-button"
              aria-label={TEXT.ai}
              aria-expanded={phase.name === "input"}
              onClick={toggleInput}
            >
              {SparklesIcon}
            </button>
          </>,
          toolbarRow,
        )}
      {showFloatingButton && view.selection && (
        <button
          className="ai-floating-button"
          aria-label={TEXT.ai}
          style={floatingButtonPosition(view.selection, view.area)}
          onMouseDown={keepFocus}
          onClick={() => setPhase({ name: "input" })}
        >
          {SparklesIcon}
        </button>
      )}
      {phase.name === "input" && (
        <AiInput
          draft={draft}
          selectedCount={view.selectedIds.length}
          selection={view.selection}
          area={view.area}
          onDraft={setDraft}
          onSend={sendDraft}
          onClose={() => setPhase({ name: "idle" })}
        />
      )}
      {phase.name === "working" && view.handedOver && <LockedSelection box={view.handedOver} />}
      {phase.name === "working" && view.handedOver && (
        <div
          className="ai-placeholder"
          style={{ left: view.handedOver.left, top: view.handedOver.bottom + PLACEHOLDER_GAP }}
        >
          {LoadingStatusIcon}
          <div className="ai-placeholder-row" />
          <div className="ai-placeholder-row" />
          <div className="ai-placeholder-row" />
          <div className="ai-placeholder-row" />
        </div>
      )}
      {/* Always mounted: screen readers announce what appears in a live region, not a region that
          appears already filled. */}
      <div role="status" onMouseDown={keepFocus}>
        {phase.name === "working" && (
          <div className="ai-pill">
            {SpinnerIcon}
            <span className="ai-pill-label">{TEXT.working}</span>
            <div className="ai-divider" />
            <button className="ai-pill-cancel" onClick={cancel}>
              {TEXT.cancel}
            </button>
          </div>
        )}
        {phase.name === "toast" && (
          <div className={`ai-toast${phase.toast.action ? "" : " no-action"}`}>
            {phase.toast.icon === "ai" ? SparklesIcon : ErrorIcon}
            <span className="ai-toast-message">{phase.toast.message}</span>
            {phase.toast.action && (
              <>
                <div className="ai-divider" />
                <button className="ai-toast-action" onClick={() => runToastAction(phase.toast.action)}>
                  {TEXT.actions[phase.toast.action]}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function AiInput(props: {
  draft: string;
  selectedCount: number;
  selection: Box | null;
  area: Box;
  onDraft: (text: string) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const { draft, selectedCount, selection, area } = props;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
      e.preventDefault();
      e.stopPropagation();
      props.onSend();
    }
  };

  // On the whole input, so Escape also works after clicking one of its buttons.
  const closeOnEscape = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !isComposing(e)) {
      e.stopPropagation();
      props.onClose();
    }
  };

  // Clicks on the chip, the padding or the buttons leave the keyboard in the text field.
  const keepFocusInField = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement) {
      return;
    }
    e.preventDefault();
  };

  // Near the selection, or centred at the bottom when nothing is selected (Figma Canvas 3 and 4).
  // ponytail: clamped into the canvas; a selection that is off screen pulls the input to the edge.
  const maxLeft = area.right - INPUT_WIDTH - WINDOW_MARGIN;
  const maxTop = area.bottom - INPUT_HEIGHT - WINDOW_MARGIN;
  const position = selection
    ? {
        left: clamp(selection.left - SELECTION_PADDING, area.left + WINDOW_MARGIN, maxLeft),
        top: clamp(selection.bottom + SELECTION_PADDING + INPUT_GAP, area.top + WINDOW_MARGIN, maxTop),
      }
    : undefined;

  return (
    <div
      className={`ai-input${selection ? "" : " centred"}`}
      style={position}
      onKeyDown={closeOnEscape}
      onMouseDown={keepFocusInField}
    >
      {selectedCount > 0 && <span className="ai-chip">{selectedCount} selected</span>}
      <input
        autoFocus
        aria-label={TEXT.input}
        value={draft}
        placeholder={selectedCount > 0 ? TEXT.placeholderWithSelection : TEXT.placeholder}
        onChange={(e) => props.onDraft(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {/* Drawn but not wired yet: voice input is part 8. */}
      <button className="ai-icon-button" aria-label={TEXT.microphone}>
        {MicIcon}
      </button>
      <button
        className="ai-icon-button ai-send"
        aria-label={TEXT.send}
        disabled={!draft.trim()}
        onClick={props.onSend}
      >
        {SendIcon}
      </button>
    </div>
  );
}

/** Canvas / Locked selection, 4 px outside the handed-over elements like Excalidraw's selection outline. */
function LockedSelection({ box }: { box: Box }) {
  const width = box.right - box.left + SELECTION_PADDING * 2;
  const height = box.bottom - box.top + SELECTION_PADDING * 2;

  // 1 px dashed #3c69fd at 60%. CSS `dashed` draws 3 px dashes; Figma's are 4 on, 4 off.
  return (
    <div
      className="ai-locked"
      style={{ left: box.left - SELECTION_PADDING, top: box.top - SELECTION_PADDING, width, height }}
    >
      <svg width={width} height={height} aria-hidden="true">
        <rect x="0.5" y="0.5" width={Math.max(width - 1, 0)} height={Math.max(height - 1, 0)} />
      </svg>
      <div className="ai-lock-badge">{LockIcon}</div>
    </div>
  );
}

/** Enter or Escape that confirms or cancels an input method's candidate (Chinese, Japanese…). */
function isComposing(e: KeyboardEvent) {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/** Keeps the keyboard where it is (the canvas or the input) when an AI button is clicked. */
function keepFocus(e: MouseEvent) {
  e.preventDefault();
}

function focusCanvas() {
  document.querySelector<HTMLElement>(".excalidraw-container")?.focus({ preventScroll: true });
}

/** Figma Canvas 2: 8 px right of the selection outline, 36 px above it; kept inside the canvas. */
function floatingButtonPosition(selection: Box, area: Box) {
  const maxLeft = area.right - FLOATING_BUTTON_SIZE - WINDOW_MARGIN;
  const maxTop = area.bottom - FLOATING_BUTTON_SIZE - WINDOW_MARGIN;
  return {
    left: clamp(selection.right + SELECTION_PADDING + FLOATING_BUTTON_GAP_X, area.left + WINDOW_MARGIN, maxLeft),
    top: clamp(selection.top - SELECTION_PADDING - FLOATING_BUTTON_RISE, area.top + WINDOW_MARGIN, maxTop),
  };
}

/** The Done toast's text when the model ended without a final message. */
const DONE_WITHOUT_MESSAGE = "Done.";

/** The shell's ai_result (see native.ts). Anything that isn't one of its shapes counts as agent_failed. */
function toastFor(result: unknown): Toast {
  const fields = typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
  // The model can end without a final text; the work is still done.
  if (fields.status === "done") {
    const hasMessage = typeof fields.message === "string" && fields.message !== "";
    const message = hasMessage ? (fields.message as string) : DONE_WITHOUT_MESSAGE;
    return { icon: "ai", message, action: "undo" };
  }
  const kind = typeof fields.error === "string" ? fields.error : "";
  const toast = kind in FAILURES ? FAILURES[kind as AiErrorKind] : FAILURES.agent_failed;
  return { ...toast };
}

/**
 * Runs `run` now, or once the user's drag, resize, drawing or box selection ends. Applying in the
 * middle of one would cut it short (the selection changes under it) and fold it into the AI's undo
 * step.
 */
function afterGesture(api: Api, run: () => void) {
  if (!isGestureRunning(api)) {
    run();
    return;
  }

  const stop = api.onChange(() => {
    if (isGestureRunning(api)) {
      return;
    }
    stop();
    run();
  });
}

function isGestureRunning(api: Api) {
  const state = api.getAppState();
  const drawing = !!state.newElement || !!state.multiElement || !!state.selectionElement;
  return state.selectedElementsAreBeingDragged || state.isResizing || state.isRotating || drawing;
}

/**
 * Ends the request on the canvas: the lock comes off, and the draft lands (done) or is thrown away.
 * Returns whether the canvas changed.
 */
function endRequest(api: Api, draft: Draft | null, handedOverIds: string[], done: boolean): boolean {
  const stillLocked = unlockAfterRequest(api);
  // Another drawing replaced the canvas meanwhile (draft.ts discardDrafts): leave it alone.
  if (draft?.discarded) {
    return false;
  }

  const selected = selectedIds(api);
  if (done) {
    const changed = !!draft && applyDraft(api, draft, stillLocked);
    // A finished request shows its result, not the selection it was about (Figma Canvas 8);
    // what the user selected during the request stays selected.
    const kept = selected.filter((id) => !handedOverIds.includes(id));
    if (kept.length !== selected.length) {
      selectElements(api, kept);
    }
    return changed;
  }

  // Failed or cancelled: the canvas is as it was, the selection included (Figma Canvas 9, A1),
  // unless the user has selected something else meanwhile.
  if (!selected.length) {
    selectElements(api, handedOverIds);
  }
  return false;
}

function selectedIds(api: Api) {
  const { selectedElementIds } = api.getAppState();
  return Object.keys(selectedElementIds).filter((id) => selectedElementIds[id]);
}

function selectElements(api: Api, ids: string[]) {
  const existing = new Set(api.getSceneElements().map((e) => e.id));
  const kept = ids.filter((id) => existing.has(id));
  const selectedElementIds = Object.fromEntries(kept.map((id) => [id, true as const]));
  api.updateScene({
    appState: { selectedElementIds, selectedGroupIds: {} },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

function selectionKey(api: Api) {
  return Object.keys(api.getAppState().selectedElementIds).sort().join(",");
}

function sceneVersion(api: Api) {
  return getSceneVersion(api.getSceneElementsIncludingDeleted());
}

/**
 * Follows the selection and the view (scroll, zoom, window size) through Excalidraw's change
 * events; no polling, so the page still sleeps when nothing moves.
 */
function useCanvasView(api: Api, handedOverIds: string[]): CanvasView {
  const [view, setView] = useState(() => readCanvasView(api, handedOverIds));
  const handedOverKey = handedOverIds.join(",");

  useEffect(() => {
    const update = () => {
      const next = readCanvasView(api, handedOverIds);
      setView((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    update();
    const stopChange = api.onChange(update);
    const stopScroll = api.onScrollChange(update);
    return () => {
      stopChange();
      stopScroll();
    };
    // handedOverKey stands for handedOverIds (a new array on every render).
  }, [api, handedOverKey]);

  return view;
}

function readCanvasView(api: Api, handedOverIds: string[]): CanvasView {
  const appState = api.getAppState();
  const elements = api.getSceneElements();
  const selectedIds = elements.filter((e) => appState.selectedElementIds[e.id]).map((e) => e.id);
  return {
    selectedIds,
    selection: screenBounds(api, selectedIds),
    handedOver: screenBounds(api, handedOverIds),
    editingText: !!appState.editingTextElement,
    area: {
      left: appState.offsetLeft,
      top: appState.offsetTop,
      right: appState.offsetLeft + appState.width,
      bottom: appState.offsetTop + appState.height,
    },
  };
}

function screenBounds(api: Api, ids: string[]): Box | null {
  const wanted = new Set(ids);
  const chosen = api.getSceneElements().filter((e) => wanted.has(e.id));
  if (!chosen.length) {
    return null;
  }

  const [x1, y1, x2, y2] = getCommonBounds(chosen);
  const { scrollX, scrollY, offsetLeft, offsetTop } = api.getAppState();
  const zoom = api.getAppState().zoom.value;
  const toScreenX = (x: number) => (x + scrollX) * zoom + offsetLeft;
  const toScreenY = (y: number) => (y + scrollY) * zoom + offsetTop;
  return { left: toScreenX(x1), top: toScreenY(y1), right: toScreenX(x2), bottom: toScreenY(y2) };
}

/**
 * Excalidraw's toolbar has no place for extra buttons, so the AI button is put into the
 * toolbar's row with a portal. The row is looked up again whenever Excalidraw re-renders.
 * ponytail: relies on Excalidraw's class names; if they change, the AI button disappears.
 */
function useToolbarRow(): Element | null {
  const [row, setRow] = useState<Element | null>(null);

  useEffect(() => {
    const find = () => setRow(document.querySelector(".App-toolbar > .Stack_horizontal"));
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true });
    find();
    return () => observer.disconnect();
  }, []);

  return row;
}

/**
 * The picture sent with a request: the selection plus a margin, or what is visible when
 * nothing is selected; light theme, at most SCREENSHOT_MAX_SIZE on the long edge.
 */
async function takeScreenshot(api: Api, ids: string[]): Promise<string> {
  const appState = api.getAppState();
  const zoom = appState.zoom.value;
  const elements = api.getSceneElements();
  const wanted = new Set(ids);
  const selected = elements.filter((e) => wanted.has(e.id));

  let area;
  if (selected.length) {
    const [x1, y1, x2, y2] = getCommonBounds(selected);
    area = {
      x: x1 - SCREENSHOT_MARGIN,
      y: y1 - SCREENSHOT_MARGIN,
      width: x2 - x1 + SCREENSHOT_MARGIN * 2,
      height: y2 - y1 + SCREENSHOT_MARGIN * 2,
    };
  } else {
    area = {
      x: -appState.scrollX,
      y: -appState.scrollY,
      width: appState.width / zoom,
      height: appState.height / zoom,
    };
  }

  // Excalidraw crops an export to the frame it is given; a frame that is not on the canvas crops
  // it to `area`. The frame is made from a rectangle because converting a frame skeleton
  // ignores x or y when it is 0. The export leaves out elements inside other frames, so they are
  // passed as if they were not in one.
  const [shape] = convertToExcalidrawElements([{ type: "rectangle", ...area }]);
  const crop: ExcalidrawFrameElement = { ...shape, type: "frame", name: null };
  const blob = await exportToBlob({
    elements: elements.map((e) => (e.frameId ? { ...e, frameId: null } : e)),
    appState: {
      exportBackground: true,
      exportWithDarkMode: false,
      viewBackgroundColor: appState.viewBackgroundColor,
    },
    files: api.getFiles(),
    exportingFrame: crop,
    // The detail the user sees (the zoom), at most SCREENSHOT_MAX_SIZE on the long edge.
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(zoom, SCREENSHOT_MAX_SIZE / Math.max(width, height));
      return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
    },
    mimeType: "image/png",
  });
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

// Icons from docs/figma/icons (16 px; strokes use currentColor).
const SPARKLES_PATH =
  "M10.6667 12C11.0203 12 11.3594 12.1405 11.6095 12.3905C11.8595 12.6406 12 12.9797 12 13.3333C12 12.9797 12.1405 12.6406 12.3905 12.3905C12.6406 12.1405 12.9797 12 13.3333 12C12.9797 12 12.6406 11.8595 12.3905 11.6095C12.1405 11.3594 12 11.0203 12 10.6667C12 11.0203 11.8595 11.3594 11.6095 11.6095C11.3594 11.8595 11.0203 12 10.6667 12ZM10.6667 4C11.0203 4 11.3594 4.14048 11.6095 4.39052C11.8595 4.64057 12 4.97971 12 5.33333C12 4.97971 12.1405 4.64057 12.3905 4.39052C12.6406 4.14048 12.9797 4 13.3333 4C12.9797 4 12.6406 3.85952 12.3905 3.60948C12.1405 3.35943 12 3.02029 12 2.66667C12 3.02029 11.8595 3.35943 11.6095 3.60948C11.3594 3.85952 11.0203 4 10.6667 4ZM6 12C6 10.9391 6.42143 9.92172 7.17157 9.17157C7.92172 8.42143 8.93913 8 10 8C8.93913 8 7.92172 7.57857 7.17157 6.82843C6.42143 6.07828 6 5.06087 6 4C6 5.06087 5.57857 6.07828 4.82843 6.82843C4.07828 7.57857 3.06087 8 2 8C3.06087 8 4.07828 8.42143 4.82843 9.17157C5.57857 9.92172 6 10.9391 6 12Z";

const SparklesIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={SPARKLES_PATH} />
  </svg>
);

/** The mic glyph sits in the 16 px slot with Figma's inset (8.33% 20.83% 12.5%). */
const MicIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g transform="translate(2.8333 0.8333)">
      <path d="M3.16667 2.5C3.16667 1.96957 3.37738 1.46086 3.75245 1.08579C4.12753 0.710714 4.63623 0.5 5.16667 0.5C5.6971 0.5 6.20581 0.710714 6.58088 1.08579C6.95595 1.46086 7.16667 1.96957 7.16667 2.5V5.83333C7.16667 6.36377 6.95595 6.87247 6.58088 7.24755C6.20581 7.62262 5.6971 7.83333 5.16667 7.83333C4.63623 7.83333 4.12753 7.62262 3.75245 7.24755C3.37738 6.87247 3.16667 6.36377 3.16667 5.83333V2.5Z" />
      <path d="M0.5 5.83333C0.5 7.07101 0.991665 8.258 1.86683 9.13316C2.742 10.0083 3.92899 10.5 5.16667 10.5C6.40434 10.5 7.59133 10.0083 8.4665 9.13316C9.34167 8.258 9.83333 7.07101 9.83333 5.83333" />
      <path d="M2.5 13.1667H7.83333" />
      <path d="M5.16667 10.5V13.1667" />
    </g>
  </svg>
);

const SendIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.33333"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M8 3.33333V12.6667M4 7.33333L8 3.33333L12 7.33333" />
  </svg>
);

const ErrorIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="#E03131"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M8 6V8.66667M8 10.6667H8.00667M6.90867 2.394L1.50467 11.4167C1.39326 11.6096 1.33431 11.8283 1.33367 12.0511C1.33304 12.2739 1.39073 12.4929 1.50103 12.6865C1.61133 12.88 1.77038 13.0414 1.96236 13.1544C2.15434 13.2674 2.37257 13.3282 2.59533 13.3307H13.4047C13.6273 13.3281 13.8454 13.2673 14.0373 13.1543C14.2292 13.0413 14.3882 12.8801 14.4985 12.6867C14.6088 12.4932 14.6665 12.2743 14.6659 12.0516C14.6654 11.8289 14.6066 11.6102 14.4953 11.4173L9.09133 2.39333C8.97764 2.20567 8.81747 2.0505 8.6263 1.9428C8.43513 1.8351 8.21942 1.77852 8 1.77852C7.78058 1.77852 7.56487 1.8351 7.3737 1.9428C7.18253 2.0505 7.02236 2.20567 6.90867 2.39333V2.394Z" />
  </svg>
);

/** 14 px in the working pill: the 16 px spinner glyph (inset 12.5%) drawn at 14/16 scale. */
const SpinnerIcon = (
  <svg
    className="ai-spinner"
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.46667"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g transform="translate(1.2667 1.2667)">
      <path d="M6.73333 0.733333V3.4" />
      <path opacity="0.9" d="M11 2.46667L9.06667 4.4" />
      <path opacity="0.8" d="M12.7333 6.73333H10.0667" />
      <path opacity="0.65" d="M11 11L9.06667 9.06667" />
      <path opacity="0.5" d="M6.73333 12.7333V10.0667" />
      <path opacity="0.4" d="M2.46667 11L4.4 9.06667" />
      <path opacity="0.3" d="M0.733333 6.73333H3.4" />
      <path opacity="0.2" d="M2.46667 2.46667L4.4 4.4" />
    </g>
  </svg>
);

/** Canvas / Locked selection's badge: icon/lock at 12 px, white on the accent colour. */
const LockIcon = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    stroke="#FFFFFF"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g transform="translate(2.6664 1.5)">
      <path d="M8.1672 5.3336H2.5C1.96957 5.3336 1.46086 5.54431 1.08579 5.91939C0.710714 6.29446 0.5 6.80317 0.5 7.3336V10.3336C0.5 10.864 0.710714 11.3727 1.08579 11.7478C1.46086 12.1229 1.96957 12.3336 2.5 12.3336H8.1672C8.69763 12.3336 9.20634 12.1229 9.58141 11.7478C9.95649 11.3727 10.1672 10.864 10.1672 10.3336V7.3336C10.1672 6.80317 9.95649 6.29446 9.58141 5.91939C9.20634 5.54431 8.69763 5.3336 8.1672 5.3336Z" />
      <path d="M5.3336 9.6664C5.44519 9.66986 5.55634 9.65087 5.66045 9.61055C5.76456 9.57023 5.85951 9.50942 5.93966 9.4317C6.01982 9.35399 6.08355 9.26097 6.12707 9.15816C6.17059 9.05535 6.19302 8.94484 6.19302 8.8332C6.19302 8.72156 6.17059 8.61105 6.12707 8.50824C6.08355 8.40543 6.01982 8.31241 5.93966 8.2347C5.85951 8.15699 5.76456 8.09617 5.66045 8.05585C5.55634 8.01553 5.44519 7.99654 5.3336 8C5.11709 8.00671 4.9117 8.09743 4.76092 8.25296C4.61014 8.40848 4.52582 8.61659 4.52582 8.8332C4.52582 9.04981 4.61014 9.25792 4.76092 9.41344C4.9117 9.56897 5.11709 9.65969 5.3336 9.6664Z" />
      <path d="M2.6672 5.1664V2.8336C2.6672 1.5448 3.8608 0.5 5.3336 0.5C6.8064 0.5 8 1.5448 8 2.8336V5.1664" />
    </g>
  </svg>
);

/** The placeholder's status line: sparkles and three dots (AI Loading Placeholder, 49×16). */
const LoadingStatusIcon = (
  <svg width="49" height="16" viewBox="0 0 49 16" fill="none" aria-hidden="true">
    <path d={SPARKLES_PATH} stroke="#3C69FD" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="24.5" cy="8" r="2.5" fill="#3C69FD" />
    <circle cx="35.5" cy="8" r="2.5" fill="#3C69FD" fillOpacity="0.55" />
    <circle cx="46.5" cy="8" r="2.5" fill="#3C69FD" fillOpacity="0.25" />
  </svg>
);
