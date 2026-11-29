// The Settings and Setup check panels. Design: Figma "App / Dialog", "UI / Button", "UI / Field",
// "Setup / Check row", Settings 1–3, Setup check 1–5, and the agent-drawn T1–T3
// (docs/figma/README.md). Both are pop-up panels of the same size over a scrim; one at a time.
// The shell owns the settings and Claude Code's state (set_shell_state) and does the work; the
// page sends the user's choices (contract: the comment at the top of CanvasController.swift).
// States no frame shows are composed from the frames' own pieces; each is marked "No design".

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
    type FocusEvent,
    type KeyboardEvent,
    type MouseEvent,
    type ReactNode,
    useEffect,
    useLayoutEffect,
    useReducer,
    useRef,
    useState,
} from "react";
import { setThemePreference, themeState } from "./bridge";
import { postNative, type SettingsMessage } from "./native";
import {
    CLOSE_PANEL_EVENT,
    isPanelOpen,
    OPEN_PANEL_EVENT,
    openSetup,
    PANEL_CLOSED_EVENT,
    type PanelName,
} from "./panels";
import type { ClaudeCode, Settings, ShellState } from "./shell";
import "./dialogs.css";

type TestResult = { ok: true } | { ok: false; message: string };

/** The Voice input fields shown as typed; the key is never kept (see useVoiceInputDrafts). */
type TextField = "sttBaseURL" | "sttModel";

type CheckStatus = "checking" | "ok" | "failed" | "warning" | "waiting";

type CheckRow = {
    status: CheckStatus;
    label: string;
    detail: string;
};

type SetupScreen = {
    title: string;
    explanation: string;
    help: {
        heading: string;
        intro: string;
        command: string;
        /** Pasted into Terminal as it is: Copy beside it. */
        copyable?: boolean;
        hint?: string;
    } | null;
    buttons: ("chooseLocation" | "checkAgain" | "continue")[];
};

const API_KEY_BULLETS = "••••••••••••••••••••";
const INSTALL_COMMAND = "curl -fsSL https://claude.ai/install.sh | bash";
/** How long Copy shows its checkmark after a click. */
const COPIED_MS = 1500;
/** The shell keeps a key of printable ASCII without spaces, at most this long, and drops others. */
const KEY_MAX_LENGTH = 1024;

/** How a panel comes in: opened over the page, or swapped for the panel that was up. */
type PanelEnter = "open" | "swap";

/** Escape for the panel that is up (set by Dialog). Returns false when it may not be closed. */
let cancelOpenPanel: (() => boolean) | null = null;

/** ⌘W just closed a panel: while it is held, its repeats must not go on to close the note. */
let panelClosedByCommandW = false;

// Registered when this module loads, so ahead of Excalidraw's own listeners on window (added when
// it mounts): its command palette (⌘/, ⌘⇧P) would open behind a panel and run commands on the
// canvas, and its sidebars would take the first Escape.
window.addEventListener(
    "keydown",
    (e) => {
        const isCloseShortcut =
            e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "w";
        // Cleared by the next key pressed anew, not by keyup: macOS sends none for keys held with ⌘.
        if (isCloseShortcut && e.repeat && panelClosedByCommandW) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        panelClosedByCommandW = false;

        if (!isPanelOpen()) {
            return;
        }

        const isCommand = (e.metaKey || e.ctrlKey) && !e.altKey;
        const isPaletteShortcut =
            isCommand && (e.key === "/" || (e.shiftKey && e.key.toLowerCase() === "p"));
        if (isPaletteShortcut) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        if (e.key === "Escape" && !e.isComposing) {
            // Not the browser's own cancel: the panel closes the same way on every path.
            e.preventDefault();
            e.stopImmediatePropagation();
            cancelOpenPanel?.();
            return;
        }

        // ⌘W closes the panel, not the note: the page sees the key before the shell's menu, which
        // a prevented key never reaches. A panel that may not close leaves ⌘W to the menu.
        if (isCloseShortcut && cancelOpenPanel?.()) {
            panelClosedByCommandW = true;
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    },
    true,
);

// File > Close chosen with the pointer never comes by as a key: the shell asks first (closePanel).
window.addEventListener(CLOSE_PANEL_EVENT, (e) => {
    if (cancelOpenPanel?.()) {
        e.preventDefault();
    }
});

/**
 * Opens and closes the panels, and keeps the speech-to-text Test's state: a Test outlives the
 * Settings panel (up to ~35 s), and the shell answers it only once.
 * The owner's design: when Claude Code has a problem at launch, the Setup check opens by itself
 * and stays until Claude Code is found. A problem later on only shows in the status bar.
 */
export function Panels(props: {
    api: ExcalidrawImperativeAPI | null;
    shell: ShellState;
    /** Which panel is up, for the title bar's gear (App.tsx). */
    onOpenChange: (open: PanelName | null) => void;
}) {
    const [open, setOpen] = useState<PanelName | null>(null);
    /** "swap": the panel replaces one that was up (Settings' Open Setup), so it only fades in (dialogs.css). */
    const [enter, setEnter] = useState<PanelEnter>("open");
    const openRef = useRef<PanelName | null>(null);
    const opener = useRef<Element | null>(null);
    const api = useRef(props.api);
    api.current = props.api;
    /** Opened by the launch check: no closing until Claude Code is found. */
    const required = useRef(false);
    const launchChecked = useRef(false);
    const [testPending, setTestPending] = useState(false);
    const testPendingRef = useRef(false);
    /** Settings sent while a Test ran: its answer is about the old ones. */
    const sentDuringTest = useRef(false);
    const [testResult, setTestResult] = useState<TestResult | null>(null);

    const show = (name: PanelName) => {
        // The launch check comes first: Settings can wait until Claude Code works.
        if (required.current && name === "settings") {
            return;
        }

        // Focus goes back to what had it before the first panel opened (Settings' Open Setup
        // swaps one panel for the other).
        if (!openRef.current) {
            opener.current = document.activeElement;
        }

        // An Excalidraw dialog or its command palette would stay up behind the panel.
        if (api.current?.getAppState().openDialog) {
            api.current.updateScene({ appState: { openDialog: null } });
        }
        setEnter(openRef.current ? "swap" : "open");
        openRef.current = name;
        setOpen(name);
    };
    const showRef = useRef(show);
    showRef.current = show;

    useEffect(() => {
        const onOpen = (e: Event) => showRef.current((e as CustomEvent<PanelName>).detail);
        const onTestResult = (e: Event) => {
            testPendingRef.current = false;
            setTestPending(false);
            const isStale = sentDuringTest.current;
            sentDuringTest.current = false;
            setTestResult(isStale ? null : readTestResult((e as CustomEvent<unknown>).detail));
        };
        window.addEventListener(OPEN_PANEL_EVENT, onOpen);
        window.addEventListener("stt-test-result", onTestResult);
        return () => {
            window.removeEventListener(OPEN_PANEL_EVENT, onOpen);
            window.removeEventListener("stt-test-result", onTestResult);
        };
    }, []);

    // The first answer after launch that is not "checking" decides (the session's own state too).
    const claudeCodeState = props.shell.claudeCode.state;
    useEffect(() => {
        if (launchChecked.current || claudeCodeState === "checking") {
            return;
        }

        launchChecked.current = true;
        if (claudeCodeState !== "found") {
            required.current = true;
            showRef.current("setup");
        }
    }, [claudeCodeState]);

    // Before paint, so the gear changes in the panel's frame. Not a CSS :has() on the panel: rapid
    // open/close left WebKit's :has() style stale, the gear looking pressed with no panel up.
    const { onOpenChange } = props;
    useLayoutEffect(() => {
        onOpenChange(open);
    }, [open, onOpenChange]);

    // ⌘W and the window's close button close a panel that may be closed, else the note: the shell
    // decides from this message (CanvasController.windowCloseTarget) and never waits for the page.
    const staysUp = open === "setup" && required.current && claudeCodeState !== "found";
    const closablePanelUp = open !== null && !staysUp;
    useEffect(() => {
        postNative({ type: "panel", open: closablePanelUp });
    }, [closablePanelUp]);

    // After the panel is gone (and the page behind is no longer inert). The opener may be gone too
    // (the AI toast's button): then the canvas.
    const wasOpen = useRef(false);
    useEffect(() => {
        if (open) {
            wasOpen.current = true;
            return;
        }
        if (!wasOpen.current) {
            return;
        }

        wasOpen.current = false;
        // Here, not in Dialog's cleanup: Settings' Open Setup swaps one Dialog for another.
        window.dispatchEvent(new Event(PANEL_CLOSED_EVENT));
        const target =
            opener.current instanceof HTMLElement && opener.current.isConnected
                ? opener.current
                : null;
        const fallback = document.querySelector<HTMLElement>(".excalidraw-container");
        (target ?? fallback)?.focus({ preventScroll: true });
    }, [open]);

    const close = () => {
        openRef.current = null;
        required.current = false;
        setOpen(null);
        setTestResult(null);
    };

    const startTest = () => {
        if (testPendingRef.current) {
            return;
        }

        testPendingRef.current = true;
        setTestPending(true);
        setTestResult(null);
        postNative({ type: "testSpeechToText" });
    };

    const settingsSent = () => {
        if (testPendingRef.current) {
            sentDuringTest.current = true;
        }
        setTestResult(null);
    };

    if (open === "settings") {
        return (
            <SettingsPanel
                api={props.api}
                shell={props.shell}
                testPending={testPending}
                testResult={testResult}
                onTest={startTest}
                onSettingsSent={settingsSent}
                onClose={close}
                enter={enter}
            />
        );
    }
    if (open === "setup") {
        const mustStay = required.current && claudeCodeState !== "found";
        return (
            <SetupPanel
                claudeCode={props.shell.claudeCode}
                onClose={mustStay ? undefined : close}
                enter={enter}
            />
        );
    }
    return null;
}

function readTestResult(raw: unknown): TestResult {
    const fields = (typeof raw === "object" && raw !== null ? raw : {}) as {
        ok?: unknown;
        message?: unknown;
    };
    if (fields.ok === true) {
        return { ok: true };
    }

    const message =
        typeof fields.message === "string" && fields.message ? fields.message : "Test failed.";
    return { ok: false, message };
}

/** Settings 1–3: Appearance, Claude Code, Voice input. */
function SettingsPanel(props: {
    api: ExcalidrawImperativeAPI | null;
    shell: ShellState;
    testPending: boolean;
    testResult: TestResult | null;
    onTest: () => void;
    onSettingsSent: () => void;
    onClose: () => void;
    enter: PanelEnter;
}) {
    const { api } = props;
    const voice = useVoiceInputDrafts(props.shell.settings, props.onSettingsSent);
    const [, rerender] = useReducer((n: number) => n + 1, 0);

    // View > Theme sets a preference even when the canvas keeps its look (System on a light Mac).
    useEffect(() => {
        window.addEventListener("theme-preference", rerender);
        return () => window.removeEventListener("theme-preference", rerender);
    }, []);

    // The theme can also change from the View menu while the panel is up.
    useEffect(() => {
        if (!api) {
            return;
        }

        let theme = api.getAppState().theme;
        return api.onChange((_elements, appState) => {
            if (appState.theme !== theme) {
                theme = appState.theme;
                rerender();
            }
        });
    }, [api]);

    const chooseTheme = (value: string) => {
        setThemePreference(api, value);
        postNative({ type: "themePreference", value });
        rerender();
    };

    // The close button and the scrim keep what was typed (unless the key is refused: then the
    // panel stays to say so); Escape drops it.
    const closeKeepingEdits = () => {
        if (voice.commit()) {
            props.onClose();
        }
    };

    return (
        <Dialog
            name="settings"
            title="Settings"
            showCloseButton
            onClose={closeKeepingEdits}
            onCancel={props.onClose}
            enter={props.enter}
        >
            <SettingsGroup label="Appearance">
                <SettingsRow label="Theme">
                    <Segmented
                        label="Theme"
                        value={themeState.preference}
                        options={[
                            ["system", "System"],
                            ["light", "Light"],
                            ["dark", "Dark"],
                        ]}
                        onChange={chooseTheme}
                    />
                </SettingsRow>
            </SettingsGroup>
            <SettingsGroup label="Claude Code">
                <ClaudeCodeRows
                    claudeCode={props.shell.claudeCode}
                    model={props.shell.settings.model}
                />
            </SettingsGroup>
            <SettingsGroup
                label="Voice input"
                note="Voice needs its own speech-to-text key."
                onBlockMouseDown={keepFocusInFields}
            >
                <VoiceInputRows
                    settings={props.shell.settings}
                    voice={voice}
                    testPending={props.testPending}
                    testResult={props.testResult}
                    onTest={() => {
                        if (voice.commit()) {
                            props.onTest();
                        }
                    }}
                />
            </SettingsGroup>
        </Dialog>
    );
}

/**
 * A press on a label, a row or the Test button would move the focus to the panel, and that blur
 * would send one field alone: a key sent before its new URL is deleted by the shell. Clicking a
 * label still focuses its field (that happens on click). Text stays selectable where it matters.
 */
function keepFocusInFields(e: MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const isField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (isField || target.closest(".test-result, .key-error")) {
        return;
    }

    e.preventDefault();
}

function SettingsGroup(props: {
    label: string;
    note?: string;
    onBlockMouseDown?: (e: MouseEvent<HTMLDivElement>) => void;
    children: ReactNode;
}) {
    return (
        <section className="settings-group" aria-label={props.label}>
            <div className="settings-group-label">
                {props.label}
                {props.note && <span className="settings-group-note">· {props.note}</span>}
            </div>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: a press between the fields keeps their focus */}
            <div className="settings-block" onMouseDown={props.onBlockMouseDown}>
                {props.children}
            </div>
        </section>
    );
}

function SettingsRow(props: {
    label: ReactNode;
    hint?: string;
    htmlFor?: string;
    children?: ReactNode;
}) {
    return (
        <div className={`settings-row${props.hint ? " with-hint" : ""}`}>
            <div className="settings-label">
                {props.htmlFor ? (
                    <label htmlFor={props.htmlFor}>{props.label}</label>
                ) : (
                    <span>{props.label}</span>
                )}
                {props.hint && <span className="settings-hint">{props.hint}</span>}
            </div>
            {props.children}
        </div>
    );
}

function Segmented(props: {
    label: string;
    value: string;
    options: [string, string][];
    onChange: (value: string) => void;
}) {
    return (
        // biome-ignore lint/a11y/useSemanticElements: one row of buttons; a <fieldset> brings its own box
        <div className="segmented" role="group" aria-label={props.label}>
            {props.options.map(([value, text]) => (
                <button
                    type="button"
                    key={value}
                    className="segmented-option"
                    aria-pressed={props.value === value}
                    onClick={() => {
                        // The segment already chosen changes nothing.
                        if (props.value !== value) {
                            props.onChange(value);
                        }
                    }}
                >
                    {text}
                </button>
            ))}
        </div>
    );
}

/**
 * Settings 1 (found), Settings 3 (not_found), T3 (not_claude_code). The rest have no design:
 * checking reads like the status bar and keeps the rows of Settings 1; every other state is
 * Settings 3's row with its own word, and Location stays (Claude Code was found there).
 */
function ClaudeCodeRows(props: { claudeCode: ClaudeCode; model: Settings["model"] }) {
    const { claudeCode } = props;
    const state = claudeCode.state;
    const showLocation = state !== "not_found";
    const showModel = state === "found" || state === "checking";

    let status: ReactNode;
    if (state === "found") {
        status = (
            <span className="settings-value">
                <span className="status-dot" />
                Found · version {claudeCode.version} · signed in
            </span>
        );
    } else if (state === "checking") {
        status = (
            <span className="settings-value">
                {Spinner12}
                Checking Claude Code…
            </span>
        );
    } else if (state === "not_claude_code") {
        status = (
            <span className="settings-value problem">
                {alert12("var(--color-status-warn)")}
                The chosen file is not Claude Code
            </span>
        );
    }

    return (
        <>
            {status ? (
                <SettingsRow label="Status">{status}</SettingsRow>
            ) : (
                <SettingsRow
                    label="Status"
                    hint="AI features are off until Claude Code is installed and signed in."
                >
                    <span className="settings-control">
                        <span className="settings-value problem">
                            {alert12("var(--color-status-warn)")}
                            {notReadyWord(state)}
                        </span>
                        <button type="button" className="button" onClick={openSetup}>
                            Open Setup
                        </button>
                    </span>
                </SettingsRow>
            )}
            {showLocation && (
                <SettingsRow label="Location">
                    <span className="settings-control location">
                        <span className="settings-path">{claudeCode.displayPath}</span>
                        <button
                            type="button"
                            className="button"
                            onClick={() => postNative({ type: "chooseClaudeCode" })}
                        >
                            Choose Location…
                        </button>
                    </span>
                </SettingsRow>
            )}
            {showModel && (
                <SettingsRow label="Model">
                    <Segmented
                        label="Claude Code model"
                        value={props.model}
                        options={[
                            ["haiku", "Haiku"],
                            ["sonnet", "Sonnet"],
                            ["opus", "Opus"],
                        ]}
                        onChange={(model) =>
                            postNative({ type: "settings", model: model as Settings["model"] })
                        }
                    />
                </SettingsRow>
            )}
        </>
    );
}

/** "Not found" is Settings 3's; the others have no design. */
function notReadyWord(state: string): string {
    switch (state) {
        case "not_found":
            return "Not found";
        case "not_signed_in":
            return "Not signed in";
        case "version_too_old":
            return "Version too old";
        case "not_responding":
            return "Not responding";
        default:
            return "Not ready";
    }
}

type VoiceDrafts = ReturnType<typeof useVoiceInputDrafts>;

/**
 * What the user typed into the Voice input fields, until the shell has answered it. The fields
 * commit on Enter, or when the focus leaves the three of them; one commit sends every changed
 * field in one "settings" message (so a new URL and its new key arrive together). Committed
 * URL and model stay on screen until the next set_shell_state, which then shows what the shell
 * kept (it refuses bad values).
 * The key is not kept at all: its field is uncontrolled (React would copy a controlled value into
 * the DOM's value attribute), read when sent and emptied right after.
 * Refs, not state: a blur right after Enter (or the panel closing) must not send twice.
 */
function useVoiceInputDrafts(settings: Settings, onSent: () => void) {
    const [, rerender] = useReducer((n: number) => n + 1, 0);
    const typing = useRef<Partial<Record<TextField, string>>>({});
    const sent = useRef<Partial<Record<TextField, string>>>({});
    const keyInput = useRef<HTMLInputElement>(null);
    const [keyError, setKeyError] = useState<string | null>(null);
    const closed = useRef(false);

    // A new state from the shell answers what was sent.
    // biome-ignore lint/correctness/useExhaustiveDependencies: a new settings object from the shell is the trigger
    useEffect(() => {
        sent.current = {};
        rerender();
    }, [settings]);

    // Before the fields go (Escape): a blur while they are removed commits nothing.
    useLayoutEffect(() => {
        closed.current = false;
        return () => {
            closed.current = true;
        };
    }, []);

    const shown = (field: TextField): string =>
        typing.current[field] ?? sent.current[field] ?? settings[field];

    const type = (field: TextField, value: string) => {
        typing.current[field] = value;
        rerender();
    };

    const typeKey = () => {
        setKeyError(null);
        rerender();
    };

    /** Sends what changed. False when the key would be refused: nothing is sent, the text stays. */
    const commit = (): boolean => {
        if (closed.current) {
            return true;
        }

        // Checked before anything goes: a new URL sent without its key deletes the saved key.
        const key = keyInput.current?.value.trim() ?? "";
        const problem = key ? keyProblem(key) : null;
        if (problem) {
            setKeyError(problem);
            keyInput.current?.focus();
            return false;
        }

        const message: SettingsMessage = { type: "settings" };
        for (const [field, value] of Object.entries(typing.current) as [TextField, string][]) {
            const trimmed = value.trim();
            if (trimmed !== settings[field]) {
                message[field] = trimmed;
                sent.current[field] = trimmed;
            }
        }
        if (key) {
            message.sttApiKey = key;
            const input = keyInput.current;
            if (!input) {
                throw new Error("Settings: the API key field is not mounted");
            }
            input.value = "";
        }
        typing.current = {};
        rerender();

        if (Object.keys(message).length > 1) {
            postNative(message);
            onSent();
        }
        return true;
    };

    const keyTyped = () => !!keyInput.current?.value.trim();
    const hasKey = () => settings.sttApiKey !== "not_set" || keyTyped();

    return { shown, type, typeKey, commit, keyInput, keyTyped, keyError, hasKey };
}

/** The shell's own rule for a key, said before it would silently drop one. No design. */
function keyProblem(key: string): string | null {
    if (/\s/.test(key)) {
        return "A key can’t contain spaces.";
    }
    if (!/^[\x21-\x7e]+$/.test(key)) {
        return "A key can only contain letters, digits and symbols.";
    }
    if (key.length > KEY_MAX_LENGTH) {
        return `A key can’t be longer than ${KEY_MAX_LENGTH} characters.`;
    }
    return null;
}

/** Settings 1 with T1 (key not set) and T2 (Test failed). */
function VoiceInputRows(props: {
    settings: Settings;
    voice: VoiceDrafts;
    testPending: boolean;
    testResult: TestResult | null;
    onTest: () => void;
}) {
    const { voice } = props;
    const keyState = props.settings.sttApiKey;

    // T1: "Not set". "unreadable" has no design: a short plain note in the same place. A saved key's
    // bullets are drawn over the empty field, hidden from screen readers, which get a description.
    let keyPlaceholder: string | undefined;
    let keyDescription = "A key is saved. Type a new one to replace it.";
    if (keyState === "not_set") {
        keyPlaceholder = "Not set";
        keyDescription = "No key is saved.";
    }
    if (keyState === "unreadable") {
        keyPlaceholder = "Saved key can’t be read. Type it again.";
        keyDescription = "A key is saved but can’t be read. Type it again.";
    }
    const showBullets = keyState === "set" && !voice.keyTyped();

    // Moving to another Voice input field is still the same edit: a new URL and its key go to the
    // shell together.
    const commitOnLeave = (e: FocusEvent<HTMLElement>) => {
        const next = e.relatedTarget as HTMLElement | null;
        if (!next?.classList.contains("voice-field")) {
            voice.commit();
        }
    };
    const commitOnEnter = (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === "Enter" && !isComposing(e)) {
            e.preventDefault();
            voice.commit();
        }
    };
    const typeOneLine = (id: TextField, el: HTMLTextAreaElement) => {
        const caret = el.selectionStart;
        const newlines = /[\r\n]/g;
        const newlinesBeforeCaret = el.value.slice(0, caret).match(newlines)?.length ?? 0;
        voice.type(id, el.value.replace(newlines, ""));

        // React puts the caret at the end when it rewrites the value; put it back after the paste.
        if (newlinesBeforeCaret > 0 || el.value.match(newlines)) {
            queueMicrotask(() =>
                el.setSelectionRange(caret - newlinesBeforeCaret, caret - newlinesBeforeCaret),
            );
        }
    };

    // A one-line textarea, not an input: only a textarea can show a horizontal scroll bar for long
    // text. Enter commits (never a newline) and pasted newlines are dropped, so it stays one line.
    const textField = (id: TextField, label?: string) => (
        <textarea
            id={`settings-${id}`}
            className="field voice-field voice-text-field"
            rows={1}
            wrap="off"
            aria-label={label}
            value={voice.shown(id)}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => typeOneLine(id, e.target)}
            onBlur={commitOnLeave}
            onKeyDown={commitOnEnter}
        />
    );

    return (
        <>
            <SettingsRow label="API base URL" htmlFor="settings-sttBaseURL">
                {textField("sttBaseURL")}
            </SettingsRow>
            <SettingsRow label="API key" htmlFor="settings-sttApiKey">
                <span className="field-with-note">
                    <span className="key-field">
                        <input
                            ref={voice.keyInput}
                            id="settings-sttApiKey"
                            className="field voice-field"
                            type="password"
                            defaultValue=""
                            placeholder={keyPlaceholder}
                            aria-describedby="settings-key-state"
                            aria-invalid={voice.keyError ? true : undefined}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            onChange={voice.typeKey}
                            onBlur={commitOnLeave}
                            onKeyDown={commitOnEnter}
                        />
                        {showBullets && (
                            <span className="key-bullets" aria-hidden="true">
                                {API_KEY_BULLETS}
                            </span>
                        )}
                    </span>
                    {voice.keyError && (
                        <span className="settings-value problem key-error" role="alert">
                            {alert12("var(--color-status-danger)")}
                            {voice.keyError}
                        </span>
                    )}
                </span>
                <span id="settings-key-state" hidden>
                    {keyDescription}
                </span>
            </SettingsRow>
            <SettingsRow label="Model" htmlFor="settings-sttModel">
                {textField("sttModel", "Speech-to-text model")}
            </SettingsRow>
            <div className="settings-row settings-actions">
                <TestResultNote result={props.testResult} />
                <button
                    type="button"
                    className="button"
                    disabled={props.testPending || !voice.hasKey()}
                    aria-busy={props.testPending}
                    onClick={props.onTest}
                >
                    {props.testPending ? "Testing…" : "Test"}
                </button>
            </div>
        </>
    );
}

/** T2 for a failure; success has no design: the same place, a check and "Test passed". */
function TestResultNote(props: { result: TestResult | null }) {
    const { result } = props;
    return (
        <span className="settings-value problem test-result" role="status">
            {result && !result.ok && (
                <>
                    {alert12("var(--color-status-danger)")}
                    <span>{result.message}</span>
                </>
            )}
            {result?.ok && (
                <>
                    {Check12}
                    Test passed
                </>
            )}
        </span>
    );
}

/**
 * Setup check 1–5 by Claude Code's state; the states without a frame are marked. No onClose:
 * the launch check, which only Continue closes once Claude Code is found.
 */
function SetupPanel(props: { claudeCode: ClaudeCode; onClose?: () => void; enter: PanelEnter }) {
    const screen = setupScreen(props.claudeCode.state);
    const rows = setupRows(props.claudeCode);
    const twoButtons = screen.buttons.length > 1;

    return (
        <Dialog
            name="setup"
            title={screen.title}
            showCloseButton={false}
            onClose={props.onClose}
            onCancel={props.onClose}
            enter={props.enter}
        >
            {/* Announced when Check Again or Choose Location… brings a new state. */}
            <p className="setup-explanation" role="status">
                {screen.explanation}
            </p>
            {/* biome-ignore lint/a11y/useSemanticElements: flex rows; <ul> and <li> bring list styles */}
            <div className="setup-checks" role="list">
                {rows.map((row) => (
                    // biome-ignore lint/a11y/useSemanticElements: flex rows; <ul> and <li> bring list styles
                    <div key={row.label} className={`setup-row ${row.status}`} role="listitem">
                        <span className="setup-row-left">
                            <span className="setup-icon">{CHECK_ICONS[row.status]}</span>
                            <span className="setup-label">{row.label}</span>
                        </span>
                        <span className="setup-detail">{row.detail}</span>
                    </div>
                ))}
            </div>
            {screen.help && (
                <div className="setup-help">
                    <h3 className="setup-help-heading">{screen.help.heading}</h3>
                    <p className="setup-help-intro">{screen.help.intro}</p>
                    <SetupCommand command={screen.help.command} copyable={!!screen.help.copyable} />
                    {screen.help.hint && <p className="setup-help-hint">{screen.help.hint}</p>}
                </div>
            )}
            <div className="setup-footer">
                <p className={`setup-footer-text${twoButtons ? " stacked" : ""}`}>
                    <span>This app runs Claude Code. </span>
                    <span>You install it and sign in to it yourself.</span>
                </p>
                {screen.buttons.length > 0 && (
                    <div className="setup-buttons">
                        {screen.buttons.includes("chooseLocation") && (
                            <button
                                type="button"
                                className="button"
                                onClick={() => postNative({ type: "chooseClaudeCode" })}
                            >
                                Choose Location…
                            </button>
                        )}
                        {screen.buttons.includes("checkAgain") && (
                            <button
                                type="button"
                                className="button primary"
                                onClick={() => postNative({ type: "checkClaudeCode" })}
                            >
                                Check Again
                            </button>
                        )}
                        {screen.buttons.includes("continue") && props.onClose && (
                            <button
                                type="button"
                                className="button primary"
                                onClick={props.onClose}
                            >
                                Continue
                            </button>
                        )}
                    </div>
                )}
            </div>
        </Dialog>
    );
}

/** The command to type, selectable, and Copy in its box when it is pasted as it is. */
function SetupCommand(props: { command: string; copyable: boolean }) {
    const code = useRef<HTMLElement>(null);
    /** When Copy last worked; 0: it shows the copy icon. */
    const [copiedAt, setCopiedAt] = useState(0);
    const copied = copiedAt > 0;

    useEffect(() => {
        if (!copiedAt) {
            return;
        }
        const timer = setTimeout(() => setCopiedAt(0), COPIED_MS);
        return () => clearTimeout(timer);
    }, [copiedAt]);

    // Through the selection: navigator.clipboard may be missing on the app's own excalidraw://
    // page. When the copy fails the command stays selected, for ⌘C.
    const copy = () => {
        const selection = window.getSelection();
        if (!code.current || !selection) {
            return;
        }

        selection.selectAllChildren(code.current);
        if (document.execCommand("copy")) {
            selection.removeAllRanges();
            setCopiedAt(Date.now());
        }
    };

    // Figma P2 / P2b: Copy is an icon inside the box, a checkmark for a moment after it worked.
    // "Copied" is said once, by the status: the button's name stays Copy. Each copy adds a new
    // node there, so a second click is read out again.
    return (
        <div className="setup-command-row">
            <div className={props.copyable ? "setup-command copyable" : "setup-command"}>
                <code ref={code} className="setup-command-text">
                    {props.command}
                </code>
                {props.copyable && (
                    <button
                        type="button"
                        className="setup-copy"
                        aria-label="Copy"
                        data-mac-tip="Copy"
                        onClick={copy}
                    >
                        {copied ? CheckIcon14 : CopyIcon14}
                    </button>
                )}
            </div>
            {props.copyable && (
                <span className="panel-visually-hidden" role="status">
                    {copied && <span key={copiedAt}>Copied</span>}
                </span>
            )}
        </div>
    );
}

/**
 * App / Dialog: 800×584, centred over a scrim that covers the whole window, scrolling inside when
 * the window is too small. Modal (the native <dialog>): the page behind is inert, Tab stays in the
 * panel, and no key typed here reaches the canvas.
 */
function Dialog(props: {
    name: PanelName;
    title: string;
    /** The close button and a press on the scrim; absent: they do nothing. */
    onClose?: () => void;
    /** Escape; absent: it does nothing. */
    onCancel?: () => void;
    showCloseButton: boolean;
    enter: PanelEnter;
    children: ReactNode;
}) {
    const overlay = useRef<HTMLDialogElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const onCancel = useRef(props.onCancel);
    onCancel.current = props.onCancel;
    const titleId = `panel-title-${props.name}`;
    // Fixed when it opens: changing it later would restart the enter.
    const [enter] = useState(props.enter);

    useLayoutEffect(() => {
        const dialog = overlay.current;
        if (!dialog) {
            throw new Error("Panel: its <dialog> is not mounted when it opens");
        }
        dialog.showModal();
        cancelOpenPanel = () => {
            const cancel = onCancel.current;
            if (!cancel) {
                return false;
            }
            cancel();
            return true;
        };
        return () => {
            cancelOpenPanel = null;
            dialog.close();
        };
    }, []);

    // A button that goes away (Check Again turns the panel into "Checking") leaves the focus on the
    // page's body, where the canvas would take the keys: bring it back into the panel.
    useEffect(() => {
        if (!overlay.current?.contains(document.activeElement)) {
            panel.current?.focus({ preventScroll: true });
        }
    });

    useEffect(() => {
        // Capture on window, ahead of the canvas's own listener on document.
        const onStrayKey = (e: globalThis.KeyboardEvent) => {
            if (overlay.current?.contains(e.target as Node)) {
                return;
            }

            e.stopPropagation();
            panel.current?.focus({ preventScroll: true });
            if (e.key === "Tab") {
                e.preventDefault();
            }
        };
        window.addEventListener("keydown", onStrayKey, true);
        return () => window.removeEventListener("keydown", onStrayKey, true);
    }, []);

    const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
        // The canvas listens on document; keys typed in the panel stop here.
        e.stopPropagation();
        if (e.key === "Tab" && !isComposing(e)) {
            if (!panel.current) {
                throw new Error(`panel "${props.name}": its panel element is not mounted`);
            }
            keepTabInside(e, panel.current);
        }
    };

    const onScrimMouseDown = (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget) {
            e.preventDefault();
            props.onClose?.();
        }
    };

    return (
        <dialog
            ref={overlay}
            className="panel-overlay"
            data-panel={props.name}
            data-enter={enter}
            aria-labelledby={titleId}
            onKeyDown={onKeyDown}
            onKeyUp={(e) => e.stopPropagation()}
            onCancel={(e) => {
                e.preventDefault();
                props.onCancel?.();
            }}
            onMouseDown={onScrimMouseDown}
        >
            <div ref={panel} className="panel" tabIndex={-1}>
                <div className="panel-header">
                    <h2 id={titleId} className="panel-title">
                        {props.title}
                    </h2>
                    {props.showCloseButton && (
                        <button
                            type="button"
                            className="panel-close"
                            aria-label="Close"
                            onClick={props.onClose}
                        >
                            {CloseIcon}
                        </button>
                    )}
                </div>
                <div className="panel-body">{props.children}</div>
            </div>
        </dialog>
    );
}

function keepTabInside(e: KeyboardEvent, panel: HTMLElement) {
    const items = [
        ...panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"),
    ];
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) {
        e.preventDefault();
        return;
    }

    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
    }
    if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
    }
}

/** Title, explanation, help and buttons. Setup check 1–5; not_claude_code, not_responding and any
    unknown state have no design. */
function setupScreen(state: string): SetupScreen {
    const install = {
        heading: "How to install",
        intro: "Paste this into Terminal:",
        command: INSTALL_COMMAND,
        copyable: true,
        hint: "Installed somewhere unusual? Choose its location instead.",
    };

    switch (state) {
        case "checking":
            return {
                title: "Checking Claude Code…",
                explanation:
                    "The AI features run on Claude Code, which is installed separately on this Mac.",
                help: null,
                buttons: [],
            };
        case "found":
            return {
                title: "Claude Code is ready",
                explanation: "Everything checks out. AI requests use your own Claude plan.",
                help: null,
                buttons: ["continue"],
            };
        case "not_found":
        // No design for not_claude_code: Setup check 2, since the way out is the same (install it, or
        // choose the right file); row 1 says what is wrong.
        case "not_claude_code":
            return {
                title: "Claude Code not found",
                explanation: "The AI features run on Claude Code. Install it, then check again.",
                help: install,
                buttons: ["chooseLocation", "checkAgain"],
            };
        case "not_signed_in":
            return {
                title: "Sign in to Claude Code",
                explanation: "Claude Code is installed, but nobody is signed in yet.",
                help: {
                    heading: "How to sign in",
                    intro: "Open Claude Code in Terminal, then sign in with your Claude account:",
                    command: "claude   →   /login",
                    hint: "This app never sees your password. Requests use your own Claude plan.",
                },
                buttons: ["checkAgain"],
            };
        case "version_too_old":
            return {
                title: "Update Claude Code",
                explanation: "The installed version is too old for the AI features.",
                help: {
                    heading: "How to update",
                    intro: "Paste this into Terminal:",
                    command: "claude update",
                    copyable: true,
                },
                buttons: ["checkAgain"],
            };
        case "not_responding":
            return {
                title: "Claude Code didn’t answer",
                explanation: "Claude Code did not answer in time. Check again in a moment.",
                help: null,
                buttons: ["checkAgain"],
            };
        default:
            return {
                title: "Claude Code not ready",
                explanation:
                    "The AI features run on Claude Code, which is installed separately on this Mac.",
                help: null,
                buttons: ["checkAgain"],
            };
    }
}

/** The three checks, from what the shell found. */
function setupRows(claudeCode: ClaudeCode): CheckRow[] {
    const { state, displayPath, version, signedIn } = claudeCode;
    if (state === "checking") {
        return [
            {
                status: "checking",
                label: "Claude Code installed",
                detail: "Looking for the claude program…",
            },
            { status: "checking", label: "Signed in", detail: "Checking sign-in…" },
            { status: "checking", label: "Version", detail: "Checking version…" },
        ];
    }

    const notChecked = "Not checked yet";

    let installed: CheckRow = {
        status: "ok",
        label: "Claude Code installed",
        detail: displayPath ?? "",
    };
    if (state === "not_found") {
        installed = {
            status: "failed",
            label: "Claude Code installed",
            detail: "Not found in the usual locations",
        };
    }
    if (state === "not_claude_code") {
        installed = {
            status: "failed",
            label: "Claude Code installed",
            detail: "The chosen file is not Claude Code",
        };
    }

    // version_too_old: Setup check 4 shows "Using your Claude plan", but the shell does not check
    // sign-in then (signedIn is null), so the row says so.
    let signIn: CheckRow = { status: "waiting", label: "Signed in", detail: notChecked };
    if (signedIn === true) {
        signIn = { status: "ok", label: "Signed in", detail: "Using your Claude plan" };
    }
    if (signedIn === false) {
        signIn = { status: "failed", label: "Signed in", detail: "Not signed in" };
    }
    const versionAnswered = state === "not_responding" && version !== null;
    if (signedIn === null && versionAnswered) {
        signIn = { status: "failed", label: "Signed in", detail: "Did not answer" };
    }

    let versionRow: CheckRow = { status: "waiting", label: "Version", detail: notChecked };
    if (version) {
        versionRow = { status: "ok", label: "Version", detail: version };
    }
    if (state === "version_too_old") {
        const detail = `Found ${version} · requires ${claudeCode.minimumVersion} or later`;
        versionRow = { status: "warning", label: "Version", detail };
    }
    if (state === "not_responding" && !version) {
        versionRow = { status: "failed", label: "Version", detail: "Did not answer" };
    }

    return [installed, signIn, versionRow];
}

function isComposing(e: KeyboardEvent) {
    return e.nativeEvent.isComposing || e.keyCode === 229;
}

// Icons from docs/figma/icons, with their Figma colours.
/** icon/copy and icon/check at 14 px (Figma P2 / P2b); text/secondary from .setup-copy. */
const CopyIcon14 = (
    <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M6.2 4.6H10.8C11.6837 4.6 12.4 5.31634 12.4 6.2V10.8C12.4 11.6837 11.6837 12.4 10.8 12.4H6.2C5.31634 12.4 4.6 11.6837 4.6 10.8V6.2C4.6 5.31634 5.31634 4.6 6.2 4.6Z" />
        <path d="M2.4 9.4C1.95 9.2 1.6 8.75 1.6 8.2V3.2C1.6 2.32 2.32 1.6 3.2 1.6H8.2C8.75 1.6 9.2 1.95 9.4 2.4" />
    </svg>
);
const CheckIcon14 = (
    <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M2.9167 7L5.8333 9.9167L11.6667 4.0833" />
    </svg>
);
const CloseIcon = (
    <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        style={{ stroke: "var(--color-text-secondary)" }}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M12 4L4 12M4 4L12 12" />
    </svg>
);

/** icon/alert at 12 px: status/warn (Settings 3, T3) or status/danger (T2). */
function alert12(color: string) {
    return (
        <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            style={{ stroke: color }}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M6.00001 4.5V6.5M6.00001 8H6.00501M5.18151 1.7955L1.12851 8.5625C1.04496 8.70719 1.00074 8.87124 1.00026 9.03832C0.999785 9.2054 1.04306 9.3697 1.12578 9.51487C1.2085 9.66003 1.32779 9.78102 1.47178 9.86578C1.61577 9.95054 1.77944 9.99612 1.94651 9.998H10.0535C10.2205 9.99607 10.3841 9.95048 10.528 9.86574C10.6719 9.78101 10.7912 9.66009 10.8739 9.51499C10.9566 9.3699 10.9999 9.20569 10.9995 9.03868C10.9991 8.87167 10.9549 8.70768 10.8715 8.563L6.81851 1.795C6.73324 1.65425 6.61311 1.53787 6.46973 1.4571C6.32636 1.37632 6.16457 1.33389 6.00001 1.33389C5.83544 1.33389 5.67366 1.37632 5.53028 1.4571C5.38691 1.53787 5.26678 1.65425 5.18151 1.795V1.7955Z" />
        </svg>
    );
}

/** icon/check at 12 px, status/ok (no design: Test passed). */
const Check12 = (
    <svg
        width="12"
        height="12"
        viewBox="0 0 14 14"
        fill="none"
        style={{ stroke: "var(--color-status-ok)" }}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M2.91668 7L5.83334 9.91666L11.6667 4.08333" />
    </svg>
);

/** icon/sfSpinner at 12 px, as in the status bar (no design: Settings while checking). */
const Spinner12 = (
    <svg
        className="panel-spinner"
        width="12"
        height="12"
        viewBox="-0.9 -0.9 12 12"
        fill="none"
        style={{ stroke: "var(--color-text-tertiary)" }}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M5.1 0.6V2.6" />
        <path opacity="0.9" d="M8.3 1.9L6.85 3.35" />
        <path opacity="0.8" d="M9.6 5.1H7.6" />
        <path opacity="0.65" d="M8.3 8.3L6.85 6.85" />
        <path opacity="0.5" d="M5.1 9.6V7.6" />
        <path opacity="0.4" d="M1.9 8.3L3.35 6.85" />
        <path opacity="0.3" d="M0.6 5.1H2.6" />
        <path opacity="0.2" d="M1.9 1.9L3.35 3.35" />
    </svg>
);

/** Setup / Check row status icons: 14 px in a 16 px slot; the waiting ring fills the slot. */
const CHECK_ICONS: Record<CheckStatus, ReactNode> = {
    checking: (
        <svg
            className="panel-spinner"
            width="14"
            height="14"
            viewBox="-1.15 -1.15 14 14"
            fill="none"
            style={{ stroke: "var(--color-text-secondary)" }}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-label="Checking"
        >
            <path d="M5.85 0.6V2.93333" />
            <path opacity="0.9" d="M9.58333 2.11666L7.89167 3.80833" />
            <path opacity="0.8" d="M11.1 5.85H8.76667" />
            <path opacity="0.65" d="M9.58333 9.58334L7.89167 7.89167" />
            <path opacity="0.5" d="M5.85 11.1V8.76667" />
            <path opacity="0.4" d="M2.11667 9.58334L3.80833 7.89167" />
            <path opacity="0.3" d="M0.6 5.85H2.93333" />
            <path opacity="0.2" d="M2.11667 2.11666L3.80833 3.80833" />
        </svg>
    ),
    ok: (
        <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            style={{ stroke: "var(--color-status-ok)" }}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-label="OK"
        >
            <path d="M2.91668 7L5.83334 9.91666L11.6667 4.08333" />
        </svg>
    ),
    failed: (
        <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            style={{ stroke: "var(--color-status-danger)" }}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-label="Failed"
        >
            <path d="M10.5 3.5L3.5 10.5M3.5 3.5L10.5 10.5" />
        </svg>
    ),
    warning: (
        <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            style={{ stroke: "var(--color-status-warn)" }}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-label="Warning"
        >
            <path d="M7.00001 5.25V7.58333M7.00001 9.33333H7.00584M6.04509 2.09475L1.31659 9.98958C1.21912 10.1584 1.16753 10.3498 1.16697 10.5447C1.16642 10.7396 1.2169 10.9313 1.31341 11.1007C1.40992 11.27 1.54909 11.4112 1.71707 11.5101C1.88506 11.609 2.07601 11.6621 2.27093 11.6643H11.7291C11.9239 11.6621 12.1148 11.6089 12.2827 11.51C12.4506 11.4112 12.5897 11.2701 12.6862 11.1008C12.7827 10.9316 12.8332 10.74 12.8327 10.5451C12.8322 10.3503 12.7808 10.159 12.6834 9.99016L7.95493 2.09417C7.85544 1.92996 7.71529 1.79418 7.54802 1.69995C7.38075 1.60571 7.192 1.5562 7.00001 1.5562C6.80802 1.5562 6.61927 1.60571 6.452 1.69995C6.28472 1.79418 6.14458 1.92996 6.04509 2.09417V2.09475Z" />
        </svg>
    ),
    waiting: (
        <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            style={{ stroke: "var(--color-text-tertiary)" }}
            strokeWidth="1.25"
            aria-label="Not checked"
        >
            <circle cx="8" cy="8" r="4.375" />
        </svg>
    ),
};
