#if os(macOS)
import BridgeCore
import Foundation

// A note is an ordinary folder holding its drawing, `<folder name>.excalidraw`, and the AI's
// memory of it, `memory.jsonl` (written by the server). These rules only look at names, so they
// can be checked without the app (Tests/ExcalidrawAppTests).

let memoryFileName = "memory.jsonl"

/// How many recent notes the shell remembers (Home shows a few and "View all (N)").
let recentNotesLimit = 50

/// What a drawing opened on its own (Finder, the Dock, the open panel) belongs to.
enum DrawingNote: Equatable {
    /// It is the drawing of the note in this folder.
    case note(URL)
    /// It sits in a note folder whose drawing is another one (that file's name).
    case otherDrawing(String)
    /// It sits in a folder with the AI's memory of a note but several drawings, none named
    /// after the folder: which one is the note is unclear.
    case unclearNote
    /// A loose drawing: not in a note folder.
    case loose
}

/// Which drawing in a folder is the note's.
enum NoteCanvas: Equatable {
    case existing(URL)
    /// An empty folder (or one holding only memory.jsonl): a blank drawing goes here.
    case missing(URL)
    /// The note's drawing is in iCloud and not downloaded to this Mac (its file name).
    case notDownloaded(String)
    /// Not a note folder: other files, or drawings none of which is the note's.
    case notANote
}

/// The note folder a drawing opened on its own belongs to. Only `.note` opens it as is, so
/// memory.jsonl never lands next to loose drawings (on the Desktop, say) and a note is never
/// nested inside another.
func noteFor(drawing file: URL, siblingNames: [String]) -> DrawingNote {
    let folder = file.deletingLastPathComponent()
    switch noteCanvas(in: folder, fileNames: siblingNames) {
    case .existing(let canvas):
        if canvas.lastPathComponent == file.lastPathComponent {
            return .note(folder)
        }
        return .otherDrawing(canvas.lastPathComponent)
    case .notDownloaded(let name):
        return .otherDrawing(name)
    case .missing, .notANote:
        return siblingNames.contains(memoryFileName) ? .unclearNote : .loose
    }
}

/// The note's drawing in `folder`, from the names of the files in it:
/// 1. `<folder name>.excalidraw` (any letter case; also when it is an iCloud placeholder);
/// 2. else its only drawing, when memory.jsonl or nothing else is beside it (a renamed note);
/// 3. else, in a folder with no visible entries but memory.jsonl, a new `<folder name>.excalidraw`;
/// 4. else it is not a note folder.
func noteCanvas(in folder: URL, fileNames: [String]) -> NoteCanvas {
    let expected = folder.lastPathComponent + ".excalidraw"

    // Hidden files, "._x.excalidraw" (AppleDouble on non-Mac disks) included, are not entries
    let visible = fileNames.filter { !$0.hasPrefix(".") }
    let drawings = visible.filter(isDrawingName)
    // iCloud keeps a file that is not downloaded as ".<name>.icloud"
    let placeholders = fileNames.compactMap(iCloudPlaceholderName).filter(isDrawingName)
    let others = visible.filter { $0 != memoryFileName }

    if let named = drawings.first(where: { sameName($0, expected) }) {
        return .existing(folder.appendingPathComponent(named))
    }

    if let named = placeholders.first(where: { sameName($0, expected) }) {
        return .notDownloaded(named)
    }

    let isRenamedNote = drawings.count == 1 && placeholders.isEmpty
        && (fileNames.contains(memoryFileName) || others.count == 1)
    if isRenamedNote {
        return .existing(folder.appendingPathComponent(drawings[0]))
    }

    if drawings.isEmpty && placeholders.count == 1 && others.isEmpty {
        return .notDownloaded(placeholders[0])
    }

    if others.isEmpty && placeholders.isEmpty {
        return .missing(folder.appendingPathComponent(expected))
    }

    return .notANote
}

/// New Note's suggested name: `base`, else "`base` 2", "`base` 3"…, the first that nothing in
/// the folder (`names`) has. Letter case and NFC / NFD spellings count as the same name, as on
/// the Mac's own disks, so the save panel never starts with a name it would ask to replace.
func uniqueNoteName(_ base: String, notIn names: [String]) -> String {
    // Swift's String hashes by canonical equivalence, so NFC and NFD spellings are one entry
    let taken = Set(names.map { $0.lowercased() })
    var candidate = base
    var number = 1
    while taken.contains(candidate.lowercased()) {
        number += 1
        candidate = "\(base) \(number)"
    }
    return candidate
}

private func isDrawingName(_ name: String) -> Bool {
    (name as NSString).pathExtension.lowercased() == "excalidraw"
}

/// Swift compares strings by canonical equivalence, so NFC and NFD spellings match too.
private func sameName(_ a: String, _ b: String) -> Bool {
    a.lowercased() == b.lowercased()
}

/// "x.excalidraw" for iCloud's ".x.excalidraw.icloud", nil for any other name.
private func iCloudPlaceholderName(_ name: String) -> String? {
    let suffix = ".icloud"
    guard name.hasPrefix("."), name.hasSuffix(suffix), name.count > suffix.count + 1 else { return nil }

    return String(name.dropFirst().dropLast(suffix.count))
}

/// The same folder however it was spelled (trailing slash, "..", a symlink such as /tmp, NFC or
/// NFD). Resolving symlinks reads the disk for the parts that exist.
func noteKey(_ folder: URL) -> String {
    folder.standardizedFileURL.resolvingSymlinksInPath().path
}

struct RecentNote: Codable, Equatable {
    /// The note folder, as noteKey gives it.
    var path: String
    var opened: Date
}

/// `folder` first, opened at `date`; each folder once; at most recentNotesLimit.
func recentNotes(_ list: [RecentNote], adding folder: URL, at date: Date) -> [RecentNote] {
    let key = noteKey(folder)
    var updated = list.filter { $0.path != key }
    updated.insert(RecentNote(path: key, opened: date), at: 0)
    return Array(updated.prefix(recentNotesLimit))
}

/// The recent notes as the sidebar and Home list them: last edited first, as Apple Notes does,
/// so opening a note never moves its row. `edited` gives when the note's drawing was last
/// written, nil when there is no drawing to read. Equal times go by path, so they stay put too.
func lastEditedFirst(
    _ notes: [RecentNote], edited: (RecentNote) -> Date?
) -> [(note: RecentNote, editedAt: Date)] {
    let rows = notes.map { note in
        // No drawing (an iCloud placeholder, a folder holding only memory.jsonl, a drawing deleted
        // outside the app): when it was opened is the latest time known for it
        (note: note, editedAt: edited(note) ?? note.opened)
    }
    return rows.sorted { a, b in
        if a.editedAt != b.editedAt {
            return a.editedAt > b.editedAt
        }
        return a.note.path < b.note.path
    }
}

/// A note in the open note's project (the folder its note folder is in), as the sidebar lists it.
struct ProjectNote: Equatable {
    /// The note folder, as noteKey gives it (the same string as the open note's path).
    var path: String
    /// When its drawing was last written.
    var editedAt: Date
}

/// What the sidebar lists for the note shown in `shown` (a note folder): the notes of its project,
/// and always the shown note itself, also when the project cannot be listed (gone, access refused)
/// or the note's folder is one the listing leaves out (hidden, a package, a symlink). Its time is
/// its drawing's, or now when there is none to read.
func sidebarNotes(showing shown: URL) -> [ProjectNote] {
    let notes = projectNotes(in: shown.deletingLastPathComponent())
    let key = noteKey(shown)
    if notes.contains(where: { $0.path == key }) {
        return notes
    }

    let editedAt = drawingModified(in: shown) ?? Date()
    return placing(ProjectNote(path: key, editedAt: editedAt), in: notes)
}

/// `notes` with `note` in it once (replacing the one with its path), last edited first: the shown
/// note added, or its new time after a save without listing the folder again.
func placing(_ note: ProjectNote, in notes: [ProjectNote]) -> [ProjectNote] {
    var updated = notes.filter { $0.path != note.path }
    updated.append(note)
    return lastEditedFirst(updated)
}

/// The notes directly inside `project`, last edited first. A note is a child folder whose drawing
/// noteCanvas finds (`.existing`, so also a renamed note's only drawing); hidden folders, packages
/// (an .app, a .photoslibrary), symlinks, files, folders without a drawing and drawings in iCloud
/// not downloaded are left out, and nothing below the children is looked at. Each child folder is
/// listed by name only: no drawing is read. Nothing when `project` cannot be listed.
// ponytail: one directory listing per child folder, so a project such as ~/Desktop with many big
// non-note folders costs a few ms, and a slow volume (a network share, iCloud folders not
// downloaded) takes as long as it answers. The shell lists on the main thread only when the shown
// note changes (CanvasController.updateProjectListing); other refreshes run in the background.
func projectNotes(in project: URL) -> [ProjectNote] {
    let keys: [URLResourceKey] = [.isDirectoryKey, .isPackageKey]
    let fileManager = FileManager.default
    guard
        let children = try? fileManager.contentsOfDirectory(
            at: project, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])
    else { return [] }

    var notes: [ProjectNote] = []
    for child in children {
        // isDirectory is false for a symlink, which is not followed
        let values = try? child.resourceValues(forKeys: Set(keys))
        guard values?.isDirectory == true, values?.isPackage != true else { continue }
        guard let names = try? fileManager.contentsOfDirectory(atPath: child.path) else { continue }
        guard case .existing(let drawing) = noteCanvas(in: child, fileNames: names) else { continue }

        let drawingValues = try? drawing.resourceValues(forKeys: [.contentModificationDateKey])
        guard let editedAt = drawingValues?.contentModificationDate else { continue }

        notes.append(ProjectNote(path: noteKey(child), editedAt: editedAt))
    }

    return lastEditedFirst(notes)
}

/// Newest first; equal times by path, so they stay put (as lastEditedFirst for recent notes).
private func lastEditedFirst(_ notes: [ProjectNote]) -> [ProjectNote] {
    notes.sorted { a, b in
        if a.editedAt != b.editedAt {
            return a.editedAt > b.editedAt
        }
        return a.path < b.path
    }
}

/// When the note's drawing (found as Open finds it, so a renamed note's too) was last written;
/// nil when there is none to read.
func drawingModified(in folder: URL) -> Date? {
    // The usual name first, so the folder is listed only for a renamed note
    let usual = folder.appendingPathComponent(folder.lastPathComponent + ".excalidraw")
    let usualValues = try? usual.resourceValues(forKeys: [.contentModificationDateKey])
    if let modified = usualValues?.contentModificationDate {
        return modified
    }

    guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return nil }
    guard case .existing(let drawing) = noteCanvas(in: folder, fileNames: names) else { return nil }

    let attributes = try? FileManager.default.attributesOfItem(atPath: drawing.path)
    return attributes?[.modificationDate] as? Date
}

/// Whether a save at `now` needs a new shell state (which reads the drawing dates of up to 50
/// notes): the first save since the note opened puts it first in the sidebar and on Home; after
/// that only its time changes there, and the page shows it to the minute. `last`: the previous
/// save of the open note, nil when there was none since it opened.
func editedMinuteChanged(from last: Date?, to now: Date) -> Bool {
    guard let last else { return true }

    return !Calendar.current.isDate(last, equalTo: now, toGranularity: .minute)
}

/// What the page shows for a note (see "set_shell_state" in CanvasController.swift).
func noteJSON(_ folder: URL) -> [String: JSON] {
    noteJSON(key: noteKey(folder))
}

/// The same for a note folder already spelled as noteKey gives it.
func noteJSON(key: String) -> [String: JSON] {
    let location = ((key as NSString).deletingLastPathComponent as NSString).abbreviatingWithTildeInPath
    return [
        "name": .string((key as NSString).lastPathComponent),
        "path": .string(key),
        "location": .string(location),
    ]
}

/// The drawing a launch opens in place of Home: that of the note shown when Invic last quit, as
/// Apple Notes does, unless the launch is for something opened in Finder (that wins). Only a note
/// whose drawing is there: nil for Home, also when the folder is gone, could not be listed in time
/// (`names` gives nil), holds no drawing (a launch never writes a blank one) or is no longer a note.
// ponytail: whatever the Mac's "Close windows when quitting an application" setting and Quit's ⌥
// variants say, like Apple Notes. Upgrade: AppKit's window restoration, if that ever matters.
func noteToReopenAtLaunch(lastOpenNote: String?, launchedToOpen: Bool, names: (URL) -> [String]?) -> URL? {
    guard !launchedToOpen, let lastOpenNote else { return nil }

    let folder = URL(fileURLWithPath: lastOpenNote, isDirectory: true)
    guard let fileNames = names(folder) else { return nil }
    guard case .existing(let drawing) = noteCanvas(in: folder, fileNames: fileNames) else { return nil }

    return drawing
}

/// The note folder that opening `url` (Finder, `open`) opens as it is, by the rules above; nil
/// when it asks a question first or fails. `names`: the files in the folder, or next to the
/// drawing. Only for what the page shows while the note opens (`opening` in
/// CanvasController.swift); the real open still checks everything again.
func noteFolderOpened(by url: URL, isFolder: Bool, names: [String]) -> URL? {
    if isFolder {
        switch noteCanvas(in: url, fileNames: names) {
        case .existing, .missing:
            return url
        case .notDownloaded, .notANote:
            return nil
        }
    }

    guard url.pathExtension.lowercased() == "excalidraw" else { return nil }
    guard case .note(let folder) = noteFor(drawing: url, siblingNames: names) else { return nil }

    return folder
}
#endif
