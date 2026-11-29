// Run: cd mac && swift test
// The project listing the sidebar shows, on a real folder under $TMPDIR (left there, never deleted).
import Foundation
import Testing

@testable import ExcalidrawApp

private let scene = #"{"type":"excalidraw","version":2,"elements":[]}"#

@Test func listsOnlyTheNoteFoldersDirectlyInsideLastEditedFirst() throws {
    let fileManager = FileManager.default
    let project = fileManager.temporaryDirectory
        .appendingPathComponent("invic-project-test-\(UUID().uuidString)", isDirectory: true)
    try fileManager.createDirectory(at: project, withIntermediateDirectories: true)

    /// Writes `relativePath` (folders made as needed), last modified at `edited` when given.
    func write(_ relativePath: String, edited: Date? = nil) throws {
        let file = project.appendingPathComponent(relativePath)
        try fileManager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(scene.utf8).write(to: file)
        if let edited {
            try fileManager.setAttributes([.modificationDate: edited], ofItemAtPath: file.path)
        }
    }

    let now = Date()
    // Notes: named after the folder, or renamed (the only drawing, beside memory.jsonl)
    try write("Lecture 1/Lecture 1.excalidraw", edited: now.addingTimeInterval(-3 * 86_400))
    try write("Lecture 2/Lecture 2.excalidraw", edited: now)
    try write("Renamed/old name.excalidraw", edited: now.addingTimeInterval(-86_400))
    try write("Renamed/\(memoryFileName)")
    // Not notes: hidden, a package, a folder of loose drawings, an empty folder, a loose drawing,
    // a note nested one level deeper, a symlink to a note
    try write(".Hidden/.Hidden.excalidraw", edited: now)
    try write("Tool.app/Tool.app.excalidraw", edited: now)
    try write("Sketches/a.excalidraw")
    try write("Sketches/b.excalidraw")
    try fileManager.createDirectory(at: project.appendingPathComponent("Empty"), withIntermediateDirectories: true)
    try write("loose.excalidraw", edited: now)
    try write("Course/Lecture 3/Lecture 3.excalidraw", edited: now)
    try fileManager.createSymbolicLink(
        at: project.appendingPathComponent("Link"), withDestinationURL: project.appendingPathComponent("Lecture 2"))

    let notes = projectNotes(in: project)

    #expect(notes.map { ($0.path as NSString).lastPathComponent } == ["Lecture 2", "Renamed", "Lecture 1"])
    let lecture1 = try #require(notes.last)
    #expect(abs(lecture1.editedAt.timeIntervalSince(now.addingTimeInterval(-3 * 86_400))) < 1)
}

@Test func theOpenNoteIsListedEvenWhenItsProjectCannotBeListed() {
    // The project folder was trashed (or access to it is refused) while the note is open
    let gone = FileManager.default.temporaryDirectory.appendingPathComponent("invic-gone-\(UUID().uuidString)")
    let shown = gone.appendingPathComponent("Trip plan", isDirectory: true)

    let notes = sidebarNotes(showing: shown)

    #expect(notes.map(\.path) == [noteKey(shown)])
    #expect(abs(notes[0].editedAt.timeIntervalSinceNow) < 5, "now: no drawing to read")
}

@Test func theOpenNoteIsListedWhenTheListingLeavesItsFolderOut() throws {
    let fileManager = FileManager.default
    let project = fileManager.temporaryDirectory
        .appendingPathComponent("invic-project-hidden-\(UUID().uuidString)", isDirectory: true)
    let edited = Date(timeIntervalSinceNow: -86_400)
    for name in [".Hidden", "Visible"] {
        let folder = project.appendingPathComponent(name, isDirectory: true)
        try fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        let drawing = folder.appendingPathComponent(name + ".excalidraw")
        try Data("{}".utf8).write(to: drawing)
        try fileManager.setAttributes([.modificationDate: edited], ofItemAtPath: drawing.path)
    }
    let shown = project.appendingPathComponent(".Hidden", isDirectory: true)

    let notes = sidebarNotes(showing: shown)

    #expect(Set(notes.map { ($0.path as NSString).lastPathComponent }) == [".Hidden", "Visible"])
    let hidden = try #require(notes.first { $0.path == noteKey(shown) })
    #expect(abs(hidden.editedAt.timeIntervalSince(edited)) < 1, "its drawing's time")
}

@Test func aSaveMovesTheOpenNoteToTheTopWithoutListingAgain() {
    let older = ProjectNote(path: "/p/A", editedAt: Date(timeIntervalSince1970: 100))
    let newer = ProjectNote(path: "/p/B", editedAt: Date(timeIntervalSince1970: 200))

    let saved = placing(ProjectNote(path: "/p/A", editedAt: Date(timeIntervalSince1970: 300)), in: [newer, older])

    #expect(saved.map(\.path) == ["/p/A", "/p/B"])
    #expect(saved[0].editedAt == Date(timeIntervalSince1970: 300))
}

@Test func aListedNoteHasTheSamePathAsTheNoteOpenedThroughAnotherSpelling() throws {
    let fileManager = FileManager.default
    let project = fileManager.temporaryDirectory
        .appendingPathComponent("invic-project-spelling-\(UUID().uuidString)", isDirectory: true)
    // Stored decomposed (e + combining accent, ka + combining dakuten)
    let stored = "Cafe\u{301} \u{304B}\u{3099}"
    let folder = project.appendingPathComponent(stored, isDirectory: true)
    try fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data("{}".utf8).write(to: folder.appendingPathComponent(stored + ".excalidraw"))

    // Opened precomposed and in another letter case, through the /var symlink, and through
    // /private/var, where /var leads
    let opened = project.appendingPathComponent("CAF\u{C9} \u{304C}", isDirectory: true)
    let openedPrivate = URL(fileURLWithPath: "/private" + project.path, isDirectory: true)
        .appendingPathComponent(stored, isDirectory: true)
    let listed = try #require(projectNotes(in: project).first)

    let pathOf = { (url: URL) -> [Unicode.Scalar] in
        guard case .string(let path) = noteJSON(url)["path"] else { return [] }
        return Array(path.unicodeScalars)
    }
    #expect(project.path.hasPrefix("/var/"), "the temporary folder is behind the /var symlink")
    #expect(Array(opened.path.unicodeScalars) != Array(listed.path.unicodeScalars), "two spellings")
    #expect(pathOf(opened) == Array(listed.path.unicodeScalars))
    #expect(pathOf(openedPrivate) == Array(listed.path.unicodeScalars))
}
