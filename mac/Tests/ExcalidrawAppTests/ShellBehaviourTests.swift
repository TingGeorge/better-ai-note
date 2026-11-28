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
    // Caps Lock and the function-key flag do not change the shortcut
    #expect(goesToMenuFirst(key: "j", modifiers: [.command, .capsLock, .function]))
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
