// The AI flow on the canvas: the AI button (in the toolbar, and next to the selection), the input
// it opens, and the working / done / failed states. The request goes to the Swift shell (see the AI
// messages in native.ts); the page never talks to the server. While it runs, the AI's tools work on
// a draft (draft.ts) and the elements handed to it are locked (lock.ts).
// Voice input is dictation: the shell records, the text lands in the input, the user sends it.
// Design: Figma Canvas 1–10, and the agent-drawn A1–A6 and V1–V4 (docs/figma/README.md).

import {
    CaptureUpdateAction,
    convertToExcalidrawElements,
    exportToBlob,
    getCommonBounds,
    getSceneVersion,
} from "@excalidraw/excalidraw";
import type { ExcalidrawFrameElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type RefObject,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import { createPortal } from "react-dom";
import { bytesToBase64 } from "./bridge";
import {
    applyDraft,
    closeDraft,
    DRAFT_CHANGE_EVENT,
    type Draft,
    draftResultBounds,
    type Insets,
    openDraft,
} from "./draft";
import { lockForRequest, unlockAfterRequest } from "./lock";
import { type AiErrorKind, postNative, type VoiceError } from "./native";
import {
    CANCEL_AI_REQUEST_EVENT,
    isPanelOpen,
    OPEN_PANEL_EVENT,
    openSettings,
    openSetup,
    PANEL_CLOSED_EVENT,
    TOGGLE_AI_INPUT_EVENT,
} from "./panels";
import "./ai.css";

type Api = ExcalidrawImperativeAPI;

type Box = {
    left: number;
    top: number;
    right: number;
    bottom: number;
};

/** The toast's height and its left and right edges on screen (it is centred on the canvas). */
type ToastBox = {
    height: number;
    left: number;
    right: number;
};

/** What the AI UI follows on the canvas; read again on every canvas change. */
type CanvasView = {
    selectedIds: string[];
    /** The selected elements' bounds on screen, or null when nothing is selected. */
    selection: Box | null;
    /** The bounds on screen of the elements handed to the running request. */
    handedOver: Box | null;
    /** The bounds on screen of what the running request's draft added or changed so far. */
    result: Box | null;
    editingText: boolean;
    /** The canvas on screen: the window without the title bar, status bar and sidebar. */
    area: Box;
};

type Toast = {
    icon: "ai" | "error";
    message: string;
    action?: "undo" | "retry" | "setup";
    /**
     * The model's own reply to a request that changed nothing on the canvas, shown nowhere else: it
     * never goes by itself.
     */
    isReply?: boolean;
    /** Only says how things stand (busy, cancelled, done): with no button left, it goes by itself. */
    isStatus?: boolean;
};

/** The page's text for one reason of agent_failed (AGENT_FAILED_REASONS). */
type FailureReason = {
    message: string;
    noTryAgain?: boolean;
};

type Phase =
    | { name: "idle" }
    /** toast: the last request's result, shown under the input that stays open for the next one. */
    | { name: "input"; toast?: Toast }
    | { name: "working"; ids: string[] }
    | { name: "toast"; toast: Toast };

type AiRequest = {
    text: string;
    ids: string[];
};

/** How a request ends on the canvas (endRequest). */
type RequestEnd = {
    handedOverIds: string[];
    /** Done: the draft lands; else it is thrown away. */
    done: boolean;
    /** The UI over the canvas's edges a landed result must clear; null: the view stays. */
    covered: Insets | null;
};

/** The result toast as it was on screen, for its leaving copy. */
type ToastSnapshot = {
    toast: Toast;
    className: string;
    style: CSSProperties | undefined;
};

/**
 * The handed-over elements' box and the result's as they were on screen (either can be missing),
 * the view they were measured in, and the handed-over ids.
 */
type BoxSnapshot = {
    box: Box | null;
    result: Box | null;
    view: string;
    ids: string[];
};

/** The current recording, as the AI input shows it. "starting": voiceStart sent, no voice_started yet. */
type Voice =
    | { name: "off" }
    | { name: "starting" }
    | { name: "recording"; levels: number[]; seconds: number }
    | { name: "transcribing" };

/** A voice failure, shown under the open input (V2–V4). */
type VoiceToast = {
    message: string;
    action: "microphoneSettings" | "settings" | "retry";
};

/** The shell's voice messages, as bridge.ts passes them on (unchecked). */
type VoiceMessage = {
    kind: "voice_started" | "voice_level" | "voice_transcribing" | "voice_result";
    params: Record<string, unknown>;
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
/** ai.css: the placeholder's status line and four rows, with its padding, fit in 80 × 180. */
const PLACEHOLDER_CONTENT_WIDTH = 80;
const PLACEHOLDER_CONTENT_HEIGHT = 180;
/** ai.css: the toast's exit (--dur-fast); the placeholder's and the veil's dissolve (--dur-base). */
const TOAST_EXIT_MS = 120;
/** A toast without a button goes after this long on screen (Undo, Try Again, Open Setup stay). */
const TOAST_DISMISS_MS = 4500;
const DISSOLVE_MS = 180;
/** Keeps the input inside the canvas when the selection is near an edge. */
const WINDOW_MARGIN = 16;
/** Figma Canvas 4: the centred input sits 12 px above the status bar (ai.css). */
const CENTRED_INPUT_GAP = 12;
/** The toast: 36 px high (one line), 16 px above the canvas's bottom edge (ai.css --canvas-bottom-inset). */
const TOAST_HEIGHT = 36;
const TOAST_GAP = 16;
/** The toast's message, which describes the open input's field (aria-describedby). */
const TOAST_MESSAGE_ID = "ai-toast-message";
/** Keys that only move the keyboard or wait for another key: they don't act on the canvas. */
const KEYS_NOT_ACTING = ["Tab", "Shift", "Meta", "Control", "Alt"];

/** Claude scales larger images down to this long edge anyway. */
const SCREENSHOT_MAX_SIZE = 1568;
/** Canvas units of surroundings around the selection in the screenshot. */
const SCREENSHOT_MARGIN = 40;

/** Figma Canvas 5's waveform: 2 px bars, 2 px apart, 4–26 px high; not yet recorded: 3 px. */
const BAR_WIDTH = 2;
const BAR_GAP = 2;
const BAR_MIN_HEIGHT = 4;
const BAR_MAX_HEIGHT = 26;
/** More levels than the widest waveform has bars. */
const MAX_LEVELS = 200;

/**
 * Page-wide, not per AiPanel: a panel re-keyed for another note must not reuse an id whose late
 * answers (voice_result cancelled) the shell may still send.
 */
let lastVoiceId = 0;

const TEXT = {
    ai: "AI",
    /** The toolbar button's tooltip; ⌘J is the shell's Ask AI… menu item. */
    buttonTip: "Ask AI (⌘J)",
    input: "Ask AI",
    placeholderWithSelection: "Ask AI about the selection…",
    placeholder: "Ask AI…",
    microphone: "Voice input",
    send: "Send",
    working: "AI is working…",
    /** While the request only waits for the server to compact the note's memory. */
    organizingMemory: "Organizing memory…",
    cancel: "Cancel",
    actions: { undo: "Undo", retry: "Try Again", setup: "Open Setup" },
    transcribing: "Turning your voice into text…",
    stop: "Stop recording",
    /** Read out before the dictated text (screen readers only). */
    dictated: "Added from your voice:",
    voiceActions: {
        microphoneSettings: "Open System Settings",
        settings: "Open Settings",
        retry: "Try Again",
    },
};

/** The agent-drawn V2–V4. recording_failed has no design: worded like V4. */
const VOICE_FAILURES: Record<Exclude<VoiceError, "cancelled">, VoiceToast> = {
    microphone_denied: { message: "Invic can’t use the microphone.", action: "microphoneSettings" },
    recording_failed: { message: "Couldn’t record your voice.", action: "retry" },
    stt_not_configured: { message: "Voice input needs a speech-to-text key.", action: "settings" },
    stt_failed: { message: "Couldn’t turn your voice into text.", action: "retry" },
};

/** Failed requests. busy, usage_limit, unexpected_tools and cancelled are the agent-drawn A1–A4. */
const FAILURES: Record<AiErrorKind, Toast> = {
    agent_failed: { icon: "error", message: "The AI request failed.", action: "retry" },
    // No design of its own: shown like agent_failed, without Try Again (it would fail the same way).
    bad_request: { icon: "error", message: "The AI request failed." },
    claude_code_unavailable: { icon: "error", message: "Claude Code isn’t ready", action: "setup" },
    busy: { icon: "error", message: "The AI is still working on another request.", isStatus: true },
    usage_limit: {
        icon: "error",
        message: "You’ve reached your Claude usage limit. Try again later.",
    },
    unexpected_tools: {
        icon: "error",
        message: "The AI was given tools Invic doesn’t allow. Update Invic.",
    },
    cancelled: {
        icon: "ai",
        message: "Cancelled. Nothing on the canvas was changed.",
        isStatus: true,
    },
};

/**
 * agent_failed's text by the answer's `reason` (server/src/generate/types.ts FailureReason, and the
 * shell's own in AIRequest.swift). The answer's message, which can hold raw error text, only goes
 * to the log and is never shown; "unknown", another reason or none keeps FAILURES.agent_failed's.
 */
const AGENT_FAILED_REASONS: Record<string, FailureReason> = {
    unreachable: { message: "Couldn’t reach the AI." },
    // Our server answered with something the shell doesn't take, or the API answered a 5xx.
    server_error: { message: "The AI server had a problem." },
    timeout: { message: "The AI took too long." },
    overloaded: { message: "The AI is busy right now. Try again in a moment." },
    // The server compacts the note's memory right after this refusal, so Try Again can fit, but a
    // note whose newest 3 rounds are over 200K cannot shrink: the text holds for both.
    needs_credits: {
        message:
            "This note’s conversation got too long for your plan. Invic shortens its memory when it can — try again. If it keeps happening, start a new note.",
    },
    crashed: { message: "The AI stopped unexpectedly." },
    // Try Again would stop at the same step cap.
    max_turns: { message: "The AI stopped after too many steps.", noTryAgain: true },
    memory_open: { message: "Couldn’t open this note’s memory." },
    memory_save: { message: "Couldn’t save this request to the note’s memory." },
};

/** The page's own failure: the picture of the canvas sent with the request. */
const SCREENSHOT_FAILED: Toast = {
    ...FAILURES.agent_failed,
    message: "Couldn’t take a picture of the canvas.",
};

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the request and voice state live in one component
export function AiPanel({ api }: { api: Api }) {
    const [phase, setPhase] = useState<Phase>({ name: "idle" });
    const [draft, setDraft] = useState("");
    /** The request that failed or was cancelled, put back in the draft; null: none. */
    const [restoredDraft, setRestoredDraft] = useState<string | null>(null);
    const [lastRequest, setLastRequest] = useState<AiRequest | null>(null);
    /** Cancel was pressed during the current request (it can be before the aiSend went out). */
    const cancelPressed = useRef(false);
    /** The user pressed a key or the pointer on the canvas during the current request. */
    const actedOnCanvas = useRef(false);
    /** The view (viewKey) when the current request was sent: the user may move it meanwhile. */
    const viewAtSend = useRef("");
    /** The server said the current request waits for the note's memory (memory_status). */
    const [organizingMemory, setOrganizingMemory] = useState(false);
    const [voice, setVoice] = useState<Voice>({ name: "off" });
    const [voiceToast, setVoiceToast] = useState<VoiceToast | null>(null);
    /** For screen readers: the dictated text that just landed in the input. */
    const [voiceAnnouncement, setVoiceAnnouncement] = useState("");
    /** The current recording: from its voiceStart until its voice_result or the page's voiceCancel. */
    const voiceId = useRef<number | null>(null);
    const view = useCanvasView(api, phase.name === "working" ? phase.ids : []);
    const toolbarRow = useToolbarRow();
    const isWorking = phase.name === "working";
    const isInputOpen = phase.name === "input";
    const resultToast = phase.name === "toast" || phase.name === "input" ? phase.toast : undefined;
    const offersUndo = resultToast?.action === "undo";

    // The toast's real box: a long message wraps onto more lines and widens it, and the toast under
    // the open input must not cover it (toastPositionUnderInput). Measured before paint, after every
    // render (the width follows the window). Layout values: the enter animation scales the box.
    const toastBox = useRef<HTMLDivElement>(null);
    const [toastLayout, setToastLayout] = useState<ToastBox>({
        height: TOAST_HEIGHT,
        left: 0,
        right: Number.POSITIVE_INFINITY,
    });
    useLayoutEffect(() => {
        const toast = toastBox.current;
        if (!toast) {
            return;
        }

        const measured = {
            height: toast.offsetHeight,
            left: toast.offsetLeft,
            right: toast.offsetLeft + toast.offsetWidth,
        };
        const hasChanged =
            measured.height !== toastLayout.height ||
            measured.left !== toastLayout.left ||
            measured.right !== toastLayout.right;
        if (hasChanged) {
            setToastLayout(measured);
        }
    });

    // The input's real height: it grows with its text up to 5 lines (inputTop). Measured the same
    // way, after AiInput has sized its field (a child's layout effect runs before this one).
    const inputBox = useRef<HTMLDivElement>(null);
    const [inputHeight, setInputHeight] = useState(INPUT_HEIGHT);
    useLayoutEffect(() => {
        const height = inputBox.current?.offsetHeight;
        if (height !== undefined && height !== inputHeight) {
            setInputHeight(height);
        }
    });

    /**
     * A request that failed or was cancelled goes back into the field, selected: Enter sends it
     * again, typing replaces it. Text already in the field is kept instead.
     */
    const restoreDraft = (text: string) => {
        setDraft((current) => (current.trim() ? current : text));
        setRestoredDraft(text);
    };

    // The shell's answer (see the AI messages in native.ts). Only a running request takes it.
    // biome-ignore lint/correctness/useExhaustiveDependencies: per request; phase and lastRequest stay fixed in it
    useEffect(() => {
        if (!isWorking) {
            return;
        }

        const handedOverIds = phase.name === "working" ? phase.ids : [];
        // Set in the same render as the working phase (send).
        const sentText = lastRequest?.text ?? "";
        const onResult = (e: Event) => {
            // Exactly one result ends a request, even while its apply waits for a gesture.
            window.removeEventListener("ai-result", onResult);
            const toast = toastFor((e as CustomEvent<unknown>).detail);
            const done = toast.action === "undo";
            if (done) {
                // What was sent goes, for the next question (Try Again sends the field's text too).
                setDraft((current) => (current.trim() === sentText ? "" : current));
                setRestoredDraft(null);
            } else {
                restoreDraft(sentText);
            }
            // Closed now, so no tool call reaches the draft while the apply waits for a gesture.
            const draft = closeDraft();
            const landedMidGesture = isGestureRunning(api);
            afterGesture(api, () => {
                // Another drawing replaced the canvas (draft.ts discardDrafts, null once it ran mid-request):
                // the veil and placeholder belong to the old one, so they go without their dissolve.
                if (!draft || draft.discarded) {
                    dropLeavingBox();
                }
                // Someone who worked on the canvas or moved the view meanwhile keeps their view: the
                // placeholder showed them where the result is.
                const userMovedOn =
                    landedMidGesture ||
                    actedOnCanvas.current ||
                    viewKey(api) !== viewAtSend.current;
                const changed = endRequest(api, draft, {
                    handedOverIds,
                    done,
                    covered: userMovedOn ? null : coveredEdges(api),
                });
                if (done && !changed) {
                    delete toast.action;
                }
                // A reply next to Undo was seen with the change it made: once Undo goes, it goes too.
                if (done && changed) {
                    delete toast.isReply;
                }
                setPhase(phaseAfterRequest(toast, landedMidGesture || actedOnCanvas.current));
            });
        };
        window.addEventListener("ai-result", onResult);
        return () => window.removeEventListener("ai-result", onResult);
        // phase.ids and lastRequest do not change while the request runs.
    }, [api, isWorking]);

    // Someone who pressed a tool key, Space to pan, or the pointer on the canvas while the request ran
    // is busy there when the result lands: the input must not take their next keys. A pan is not in
    // isGestureRunning (Excalidraw keeps it private, and cursorButton stays "up" during it); its
    // pointerdown or Space press is caught here.
    useEffect(() => {
        if (!isWorking) {
            return;
        }

        const onCanvasAction = (e: Event) => {
            const target = e.target;
            const isOnCanvas =
                target instanceof Element && !!target.closest(".excalidraw-container");
            // The toolbar's AI button sits in Excalidraw's toolbar but is the AI's own.
            const isAiButton = target instanceof Element && !!target.closest(".ai-button");
            // ⌘J is the shell's Ask AI…: the user is after the AI, not the canvas.
            const isNotActingKey =
                e instanceof window.KeyboardEvent &&
                (KEYS_NOT_ACTING.includes(e.key) || (e.metaKey && e.key.toLowerCase() === "j"));
            // isTrusted: the Edit menu's keys (bridge.ts pressKey) are not the user on the canvas.
            if (e.isTrusted && isOnCanvas && !isAiButton && !isNotActingKey) {
                actedOnCanvas.current = true;
            }
        };
        document.addEventListener("keydown", onCanvasAction, true);
        document.addEventListener("pointerdown", onCanvasAction, true);
        return () => {
            document.removeEventListener("keydown", onCanvasAction, true);
            document.removeEventListener("pointerdown", onCanvasAction, true);
        };
    }, [isWorking]);

    // The server's memory_status (CanvasController.swift): only a running request takes it.
    useEffect(() => {
        if (!isWorking) {
            return;
        }

        const onMemoryStatus = (e: Event) => {
            setOrganizingMemory(
                (e as CustomEvent<{ organizing?: unknown }>).detail?.organizing === true,
            );
        };
        window.addEventListener("memory-status", onMemoryStatus);
        return () => window.removeEventListener("memory-status", onMemoryStatus);
    }, [isWorking]);

    // The shell's voice messages, for the panel's whole life: a recording the page has left must
    // still be stopped.
    useEffect(() => {
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: early returns, one per voice message
        const onVoice = (e: Event) => {
            const { kind, params } = (e as CustomEvent<VoiceMessage>).detail;
            const id = params.id;
            if (typeof id !== "number" || !Number.isInteger(id)) {
                return;
            }

            // An older recording: a microphone live with nothing on screen is stopped.
            if (id !== voiceId.current) {
                if (kind === "voice_started" || kind === "voice_level") {
                    postNative({ type: "voiceCancel", id });
                }
                return;
            }

            if (kind === "voice_started") {
                setVoice({ name: "recording", levels: [], seconds: 0 });
            }
            if (kind === "voice_level") {
                setVoice((current) => withLevel(current, params));
            }
            if (kind === "voice_transcribing") {
                setVoice({ name: "transcribing" });
            }
            if (kind !== "voice_result") {
                return;
            }

            voiceId.current = null;
            setVoice({ name: "off" });
            if (typeof params.text === "string") {
                // Added after what was typed; no speech heard leaves the input as it was.
                const spoken = params.text.trim();
                if (spoken) {
                    setDraft((typed) => joinDictation(typed, spoken));
                    setVoiceAnnouncement(`${TEXT.dictated} ${spoken}`);
                }
                return;
            }
            if (params.error === "cancelled") {
                return;
            }

            console.warn("Voice input failed:", params.error, params.message);
            setVoiceToast(voiceToastFor(params.error));
        };
        window.addEventListener("voice", onVoice);
        return () => window.removeEventListener("voice", onVoice);
    }, []);

    /** The page ends the current recording itself; the shell's cancelled answer is not waited for. */
    const dropRecording = () => {
        const id = voiceId.current;
        voiceId.current = null;
        setVoice({ name: "off" });
        if (id !== null) {
            postNative({ type: "voiceCancel", id });
        }
    };

    // The input closing (Escape, the AI button, another note, the panel going away) ends the
    // recording, also before voice_started: an Allow in the permission dialog would record unseen.
    // biome-ignore lint/correctness/useExhaustiveDependencies: dropRecording only uses refs and state setters
    useEffect(() => {
        if (!isInputOpen) {
            return;
        }

        return () => {
            dropRecording();
            setVoiceToast(null);
            setVoiceAnnouncement("");
        };
    }, [isInputOpen]);

    // Settings or the Setup check covering the window: no recording goes on under it. The input
    // stays open.
    // biome-ignore lint/correctness/useExhaustiveDependencies: dropRecording only uses refs and state setters
    useEffect(() => {
        window.addEventListener(OPEN_PANEL_EVENT, dropRecording);
        return () => window.removeEventListener(OPEN_PANEL_EVENT, dropRecording);
    }, []);

    // Undo stays only until the next change on the canvas, the selection included (Excalidraw makes
    // a selection change its own undo step); after that it would undo the user's step instead.
    useEffect(() => {
        if (!offersUndo) {
            return;
        }

        const versionAtResult = sceneVersion(api);
        const selectionAtResult = selectionKey(api);
        return api.onChange(() => {
            const unchanged =
                sceneVersion(api) === versionAtResult && selectionKey(api) === selectionAtResult;
            if (unchanged) {
                return;
            }
            setPhase((current) => {
                const hasToast = current.name === "toast" || current.name === "input";
                if (!hasToast || !current.toast) {
                    return current;
                }
                return { ...current, toast: { ...current.toast, action: undefined } };
            });
        });
    }, [api, offersUndo]);

    // Excalidraw only takes keys while its container has the focus: give it back when the input
    // closes (Escape, Send, the AI button).
    const inputWasOpen = useRef(false);
    useEffect(() => {
        if (inputWasOpen.current && !isInputOpen) {
            focusCanvas();
        }
        inputWasOpen.current = isInputOpen;
    }, [isInputOpen]);

    const send = async (request: AiRequest) => {
        setLastRequest(request);
        setPhase({ name: "working", ids: request.ids });
        setOrganizingMemory(false);
        cancelPressed.current = false;
        actedOnCanvas.current = false;
        viewAtSend.current = viewKey(api);
        // The draft is taken before the lock, so it holds the elements as they are, unlocked.
        openDraft(api);
        lockForRequest(api, request.ids);
        let screenshot: string;
        try {
            screenshot = await takeScreenshot(api, request.ids);
        } catch (e) {
            console.error("AI request: the screenshot failed", e);
            restoreDraft(request.text);
            endRequest(api, closeDraft(), {
                handedOverIds: request.ids,
                done: false,
                covered: null,
            });
            setPhase(
                phaseAfterRequest(
                    { ...SCREENSHOT_FAILED },
                    isGestureRunning(api) || actedOnCanvas.current,
                ),
            );
            return;
        }

        // The app has nothing to cancel yet, so the page answers the Cancel itself.
        if (cancelPressed.current) {
            restoreDraft(request.text);
            endRequest(api, closeDraft(), {
                handedOverIds: request.ids,
                done: false,
                covered: null,
            });
            setPhase(
                phaseAfterRequest(
                    { ...FAILURES.cancelled },
                    isGestureRunning(api) || actedOnCanvas.current,
                ),
            );
            return;
        }

        postNative({ type: "aiSend", request: request.text, selectedIds: request.ids, screenshot });
    };

    const cancel = () => {
        // ⌘. and the menu's Stop AI Request can both arrive for one press.
        if (cancelPressed.current) {
            return;
        }
        cancelPressed.current = true;
        postNative({ type: "aiCancel" });
    };

    // ⌘. stops the running request, as in other Mac apps. Escape is left to Excalidraw. Caught on
    // window, ahead of the canvas: it is not the user acting on the canvas (phaseAfterRequest), and
    // the shell's menu item for it does not fire as well.
    // biome-ignore lint/correctness/useExhaustiveDependencies: per request; cancel only uses a ref
    useEffect(() => {
        if (!isWorking) {
            return;
        }

        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            const isCommandPeriod =
                e.metaKey && e.key === "." && !e.ctrlKey && !e.altKey && !e.shiftKey;
            if (!isCommandPeriod) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            cancel();
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [isWorking]);

    const toggleInput = () => {
        // While a request runs there is nothing to open: the page sends one request at a time.
        if (phase.name === "working") {
            return;
        }
        if (isInputOpen) {
            closeInput();
            return;
        }
        // Opening it from a toast dismisses the toast: that is how a toast goes away.
        setPhase({ name: "input" });
    };

    // The shell's menu: Ask AI… (⌘J) and Stop AI Request (⌘.), through bridge.ts. The latest
    // functions: they read the phase.
    const menuCommands = useRef({ toggleInput, cancel, isWorking });
    menuCommands.current = { toggleInput, cancel, isWorking };
    useEffect(() => {
        const onToggle = () => menuCommands.current.toggleInput();
        const onCancel = () => {
            if (menuCommands.current.isWorking) {
                menuCommands.current.cancel();
            }
        };
        window.addEventListener(TOGGLE_AI_INPUT_EVENT, onToggle);
        window.addEventListener(CANCEL_AI_REQUEST_EVENT, onCancel);
        return () => {
            window.removeEventListener(TOGGLE_AI_INPUT_EVENT, onToggle);
            window.removeEventListener(CANCEL_AI_REQUEST_EVENT, onCancel);
        };
    }, []);

    /** The last result stays on screen without the input (Escape, the AI button). */
    const closeInput = () => {
        setPhase(resultToast ? { name: "toast", toast: resultToast } : { name: "idle" });
    };

    // Escape on a toast's button under the open input closes the input, like Escape in it.
    const closeInputOnEscape = (e: KeyboardEvent<HTMLDivElement>) => {
        if (isInputOpen && e.key === "Escape") {
            e.stopPropagation();
            closeInput();
        }
    };

    // Owner's decision: a pointer-down on the canvas closes the input while nothing is typed in it
    // (the result's toast and its Undo stay). Typed text, or a recording, keeps it open.
    // A request put back untouched counts as nothing typed: it stays in the draft. Edited, it is
    // the user's text.
    const isUntouched = restoredDraft !== null && draft.trim() === restoredDraft;
    const isNothingTyped = draft === "" || isUntouched;
    const closesOnCanvasClick = isInputOpen && isNothingTyped && voice.name === "off";
    // biome-ignore lint/correctness/useExhaustiveDependencies: re-registered when resultToast changes (closeInput)
    useEffect(() => {
        if (!closesOnCanvasClick) {
            return;
        }

        const onPointerDown = (e: PointerEvent) => {
            const isCanvas =
                e.target instanceof HTMLCanvasElement &&
                !!e.target.closest(".excalidraw-container");
            if (isCanvas) {
                closeInput();
            }
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
        // closeInput reads resultToast: re-registered when it changes.
    }, [closesOnCanvasClick, resultToast]);

    const startVoice = () => {
        if (voiceId.current !== null) {
            return;
        }

        lastVoiceId += 1;
        voiceId.current = lastVoiceId;
        setVoice({ name: "starting" });
        setVoiceToast(null);
        setVoiceAnnouncement("");
        postNative({ type: "voiceStart", id: lastVoiceId });
    };

    const stopVoice = () => {
        if (voiceId.current !== null) {
            postNative({ type: "voiceStop", id: voiceId.current });
        }
    };

    const runVoiceAction = (action: VoiceToast["action"]) => {
        setVoiceToast(null);
        if (action === "retry") {
            startVoice();
        }
        if (action === "microphoneSettings") {
            postNative({ type: "openMicrophoneSettings" });
        }
        if (action === "settings") {
            openSettings();
        }
    };

    const sendDraft = () => {
        const text = draft.trim();
        // Dictation is read before it is sent: nothing goes out while a recording is current.
        if (!text || voice.name !== "off") {
            return;
        }
        // The text stays in the draft until the request is done (restoreDraft).
        setRestoredDraft(null);
        send({ text, ids: view.selectedIds });
    };

    const runToastAction = (action: Toast["action"]) => {
        // Undo keeps the input open for the next question; Try Again sends, Setup covers the window.
        const keepsInput = isInputOpen && action === "undo";
        setPhase(keepsInput ? { name: "input" } : { name: "idle" });
        if (action === "undo") {
            document.querySelector<HTMLButtonElement>('[data-testid="button-undo"]')?.click();
        }
        // Undo pressed from the keyboard: its button goes away with the toast, so the keyboard goes back
        // to the input (the Stop button while recording), not to the page.
        if (keepsInput) {
            document
                .querySelector<HTMLElement>(".ai-input textarea, .ai-input .ai-stop")
                ?.focus({ preventScroll: true });
        }
        if (action === "retry" && lastRequest) {
            const existing = new Set(api.getSceneElements().map((e) => e.id));
            // The request as it is in the field now: the user may have edited it since.
            const text = draft.trim() || lastRequest.text;
            setRestoredDraft(null);
            send({ text, ids: lastRequest.ids.filter((id) => existing.has(id)) });
        }
        if (action === "setup") {
            openSetup();
        }
    };

    const isResting = phase.name === "idle" || phase.name === "toast";
    const showFloatingButton = !!view.selection && !view.editingText && isResting;
    const showsResultToast = !!resultToast && !(isInputOpen && voiceToast);
    const showsToastUnderInput = isInputOpen && (showsResultToast || !!voiceToast);
    const toastStyle = isInputOpen
        ? toastPositionUnderInput(view.selection, view.area, { toast: toastLayout, inputHeight })
        : undefined;
    // Beside the open input a toast comes out of it (ai.css): above it (A5) or below it (A6).
    let toastPlace = "";
    if (isInputOpen) {
        toastPlace = toastStyle ? " above-input" : " below-input";
    }
    const resultToastClass = `ai-toast${resultToast?.action ? "" : " no-action"}${toastPlace}`;

    // A status toast with nothing to press goes by itself once it has been on screen a while; not
    // while the pointer is on it, and the time only runs while the window is in front (a request
    // takes minutes: its result must not go unseen), with no Settings or Setup check over it. It
    // leaves through its exit copy. A failure that asks the user to act, and a reply shown nowhere
    // else, stay. Screen readers have it already: the live region reads it as it lands.
    const [heldToast, setHeldToast] = useState<Toast | null>(null);
    const dismissesItself =
        showsResultToast && !!resultToast?.isStatus && !resultToast.action && !resultToast.isReply;
    const isHeld = !!resultToast && heldToast === resultToast;
    useEffect(() => {
        if (!dismissesItself || isHeld || !resultToast) {
            return;
        }

        const shown = resultToast;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const dismiss = () => setPhase((current) => withoutToast(current, shown));
        // ponytail: a pause starts the full time again, not the time that was left.
        const restart = () => {
            clearTimeout(timer);
            const isSeen = !document.hidden && document.hasFocus() && !isPanelOpen();
            if (isSeen) {
                timer = setTimeout(dismiss, TOAST_DISMISS_MS);
            }
        };
        const pause = () => clearTimeout(timer);
        // A new toast under a pointer that was already on the old one (its Undo just went): no
        // mouseenter comes, yet the pointer is on it.
        if (toastBox.current?.matches(":hover")) {
            setHeldToast(shown);
            return;
        }
        restart();
        window.addEventListener("focus", restart);
        window.addEventListener("blur", pause);
        document.addEventListener("visibilitychange", restart);
        // Sent before the panel is drawn, so it pauses without looking for one.
        window.addEventListener(OPEN_PANEL_EVENT, pause);
        window.addEventListener(PANEL_CLOSED_EVENT, restart);
        return () => {
            clearTimeout(timer);
            window.removeEventListener("focus", restart);
            window.removeEventListener("blur", pause);
            document.removeEventListener("visibilitychange", restart);
            window.removeEventListener(OPEN_PANEL_EVENT, pause);
            window.removeEventListener(PANEL_CLOSED_EVENT, restart);
        };
    }, [dismissesItself, isHeld, resultToast]);
    const holdToast = {
        onMouseEnter: () => setHeldToast(resultToast ?? null),
        onMouseLeave: () => setHeldToast(null),
    };

    // What just went away stays a moment as a copy, to play its exit: the result toast, and the
    // placeholder and veil once the request is over (the result is already drawn under them).
    const [leavingToast, dropLeavingToast] = useExitCopy<ToastSnapshot>(
        showsResultToast && resultToast
            ? { toast: resultToast, className: resultToastClass, style: toastStyle }
            : null,
        TOAST_EXIT_MS,
    );
    const [leavingBox, dropLeavingBox] = useExitCopy<BoxSnapshot>(
        phase.name === "working" && (view.handedOver || view.result)
            ? { box: view.handedOver, result: view.result, view: viewKey(api), ids: phase.ids }
            : null,
        DISSOLVE_MS,
    );
    // The copies don't follow the canvas: any scroll or zoom ends them, the scroll that brings a
    // result out of sight into view included (without animation it comes before the copy is made,
    // hence the view check where it is drawn). Another drawing loaded under them (a note switch
    // after the result) ends them too: the handed-over elements are gone.
    // ponytail: with nothing handed over there is no id to check; only the scroll ends the copy.
    useEffect(() => {
        if (!leavingBox) {
            return;
        }

        const dropIfGone = () => {
            const existing = new Set(api.getSceneElements().map((e) => e.id));
            const isGone = !leavingBox.ids.some((id) => existing.has(id));
            if (leavingBox.ids.length && isGone) {
                dropLeavingBox();
            }
        };
        const stopChange = api.onChange(dropIfGone);
        const stopScroll = api.onScrollChange(dropLeavingBox);
        return () => {
            stopChange();
            stopScroll();
        };
    }, [api, leavingBox, dropLeavingBox]);
    // A new request ends them at once; a new pill or toast takes the toast's place at once, and so
    // does the input opening where the bottom toast was (toastStyle: a toast there would cover it).
    const showsLeavingBox = !!leavingBox && !isWorking && leavingBox.view === viewKey(api);
    const inputTakesToastPlace = !!toastStyle && !leavingToast?.style;
    const showsLeavingToast =
        !!leavingToast && !isWorking && !(isInputOpen && voiceToast) && !inputTakesToastPlace;

    return (
        <>
            {toolbarRow &&
                createPortal(
                    <>
                        <div className="App-toolbar__divider" />
                        <button
                            type="button"
                            className="ai-button"
                            aria-label={TEXT.ai}
                            aria-keyshortcuts="Meta+J"
                            data-mac-tip={TEXT.buttonTip}
                            aria-expanded={isInputOpen}
                            onClick={toggleInput}
                        >
                            {SparklesIcon}
                        </button>
                    </>,
                    toolbarRow,
                )}
            {showFloatingButton && view.selection && (
                <button
                    type="button"
                    className="ai-floating-button"
                    aria-label={TEXT.ai}
                    style={floatingButtonPosition(view.selection, view.area)}
                    onMouseDown={keepFocus}
                    onClick={() => setPhase({ name: "input" })}
                >
                    {SparklesIcon}
                </button>
            )}
            {isInputOpen && (
                <AiInput
                    ref={inputBox}
                    height={inputHeight}
                    draft={draft}
                    selectedCount={view.selectedIds.length}
                    selection={view.selection}
                    area={view.area}
                    voice={voice}
                    describedBy={showsToastUnderInput ? TOAST_MESSAGE_ID : undefined}
                    selectAllOnOpen={isUntouched}
                    onDraft={setDraft}
                    onSend={sendDraft}
                    onClose={closeInput}
                    onMicrophone={startVoice}
                    onStop={stopVoice}
                />
            )}
            {phase.name === "working" && view.handedOver && (
                <LockedSelection box={view.handedOver} />
            )}
            {phase.name === "working" && view.result && (
                <LoadingPlaceholder box={view.result} view={viewKey(api)} />
            )}
            {showsLeavingBox && leavingBox?.box && (
                <LockedSelection box={leavingBox.box} leaving={leavingProps(dropLeavingBox)} />
            )}
            {showsLeavingBox && leavingBox?.result && (
                <LoadingPlaceholder
                    box={leavingBox.result}
                    view={leavingBox.view}
                    leaving={leavingProps(dropLeavingBox)}
                />
            )}
            {/* Always mounted: screen readers announce what appears in a live region, not a region that
          appears already filled. */}
            <div role="status" onMouseDown={keepFocus} onKeyDown={closeInputOnEscape}>
                {phase.name === "working" && (
                    <div className="ai-pill">
                        {SpinnerIcon}
                        <span className="ai-pill-label">
                            {organizingMemory ? TEXT.organizingMemory : TEXT.working}
                        </span>
                        <div className="ai-divider" />
                        <button type="button" className="ai-pill-cancel" onClick={cancel}>
                            {TEXT.cancel}
                        </button>
                    </div>
                )}
                {/* A voice failure takes the result's place under the open input until it is dealt with. */}
                {showsResultToast && resultToast && (
                    <div
                        ref={toastBox}
                        className={resultToastClass}
                        style={toastStyle}
                        {...holdToast}
                    >
                        {resultToast.icon === "ai" ? SparklesIcon : ErrorIcon}
                        <span id={TOAST_MESSAGE_ID} className="ai-toast-message">
                            {resultToast.message}
                        </span>
                        {resultToast.action && (
                            <>
                                <div className="ai-divider" />
                                <button
                                    type="button"
                                    className="ai-toast-action"
                                    onClick={() => runToastAction(resultToast.action)}
                                >
                                    {TEXT.actions[resultToast.action]}
                                </button>
                            </>
                        )}
                    </div>
                )}
                {/* Not announced, not in the way: no id, no keyboard, no pointer. */}
                {showsLeavingToast && leavingToast && (
                    <div
                        className={leavingToast.className}
                        style={leavingToast.style}
                        {...leavingProps(dropLeavingToast)}
                    >
                        {leavingToast.toast.icon === "ai" ? SparklesIcon : ErrorIcon}
                        <span className="ai-toast-message">{leavingToast.toast.message}</span>
                        {leavingToast.toast.action && (
                            <>
                                <div className="ai-divider" />
                                <button type="button" className="ai-toast-action">
                                    {TEXT.actions[leavingToast.toast.action]}
                                </button>
                            </>
                        )}
                    </div>
                )}
                {/* V2–V4: the input stays open above the toast. */}
                {isInputOpen && voiceToast && (
                    <div ref={toastBox} className={`ai-toast${toastPlace}`} style={toastStyle}>
                        {ErrorIcon}
                        <span id={TOAST_MESSAGE_ID} className="ai-toast-message">
                            {voiceToast.message}
                        </span>
                        <div className="ai-divider" />
                        <button
                            type="button"
                            className="ai-toast-action"
                            onClick={() => runVoiceAction(voiceToast.action)}
                        >
                            {TEXT.voiceActions[voiceToast.action]}
                        </button>
                    </div>
                )}
                {isInputOpen && <span className="ai-visually-hidden">{voiceAnnouncement}</span>}
            </div>
        </>
    );
}

function AiInput(props: {
    ref: RefObject<HTMLDivElement | null>;
    /** The input's height as last measured (Ai): where it sits under the selection. */
    height: number;
    draft: string;
    selectedCount: number;
    selection: Box | null;
    area: Box;
    voice: Voice;
    /** The toast under the input, read with the field: it lands as the field takes the keyboard. */
    describedBy: string | undefined;
    /** The draft is a failed or cancelled request: selected when the input opens. */
    selectAllOnOpen: boolean;
    onDraft: (text: string) => void;
    onSend: () => void;
    onClose: () => void;
    onMicrophone: () => void;
    onStop: () => void;
}) {
    const { draft, selectedCount, selection, area, voice } = props;
    const container = props.ref;
    const field = useRef<HTMLTextAreaElement>(null);
    const stopButton = useRef<HTMLButtonElement>(null);
    const isTranscribing = voice.name === "transcribing";

    // Where the keyboard goes: the field when the input opens; the Stop button while recording (the
    // field is gone; Escape still closes the input, Space stops); the field again after, with the
    // caret at the end of the dictated text (Figma Canvas 6). Only from inside the input or from
    // nowhere: a user who moved on (editing text on the canvas) keeps their place.
    const previousVoice = useRef<Voice["name"] | null>(null);
    // biome-ignore lint/correctness/useExhaustiveDependencies: selectAllOnOpen counts only when the input opens
    useEffect(() => {
        const before = previousVoice.current;
        previousVoice.current = voice.name;
        const focused = document.activeElement;
        const isOpening = before === null;
        const hasNoFocus = !focused || focused === document.body;
        const mayMoveFocus = isOpening || hasNoFocus || !!container.current?.contains(focused);
        if (!mayMoveFocus) {
            return;
        }

        if (voice.name === "recording") {
            stopButton.current?.focus({ preventScroll: true });
            return;
        }
        if (!field.current) {
            return;
        }

        field.current.focus({ preventScroll: true });
        if (isOpening && props.selectAllOnOpen) {
            field.current.select();
        }
        if (before === "transcribing") {
            const end = field.current.value.length;
            field.current.setSelectionRange(end, end);
            // A textarea doesn't scroll to a caret set from a script: past 5 lines, show the end.
            field.current.scrollTop = field.current.scrollHeight;
        }
    }, [voice.name]);

    // The field wraps and grows with its text, 1 to 5 lines (ai.css max-height), then scrolls.
    // Measured at one line and without a scroll bar: a classic one would narrow the text meanwhile.
    // Again when the text, the chip (the field's width) or the voice state (the field comes back
    // after recording, empty while transcribing) changes: not on every pan of the canvas.
    // biome-ignore lint/correctness/useExhaustiveDependencies: what changes the field's height
    useLayoutEffect(() => {
        const textarea = field.current;
        if (!textarea) {
            return;
        }

        textarea.style.height = "auto";
        textarea.style.overflowY = "hidden";
        const height = textarea.scrollHeight;
        textarea.style.overflowY = "";
        textarea.style.height = `${height}px`;
    }, [draft, selectedCount, voice.name]);

    // Enter (and ⌘Enter) sends; Shift+Enter (the textarea's own) and ⌥Enter are a new line, as in
    // Mac fields where Return sends.
    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key !== "Enter" || isComposing(e) || e.shiftKey) {
            return;
        }

        e.preventDefault();
        if (e.altKey) {
            // Chromium adds no line for ⌥Enter: one way for every engine, on the field's undo stack.
            document.execCommand("insertText", false, "\n");
            return;
        }
        e.stopPropagation();
        props.onSend();
    };

    // On the whole input, so Escape also works after clicking one of its buttons.
    const closeOnEscape = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Escape" && !isComposing(e)) {
            e.stopPropagation();
            props.onClose();
        }
    };

    // Clicks on the chip, the padding or the buttons leave the keyboard in the text field. While
    // recording there is no field: the Stop button takes it, also back from the canvas.
    const keepFocusInField = (e: MouseEvent<HTMLDivElement>) => {
        if (e.target instanceof HTMLTextAreaElement) {
            return;
        }
        e.preventDefault();
        stopButton.current?.focus({ preventScroll: true });
    };

    // The Stop button gets the keyboard from a script, so browsers ring it even after a click on the
    // microphone; the ring is kept for people using the keyboard (Canvas 5 has none).
    const [usesKeyboard, setUsesKeyboard] = useState(false);

    // Near the selection, or centred at the bottom when nothing is selected (Figma Canvas 3 and 4).
    const position = selection
        ? {
              left: inputLeft(selection, area),
              top: inputTop(selection, area, props.height),
          }
        : undefined;
    const inputClasses = [
        "ai-input",
        selection ? "" : "centred",
        isTranscribing ? "transcribing" : "",
        usesKeyboard ? "" : "by-pointer",
    ]
        .filter(Boolean)
        .join(" ");

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: it handles keys and presses for the controls inside it
        <div
            ref={container}
            className={inputClasses}
            style={position}
            onKeyDown={closeOnEscape}
            onKeyDownCapture={() => setUsesKeyboard(true)}
            onMouseDown={keepFocusInField}
            onMouseDownCapture={() => setUsesKeyboard(false)}
        >
            {selectedCount > 0 && <span className="ai-chip">{selectedCount} selected</span>}
            {voice.name === "recording" ? (
                // Figma Canvas 5
                <>
                    <span className="ai-recording-dot" />
                    <Waveform levels={voice.levels} />
                    <span className="ai-timer">{formatTimer(voice.seconds)}</span>
                    <button
                        type="button"
                        ref={stopButton}
                        className="ai-icon-button ai-stop"
                        aria-label={TEXT.stop}
                        onClick={props.onStop}
                    >
                        <span className="ai-stop-square" />
                    </button>
                </>
            ) : (
                // Figma Canvas 3, 4 and 6; while transcribing, V1 (the typed text comes back after it)
                <>
                    <span className="ai-field">
                        <textarea
                            ref={field}
                            rows={1}
                            aria-label={TEXT.input}
                            aria-describedby={props.describedBy}
                            readOnly={isTranscribing}
                            value={isTranscribing ? "" : draft}
                            placeholder={placeholderFor(isTranscribing, selectedCount)}
                            onChange={(e) => props.onDraft(e.target.value)}
                            onKeyDown={onKeyDown}
                        />
                        {/* The wait shimmers in a copy over the field: WebKit can't reliably clip
                            a gradient to a placeholder. The placeholder stays for VoiceOver. */}
                        {isTranscribing && (
                            <span className="ai-transcribing-text" aria-hidden="true">
                                {TEXT.transcribing}
                            </span>
                        )}
                    </span>
                    <button
                        type="button"
                        className={`ai-icon-button${voice.name === "starting" ? " starting" : ""}`}
                        aria-label={TEXT.microphone}
                        disabled={voice.name !== "off"}
                        onClick={props.onMicrophone}
                    >
                        {isTranscribing ? MicSpinnerIcon : MicIcon}
                    </button>
                    <button
                        type="button"
                        className="ai-icon-button ai-send"
                        aria-label={TEXT.send}
                        disabled={!draft.trim() || voice.name !== "off"}
                        onClick={props.onSend}
                    >
                        {SendIcon}
                    </button>
                </>
            )}
        </div>
    );
}

function placeholderFor(isTranscribing: boolean, selectedCount: number) {
    if (isTranscribing) {
        return TEXT.transcribing;
    }
    return selectedCount > 0 ? TEXT.placeholderWithSelection : TEXT.placeholder;
}

/**
 * Figma Canvas 5: one bar per voice_level (about 10 a second), newest on the right once the
 * waveform is full; the bars not yet recorded are flat. As many bars as fit the width.
 */
function Waveform({ levels }: { levels: number[] }) {
    const box = useRef<HTMLDivElement>(null);
    const [barCount, setBarCount] = useState(0);

    // Measured before the first paint, and again when the chip comes or goes.
    useLayoutEffect(() => {
        const element = box.current;
        if (!element) {
            return;
        }

        const measure = () =>
            setBarCount(Math.floor((element.clientWidth + BAR_GAP) / (BAR_WIDTH + BAR_GAP)));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const recorded = barCount > 0 ? levels.slice(-barCount) : [];
    const idleCount = Math.max(barCount - recorded.length, 0);
    return (
        <div className="ai-waveform" ref={box} aria-hidden="true">
            {recorded.map((level, i) => (
                <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: a bar has no identity but its place
                    key={i}
                    style={{
                        height: Math.round(
                            BAR_MIN_HEIGHT + level * (BAR_MAX_HEIGHT - BAR_MIN_HEIGHT),
                        ),
                    }}
                />
            ))}
            {Array.from({ length: idleCount }, (_, i) => (
                <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: a bar has no identity but its place
                    key={`idle-${i}`}
                    className="idle"
                />
            ))}
        </div>
    );
}

/** voice_level's seconds (fractional) as "0:07". */
function formatTimer(seconds: number) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** voice_level: one more bar, and the time recorded so far. */
function withLevel(voice: Voice, params: Record<string, unknown>): Voice {
    if (voice.name !== "recording") {
        return voice;
    }

    const level = Number.isFinite(params.level) ? clamp(params.level as number, 0, 1) : 0;
    const seconds = Number.isFinite(params.seconds) ? (params.seconds as number) : voice.seconds;
    return { name: "recording", levels: [...voice.levels, level].slice(-MAX_LEVELS), seconds };
}

/**
 * Chinese and Japanese text has no spaces between words: dictation joins it directly. Korean
 * (Hangul) does use spaces, so it is not in the list.
 */
const NO_SPACE_CHARACTERS =
    "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef";
const ENDS_WITHOUT_SPACE = new RegExp(`[${NO_SPACE_CHARACTERS}]$`, "u");
const STARTS_WITHOUT_SPACE = new RegExp(`^[${NO_SPACE_CHARACTERS}]`, "u");

/**
 * Dictated text after what was typed: one space between, none next to CJK text or punctuation,
 * none at the start of a new line (a line break typed before it stays).
 */
function joinDictation(typed: string, spoken: string) {
    const before = typed.replace(/[ \t]+$/, "");
    if (!before.trim()) {
        return spoken;
    }

    const isTightJoin =
        before.endsWith("\n") ||
        ENDS_WITHOUT_SPACE.test(before) ||
        STARTS_WITHOUT_SPACE.test(spoken);
    return isTightJoin ? `${before}${spoken}` : `${before} ${spoken}`;
}

/** The input's left edge under the selection: in line with it, kept inside the canvas. */
function inputLeft(selection: Box, area: Box) {
    const maxLeft = area.right - INPUT_WIDTH - WINDOW_MARGIN;
    return clamp(selection.left - SELECTION_PADDING, area.left + WINDOW_MARGIN, maxLeft);
}

/**
 * The input's top: 12 px under the selection, kept inside the canvas; or centred at the bottom.
 * As it grows (`height`), under the selection the top stays and it grows down, so the selection
 * stays in sight; once its bottom reaches the canvas's edge, it grows up instead. Centred, the
 * bottom stays (ai.css) and it grows up.
 */
function inputTop(selection: Box | null, area: Box, height: number) {
    if (!selection) {
        return area.bottom - CENTRED_INPUT_GAP - height;
    }

    const maxTop = area.bottom - height - WINDOW_MARGIN;
    return clamp(
        selection.bottom + SELECTION_PADDING + INPUT_GAP,
        area.top + WINDOW_MARGIN,
        maxTop,
    );
}

/**
 * A toast under the open input (a voice failure, the last result) stays where the toasts go unless
 * the input covers that place (nothing selected, or a selection low on screen and in line with the
 * toast): then it sits 12 px above the input. The last result: A5 (nothing selected) and A6 (under
 * the selection) on the Figma page 缺少的畫面; the voice failures follow the same rule.
 */
function toastPositionUnderInput(
    selection: Box | null,
    area: Box,
    sizes: { toast: ToastBox; inputHeight: number },
) {
    const { toast, inputHeight } = sizes;
    const top = inputTop(selection, area, inputHeight);
    const toastTop = area.bottom - TOAST_GAP - toast.height;
    const endsAboveToast = top + inputHeight <= toastTop;
    // Centred, the input and the toast share the canvas's middle: they always line up.
    const left = selection ? inputLeft(selection, area) : null;
    const isBesideToast =
        left !== null && (left >= toast.right || left + INPUT_WIDTH <= toast.left);
    if (endsAboveToast || isBesideToast) {
        return undefined;
    }
    return { bottom: window.innerHeight - top + INPUT_GAP };
}

/** voice_result's error kind; an unknown one is shown as stt_failed. */
function voiceToastFor(error: unknown): VoiceToast {
    const isKnown =
        typeof error === "string" && error !== "cancelled" && Object.hasOwn(VOICE_FAILURES, error);
    return isKnown
        ? VOICE_FAILURES[error as keyof typeof VOICE_FAILURES]
        : VOICE_FAILURES.stt_failed;
}

/**
 * Keeps what went away (`value` turned null) for a moment, so a frozen copy of it can play its
 * exit. The copy goes on its animationend (`drop`), after `exitMs` (+50) at the latest, and at once
 * when `value` comes back.
 * ponytail: one copy at a time; a second exit before the first ends replaces it.
 */
function useExitCopy<T>(value: T | null, exitMs: number): [T | null, () => void] {
    const last = useRef<T | null>(null);
    const [copy, setCopy] = useState<T | null>(null);
    const isShown = value !== null;

    // Before paint, so the copy is on screen in the frame where the real one is gone. Runs before
    // the effect below, which would forget the last value.
    useLayoutEffect(() => {
        setCopy(isShown ? null : last.current);
        last.current = null;
    }, [isShown]);
    useLayoutEffect(() => {
        if (value !== null) {
            last.current = value;
        }
    });

    useEffect(() => {
        if (copy === null) {
            return;
        }
        const timer = setTimeout(() => setCopy(null), exitMs + 50);
        return () => clearTimeout(timer);
    }, [copy, exitMs]);

    // Also forgets the last value: dropped before the real one goes, no copy is made of it.
    const drop = useCallback(() => {
        last.current = null;
        setCopy(null);
    }, []);
    return [copy, drop];
}

/** A copy playing its exit (ai.css [data-leaving]): not read out, not in the way, gone when it ends. */
function leavingProps(onEnd: () => void) {
    return { "data-leaving": "", "aria-hidden": true, inert: true, onAnimationEnd: onEnd } as const;
}

/**
 * The view (scroll, zoom, and where the canvas sits in the window: the sidebar) that screen
 * positions on the canvas were measured in.
 */
function viewKey(api: Api) {
    const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
    return `${scrollX},${scrollY},${zoom.value},${offsetLeft},${offsetTop}`;
}

/**
 * AI Loading Placeholder: over what the request has drawn so far (`box`, the result's bounds on
 * screen; Figma docs/figma/ai-placeholder P2). It only appears once the draft holds a
 * result: a guess made before the AI draws is often in the wrong place. `view`: the scroll and
 * zoom `box` was measured in.
 */
function LoadingPlaceholder({
    box,
    view,
    leaving,
}: {
    box: Box;
    view: string;
    leaving?: ReturnType<typeof leavingProps>;
}) {
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    // Too small for the status line and the rows: only the fill, the outline and the shimmer.
    const isCompact = width < PLACEHOLDER_CONTENT_WIDTH || height < PLACEHOLDER_CONTENT_HEIGHT;

    // Only the result changing eases it over (ai.css); a pan or zoom takes it along at once, or it
    // would trail behind the canvas.
    const lastView = useRef(view);
    const viewMoved = lastView.current !== view;
    useEffect(() => {
        lastView.current = view;
    });

    return (
        <div
            className={isCompact ? "ai-placeholder compact" : "ai-placeholder"}
            style={{
                left: box.left,
                top: box.top,
                width,
                height,
                transition: viewMoved ? "none" : undefined,
            }}
            {...leaving}
        >
            <svg className="ai-placeholder-outline" aria-hidden="true">
                <rect width="100%" height="100%" rx="9.25" />
            </svg>
            {LoadingStatusIcon}
            <div className="ai-placeholder-row" />
            <div className="ai-placeholder-row" />
            <div className="ai-placeholder-row" />
            <div className="ai-placeholder-row" />
        </div>
    );
}

/** Canvas / Locked selection, 4 px outside the handed-over elements like Excalidraw's selection outline. */
function LockedSelection({
    box,
    leaving,
}: {
    box: Box;
    leaving?: ReturnType<typeof leavingProps>;
}) {
    const width = box.right - box.left + SELECTION_PADDING * 2;
    const height = box.bottom - box.top + SELECTION_PADDING * 2;

    // 1 px dashed #3c69fd at 60%. CSS `dashed` draws 3 px dashes; Figma's are 4 on, 4 off.
    return (
        <div
            className="ai-locked"
            style={{
                left: box.left - SELECTION_PADDING,
                top: box.top - SELECTION_PADDING,
                width,
                height,
            }}
            {...leaving}
        >
            <svg width={width} height={height} aria-hidden="true">
                <rect
                    x="0.5"
                    y="0.5"
                    width={Math.max(width - 1, 0)}
                    height={Math.max(height - 1, 0)}
                />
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
        left: clamp(
            selection.right + SELECTION_PADDING + FLOATING_BUTTON_GAP_X,
            area.left + WINDOW_MARGIN,
            maxLeft,
        ),
        top: clamp(
            selection.top - SELECTION_PADDING - FLOATING_BUTTON_RISE,
            area.top + WINDOW_MARGIN,
            maxTop,
        ),
    };
}

/** The canvas, and the AI's own buttons: focus there after a request leaves the keyboard free. */
const AI_OR_CANVAS_FOCUS = ".excalidraw-container, .ai-button, .ai-pill-cancel, .ai-toast-action";

/**
 * A request has ended: the input opens again under its toast, with the keyboard, for the next
 * question (A5, A6). Not while the user is busy elsewhere (userIsBusy: they dragged, drew, pressed a
 * key or the pointer on the canvas during the request; or they are typing in a label or a panel):
 * then only the toast, so nothing takes their keyboard.
 */
function phaseAfterRequest(toast: Toast, userIsBusy: boolean): Phase {
    const focused = document.activeElement;
    // The canvas has the focus after Send; the AI's own buttons after a click on them or Tab to them
    // (the toolbar's AI button, Cancel, a toast's action).
    const isOnCanvasOrAi = !!focused?.matches(AI_OR_CANVAS_FOCUS);
    const keyboardIsFree = !focused || focused === document.body || isOnCanvasOrAi;
    if (userIsBusy || !keyboardIsFree) {
        return { name: "toast", toast };
    }
    return { name: "input", toast };
}

/** The Done toast's text when the model ended without a final message. */
const DONE_WITHOUT_MESSAGE = "Done.";

/** The phase without `toast`, when it is still the one shown; the open input stays. */
function withoutToast(phase: Phase, toast: Toast): Phase {
    if (phase.name === "toast" && phase.toast === toast) {
        return { name: "idle" };
    }
    if (phase.name === "input" && phase.toast === toast) {
        return { name: "input" };
    }
    return phase;
}

/** The shell's ai_result (see native.ts). Anything that isn't one of its shapes counts as agent_failed. */
function toastFor(result: unknown): Toast {
    const fields =
        typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
    // The model can end without a final text; the work is still done.
    if (fields.status === "done") {
        const hasMessage = typeof fields.message === "string" && fields.message !== "";
        const message = hasMessage ? (fields.message as string) : DONE_WITHOUT_MESSAGE;
        return { icon: "ai", message, action: "undo", isReply: hasMessage, isStatus: true };
    }
    const kind = typeof fields.error === "string" ? fields.error : "";
    const toast = Object.hasOwn(FAILURES, kind)
        ? FAILURES[kind as AiErrorKind]
        : FAILURES.agent_failed;
    const reason = typeof fields.reason === "string" ? fields.reason : "";
    const known = Object.hasOwn(AGENT_FAILED_REASONS, reason)
        ? AGENT_FAILED_REASONS[reason]
        : undefined;
    if (kind === "agent_failed" && known?.noTryAgain) {
        return { icon: "error", message: known.message };
    }
    if (kind === "agent_failed" && known) {
        return { ...toast, message: known.message };
    }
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
function endRequest(api: Api, draft: Draft | null, end: RequestEnd): boolean {
    const { handedOverIds, done, covered } = end;
    const stillLocked = unlockAfterRequest(api);
    // Another drawing replaced the canvas meanwhile (draft.ts discardDrafts): leave it alone.
    if (draft?.discarded) {
        return false;
    }

    const selected = selectedIds(api);
    if (done) {
        const changed = !!draft && applyDraft(api, draft, stillLocked, covered);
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

/**
 * The UI over the canvas's edges once a result lands: the toolbar at the top; at the bottom the
 * input, which opens again, with the result's toast above it (A5).
 */
function coveredEdges(api: Api): Insets {
    const { offsetTop } = api.getAppState();
    const toolbar = document.querySelector(".App-toolbar")?.getBoundingClientRect();
    return {
        top: toolbar ? toolbar.bottom - offsetTop : 0,
        right: 0,
        bottom: CENTRED_INPUT_GAP + INPUT_HEIGHT + INPUT_GAP + TOAST_HEIGHT,
        left: 0,
    };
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

    // biome-ignore lint/correctness/useExhaustiveDependencies: handedOverKey stands for handedOverIds
    useEffect(() => {
        const update = () => {
            const next = readCanvasView(api, handedOverIds);
            setView((current) =>
                JSON.stringify(current) === JSON.stringify(next) ? current : next,
            );
        };
        update();
        const stopChange = api.onChange(update);
        const stopScroll = api.onScrollChange(update);
        window.addEventListener(DRAFT_CHANGE_EVENT, update);
        return () => {
            stopChange();
            stopScroll();
            window.removeEventListener(DRAFT_CHANGE_EVENT, update);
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
        result: toScreen(api, draftResultBounds()),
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

    return toScreen(api, getCommonBounds(chosen));
}

function toScreen(api: Api, bounds: readonly number[] | null): Box | null {
    if (!bounds) {
        return null;
    }

    const [x1, y1, x2, y2] = bounds;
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

    let area: { x: number; y: number; width: number; height: number };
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

/** The microphone's slot while transcribing: a thin ring with one darker arc, like macOS's spinner. */
const MicSpinnerIcon = (
    <svg
        className="ai-mic-spinner"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
    >
        <circle cx="8" cy="8" r="6" opacity="0.25" />
        <path d="M8 2a6 6 0 0 1 6 6" />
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
        style={{ stroke: "var(--ai-error-icon)" }}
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
