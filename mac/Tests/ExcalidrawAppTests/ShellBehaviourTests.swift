// Run: cd mac && swift test
// The window's pure decisions: which shortcuts the menu bar gets first, and the like.
import AppKit
import Testing

@testable import ExcalidrawApp

@Test func menuShortcutsGoToTheMenuBeforeThePage() {
    #expect(goesToMenuFirst(key: "f", modifiers: [.control, .command]))
    #expect(goesToMenuFirst(key: "s", modifiers: [.control, .command]))
    #expect(goesToMenuFirst(key: "n", modifiers: .command))
    #expect(goesToMenuFirst(key: "o", modifiers: .command))
    #expect(goesToMenuFirst(key: ",", modifiers: .command))
    // Caps Lock (an upper-case key) and the function-key flag do not change the shortcut
    #expect(goesToMenuFirst(key: "F", modifiers: [.control, .command, .capsLock]))
    #expect(goesToMenuFirst(key: "j", modifiers: [.command, .function]))
}

@Test func textEditingAndThePagesOwnShortcutsStayWithThePage() {
    for key in ["z", "x", "c", "v", "a", "f", "s", "w", "."] {
        #expect(!goesToMenuFirst(key: key, modifiers: .command))
    }
    #expect(!goesToMenuFirst(key: "Z", modifiers: [.command, .shift]))
    #expect(!goesToMenuFirst(key: "N", modifiers: [.command, .shift]))
    #expect(!goesToMenuFirst(key: "n", modifiers: [.command, .option]))
    #expect(!goesToMenuFirst(key: "f", modifiers: .control))
}

@Test func aSecondPageCrashWithinTenSecondsIsALoop() {
    let first = Date(timeIntervalSince1970: 1_000_000)

    #expect(!isCrashLoop(previousCrash: nil, now: first))
    #expect(isCrashLoop(previousCrash: first, now: first.addingTimeInterval(3)))
    #expect(isCrashLoop(previousCrash: first, now: first.addingTimeInterval(9.9)))
    #expect(!isCrashLoop(previousCrash: first, now: first.addingTimeInterval(10)))
    #expect(!isCrashLoop(previousCrash: first, now: first.addingTimeInterval(3600)))
}

@Test func aRelaunchReopensTheLastNoteOnlyWhenTheMacKeepsWindows() {
    let trip = "/Users/me/Notes/Trip"
    let tripDrawing = URL(fileURLWithPath: trip, isDirectory: true).appendingPathComponent("Trip.excalidraw")
    let launch = { (lastOpenNote: String?, keepsWindows: Bool) in
        noteToReopenAtLaunch(
            lastOpenNote: lastOpenNote, keepsWindows: keepsWindows, launchedToOpen: false,
            names: { _ in ["Trip.excalidraw", "memory.jsonl"] })
    }

    #expect(launch(trip, true) == tripDrawing)
    // "Close windows when quitting an application" on (the macOS default)
    #expect(launch(trip, false) == nil)
    // Home was shown at the quit
    #expect(launch(nil, true) == nil)
}

@Test func aNoteOpenedFromFinderOrAFolderGoneWinsOverTheLastNote() {
    let trip = "/Users/me/Notes/Trip"
    let fine: (URL) -> [String]? = { _ in ["Trip.excalidraw"] }

    let fromFinder = noteToReopenAtLaunch(lastOpenNote: trip, keepsWindows: true, launchedToOpen: true, names: fine)
    let folderGone = noteToReopenAtLaunch(lastOpenNote: trip, keepsWindows: true, launchedToOpen: false) { _ in nil }

    #expect(fromFinder == nil)
    #expect(folderGone == nil)
}

@Test func aRelaunchNeverReopensANoteWithoutItsDrawing() {
    let reopened = { (names: [String]) in
        noteToReopenAtLaunch(lastOpenNote: "/Users/me/Notes/Trip", keepsWindows: true, launchedToOpen: false) { _ in
            names
        }
    }

    // A folder holding only the AI's memory would get a blank drawing written into it (.missing)
    #expect(reopened(["memory.jsonl"]) == nil)
    #expect(reopened([]) == nil)
    // In iCloud, not downloaded yet
    #expect(reopened([".Trip.excalidraw.icloud"]) == nil)
}

@Test func aFolderThatCannotBeListedGivesNothing() {
    let folder = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)

    #expect(contentsOfFolder(folder, within: 5) != nil)
    #expect(contentsOfFolder(URL(fileURLWithPath: "/no/such/folder"), within: 5) == nil)
}

@Test func newNoteSuggestsTheFirstNameNotTakenInTheFolder() {
    #expect(uniqueNoteName("Untitled note", notIn: ["Trip", ".DS_Store"]) == "Untitled note")
    #expect(uniqueNoteName("Untitled note", notIn: ["Untitled note"]) == "Untitled note 2")
    // Any letter case is taken; "… 3.excalidraw" is another name than "… 3"
    let taken = ["untitled NOTE", "Untitled note 2", "Untitled note 3.excalidraw", "Untitled note 4"]
    #expect(uniqueNoteName("Untitled note", notIn: taken) == "Untitled note 3")
}

@Test func newNoteTreatsNFCAndNFDSpellingsAsTheSameName() {
    // "Café" as stored on disk (NFD) against the suggestion typed as NFC
    #expect(uniqueNoteName("Caf\u{E9}", notIn: ["Cafe\u{301}"]) == "Caf\u{E9} 2")
}
