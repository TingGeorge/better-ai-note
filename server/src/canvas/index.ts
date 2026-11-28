// The canvas module: the six canvas tools as an in-process MCP server (createSdkMcpServer,
// type "sdk"), all talking to the Invic app over one shared socket connection.
import {
    createSdkMcpServer,
    type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import { callApp } from "./app-socket.ts";
import { canvasTools, SERVER_INSTRUCTIONS } from "./tools.ts";

export const CANVAS_SERVER_NAME = "canvas";

// The status messages in the order they were asked for: the app handles each line on its own
let statusSent: Promise<unknown> = Promise.resolve();
// The app answers a status message at once; one that is never answered must not hold up the rest
const STATUS_ANSWER_MS = 1_000;

/** The names the agent sees, e.g. "mcp__canvas__get_scene". */
export const CANVAS_TOOL_NAMES: readonly string[] = canvasTools.map(
    (canvasTool) => `mcp__${CANVAS_SERVER_NAME}__${canvasTool.name}`,
);

/**
 * A new server object on every call: one object can serve only one query (a second query given
 * the same object silently gets no canvas tools). All of them share the one socket connection.
 */
export function createCanvasMcpServer(): McpSdkServerConfigWithInstance {
    return createSdkMcpServer({
        name: CANVAS_SERVER_NAME,
        version: "1.0.0",
        instructions: SERVER_INSTRUCTIONS,
        tools: canvasTools,
    });
}

/**
 * Tells the page whether the running AI request is only waiting for the note's memory to be
 * organized: its working pill then reads "Organizing memory…" (page method memory_status, see
 * CanvasController.swift). Each message is sent after the app answered the one before, or after
 * 1 s without an answer. Never waits and never throws: without the app there is nobody to tell.
 */
export function showOrganizingMemory(isOrganizing: boolean): void {
    statusSent = statusSent
        .then(() => {
            const params = { organizing: isOrganizing };
            return callApp("memory_status", params, AbortSignal.timeout(STATUS_ANSWER_MS));
        })
        .catch((error) => {
            console.error(
                `The page was not told that the memory is organizing=${isOrganizing}: ${error}`,
            );
        });
}
