#if os(macOS)
import AppKit
import BridgeCore
import UniformTypeIdentifiers

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, NSMenuDelegate {
    private let store = Store()
    /// The app's one window: Home, or one note. Made at launch, kept until quitting.
    private var canvas: CanvasController?
    private var settings: SettingsWindowController?
    private var bridge: AppBridge?
    /// The local AI server; the window sends its AI requests to it.
    private let server = ServerProcess()
    /// Opened (Finder, `open`) before the window existed.
    private var pendingURL: URL?
    private var sigterm: DispatchSourceSignal?
    /// File > Open Recent, filled each time it opens (menuNeedsUpdate).
    private let openRecentMenu = NSMenu(title: "Open Recent")

    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = buildMainMenu()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let canvas = CanvasController(store: store, server: server)
        canvas.onNewNote = { [weak self] in self?.createNote() }
        canvas.onOpenNote = { [weak self] in self?.chooseNote() }
        canvas.onOpenRecentNote = { [weak self] folder in
            guard self?.canvas?.isBusy == false else { return }

            self?.openNote(folder)
        }
        canvas.onThemePreference = { [weak self] theme in
            self?.store.setThemePreference(theme)
            self?.settings?.select(theme: theme)
        }
        self.canvas = canvas

        let bridge = AppBridge(canvas: { [weak self] in self?.canvas })
        do {
            try bridge.start()
            self.bridge = bridge
        } catch {
            NSLog("Invic: AI agent bridge not available: \(error)")
        }

        // The status bar shows whether Claude Code was found
        server.onClaudeLookup = { [weak self] in self?.canvas?.pushShellState() }
        server.start()

        // Home first; launched by opening a note (Finder, `open`), that note replaces it
        canvas.show()
        if let pendingURL { openNote(pendingURL) }
        pendingURL = nil

        // `kill` / `killall Invic`: keep unsaved changes as a recovery copy and exit without
        // questions. They come back the next time the note is opened.
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { [weak self] in self?.terminateForSignal() }
        source.resume()
        sigterm = source
    }

    private func terminateForSignal() {
        let finish = {
            self.bridge?.stop()
            self.store.flush()
            exit(0)
        }
        guard let canvas else { return finish() }

        canvas.flushAutosave(completion: finish)
    }

    /// Note folders and drawings opened from Finder, the Dock's recent items or `open`.
    // ponytail: one window shows one note, so only the first is opened; the rest are ignored
    // without a word
    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first else { return }

        if canvas == nil {
            pendingURL = url
            return
        }

        openNote(url)
    }

    /// New note: the system save panel picks the name and the place first, so the note's memory
    /// has its folder from the first AI request; then the folder is made and opened.
    func createNote() {
        guard let canvas, !canvas.isBusy else { return }

        let panel = NSSavePanel()
        panel.title = "New Note"
        panel.message = "A note is a folder on your Mac. Choose its name and where to keep it."
        panel.prompt = "Create"
        panel.nameFieldLabel = "Note name:"
        panel.nameFieldStringValue = "Untitled note"
        panel.canCreateDirectories = true
        canvas.show()
        panel.beginSheetModal(for: canvas.window) { response in
            guard response == .OK, let folder = panel.url else { return }

            self.makeNoteFolder(folder)
        }
    }

    private func makeNoteFolder(_ folder: URL) {
        // The panel may have asked "Replace?": nothing is ever deleted. An existing note folder
        // (or an empty folder) is opened as it is; anything else needs another name.
        var isFolder: ObjCBool = false
        if FileManager.default.fileExists(atPath: folder.path, isDirectory: &isFolder) {
            let names = isFolder.boolValue ? (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) : nil
            let isNote = names.map { noteCanvas(in: folder, fileNames: $0) != .notANote } ?? false
            guard isNote else {
                let kind = isFolder.boolValue ? "A folder that is not a note" : "A file"
                return showError(
                    BridgeError("\(kind) named “\(folder.lastPathComponent)” is already there. Choose another name."))
            }

            return openNoteFolder(folder)
        }

        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        } catch {
            return showError(BridgeError("Could not create the folder \(folder.path): \(error.localizedDescription)"))
        }

        // Opening asks about unsaved changes in the open note only now; after Cancel there, the
        // new (empty) note is still in the recent list
        store.noteOpened(folder)
        canvas?.pushShellState()
        openNoteFolder(folder)
    }

    /// Open: the system open panel, for a note folder (or the drawing in one).
    func chooseNote() {
        guard let canvas, !canvas.isBusy else { return }

        let panel = NSOpenPanel()
        panel.message = "Choose a note folder."
        panel.prompt = "Open"
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.excalidrawScene]
        panel.allowsMultipleSelection = false
        canvas.show()
        panel.beginSheetModal(for: canvas.window) { response in
            guard response == .OK, let url = panel.url else { return }

            self.openNote(url)
        }
    }

    /// Opens a note folder, or the note a drawing belongs to (open panel, recent notes, Finder).
    private func openNote(_ url: URL) {
        guard FileManager.default.fileExists(atPath: url.path) else {
            store.removeRecent(url)
            canvas?.pushShellState()
            let place = (url.deletingLastPathComponent().path as NSString).abbreviatingWithTildeInPath
            return showError(BridgeError("“\(url.lastPathComponent)” is no longer in \(place)."))
        }

        let isFolder = (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true
        if isFolder {
            return openNoteFolder(url)
        }

        guard url.pathExtension.lowercased() == "excalidraw" else {
            let problem = "Invic opens note folders and .excalidraw drawings, not “\(url.lastPathComponent)”."
            return showError(BridgeError(problem))
        }

        let parent = url.deletingLastPathComponent()
        let siblings: [String]
        do {
            siblings = try FileManager.default.contentsOfDirectory(atPath: parent.path)
        } catch {
            return showError(BridgeError("Could not read the folder \(parent.path): \(error.localizedDescription)"))
        }

        switch noteFor(drawing: url, siblingNames: siblings) {
        case .note(let folder):
            openNoteFolder(folder)
        case .otherDrawing(let name):
            showError(
                BridgeError(
                    "“\(url.lastPathComponent)” is not a note of its own: “\(parent.lastPathComponent)” is a note "
                        + "and its drawing is “\(name)”. Open the folder to open that note."))
        case .unclearNote:
            showError(
                BridgeError(
                    "“\(parent.lastPathComponent)” holds the AI’s memory of a note but several drawings, none named "
                        + "“\(parent.lastPathComponent).excalidraw”. "
                        + "Rename the note’s drawing to that, then open the folder."))
        case .loose:
            offerNoteFolder(for: url)
        }
    }

    private func openNoteFolder(_ folder: URL) {
        let names: [String]
        do {
            names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        } catch {
            return showError(BridgeError("Could not read the folder \(folder.path): \(error.localizedDescription)"))
        }

        let name = folder.lastPathComponent
        switch noteCanvas(in: folder, fileNames: names) {
        case .existing(let file):
            openCanvas(file, writingFirst: nil)
        case .missing(let blank):
            // Written by the window only after the unsaved-changes question
            openCanvas(blank, writingFirst: CanvasController.emptyScene)
        case .notDownloaded(let drawing):
            showError(
                BridgeError(
                    "“\(drawing)” is in iCloud and not downloaded to this Mac yet. Download it in Finder, then open "
                        + "the note again."))
        case .notANote:
            showError(
                BridgeError(
                    "“\(name)” is not a note folder. A note folder holds one drawing, “\(name).excalidraw”, and the "
                        + "AI’s memory of it; this one holds other files. For a new note, choose an empty folder."))
        }
    }

    private func openCanvas(_ file: URL, writingFirst blankScene: String?) {
        canvas?.open(file, writingFirst: blankScene) { error in
            if let error { self.showError(error) }
        }
    }

    /// A drawing that is not in a note folder: offer to move it into a new folder next to it
    /// (foo.excalidraw -> foo/foo.excalidraw), so the note's memory gets a folder of its own.
    private func offerNoteFolder(for file: URL) {
        guard let canvas else { return }

        let name = file.deletingPathExtension().lastPathComponent
        let folder = file.deletingLastPathComponent().appendingPathComponent(name, isDirectory: true)
        let moved = folder.appendingPathComponent(file.lastPathComponent)
        let alert = NSAlert()
        alert.messageText = "“\(file.lastPathComponent)” is not in a note folder"
        alert.informativeText =
            "Each note is a folder holding its drawing and the AI’s memory of it. "
            + "Invic can move this drawing into a new folder “\(name)” next to it and open it as a note."
        alert.addButton(withTitle: "Move into New Folder")
        alert.addButton(withTitle: "Cancel")
        canvas.show()
        alert.beginSheetModal(for: canvas.window) { response in
            guard response == .alertFirstButtonReturn else { return }

            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
                try FileManager.default.moveItem(at: file, to: moved)
            } catch {
                return self.showError(
                    BridgeError("Could not move \(file.path) into \(folder.path): \(error.localizedDescription)"))
            }

            self.store.recoveryMoved(from: file, to: moved)
            self.openNoteFolder(folder)
        }
    }

    private func showError(_ error: BridgeError) {
        canvas?.showError(error)
    }

    /// File > Open Recent: the same notes as Home's list.
    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu === openRecentMenu else { return }

        menu.removeAllItems()
        for note in store.recentNotes where FileManager.default.fileExists(atPath: note.path) {
            let folder = URL(fileURLWithPath: note.path, isDirectory: true)
            let item = ClosureMenuItem(title: folder.lastPathComponent) { [weak self] in
                guard self?.canvas?.isBusy == false else { return }

                self?.openNote(folder)
            }
            item.toolTip = note.path
            menu.addItem(item)
        }
        menu.addItem(.separator())
        menu.addItem(
            ClosureMenuItem(title: "Clear Menu") { [weak self] in
                self?.store.clearRecent(keeping: self?.canvas?.file?.deletingLastPathComponent())
                NSDocumentController.shared.clearRecentDocuments(nil)
                self?.canvas?.pushShellState()
            })
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Clicking the Dock icon with the window hidden.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { canvas?.show() }
        return true
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    /// Quit: ask about unsaved changes in the open note; Cancel stops quitting.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let canvas, let file = canvas.file else { return .terminateNow }

        // Mid-switch the note is about to change: quit again once it has
        if canvas.isSwitching {
            return .terminateCancel
        }

        if !canvas.dirty {
            store.documentClosed(file)
            store.flush()
            return .terminateNow
        }

        canvas.confirmClosing { ok in
            guard ok else { return NSApp.reply(toApplicationShouldTerminate: false) }

            // Saved or discarded on purpose: no recovery copy
            if let file = canvas.file { self.store.documentClosed(file) }
            self.store.flush()
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        server.stop()
        bridge?.stop()
        store.flush()
    }

    // MARK: Menu actions

    @objc func newDocument(_ sender: Any?) { createNote() }
    @objc func openDocument(_ sender: Any?) { chooseNote() }
    @objc func saveDocument(_ sender: Any?) { canvas?.save() }
    @objc func exportImage(_ sender: Any?) { canvas?.openExportDialog() }
    @objc func zoomIn(_ sender: Any?) { canvas?.view("zoomIn") }
    @objc func zoomOut(_ sender: Any?) { canvas?.view("zoomOut") }
    @objc func actualSize(_ sender: Any?) { canvas?.view("actualSize") }
    @objc func zoomToFit(_ sender: Any?) { canvas?.view("zoomToFit") }
    @objc func toggleDarkMode(_ sender: Any?) { canvas?.view("toggleTheme") }
    @objc func toggleLibrary(_ sender: Any?) { canvas?.view("toggleLibrary") }

    @objc func showSettings(_ sender: Any?) {
        if settings == nil {
            settings = SettingsWindowController(
                onTheme: { [weak self] theme in
                    guard let self else { return }
                    self.store.setThemePreference(theme)
                    self.canvas?.setThemePreference(theme)
                },
                onAgentSetup: { [weak self] in self?.showAgentSetup(nil) })
        }
        settings?.show(theme: store.themePreference)
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(toggleDarkMode(_:)):
            menuItem.state = canvas?.window.appearance?.name == .darkAqua ? .on : .off
            return canvas?.hasDocument == true
        case #selector(newDocument(_:)), #selector(openDocument(_:)):
            return canvas?.isBusy == false
        case #selector(saveDocument(_:)):
            return canvas?.hasDocument == true && canvas?.isBusy == false
        case #selector(exportImage(_:)),
            #selector(zoomIn(_:)), #selector(zoomOut(_:)), #selector(actualSize(_:)), #selector(zoomToFit(_:)),
            #selector(toggleLibrary(_:)):
            return canvas?.hasDocument == true
        default:
            return true
        }
    }

    @objc func openHelp(_ sender: Any?) {
        NSWorkspace.shared.open(URL(string: "https://github.com/TingGeorge/excalidraw-mac/#readme")!)
    }

    /// Help > Acknowledgements: the licenses of everything the app includes (bundled with it).
    @objc func showAcknowledgements(_ sender: Any?) {
        guard let url = Bundle.main.url(forResource: "THIRD_PARTY_NOTICES", withExtension: "txt") else { return }
        NSWorkspace.shared.open(url)
    }

    /// Shows how to connect Claude Code (or any MCP client) to this app.
    @objc func showAgentSetup(_ sender: Any?) {
        let server = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/excalidraw-mcp").path
        let claudeCommand = "claude mcp add invic --scope user -- \(shellQuote(server))"
        let jsonConfig = """
            {
              "mcpServers": {
                "invic": { "command": \(JSON.string(server).text) }
              }
            }
            """

        let alert = NSAlert()
        alert.messageText = "Connect an AI agent (MCP)"
        alert.informativeText = "This app includes an MCP server, so agents such as Claude Code can draw in the file you have open: read the canvas, add shapes and Mermaid diagrams, edit, and look at the result. Agents can't save or open files; you save with ⌘S.\n\nClaude Code: run this command once in Terminal. Other MCP clients (Claude Desktop, Cursor…): add the JSON to their MCP settings."
        let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 520, height: 150))
        text.string = "\(claudeCommand)\n\n\(jsonConfig)"
        text.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        text.isEditable = false
        text.isSelectable = true
        text.textContainerInset = NSSize(width: 6, height: 6)
        let scroll = NSScrollView(frame: text.frame)
        scroll.documentView = text
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        alert.accessoryView = scroll
        alert.addButton(withTitle: "Copy Claude Code Command")
        alert.addButton(withTitle: "Copy JSON")
        alert.addButton(withTitle: "Done")

        let copy = { (s: String) in
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(s, forType: .string)
        }
        switch alert.runModal() {
        case .alertFirstButtonReturn: copy(claudeCommand)
        case .alertSecondButtonReturn: copy(jsonConfig)
        default: break
        }
    }

    private func shellQuote(_ s: String) -> String {
        "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    // MARK: Menu bar

    private func buildMainMenu() -> NSMenu {
        let main = NSMenu()

        @discardableResult
        func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let menu = NSMenu(title: title)
            for i in items { menu.addItem(i) }
            let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            holder.submenu = menu
            main.addItem(holder)
            return menu
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil)
            -> NSMenuItem
        {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }

        submenu("Invic", [
            item("About Invic", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Settings…", #selector(showSettings(_:)), ",", target: self),
            item("Connect an AI Agent (MCP)…", #selector(showAgentSetup(_:)), target: self),
            .separator(),
            item("Hide Invic", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit Invic", #selector(NSApplication.terminate(_:)), "q"),
        ])
        let openRecent = NSMenuItem(title: "Open Recent", action: nil, keyEquivalent: "")
        openRecentMenu.delegate = self
        openRecent.submenu = openRecentMenu
        submenu("File", [
            item("New Note…", #selector(newDocument(_:)), "n", target: self),
            item("Open…", #selector(openDocument(_:)), "o", target: self),
            openRecent,
            .separator(),
            // A note open: closes it (Home shows); at Home: quits (CanvasController.windowShouldClose)
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
            item("Save", #selector(saveDocument(_:)), "s", target: self),
            .separator(),
            // Excalidraw's export dialog: preview, PNG / SVG / clipboard, background, dark mode, scale.
            item("Export Image…", #selector(exportImage(_:)), "e", [.command, .shift], target: self),
        ])
        // Standard responder actions. In the drawing window they act on the canvas (its undo
        // history and clipboard, see CanvasContainerView), or on the text being typed.
        submenu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        submenu("View", [
            item("Zoom In", #selector(zoomIn(_:)), "+", target: self),
            item("Zoom Out", #selector(zoomOut(_:)), "-", target: self),
            item("Actual Size", #selector(actualSize(_:)), "0", target: self),
            item("Zoom to Fit", #selector(zoomToFit(_:)), target: self),
            .separator(),
            item("Dark Mode", #selector(toggleDarkMode(_:)), target: self),
            item("Library", #selector(toggleLibrary(_:)), target: self),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        let window = submenu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
        ])
        NSApp.windowsMenu = window
        let help = submenu("Help", [
            item("Invic Help", #selector(openHelp(_:)), target: self),
            item("Connect an AI Agent (MCP)…", #selector(showAgentSetup(_:)), target: self),
            .separator(),
            item("Acknowledgements", #selector(showAcknowledgements(_:)), target: self),
        ])
        NSApp.helpMenu = help
        return main
    }
}
#endif
