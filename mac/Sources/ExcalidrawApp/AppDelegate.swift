#if os(macOS)
import AppKit
import BridgeCore
import UniformTypeIdentifiers

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, NSMenuDelegate {
    private let store = Store()
    /// The app's one window: Home, or one note. Made at launch, kept until quitting.
    private var canvas: CanvasController?
    private var bridge: AppBridge?
    /// The local AI server; the window sends its AI requests to it.
    private lazy var server = ServerProcess(store: store)
    /// Opened (Finder, `open`) before the window existed.
    private var pendingURL: URL?
    private var sigterm: DispatchSourceSignal?
    /// File > Open Recent, filled each time it opens (menuNeedsUpdate).
    private let openRecentMenu = NSMenu(title: "Open Recent")

    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = buildMainMenu()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Launched by opening a note (Finder, `open`), or into the note shown at the last quit: the
        // page starts on that note's canvas, so Home never shows first. A share that stalls or an
        // iCloud folder being fetched must not hold every launch up: listed for a second at most
        let reopening = noteToReopenAtLaunch(
            lastOpenNote: store.lastOpenNote, launchedToOpen: pendingURL != nil
        ) { contentsOfFolder($0, within: launchListingTimeout) }
        let opening = pendingURL.flatMap(noteFolderToOpen) ?? reopening?.deletingLastPathComponent()
        let canvas = CanvasController(store: store, server: server, opening: opening)
        canvas.onNewNote = { [weak self] in self?.createNote() }
        canvas.onOpenNote = { [weak self] in self?.chooseNote() }
        canvas.onOpenRecentNote = { [weak self] folder in
            guard self?.canvas?.isBusy == false else { return }

            self?.openNote(folder)
        }
        canvas.onThemePreference = { [weak self] theme in
            self?.store.setThemePreference(theme)
        }
        self.canvas = canvas

        let bridge = AppBridge(canvas: { [weak self] in self?.canvas })
        do {
            try bridge.start()
            self.bridge = bridge
        } catch {
            NSLog("Invic: AI agent bridge not available: \(error)")
        }

        // The status bar and the Setup check show what was found
        server.onStateChange = { [weak self] in self?.canvas?.pushShellState() }
        server.start()

        canvas.show()
        if let pendingURL {
            openNote(pendingURL)
        } else if let reopening {
            // Forgotten before it is tried (loading it remembers it again): a note that fails, hangs
            // or ends the page's process is not tried at every launch
            _ = store.takeLastOpenNote()
            // Its drawing is there (checked above): straight to it, without listing the folder again
            openCanvas(reopening, writingFirst: nil)
        }
        pendingURL = nil
        // No note is being opened after all (not a note, gone, or a question to answer first): Home
        if !canvas.isSwitching { canvas.endOpening() }

        // `kill` / `killall Invic`: save the drawing (if that fails, to its recovery copy, which
        // comes back the next time the note is opened) and exit without questions.
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { [weak self] in self?.terminateForSignal() }
        source.resume()
        sigterm = source
    }

    /// The note folder opening `url` will open without a question (noteFolderOpened), nil otherwise.
    private func noteFolderToOpen(_ url: URL) -> URL? {
        let isFolder = (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true
        let folder = isFolder ? url : url.deletingLastPathComponent()
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return nil }

        return noteFolderOpened(by: url, isFolder: isFolder, names: names)
    }

    /// How long a launch waits for the last note's folder to be listed before it shows Home.
    private let launchListingTimeout: TimeInterval = 1

    private func terminateForSignal() {
        let finish = {
            // exit() skips applicationWillTerminate: delete a recording here too
            self.canvas?.voiceInput.discard()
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
        // With a note open, in its project (while it is there), so the new note lands beside it in
        // the sidebar. A name nothing there has yet, so the panel does not start by asking to
        // replace it
        var parent = newNoteParentFolder()
        if canvas.hasDocument, let project = canvas.projectFolder,
            FileManager.default.fileExists(atPath: project.path)
        {
            parent = project
        }
        let names = (try? FileManager.default.contentsOfDirectory(atPath: parent.path)) ?? []
        panel.directoryURL = parent
        panel.nameFieldStringValue = uniqueNoteName("Untitled note", notIn: names)
        panel.canCreateDirectories = true
        canvas.show()
        panel.beginSheetModal(for: canvas.window) { response in
            guard response == .OK, let folder = panel.url else { return }

            self.makeNoteFolder(folder)
        }
    }

    /// Where New Note starts: the folder holding the note opened last (where the user keeps
    /// notes), else Documents.
    private func newNoteParentFolder() -> URL {
        for note in store.recentNotes {
            let parent = URL(fileURLWithPath: note.path, isDirectory: true).deletingLastPathComponent()
            if FileManager.default.fileExists(atPath: parent.path) {
                return parent
            }
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents", isDirectory: true)
    }

    private func makeNoteFolder(_ folder: URL) {
        // The panel may have asked "Replace?": nothing is ever deleted. An existing note folder
        // (or an empty folder) is opened as it is; anything else needs another name.
        var isFolder: ObjCBool = false
        if FileManager.default.fileExists(atPath: folder.path, isDirectory: &isFolder) {
            let names = isFolder.boolValue ? (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) : nil
            let isNote = names.map { noteCanvas(in: folder, fileNames: $0) != .notANote } ?? false
            guard isNote else {
                let kind = isFolder.boolValue ? "folder" : "file"
                return showError(
                    "A \(kind) named “\(folder.lastPathComponent)” is already there",
                    "It is not a note, so Invic leaves it as it is. Choose New Note again and give the note another "
                        + "name.")
            }

            return openNoteFolder(folder)
        }

        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        } catch {
            return showError("The note “\(folder.lastPathComponent)” could not be created", error.localizedDescription)
        }

        // Opening saves the open note only now; if that fails and the user cancels, the new
        // (empty) note is still in the recent list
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
            // A sidebar row of the open note's project: the project is listed again without it
            canvas?.refreshProject()
            // Where it was is what helps find it again
            let place = (url.deletingLastPathComponent().path as NSString).abbreviatingWithTildeInPath
            return showError(
                "“\(url.lastPathComponent)” can’t be found",
                "It is no longer in \(place); it may have been renamed, moved or deleted. Use File > Open… to open it "
                    + "from its new place.")
        }

        let isFolder = (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true
        if isFolder {
            return openNoteFolder(url)
        }

        guard url.pathExtension.lowercased() == "excalidraw" else {
            return showError(
                "“\(url.lastPathComponent)” can’t be opened", "Invic opens note folders and .excalidraw drawings.")
        }

        let parent = url.deletingLastPathComponent()
        let siblings: [String]
        do {
            siblings = try FileManager.default.contentsOfDirectory(atPath: parent.path)
        } catch {
            return showError("“\(url.lastPathComponent)” can’t be opened", error.localizedDescription)
        }

        switch noteFor(drawing: url, siblingNames: siblings) {
        case .note(let folder):
            openNoteFolder(folder)
        case .otherDrawing(let name):
            showError(
                "“\(url.lastPathComponent)” is not a note of its own",
                "It is in the note “\(parent.lastPathComponent)”, whose drawing is “\(name)”. To open that note, "
                    + "open the folder “\(parent.lastPathComponent)”.")
        case .unclearNote:
            showError(
                "“\(parent.lastPathComponent)” can’t be opened as a note",
                "It holds the AI’s memory of a note but several drawings, none named "
                    + "“\(parent.lastPathComponent).excalidraw”. Rename the note’s drawing to that, then open the "
                    + "folder.")
        case .loose:
            offerNoteFolder(for: url)
        }
    }

    private func openNoteFolder(_ folder: URL) {
        let names: [String]
        do {
            names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        } catch {
            return showError("“\(folder.lastPathComponent)” can’t be opened", error.localizedDescription)
        }

        let name = folder.lastPathComponent
        switch noteCanvas(in: folder, fileNames: names) {
        case .existing(let file):
            openCanvas(file, writingFirst: nil)
        case .missing(let blank):
            // Written by the window only after the open note is saved
            openCanvas(blank, writingFirst: CanvasController.emptyScene)
        case .notDownloaded(let drawing):
            showError(
                "“\(name)” is not downloaded yet",
                "Its drawing “\(drawing)” is in iCloud and not on this Mac yet. Download it in Finder, then open the "
                    + "note again.")
        case .notANote:
            showError(
                "“\(name)” is not a note folder",
                "A note folder holds one drawing, “\(name).excalidraw”, and the AI’s memory of it; this one holds "
                    + "other files. For a new note, choose an empty folder.")
        }
    }

    private func openCanvas(_ file: URL, writingFirst blankScene: String?) {
        let name = file.deletingLastPathComponent().lastPathComponent
        canvas?.open(file, writingFirst: blankScene) { error in
            if let error { self.showError("“\(name)” can’t be opened", error.description) }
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
                    "“\(file.lastPathComponent)” could not be moved into a new folder", error.localizedDescription)
            }

            self.store.recoveryMoved(from: file, to: moved)
            self.openNoteFolder(folder)
        }
    }

    private func showError(_ title: String, _ detail: String) {
        canvas?.showError(title, detail)
    }

    /// File > Open Recent: the same notes as Home's list, but kept in opened order (the macOS
    /// convention), not the last-edited order Home and the sidebar use.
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
        let hasNotes = !menu.items.isEmpty
        menu.addItem(.separator())
        let clear = ClosureMenuItem(title: "Clear Menu") { [weak self] in
            self?.store.clearRecent(keeping: self?.canvas?.file?.deletingLastPathComponent())
            NSDocumentController.shared.clearRecentDocuments(nil)
            self?.canvas?.pushShellState()
        }
        // As in other Mac apps: nothing to clear, nothing to click (the menu sets each item itself)
        clear.isEnabled = hasNotes
        menu.addItem(clear)
    }

    /// Back from installing or signing in to Claude Code in Terminal: the Setup check sees it
    /// without Check Again.
    func applicationDidBecomeActive(_ notification: Notification) {
        server.recheckClaudeQuietly()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Clicking the Dock icon with the window hidden (closed with its close button or ⌘W): Home,
    /// since closing closed the note too.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // The window itself: an alert shown without it counts as a visible window
        if canvas?.window.isVisible == false { canvas?.show() }
        return true
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    /// Quit: save the open note first, without asking. Only a save that fails asks; Cancel there
    /// stops quitting.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let canvas, let file = canvas.file else { return .terminateNow }

        // Past the read of the next drawing the note is about to change: quit again once it has. An
        // open still reading it gives way
        guard canvas.dropOpenBeingRead() else { return .terminateCancel }

        if !canvas.dirty {
            store.documentClosed(file)
            store.flush()
            return .terminateNow
        }

        canvas.saveBeforeClosing { ok in
            guard ok else { return NSApp.reply(toApplicationShouldTerminate: false) }

            // Saved; after Don't Save its recovery copy stays (Store.documentClosed)
            if let file = canvas.file { self.store.documentClosed(file) }
            self.store.flush()
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        canvas?.voiceInput.discard()
        server.stop()
        bridge?.stop()
        store.flush()
    }

    // MARK: Menu actions

    @objc func newDocument(_ sender: Any?) { createNote() }
    @objc func openDocument(_ sender: Any?) { chooseNote() }
    @objc func saveDocument(_ sender: Any?) { canvas?.saveIfEdited() }
    @objc func exportImage(_ sender: Any?) { canvas?.openExportDialog() }
    @objc func zoomIn(_ sender: Any?) { canvas?.view("zoomIn") }
    @objc func zoomOut(_ sender: Any?) { canvas?.view("zoomOut") }
    @objc func actualSize(_ sender: Any?) { canvas?.view("actualSize") }
    @objc func zoomToFit(_ sender: Any?) { canvas?.view("zoomToFit") }
    @objc func toggleLibrary(_ sender: Any?) { canvas?.view("toggleLibrary") }
    @objc func toggleNoteSidebar(_ sender: Any?) { canvas?.view("toggleSidebar") }
    @objc func showInFinder(_ sender: Any?) { canvas?.showNoteInFinder() }

    /// View > Theme > System / Light / Dark; the item's representedObject is the preference.
    @objc func chooseTheme(_ sender: NSMenuItem) {
        guard let preference = sender.representedObject as? String else { return }

        store.setThemePreference(preference)
        canvas?.setThemePreference(preference)
    }

    @objc func askAI(_ sender: Any?) { canvas?.toggleAIInput() }
    @objc func stopAIRequest(_ sender: Any?) { canvas?.cancelAIRequest() }

    /// Settings are a panel in the page.
    @objc func showSettings(_ sender: Any?) { canvas?.openSettings() }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(chooseTheme(_:)):
            let isChosen = menuItem.representedObject as? String == store.themePreference
            menuItem.state = isChosen ? .on : .off
            return true
        case #selector(toggleNoteSidebar(_:)):
            let isShown = canvas?.sidebarShown == true
            menuItem.title = isShown ? "Hide Sidebar" : "Show Sidebar"
            return canvas?.hasDocument == true
        case #selector(showInFinder(_:)):
            return canvas?.hasDocument == true
        case #selector(newDocument(_:)), #selector(openDocument(_:)):
            return canvas?.isBusy == false
        case #selector(askAI(_:)):
            return canvas?.hasDocument == true && canvas?.isBusy == false
        case #selector(stopAIRequest(_:)):
            return canvas?.isAIRequestRunning == true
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

    /// Help > Acknowledgements: the licenses of everything the app includes (bundled with it).
    @objc func showAcknowledgements(_ sender: Any?) {
        guard let url = Bundle.main.url(forResource: "THIRD_PARTY_NOTICES", withExtension: "txt") else { return }
        NSWorkspace.shared.open(url)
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

        let services = NSMenuItem(title: "Services", action: nil, keyEquivalent: "")
        services.submenu = NSMenu(title: "Services")
        NSApp.servicesMenu = services.submenu
        submenu("Invic", [
            item("About Invic", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Settings…", #selector(showSettings(_:)), ",", target: self),
            .separator(),
            services,
            .separator(),
            item("Hide Invic", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit Invic", #selector(NSApplication.terminate(_:)), "q"),
        ])
        let openRecent = NSMenuItem(title: "Open Recent", action: nil, keyEquivalent: "")
        openRecentMenu.delegate = self
        openRecentMenu.autoenablesItems = false
        openRecent.submenu = openRecentMenu
        submenu("File", [
            item("New Note…", #selector(newDocument(_:)), "n", target: self),
            item("Open…", #selector(openDocument(_:)), "o", target: self),
            openRecent,
            .separator(),
            // Closes the open note and hides the window; the app stays in the Dock
            // (CanvasController.windowShouldClose)
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
            item("Save", #selector(saveDocument(_:)), "s", target: self),
            .separator(),
            item("Show in Finder", #selector(showInFinder(_:)), target: self),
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
            .separator(),
            // The page's AI input, as its AI button opens it; ⌘J is none of Excalidraw's shortcuts
            item("Ask AI…", #selector(askAI(_:)), "j", target: self),
            // No ⌘.: a menu item takes its shortcut even while disabled, and ⌘. must still cancel
            // alerts and reach the page (which stops a running request on it itself)
            item("Stop AI Request", #selector(stopAIRequest(_:)), target: self),
        ])
        // The same three choices as Settings > Appearance > Theme
        let theme = NSMenuItem(title: "Theme", action: nil, keyEquivalent: "")
        theme.submenu = NSMenu(title: "Theme")
        for (title, preference) in [("System", "system"), ("Light", "light"), ("Dark", "dark")] {
            let choice = item(title, #selector(chooseTheme(_:)), target: self)
            choice.representedObject = preference
            theme.submenu?.addItem(choice)
        }
        submenu("View", [
            // Titled Show or Hide Sidebar as it is (validateMenuItem)
            item("Show Sidebar", #selector(toggleNoteSidebar(_:)), "s", [.command, .control], target: self),
            .separator(),
            item("Zoom In", #selector(zoomIn(_:)), "+", target: self),
            item("Zoom Out", #selector(zoomOut(_:)), "-", target: self),
            item("Actual Size", #selector(actualSize(_:)), "0", target: self),
            item("Zoom to Fit", #selector(zoomToFit(_:)), target: self),
            .separator(),
            theme,
            item("Library", #selector(toggleLibrary(_:)), target: self),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        let window = submenu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        NSApp.windowsMenu = window
        let help = submenu("Help", [
            item("Acknowledgements", #selector(showAcknowledgements(_:)), target: self),
        ])
        NSApp.helpMenu = help
        return main
    }
}

/// The names in `folder`, or nil when it cannot be listed (gone, no permission) within `seconds`.
// ponytail: after a timeout the listing thread stays blocked until the volume answers
func contentsOfFolder(_ folder: URL, within seconds: TimeInterval) -> [String]? {
    nonisolated(unsafe) var names: [String]?
    let listed = DispatchSemaphore(value: 0)
    DispatchQueue.global().async {
        names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
        listed.signal()
    }
    guard listed.wait(timeout: .now() + seconds) == .success else {
        NSLog("Invic: the last note's folder was not listed within %.0f s; showing Home", seconds)
        return nil
    }

    return names
}
#endif
