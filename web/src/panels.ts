// Opens the Settings and Setup check panels (dialogs.tsx). Any part of the page can call these;
// the one panel host in App.tsx listens for the event.

export type PanelName = "settings" | "setup";

export const OPEN_PANEL_EVENT = "open-panel";

/** The last panel went away (dialogs.tsx): what waited behind it (the AI's toast) goes on. */
export const PANEL_CLOSED_EVENT = "panel-closed";

/** The shell's Ask AI… (⌘J) and Stop AI Request (⌘.) menu items, read by ai.tsx (bridge.ts). */
export const TOGGLE_AI_INPUT_EVENT = "toggle-ai-input";
export const CANCEL_AI_REQUEST_EVENT = "cancel-ai-request";

/** The title bar's settings gear, and the shell's open_settings (Invic > Settings…). */
export function openSettings() {
    openPanel("settings");
}

/** The status bar's Claude Code state, the AI toast's "Open Setup" and Settings' "Open Setup". */
export function openSetup() {
    openPanel("setup");
}

/** The shell's File > Close while a panel is up (dialogs.tsx listens). */
export const CLOSE_PANEL_EVENT = "close-panel";

/**
 * Closes the panel that is up, as Escape does. Returns whether one closed: false with none up, or
 * with the Setup check at launch, which may not be closed.
 */
export function closePanel(): boolean {
    return !window.dispatchEvent(new Event(CLOSE_PANEL_EVENT, { cancelable: true }));
}

/** A panel covers the window: menu commands and gestures must leave the canvas behind it alone. */
export function isPanelOpen() {
    return document.querySelector(".panel-overlay") !== null;
}

function openPanel(name: PanelName) {
    window.dispatchEvent(new CustomEvent(OPEN_PANEL_EVENT, { detail: name }));
}
