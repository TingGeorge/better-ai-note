// First: Excalidraw checks for canvas filters when it loads.
import "./canvasFilter";
import "./canvasEmoji";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./mac.css";
import { App } from "./App";
import { loadSession } from "./native";

/** Long enough for the first render and index.html's 150 ms startup fade. */
const STARTUP_FADE_DONE_MS = 1000;

const session = await loadSession();
// Replaces index.html's startup shell in the same commit (React clears the container).
createRoot(document.getElementById("root")!).render(
  <App session={session} />,
);
// Only the first screen fades in what the shell could not draw; later screens show at once.
// ponytail: a timer, not the end of the fade; a Home row mounted within this second fades too
setTimeout(() => document.documentElement.removeAttribute("data-startup"), STARTUP_FADE_DONE_MS);
