// The screens around the canvas: title bar, status bar, sidebar and Home. Design: Figma
// "App / Title bar", "App / Status bar", "App / Sidebar", "Home / Action card", "Home / Recent row",
// Home 1–2, Canvas 1–10 and "Canvas, sidebar open" 1–2, plus the agent-drawn H1 and S1
// (docs/figma/README.md); the sidebar's header buttons and Home without the sidebar toggle:
// page "Canvas menu (round 2)", S1c, S2c, S4, S5 (docs/figma/canvas-menu/); the sidebar listing the open
// note's project: page "Project sidebar", P1–P3, P4d, P5–P5d (docs/figma/project-sidebar/). The Swift
// shell owns the data and the files: it sends set_shell_state,
// and the page sends the user's choices back. The contract is the comment at the top of
// mac/Sources/ExcalidrawApp/CanvasController.swift.
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { postNative } from "./native";
import { openSettings, openSetup } from "./panels";
import "./shell.css";

export type Note = {
    name: string;
    path: string;
    location: string;
};

export type RecentNote = Note & {
    editedAt: number;
};

/** The folder the open note's folder is in, and every note directly inside it (the sidebar). */
export type Project = {
    name: string;
    path: string;
    /** Last edited first. */
    notes: RecentNote[];
};

export type ShellState = {
    note: Note | null;
    /** The note being opened at launch: its canvas shows instead of Home until it loads. */
    opening: Note | null;
    recentNotes: RecentNote[];
    /** The shown note's project; null at Home. */
    project: Project | null;
    claudeCode: ClaudeCode;
    settings: Settings;
};

/** state: "checking" | "found" | "not_found" | "not_claude_code" | "not_responding" |
    "version_too_old" | "not_signed_in"; any other is shown as "not ready". */
export type ClaudeCode = {
    state: string;
    path: string | null;
    displayPath: string | null;
    version: string | null;
    signedIn: boolean | null;
    minimumVersion: string;
};

export type Settings = {
    model: "haiku" | "sonnet" | "opus";
    sttBaseURL: string;
    sttModel: string;
    sttApiKey: "set" | "not_set" | "unreadable";
};

const NO_NOTE_CHECKING: ShellState = {
    note: null,
    opening: null,
    recentNotes: [],
    project: null,
    claudeCode: {
        state: "checking",
        path: null,
        displayPath: null,
        version: null,
        signedIn: null,
        minimumVersion: "",
    },
    // The shell's defaults (Store.swift), for the page opened outside the app.
    settings: {
        model: "sonnet",
        sttBaseURL: "https://api.openai.com/v1",
        sttModel: "whisper-1",
        sttApiKey: "not_set",
    },
};

/** Home 2 lists this many recent notes; "View all (N)" shows the rest. */
const HOME_RECENT_ROWS = 5;
/** The sidebar shows this many notes, then "Show more" reveals this many more each time. */
const SIDEBAR_PAGE = 10;
/** A long project name scrolls on hover: after this wait, at this speed, then back (P4d). */
const MARQUEE_DELAY_MS = 500;
const MARQUEE_PX_PER_S = 30;
const MARQUEE_PAUSE_MS = 1000;
const MARQUEE_BACK_MS = 300;
/** --ease-out in shell.css (the Web Animations API cannot read a CSS variable). */
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const SIDEBAR_OPEN_KEY = "invic.sidebarOpen";
/** How long a clicked note row keeps its look without an answer from the shell. */
const PENDING_MS = 1500;
/** The user's locale decides 12- or 24-hour. */
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The Home brand icon is the app icon itself (one source, also used by scripts/build-app.sh).
const APP_ICON_URL = new URL("../../mac/Resources/AppIcon.svg", import.meta.url).href;

/** The shell's state: from the session at start-up, then from every set_shell_state. */
export function useShellState(fromSession: unknown): ShellState {
    const [state, setState] = useState(() => readShellState(fromSession));

    useEffect(() => {
        const onState = (e: Event) => setState(readShellState((e as CustomEvent<unknown>).detail));
        window.addEventListener("shell-state", onState);
        return () => window.removeEventListener("shell-state", onState);
    }, []);

    return state;
}

/**
 * The one place that reads the shell's state. Fields the page doesn't know are ignored. Without
 * a state (the page opened outside the app) it shows Home.
 */
function readShellState(raw: unknown): ShellState {
    if (typeof raw !== "object" || raw === null) {
        return NO_NOTE_CHECKING;
    }

    const fields = raw as Partial<ShellState>;
    return {
        note: fields.note ?? null,
        opening: fields.opening ?? null,
        recentNotes: Array.isArray(fields.recentNotes) ? fields.recentNotes : [],
        project: Array.isArray(fields.project?.notes) ? fields.project : null,
        claudeCode: { ...NO_NOTE_CHECKING.claudeCode, ...fields.claudeCode },
        settings: { ...NO_NOTE_CHECKING.settings, ...fields.settings },
    };
}

/** The sidebar toggle: page state, remembered by this browser (open by default). */
export function useSidebarOpen(): [boolean, () => void] {
    const [open, setOpen] = useState(readSidebarOpen);

    const toggle = () => {
        const next = !open;
        setOpen(next);
        try {
            localStorage.setItem(SIDEBAR_OPEN_KEY, String(next));
        } catch (e) {
            // Storage can be blocked; the toggle still works, it is just not remembered.
            console.warn("The sidebar state could not be remembered", e);
        }
    };

    return [open, toggle];
}

function readSidebarOpen(): boolean {
    try {
        return localStorage.getItem(SIDEBAR_OPEN_KEY) !== "false";
    } catch {
        // Blocked storage: open, the default.
        return true;
    }
}

/**
 * `sidebarToggle` is null at Home, which has no sidebar: no toggle then. `settingsOpen`: the gear
 * looks pressed while Settings is open (Settings 1–3).
 */
export function TitleBar(props: {
    title: string;
    edited: boolean;
    sidebarToggle: { active: boolean; onClick: () => void } | null;
    settingsOpen: boolean;
}) {
    const { title, edited, sidebarToggle, settingsOpen } = props;

    // The traffic lights are the window's own (drawn by macOS); the left part leaves room for them
    // and keeps its width without the toggle, so the title stays centred.
    return (
        <header className="titlebar">
            <div className="titlebar-left">
                {sidebarToggle && (
                    <button
                        type="button"
                        className={`titlebar-button titlebar-sidebar-toggle${sidebarToggle.active ? " active" : ""}`}
                        aria-label="Sidebar"
                        aria-pressed={sidebarToggle.active}
                        onClick={sidebarToggle.onClick}
                    >
                        {SidebarIcon}
                    </button>
                )}
            </div>
            <div className="titlebar-title-group">
                <span className="titlebar-title" dir="auto">
                    {title}
                </span>
                {edited && <span className="titlebar-edited">— Edited</span>}
            </div>
            <div className="titlebar-right">
                <button
                    type="button"
                    className={`titlebar-button titlebar-settings${settingsOpen ? " active" : ""}`}
                    aria-label="Settings"
                    onClick={openSettings}
                >
                    {GearIcon}
                </button>
            </div>
        </header>
    );
}

/** Left: where the open note is. Right: Claude Code's state; any state but these two is "not ready". */
export function StatusBar(props: {
    location: string | null;
    claudeCode: ShellState["claudeCode"];
}) {
    let icon = AlertIcon;
    let text = "Claude Code not ready";
    if (props.claudeCode.state === "found") {
        icon = <span className="statusbar-dot" />;
        text = "Claude Code ready";
    }
    if (props.claudeCode.state === "checking") {
        icon = SpinnerIcon;
        text = "Checking Claude Code…";
    }

    return (
        <footer className="statusbar">
            <span className="statusbar-path">{props.location}</span>
            <button type="button" className="statusbar-claude-code" onClick={openSetup}>
                {icon}
                <span>{text}</span>
            </button>
        </footer>
    );
}

/**
 * The open note's project: its name, New Note… and Open…, then its notes, the open one marked, 10 at
 * a time. Only shown while a note is open. App.tsx keys it by the project, so paging and scrolling
 * start over in another project. index.html's startup shell draws the same first frame.
 */
export function Sidebar(props: { project: Project | null; openPath: string }) {
    const now = new Date();
    const notes = props.project?.notes ?? [];
    const [pendingPath, setPendingPath] = usePendingPath(notes, props.openPath);
    // The mark moves to the clicked row at once; aria-current stays on the note really open.
    const markedPath = pendingPath ?? props.openPath;
    const list = useRef<HTMLDivElement>(null);
    const [scrolled, setScrolled] = useState(false);

    // Show more adds a page; the open note's page is always shown (P5d), and the list never shrinks
    // while the project stays (the open note moving to the top after a save takes nothing away).
    // Set while rendering, not in an effect, so the first frame already has the open note.
    const [revealed, setRevealed] = useState(SIDEBAR_PAGE);
    const openIndex = notes.findIndex((note) => note.path === props.openPath);
    const openPage = Math.ceil((openIndex + 1) / SIDEBAR_PAGE) * SIDEBAR_PAGE;
    if (openPage > revealed) {
        setRevealed(openPage);
    }
    const shownCount = Math.max(revealed, openPage);
    const rows = notes.slice(0, shownCount);

    // Ordered by last edit, the open note's row can be below the fold: a note just opened is
    // scrolled into view. When its row moves (its first save puts it on top) it is kept in view
    // only if it was in view, so a list the user scrolled away stays where it is. Before the
    // paint, so the first frame (and the startup shell's) has it in view, with the header's hairline.
    const keepOpenRowInView = useRef(true);
    const scrolledFor = useRef<string | null>(null);
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the open note or its row's place changes
    useLayoutEffect(() => {
        const isNewNote = scrolledFor.current !== props.openPath;
        scrolledFor.current = props.openPath;
        if (isNewNote || keepOpenRowInView.current) {
            openRow(list.current)?.scrollIntoView({ block: "nearest" });
            keepOpenRowInView.current = true;
        }
        setScrolled((list.current?.scrollTop ?? 0) > 0);
    }, [props.openPath, openIndex]);

    // Show more on the last page goes away: the keyboard moves on to the first row it revealed
    const focusRow = useRef<number | null>(null);
    useLayoutEffect(() => {
        if (focusRow.current === null) {
            return;
        }
        const row =
            list.current?.querySelectorAll<HTMLElement>(".shell-sidebar-row")[focusRow.current];
        focusRow.current = null;
        row?.focus();
    });

    const showMore = (event: MouseEvent<HTMLButtonElement>) => {
        const isLastPage = shownCount + SIDEBAR_PAGE >= notes.length;
        if (isLastPage && document.activeElement === event.currentTarget) {
            focusRow.current = shownCount;
        }
        setRevealed(shownCount + SIDEBAR_PAGE);
    };

    const onScroll = () => {
        const element = list.current;
        if (!element) {
            return;
        }
        setScrolled(element.scrollTop > 0);
        keepOpenRowInView.current = isInView(openRow(element), element);
    };

    // The project's full name for VoiceOver, also when the header shows only part of it
    const label = props.project?.name || "Notes";

    return (
        <nav className={`shell-sidebar${scrolled ? " scrolled" : ""}`} aria-label={label}>
            <div className="shell-sidebar-label">
                <ProjectName name={props.project?.name ?? ""} />
                <div className="shell-sidebar-actions">
                    <button
                        type="button"
                        className="shell-sidebar-action"
                        aria-label="New Note…"
                        data-mac-tip="New Note… (⌘N)"
                        onMouseDown={keepFocus}
                        onClick={newNote}
                    >
                        {PlusIcon}
                    </button>
                    <button
                        type="button"
                        className="shell-sidebar-action"
                        aria-label="Open…"
                        data-mac-tip="Open… (⌘O)"
                        onMouseDown={keepFocus}
                        onClick={openNote}
                    >
                        {SidebarFolderIcon}
                    </button>
                </div>
            </div>
            <div className="shell-sidebar-list" ref={list} onScroll={onScroll}>
                {rows.map((note) => {
                    const isOpen = note.path === props.openPath;
                    const date = formatEditedAt(note.editedAt, now);
                    return (
                        <button
                            type="button"
                            key={note.path}
                            className={`shell-sidebar-row${note.path === markedPath ? " selected" : ""}`}
                            aria-current={isOpen ? "page" : undefined}
                            aria-label={`${note.name}, ${date}`}
                            onClick={() => {
                                // The open note is already shown.
                                if (!isOpen) {
                                    setPendingPath(note.path);
                                    openRecentNote(note.path);
                                }
                            }}
                        >
                            <span className="shell-sidebar-name" dir="auto">
                                {note.name}
                            </span>
                            <span className="shell-sidebar-date">{date}</span>
                        </button>
                    );
                })}
                {notes.length > shownCount && (
                    <button type="button" className="shell-sidebar-more" onClick={showMore}>
                        Show more
                    </button>
                )}
            </div>
        </nav>
    );
}

function openRow(list: HTMLElement | null): HTMLElement | null {
    return list?.querySelector<HTMLElement>('.shell-sidebar-row[aria-current="page"]') ?? null;
}

/** Whether any of `row` shows in the list's scrolled view. */
function isInView(row: HTMLElement | null, list: HTMLElement): boolean {
    if (!row) {
        return false;
    }
    const rowBox = row.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    return rowBox.bottom > listBox.top && rowBox.top < listBox.bottom;
}

type MarqueePhase = "rest" | "moving" | "end";

/**
 * The project's name in the header (P4d). One that fits never moves. A longer one runs up to 8 pt
 * before ＋ with its end fading out; on hover it waits, scrolls left until its end shows, pauses and
 * eases back (both edges fade while it moves); leaving eases it back at once. Reduce Motion: no
 * scrolling, the full name in the app's tooltip instead (WKWebView shows no `title`).
 * ponytail: a right-to-left name is laid out from the left like any other, so its end (on the
 * left) shows and its start is the part hidden and scrolled to. Upgrade: mirror the fade and the
 * scroll for an RTL name (the header's own direction).
 */
function ProjectName(props: { name: string }) {
    const clip = useRef<HTMLSpanElement>(null);
    const text = useRef<HTMLSpanElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const [overflow, setOverflow] = useState(0);
    const [phase, setPhase] = useState<MarqueePhase>("rest");
    const reducedMotion = useReducedMotion();

    // Measured before the paint, and again when the name or its font changes its width. A new name
    // is measured before its first paint too: the observer's answer would come a frame late, with
    // the last name's fade (and tooltip) on it.
    // biome-ignore lint/correctness/useExhaustiveDependencies: props.name re-runs it: see the comment above
    useLayoutEffect(() => {
        const clipped = clip.current;
        const name = text.current;
        if (!(clipped && name)) {
            return;
        }
        const measure = () => setOverflow(hiddenWidth(clipped, name));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(clipped);
        observer.observe(name);
        return () => observer.disconnect();
    }, [props.name]);

    // Nothing outlives the header: a cancelled slide's promise fails, so it sets no state
    useEffect(() => {
        const name = text.current;
        return () => {
            clearTimeout(timer.current);
            cancelSlides(name);
        };
    }, []);

    // Reduce Motion turned on mid-hover: back at the start at once, and no more scrolling
    useEffect(() => {
        if (reducedMotion) {
            clearTimeout(timer.current);
            cancelSlides(text.current);
            setPhase("rest");
        }
    }, [reducedMotion]);

    const slideBack = () => {
        setPhase("moving");
        slide(text.current, 0, MARQUEE_BACK_MS, EASE_OUT)
            .then(() => setPhase("rest"))
            .catch(() => {
                // Replaced by a newer slide, which sets the phase itself
            });
    };

    const scrollToEnd = () => {
        // Measured now: the name may have changed during the wait
        const hidden = clip.current && text.current ? hiddenWidth(clip.current, text.current) : 0;
        if (hidden === 0 || matchMedia(REDUCED_MOTION).matches) {
            return;
        }
        setPhase("moving");
        const duration = (hidden / MARQUEE_PX_PER_S) * 1000;
        slide(text.current, -hidden, duration, "linear")
            .then(() => {
                setPhase("end");
                timer.current = setTimeout(slideBack, MARQUEE_PAUSE_MS);
            })
            .catch(() => {
                // Left before the end: slideBack took over
            });
    };

    const onEnter = () => {
        if (overflow === 0 || reducedMotion) {
            return;
        }
        clearTimeout(timer.current);
        timer.current = setTimeout(scrollToEnd, MARQUEE_DELAY_MS);
    };

    const onLeave = () => {
        clearTimeout(timer.current);
        // A slide running or held at its end (one back at the start is cancelled: see slide)
        const isMoved = (text.current?.getAnimations().length ?? 0) > 0;
        if (isMoved) {
            slideBack();
        }
    };

    let fade = "";
    if (overflow > 0) {
        const fades: Record<MarqueePhase, string> = {
            rest: " fade-end",
            moving: " fade-both",
            end: " fade-start",
        };
        fade = fades[phase];
    }

    return (
        <span
            className={`shell-sidebar-project${fade}`}
            ref={clip}
            data-mac-tip={overflow > 0 && reducedMotion ? props.name : undefined}
            onPointerEnter={onEnter}
            onPointerLeave={onLeave}
        >
            <span className="shell-sidebar-project-name" dir="auto" ref={text}>
                {props.name}
            </span>
        </span>
    );
}

/**
 * Moves `element` from where it is now to `x`; settles when it gets there, fails if cancelled or
 * replaced. Back at 0 the animation is dropped, so an element at rest has none.
 */
async function slide(element: HTMLElement | null, x: number, ms: number, easing: string) {
    if (!element) {
        return;
    }
    const from = translateX(element);
    cancelSlides(element);
    const keyframes = [{ transform: `translateX(${from}px)` }, { transform: `translateX(${x}px)` }];
    const animation = element.animate(keyframes, { duration: ms, easing, fill: "forwards" });
    await animation.finished;
    if (x === 0) {
        animation.cancel();
    }
}

function cancelSlides(element: HTMLElement | null) {
    for (const running of element?.getAnimations() ?? []) {
        running.cancel();
    }
}

/** How much of the name the header hides; sub-pixel rounding is not an overflow. */
function hiddenWidth(clip: HTMLElement, name: HTMLElement): number {
    const hidden = name.getBoundingClientRect().width - clip.getBoundingClientRect().width;
    return hidden > 0.5 ? hidden : 0;
}

function translateX(element: HTMLElement): number {
    return new DOMMatrix(getComputedStyle(element).transform).m41;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** The Mac's Reduce Motion, followed while the page is open. */
function useReducedMotion(): boolean {
    const [reduced, setReduced] = useState(() => matchMedia(REDUCED_MOTION).matches);

    useEffect(() => {
        const media = matchMedia(REDUCED_MOTION);
        const onChange = () => setReduced(media.matches);
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    return reduced;
}

/** No note open: the brand, New Note… and Open…, the recent notes (Figma Home 1 and 2). */
export function Home(props: { recentNotes: RecentNote[] }) {
    const [showAll, setShowAll] = useState(false);
    const total = props.recentNotes.length;
    const rows = showAll ? props.recentNotes : props.recentNotes.slice(0, HOME_RECENT_ROWS);
    const hasMore = rows.length < total;
    // Home has no open note: opening one replaces Home.
    const [pendingPath, setPendingPath] = usePendingPath(props.recentNotes, null);

    return (
        <main className="home" tabIndex={-1}>
            <div className="home-column">
                <div className="home-brand">
                    <img src={APP_ICON_URL} width="22" height="22" alt="" />
                    <span>Invic</span>
                </div>
                <div className="home-actions">
                    <button type="button" className="home-card" onClick={newNote}>
                        {DocPlusIcon}
                        <span className="home-card-label">
                            <span>New Note…</span>
                            <span className="home-card-shortcut">⌘N</span>
                        </span>
                    </button>
                    <button type="button" className="home-card" onClick={openNote}>
                        {HomeFolderIcon}
                        <span className="home-card-label">
                            <span>Open…</span>
                            <span className="home-card-shortcut">⌘O</span>
                        </span>
                    </button>
                </div>
                <section className="home-recent" aria-label="Recent notes">
                    <div className="home-recent-header">
                        <span>Recent notes</span>
                        {hasMore && (
                            <button
                                type="button"
                                className="home-view-all"
                                onClick={() => setShowAll(true)}
                            >
                                View all ({total})
                            </button>
                        )}
                    </div>
                    {total === 0 && (
                        <div className="home-recent-empty">
                            No notes yet. Notes you create or open will show up here.
                        </div>
                    )}
                    {rows.map((note) => (
                        <button
                            type="button"
                            key={note.path}
                            className={`home-recent-row${note.path === pendingPath ? " pending" : ""}`}
                            aria-label={`${note.name}, ${note.location}`}
                            onClick={() => {
                                setPendingPath(note.path);
                                openRecentNote(note.path);
                            }}
                        >
                            <span className="home-recent-name" dir="auto">
                                {note.name}
                            </span>
                            <span className="home-recent-path">{note.location}</span>
                        </button>
                    ))}
                </section>
            </div>
        </main>
    );
}

/**
 * The row just clicked to open its note, so it answers at once (owner's call, not in Figma). It
 * lasts until another note opens, the clicked one leaves the list, or PENDING_MS: the shell says
 * nothing when it ignores the click (a note still opening, a sheet up, the folder gone). Other
 * shell state (a save, Claude Code's state) leaves it.
 * ponytail: a note that takes longer than PENDING_MS to open loses the mark before it shows.
 */
function usePendingPath(
    recentNotes: RecentNote[],
    openPath: string | null,
): [string | null, (path: string) => void] {
    const [pending, setPending] = useState<{ path: string; openPath: string | null } | null>(null);

    useEffect(() => {
        if (!pending) {
            return;
        }
        const timer = setTimeout(() => setPending(null), PENDING_MS);
        return () => clearTimeout(timer);
    }, [pending]);

    const markPending = (path: string) => setPending({ path, openPath });

    // Cleared while rendering, not in an effect: the new state must never show the old mark, even
    // for a frame. Cleared, not just hidden: the note coming back to the list is not clicked again.
    const isListed = recentNotes.some((note) => note.path === pending?.path);
    const isStale = pending !== null && (pending.openPath !== openPath || !isListed);
    if (isStale) {
        setPending(null);
        return [null, markPending];
    }
    return [pending?.path ?? null, markPending];
}

function openRecentNote(path: string) {
    postNative({ type: "openRecentNote", path });
}

function newNote() {
    postNative({ type: "menu", action: "new" });
}

function openNote() {
    postNative({ type: "menu", action: "open" });
}

/** A click leaves the keyboard where it was (the canvas); Tab and Space or Return still work. */
function keepFocus(event: MouseEvent) {
    event.preventDefault();
}

/**
 * When a note was last edited, as the design writes it: today the time ("14:05", or "2:05 PM" with
 * a 12-hour clock: the user's own setting), "Yesterday", this year "Nov 20", older "Nov 20, 2025".
 * The words and month names stay English, as the design has them. Nothing for a broken time.
 * ponytail: worked out when the sidebar renders, so a row from before midnight says "14:05" until
 * the next render (any shell state or toggle).
 */
function formatEditedAt(editedAt: number, now: Date): string {
    if (!Number.isFinite(editedAt)) {
        return "";
    }

    const edited = new Date(editedAt);
    if (isSameDay(edited, now)) {
        return TIME_FORMAT.format(edited);
    }

    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (isSameDay(edited, yesterday)) {
        return "Yesterday";
    }

    const day = `${MONTHS[edited.getMonth()]} ${edited.getDate()}`;
    if (edited.getFullYear() === now.getFullYear()) {
        return day;
    }

    return `${day}, ${edited.getFullYear()}`;
}

function isSameDay(a: Date, b: Date) {
    const sameMonth = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
    return sameMonth && a.getDate() === b.getDate();
}

// Icons from docs/figma/icons. The title bar's two use currentColor (coloured in shell.css, they
// change when pressed); the others carry their fixed Figma colour.
const SidebarIcon = (
    <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        aria-hidden="true"
    >
        <path d="M4 2.75H12C13.2426 2.75 14.25 3.75736 14.25 5V11C14.25 12.2426 13.2426 13.25 12 13.25H4C2.75736 13.25 1.75 12.2426 1.75 11V5C1.75 3.75736 2.75736 2.75 4 2.75Z" />
        <path d="M6 3V13" />
    </svg>
);

const GearIcon = (
    <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M8.14667 1.33333H7.85333C7.49971 1.33333 7.16057 1.47381 6.91052 1.72386C6.66048 1.97391 6.52 2.31304 6.52 2.66667V2.78667C6.51976 3.02048 6.45804 3.25013 6.34103 3.45256C6.22401 3.65499 6.05582 3.82309 5.85333 3.94L5.56667 4.10667C5.36397 4.22369 5.13405 4.2853 4.9 4.2853C4.66595 4.2853 4.43603 4.22369 4.23333 4.10667L4.13333 4.05333C3.82738 3.87684 3.46389 3.82896 3.12267 3.92021C2.78144 4.01145 2.49037 4.23436 2.31333 4.54L2.16667 4.79333C1.99018 5.09929 1.9423 5.46278 2.03354 5.804C2.12478 6.14522 2.34769 6.4363 2.65333 6.61333L2.75333 6.68C2.95485 6.79634 3.12241 6.96339 3.23937 7.16455C3.35632 7.36572 3.4186 7.59398 3.42 7.82667V8.16667C3.42093 8.40161 3.35977 8.63264 3.2427 8.83634C3.12562 9.04004 2.95681 9.20919 2.75333 9.32667L2.65333 9.38667C2.34769 9.5637 2.12478 9.85478 2.03354 10.196C1.9423 10.5372 1.99018 10.9007 2.16667 11.2067L2.31333 11.46C2.49037 11.7656 2.78144 11.9886 3.12267 12.0798C3.46389 12.171 3.82738 12.1232 4.13333 11.9467L4.23333 11.8933C4.43603 11.7763 4.66595 11.7147 4.9 11.7147C5.13405 11.7147 5.36397 11.7763 5.56667 11.8933L5.85333 12.06C6.05582 12.1769 6.22401 12.345 6.34103 12.5474C6.45804 12.7499 6.51976 12.9795 6.52 13.2133V13.3333C6.52 13.687 6.66048 14.0261 6.91052 14.2761C7.16057 14.5262 7.49971 14.6667 7.85333 14.6667H8.14667C8.50029 14.6667 8.83943 14.5262 9.08948 14.2761C9.33952 14.0261 9.48 13.687 9.48 13.3333V13.2133C9.48024 12.9795 9.54196 12.7499 9.65897 12.5474C9.77599 12.345 9.94418 12.1769 10.1467 12.06L10.4333 11.8933C10.636 11.7763 10.866 11.7147 11.1 11.7147C11.334 11.7147 11.564 11.7763 11.7667 11.8933L11.8667 11.9467C12.1726 12.1232 12.5361 12.171 12.8773 12.0798C13.2186 11.9886 13.5096 11.7656 13.6867 11.46L13.8333 11.2C14.0098 10.894 14.0577 10.5306 13.9665 10.1893C13.8752 9.84811 13.6523 9.55703 13.3467 9.38L13.2467 9.32667C13.0432 9.20919 12.8744 9.04004 12.7573 8.83634C12.6402 8.63264 12.5791 8.40161 12.58 8.16667V7.83333C12.5791 7.59839 12.6402 7.36736 12.7573 7.16366C12.8744 6.95996 13.0432 6.79081 13.2467 6.67333L13.3467 6.61333C13.6523 6.4363 13.8752 6.14522 13.9665 5.804C14.0577 5.46278 14.0098 5.09929 13.8333 4.79333L13.6867 4.54C13.5096 4.23436 13.2186 4.01145 12.8773 3.92021C12.5361 3.82896 12.1726 3.87684 11.8667 4.05333L11.7667 4.10667C11.564 4.22369 11.334 4.2853 11.1 4.2853C10.866 4.2853 10.636 4.22369 10.4333 4.10667L10.1467 3.94C9.94418 3.82309 9.77599 3.65499 9.65897 3.45256C9.54196 3.25013 9.48024 3.02048 9.48 2.78667V2.66667C9.48 2.31304 9.33952 1.97391 9.08948 1.72386C8.83943 1.47381 8.50029 1.33333 8.14667 1.33333Z" />
        <path d="M10 8C10 9.10457 9.10457 10 8 10C6.89543 10 6 9.10457 6 8C6 6.89543 6.89543 6 8 6C9.10457 6 10 6.89543 10 8Z" />
    </svg>
);

/** icon/alert at 12 px, status/warn. */
const AlertIcon = (
    <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        style={{ stroke: "var(--color-status-warn)" }}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M6.00001 4.5V6.5M6.00001 8H6.00501M5.18151 1.7955L1.12851 8.5625C1.04496 8.70719 1.00074 8.87124 1.00026 9.03832C0.999785 9.2054 1.04306 9.3697 1.12578 9.51487C1.2085 9.66003 1.32779 9.78102 1.47178 9.86578C1.61577 9.95054 1.77944 9.99612 1.94651 9.998H10.0535C10.2205 9.99607 10.3841 9.95048 10.528 9.86574C10.6719 9.78101 10.7912 9.66009 10.8739 9.51499C10.9566 9.3699 10.9999 9.20569 10.9995 9.03868C10.9991 8.87167 10.9549 8.70768 10.8715 8.563L6.81851 1.795C6.73324 1.65425 6.61311 1.53787 6.46973 1.4571C6.32636 1.37632 6.16457 1.33389 6.00001 1.33389C5.83544 1.33389 5.67366 1.37632 5.53028 1.4571C5.38691 1.53787 5.26678 1.65425 5.18151 1.795V1.7955Z" />
    </svg>
);

/** icon/sfSpinner at 12 px (the glyph inset 12.5% in its slot), text/tertiary. */
const SpinnerIcon = (
    <svg
        className="statusbar-spinner"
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

/** icon/plus at 14 px, text/secondary (the sidebar header's New Note…). */
const PlusIcon = (
    <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        style={{ stroke: "var(--color-text-secondary)" }}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M7 2.9169V11.0831M2.9169 7H11.0831" />
    </svg>
);

/** icon/sfFolder at 14 px, text/secondary (the sidebar header's Open…). */
const SidebarFolderIcon = (
    <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        style={{ stroke: "var(--color-text-secondary)" }}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M1.45832 5.83334H12.5417M1.45832 4.375C1.45832 3.98823 1.61197 3.6173 1.88546 3.3438C2.15895 3.07031 2.52988 2.91667 2.91666 2.91667H5.01666C5.1832 2.91833 5.34746 2.95563 5.49838 3.02606C5.64931 3.0965 5.78341 3.19843 5.89166 3.325L6.59166 4.08334H11.0833C11.4701 4.08334 11.841 4.23698 12.1145 4.51047C12.388 4.78396 12.5417 5.15489 12.5417 5.54167V9.625C12.5417 10.0118 12.388 10.3827 12.1145 10.6562C11.841 10.9297 11.4701 11.0833 11.0833 11.0833H2.91666C2.52988 11.0833 2.15895 10.9297 1.88546 10.6562C1.61197 10.3827 1.45832 10.0118 1.45832 9.625V4.375Z" />
    </svg>
);

/** icon/sfDocPlus at 16 px, accent (Home / Action card, Primary). */
const DocPlusIcon = (
    <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="#3C69FD"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M8 14H11C11.442 14 11.866 13.8244 12.1785 13.5118C12.4911 13.1993 12.6667 12.7754 12.6667 12.3333V5.66667L9 2H5.66667C5.22464 2 4.80072 2.17559 4.48816 2.48816C4.17559 2.80072 4 3.22464 4 3.66667V7.33333M9 2V4.33333C9 4.68696 9.14048 5.02609 9.39052 5.27614C9.64057 5.52619 9.97971 5.66667 10.3333 5.66667H12.6667" />
        <path d="M7 11.6667C7 13.1394 5.80609 14.3333 4.33333 14.3333C2.86057 14.3333 1.66667 13.1394 1.66667 11.6667C1.66667 10.1939 2.86057 9 4.33333 9C5.80609 9 7 10.1939 7 11.6667Z" />
        <path d="M4.33333 10.3333V13M3 11.6667H5.66667" />
    </svg>
);

/** icon/sfFolder at 16 px, text/secondary (Home / Action card, Neutral). */
const HomeFolderIcon = (
    <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        style={{ stroke: "var(--color-text-secondary)" }}
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M1.66667 6.66667H14.3333M1.66667 5C1.66667 4.55797 1.84226 4.13405 2.15482 3.82149C2.46738 3.50893 2.89131 3.33333 3.33333 3.33333H5.73333C5.92367 3.33523 6.11139 3.37786 6.28388 3.45836C6.45637 3.53885 6.60962 3.65534 6.73333 3.8L7.53333 4.66667H12.6667C13.1087 4.66667 13.5326 4.84226 13.8452 5.15482C14.1577 5.46738 14.3333 5.89131 14.3333 6.33333V11C14.3333 11.442 14.1577 11.866 13.8452 12.1785C13.5326 12.4911 13.1087 12.6667 12.6667 12.6667H3.33333C2.89131 12.6667 2.46738 12.4911 2.15482 12.1785C1.84226 11.866 1.66667 11.442 1.66667 11V5Z" />
    </svg>
);
