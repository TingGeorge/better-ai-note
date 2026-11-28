// Run: cd mac && swift test
// Only names and URLs: nothing on disk is written (StoreTests.swift uses a temporary folder).
import BridgeCore
import Foundation
import Testing

@testable import ExcalidrawApp

private let home = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)

@Test func findsTheDrawingNamedAfterTheFolderInAnyCaseAndSpelling() {
    // "café" typed as NFC, stored on disk as NFD (e + combining accent), letter case differs
    let folder = home.appendingPathComponent("Notes/統計 café", isDirectory: true)
    let onDisk = "統計 Cafe\u{301}.EXCALIDRAW"

    let result = noteCanvas(in: folder, fileNames: ["other.excalidraw", onDisk, memoryFileName])

    #expect(result == .existing(folder.appendingPathComponent(onDisk)))
}

@Test func anEmptyFolderGetsANewDrawingNamedAfterIt() {
    let folder = home.appendingPathComponent("Desktop/Trip plan #2 \"draft\" 🧭", isDirectory: true)

    // Hidden files, AppleDouble copies of drawings among them, do not count; memory.jsonl may be there
    let result = noteCanvas(in: folder, fileNames: [".DS_Store", "._old.excalidraw", memoryFileName])

    #expect(result == .missing(folder.appendingPathComponent("Trip plan #2 \"draft\" 🧭.excalidraw")))
}

@Test func aRenamedNoteKeepsItsOnlyDrawing() {
    let folder = home.appendingPathComponent("Documents/新名字", isDirectory: true)

    let result = noteCanvas(in: folder, fileNames: ["舊名字.excalidraw", memoryFileName])

    #expect(result == .existing(folder.appendingPathComponent("舊名字.excalidraw")))
}

@Test func aFolderOfLooseDrawingsIsNotANote() {
    let desktop = home.appendingPathComponent("Desktop", isDirectory: true)
    let names = ["sketch.excalidraw", "photo.png"]

    #expect(noteCanvas(in: desktop, fileNames: names) == .notANote)
    #expect(noteFor(drawing: desktop.appendingPathComponent("sketch.excalidraw"), siblingNames: names) == .loose)
}

@Test func aFolderWithOtherFilesButNoDrawingIsNotANote() {
    // Choosing the home folder must not put a drawing into it
    #expect(noteCanvas(in: home, fileNames: ["Documents", "notes.txt", ".zshrc"]) == .notANote)
}

@Test func aDrawingInICloudThatIsNotDownloadedCountsAsPresent() {
    let folder = home.appendingPathComponent("Library/Mobile Documents/Trip", isDirectory: true)

    let result = noteCanvas(in: folder, fileNames: [".Trip.excalidraw.icloud", memoryFileName])

    #expect(result == .notDownloaded("Trip.excalidraw"))
}

@Test func aRenamedNoteWithoutMemoryKeepsItsOnlyDrawing() {
    let folder = home.appendingPathComponent("Desktop/new name", isDirectory: true)
    let drawing = folder.appendingPathComponent("old name.excalidraw")

    #expect(noteCanvas(in: folder, fileNames: ["old name.excalidraw"]) == .existing(drawing))
    // Opened from Finder it is that note, not a loose drawing to nest in a new folder
    #expect(noteFor(drawing: drawing, siblingNames: ["old name.excalidraw"]) == .note(folder))
}

@Test func twoDrawingsAndMemoryWithNoNameMatchAreAnUnclearNote() {
    let folder = home.appendingPathComponent("Desktop/Lecture", isDirectory: true)
    let names = ["a.excalidraw", "b.excalidraw", memoryFileName]

    #expect(noteCanvas(in: folder, fileNames: names) == .notANote)
    #expect(noteFor(drawing: folder.appendingPathComponent("a.excalidraw"), siblingNames: names) == .unclearNote)
}

@Test func aDrawingOpenedOnItsOwnBelongsToItsNoteFolder() {
    let folder = home.appendingPathComponent("Desktop/ai-note-test", isDirectory: true)
    let drawing = folder.appendingPathComponent("ai-note-test.excalidraw")
    let stray = folder.appendingPathComponent("copy.excalidraw")
    let names = ["ai-note-test.excalidraw", "copy.excalidraw", memoryFileName]

    #expect(noteFor(drawing: drawing, siblingNames: names) == .note(folder))
    // Another drawing in a note folder is not offered to become a note inside the note
    #expect(noteFor(drawing: stray, siblingNames: names) == .otherDrawing("ai-note-test.excalidraw"))
}

@Test func recentNotesKeepEachFolderOnceNewestFirst() {
    let trip = home.appendingPathComponent("Notes/Trip", isDirectory: true)
    let budget = home.appendingPathComponent("Notes/Q4 budget", isDirectory: true)
    let start = Date(timeIntervalSince1970: 1_000)

    var list = recentNotes([], adding: trip, at: start)
    list = recentNotes(list, adding: budget, at: start + 1)
    // The same folder spelled differently: "..", a trailing slash, NFD
    let tripAgain = URL(fileURLWithPath: NSHomeDirectory() + "/Notes/x/../Trip/")
    list = recentNotes(list, adding: tripAgain, at: start + 2)

    #expect(list.map(\.path) == [noteKey(trip), noteKey(budget)])
    #expect(list[0].opened == start + 2)

    let nfc = home.appendingPathComponent("Notes/Café")
    let nfd = home.appendingPathComponent("Notes/Cafe\u{301}")
    #expect(recentNotes(recentNotes([], adding: nfc, at: start), adding: nfd, at: start).count == 1)
}

@Test func recentNotesStopAtTheLimit() {
    var list: [RecentNote] = []
    for index in 0..<(recentNotesLimit + 5) {
        let folder = home.appendingPathComponent("Notes/\(index)", isDirectory: true)
        list = recentNotes(list, adding: folder, at: Date(timeIntervalSince1970: Double(index)))
    }

    #expect(list.count == recentNotesLimit)
    #expect(list.first?.path == noteKey(home.appendingPathComponent("Notes/\(recentNotesLimit + 4)")))
}

@Test func recentNotesAreListedLastEditedFirstSoOpeningOneMovesNothing() {
    let start = Date(timeIntervalSince1970: 1_000)
    let trip = RecentNote(path: "/Notes/Trip", opened: start)
    let budget = RecentNote(path: "/Notes/Budget", opened: start + 1)
    let unsaved = RecentNote(path: "/Notes/Unsaved", opened: start + 2)
    let tie = RecentNote(path: "/Notes/Another budget", opened: start)
    var drawingSaved = [
        "/Notes/Trip": start + 10,
        "/Notes/Budget": start + 3,
        "/Notes/Another budget": start + 3,
    ]
    // Opening Budget puts it first in the recent list, with a new opened time
    let budgetOpened = RecentNote(path: budget.path, opened: start + 20)

    let before = lastEditedFirst([unsaved, budget, tie, trip]) { drawingSaved[$0.path] }
    let after = lastEditedFirst([budgetOpened, unsaved, tie, trip]) { drawingSaved[$0.path] }

    // Equal times by path; no drawing to read: its opened time
    let expected = ["/Notes/Trip", "/Notes/Another budget", "/Notes/Budget", "/Notes/Unsaved"]
    #expect(before.map { $0.note.path } == expected)
    #expect(before.map { $0.editedAt } == [start + 10, start + 3, start + 3, start + 2])
    #expect(after.map { $0.note.path } == before.map { $0.note.path })
    #expect(after.map { $0.editedAt } == before.map { $0.editedAt })

    // A note whose drawing is saved later goes first
    drawingSaved["/Notes/Budget"] = start + 30
    let saved = lastEditedFirst([unsaved, budget, tie, trip]) { drawingSaved[$0.path] }
    #expect(saved.first?.note.path == "/Notes/Budget")
}

@Test func thePageGetsTheNoteNameAndWhereItIs() {
    let folder = home.appendingPathComponent("Documents/School/演算法 Lecture 7", isDirectory: true)

    let note = noteJSON(folder)

    #expect(note["name"] == .string("演算法 Lecture 7"))
    #expect(note["path"] == .string(home.path + "/Documents/School/演算法 Lecture 7"))
    #expect(note["location"] == .string("~/Documents/School"))
}

@Test func onlyTheFirstSaveAndANewMinuteNeedANewShellState() {
    // A whole minute (1_795_000_020 is divisible by 60), the same in every time zone
    let minute = Date(timeIntervalSince1970: 1_795_000_020)

    let first = editedMinuteChanged(from: nil, to: minute + 10)
    let sameMinute = editedMinuteChanged(from: minute + 10, to: minute + 59)
    let nextMinute = editedMinuteChanged(from: minute + 59, to: minute + 61)

    #expect(first)
    #expect(!sameMinute)
    #expect(nextMinute)
}

// A save asks the page for the drawing; a page that hangs must not hold closing or quitting up
// (answerWithin in CanvasController.swift).
@MainActor
@Test func aPageThatAnswersTooLateIsTreatedAsNoAnswer() async {
    var answers: [String] = []

    answerWithin(0.05, else: "timed out", { done in
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { done("the page") }
    }) { answers.append($0) }
    try? await Task.sleep(for: .milliseconds(400))

    #expect(answers == ["timed out"])
}

@MainActor
@Test func anAnswerInTimeIsTheOnlyOne() async {
    var answers: [String] = []

    answerWithin(0.05, else: "timed out", { done in done("the page") }) { answers.append($0) }
    try? await Task.sleep(for: .milliseconds(200))

    #expect(answers == ["the page"])
}
