// Run: cd mac && swift test
// The window's pure decisions: which shortcuts the menu bar gets first, and the like.
import AppKit
import BridgeCore
import Testing
import WebKit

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

@Test func aPageCrashIsALoopOnlyWhileTheNoteInvicReopenedLoadsOrSoonAfter() {
    let loadedAt: TimeInterval = 1_000

    // At Home, or on a note the user opened: however close to the last crash
    #expect(!isCrashLoop(.none, now: loadedAt))
    // However long the reopened note takes to load
    #expect(isCrashLoop(.loading, now: loadedAt + 3600))
    #expect(isCrashLoop(.loaded(at: loadedAt), now: loadedAt + 9.9))
    #expect(!isCrashLoop(.loaded(at: loadedAt), now: loadedAt + 10))
}

@Test func aRelaunchReopensTheLastNoteWhateverTheMacSaysAboutWindows() {
    let trip = "/Users/me/Notes/Trip"
    let tripDrawing = URL(fileURLWithPath: trip, isDirectory: true).appendingPathComponent("Trip.excalidraw")
    let launch = { (lastOpenNote: String?) in
        noteToReopenAtLaunch(lastOpenNote: lastOpenNote, launchedToOpen: false) { _ in
            ["Trip.excalidraw", "memory.jsonl"]
        }
    }

    #expect(launch(trip) == tripDrawing)
    // Home was shown at the quit
    #expect(launch(nil) == nil)
}

@Test func aNoteOpenedFromFinderOrAFolderGoneWinsOverTheLastNote() {
    let trip = "/Users/me/Notes/Trip"

    let fromFinder = noteToReopenAtLaunch(lastOpenNote: trip, launchedToOpen: true) { _ in ["Trip.excalidraw"] }
    let folderGone = noteToReopenAtLaunch(lastOpenNote: trip, launchedToOpen: false) { _ in nil }

    #expect(fromFinder == nil)
    #expect(folderGone == nil)
}

@Test func aRelaunchNeverReopensANoteWithoutItsDrawing() {
    let reopened = { (names: [String]) in
        noteToReopenAtLaunch(lastOpenNote: "/Users/me/Notes/Trip", launchedToOpen: false) { _ in names }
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

/// What openInPlace did, in order, with a save that answers `saved` (false: the user chose Cancel)
/// and a read that gives `read` (nil: overtaken).
private func stepsTaken(
    writingFirst blankScene: String? = nil, read: Result<String, BridgeError>? = .success("next"), saved: Bool = true
) -> (steps: [String], answers: [BridgeError?]) {
    var steps: [String] = []
    var answers: [BridgeError?] = []
    let fake = NoteOpenSteps(
        read: { done in
            steps.append("read")
            done(read)
        },
        saveShown: { done in
            steps.append("save")
            done(saved)
        },
        writeBlank: { scene in
            steps.append("write \(scene)")
            return nil
        },
        load: { params, done in
            steps.append("load \(params)")
            done(nil)
        })

    openInPlace(writingFirst: blankScene, fake) { answers.append($0) }

    return (steps, answers)
}

@Test func switchingNotesReadsTheNextDrawingFirstThenSavesTheNoteShownOnce() {
    // A failed save whose Don't Save leaves the note edited: a second save would ask again
    let taken = stepsTaken()

    #expect(taken.steps == ["read", "save", "load next"])
    #expect(taken.answers.count == 1)
}

@Test func anOpenOvertakenDuringItsReadNeitherSavesNorLoads() {
    let overtaken = stepsTaken(read: nil)
    let unreadable = stepsTaken(read: .failure(BridgeError("no permission")))
    let cancelled = stepsTaken(saved: false)

    #expect(overtaken.steps == ["read"])
    #expect(unreadable.steps == ["read"])
    #expect(unreadable.answers.first??.description == "no permission")
    #expect(cancelled.steps == ["read", "save"])
}

@Test func aNewNoteSavesTheNoteShownBeforeItsBlankDrawingIsWritten() {
    let created = stepsTaken(writingFirst: "blank")
    let cancelled = stepsTaken(writingFirst: "blank", saved: false)

    #expect(created.steps == ["save", "write blank", "read", "load next"])
    #expect(cancelled.steps == ["save"])
}

@Test func closeAndQuitOvertakeAnOpenStillReadingItsDrawing() throws {
    var switching = NoteSwitch()
    let started = switching.startOpen()
    let open = try #require(started)
    switching.isReadingDrawing = true

    let closed = switching.startClose()

    #expect(closed)
    #expect(!switching.isCurrent(open))

    switching.end()
    let startedNext = switching.startOpen()
    let next = try #require(startedNext)
    switching.isReadingDrawing = true
    let quits = switching.dropOpenBeingRead()

    #expect(quits)
    #expect(!switching.isSwitching)
    #expect(!switching.isCurrent(next))
}

@Test func pastTheReadNothingElseStarts() throws {
    var switching = NoteSwitch()
    let started = switching.startOpen()
    let open = try #require(started)

    let anotherOpen = switching.startOpen()
    let close = switching.startClose()
    let quit = switching.dropOpenBeingRead()

    #expect(anotherOpen == nil)
    #expect(!close)
    #expect(!quit)
    #expect(switching.isCurrent(open))
    #expect(switching.isSwitching)
}

@Test func windowCloseClosesAPanelFirstThenTheNoteThenTheWindow() {
    #expect(windowCloseTarget(panelOpen: true, noteOpen: true) == .panel)
    #expect(windowCloseTarget(panelOpen: true, noteOpen: false) == .panel)
    #expect(windowCloseTarget(panelOpen: false, noteOpen: true) == .note)
    #expect(windowCloseTarget(panelOpen: false, noteOpen: false) == .window)
}

@Test func theWindowFollowsTheThemePreferenceAndUnderSystemTheMac() {
    #expect(windowAppearanceName(forThemePreference: "dark") == .darkAqua)
    #expect(windowAppearanceName(forThemePreference: "light") == .aqua)
    // Left to the Mac, so the page's prefers-color-scheme keeps following it
    #expect(windowAppearanceName(forThemePreference: "system") == nil)
}

@Test func beforeThePagePaintsTheWindowHasThePagesColour() {
    let hex = { (name: NSAppearance.Name) -> String in
        var text = ""
        NSAppearance(named: name)!.performAsCurrentDrawingAppearance {
            let c = NSColor.pageWindow.usingColorSpace(.sRGB)!
            let parts = [c.redComponent, c.greenComponent, c.blueComponent].map { Int(($0 * 255).rounded()) }
            text = parts.map { String(format: "%02X", $0) }.joined()
        }
        return text
    }
    #expect(hex(.aqua) == "FFFFFF")
    #expect(hex(.darkAqua) == "1E1E20")
}

@Test func theMacsLookIsNamedAsThePageNamesIt() {
    #expect(pageTheme(of: NSAppearance(named: .aqua)!) == "light")
    #expect(pageTheme(of: NSAppearance(named: .darkAqua)!) == "dark")
    #expect(pageTheme(of: NSAppearance(named: .accessibilityHighContrastDarkAqua)!) == "dark")
}

// A key WKWebView does not have would stop the app at launch (NSUnknownKeyException)
@MainActor @Test func theWebViewCanDrawNoBackgroundOfItsOwn() {
    let webView = WKWebView()
    webView.setValue(false, forKey: "drawsBackground")
    #expect(webView.value(forKey: "drawsBackground") as? Bool == false)
}
