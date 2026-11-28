// Run: cd mac && swift test
// Each test points INVIC_HOME at a new folder under $TMPDIR (left there, never deleted), so the
// real ~/Library/Application Support/Invic is never touched.
import Foundation
import Testing

@testable import ExcalidrawApp

private let scene = #"{"type":"excalidraw","version":2,"elements":[]}"#

/// A new, empty app folder for the next Store().
private func useNewAppFolder() throws -> URL {
    let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("invic-store-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    setenv("INVIC_HOME", folder.path, 1)
    return folder
}

/// A Store that was killed with unsaved changes in `drawing`, started again.
@MainActor
private func storeKilledWhileEditing(_ drawing: URL) -> Store {
    let before = Store()
    before.documentOpened(drawing, dirty: true)
    before.saveAutosave(scene: scene, for: drawing)
    before.noteOpened(drawing.deletingLastPathComponent())
    before.flush()
    return Store()
}

// INVIC_HOME is one process-wide variable: one test at a time
@Suite(.serialized)
@MainActor
struct StoreTests {
    @Test func dropsTheOldRecentFilesAndKeepsTheTheme() throws {
        let app = try useNewAppFolder()
        let old = #"{"open":[],"theme":"dark","recent":["/Users/me/Desktop/a.excalidraw"]}"#
        try Data(old.utf8).write(to: app.appendingPathComponent("state.json"))

        let store = Store()

        #expect(store.recentNotes.isEmpty)
        #expect(store.themePreference == "dark")
    }

    @Test func aFolderNotFoundLosesItsRowButNotItsRecoveryCopy() throws {
        _ = try useNewAppFolder()
        let note = URL(fileURLWithPath: "/Volumes/Unplugged/Trip", isDirectory: true)
        let drawing = note.appendingPathComponent("Trip.excalidraw")
        let store = storeKilledWhileEditing(drawing)
        #expect(store.recoveredScene(for: drawing) == scene)

        store.removeRecent(note)

        #expect(store.recentNotes.isEmpty)
        #expect(store.recoveredScene(for: drawing) == scene)
    }

    @Test func theNoteShownAtQuitIsRememberedForTheNextLaunchAndHomeClearsIt() throws {
        _ = try useNewAppFolder()
        let note = URL(fileURLWithPath: "/Users/me/Notes/Trip", isDirectory: true)

        let first = Store()
        first.noteShown(note)
        first.flush()
        let afterQuitWithNote = Store().lastOpenNote
        first.noteShown(nil)
        first.flush()
        let afterQuitAtHome = Store().lastOpenNote

        #expect(afterQuitWithNote == noteKey(note))
        #expect(afterQuitAtHome == nil)
    }

    @Test func aLaunchForgetsTheLastNoteBeforeItTriesToReopenIt() throws {
        _ = try useNewAppFolder()
        let note = URL(fileURLWithPath: "/Users/me/Notes/Trip", isDirectory: true)
        let quit = Store()
        quit.noteShown(note)
        quit.flush()

        let taken = Store().takeLastOpenNote()

        #expect(taken == noteKey(note))
        // What the launch after a crash or a hang on that note reads
        #expect(Store().lastOpenNote == nil)
    }

    @Test func clearingTheRecentNotesKeepsTheOpenNote() throws {
        _ = try useNewAppFolder()
        let store = Store()
        let open = URL(fileURLWithPath: "/Users/me/Notes/統計", isDirectory: true)
        store.noteOpened(open)
        store.noteOpened(URL(fileURLWithPath: "/Users/me/Notes/Trip", isDirectory: true))

        store.clearRecent(keeping: open)

        #expect(store.recentNotes.map(\.path) == [noteKey(open)])
    }

    @Test func aMovedDrawingKeepsItsRecoveryCopy() throws {
        _ = try useNewAppFolder()
        let loose = URL(fileURLWithPath: "/Users/me/Desktop/sketch.excalidraw")
        let moved = URL(fileURLWithPath: "/Users/me/Desktop/sketch/sketch.excalidraw")
        let store = storeKilledWhileEditing(loose)

        store.recoveryMoved(from: loose, to: moved)

        #expect(store.recoveredScene(for: moved) == scene)
        #expect(store.recoveredScene(for: loose) == nil)
    }

    @Test func aDrawingLostByThePageComesBackFromItsRecoveryCopy() throws {
        _ = try useNewAppFolder()
        let drawing = URL(fileURLWithPath: "/Users/me/Notes/Trip/Trip.excalidraw")
        let store = Store()
        store.documentOpened(drawing, dirty: true)
        store.saveAutosave(scene: scene, for: drawing)

        let kept = store.keepForRecovery(drawing)

        #expect(kept)
        #expect(store.recoveredScene(for: drawing) == scene)
    }

    @Test func aDrawingThatCouldNotBeSavedComesBackAfterAKill() throws {
        _ = try useNewAppFolder()
        let drawing = URL(fileURLWithPath: "/Users/me/Notes/Trip/Trip.excalidraw")
        let before = Store()
        before.documentOpened(drawing, dirty: false)

        before.saveAutosave(scene: scene, for: drawing)
        before.flush()
        let after = Store()

        #expect(after.recoveredScene(for: drawing) == scene)
    }

    @Test func aSaveThatWorksAgainDropsTheRecoveryCopy() throws {
        _ = try useNewAppFolder()
        let drawing = URL(fileURLWithPath: "/Users/me/Notes/Trip/Trip.excalidraw")
        let store = Store()
        store.documentOpened(drawing, dirty: false)
        store.saveAutosave(scene: scene, for: drawing)

        store.drawingSaved(drawing)

        // The older copy must not come back over the saved file when the page's process ends
        #expect(!store.keepForRecovery(drawing))
    }

    @Test func dontSaveAfterAFailedSaveKeepsTheChangesForTheNextOpen() throws {
        _ = try useNewAppFolder()
        let drawing = URL(fileURLWithPath: "/Users/me/Notes/Trip/Trip.excalidraw")
        let store = Store()
        store.documentOpened(drawing, dirty: false)
        store.saveAutosave(scene: scene, for: drawing)

        store.documentClosed(drawing)
        store.flush()
        let relaunched = Store()

        #expect(store.recoveredScene(for: drawing) == scene, "opened again in this session")
        #expect(relaunched.recoveredScene(for: drawing) == scene, "opened after a relaunch")
    }

    @Test func closingASavedDrawingDropsItsRecoveryCopy() throws {
        _ = try useNewAppFolder()
        let drawing = URL(fileURLWithPath: "/Users/me/Notes/Trip/Trip.excalidraw")
        let store = Store()
        store.documentOpened(drawing, dirty: false)
        store.saveAutosave(scene: scene, for: drawing)
        store.drawingSaved(drawing)

        store.documentClosed(drawing)
        store.flush()
        let relaunched = Store()

        #expect(store.recoveredScene(for: drawing) == nil)
        #expect(relaunched.recoveredScene(for: drawing) == nil)
    }

    @Test func settingsHaveTheDesignsDefaultsAndSurviveARestart() throws {
        let app = try useNewAppFolder()
        defer { try? FileManager.default.removeItem(at: app) }
        let first = Store()
        #expect(first.settings == Settings())

        var changed = first.settings
        changed.model = "opus"
        changed.claudeCodePath = "/opt/claude/bin/claude"
        changed.sttModel = "gpt-4o-transcribe"
        first.setSettings(changed)
        first.flush()
        let second = Store()

        #expect(second.settings == changed)
        #expect(second.settings.sttBaseURL == "https://api.openai.com/v1")
    }

    @Test func aStateFileFromBeforeSettingsGetsTheDefaultsAndDropsAnUnknownModel() throws {
        let app = try useNewAppFolder()
        defer { try? FileManager.default.removeItem(at: app) }
        let old = #"{"open":[],"theme":"light","notes":[],"model":"gpt-5"}"#
        try Data(old.utf8).write(to: app.appendingPathComponent("state.json"))

        let store = Store()

        #expect(store.settings == Settings())
        #expect(store.themePreference == "light")
    }

    @Test func aFolderReachedThroughASymlinkIsOneRecentNote() throws {
        let app = try useNewAppFolder()
        let real = app.appendingPathComponent("Notes/Trip", isDirectory: true)
        let link = app.appendingPathComponent("Shortcut", isDirectory: true)
        try FileManager.default.createDirectory(at: real, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: app.appendingPathComponent("Notes"))
        let store = Store()

        store.noteOpened(real)
        store.noteOpened(link.appendingPathComponent("Trip", isDirectory: true))

        #expect(store.recentNotes.count == 1)
    }
}
