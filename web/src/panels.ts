// Opens the Settings and Setup check panels (dialogs.tsx). Any part of the page can call these;
// the one panel host in App.tsx listens for the event.

export type PanelName = "settings" | "setup";

export const OPEN_PANEL_EVENT = "open-panel";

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

/** A panel covers the window: menu commands and gestures must leave the canvas behind it alone. */
export function isPanelOpen() {
    return document.querySelector(".panel-overlay") !== null;
}

function openPanel(name: PanelName) {
    window.dispatchEvent(new CustomEvent(OPEN_PANEL_EVENT, { detail: name }));
}
