import {
    CaptureUpdateAction,
    CommandPalette,
    Excalidraw,
    MainMenu,
    useHandleLibrary,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { AiPanel } from "./ai";
import {
    displayedBackground,
    installBridge,
    noteSceneChange,
    noteThemeChange,
    saveLibrary,
    setPageTheme,
    setThemePreference,
    themeState,
    watchEditState,
    watchSystemAppearance,
} from "./bridge";
import { Panels } from "./dialogs";
import { uiStrings } from "./i18n";
import { installMacPolish } from "./macPolish";
import { loadLibrary, postNative, type Session } from "./native";
import { installPinchZoom } from "./pinchZoom";
import { Home, Sidebar, StatusBar, TitleBar, useShellState, useSidebarOpen } from "./shell";

const menu = (action: "new" | "open" | "save") => () => postNative({ type: "menu", action });

/** Height of the title bar row (shell.tsx), which the window's traffic lights share. */
const TITLEBAR_HEIGHT = 40;
/** What in that row is clickable; the rest of the row drags the window: the title bar's own
    buttons, and Excalidraw's dialogs, which cover the whole window. The page's panels stay out
    of the row (dialogs.css), which then drags the window as beside a macOS sheet. */
const TITLEBAR_BUTTONS = ".titlebar button, .Modal";

/** Keeps the app told where the buttons in the title bar row are (event-driven, no polling). */
function useTitlebarHoles() {
    useEffect(() => {
        let last = "";
        let pending = false;
        const send = () => {
            pending = false;
            const rects = [...document.querySelectorAll(TITLEBAR_BUTTONS)]
                .map((e) => e.getBoundingClientRect())
                .filter((r) => r.width > 0 && r.height > 0 && r.top < TITLEBAR_HEIGHT)
                .map((r) => [r.x, r.y, r.width, r.height].map(Math.round));
            const key = JSON.stringify(rects);
            if (key !== last) {
                last = key;
                postNative({ type: "titlebarHoles", rects });
            }
        };
        const schedule = () => {
            if (!pending) {
                pending = true;
                requestAnimationFrame(send);
            }
        };
        const observer = new MutationObserver(schedule);
        // The whole document: set_document_info changes <html> itself (full screen, where the traffic
        // lights end), which moves the sidebar toggle.
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style"],
        });
        window.addEventListener("resize", schedule);
        schedule();
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", schedule);
        };
    }, []);
}

const icon = (d: string) => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d={d} />
    </svg>
);
const NewFileIcon = icon(
    "M11.5 2.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5zM11.5 2.5v4h4M10 9v5M7.5 11.5h5",
);
const OpenIcon = icon(
    "M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.5l1.5 1.5h7a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z",
);
const SaveIcon = icon(
    "M4 3.5h9.5l3 3V16a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5zM6.5 3.5v4h6v-4M6.5 16.5v-5h7v5",
);
// The title bar row's own buttons use the toolbar's icon style: 16 pt, 20-unit grid, 1.25 stroke.
const ExportIcon = icon(
    "M9.5 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h10a1.5 1.5 0 0 0 1.5-1.5v-4.5M3.5 13l3.5-3.5 3.5 3.5M9.5 11.5l1.5-1.5 5.5 5.5M13 7l3.5-3.5M13 3.5h3.5V7",
);
const LibraryIcon = icon("M3.5 3.5h3v13h-3zM8.5 3.5h3v13h-3zM13.5 4.5l2.8.8-3 11.4-2.8-.8z");

export function App({ session }: { session: Session }) {
    const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
    const appearanceKey = useRef("");
    const [dirty, setDirtyState] = useState(false);
    const shell = useShellState(session.shellState);
    const [sidebarOpen, toggleSidebar] = useSidebarOpen();
    const t = uiStrings;
    useTitlebarHoles();

    useEffect(() => {
        const onDirty = (e: Event) => setDirtyState((e as CustomEvent<boolean>).detail);
        window.addEventListener("dirty", onDirty);
        return () => window.removeEventListener("dirty", onDirty);
    }, []);

    // Home covers the canvas. When a note opens, the canvas takes the keyboard (shortcuts work
    // without a click first); when it closes, Home does (Tab then reaches its actions; no focus ring
    // on a card, which Figma's Home does not show).
    // Launched by opening a note, its canvas (title, folder) shows while it loads, never Home first.
    const shownNote = shell.note ?? shell.opening;
    const atHome = !shownNote;
    // The sidebar lists the notes beside an open note; at Home the recent notes are on Home itself,
    // and the toggle looks closed as in Figma Home 1–2 (it still changes the remembered choice).
    const showSidebar = sidebarOpen && !atHome;
    // Also once Excalidraw is there (api): launched into a note, its container does not exist yet
    // on the first render
    useEffect(() => {
        const target = atHome ? ".home" : ".excalidraw-container";
        document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    }, [atHome, api]);

    // Read by syncAppearance, also when it runs from an earlier render (the ready effect below)
    const atHomeRef = useRef(atHome);
    atHomeRef.current = atHome;

    /** Tell the app how the canvas looks, so the title bar can blend in. At Home: Home's colour
        (the window's edges show it during a live resize). */
    const syncAppearance = (appState: { theme: string; viewBackgroundColor: string }) => {
        const home = atHomeRef.current;
        const key = `${appState.theme}|${appState.viewBackgroundColor}|${home}`;
        if (key === appearanceKey.current) return;
        const themeChanged = !appearanceKey.current.startsWith(`${appState.theme}|`);
        appearanceKey.current = key;
        // Export in the theme you're looking at (the export dialog can still switch it).
        if (
            themeChanged &&
            api &&
            api.getAppState().exportWithDarkMode !== (appState.theme === "dark")
        ) {
            api.updateScene({
                appState: { exportWithDarkMode: appState.theme === "dark" },
                captureUpdate: CaptureUpdateAction.NEVER,
            });
        }
        const background = home
            ? getComputedStyle(document.documentElement)
                  .getPropertyValue("--color-bg-window")
                  .trim()
            : displayedBackground(appState.viewBackgroundColor, appState.theme);
        postNative({ type: "appearance", theme: appState.theme, background });
    };
    useEffect(() => {
        if (api && !api.getAppState().isLoading) {
            syncAppearance(api.getAppState());
        }
    }, [api, atHome]);

    const initialData = useMemo(() => {
        const scene = session.scene ?? {};
        const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
        const preference =
            session.theme === "light" || session.theme === "dark" ? session.theme : "system";
        const theme = preference === "system" ? (systemDark ? "dark" : "light") : preference;
        themeState.preference = preference;
        setPageTheme(theme);
        return {
            elements: scene.elements ?? [],
            appState: { ...(scene.appState ?? {}), theme, exportWithDarkMode: theme === "dark" },
            files: scene.files ?? {},
            scrollToContent: true,
        };
    }, [session]);

    // Library items are kept by the app in its support folder, shared by all windows.
    useHandleLibrary({
        excalidrawAPI: api,
        adapter: {
            load: loadLibrary,
            save: ({ libraryItems }) => saveLibrary(libraryItems),
        },
    });

    useEffect(() => {
        if (!api) return;
        let cancelled = false;
        // Wait until Excalidraw has applied initialData before accepting commands,
        // otherwise the restored scene could overwrite them.
        const waitForLoad = () => {
            if (cancelled) return;
            if (api.getAppState().isLoading) {
                setTimeout(waitForLoad, 30);
                return;
            }
            installBridge(api);
            installMacPolish();
            installPinchZoom(api);
            watchSystemAppearance(api);
            watchEditState(api);
            setThemePreference(api, themeState.preference);
            syncAppearance(api.getAppState());
            // Excalidraw loads a font only once something on the canvas uses it, but measures new text
            // in it before that. Excalidraw's welcome screen (replaced by Home) used to load the
            // hand-drawn font this early; without it, the AI's first text is measured too narrow.
            document.fonts
                .load("20px Excalifont")
                .catch((e) => console.error("Excalifont did not load", e));
            postNative({ type: "ready" });
        };
        waitForLoad();
        // Leaving Invic (or sleep) saves through the shell, which watches for it itself
        return () => {
            cancelled = true;
        };
    }, [api]);

    return (
        <div className={`shell${sidebarOpen ? " with-sidebar" : ""}`}>
            <TitleBar
                title={shownNote?.name ?? "Invic"}
                edited={!atHome && dirty}
                sidebarActive={showSidebar}
                onToggleSidebar={toggleSidebar}
            />
            <div className="shell-main">
                {shownNote && showSidebar && (
                    <Sidebar recentNotes={shell.recentNotes} openPath={shownNote.path} />
                )}
                {/* Under Home the canvas keeps the width it will have beside the sidebar (see shell.css). */}
                {atHome && sidebarOpen && <div className="shell-sidebar-room" />}
                <div className="shell-content">
                    <div className="shell-canvas" inert={atHome}>
                        <Excalidraw
                            excalidrawAPI={setApi}
                            initialData={initialData as any}
                            // Its first frame in the theme (initialData applies only after it has started).
                            // Excalidraw reads this again only when it changes, so it never undoes a later
                            // switch; given it, Excalidraw hides its theme toggle unless toggleTheme says so.
                            theme={initialData.appState.theme}
                            langCode="en"
                            aiEnabled={false}
                            UIOptions={{
                                canvasActions: {
                                    loadScene: false,
                                    saveToActiveFile: false,
                                    export: false,
                                    toggleTheme: true,
                                },
                            }}
                            renderTopRightUI={() => (
                                <div className="mac-top-actions">
                                    <button
                                        className="mac-library"
                                        aria-label={t.library}
                                        title={t.library}
                                        onClick={() =>
                                            api?.toggleSidebar({ name: "default", tab: "library" })
                                        }
                                    >
                                        {LibraryIcon}
                                    </button>
                                    <button
                                        className="mac-export"
                                        aria-label={t.export}
                                        title={t.export}
                                        onClick={() =>
                                            api?.updateScene({
                                                appState: { openDialog: { name: "imageExport" } },
                                            })
                                        }
                                    >
                                        {ExportIcon}
                                    </button>
                                </div>
                            )}
                            onChange={(elements, appState) => {
                                if (!api || appState.isLoading) return;
                                noteThemeChange(appState.theme);
                                syncAppearance(appState);
                                noteSceneChange(api, session.dirty);
                            }}
                        >
                            <CommandPalette
                                customCommandPaletteItems={[
                                    {
                                        label: t.newNote,
                                        category: "App",
                                        icon: NewFileIcon,
                                        shortcut: "⌘N",
                                        keywords: ["new", "note"],
                                        perform: menu("new"),
                                    },
                                    {
                                        label: t.open,
                                        category: "App",
                                        icon: OpenIcon,
                                        shortcut: "⌘O",
                                        keywords: ["open"],
                                        perform: menu("open"),
                                    },
                                    {
                                        label: t.save,
                                        category: "App",
                                        icon: SaveIcon,
                                        shortcut: "⌘S",
                                        keywords: ["save"],
                                        perform: menu("save"),
                                    },
                                ]}
                            />
                            <MainMenu>
                                <MainMenu.Item
                                    icon={NewFileIcon}
                                    onSelect={menu("new")}
                                    shortcut="⌘N"
                                >
                                    {t.newNote}
                                </MainMenu.Item>
                                <MainMenu.Item
                                    icon={OpenIcon}
                                    onSelect={menu("open")}
                                    shortcut="⌘O"
                                >
                                    {t.open}
                                </MainMenu.Item>
                                <MainMenu.Item
                                    icon={SaveIcon}
                                    onSelect={menu("save")}
                                    shortcut="⌘S"
                                >
                                    {t.save}
                                </MainMenu.Item>
                                <MainMenu.DefaultItems.SaveAsImage />
                                <MainMenu.DefaultItems.CommandPalette />
                                <MainMenu.DefaultItems.SearchMenu />
                                <MainMenu.DefaultItems.Help />
                                <MainMenu.DefaultItems.ClearCanvas />
                                <MainMenu.Separator />
                                <MainMenu.DefaultItems.ToggleTheme />
                                <MainMenu.DefaultItems.ChangeCanvasBackground />
                            </MainMenu>
                        </Excalidraw>
                        {/* A new note starts with a fresh AI panel: no toast or input left from the last one. */}
                        {api && <AiPanel key={shell.note?.path ?? ""} api={api} />}
                    </div>
                </div>
                {atHome && <Home recentNotes={shell.recentNotes} />}
            </div>
            <StatusBar location={shownNote?.location ?? null} claudeCode={shell.claudeCode} />
            <Panels api={api} shell={shell} />
        </div>
    );
}
