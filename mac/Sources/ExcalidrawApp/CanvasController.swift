// The page and the shell: the messages the screens around the canvas need (Home, title bar,
// sidebar, status bar, Settings, Setup check). The page never touches the file system or the
// server; the shell does.
// Types below are TypeScript, as the page sees them.
//
// SHELL -> PAGE: window.excalidrawBridge.handle(method, JSON text)
//
//   set_shell_state  ShellState
//     The whole state; each one replaces the last. Sent right after every "ready" (also after
//     the page reloads), after a note opens or closes, after the first save since a note opened
//     and after a save in a new minute (the open note's editedAt; it is already first), when the
//     recent notes change, when the open note's project folder changes (debounced, see project),
//     when Invic becomes active while a note is open,
//     when a look for Claude Code starts and when its check ends, when the speech-to-text key has
//     been read at launch, and after every "settings" message. The same object is in the session
//     as `shellState`, so the first render is already right. The session is set as
//     window.__invicSession before the page runs (loadPage), and still served at
//     GET __native__/session.
//
//     type ShellState = {
//       note: Note | null;          // the open note, non-null only once its scene is loaded in
//                                   // the page; null: no note open, show Home
//       opening: Note | null;       // the note Invic was launched with (Finder, `open`, or the
//                                   // note shown at the last quit, as Apple Notes does),
//                                   // or the one reopened after the page's process ended, while it is
//                                   // opened: the page shows its canvas (title, location), not
//                                   // Home. null once it opened or failed (then Home, with the
//                                   // error); it is a likely folder, before it is checked
//       recentNotes: RecentNote[];  // last edited first (opening a note that has a
//                                   // drawing does not move it; a folder without one falls
//                                   // back to its opened time); the open note is missing if its folder was deleted meanwhile
//       project: Project | null;    // the sidebar's list: the project of the open note (or of
//                                   // `opening`); null at Home
//       claudeCode: ClaudeCode;
//       settings: Settings;
//     };
//     type Project = {
//       name: string;          // the project folder's name, e.g. "Algorithms" (the sidebar header)
//       path: string;          // the project folder, absolute: the open note's folder's parent
//       notes: RecentNote[];   // every note folder directly inside it, last edited first
//     };
//       - A note here is a child folder holding its drawing (as Open finds it); hidden folders,
//         packages, symlinks, drawings in iCloud not downloaded and anything deeper are left out.
//         editedAt is the drawing's time (the open note without one: now). The open note is
//         always among them (find it by path), also when the project cannot be listed or its own
//         folder is one left out.
//       - All of them: the page shows 10 at a time ("Show more").
//       - Kept current: listed when another note opens (before the push naming it); listed again
//         in the background, the last list staying until then, when an entry of the project
//         folder is added, removed or renamed (in Finder too; 0.3 s after the last change), when
//         the project folder itself is renamed, moved or deleted, and when Invic becomes active.
//         After the first save since the note opened and a save in a new minute only the open
//         note's editedAt changes (it moves to the top). A drawing written inside another note
//         folder (another app) shows at the next listing.
//     type Note = {
//       name: string;      // the note folder's name, e.g. "ai-note-test". The title bar and the
//                          // status bar take the title and folder from here, not set_document_info
//       path: string;      // the note folder, absolute, e.g. "/Users/me/Desktop/ai-note-test"
//       location: string;  // the folder the note folder is in, with "~" for the home folder,
//                          // e.g. "~/Desktop" (status bar left; right side of a Home recent row)
//     };
//     type RecentNote = Note & {
//       editedAt: number;  // when its drawing was last saved, ms since 1970 (as Date.now());
//                          // when it was last opened if there is no drawing to read
//     };
//       - Only folders that exist right now, at most 50. Home's "View all (N)": N is the length.
//       - Home lists recentNotes; the sidebar lists project.notes. Find the open note there by
//         path (equal to note.path), not by index 0; the sidebar marks that row.
//       - The page formats editedAt the way the design shows it: today the time ("14:05"),
//         "Yesterday", this year "Nov 20", older "Nov 20, 2025". "Today" and "Yesterday" are by the
//         local calendar; the time follows the user's 12/24-hour setting.
//     type ClaudeCode = {
//       state: "checking" | "found" | "not_found" | "not_claude_code" | "not_responding"
//            | "version_too_old" | "not_signed_in";
//       path: string | null;         // the claude in use (chosen in Settings, else found),
//                                    // absolute; null when not_found, and while checking before
//                                    // the first look at launch
//       displayPath: string | null;  // the same with "~" for the home folder, e.g.
//                                    // "~/.local/bin/claude" (Settings Location, Setup check row 1)
//       version: string | null;      // e.g. "2.1.332", once `claude --version` answered
//       signedIn: boolean | null;    // null: not checked (checking, not_found, not_claude_code,
//                                    // version_too_old, not_responding)
//       minimumVersion: string;      // "2.1.332": "requires 2.1.332 or later"
//     };
//       - "checking": looking for claude and running it (status bar "Checking Claude Code…",
//         Setup check 1). Usually under a second; up to ~25 s if claude hangs. path still names
//         the claude of the previous look until this one has found its path.
//       - "found": everything checks out (Setup check 5, Settings 1 "Found · version … · signed in",
//         status bar "Claude Code ready"). Every other state is "Claude Code not ready".
//       - "not_found": no claude in the usual places (Setup check 2, Settings 3).
//       - "not_claude_code": the file does not answer `--version` with a line "<version> (Claude
//         Code)", cannot be run, or prints more than 64 KB: usually a wrong file chosen with Choose
//         Location… (proposal T3 "The chosen file is not Claude Code"); also a broken install found
//         in a usual place.
//       - "not_responding": claude did not answer `--version` or `auth status` within 10 s
//         (version is set if `--version` answered). No design: say that Claude Code did not
//         answer and offer Check Again.
//       - "version_too_old": version < minimumVersion (Setup check 4). Sign-in is then not checked
//         (signedIn null): an old claude may not know `auth status`.
//       - "not_signed_in": new enough, nobody signed in (Setup check 3).
//       - Order when several are wrong: not_found, not_claude_code, not_responding,
//         version_too_old, not_signed_in.
//       - Checked at launch, after Choose Location…, and on "checkClaudeCode". A chosen location is
//         used only while it is an executable file; otherwise claude is looked for in the usual
//         places. The server has the same path: the shell restarts it when the path changes.
//     type Settings = {
//       model: "haiku" | "sonnet" | "opus";  // Claude Code > Model (default "sonnet")
//       sttBaseURL: string;  // Voice input > API base URL (default "https://api.openai.com/v1")
//       sttModel: string;    // Voice input > Model (default "whisper-1")
//       sttApiKey: "set" | "not_set" | "unreadable";
//                            // the key itself never comes to the page, so its field is always
//                            // empty: "set": show bullets as the placeholder; "not_set": "Not set"
//                            // (proposal T1); "unreadable": a key is saved but the Keychain would
//                            // not give it (its dialog was refused); no design. Typing a new key
//                            // replaces it.
//     };
//       The theme is not here: it is the session's `theme`, and the page sends "themePreference".
//
//   set_document_info  { fullscreen: boolean; trafficLightsEnd: number; name?: string; folder?: string }
//     (Kept from before.) name = note.name and folder = note.location, both absent at Home;
//     Excalidraw names exported images after `name`. fullscreen: no traffic lights then; it is
//     the state the window is going to as soon as its full screen animation starts.
//     trafficLightsEnd: page x where the traffic lights end (they start at x 14 and are centred
//     20 from the top; the page leaves that room in its title bar). Sent on every ready, when a
//     note opens or closes, on full screen changes and when the traffic lights move.
//
//   open_settings  {}
//     Invic > Settings… (⌘,): open the Settings panel. The title bar's gear opens it without
//     the shell.
//
//   toggle_ai_input  {}
//     Edit > Ask AI… (⌘J), only while a note is open: open the AI input as the AI button does, or
//     close it when it is open.
//   cancel_ai_request  {}
//     Edit > Stop AI Request, only while an aiSend has no ai_result yet: the AI input's own Cancel
//     (the page sends aiCancel). The shell cancels the request itself too, whatever the page
//     answers, which still ends in ai_result cancelled. The menu item has no shortcut: ⌘. is the
//     page's own (a menu item would take it even while disabled, from alerts too).
//   close_panel  {}
//     ⌘W or the close button reaching the window while the page's last "panel" message said a
//     panel that may be closed is up: close it, as Escape does. The shell decides from that
//     message alone, without waiting for an answer, so a page that hangs or answers late never
//     closes the note or the window in its place.
//
//   view  { action: "toggleSidebar" }  (with the other view actions)
//     View > Show / Hide Sidebar (⌃⌘S), only while a note is open: the title bar's toggle.
//   set_theme_preference  { preference: "system" | "light" | "dark" }
//     View > Theme. The page does not answer with themePreference; the shell saved it already.
//   set_mac_appearance  { appearance: "light" | "dark" }
//     The Mac's own look, sent when the window stops being pinned to Light / Dark because the
//     preference went back to System (View > Theme, before set_theme_preference, or the page's
//     themePreference). prefers-color-scheme in the page can still answer with the pinned look for
//     a moment then: under System the page takes this instead, until the media query changes
//     again. The page forgets it when the preference is Light / Dark again.
//
//   stt_test_result  { ok: true } | { ok: false; message: string }
//     The answer to "testSpeechToText", exactly one for each that was not ignored. message is the
//     whole sentence to show: "Test failed: " and then the server's own stt_not_configured or
//     stt_failed message (the key already taken out), e.g. "Test failed: The speech-to-text service
//     at api.openai.com answered HTTP 401: …", or a sentence about Invic's AI server not
//     answering. Success has no design yet.
//
//   memory_status  { organizing: boolean }
//     Not from the shell itself: the AI server sends it over the canvas socket (AppBridge
//     forwards it, only while a note is open). organizing true: the running AI request is only
//     waiting for the note's memory to be organized (the compaction after the last request), so
//     the working pill reads "Organizing memory…" instead of its working label; false: the wait is
//     over (the agent starts, or the request was cancelled), back to the working label. Sent only
//     when a request really waits for the Summarizer, true then false, in that order; the server
//     sends each one after the app answered the one before, or after 1 s without an answer, so
//     false can arrive a moment after the agent started. Ignore it when no AI request is running,
//     and start every request with the working label. Cancel works as always.
//
//   Voice input (the AI input's microphone; Canvas 5 and 6, proposals V1–V4). Dictation: the
//   shell records the whole utterance, uploads it once, and the text goes into the AI input for
//   the user to read; only Send sends it. For one "voiceStart" that is not ignored the page gets
//   voice_started (unless it fails or is cancelled first), voice_level while recording,
//   voice_transcribing, and always exactly one voice_result last.
//
//   The recording id: the page picks a new whole number for every "voiceStart" (a counter), and
//   all four messages below carry it as `id`. The page's current recording is the id of its last
//   voiceStart, until that recording's voice_result comes or the page sends its voiceCancel.
//     - A message whose id is not the current recording's belongs to an older one: ignore it.
//       But voice_started or voice_level with such an id means a microphone is live with nothing
//       on screen: answer { type: "voiceCancel"; id: <that id> }.
//     - When the AI input closes during a recording (Esc, click away, or anything else), send
//       voiceCancel for it, also before voice_started has come: the permission dialog may still
//       be up, and an Allow afterwards would record unseen.
//     - After voiceCancel the recording is over for the page at once; it need not wait for the
//       cancelled answer. A new voiceStart right after works: the shell handles messages in
//       order, so the cancel is done first.
//     - The microphone button is disabled while a recording is current.
//
//   voice_started  { id: number; maxSeconds: number }
//     The microphone is live now (after the permission dialog, if macOS showed one): show the
//     recording state (Canvas 5) from here, not on the click. maxSeconds: 300; at that length the
//     shell stops by itself and goes on to voice_transcribing.
//   voice_level  { id: number; level: number; seconds: number }
//     About 10 times a second while recording. level: 0 (quiet) to 1 (loud), the input's
//     average power, for the waveform bars. seconds: recorded so far, fractional (7.43): floor
//     it for the timer ("0:07").
//   voice_transcribing  { id: number }
//     Recording has stopped (Stop, or maxSeconds reached) and the audio is being turned into
//     text: proposal V1 ("Turning your voice into text…"). Usually seconds; the upload itself
//     gives up after 2 min. But it first waits for a server restart that Settings asked for, and
//     that restart waits for a running AI request to end, so this can last as long as that AI
//     request (voiceCancel always ends it at once).
//   voice_result  { id: number; text: string } | { id: number; error: VoiceError; message: string }
//     text: put it into the AI input (Canvas 6); the user edits or sends it. It can be "" when
//     no speech was heard (no design: leave the input as it was).
//     type VoiceError =
//       | "microphone_denied"   // Invic may not use the microphone: refused in the dialog, turned
//                               // off in System Settings, or restricted (Screen Time, a profile).
//                               // Proposal V2; its "Open System Settings" sends
//                               // openMicrophoneSettings
//       | "recording_failed"    // no microphone connected, or it would not start or stopped
//                               // during the recording. No design: V4-like, "Try Again"
//       | "stt_not_configured"  // no usable speech-to-text key: none set, or one is saved but the
//                               // Keychain would not give it (settings.sttApiKey "unreadable").
//                               // Proposal V3, "Open Settings" opens the page's own Settings
//                               // panel. Answered at once, before recording (once a key the
//                               // last "settings" message sent is saved, or refused)
//       | "stt_failed"          // the service or Invic's AI server failed: proposal V4. "Try Again"
//                               // means record again: the audio is gone
//       | "cancelled";          // after voiceCancel, or the note was closed or replaced: just
//                               // leave the recording state
//     message: English detail for the log or a tooltip, not the toast text (the page words each
//     kind itself). For stt_failed it is the server's own message, the key already taken out.
//
// PAGE -> SHELL: window.webkit.messageHandlers.native.postMessage(message). No reply; the page
// learns the outcome from the next set_shell_state.
//
//   { type: "menu"; action: "new" }   New note (Home card "New Note…", sidebar header ＋, ⌘N): the
//                                     system save panel asks for a name and a place (with a note
//                                     open it starts in that note's project folder, so the new note
//                                     joins the sidebar's list); the shell makes the empty folder,
//                                     adds it to the recent notes, then opens it, saving the open note
//                                     at that point and only then writing the blank drawing (if that
//                                     save fails and the user cancels, the open note stays; the new one
//                                     stays listed). A name taken by a file or by a folder that is not
//                                     a note: an alert asks for another name.
//   { type: "menu"; action: "open" }  Open (Home card "Open…", sidebar header folder, ⌘O): the
//                                     system open panel, choosing a note folder or the drawing in one.
//                                     A folder that is not a note (other files, or drawings none of
//                                     which is the note's), a drawing in iCloud not downloaded yet,
//                                     or a drawing in a note folder that is not the note's drawing:
//                                     an alert says so and nothing opens. A loose drawing: an alert
//                                     offers to move it into a new note folder.
//   { type: "menu"; action: "save" }  Saves the open note's drawing now (⌘S), if it changed; a
//                                     failure is always shown.
//   { type: "openRecentNote"; path: string }
//                                     Opens a recent note (Home row) or a note of the project
//                                     (sidebar row). `path` must be one of recentNotes[].path or
//                                     project.notes[].path as last sent, anything else is ignored. A
//                                     folder that is gone: the shell says so and drops it from the
//                                     recent notes.
//   Opening a note replaces the one shown. There is no "close note" message: ⌘W and the close
//   button close the note and hide the window (the app stays in the Dock, which shows Home again);
//   at Home they hide the window; an open Settings or Setup check
//   panel closes first (close_panel, decided from the "panel" message). While a note is being
//   opened or closed, or a sheet (panel, alert) is up, "menu" and "openRecentNote" are ignored;
//   except while the next note's drawing is still being read from disk: a new open, ⌘W or quitting
//   then wins over that one (the note shown is saved, after the read, only once).
//
//   Menu shortcuts: the page sees key equivalents first, except ⌃⌘F, ⌃⌘S, ⌘N, ⌘O, ⌘, and ⌘J,
//   which go to the menu bar first (menuFirstShortcuts), also while a text field has the keyboard.
//
//   { type: "titlebarHoles"; rects: [x, y, width, height][] }
//                                     (Kept.) The page's buttons in the title bar row, page px from
//                                     the top-left. The row is the top 40 px; every other point of
//                                     it drags the window and a double-click zooms it. Send again
//                                     whenever they change.
//   { type: "dirty"; value: boolean } (Kept.) The drawing has changes its file does not have yet:
//                                     a save is pending (about 2 s), or saving failed. The page shows
//                                     "— Edited" itself.
//   { type: "autosave" }              The drawing changed and editing paused for 2 s: the shell saves
//                                     it (get_scene_json, the file, mark_saved with the key). Also
//                                     saved without asking: before another note opens, ⌘W, quitting,
//                                     when Invic stops being the active app and before the Mac sleeps.
//                                     Opening a note without changing it writes nothing.
//   { type: "sidebar"; open: boolean }
//                                     The sidebar was shown or hidden, and once at start: the View
//                                     menu's item reads Show or Hide Sidebar from it.
//   { type: "panel"; open: boolean }  A Settings or Setup check panel that may be closed came up
//                                     (true) or is gone, or may no longer be closed (false); once
//                                     at start. ⌘W and the close button close it (close_panel)
//                                     while it is up, else the note and the window. The launch
//                                     Setup check that stays until Claude Code is found counts as
//                                     false. A page that loads anew counts as false until it says.
//   ready, library, appearance, themePreference, editState, aiSend, aiCancel: as in
//   web/src/native.ts. "menu" "saveAs" is gone (a note is a folder); it is ignored.
//
//   Settings and Setup check. The page learns the outcome from the next set_shell_state (and
//   stt_test_result); a Choose Location… that is cancelled, or ignored, sends nothing.
//   { type: "settings"; model?: "haiku" | "sonnet" | "opus"; sttBaseURL?: string;
//     sttModel?: string; sttApiKey?: string }
//       Any subset of the fields. Strings are trimmed. A value that is not allowed keeps the old
//       one, which the next set_shell_state shows:
//         model: one of the three.
//         sttBaseURL: https, or http only to localhost / 127.0.0.1 / [::1]; no user name or
//           password in it; at most 2048 characters; not empty.
//         sttModel: not empty, at most 200 characters, no control characters.
//         sttApiKey: a new key, saved in the Keychain: printable ASCII without spaces, at most
//           1024 characters. "" (or absent) leaves the saved key as it is. There is no way to
//           delete it from the page.
//       When sttBaseURL moves to another origin (scheme, host or port) and the same message has no
//       new sttApiKey, the saved key is deleted: a new provider needs a new key, and the old one
//       must never be sent anywhere else. Send the URL and the key in one message when both
//       change. If the Keychain refuses the change, an alert says so and the URL stays.
//       Send the Voice input fields when an edit is committed (blur or Enter), not on every key.
//       A changed URL, model or key restarts the AI server 3 s after the last change and after
//       the last running AI request (so several fields committed one after another make one
//       restart). Model (Claude Code) restarts nothing.
//   { type: "chooseClaudeCode" }      Choose Location… (Settings, Setup check 2): the system open
//                                     panel picks the claude program; then claudeCode goes to
//                                     "checking" and on to the result. Ignored while a sheet is up.
//   { type: "checkClaudeCode" }       Check Again (Setup check 2–4): looks for claude again (it may
//                                     have just been installed) and checks it.
//   { type: "testSpeechToText" }      Voice input > Test, with the saved settings: the shell sends
//                                     half a second of silence to the AI server's POST /transcribe,
//                                     the same path as voice input, and answers stt_test_result.
//                                     That is one tiny request to the speech-to-text service, billed
//                                     as such. It waits for a restart the settings just asked for,
//                                     so send the fields' "settings" first. One at a time: a second
//                                     one while the first runs is ignored (no second answer). Up to
//                                     about 35 s.
//
//   Voice input. One recording at a time; the id rules are under "The recording id" above. A
//   message without a whole-number id is ignored. Voice and AI requests are independent in the
//   shell: either can run while the other does (what the input allows is the page's call),
//   except that the upload may wait for a running AI request when Settings asked for a server
//   restart (voice_transcribing).
//   { type: "voiceStart"; id: number }
//                                     The microphone button, with a new id. Asks for microphone
//                                     access the first time (macOS's own dialog), then records.
//                                     Ignored (no answer at all) while another recording is being
//                                     asked for, recorded or transcribed, which the id rules
//                                     prevent.
//   { type: "voiceStop"; id: number } The red Stop button: stop and transcribe. Before
//                                     voice_started it is a voiceCancel. Ignored for another id or
//                                     when that recording is no longer recording.
//   { type: "voiceCancel"; id: number }
//                                     Drops that recording: the permission question's outcome, the
//                                     recording, or the upload in flight (V1's state); answers
//                                     voice_result cancelled at once. Ignored for another id or
//                                     when that recording is over (its voice_result is then already
//                                     on its way, and the page ignores it).
//   { type: "openMicrophoneSettings" }
//                                     V2's "Open System Settings": opens System Settings ▸ Privacy &
//                                     Security ▸ Microphone. Invic shows up there only after it
//                                     asked once.

// ORDER the page can rely on
//   - Opening a note: load_scene_json (the drawing) comes first, then set_document_info, then the
//     set_shell_state that names the note. A note that fails to load leaves the open note as it
//     was, except that an AI request running on it is cancelled. A note Invic opens by itself (at
//     launch, after the page's process ended) that load_scene_json has not answered within 30 s of
//     the page being ready ends in Home with an error; if that load succeeds later, new_scene
//     follows it.
//   - On "ready", set_shell_state and set_document_info come before anything queued while the
//     page loaded. After the page's process ends and it reloads, they say note: null, then the
//     note that was open is opened again (load_scene_json, then set_shell_state naming it).
//   - Closing a note (Home): new_scene first, then set_document_info and set_shell_state with
//     note: null.
//   - An AI request still running when the note is replaced or closed is cancelled before the
//     closing save; its ai_result { error: "cancelled" } can arrive after the next scene has
//     loaded, so drop any AI draft and locks whenever load_scene_json or new_scene replaces the
//     scene.
//   - A recording (or its upload) when the note is replaced or closed: voice_result cancelled,
//     close to load_scene_json / new_scene (before or after it). When the page reloads (its
//     process ended, or any new "ready") and when Invic quits, the recording is dropped without
//     an answer. The audio file is deleted then, and right after it is read for the upload; it is
//     never kept.
//   - The shell keeps calling these existing page methods: load_scene_json, new_scene,
//     get_scene_json ({ json, key }), mark_saved ({ key }: what was saved; later edits keep the
//     note edited), edit, view, open_export_dialog, ai_result (and
//     the canvas tools for the AI). Home must keep Excalidraw mounted (hidden is fine):
//     load_scene_json and the rest need its bridge. set_theme_preference is called again, for
//     View > Theme.
//
// Not the shell's: the sidebar's state (page state; the shell only asks for the toggle and is told
// the result); opening the Settings and Setup check panels (the shell closes one only through
// close_panel), and when the Setup check shows (the page decides from claudeCode.state). The
// shell checks Claude Code again, without "checking", when Invic becomes active while the check
// shows a problem, at most every 30 s.

#if os(macOS)
import AppKit
import BridgeCore
import UniformTypeIdentifiers
import WebKit

extension UTType {
    /// .excalidraw files (JSON). Declared in Info.plist.
    static let excalidrawScene = UTType(importedAs: "io.github.tinggeorge.excalidraw.scene", conformingTo: .json)
}

/// The app's one window: the page, showing Home or one note's canvas, and the note commands
/// (open / save / export / close). The page stays loaded; opening a note replaces the one shown.
@MainActor
final class CanvasController: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
    WKScriptMessageHandler, WKDownloadDelegate
{
    let store: Store
    /// The bundled AI server, for the page's AI requests and the Settings panel.
    let server: ServerProcess
    let window: NSWindow
    /// The AI input's microphone (VoiceInput.swift).
    let voiceInput: VoiceInput
    /// The open note's drawing, inside its note folder; nil at Home.
    private(set) var file: URL?
    /// The canvas has changes its file does not have yet (saved by itself within seconds).
    private(set) var dirty = false
    let webView: WKWebView
    private var ready = false
    private var whenReady: [() -> Void] = []
    private let dragArea = TitlebarDragArea()
    /// The page's title bar (Figma "App / Title bar"), centred on the traffic lights.
    static let titlebarHeight: CGFloat = 40

    /// `opening`: the note folder Invic was launched with (Finder, `open`, or the note shown at the
    /// last quit), so the page's first screen is that note's canvas, not Home (`opening` in
    /// ShellState); nil for Home.
    init(store: Store, server: ServerProcess, opening: URL? = nil) {
        openingNote = opening
        self.store = store
        self.server = server
        voiceInput = VoiceInput(server: server)
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        let config = WKWebViewConfiguration()
        let schemeHandler = SchemeHandler(root: webRoot)
        config.setURLSchemeHandler(schemeHandler, forURLScheme: SchemeHandler.scheme)
        webView = CanvasWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: config)
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        super.init()

        voiceInput.send = { [weak self] method, params in
            self?.call(method, params) { _ in }
        }
        schemeHandler.session = { [weak self] in
            self?.updateProjectListing()
            return store.sessionJSON(shellState: self?.shellState() ?? .null)
        }
        schemeHandler.library = { store.libraryJSON() }
        config.userContentController.add(self, name: "native")
        // Saved when the user leaves Invic or the Mac goes to sleep, without waiting for the pause
        _ = NotificationCenter.default.addObserver(
            forName: NSApplication.didResignActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.autosave() }
        }
        _ = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.autosave() }
        }
        // Back from Finder or another app: the sidebar shows what changed in the project meanwhile
        _ = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.projectFolder != nil else { return }

                self.refreshProject()
            }
        }
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isInspectable = true
        // The page fills the whole window, title bar included: it draws its own title bar around
        // the traffic lights. A transparent layer over that row drags the window wherever the
        // page has no button.
        let container = CanvasContainerView(frame: webView.frame)
        webView.autoresizingMask = [.width, .height]
        container.addSubview(webView)
        dragArea.frame = NSRect(
            x: 0, y: container.bounds.height - Self.titlebarHeight, width: container.bounds.width,
            height: Self.titlebarHeight)
        dragArea.autoresizingMask = [.width, .minYMargin]
        container.addSubview(dragArea)
        window.contentView = container
        container.controller = self
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        // From the start in the chosen theme, and in the page's colour until it first paints: no
        // light flash before a dark page (or the reverse). The page's "appearance" then sets the
        // canvas's colour.
        window.appearance = windowAppearanceName(forThemePreference: store.themePreference)
            .flatMap { NSAppearance(named: $0) }
        window.backgroundColor = .pageWindow
        // WKWebView draws white until the page first paints; without its own background the
        // window's colour shows instead. The page then paints every pixel itself (index.html's
        // root background). No public API for this on macOS (only the old WebView's), so by key.
        webView.setValue(false, forKey: "drawsBackground")
        webView.underPageBackgroundColor = .pageWindow
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        // The smallest size where the canvas's top row (menu, tools, Library / Export) fits in
        // one line and the properties panel doesn't need to scroll much.
        window.minSize = NSSize(width: 960, height: 600)
        window.center()
        _ = window.setFrameAutosaveName("ExcalidrawMainWindow")
        window.isRestorable = false
        positionTrafficLights()
        updateTitle()
        loadPage()
    }

    /// The note the page shows instead of Home while it is opened (`opening` in ShellState).
    private var openingNote: URL?

    /// Loads the page with its session already in it (window.__invicSession, set before any of
    /// the page runs), so the startup shell in index.html and the first render need no fetch.
    private func loadPage() {
        // The new page shows no panel until it says so (a crash with Settings up must not leave ⌘W
        // closing nothing)
        panelOpen = false
        let scripts = webView.configuration.userContentController
        // Each load gets the session as it is now (user scripts stay for every later load)
        scripts.removeAllUserScripts()
        // Without the library, which the page fetches once Excalidraw is there (native.ts)
        updateProjectListing()
        let session = store.sessionJSON(shellState: shellState())
        let source = SchemeHandler.startupScript(session: session, trafficLightsEnd: Double(trafficLightsEnd))
        // Main frame only: the session holds the user's folder paths, and websites embedded in a
        // drawing run in frames of the page
        let script = WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        scripts.addUserScript(script)
        webView.load(URLRequest(url: SchemeHandler.startURL))
    }

    /// The note being opened has opened or failed: the page shows the real state (Home after a
    /// failure). Nothing to do when none was being opened.
    func endOpening() {
        guard openingNote != nil else { return }

        openingNote = nil
        pushShellState()
    }

    func show() {
        let wasClosed = !window.isVisible
        window.makeKeyAndOrderFront(nil)
        repositionTrafficLights()
        // Back after the close button: a close in full screen may have ended without its
        // did-exit call, and the page still lays out its title bar for full screen
        if wasClosed {
            fullScreenTarget = nil
            sendDocumentInfo()
        }
    }

    /// The traffic lights, found anew each time: AppKit may replace them (the zoom button, with
    /// its window tiling menu, on newer macOS).
    var trafficLights: [NSButton] {
        [.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
    }

    /// Moves the traffic lights so they are centred in the page's title bar row
    /// (titlebarHeight) (the same thing Electron's `trafficLightPosition` does). Positions are worked out in
    /// window coordinates, so it doesn't matter which views AppKit keeps the buttons in.
    private func positionTrafficLights() {
        let buttons = trafficLights
        guard !positioningTrafficLights, !window.styleMask.contains(.fullScreen), buttons.count == 3 else { return }
        positioningTrafficLights = true
        defer { positioningTrafficLights = false }
        trafficLightPasses += 1
        watchTrafficLights(buttons)
        if trafficLightSpacing == nil {
            // AppKit's own distance between the buttons, before we move them.
            let x = buttons.map { $0.convert($0.bounds, to: nil).minX }
            let spacing = ((x[2] - x[0]) / 2).rounded()
            trafficLightSpacing = spacing > 10 && spacing < 40 ? spacing : 20
        }
        // The title bar views holding the buttons (just under the window's frame view) cover the
        // whole row, so nothing gets clipped.
        let frameView = window.contentView?.superview
        for button in buttons {
            var view: NSView = button
            while let parent = view.superview, parent !== frameView { view = parent }
            guard view !== button, view.superview === frameView else { continue }
            var frame = view.frame
            frame.size.height = max(frame.height, Self.titlebarHeight)
            frame.origin.y = window.frame.height - frame.height
            if view.frame != frame {
                view.frame = frame
                trafficLightMoves += 1
            }
        }
        let spacing = trafficLightSpacing ?? 20
        // A button's frame is wider than the circle it draws (14 pt around a 12 pt circle on
        // the macOS it was measured on), so line up the circles, not the frames, with the design.
        let circleInset = max(0, (buttons[0].frame.width - Self.circleDiameter) / 2)
        for (index, button) in buttons.enumerated() {
            guard let parent = button.superview else { continue }
            let size = button.frame.size
            let target = NSRect(
                x: Self.edgeInset - circleInset + CGFloat(index) * spacing,
                y: (window.frame.height - Self.titlebarHeight / 2 - size.height / 2).rounded(),
                width: size.width, height: size.height)
            let origin = parent.convert(target, from: nil).origin
            if abs(button.frame.minX - origin.x) > 0.25 || abs(button.frame.minY - origin.y) > 0.25 {
                button.setFrameOrigin(origin)
                trafficLightMoves += 1
            }
        }
        let end = buttons[2].convert(buttons[2].bounds, to: nil).maxX - circleInset
        if end != trafficLightsEnd {
            trafficLightsEnd = end
            sendDocumentInfo()
        }
    }

    /// Places the traffic lights now and once more after AppKit's pending layout has run.
    private func repositionTrafficLights() {
        positionTrafficLights()
        DispatchQueue.main.async { self.positionTrafficLights() }
    }

    private var positioningTrafficLights = false
    /// How often the traffic lights were placed / actually moved (window_info): a window nobody
    /// touches should do neither.
    private(set) var trafficLightPasses = 0
    private(set) var trafficLightMoves = 0
    /// AppKit's distance between the traffic lights (close → minimise → zoom).
    private var trafficLightSpacing: CGFloat?
    private var watchedTitlebarViews: [ObjectIdentifier: NSObjectProtocol] = [:]

    /// AppKit lays the title bar out again on its own: on resize, on full screen changes, when
    /// the window becomes key, when the appearance (light / dark) or the title / edited state
    /// changes. Each time it puts the buttons back where a standard 28 pt title bar has them,
    /// off our row's centre. So watch the buttons and the views holding them and put them back right
    /// away, before anything is drawn.
    private func watchTrafficLights(_ buttons: [NSButton]) {
        let frameView = window.contentView?.superview
        var views: [NSView] = []
        for button in buttons {
            var view: NSView? = button
            while let v = view, v !== frameView {
                views.append(v)
                view = v.superview
            }
        }
        for view in views where watchedTitlebarViews[ObjectIdentifier(view)] == nil {
            view.postsFrameChangedNotifications = true
            watchedTitlebarViews[ObjectIdentifier(view)] = NotificationCenter.default.addObserver(
                forName: NSView.frameDidChangeNotification, object: view, queue: nil
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.positionTrafficLights() }
            }
        }
    }

    /// Distance of the traffic lights' circles from the window's left edge, in points (the
    /// design's title bar: 14).
    static let edgeInset: CGFloat = 14
    /// The design's traffic-light circles: 12 pt.
    static let circleDiameter: CGFloat = 12
    /// Where the traffic lights end; the page lays out its menu button from here.
    private(set) var trafficLightsEnd: CGFloat = 70

    func windowDidResize(_ notification: Notification) { positionTrafficLights() }
    func windowDidBecomeKey(_ notification: Notification) { repositionTrafficLights() }
    func windowDidResignKey(_ notification: Notification) { repositionTrafficLights() }
    // The page hears the full screen state it is going to as the animation starts, so its title
    // bar gap changes with the animation instead of jumping after it
    func windowWillEnterFullScreen(_ notification: Notification) {
        fullScreenTarget = true
        sendDocumentInfo()
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        fullScreenTarget = false
        sendDocumentInfo()
    }

    func windowDidEnterFullScreen(_ notification: Notification) {
        fullScreenTarget = nil
        sendDocumentInfo()
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        fullScreenTarget = nil
        repositionTrafficLights()
        sendDocumentInfo()
    }

    func windowDidFailToEnterFullScreen(_ window: NSWindow) {
        fullScreenTarget = nil
        sendDocumentInfo()
    }

    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        fullScreenTarget = nil
        sendDocumentInfo()
    }

    /// Full screen being entered (true) or left (false) while the animation runs; the style mask
    /// still has the old state then, and resizes during the animation send document info too.
    private var fullScreenTarget: Bool?

    /// The window's light / dark look follows the theme preference, not the page's theme: under
    /// System it is left to the Mac (nil), so the page's prefers-color-scheme keeps following the
    /// Mac too. Only touched when it changes (every change makes AppKit lay out the title bar again).
    private func applyThemePreference(_ preference: String) {
        let name = windowAppearanceName(forThemePreference: preference)
        guard window.appearance?.name != name else { return }

        window.appearance = name.flatMap { NSAppearance(named: $0) }
        repositionTrafficLights()
        // Back to System: the page's media query may still have the pinned look. The app's is the
        // Mac's (nothing sets NSApp's appearance).
        if name == nil {
            call("set_mac_appearance", ["appearance": .string(pageTheme(of: NSApp.effectiveAppearance))]) { _ in }
        }
    }

    /// The canvas's colour (the page's "appearance"), behind the window's edges.
    private func applyBackground(_ background: NSColor?) {
        if let background, window.backgroundColor != background { window.backgroundColor = background }
    }

    // MARK: Calling the page

    /// Runs a bridge method in the page once it is ready; `completion` gets the reply envelope
    /// {"ok":true,"result":…} / {"ok":false,"error":"…"} as JSON text.
    func callRaw(_ method: String, _ params: String, completion: @escaping (String) -> Void) {
        let run = { [weak self] in
            guard let self else { return }
            self.webView.callAsyncJavaScript(
                "return await window.excalidrawBridge.handle(m, p);", arguments: ["m": method, "p": params],
                in: nil, in: .page
            ) { result in
                switch result {
                case .success(let value):
                    completion(value as? String ?? Self.errorEnvelope("empty reply from the page"))
                case .failure(let error):
                    completion(Self.errorEnvelope(error.localizedDescription))
                }
            }
        }
        if ready { run() } else { whenReady.append(run) }
    }

    func call(_ method: String, _ params: JSON = [:], completion: @escaping (Result<JSON, BridgeError>) -> Void) {
        call(method, text: params.text, completion: completion)
    }

    /// `text`: the params as JSON text already (a whole drawing, encoded off the main thread).
    func call(_ method: String, text: String, completion: @escaping (Result<JSON, BridgeError>) -> Void) {
        callRaw(method, text) { envelope in
            guard let reply = try? JSON.parse(envelope) else {
                return completion(.failure(BridgeError("unreadable reply from the page")))
            }
            if reply["ok"]?.bool == true {
                completion(.success(reply["result"] ?? .null))
            } else {
                completion(.failure(BridgeError(reply["error"]?.string ?? "unknown error")))
            }
        }
    }

    private static func errorEnvelope(_ message: String) -> String {
        (["ok": false, "error": .string(message)] as JSON).text
    }

    // MARK: Messages from the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the app's page: websites embedded in a drawing run in frames of it
        guard message.frameInfo.isMainFrame else { return }
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }

        switch type {
        case "ready":
            // A page that loads anew knows of no recording
            voiceInput.discard()
            // The session handed to this load is used up: a reload the shell did not start (the
            // page's own reload) fetches a fresh one instead of reading this one again. All of
            // them: the session's is the only user script (loadPage); the "native" message
            // handler is not one and stays
            webView.configuration.userContentController.removeAllUserScripts()
            ready = true
            // The state as it is first, then the queued calls (a drawing being opened): the page
            // never hears of a note before its scene is loaded
            pushShellState()
            sendDocumentInfo()
            let queued = whenReady
            whenReady = []
            queued.forEach { $0() }
            reopenAfterReload()
        case "dirty":
            dirty = body["value"] as? Bool ?? false
            updateTitle()
        case "autosave":
            autosave()
        case "library":
            if let items = body["items"] as? String { store.saveLibrary(items) }
        case "titlebarHoles":
            let rects = body["rects"] as? [[Double]] ?? []
            dragArea.holes = rects.compactMap { r in
                r.count == 4 ? NSRect(x: r[0], y: r[1], width: r[2], height: r[3]) : nil
            }
        case "appearance":
            applyBackground((body["background"] as? String).flatMap { NSColor(hex: $0) })
        case "themePreference":
            if let value = body["value"] as? String {
                applyThemePreference(value)
                onThemePreference?(value)
            }
        case "sidebar":
            sidebarShown = body["open"] as? Bool ?? false
        case "panel":
            panelOpen = body["open"] as? Bool ?? false
        case "editState":
            editState = EditState(
                textEditing: body["textEditing"] as? Bool ?? false, canUndo: body["canUndo"] as? Bool ?? false,
                canRedo: body["canRedo"] as? Bool ?? false, hasSelection: body["hasSelection"] as? Bool ?? false)
            (webView as? CanvasWebView)?.textEditing = editState.textEditing
        case "menu":
            switch body["action"] as? String {
            case "new": onNewNote?()
            case "open": onOpenNote?()
            case "save":
                if !isBusy { saveIfEdited() }
            default: break
            }
        case "openRecentNote":
            // Only a note from a list the page was sent (recent notes, the project's notes): other
            // code in the page (an embedded frame) could send any path, and opening a folder
            // creates a drawing in it
            guard let path = body["path"] as? String else { return }

            let isRecent = store.recentNotes.contains { $0.path == path }
            let isInProject = projectListing?.notes.contains { $0.path == path } ?? false
            guard isRecent || isInProject else { return }

            onOpenRecentNote?(URL(fileURLWithPath: path, isDirectory: true))
        case "aiSend":
            sendAIRequest(body)
        case "aiCancel":
            // Nothing running: the page answers its own Cancel (see ai.tsx)
            aiRequest?.cancel()
        case "settings":
            applySettings(body)
        case "chooseClaudeCode":
            chooseClaudeCode()
        case "checkClaudeCode":
            checkClaudeCodeAgain()
        case "testSpeechToText":
            testSpeechToText()
        case "voiceStart":
            guard let id = voiceRecordingID(body) else { return }

            voiceInput.start(id: id)
        case "voiceStop":
            guard let id = voiceRecordingID(body) else { return }

            voiceInput.stop(id: id)
        case "voiceCancel":
            guard let id = voiceRecordingID(body) else { return }

            voiceInput.cancel(id: id)
        case "openMicrophoneSettings":
            openMicrophoneSettings()
        default:
            break
        }
    }

    // MARK: AI requests
    //
    // The page never talks to the server and never sees the token: the shell adds the note
    // folder, the model and the token, and answers every aiSend with exactly one ai_result.

    /// The running POST /generate, nil when none runs.
    private var aiRequest: Task<Void, Never>?
    /// The running Settings > Voice input > Test (Settings.swift), nil when none runs.
    var sttTest: Task<Void, Never>?

    private func sendAIRequest(_ message: [String: Any]) {
        // The page sends one at a time; a second one must not take over the first one's answer
        guard aiRequest == nil else {
            return sendAIResult(["error": "busy", "message": "Another AI request is still running"])
        }

        guard let text = message["request"] as? String, let selectedIds = message["selectedIds"] as? [String] else {
            let problem = "The page sent an aiSend without request or selectedIds"
            return sendAIResult(["error": "bad_request", "message": .string(problem)])
        }

        guard let noteFolder else {
            return sendAIResult(["error": "bad_request", "message": "No note is open"])
        }

        var body: [String: JSON] = [
            "request": .string(text),
            "noteFolder": .string(noteFolder.path),
            "selectedIds": .array(selectedIds.map { .string($0) }),
            "model": .string(store.settings.model),
        ]
        // The server takes no screenshot rather than an empty one
        if let screenshot = message["screenshot"] as? String, !screenshot.isEmpty {
            body["screenshot"] = .string(screenshot)
        }

        aiRequest = Task {
            var answer = await postGenerate(.object(body), server: server)
            // Cancelled as the answer came in (the note is being left, see saveBeforeClosing): a
            // result applied after the closing save would be lost with the note
            if Task.isCancelled {
                answer = (["error": "cancelled"] as JSON).text
            }
            aiRequest = nil
            callRaw("ai_result", answer) { _ in }
        }
    }

    private func sendAIResult(_ answer: JSON) {
        callRaw("ai_result", answer.text) { _ in }
    }

    /// An AI request is running (Edit > Stop AI Request is enabled).
    var isAIRequestRunning: Bool { aiRequest != nil }

    /// Edit > Ask AI… (⌘J): the page opens its AI input, or closes it when it is open.
    func toggleAIInput() {
        guard hasDocument else { return }

        show()
        call("toggle_ai_input") { _ in }
    }

    /// Edit > Stop AI Request: the page's own Cancel, so it looks the same as its button, and the
    /// request is cancelled here too, whatever the page answers (a page that hangs, or lacks the
    /// method, still gets its cancelled ai_result from the request itself).
    func cancelAIRequest() {
        call("cancel_ai_request") { _ in }
        aiRequest?.cancel()
    }

    /// The open note's folder, where the server keeps its memory.jsonl. nil at Home.
    private var noteFolder: URL? {
        file?.deletingLastPathComponent()
    }

    // MARK: Note commands
    //
    // Every note is a folder the user chose (see NoteFolder.swift). Its drawing is saved on its
    // own: after a pause in editing, and before the note is left (see "autosave" at the top).
    // Agents edit the canvas but never save or open notes.

    /// New note / Open / a recent note, asked for by the page (AppDelegate does them).
    var onNewNote: (() -> Void)?
    var onOpenNote: (() -> Void)?
    var onOpenRecentNote: ((URL) -> Void)?

    var hasDocument: Bool { file != nil }

    /// The open note's name (its folder's), "Invic" at Home.
    var displayName: String {
        noteFolder?.lastPathComponent ?? "Invic"
    }

    /// Sends the page what its screens show (see set_shell_state at the top of this file).
    func pushShellState() {
        updateProjectListing()
        call("set_shell_state", shellState()) { _ in }
    }

    /// The note the page shows: the open one, or the one being opened at launch.
    private var shownNote: URL? {
        noteFolder ?? openingNote
    }

    /// The shown note's project, the folder its note folder is in (the sidebar lists its notes;
    /// New Note… starts there). nil at Home.
    var projectFolder: URL? {
        shownNote?.deletingLastPathComponent()
    }

    /// The project's notes as last sent, and the note shown when they were listed.
    private var projectListing: (shownNote: String, notes: [ProjectNote])?
    /// Counts listings, so a background one that finishes after a newer one is dropped.
    private var projectGeneration = 0
    /// The project folder being watched, while a note is shown.
    private var watchedProject: URL?
    private var projectWatch: DispatchSourceFileSystemObject?
    private var projectRefresh: DispatchWorkItem?
    /// How long the project folder must be quiet before it is listed again.
    private static let projectRefreshDelay: TimeInterval = 0.3

    /// Lists the project again in the background and sends it when done (the project folder
    /// changed, Invic became active, a note folder was found gone); the sidebar keeps the last
    /// listing meanwhile. Nothing at Home.
    func refreshProject() {
        guard let shown = shownNote else { return }

        projectGeneration += 1
        let generation = projectGeneration
        let key = shown.standardizedFileURL.path
        Task { [weak self] in
            let notes = await runInBackground { sidebarNotes(showing: shown) }
            // A newer listing, or another note shown meanwhile: this one is out of date
            guard let self, generation == self.projectGeneration,
                self.shownNote?.standardizedFileURL.path == key
            else { return }

            self.projectListing = (shownNote: key, notes: notes)
            self.watchProject(self.projectFolder)
            self.pushShellState()
        }
    }

    /// A save of the open note: its new time in the listing, without listing the folder again (the
    /// note moves to the top), and sent.
    private func noteSaved(at date: Date) {
        if let listing = projectListing, let noteFolder {
            let note = ProjectNote(path: noteKey(noteFolder), editedAt: date)
            projectListing = (shownNote: listing.shownNote, notes: placing(note, in: listing.notes))
        }
        pushShellState()
    }

    /// Lists the shown note's project when the shown note changed (a note opened or closed, or
    /// Invic launched into one), and watches that folder; at Home nothing is listed or watched.
    /// On the main thread, so the push (or the session) naming the note already has its project:
    /// the first frame and a note switch never show another project's list.
    private func updateProjectListing() {
        guard let shown = shownNote, let project = projectFolder else {
            projectListing = nil
            watchProject(nil)
            return
        }

        let key = shown.standardizedFileURL.path
        if projectListing?.shownNote == key { return }

        projectGeneration += 1
        projectListing = (shownNote: key, notes: sidebarNotes(showing: shown))
        watchProject(project)
    }

    /// Watches the project folder for notes added, removed or renamed, in Finder too.
    // ponytail: a DispatchSource on the one folder sees only its own entries, never inside the
    // note folders: a drawing written into a child later (a folder copied in, another app saving
    // another note) shows when Invic becomes active or another note opens. When the project folder
    // itself is renamed, moved or deleted, the watch ends and the folder is listed again at its old
    // path (the open note, now gone from there, stays listed on its own) and watched again if
    // something is there. Upgrade: FSEvents on the folder, filtered to two levels.
    private func watchProject(_ folder: URL?) {
        if folder?.standardizedFileURL == watchedProject?.standardizedFileURL { return }

        projectWatch?.cancel()
        projectWatch = nil
        projectRefresh?.cancel()
        watchedProject = nil
        guard let folder else { return }

        let descriptor = Darwin.open(folder.path, O_EVTONLY)
        guard descriptor >= 0 else {
            NSLog("Invic: the project folder %@ cannot be watched (errno %d)", folder.path, errno)
            return
        }

        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: descriptor, eventMask: [.write, .delete, .rename], queue: .main)
        source.setEventHandler { [weak self] in
            let event = source.data
            MainActor.assumeIsolated {
                // The descriptor follows the folder, not its path: watch the path again after listing
                let isGone = !event.isDisjoint(with: [.delete, .rename])
                if isGone {
                    self?.stopWatchingProject()
                }
                self?.projectChanged()
            }
        }
        source.setCancelHandler { Darwin.close(descriptor) }
        source.resume()
        projectWatch = source
        watchedProject = folder
    }

    private func stopWatchingProject() {
        projectWatch?.cancel()
        projectWatch = nil
        watchedProject = nil
    }

    /// A burst of changes (a Finder copy, a note being made) lists the folder once, when it settles.
    private func projectChanged() {
        projectRefresh?.cancel()
        let refresh = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { self?.refreshProject() }
        }
        projectRefresh = refresh
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.projectRefreshDelay, execute: refresh)
    }

    private func shellState() -> JSON {
        let existing = store.recentNotes.filter { FileManager.default.fileExists(atPath: $0.path) }
        // ponytail: Home's recent notes are not watched, so edits made outside the app reorder them
        // only at the next shell-state push
        // ponytail: drawingModified read on the main thread on every push, no cache; a slow volume
        // (iCloud dataless file, network share) could block. Upgrade: cache by path + mtime, or read
        // off the main thread.
        let rows = lastEditedFirst(existing) { note in
            drawingModified(in: URL(fileURLWithPath: note.path, isDirectory: true))
        }
        var recent: [JSON] = []
        for row in rows {
            var json = noteJSON(URL(fileURLWithPath: row.note.path, isDirectory: true))
            json["editedAt"] = .double((row.editedAt.timeIntervalSince1970 * 1000).rounded())
            recent.append(.object(json))
        }

        let check = server.claudeCheck
        let path = server.claudePath
        let claudeCode: JSON = [
            "state": .string(check?.state.rawValue ?? "checking"),
            "path": path.map { .string($0) } ?? .null,
            "displayPath": path.map { .string(($0 as NSString).abbreviatingWithTildeInPath) } ?? .null,
            "version": check?.version.map { .string($0) } ?? .null,
            "signedIn": check?.signedIn.map { .bool($0) } ?? .null,
            "minimumVersion": .string(minimumClaudeCodeVersion),
        ]

        let settings = store.settings
        let sttKeyState: String
        switch server.sttKey {
        case .set:
            sttKeyState = "set"
        case .notSet:
            sttKeyState = "not_set"
        case .unreadable:
            sttKeyState = "unreadable"
        }

        return [
            "note": noteFolder.map { .object(noteJSON($0)) } ?? .null,
            "opening": openingNote.map { .object(noteJSON($0)) } ?? .null,
            "recentNotes": .array(recent),
            "project": projectJSON(),
            "claudeCode": claudeCode,
            "settings": [
                "model": .string(settings.model),
                "sttBaseURL": .string(settings.sttBaseURL),
                "sttModel": .string(settings.sttModel),
                "sttApiKey": .string(sttKeyState),
            ],
        ]
    }

    /// The shown note's project as the sidebar shows it (see set_shell_state), null at Home.
    private func projectJSON() -> JSON {
        guard let folder = projectFolder, let listing = projectListing else { return .null }

        var notes: [JSON] = []
        for note in listing.notes {
            var json = noteJSON(key: note.path)
            json["editedAt"] = .double((note.editedAt.timeIntervalSince1970 * 1000).rounded())
            notes.append(.object(json))
        }
        let key = noteKey(folder)
        return [
            "name": .string((key as NSString).lastPathComponent),
            "path": .string(key),
            "notes": .array(notes),
        ]
    }

    /// The page draws the title; the window title (hidden) is still set for the Window menu and
    /// Mission Control.
    func updateTitle() {
        // Each of these makes AppKit lay out the title bar again (and move the traffic lights):
        // only set what changed, then put the lights back.
        let title = displayName
        var changed = false
        if window.title != title {
            window.title = title
            changed = true
        }
        if window.representedURL != noteFolder {
            window.representedURL = noteFolder
            changed = true
        }
        if window.isDocumentEdited != dirty {
            window.isDocumentEdited = dirty
            changed = true
        }
        if changed { repositionTrafficLights() }
        sendDocumentInfo()
    }

    private func sendDocumentInfo() {
        var info: [String: JSON] = [
            "fullscreen": .bool(fullScreenTarget ?? window.styleMask.contains(.fullScreen)),
            "trafficLightsEnd": .double(Double(trafficLightsEnd)),
        ]
        if let noteFolder {
            let note = noteJSON(noteFolder)
            info["name"] = note["name"]
            info["folder"] = note["location"]
        }
        call("set_document_info", .object(info)) { _ in }
    }

    static let emptyScene = """
        {"type":"excalidraw","version":2,"source":"Invic","elements":[],\
        "appState":{"gridSize":20,"viewBackgroundColor":"#ffffff"},"files":{}}
        """

    /// The note switch running (NoteSwitch): one at a time, except that an open still reading the
    /// next drawing gives way to a newer open, to Close and to Quit.
    private var switching = NoteSwitch()

    /// A note is being opened or closed (from reading or saving to the loaded scene).
    var isSwitching: Bool { switching.isSwitching }

    /// Past the read the page may already hold the next note: nothing else may close or save. While
    /// the next drawing is read, the note shown is still the page's and stays usable.
    private var isSwitchingPastTheRead: Bool { switching.isSwitching && !switching.isReadingDrawing }

    /// Open, New, Close, Save and Quit wait while a note switches (except while its drawing is
    /// read) or a sheet is up.
    var isBusy: Bool {
        isSwitchingPastTheRead || window.attachedSheet != nil
    }

    /// Quit: an open still reading the next drawing is dropped, as a newer open drops it (it would
    /// otherwise hold Quit, logout and shutdown up). false: a switch is past its read; quit again
    /// once it ends.
    func dropOpenBeingRead() -> Bool {
        switching.dropOpenBeingRead()
    }

    /// Shows the note whose drawing is `url` (inside its note folder) in place of the one shown:
    /// reads the drawing, then saves the note shown (only if that save fails can the user cancel,
    /// keeping it), then loads (openInPlace). `blankScene`: the drawing does not exist yet and is
    /// written with this, only once that save is done. If the app lost changes in this drawing that
    /// it could not save (killed, or the page's process ended), they come back and are saved after
    /// the pause. `completion` gets nil when opened, cancelled, ignored (another switch is past its
    /// read) or overtaken by a newer open, Close or Quit; the error otherwise (the open note then
    /// stays).
    func open(_ url: URL, writingFirst blankScene: String? = nil, completion: @escaping (BridgeError?) -> Void) {
        // An earlier open still reading its drawing is overtaken
        guard let thisOpen = switching.startOpen() else { return completion(nil) }

        // From Finder or Open Recent with the window closed: shown now, not only once loaded, so
        // a slow load is not invisible
        show()

        let finish = { (error: BridgeError?) in
            // Overtaken: the newer open, Close or Quit ends the switch
            guard self.switching.isCurrent(thisOpen) else { return completion(nil) }

            self.switching.end()
            if error != nil {
                self.reopen = .none
            }
            // Opened (its scene is in) or not: the page stops showing `opening`
            self.endOpening()
            completion(error)
        }

        if let file, file.standardizedFileURL == url.standardizedFileURL {
            show()
            return finish(nil)
        }

        // A note Invic opens by itself (at launch, after the page's process ended) is the one the
        // page shows meanwhile: an end of the page's process while it loads or soon after is a loop
        let folder = url.deletingLastPathComponent().standardizedFileURL
        reopen = openingNote?.standardizedFileURL == folder ? .loading : .none

        // Rare (only after a failed save), and small next to the drawing: read here
        let recovered = store.recoveredScene(for: url)
        let steps = NoteOpenSteps(
            read: { done in self.readDrawing(url, recovered: recovered, for: thisOpen, completion: done) },
            saveShown: { done in self.saveBeforeClosing(completion: done) },
            writeBlank: { scene in
                do {
                    try Data(scene.utf8).write(to: url, options: .withoutOverwriting)
                    return nil
                } catch {
                    return BridgeError("Invic could not write its new drawing. \(error.localizedDescription)")
                }
            },
            load: { params, done in
                self.loadNote(url, params: params, restored: recovered != nil, completion: done)
            })
        openInPlace(writingFirst: blankScene, steps, completion: finish)
    }

    /// Reads the drawing off the main thread (a slow disk, an iCloud file), as load_scene_json's
    /// params: encoding them escapes the whole drawing, many MB with images, so that is done there
    /// too. The note shown stays usable meanwhile. nil when a newer open, Close or Quit overtook
    /// `thisOpen` during the read.
    private func readDrawing(
        _ url: URL, recovered: String?, for thisOpen: Int,
        completion: @escaping (Result<String, BridgeError>?) -> Void
    ) {
        switching.isReadingDrawing = true
        Task {
            let read = await runInBackground {
                Result {
                    let scene = try recovered ?? String(contentsOf: url, encoding: .utf8)
                    return loadSceneParams(scene, dirty: recovered != nil)
                }
            }
            guard switching.isCurrent(thisOpen) else { return completion(nil) }

            switching.isReadingDrawing = false
            // Names the drawing and why ("… couldn’t be opened because you don’t have permission …")
            completion(read.mapError { BridgeError($0.localizedDescription) })
        }
    }

    /// Puts the drawing in the page; `restored`: it is the recovery copy, with changes its file
    /// does not have.
    private func loadNote(
        _ url: URL, params: String, restored: Bool, completion: @escaping (BridgeError?) -> Void
    ) {
        // Its canvas tools must not act on the next note
        // ponytail: cancelling does not wait for tool calls the server already started; one of
        // them could still land on the new note
        aiRequest?.cancel()

        // nil: the page did not answer in time
        let loaded = { (result: Result<JSON, BridgeError>?) in
            guard case .success = result else {
                let name = url.lastPathComponent
                let detail: String
                if let result, case .failure(let error) = result {
                    NSLog("Invic: the canvas did not load %@: %@", url.path, error.description)
                    detail = "Its drawing “\(name)” is damaged or not an Excalidraw drawing"
                } else {
                    detail = "The canvas did not finish loading its drawing “\(name)” within "
                        + "\(Int(Self.openingLoadTimeout)) seconds"
                }
                // At Home, or after the page's process ended, there is no note shown to stay
                let stays = self.file == nil ? "." : "; the note shown stays open."
                return completion(BridgeError(detail + stays))
            }

            // Again: an aiSend between the first cancel and now would run with the old folder
            self.aiRequest?.cancel()
            // The words were meant for the note that is gone
            self.voiceInput.cancel()
            // Saved just now (saveBeforeClosing); after Don't Save its recovery copy stays
            if let old = self.file { self.store.documentClosed(old) }
            self.file = url
            self.dirty = restored
            self.saveFailureShown = false
            self.lastSavedAt = nil
            self.store.documentOpened(url, dirty: restored)
            self.store.noteOpened(url.deletingLastPathComponent())
            self.store.noteShown(url.deletingLastPathComponent())
            if self.reopen == .loading {
                self.reopen = .loaded(at: ProcessInfo.processInfo.systemUptime)
            }
            self.updateTitle()
            // A note is in: `opening` ends with this push (endOpening then has nothing to send)
            self.openingNote = nil
            self.pushShellState()
            NSDocumentController.shared.noteNewRecentDocumentURL(url)
            self.show()
            if restored {
                let alert = NSAlert()
                alert.messageText = "Unsaved changes restored"
                alert.informativeText =
                    "“\(self.displayName)” had changes that could not be saved. "
                    + "They are back and will be saved in a moment."
                alert.beginSheetModal(for: self.window)
            }
            completion(nil)
        }

        guard openingNote != nil else {
            return call("load_scene_json", text: params) { loaded($0) }
        }

        // The note Invic opens by itself (at launch, after the page's process ended) shows in place
        // of Home: a drawing the page hangs on must not hold the window there for good. The clock
        // starts once the page is ready (calls wait for it), so a slow page load is no hang.
        let loadWithinTimeout = {
            let answered = Once()
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.openingLoadTimeout) {
                guard !answered.done else { return }

                answered.done = true
                loaded(nil)
            }
            self.call("load_scene_json", text: params) { result in
                guard !answered.done else {
                    // Loaded after all, with Home shown: no scene stays behind Home that a later
                    // open could mix up with its own
                    if case .success = result, self.file == nil, !self.isSwitching {
                        self.call("new_scene") { _ in }
                    }
                    return
                }

                answered.done = true
                loaded(result)
            }
        }
        if ready { loadWithinTimeout() } else { whenReady.append(loadWithinTimeout) }
    }

    /// How long the page gets to load a note Invic opens by itself (loadNote); generous, for
    /// drawings with many MB of images.
    private static let openingLoadTimeout: TimeInterval = 30

    /// Closes the note (after saving it); the window shows Home. `closed` runs once it is closed,
    /// not after Cancel on a failed save (the note then stays).
    func closeNote(then closed: @escaping () -> Void = {}) {
        // An open still reading the next drawing gives way; past its read, nothing happens
        guard hasDocument, switching.startClose() else { return }

        saveBeforeClosing { ok in
            defer {
                self.switching.end()
                // The page's process ended during the closing save: the note it would reopen
                // waited for this switch (reopenAfterReload), so `opening` ends here, with Home
                self.endOpening()
            }
            guard ok else { return }

            // Also when the page's process ended during the save: it took the note (Don't Save
            // kept its changes in the recovery copy), and the reloaded page would open it again
            self.forgetShownNote()
            if let file = self.file {
                // Otherwise the agent keeps running, and its canvas tools act on the next note
                self.aiRequest?.cancel()
                self.voiceInput.cancel()
                self.store.documentClosed(file)
                self.call("new_scene") { _ in }
                self.file = nil
                self.dirty = false
                self.updateTitle()
                self.pushShellState()
            }
            closed()
        }
    }

    /// A close the user asked for forgets the note shown: neither a page reloading after its
    /// process ended nor the next launch opens it again.
    private func forgetShownNote() {
        noteToReopen = nil
        reopen = .none
        store.noteShown(nil)
    }

    /// Before closing the note or replacing it with another one: save it, without asking. Only a
    /// save that fails asks; its Don't Save closes anyway (the changes stay in the recovery copy
    /// when the failed save could write one). true = go ahead.
    func saveBeforeClosing(completion: @escaping (Bool) -> Void) {
        // An autosave is writing: wait for it, and show its failure here, once, with Don't Save
        if isSaving {
            afterSave.append { failure in
                guard let failure else { return self.saveBeforeClosing(completion: completion) }

                self.report(failure, offeringDontSave: true, completion: completion)
            }
            return
        }

        // Before the snapshot: a result applied after it would be dropped with the note. A "done"
        // already sent reached the page before get_scene_json, so it is in the snapshot.
        // ponytail: not when the page holds that apply until the user's drag ends (ai.tsx
        // afterGesture) and the note is left mid-drag; that result is lost. Upgrade: have
        // mark_saved return dirty and save again before closing.
        aiRequest?.cancel()
        guard hasDocument, dirty else { return completion(true) }

        save(offeringDontSave: true, completion: completion)
    }

    /// A save failed and the user was told: autosave stays quiet about it (the recovery copy
    /// keeps the changes) until a save works or another note opens. ⌘S and closing still ask.
    private var saveFailureShown = false
    /// A write of the drawing is running; an autosave arriving meanwhile is dropped (the page asks
    /// again after mark_saved if edits came in).
    private var isSaving = false
    /// Closes waiting for the running write to end (saveBeforeClosing); they get its failure.
    private var afterSave: [(SaveFailure?) -> Void] = []
    /// How long the page gets to answer a save's calls; a hung page must never hold up closing
    /// or quitting.
    private static let pageAnswerTimeout: TimeInterval = 5
    /// When the open note's drawing was last written; nil since the note was opened.
    private var lastSavedAt: Date?

    /// The page's "autosave" (2 s after the last change), Invic stopping being the active app, the
    /// Mac going to sleep: save the drawing if it changed. A failure is shown once, not at every
    /// pause.
    func autosave() {
        guard hasDocument, dirty, !isSwitchingPastTheRead, !isSaving else { return }

        let url = file
        writeDrawing { failure in
            // A close waiting for this save shows the failure itself (saveBeforeClosing)
            guard let failure, !self.saveFailureShown, self.afterSave.isEmpty else { return }

            // The page reloading (its process ended) has its own way back, and another note open
            // by now is saved on its own; the next save tries again
            let pageIsGone = !self.ready || self.file != url
            if case .noDrawing = failure, pageIsGone {
                return
            }

            self.report(failure) { _ in }
        }
    }

    /// ⌘S: save now. Like other Mac apps, nothing to do when nothing changed (rewriting the file
    /// would move the note to the top of the list with no edit).
    func saveIfEdited() {
        guard hasDocument, dirty else { return }

        save { _ in }
    }

    /// Saves the drawing now; a failure is shown. `offeringDontSave`: the note is being closed,
    /// and the failure's alert can close it without saving. true = saved, or Don't Save.
    func save(offeringDontSave: Bool = false, completion: @escaping (Bool) -> Void) {
        writeDrawing { failure in
            guard let failure else { return completion(true) }

            self.report(failure, offeringDontSave: offeringDontSave, completion: completion)
        }
    }

    enum SaveFailure {
        /// The note folder was renamed, moved or deleted (in Finder).
        case folderGone(URL)
        /// The page gave no drawing (it reloaded, or did not answer): nothing was written anywhere.
        case noDrawing(BridgeError)
        case error(BridgeError)
    }

    /// Says why the drawing was not saved. A note folder that is gone can be made again at its old
    /// place (the moved folder is not followed), then the drawing is saved in it; never without
    /// the user's click, so a folder deleted on purpose does not come back by itself.
    private func report(
        _ failure: SaveFailure, offeringDontSave: Bool = false, completion: @escaping (Bool) -> Void
    ) {
        saveFailureShown = true
        let alert = NSAlert()
        alert.alertStyle = .warning
        switch failure {
        case .folderGone(let folder):
            let place = (folder.deletingLastPathComponent().path as NSString).abbreviatingWithTildeInPath
            alert.messageText = "The note folder “\(folder.lastPathComponent)” is no longer in \(place)"
            alert.informativeText =
                "It was renamed, moved or deleted. Invic can make the folder again there and save the drawing in it. "
                + "The AI’s memory of the note stays with the old folder."
            alert.addButton(withTitle: "Make Folder and Save")
        case .noDrawing(let error), .error(let error):
            guard offeringDontSave else {
                showError("“\(displayName)” could not be saved", error.description)
                return completion(false)
            }

            alert.messageText = "“\(displayName)” could not be saved"
            alert.informativeText = error.description
        }
        alert.addButton(withTitle: "Cancel")
        if offeringDontSave {
            alert.addButton(withTitle: "Don't Save")
            // A failure after the page gave the drawing wrote the recovery copy (writeDrawing), unless
            // that write failed too (a full disk)
            if let file, store.keepsRecoveryCopy(file) {
                alert.informativeText += "\n\nIf you don't save, Invic keeps the changes and brings them back "
                    + "the next time this note is opened."
            } else {
                alert.informativeText += "\n\nIf you don't save, the changes since the last save are lost."
            }
        }

        show()
        alert.beginSheetModal(for: window) { response in
            let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
            let button = alert.buttons.indices.contains(index) ? alert.buttons[index].title : "Cancel"
            switch (button, failure) {
            case ("Make Folder and Save", .folderGone(let folder)):
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                } catch {
                    self.showError(
                        "The folder “\(folder.lastPathComponent)” could not be made", error.localizedDescription)
                    return completion(false)
                }

                self.save(offeringDontSave: offeringDontSave, completion: completion)
            case ("Don't Save", _):
                completion(true)
            default:
                completion(false)
            }
        }
    }

    /// Writes the canvas to the open note's drawing: atomically (a temporary file renamed over
    /// it), so a crash mid-write leaves the old drawing. When that fails, the drawing goes to its
    /// recovery copy instead, so a crash cannot lose it either; the caller tells the user.
    private func writeDrawing(completion: @escaping (SaveFailure?) -> Void) {
        guard let url = file else { return completion(nil) }

        isSaving = true
        let finish = { (failure: SaveFailure?) in
            self.isSaving = false
            completion(failure)
            let waiting = self.afterSave
            self.afterSave = []
            waiting.forEach { $0(failure) }
        }
        let timeout = Self.pageAnswerTimeout
        let hung = BridgeError(
            "The canvas gave no drawing within \(Int(timeout)) seconds, so its file was not changed. Try again in "
                + "a moment.")
        // A reply after the timeout (also one queued until the page is ready) writes nothing
        answerWithin(timeout, else: .failure(hung), { self.call("get_scene_json", completion: $0) }) { result in
            let reply: JSON
            switch result {
            case .failure(let error):
                return finish(.noDrawing(error))
            case .success(let value):
                reply = value
            }

            // The page reloaded meanwhile (its process ended): what it gave is not this note
            guard self.file == url else {
                return finish(.noDrawing(BridgeError("The canvas was reloaded, so its file was not changed.")))
            }

            // Never an empty file in place of the drawing
            guard let json = reply["json"]?.string, !json.isEmpty else {
                let empty = BridgeError("The canvas gave no drawing to save, so its file was not changed.")
                return finish(.noDrawing(empty))
            }

            let folder = url.deletingLastPathComponent()
            guard FileManager.default.fileExists(atPath: folder.path) else {
                self.store.saveAutosave(scene: json, for: url)
                return finish(.folderGone(folder))
            }

            // Before the write: the file's own time is never earlier (see editedMinuteChanged)
            let savedAt = Date()
            do {
                // ponytail: on the main thread, as ⌘S always was; a drawing with many MB of images
                // holds a frame or two at each pause. Upgrade: write on the Store's io queue.
                try Data(json.utf8).write(to: url, options: .atomic)
            } catch {
                self.store.saveAutosave(scene: json, for: url)
                return finish(.error(BridgeError(error.localizedDescription)))
            }

            self.saveFailureShown = false
            // The file has the drawing again: an older recovery copy must never come back over it
            self.store.drawingSaved(url)
            // The file has it: a page that does not answer this either cannot hold the save up
            let key = reply["key"] ?? .null
            answerWithin(timeout, else: (), { done in self.call("mark_saved", ["key": key]) { _ in done(()) } }) {
                // The page's dirty message clears "— Edited". The note goes first in the sidebar and
                // on Home; after that only its time changes, shown to the minute
                if editedMinuteChanged(from: self.lastSavedAt, to: savedAt) {
                    self.noteSaved(at: savedAt)
                }
                self.lastSavedAt = savedAt
                finish(nil)
            }
        }
    }

    /// File > Export Image…: Excalidraw's export dialog (preview, PNG / SVG / clipboard,
    /// background, dark mode, scale). Its files are named after the drawing.
    func openExportDialog() {
        guard hasDocument else { return }
        show()
        call("open_export_dialog") { _ in }
    }

    /// View menu commands (zoom, dark mode, library).
    func view(_ action: String) {
        guard hasDocument else { return }
        call("view", ["action": .string(action)]) { _ in }
    }

    /// Called when the user picks light / dark in the page (Excalidraw's menu, Settings).
    var onThemePreference: ((String) -> Void)?

    /// View > Theme: "system", "light" or "dark", as Settings > Appearance sets it.
    func setThemePreference(_ preference: String) {
        applyThemePreference(preference)
        call("set_theme_preference", ["preference": .string(preference)]) { _ in }
    }

    /// The page's sidebar is open (its "sidebar" message); it shows only beside an open note.
    private(set) var sidebarShown = false

    /// File > Show in Finder: the open note's folder, selected in a Finder window.
    func showNoteInFinder() {
        guard let noteFolder else { return }

        NSWorkspace.shared.activateFileViewerSelecting([noteFolder])
    }

    // MARK: Edit menu
    //
    // Undo / Redo / Cut / Copy / Paste / Select All act on the canvas (Excalidraw's history and
    // clipboard), and on the text while a text field in the page has the keyboard.

    struct EditState {
        var textEditing = false
        var canUndo = false
        var canRedo = false
        var hasSelection = false
    }

    private(set) var editState = EditState()

    func validateEdit(_ item: NSMenuItem) -> Bool {
        guard hasDocument else { return false }
        if editState.textEditing, let undo = webView.undoManager {
            // Typing in a text field: its own undo ("Undo Typing").
            switch item.action {
            case #selector(CanvasContainerView.undo(_:)):
                item.title = undo.undoMenuItemTitle
                return undo.canUndo
            case #selector(CanvasContainerView.redo(_:)):
                item.title = undo.redoMenuItemTitle
                return undo.canRedo
            default:
                return true
            }
        }
        switch item.action {
        case #selector(CanvasContainerView.undo(_:)):
            item.title = "Undo"
            return editState.canUndo
        case #selector(CanvasContainerView.redo(_:)):
            item.title = "Redo"
            return editState.canRedo
        case #selector(NSText.cut(_:)), #selector(NSText.copy(_:)):
            return editState.hasSelection
        default:
            return true
        }
    }

    /// Runs an Edit menu command on the canvas. `fallback` is the standard action, used when a
    /// text field in the page turns out to have the keyboard.
    func edit(_ action: String, fallback: Selector, sender: Any?) {
        var params: [String: JSON] = ["action": .string(action)]
        if action == "paste" {
            let pasteboard = NSPasteboard.general
            if let text = pasteboard.string(forType: .string) { params["text"] = .string(text) }
            if let png = Self.pngFromPasteboard(pasteboard) { params["image"] = .string(png.base64EncodedString()) }
        }
        call("edit", .object(params)) { result in
            guard case .success(let reply) = result else { return }
            if reply["native"]?.bool == true {
                (self.webView as? CanvasWebView)?.performStandard(fallback, sender: sender)
                return
            }
            if let clipboard = reply["clipboard"]?.object, !clipboard.isEmpty {
                let pasteboard = NSPasteboard.general
                pasteboard.clearContents()
                for (type, value) in clipboard {
                    guard let text = value.string else { continue }
                    switch type {
                    case "text/plain": pasteboard.setString(text, forType: .string)
                    case "text/html": pasteboard.setString(text, forType: .html)
                    default: break
                    }
                }
            }
        }
    }

    private static func pngFromPasteboard(_ pasteboard: NSPasteboard) -> Data? {
        if let png = pasteboard.data(forType: .png) { return png }
        guard pasteboard.string(forType: .string) == nil,  // text wins over e.g. a rich text snapshot
            let image = NSImage(pasteboard: pasteboard), let tiff = image.tiffRepresentation,
            let bitmap = NSBitmapImageRep(data: tiff)
        else { return nil }
        return bitmap.representation(using: .png, properties: [:])
    }

    /// When the app is killed: saves the drawing without any alert (if that fails, to its recovery
    /// copy). Gives up after 3 s so a stuck page can never prevent quitting.
    func flushAutosave(completion: @escaping () -> Void) {
        let finish = {
            self.store.flush()
            completion()
        }
        guard ready, hasDocument, dirty else { return finish() }
        answerWithin(3, else: (), { done in self.writeDrawing { _ in done(()) } }, then: finish)
    }

    /// `title`: what failed, naming the note or file ("“Trip” can’t be opened"); `detail`: why,
    /// and what the user can do about it.
    func showError(_ title: String, _ detail: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = detail
        if window.isVisible {
            alert.beginSheetModal(for: window)
        } else {
            alert.runModal()
        }
    }

    // MARK: NSWindowDelegate

    /// The close button and ⌘W close the note and hide the window in one click, as Cursor does:
    /// the app stays in the Dock, and clicking it shows Home. At Home they just hide the window.
    /// A Settings or Setup check panel in the page closes first, the way a sheet keeps its window
    /// open (windowCloseTarget). Hidden by close(), not orderOut: the window is kept
    /// (isReleasedWhenClosed is false), and close() also leaves a full-screen Space properly.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if isBusy {
            return false
        }

        // false never beeps: performClose only beeps for a window without a close button
        switch windowCloseTarget(panelOpen: panelOpen, noteOpen: hasDocument) {
        case .panel:
            call("close_panel") { _ in }
        case .note:
            // Hidden only once closed: a failed save asks in a sheet, and its Cancel keeps the note
            closeNote { self.closeWindowOnceHomeShows() }
        case .window:
            // An open still reading its drawing, or a note the page's process ended with, would
            // show the window again with that note
            _ = switching.dropOpenBeingRead()
            forgetShownNote()
            endOpening()
            closeWindowOnceHomeShows()
        }
        return false
    }

    /// Closes the window once the page has painted Home (two animation frames after the calls
    /// sent before), so the Dock brings back no frame of the note. Later, never inside a sheet's
    /// completion. A page that hangs gets pageAnswerTimeout; one loading anew has nothing to paint.
    private func closeWindowOnceHomeShows() {
        let twoFrames = "await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
        answerWithin(Self.pageAnswerTimeout, else: ()) { done in
            guard self.ready else {
                return DispatchQueue.main.async { done(()) }
            }

            self.webView.callAsyncJavaScript(twoFrames, arguments: [:], in: nil, in: .page) { _ in done(()) }
        } then: { _ in
            self.closeWindowIfStillHome()
        }
    }

    private func closeWindowIfStillHome() {
        // The alert whose Don't Save closed the note may still be going away: once it is gone
        if window.attachedSheet != nil {
            // Already waiting: one observer only, or a stale one would close the window at Home
            // after every later sheet
            guard sheetEndObserver == nil else { return }

            sheetEndObserver = NotificationCenter.default.addObserver(
                forName: NSWindow.didEndSheetNotification, object: window, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, let observer = self.sheetEndObserver else { return }

                    NotificationCenter.default.removeObserver(observer)
                    self.sheetEndObserver = nil
                    self.closeWindowIfStillHome()
                }
            }
            return
        }

        // A note opened meanwhile: the window stays
        guard !hasDocument, !isSwitching, window.isVisible else { return }

        window.close()
    }

    /// Waits for the sheet up when the window was to close (closeWindowIfStillHome).
    private var sheetEndObserver: NSObjectProtocol?

    /// The page shows a Settings or Setup check panel that may be closed (its "panel" message).
    private var panelOpen = false

    // MARK: Navigation: keep the page local, open links in the browser, handle downloads

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
        -> WKNavigationActionPolicy
    {
        if navigationAction.shouldPerformDownload { return .download }
        guard let url = navigationAction.request.url else { return .cancel }
        let scheme = url.scheme?.lowercased() ?? ""
        if [SchemeHandler.scheme, "about", "blob", "data"].contains(scheme) { return .allow }
        // Embedded videos / websites inside the drawing (only work when online).
        if navigationAction.targetFrame?.isMainFrame == false { return .allow }
        if ["http", "https", "mailto"].contains(scheme) { NSWorkspace.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async
        -> WKNavigationResponsePolicy
    {
        navigationResponse.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The reloaded page has no Cancel for it, and new Sends would get busy until it ends
        aiRequest?.cancel()
        // The microphone goes off at once; nobody is left to answer
        voiceInput.discard()
        ready = false
        let isLoop = isCrashLoop(reopen, now: ProcessInfo.processInfo.systemUptime)
        reopen = .none

        // The new page starts empty: detach the note first, so that no save can write it over the
        // note. Changes that could not be saved come back from the recovery copy when the note is
        // opened again (once the page is ready).
        // ponytail: changes made since the last save (at most the 2 s autosave pause) are lost
        let shownNote = file
        if let file {
            if dirty { store.keepForRecovery(file) }
            // Again, on the note Invic reopened by itself: the page likely stops on this very
            // drawing, so it opens to Home
            if !isLoop {
                noteToReopen = file
                // The reloaded page shows this note's canvas until it is back, not Home
                openingNote = file.deletingLastPathComponent()
                // Already: an end before the reloaded page has it back counts too
                reopen = .loading
            }
            self.file = nil
            dirty = false
            updateTitle()
        }

        // Also when it stopped while that note was still loading (no note shown yet): neither the
        // reloaded page nor a relaunch brings the note back
        if isLoop {
            store.noteShown(nil)
            noteToReopen = nil
            openingNote = nil
        }

        // ponytail: a page that stops at Home itself reloads each time; nothing else can show it
        loadPage()
        if isLoop, let shownNote {
            showError(
                "“\(shownNote.deletingLastPathComponent().lastPathComponent)” keeps stopping the canvas",
                "The canvas stopped again just after Invic reopened this note, so Invic did not open it once "
                    + "more. Its drawing file has everything saved until then. To try again, open the note from the "
                    + "list.")
        }
    }

    /// The note Invic opened by itself, as the next end of the page's process sees it (isCrashLoop).
    private var reopen = NoteReopen.none

    /// The note that was open when the page's process ended.
    private var noteToReopen: URL?

    private func reopenAfterReload() {
        guard let note = noteToReopen else { return }

        // Another note being opened by now wins (its end ends `opening`); this one's recovery copy
        // waits for its next open
        noteToReopen = nil
        guard !isSwitching else { return }

        // No note is shown (the process ended with it), so nothing is saved first
        let name = note.deletingLastPathComponent().lastPathComponent
        open(note) { error in
            if let error { self.showError("“\(name)” could not be opened again", error.description) }
        }
    }

    /// Excalidraw's own "Export image" dialog saves through a download: ask where to put it.
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String)
        async -> URL?
    {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        show()
        guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
        try? FileManager.default.removeItem(at: url)  // the panel already asked about replacing it
        return url
    }

    // MARK: WKUIDelegate

    /// Links that open a new window (target=_blank) go to the default browser.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    /// <input type=file>: inserting images, importing libraries.
    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        guard await panel.beginSheetModal(for: window) == .OK else { return nil }
        return panel.urls
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        let alert = NSAlert()
        alert.messageText = message
        _ = await alert.beginSheetModal(for: window)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async
        -> Bool
    {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        return await alert.beginSheetModal(for: window) == .alertFirstButtonReturn
    }
}

/// The page's web view. It never moves the window itself (the drag area does that).
///
/// While the canvas has the keyboard it passes the Edit menu's actions on to its container
/// (the canvas does them); while a text field in the page has it, WebKit does them as usual.
final class CanvasWebView: WKWebView {
    override var mouseDownCanMoveWindow: Bool { false }

    /// The page sees key equivalents before the menu bar; a few menu shortcuts go to the menu
    /// first (menuFirstShortcuts).
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let key = event.charactersIgnoringModifiers ?? ""
        let isMenuFirst = goesToMenuFirst(key: key, modifiers: event.modifierFlags)
        if isMenuFirst, NSApp.mainMenu?.performKeyEquivalent(with: event) == true {
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    var textEditing = false
    private var standardAction: Selector?

    static let editActions: Set<Selector> = [
        Selector(("undo:")), Selector(("redo:")), #selector(NSText.cut(_:)), #selector(NSText.copy(_:)),
        #selector(NSText.paste(_:)), #selector(NSText.selectAll(_:)),
    ]

    override func responds(to selector: Selector!) -> Bool {
        if let selector, Self.editActions.contains(selector), !textEditing, standardAction != selector { return false }
        return super.responds(to: selector)
    }

    /// Runs WebKit's own version of an Edit menu action (text editing).
    func performStandard(_ action: Selector, sender: Any?) {
        standardAction = action
        defer { standardAction = nil }
        if super.responds(to: action) {
            NSApp.sendAction(action, to: self, from: sender)
        } else if action == Selector(("undo:")) {
            undoManager?.undo()
        } else if action == Selector(("redo:")) {
            undoManager?.redo()
        }
    }
}

/// The note Invic opened by itself (at launch, or after the page's process ended), for isCrashLoop.
enum NoteReopen: Equatable {
    /// None, or the user opened another note since.
    case none
    case loading
    /// Loaded at this ProcessInfo.systemUptime (a clock the Mac's time setting does not move).
    case loaded(at: TimeInterval)
}

/// How long after the note Invic opened by itself loaded an end of the page's process still counts
/// as caused by it.
let crashLoopWindow: TimeInterval = 10

/// The page's process ending while the note Invic opened by itself loads, or within
/// crashLoopWindow after it loaded: it likely ends on that drawing, so opening it again would
/// loop. Ends at Home or on a note the user opened are not.
func isCrashLoop(_ reopen: NoteReopen, now: TimeInterval) -> Bool {
    switch reopen {
    case .none:
        return false
    case .loading:
        return true
    case .loaded(let loadedAt):
        return now - loadedAt < crashLoopWindow
    }
}

/// load_scene_json's params as JSON text.
func loadSceneParams(_ scene: String, dirty: Bool) -> String {
    (["json": .string(scene), "dirty": .bool(dirty)] as JSON).text
}

/// What opening a note in place of the one shown does (CanvasController.open), for openInPlace.
struct NoteOpenSteps {
    /// Reads the next drawing, as load_scene_json's params; nil: a newer open, Close or Quit
    /// overtook the read.
    var read: (@escaping (Result<String, BridgeError>?) -> Void) -> Void
    /// Saves the note shown; false: its save failed and the user chose Cancel, keeping it.
    var saveShown: (@escaping (Bool) -> Void) -> Void
    /// Writes a new note's blank drawing; what went wrong, if anything.
    var writeBlank: (String) -> BridgeError?
    /// Puts the read drawing (its params) in the page in place of the note shown.
    var load: (String, @escaping (BridgeError?) -> Void) -> Void
}

/// Reads the next drawing first, then saves the note shown, once, then loads. Saved after the read,
/// so edits made during the read are in it, and a failed save asks its question once (Don't Save
/// leaves the note edited: a second save would ask again). A new note (`blankScene`) saves first,
/// so that Cancel leaves nothing behind, then writes its blank drawing and reads that. `completion`:
/// nil when opened, cancelled or overtaken, the error otherwise.
func openInPlace(
    writingFirst blankScene: String?, _ steps: NoteOpenSteps, completion: @escaping (BridgeError?) -> Void
) {
    guard let blankScene else {
        return steps.read { read in
            switch read {
            case nil:
                completion(nil)
            case .failure(let error)?:
                completion(error)
            case .success(let params)?:
                steps.saveShown { ok in
                    guard ok else { return completion(nil) }

                    steps.load(params, completion)
                }
            }
        }
    }

    steps.saveShown { ok in
        guard ok else { return completion(nil) }

        if let error = steps.writeBlank(blankScene) {
            return completion(error)
        }

        steps.read { read in
            switch read {
            case nil:
                completion(nil)
            case .failure(let error)?:
                completion(error)
            case .success(let params)?:
                steps.load(params, completion)
            }
        }
    }
}

/// The note switch running in the window (CanvasController.open and closeNote): one at a time,
/// except that an open still reading the next drawing (off the main thread) gives way to a newer
/// open, to Close and to Quit.
struct NoteSwitch {
    /// A note is being opened or closed.
    private(set) var isSwitching = false
    /// The open running is reading the next drawing; the note shown is still the page's.
    var isReadingDrawing = false
    /// Counts the opens started; one whose number is no longer the last was overtaken.
    private var opensStarted = 0

    /// Starts an open and gives its number, overtaking one still reading its drawing. nil while
    /// another switch is past its read.
    mutating func startOpen() -> Int? {
        guard dropOpenBeingRead() else { return nil }

        opensStarted += 1
        isSwitching = true
        return opensStarted
    }

    /// Starts closing the note, overtaking an open still reading its drawing. false while another
    /// switch is past its read.
    mutating func startClose() -> Bool {
        guard dropOpenBeingRead() else { return false }

        isSwitching = true
        return true
    }

    /// An open still reading its drawing is dropped: its number is no longer the last. false while a
    /// switch is past its read (nothing else may start then).
    mutating func dropOpenBeingRead() -> Bool {
        guard isSwitching else { return true }
        guard isReadingDrawing else { return false }

        opensStarted += 1
        isSwitching = false
        isReadingDrawing = false
        return true
    }

    /// `open` is still the last one started: not overtaken.
    func isCurrent(_ open: Int) -> Bool {
        open == opensStarted
    }

    mutating func end() {
        isSwitching = false
        isReadingDrawing = false
    }
}

/// What ⌘W and the window's close button close.
enum WindowCloseTarget {
    case panel
    case note
    case window
}

/// The page's Settings or Setup check panel first, then the note (it closes and the window
/// hides), at Home the window (it hides; the app stays in the Dock).
/// `panelOpen`: the page's last "panel" message, so the decision never waits for a page that
/// hangs.
func windowCloseTarget(panelOpen: Bool, noteOpen: Bool) -> WindowCloseTarget {
    if panelOpen {
        return .panel
    }

    return noteOpen ? .note : .window
}

/// Menu shortcuts the page would otherwise take for its own: Excalidraw opens its search on ⌃⌘F
/// (it reads ⌘F with any extra key) and saves a file on ⌃⌘S; ⌘N, ⌘O, ⌘, and ⌘J stay the app's
/// while a text field in the page has the keyboard. Text editing shortcuts (⌘Z, ⌘C, ⌘A…) are not
/// here: the page does those.
let menuFirstShortcuts: [(key: String, modifiers: NSEvent.ModifierFlags)] = [
    ("f", [.control, .command]),
    ("s", [.control, .command]),
    ("n", .command),
    ("o", .command),
    (",", .command),
    ("j", .command),
]

/// Whether a key equivalent goes to the menu bar before the page. `key`: the event's
/// charactersIgnoringModifiers, upper case with Caps Lock on; Shift counts in the modifiers, and
/// none of these shortcuts has it.
func goesToMenuFirst(key: String, modifiers: NSEvent.ModifierFlags) -> Bool {
    let pressed = modifiers.intersection([.command, .control, .option, .shift])
    return menuFirstShortcuts.contains { $0.key == key.lowercased() && $0.modifiers == pressed }
}

/// Holds the web view and the title bar drag area, and does the Edit menu's actions for the
/// canvas (they reach it when the web view passes them on, see CanvasWebView).
final class CanvasContainerView: NSView, NSMenuItemValidation {
    weak var controller: CanvasController?

    @objc func undo(_ sender: Any?) { controller?.edit("undo", fallback: #selector(undo(_:)), sender: sender) }
    @objc func redo(_ sender: Any?) { controller?.edit("redo", fallback: #selector(redo(_:)), sender: sender) }
    @objc func cut(_ sender: Any?) { controller?.edit("cut", fallback: #selector(NSText.cut(_:)), sender: sender) }
    @objc func copy(_ sender: Any?) { controller?.edit("copy", fallback: #selector(NSText.copy(_:)), sender: sender) }
    @objc func paste(_ sender: Any?) { controller?.edit("paste", fallback: #selector(NSText.paste(_:)), sender: sender) }
    @objc override func selectAll(_ sender: Any?) {
        controller?.edit("selectAll", fallback: #selector(NSText.selectAll(_:)), sender: sender)
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        controller?.validateEdit(menuItem) ?? false
    }
}

/// Covers the title bar row. Clicks on the page's buttons there (the "holes" the page reports)
/// go through to the page; anywhere else drags the window, and a double-click zooms or
/// minimises it as set in System Settings.
private final class TitlebarDragArea: NSView {
    var holes: [NSRect] = []

    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let local = convert(point, from: superview)
        guard bounds.contains(local), !holes.contains(where: { $0.contains(local) }) else { return nil }
        return self
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        if event.clickCount == 2 {
            switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
            case "Minimize": window.performMiniaturize(nil)
            case "None": break
            default: window.performZoom(nil)
            }
        } else {
            window.performDrag(with: event)
        }
    }
}

/// A menu item that runs a closure.
final class ClosureMenuItem: NSMenuItem {
    private let run: () -> Void

    init(title: String, run: @escaping () -> Void) {
        self.run = run
        super.init(title: title, action: #selector(perform(_:)), keyEquivalent: "")
        target = self
    }

    required init(coder: NSCoder) { fatalError("init(coder:) is not used") }

    @objc private func perform(_ sender: Any?) { run() }
}

/// "dark" or "light", as the page names a look (high-contrast looks included).
func pageTheme(of appearance: NSAppearance) -> String {
    appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "dark" : "light"
}

/// The window's look for a theme preference: nil under System, which leaves it to the Mac.
func windowAppearanceName(forThemePreference preference: String) -> NSAppearance.Name? {
    switch preference {
    case "dark": .darkAqua
    case "light": .aqua
    default: nil
    }
}

extension NSColor {
    /// The page's color/bg/window (Figma tokens): white, #1E1E20 in dark.
    static let pageWindow = NSColor(name: nil) { appearance in
        let dark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        return dark ? NSColor(srgbRed: 0x1E / 255, green: 0x1E / 255, blue: 0x20 / 255, alpha: 1) : .white
    }

    /// "#rrggbb" -> colour (sRGB).
    convenience init?(hex: String) {
        var text = hex.trimmingCharacters(in: .whitespaces)
        if text.hasPrefix("#") { text.removeFirst() }
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
        self.init(
            srgbRed: CGFloat((value >> 16) & 0xff) / 255, green: CGFloat((value >> 8) & 0xff) / 255,
            blue: CGFloat(value & 0xff) / 255, alpha: 1)
    }
}

/// Whether answerWithin has answered (a class: its closures share it).
private final class Once {
    var done = false
}

/// Passes on `work`'s answer, or `late` once `seconds` pass without one: whichever comes first.
/// The other is dropped whenever it comes, so a page that hangs (or answers too late) can never
/// hold a save, closing or quitting up.
func answerWithin<Answer>(
    _ seconds: TimeInterval, else late: Answer, _ work: (@escaping (Answer) -> Void) -> Void,
    then completion: @escaping (Answer) -> Void
) {
    let once = Once()
    let answer = { (value: Answer) in
        guard !once.done else { return }

        once.done = true
        completion(value)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { answer(late) }
    work(answer)
}
#endif
