// Messages between the page and the Swift shell.
//
// Page -> Swift: window.webkit.messageHandlers.native.postMessage(msg)
// Swift -> page: webView.callAsyncJavaScript("window.excalidrawBridge.handle(m, p)")
// Startup data:  window.__invicSession, set by the app before the page runs (a WKUserScript at
//                document start: no round trip, and index.html's startup shell can read it before
//                the first paint); without it, GET __native__/session (the same body, served by the
//                app's URL scheme handler).
// Library:       GET __native__/library, once Excalidraw is there (not in the startup data, so a
//                big library does not delay the first paint).

import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import type { LibraryItems_anyVersion } from "@excalidraw/excalidraw/types";

export type NativeMessage =
    | { type: "ready" }
    | { type: "dirty"; value: boolean }
    /** The drawing changed and editing paused for 2 s: the shell saves it (bridge.ts). */
    | { type: "autosave" }
    | { type: "library"; items: string }
    /** The canvas colour as displayed (at Home, Home's), so the window's title bar can match it. */
    | { type: "appearance"; theme: string; background: string }
    | { type: "menu"; action: "new" | "open" | "save" }
    /** Opens one of the shell's recent notes (Home row, sidebar row). See shell.tsx. */
    | { type: "openRecentNote"; path: string }
    /** Places in the title bar row that are buttons (everything else drags the window). */
    | { type: "titlebarHoles"; rects: number[][] }
    /** The sidebar was shown or hidden (also sent once at start), for View > Show / Hide Sidebar. */
    | { type: "sidebar"; open: boolean }
    /** A Settings or Setup check panel that may be closed is up, or not (also once at start), for ⌘W. */
    | { type: "panel"; open: boolean }
    /** The user picked a theme in Excalidraw's menu / the View menu. */
    | { type: "themePreference"; value: string }
    /** What the Edit menu can do right now (see watchEditState in bridge.ts). */
    | {
          type: "editState";
          textEditing: boolean;
          canUndo: boolean;
          canRedo: boolean;
          hasSelection: boolean;
      }
    | AiSend
    | { type: "aiCancel" }
    /** Settings and Setup check (dialogs.tsx); see the comment at the top of CanvasController.swift. */
    | SettingsMessage
    | { type: "chooseClaudeCode" }
    | { type: "checkClaudeCode" }
    | { type: "testSpeechToText" }
    /** Voice input (ai.tsx); the rules, ids included, are at the top of CanvasController.swift. */
    | { type: "voiceStart" | "voiceStop" | "voiceCancel"; id: number }
    | { type: "openMicrophoneSettings" };

/** voice_result's error kinds (CanvasController.swift). */
export type VoiceError =
    | "microphone_denied"
    | "recording_failed"
    | "stt_not_configured"
    | "stt_failed"
    | "cancelled";

/** Any subset of the fields. sttApiKey is a new key, never "" (absent leaves the saved key). */
export type SettingsMessage = {
    type: "settings";
    model?: "haiku" | "sonnet" | "opus";
    sttBaseURL?: string;
    sttModel?: string;
    sttApiKey?: string;
};

// AI requests (ai.tsx). The page never talks to the server and never sees the token.
//
// Page -> Swift, when the user presses Send (or Try Again):
//   { type: "aiSend", request, selectedIds, screenshot }
//   - request:     what the user typed, trimmed, never empty.
//   - selectedIds: the element ids selected when Send was pressed; [] when nothing was selected.
//   - screenshot:  PNG as plain base64 (no "data:" prefix), at most 1568 px wide and high: the
//                  selection plus a margin, or the visible part of the canvas when nothing is selected.
//   Swift adds noteFolder, model and the token and sends POST /generate with these fields.
//   The page sends one aiSend at a time: no new one until the result of the last one came back.
//
// Page -> Swift, when the user presses Cancel while the AI works:
//   { type: "aiCancel" }
//   Swift cancels the running /generate (aborts the HTTP request); nothing to do if none is running.
//
// Swift -> page, exactly once for every aiSend, also after aiCancel:
//   excalidrawBridge.handle("ai_result", JSON)
//   - done:   { "status": "done", "message": "…" }  (the server's 200 body as is)
//   - failed: { "error": kind, "message": "…" }     (the server's error body as is)
//     kind: "bad_request" | "busy" | "claude_code_unavailable" | "unexpected_tools" | "usage_limit"
//           | "agent_failed" | "cancelled"
//     agent_failed also has "reason": "unreachable" | "server_error" | "timeout" | "overloaded"
//           | "needs_credits" | "crashed" | "max_turns" | "memory_open" | "memory_save" | "unknown"
//   After aiCancel the aborted request has no response body: Swift answers { "error": "cancelled" }
//   itself. Any other failure Swift sees on its own is agent_failed with its own reason:
//   "unreachable" (server not running or not reachable), "timeout" or "server_error" (401, a body
//   it can't read).
//   While the request only waits for the note's memory to be organized, the server's
//   memory_status { organizing } switches the working pill's label (CanvasController.swift).
//   The page shows its own text for each kind (for agent_failed, for each reason); `message` is only
//   shown for "done", otherwise it is for the log. Anything else (not an object, an unknown kind)
//   is shown as agent_failed. "done" with an empty or missing
//   message is still done (the model can end without a final text); the page shows "Done.".
export type AiSend = { type: "aiSend"; request: string; selectedIds: string[]; screenshot: string };

export type AiErrorKind =
    | "bad_request"
    | "busy"
    | "claude_code_unavailable"
    | "unexpected_tools"
    | "usage_limit"
    | "agent_failed"
    | "cancelled";

export type AiResult =
    | { status: "done"; message: string }
    | { error: AiErrorKind; reason?: string; message?: string };

export type Session = {
    /** Parsed .excalidraw JSON of the last autosave, or null. */
    scene: ImportedDataState | null;
    /** "system", "light" or "dark" (null: follow the system). */
    theme: "light" | "dark" | "system" | null;
    /** True when the restored scene has changes not yet saved to its file. */
    dirty: boolean;
    /** The shell's state for the screens around the canvas (read by shell.tsx), or absent. */
    shellState?: unknown;
};

declare global {
    interface Window {
        webkit?: {
            messageHandlers?: {
                native?: { postMessage: (msg: unknown) => void };
            };
        };
        excalidrawBridge?: {
            handle: (method: string, params: string) => Promise<string>;
        };
        EXCALIDRAW_ASSET_PATH?: string | string[];
        /** The session, set by the app at document start (see the top of this file). */
        __invicSession?: unknown;
    }
}

export function postNative(msg: NativeMessage) {
    window.webkit?.messageHandlers?.native?.postMessage(msg);
}

export async function loadSession(): Promise<Session> {
    const empty: Session = { scene: null, theme: null, dirty: false };
    const injected = window.__invicSession;
    if (typeof injected === "object" && injected !== null) {
        // Read once: nothing else in the page should rely on it
        delete window.__invicSession;
        return { ...empty, ...injected };
    }

    try {
        const res = await fetch(new URL("__native__/session", location.href), {
            cache: "no-store",
        });
        if (!res.ok) {
            return empty;
        }
        return { ...empty, ...(await res.json()) };
    } catch {
        return empty;
    }
}

/**
 * The library the app keeps. Excalidraw also reads it before each save, to apply its change to.
 * Outside the app there is none (the page's own server has no such path).
 */
export async function loadLibrary(): Promise<{ libraryItems: LibraryItems_anyVersion } | null> {
    const res = await fetch(new URL("__native__/library", location.href), { cache: "no-store" });
    if (!res.ok) {
        return null;
    }

    // null: no library saved yet
    const items = await res.json();
    return { libraryItems: items ?? [] };
}
