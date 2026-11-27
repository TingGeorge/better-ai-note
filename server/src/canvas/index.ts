// The canvas module: the six canvas tools as an in-process MCP server (createSdkMcpServer,
// type "sdk"), all talking to the Invic app over one shared socket connection.
import { createSdkMcpServer, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { canvasTools, SERVER_INSTRUCTIONS } from "./tools.ts";

export const CANVAS_SERVER_NAME = "canvas";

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
