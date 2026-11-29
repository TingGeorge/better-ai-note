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

    #expect(notes.map(\.folder.lastPathComponent) == ["Lecture 2", "Renamed", "Lecture 1"])
    let lecture1 = try #require(notes.last)
    #expect(abs(lecture1.editedAt.timeIntervalSince(now.addingTimeInterval(-3 * 86_400))) < 1)
}

@Test func aProjectThatCannotBeListedHasNoNotes() {
    let gone = FileManager.default.temporaryDirectory.appendingPathComponent("invic-gone-\(UUID().uuidString)")

    #expect(projectNotes(in: gone).isEmpty)
}
