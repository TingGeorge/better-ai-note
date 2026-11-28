// Run: cd mac && swift test
// What the page gets before it runs (SchemeHandler.startupScript, noteFolderOpened).
import BridgeCore
import Foundation
import JavaScriptCore
import Testing

@testable import ExcalidrawApp

// In StoreTests' suite: Store() reads INVIC_HOME, one process-wide variable.
extension StoreTests {
    @Test func theStartupScriptGivesThePageTheSessionAsDataOnly() throws {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("invic-startup-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        setenv("INVIC_HOME", folder.path, 1)
        // Text that breaks naive embedding (quotes, a backslash, a script end tag, U+2028, emoji),
        // and text that runs if the session were pasted in as code
        let name = "Trip \"plan\" \\ </script> \u{2028} 🧭 \"});window.ran=true;({\""
        let session = Store().sessionJSON(shellState: ["opening": ["name": .string(name)]])
        let context = try #require(JSContext())
        context.evaluateScript("""
            var window = {};
            var custom = {};
            var document = { documentElement: { style: { setProperty: (k, v) => { custom[k] = v; } } } };
            """)

        context.evaluateScript(SchemeHandler.startupScript(session: session, trafficLightsEnd: 70.5))

        #expect(context.exception == nil)
        #expect(context.evaluateScript("window.__invicSession.shellState.opening.name").toString() == name)
        #expect(context.evaluateScript("window.ran").isUndefined)
        #expect(context.evaluateScript("'library' in window.__invicSession").toBool() == false)
        #expect(context.evaluateScript("custom['--mac-traffic-lights-end']").toString() == "70.5px")
    }
}

/// Text in the session that is not JSON (it once held page-provided text as it was) never runs.
@MainActor
@Test func aSessionThatIsNotJSONIsNeverRun() throws {
    let context = try #require(JSContext())
    context.evaluateScript("var window = {};")

    context.evaluateScript(SchemeHandler.startupScript(session: Data("[]; window.ran = true".utf8), trafficLightsEnd: 70))

    #expect(context.exception != nil, "JSON.parse refuses it")
    #expect(context.evaluateScript("window.ran").isUndefined)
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
