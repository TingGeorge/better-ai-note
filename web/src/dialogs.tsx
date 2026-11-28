// The Settings and Setup check panels. Design: Figma "App / Dialog", "UI / Button", "UI / Field",
// "Setup / Check row", Settings 1–3, Setup check 1–5, and the agent-drawn T1–T3
// (docs/figma/README.md). Both are pop-up panels of the same size over a scrim; one at a time.
// The shell owns the settings and Claude Code's state (set_shell_state) and does the work; the
// page sends the user's choices (contract: the comment at the top of CanvasController.swift).
// States no frame shows are composed from the frames' own pieces; each is marked "No design".
import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { setThemePreference, themeState } from "./bridge";
import { postNative, type SettingsMessage } from "./native";
import { OPEN_PANEL_EVENT, openSetup, type PanelName } from "./panels";
import type { ClaudeCode, Settings, ShellState } from "./shell";
import "./dialogs.css";

type TestResult = { ok: true } | { ok: false; message: string };

type VoiceField = "sttBaseURL" | "sttApiKey" | "sttModel";

type CheckStatus = "checking" | "ok" | "failed" | "warning" | "waiting";

type CheckRow = {
  status: CheckStatus;
  label: string;
  detail: string;
};

type SetupScreen = {
  title: string;
  explanation: string;
  help: { heading: string; intro: string; command: string; hint?: string } | null;
  buttons: ("chooseLocation" | "checkAgain" | "continue")[];
};

const API_KEY_BULLETS = "••••••••••••••••••••";
const INSTALL_COMMAND = "curl -fsSL https://claude.ai/install.sh | bash";

/**
 * Opens and closes the panels, and keeps the speech-to-text Test's state: a Test outlives the
 * Settings panel (up to ~35 s), and the shell answers it only once.
 */
export function Panels(props: { api: ExcalidrawImperativeAPI | null; shell: ShellState }) {
  const [open, setOpen] = useState<PanelName | null>(null);
  const openRef = useRef<PanelName | null>(null);
  const opener = useRef<Element | null>(null);
  const [testPending, setTestPending] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      // Focus goes back to what had it before the first panel opened (Settings' Open Setup
      // swaps one panel for the other).
      if (!openRef.current) {
        opener.current = document.activeElement;
      }

      openRef.current = (e as CustomEvent<PanelName>).detail;
      setOpen(openRef.current);
    };
    const onTestResult = (e: Event) => {
      setTestPending(false);
      setTestResult(readTestResult((e as CustomEvent<unknown>).detail));
    };
    window.addEventListener(OPEN_PANEL_EVENT, onOpen);
    window.addEventListener("stt-test-result", onTestResult);
    return () => {
      window.removeEventListener(OPEN_PANEL_EVENT, onOpen);
      window.removeEventListener("stt-test-result", onTestResult);
    };
  }, []);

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
    const target = opener.current instanceof HTMLElement && opener.current.isConnected ? opener.current : null;
    const fallback = document.querySelector<HTMLElement>(".excalidraw-container");
    (target ?? fallback)?.focus({ preventScroll: true });
  }, [open]);

  const close = () => {
    openRef.current = null;
    setOpen(null);
    setTestResult(null);
  };

  const startTest = () => {
    if (testPending) {
      return;
    }

    setTestPending(true);
    setTestResult(null);
    postNative({ type: "testSpeechToText" });
  };

  if (open === "settings") {
    return (
      <SettingsPanel
        api={props.api}
        shell={props.shell}
        testPending={testPending}
        testResult={testResult}
        onTest={startTest}
        onSettingsSent={() => setTestResult(null)}
        onClose={close}
      />
    );
  }
  if (open === "setup") {
    return <SetupPanel claudeCode={props.shell.claudeCode} onClose={close} />;
  }
  return null;
}

function readTestResult(raw: unknown): TestResult {
  const fields = (typeof raw === "object" && raw !== null ? raw : {}) as { ok?: unknown; message?: unknown };
  if (fields.ok === true) {
    return { ok: true };
  }

  const message = typeof fields.message === "string" && fields.message ? fields.message : "Test failed.";
  return { ok: false, message };
}

/**
 * App / Dialog: 800×584, centred over a scrim that covers the whole window, scrolling inside when
 * the window is too small. Modal: the page behind is inert, Tab stays in the panel, and no key
 * typed here reaches the canvas.
 */
function Dialog(props: {
  name: PanelName;
  title: string;
  /** The close button and a click on the scrim. */
  onClose: () => void;
  /** Escape. */
  onCancel: () => void;
  showCloseButton: boolean;
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const onCancel = useRef(props.onCancel);
  onCancel.current = props.onCancel;
  const titleId = `panel-title-${props.name}`;

  useLayoutEffect(() => {
    const dialog = overlay.current!;
    dialog.showModal();
    return () => dialog.close();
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
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel.current();
      }
    };
    window.addEventListener("keydown", onStrayKey, true);
    return () => window.removeEventListener("keydown", onStrayKey, true);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    // The canvas listens on document; keys typed in the panel stop here.
    e.stopPropagation();
    if (isComposing(e)) {
      return;
    }

    if (e.key === "Escape") {
      // Not the browser's own cancel: the panel closes the same way on every path.
      e.preventDefault();
      props.onCancel();
      return;
    }
    if (e.key === "Tab") {
      keepTabInside(e, panel.current!);
    }
  };

  const onScrimMouseDown = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) {
      e.preventDefault();
      props.onClose();
    }
  };

  return (
    <dialog
      ref={overlay}
      className="panel-overlay"
      data-panel={props.name}
      aria-labelledby={titleId}
      aria-modal="true"
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        props.onCancel();
      }}
      onMouseDown={onScrimMouseDown}
    >
      <div ref={panel} className="panel" tabIndex={-1}>
        <div className="panel-header">
          <h2 id={titleId} className="panel-title">
            {props.title}
          </h2>
          {props.showCloseButton && (
            <button className="panel-close" aria-label="Close" onClick={props.onClose}>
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
  const items = [...panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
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

/** Settings 1–3: Appearance, Claude Code, Voice input. */
function SettingsPanel(props: {
  api: ExcalidrawImperativeAPI | null;
  shell: ShellState;
  testPending: boolean;
  testResult: TestResult | null;
  onTest: () => void;
  onSettingsSent: () => void;
  onClose: () => void;
}) {
  const voice = useVoiceInputDrafts(props.shell.settings, props.onSettingsSent);
  const [theme, setTheme] = useState(themeState.preference);

  const chooseTheme = (value: string) => {
    setTheme(value);
    if (props.api) {
      setThemePreference(props.api, value);
    } else {
      themeState.preference = value;
    }
    postNative({ type: "themePreference", value });
  };

  // The close button and the scrim keep what was typed; Escape drops it.
  const closeKeepingEdits = () => {
    voice.commit();
    props.onClose();
  };

  return (
    <Dialog
      name="settings"
      title="Settings"
      showCloseButton
      onClose={closeKeepingEdits}
      onCancel={props.onClose}
    >
      <SettingsGroup label="Appearance">
        <SettingsRow label="Theme">
          <Segmented
            label="Theme"
            value={theme}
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
        <ClaudeCodeRows claudeCode={props.shell.claudeCode} model={props.shell.settings.model} />
      </SettingsGroup>
      <SettingsGroup label="Voice input" note="Voice needs its own speech-to-text key.">
        <VoiceInputRows
          settings={props.shell.settings}
          voice={voice}
          testPending={props.testPending}
          testResult={props.testResult}
          onTest={() => {
            voice.commit();
            props.onTest();
          }}
        />
      </SettingsGroup>
    </Dialog>
  );
}

function SettingsGroup(props: { label: string; note?: string; children: ReactNode }) {
  return (
    <section className="settings-group" aria-label={props.label}>
      <div className="settings-group-label">
        {props.label}
        {props.note && <span className="settings-group-note">· {props.note}</span>}
      </div>
      <div className="settings-block">{props.children}</div>
    </section>
  );
}

function SettingsRow(props: { label: ReactNode; hint?: string; htmlFor?: string; children?: ReactNode }) {
  return (
    <div className={`settings-row${props.hint ? " with-hint" : ""}`}>
      <div className="settings-label">
        {props.htmlFor ? <label htmlFor={props.htmlFor}>{props.label}</label> : <span>{props.label}</span>}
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
    <div className="segmented" role="group" aria-label={props.label}>
      {props.options.map(([value, text]) => (
        <button
          key={value}
          className="segmented-option"
          aria-pressed={props.value === value}
          onClick={() => props.onChange(value)}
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
        {alert12("#D97706")}
        The chosen file is not Claude Code
      </span>
    );
  }

  return (
    <>
      {status ? (
        <SettingsRow label="Status">{status}</SettingsRow>
      ) : (
        <SettingsRow label="Status" hint="AI features are off until Claude Code is installed and signed in.">
          <span className="settings-control">
            <span className="settings-value problem">
              {alert12("#D97706")}
              {notReadyWord(state)}
            </span>
            <button className="button" onClick={openSetup}>
              Open Setup
            </button>
          </span>
        </SettingsRow>
      )}
      {showLocation && (
        <SettingsRow label="Location">
          <span className="settings-control location">
            <span className="settings-path">{claudeCode.displayPath}</span>
            <button className="button" onClick={() => postNative({ type: "chooseClaudeCode" })}>
              Choose Location…
            </button>
          </span>
        </SettingsRow>
      )}
      {showModel && (
        <SettingsRow label="Model">
          <Segmented
            label="Model"
            value={props.model}
            options={[
              ["haiku", "Haiku"],
              ["sonnet", "Sonnet"],
              ["opus", "Opus"],
            ]}
            onChange={(model) => postNative({ type: "settings", model: model as Settings["model"] })}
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
 * field in one "settings" message (so a new URL and its new key arrive together). Committed values stay on screen until the next
 * set_shell_state, which then shows what the shell kept (it refuses bad values).
 * Refs, not state: a blur right after Enter (or the panel closing) must not send twice.
 */
function useVoiceInputDrafts(settings: Settings, onSent: () => void) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const typing = useRef<Partial<Record<VoiceField, string>>>({});
  const sent = useRef<Partial<Record<VoiceField, string>>>({});
  const closed = useRef(false);

  // A new state from the shell answers what was sent.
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

  const shown = (field: VoiceField): string => {
    const saved = field === "sttApiKey" ? "" : settings[field];
    return typing.current[field] ?? sent.current[field] ?? saved;
  };

  const type = (field: VoiceField, value: string) => {
    typing.current[field] = value;
    rerender();
  };

  const commit = () => {
    if (closed.current) {
      return;
    }

    const message: SettingsMessage = { type: "settings" };
    for (const [field, value] of Object.entries(typing.current) as [VoiceField, string][]) {
      const trimmed = value.trim();
      const isNewKey = field === "sttApiKey" && trimmed !== "";
      const isChanged = field !== "sttApiKey" && trimmed !== settings[field];
      if (isNewKey || isChanged) {
        message[field] = trimmed;
        sent.current[field] = trimmed;
      }
    }
    typing.current = {};
    rerender();

    if (Object.keys(message).length > 1) {
      postNative(message);
      onSent();
    }
  };

  const hasKey = () => settings.sttApiKey !== "not_set" || !!shown("sttApiKey").trim();

  return { shown, type, commit, hasKey };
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

  // T1: "Not set". "unreadable" has no design: a short plain note in the same place.
  let keyPlaceholder = API_KEY_BULLETS;
  if (keyState === "not_set") {
    keyPlaceholder = "Not set";
  }
  if (keyState === "unreadable") {
    keyPlaceholder = "Saved key can’t be read. Type it again.";
  }

  const field = (id: VoiceField, extra: { type?: string; placeholder?: string; className?: string } = {}) => (
    <input
      id={`settings-${id}`}
      className={`field voice-field${extra.className ? ` ${extra.className}` : ""}`}
      type={extra.type ?? "text"}
      value={voice.shown(id)}
      placeholder={extra.placeholder}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      onChange={(e) => voice.type(id, e.target.value)}
      onBlur={(e) => {
        // Moving to another Voice input field is still the same edit: a new URL and its key go
        // to the shell together.
        const next = e.relatedTarget as HTMLElement | null;
        if (!next?.classList.contains("voice-field")) {
          voice.commit();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isComposing(e)) {
          e.preventDefault();
          voice.commit();
        }
      }}
    />
  );

  return (
    <>
      <SettingsRow label="API base URL" htmlFor="settings-sttBaseURL">
        {field("sttBaseURL")}
      </SettingsRow>
      <SettingsRow label="API key" htmlFor="settings-sttApiKey">
        {field("sttApiKey", {
          type: "password",
          placeholder: keyPlaceholder,
          className: keyState === "set" ? "key-saved" : "",
        })}
      </SettingsRow>
      <SettingsRow label="Model" htmlFor="settings-sttModel">
        {field("sttModel")}
      </SettingsRow>
      <div className="settings-row settings-actions">
        <TestResultNote result={props.testResult} />
        <button
          className="button"
          disabled={props.testPending || !voice.hasKey()}
          aria-busy={props.testPending}
          onMouseDown={(e) => {
            // Keep the field's blur from racing the click: commit happens in onTest.
            e.preventDefault();
          }}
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
          {alert12("#E5484D")}
          {result.message}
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

/** Setup check 1–5 by Claude Code's state; the states without a frame are marked. */
function SetupPanel(props: { claudeCode: ClaudeCode; onClose: () => void }) {
  const screen = setupScreen(props.claudeCode.state);
  const rows = setupRows(props.claudeCode);
  const twoButtons = screen.buttons.length > 1;

  return (
    <Dialog name="setup" title={screen.title} showCloseButton={false} onClose={props.onClose} onCancel={props.onClose}>
      <p className="setup-explanation">{screen.explanation}</p>
      <div className="setup-checks" role="list">
        {rows.map((row) => (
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
          <code className="setup-command">{screen.help.command}</code>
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
              <button className="button" onClick={() => postNative({ type: "chooseClaudeCode" })}>
                Choose Location…
              </button>
            )}
            {screen.buttons.includes("checkAgain") && (
              <button className="button primary" onClick={() => postNative({ type: "checkClaudeCode" })}>
                Check Again
              </button>
            )}
            {screen.buttons.includes("continue") && (
              <button className="button primary" onClick={props.onClose}>
                Continue
              </button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Title, explanation, help and buttons. Setup check 1–5; not_claude_code, not_responding and any
    unknown state have no design. */
function setupScreen(state: string): SetupScreen {
  const install = {
    heading: "How to install",
    intro: "Paste this into Terminal:",
    command: INSTALL_COMMAND,
    hint: "Installed somewhere unusual? Choose its location instead.",
  };

  switch (state) {
    case "checking":
      return {
        title: "Checking Claude Code…",
        explanation: "The AI features run on Claude Code, which is installed separately on this Mac.",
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
        help: { heading: "How to update", intro: "Paste this into Terminal:", command: "claude update" },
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
        explanation: "The AI features run on Claude Code, which is installed separately on this Mac.",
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
      { status: "checking", label: "Claude Code installed", detail: "Looking for the claude program…" },
      { status: "checking", label: "Signed in", detail: "Checking sign-in…" },
      { status: "checking", label: "Version", detail: "Checking version…" },
    ];
  }

  const notChecked = "Not checked yet";

  let installed: CheckRow = { status: "ok", label: "Claude Code installed", detail: displayPath ?? "" };
  if (state === "not_found") {
    installed = { status: "failed", label: "Claude Code installed", detail: "Not found in the usual locations" };
  }
  if (state === "not_claude_code") {
    installed = { status: "failed", label: "Claude Code installed", detail: "The chosen file is not Claude Code" };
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
const CloseIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#6E6E78" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4L4 12M4 4L12 12" />
  </svg>
);

/** icon/alert at 12 px: status/warn (Settings 3, T3) or status/danger (T2). */
function alert12(color: string) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.00001 4.5V6.5M6.00001 8H6.00501M5.18151 1.7955L1.12851 8.5625C1.04496 8.70719 1.00074 8.87124 1.00026 9.03832C0.999785 9.2054 1.04306 9.3697 1.12578 9.51487C1.2085 9.66003 1.32779 9.78102 1.47178 9.86578C1.61577 9.95054 1.77944 9.99612 1.94651 9.998H10.0535C10.2205 9.99607 10.3841 9.95048 10.528 9.86574C10.6719 9.78101 10.7912 9.66009 10.8739 9.51499C10.9566 9.3699 10.9999 9.20569 10.9995 9.03868C10.9991 8.87167 10.9549 8.70768 10.8715 8.563L6.81851 1.795C6.73324 1.65425 6.61311 1.53787 6.46973 1.4571C6.32636 1.37632 6.16457 1.33389 6.00001 1.33389C5.83544 1.33389 5.67366 1.37632 5.53028 1.4571C5.38691 1.53787 5.26678 1.65425 5.18151 1.795V1.7955Z" />
    </svg>
  );
}

/** icon/check at 12 px, status/ok (no design: Test passed). */
const Check12 = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#30A46C" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.91668 7L5.83334 9.91666L11.6667 4.08333" />
  </svg>
);

/** icon/sfSpinner at 12 px, as in the status bar (no design: Settings while checking). */
const Spinner12 = (
  <svg className="panel-spinner" width="12" height="12" viewBox="-0.9 -0.9 12 12" fill="none" stroke="#A0A0AA" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
    <svg className="panel-spinner" width="14" height="14" viewBox="-1.15 -1.15 14 14" fill="none" stroke="#6E6E78" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-label="Checking">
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
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#30A46C" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-label="OK">
      <path d="M2.91668 7L5.83334 9.91666L11.6667 4.08333" />
    </svg>
  ),
  failed: (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#E5484D" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-label="Failed">
      <path d="M10.5 3.5L3.5 10.5M3.5 3.5L10.5 10.5" />
    </svg>
  ),
  warning: (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#D97706" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-label="Warning">
      <path d="M7.00001 5.25V7.58333M7.00001 9.33333H7.00584M6.04509 2.09475L1.31659 9.98958C1.21912 10.1584 1.16753 10.3498 1.16697 10.5447C1.16642 10.7396 1.2169 10.9313 1.31341 11.1007C1.40992 11.27 1.54909 11.4112 1.71707 11.5101C1.88506 11.609 2.07601 11.6621 2.27093 11.6643H11.7291C11.9239 11.6621 12.1148 11.6089 12.2827 11.51C12.4506 11.4112 12.5897 11.2701 12.6862 11.1008C12.7827 10.9316 12.8332 10.74 12.8327 10.5451C12.8322 10.3503 12.7808 10.159 12.6834 9.99016L7.95493 2.09417C7.85544 1.92996 7.71529 1.79418 7.54802 1.69995C7.38075 1.60571 7.192 1.5562 7.00001 1.5562C6.80802 1.5562 6.61927 1.60571 6.452 1.69995C6.28472 1.79418 6.14458 1.92996 6.04509 2.09417V2.09475Z" />
    </svg>
  ),
  waiting: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#A0A0AA" strokeWidth="1.25" aria-label="Not checked">
      <circle cx="8" cy="8" r="4.375" />
    </svg>
  ),
};
