// First: Excalidraw checks for canvas filters when it loads.
import "./canvasFilter";
import "./canvasEmoji";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./mac.css";
import { App } from "./App";
import { loadSession } from "./native";

const session = await loadSession();
// Replaces index.html's startup shell in the same commit (React clears the container).
createRoot(document.getElementById("root")!).render(
  <App session={session} />,
);
