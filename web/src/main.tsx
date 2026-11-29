// First: Excalidraw checks for canvas filters when it loads.
import "./canvasFilter";
import "./canvasEmoji";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./mac.css";
import { App } from "./App";
import { loadSession } from "./native";

const session = await loadSession();
const root = document.getElementById("root");
if (!root) {
    throw new Error("index.html has no #root element to render the app into");
}

// Replaces index.html's startup shell in the same commit (React clears the container).
createRoot(root).render(<App session={session} />);
