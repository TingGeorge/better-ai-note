#if os(macOS)
import BridgeCore
import CryptoKit
import Foundation

/// App state kept in ~/Library/Application Support/Invic/:
/// - recent notes (folders), theme, the other settings (not the speech-to-text key: Keychain.swift)
///   and library;
/// - the drawings open in this session, and a recovery copy (autosave/<hash>.excalidraw) of one
///   whose own file could not be saved (its folder gone, a full disk). The drawing is saved to
///   its file within seconds of each change, so the copy is written only when that fails, and
///   used only if the app was then killed; the next good save, a close or a quit discards it.
@MainActor
final class Store {
    private struct OpenFile: Codable {
        var file: String
        var dirty: Bool
    }

    private struct State: Codable {
        var open: [OpenFile]?
        var theme: String?
        // Settings; nil: the default
        var model: String?
        var claudeCodePath: String?
        var sttBaseURL: String?
        var sttModel: String?
        // Before note folders, `recent` held drawing files; it is no longer read (they are dropped)
        var notes: [RecentNote]? = []
        /// The note folder shown when Invic last quit; nil: Home
        var lastOpenNote: String?
        // Before several windows: the one drawing that was open.
        var currentFile: String?
        var dirty: Bool?
    }

    let directory = AppPaths.supportDirectory
    /// The drawings open in this session (and closed ones whose recovery copy is kept, see
    /// documentClosed) and whether each has a recovery copy newer than its file.
    private var open: [(url: URL, dirty: Bool)] = []
    /// "light" / "dark", or nil to follow the system.
    private var theme: String?
    /// The Settings panel's values, except the theme and the speech-to-text key.
    private(set) var settings = Settings()
    /// Note folders, most recently opened first. May include folders that are gone.
    private(set) var recentNotes: [RecentNote] = []
    /// Drawings with changes their file does not have, kept in their recovery copy (the app was
    /// killed, the page's process ended, or Don't Save after a failed save); restored at their
    /// next open.
    private(set) var recoverableFiles: [URL] = []
    private var library: String?
    private let io = DispatchQueue(label: "store-io")

    private var libraryURL: URL { directory.appendingPathComponent("library.json") }
    private var stateURL: URL { directory.appendingPathComponent("state.json") }
    /// Where the recovery copy of the one drawing lived before several windows.
    private var legacyAutosaveURL: URL { directory.appendingPathComponent("autosave.excalidraw") }

    init() {
        try? AppPaths.ensureSupportDirectory()
        guard let data = try? Data(contentsOf: stateURL), let state = try? JSONDecoder().decode(State.self, from: data)
        else { return }
        theme = state.theme
        // A model name edited into the file by hand would make every AI request fail
        let model = state.model.flatMap { aiModels.contains($0) ? $0 : nil }
        settings = Settings(
            model: model ?? settings.model, claudeCodePath: state.claudeCodePath,
            sttBaseURL: state.sttBaseURL ?? settings.sttBaseURL, sttModel: state.sttModel ?? settings.sttModel)
        recentNotes = state.notes ?? []
        lastOpenNote = state.lastOpenNote
        var killed = (state.open ?? []).filter(\.dirty).map { URL(fileURLWithPath: $0.file) }
        if state.open == nil, state.dirty == true, let path = state.currentFile {
            let url = URL(fileURLWithPath: path)
            try? FileManager.default.createDirectory(
                at: autosaveURL(for: url).deletingLastPathComponent(), withIntermediateDirectories: true)
            try? FileManager.default.moveItem(at: legacyAutosaveURL, to: autosaveURL(for: url))
            killed = [url]
        }
        recoverableFiles = killed.filter { Self.validJSON(at: autosaveURL(for: $0)) != nil }
        // Until each is opened again, they stay recoverable.
        open = recoverableFiles.map { ($0, true) }
    }

    private func key(_ url: URL) -> String { url.standardizedFileURL.path }

    private func autosaveURL(for url: URL) -> URL {
        let digest = SHA256.hash(data: Data(key(url).utf8))
        let name = digest.map { String(format: "%02x", $0) }.joined().prefix(32)
        return directory.appendingPathComponent("autosave/\(name).excalidraw")
    }

    private func isRecoverable(_ url: URL) -> Bool { recoverableFiles.contains { key($0) == key(url) } }

    /// The drawing to restore when `url` is opened, if its recovery copy has changes its file does
    /// not have (see recoverableFiles).
    func recoveredScene(for url: URL) -> String? {
        guard isRecoverable(url) else { return nil }
        return Self.validJSON(at: autosaveURL(for: url))
    }

    func documentOpened(_ url: URL, dirty: Bool) {
        recoverableFiles.removeAll { key($0) == key(url) }
        open.removeAll { key($0.url) == key(url) }
        open.append((url, dirty))
        persistState()
    }

    /// The drawing was closed: saved, or Don't Save after a failed save. A recovery copy that
    /// failed save left is the only copy of those changes: it stays, and they come back the next
    /// time the note is opened (also after a relaunch). Otherwise the copy goes.
    func documentClosed(_ url: URL) {
        if keepsRecoveryCopy(url) {
            keepForRecovery(url)
            return
        }

        open.removeAll { key($0.url) == key(url) }
        persistState()
        discardAutosave(for: url)
    }

    /// Whether closing `url` now keeps its recovery copy (documentClosed): a failed save wrote one
    /// that is readable, so Don't Save can promise the changes come back.
    func keepsRecoveryCopy(_ url: URL) -> Bool {
        flush()
        let hasUnsavedCopy = open.contains { key($0.url) == key(url) && $0.dirty }
        return hasUnsavedCopy && Self.validJSON(at: autosaveURL(for: url)) != nil
    }

    private func discardAutosave(for url: URL) {
        let file = autosaveURL(for: url)
        io.async { try? FileManager.default.removeItem(at: file) }
    }

    /// The drawing was written to its file: its recovery copy, if a failed save left one, goes.
    /// Nothing is written when there was none (the usual case, at every autosave).
    func drawingSaved(_ url: URL) {
        guard let i = open.firstIndex(where: { key($0.url) == key(url) }), open[i].dirty else { return }

        open[i].dirty = false
        persistState()
        discardAutosave(for: url)
    }

    /// The note folder the window shows (nil: Home), so a relaunch can show it again
    /// (noteToReopenAtLaunch).
    private(set) var lastOpenNote: String?

    func noteShown(_ folder: URL?) {
        let path = folder.map(noteKey)
        guard path != lastOpenNote else { return }

        lastOpenNote = path
        persistState()
    }

    /// The note shown at the last quit, forgotten on disk too before this returns: a launch that
    /// fails on it, hangs there or ends the page's process on it does not try it again. Loading it
    /// remembers it again (noteShown).
    func takeLastOpenNote() -> String? {
        let taken = lastOpenNote
        noteShown(nil)
        flush()
        return taken
    }

    func noteOpened(_ folder: URL) {
        recentNotes = ExcalidrawApp.recentNotes(recentNotes, adding: folder, at: Date())
        persistState()
    }

    /// The folder was not found: drop its row only. Its drawing's recovery copy stays (an
    /// unplugged disk is not a deleted note).
    func removeRecent(_ folder: URL) {
        recentNotes.removeAll { $0.path == noteKey(folder) }
        persistState()
    }

    /// The page lost the drawing (its web process ended) before it was saved, or it was closed
    /// with Don't Save: its recovery copy is what gets the changes back, as after a kill. false
    /// when there is no usable copy.
    @discardableResult
    func keepForRecovery(_ url: URL) -> Bool {
        flush()
        guard Self.validJSON(at: autosaveURL(for: url)) != nil else { return false }

        if !isRecoverable(url) { recoverableFiles.append(url) }
        persistState()
        return true
    }

    /// The drawing was moved (into a new note folder): its pending recovery copy goes with it.
    func recoveryMoved(from old: URL, to url: URL) {
        guard isRecoverable(old) else { return }

        let from = autosaveURL(for: old)
        let to = autosaveURL(for: url)
        io.sync {
            do {
                try FileManager.default.moveItem(at: from, to: to)
            } catch {
                NSLog("Invic: could not move the recovery copy of \(old.path) to \(url.path): \(error)")
            }
        }
        recoverableFiles = recoverableFiles.map { key($0) == key(old) ? url : $0 }
        open = open.map { key($0.url) == key(old) ? (url, $0.dirty) : $0 }
        persistState()
    }

    /// File > Open Recent > Clear Menu. The open note stays: it is always in the list.
    func clearRecent(keeping openNote: URL?) {
        let kept = openNote.map(noteKey)
        recentNotes = recentNotes.filter { $0.path == kept }
        persistState()
    }

    /// "system", "light" or "dark" (Settings, the View menu, Excalidraw's own menu).
    var themePreference: String { theme ?? "system" }

    func setThemePreference(_ value: String) {
        let theme = value == "light" || value == "dark" ? value : nil
        guard theme != self.theme else { return }
        self.theme = theme
        persistState()
    }

    func setSettings(_ value: Settings) {
        guard value != settings else { return }
        settings = value
        persistState()
    }

    /// The drawing could not be saved to its file: keep it here until it is, so a crash cannot
    /// lose it.
    func saveAutosave(scene: String, for url: URL) {
        guard let i = open.firstIndex(where: { key($0.url) == key(url) }) else { return }
        let file = autosaveURL(for: url)
        io.async {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? Data(scene.utf8).write(to: file, options: .atomic)
        }
        if !open[i].dirty {
            open[i].dirty = true
            persistState()
        }
    }

    func saveLibrary(_ items: String) {
        guard items != library else { return }
        library = items
        let url = libraryURL
        io.async { try? Data(items.utf8).write(to: url, options: .atomic) }
    }

    /// Wait for pending writes (before quitting).
    func flush() {
        io.sync {}
    }

    /// Startup data for the page: set before it runs (CanvasController.loadPage), and served at
    /// GET excalidraw://app/__native__/session. The page starts empty; drawings are loaded when
    /// the user opens a note. `shellState` is what set_shell_state sends (see
    /// CanvasController.swift). No library: it is read apart (libraryJSON), after the first paint.
    func sessionJSON(shellState: JSON) -> Data {
        let themeJSON = JSON.string(themePreference).text
        let session = "{\"scene\":null,\"theme\":\(themeJSON),\"dirty\":false,\"shellState\":\(shellState.text)}"
        return Data(session.utf8)
    }

    /// The library's items, a JSON array, or null when there is none
    /// (GET excalidraw://app/__native__/library).
    func libraryJSON() -> Data {
        flush()
        return Data((library ?? Self.validJSON(at: libraryURL) ?? "null").utf8)
    }

    private func persistState() {
        let state = State(
            open: open.map { OpenFile(file: $0.url.path, dirty: $0.dirty) }, theme: theme,
            model: settings.model, claudeCodePath: settings.claudeCodePath, sttBaseURL: settings.sttBaseURL,
            sttModel: settings.sttModel, notes: recentNotes, lastOpenNote: lastOpenNote)
        guard let data = try? JSONEncoder().encode(state) else { return }
        let url = stateURL
        io.async { try? data.write(to: url, options: .atomic) }
    }

    private static func validJSON(at url: URL) -> String? {
        guard let data = try? Data(contentsOf: url), (try? JSONSerialization.jsonObject(with: data)) != nil else {
            return nil
        }
        return String(decoding: data, as: UTF8.self)
    }
}
#endif
