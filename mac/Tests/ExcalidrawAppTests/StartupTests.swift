// Run: cd mac && swift test
// What the page gets before it runs (SchemeHandler.startupScript, likelyNoteFolder).
import Foundation
import JavaScriptCore
import Testing

@testable import ExcalidrawApp

@MainActor
@Test func theStartupScriptGivesThePageTheSessionUnchanged() throws {
    // Characters that break naive embedding: quotes, a backslash, a script end tag, U+2028, emoji
    let name = "Trip \"plan\" \\ </script> \u{2028} 🧭"
    let session = try JSONSerialization.data(withJSONObject: ["shellState": ["opening": ["name": name]]])
    let context = try #require(JSContext())
    context.evaluateScript("var window = {};")

    context.evaluateScript(SchemeHandler.startupScript(session: session))

    #expect(context.exception == nil)
    #expect(context.evaluateScript("window.__invicSession.shellState.opening.name").toString() == name)
}

@Test func onlyWhatOpensAsANoteWithoutAQuestionIsShownWhileItOpens() {
    let folder = URL(fileURLWithPath: "/Users/me/Desktop/Trip plan", isDirectory: true)
    let drawing = folder.appendingPathComponent("Trip plan.excalidraw")
    let names = ["Trip plan.excalidraw", memoryFileName]
    let loose = URL(fileURLWithPath: "/Users/me/Desktop/sketch.excalidraw")

    #expect(noteFolderOpened(by: folder, isFolder: true, names: names) == folder)
    #expect(noteFolderOpened(by: drawing, isFolder: false, names: names) == folder)
    #expect(noteFolderOpened(by: folder, isFolder: true, names: []) == folder, "an empty folder becomes a note")
    // A loose drawing asks to be moved into a folder first; a folder of other files is no note
    #expect(noteFolderOpened(by: loose, isFolder: false, names: ["sketch.excalidraw", "photo.jpg"]) == nil)
    #expect(noteFolderOpened(by: folder, isFolder: true, names: ["photo.jpg"]) == nil)
}
