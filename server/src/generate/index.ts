// The generate module: one AI request, from the JSON body to the answer.
// Design: docs/backend-architecture.html, section 3.
import { type AgentResult, runAgent } from "./agent.ts";
import { buildPrompt } from "./prompt.ts";
import { parseGenerateBody } from "./request-body.ts";
import { logAndAnswer } from "./respond.ts";

const ENDPOINT = "/generate";

// Two requests at once would write the same memory file. One note is open at a time, so one
// request at a time for the whole server is enough.
let isRunning = false;

/**
 * POST /generate: checks the body, runs the agent on the note (a client that disconnects
 * cancels it), writes one log line for every request and answers `{ status: "done", message }`
 * or `{ error, message }`. `run` is runAgent; tests pass a fake.
 */
export async function generate(request: Request, run = runAgent): Promise<Response> {
  const startedAt = Date.now();

  const parsed = await parseGenerateBody(request);
  if ("problem" in parsed) {
    return logAndAnswer({
      endpoint: ENDPOINT,
      request: "",
      selectedCount: 0,
      hasScreenshot: false,
      toolsUsed: [],
      turns: null,
      durationMs: Date.now() - startedAt,
      model: "",
      cacheReadInputTokens: null,
      outcome: "bad_request",
      message: parsed.problem,
    });
  }

  const { body } = parsed;
  const asked = {
    endpoint: ENDPOINT,
    request: body.request,
    selectedCount: body.selectedIds.length,
    hasScreenshot: body.screenshot !== undefined,
  };

  // No await between the check and the set, so a second request can never slip in
  if (isRunning) {
    return logAndAnswer({
      ...asked,
      toolsUsed: [],
      turns: null,
      durationMs: Date.now() - startedAt,
      model: body.model,
      cacheReadInputTokens: null,
      outcome: "busy",
      message: "Another AI request is still running",
    });
  }

  isRunning = true;
  let result: AgentResult;
  try {
    const { rules, content } = buildPrompt(body);
    result = await run({
      rules,
      content,
      noteFolder: body.noteFolder,
      model: body.model,
      signal: request.signal,
    });
  } catch (error) {
    // runAgent reports failures as outcomes, so this is a bug (e.g. query() throwing at once);
    // the shell still gets the usual JSON and the log still gets its line
    result = {
      outcome: "agent_failed",
      message: `The agent crashed: ${error instanceof Error ? error.message : String(error)}`,
      toolsUsed: [],
      turns: null,
      cacheReadInputTokens: null,
      model: body.model,
    };
  } finally {
    // Only now: runAgent returns after Claude Code has ended and the memory is written
    isRunning = false;
  }

  return logAndAnswer({
    ...asked,
    toolsUsed: result.toolsUsed,
    turns: result.turns,
    durationMs: Date.now() - startedAt,
    model: result.model,
    cacheReadInputTokens: result.cacheReadInputTokens,
    outcome: result.outcome,
    message: result.message,
  });
}
