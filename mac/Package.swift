// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ExcalidrawMac",
    platforms: [.macOS(.v13)],
    products: [
        // The app itself (AppKit + WKWebView; macOS only).
        .executable(name: "Invic", targets: ["ExcalidrawApp"]),
    ],
    targets: [
        .target(name: "BridgeCore"),
        .executableTarget(name: "ExcalidrawApp", dependencies: ["BridgeCore"]),
        // Note-folder rules and recent notes (swift test; no app, no files touched).
        .testTarget(name: "ExcalidrawAppTests", dependencies: ["ExcalidrawApp", "BridgeCore"]),
    ]
)
