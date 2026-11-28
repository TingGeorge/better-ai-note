// swift-tools-version:6.2
import PackageDescription

let package = Package(
    name: "ExcalidrawMac",
    platforms: [.macOS(.v26)],
    products: [
        // The app itself (AppKit + WKWebView; macOS only).
        .executable(name: "Invic", targets: ["ExcalidrawApp"]),
    ],
    targets: [
        .target(name: "BridgeCore"),
        .executableTarget(name: "ExcalidrawApp", dependencies: ["BridgeCore"]),
        // Note-folder rules and recent notes (swift test; no app, no files touched).
        .testTarget(name: "ExcalidrawAppTests", dependencies: ["ExcalidrawApp", "BridgeCore"]),
    ],
    // ponytail: Swift 6.2 tools default to Swift 6 mode (strict concurrency); keep 5 so this change is only the target.
    swiftLanguageModes: [.v5]
)
