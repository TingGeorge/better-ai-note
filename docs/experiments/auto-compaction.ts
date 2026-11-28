// Experiment: the auto-compaction window, and whether AUTO-compaction works with our memory
// adapter.
// Run from server/ so the installed SDK resolves:
//   bun ../docs/experiments/auto-compaction.ts window <model> [autoCompactWindow]
//   bun ../docs/experiments/auto-compaction.ts ask <noteFolder> <fillerRows> "<text>"
// "window" asks the CLI with getContextUsage() before any model turn (no tokens used).
// "ask" is one request through the server's real runAgent() and openMemory(), one process per
// request as in the app, with the window lowered to the minimum 100000 by a runQuery wrapper (the
// production constant is not touched). <fillerRows> inventory rows are appended to <text> to fill
// the context. Before each request memory.jsonl is copied to <noteFolder>/snapshots/, because the
// next open trims it. RAW=<file.jsonl> swaps in a store that reads and appends that file untrimmed,
// to compare what the SDK sends with and without the trim.
//
// Results (2026-11-28, SDK 0.3.332, Claude Code 2.1.332, signed in with the owner's subscription):
// - window: haiku, sonnet and opus all report a 1,000,000-token window (claude-*-5-5); with no
//   setting the threshold is 967,000. The reserve below the window is a fixed 33,000 on every model
//   and window: autoCompactWindow 300000 -> threshold 267000, 200000 -> 167000, 100000 -> 67000.
//   99999 is ignored (back to 1M / 967000). No 200K boundary was applied on these models.
// - ask (haiku, window 100000): three facts planted in request 1, then stock-list filler, one
//   process per request. Prompt tokens 29794, 52288, 63548, 66439; the next request (estimated
//   ~69K) compacted BY ITSELF before answering: status "compacting", boundary trigger "auto",
//   preTokens 67679 (threshold 67000), postTokens 2699, 5.3 s. runAgent returned "done", no
//   mirror_error, same session id.
// - The auto boundary has the manual shape (system:compact_boundary, compactMetadata with
//   preservedSegment and preservedMessages.uuids/allUuids; new field cumulativeDroppedTokens).
//   Kept: the last reply and the new request (with its attachment), written before the boundary.
//   Different from /compact: two attachments (session context, date) sit between the boundary and
//   the summary, so the summary's parentUuid is not the boundary. memory.ts required that and did
//   not trim (191834 bytes stayed). Fixed: the summary the boundary names
//   (preservedMessages.anchorUuid) must come after it, and every kept message must be in the file.
// - Next open trimmed memory.jsonl 191834 -> 38474 bytes. Resume from the trimmed file and from the
//   untrimmed copy (RAW) sent the same 8667 prompt tokens. Two resumes after the trim recalled all
//   three facts; cache_read 7775/8667 and 8640/8750.
// - The compacting request reported turns=2 and cache_read 3441 (only the system prompt and
//   tools): the first request after a compaction rebuilds the cache.
// - The first try used random word salad as filler: refused ("[bio]" safety classifier). The error
//   says to start a new session (not tried), and the refused turn was saved in memory.jsonl
//   (127643 bytes); hence the inventory filler.
// - total_cost_usd adds up across resumes (cost-state entries in the file). All runs together:
//   about 0.025 USD, about 400K prompt tokens, most of them cache reads (background calls such as
//   post_turn_summary not counted).
// Not run: compaction at the real 300000 (267000), on sonnet/opus, in a request with canvas tool
// calls or screenshots, a second auto-compaction of an already trimmed file; /compact's shape was
// not measured again here.
import { copyFile, mkdir } from "node:fs/promises";
import {
  query,
  type Options,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SessionStore,
  type SessionStoreEntry,
} from "@anthropic-ai/claude-agent-sdk";
import { runAgent } from "../../server/src/generate/agent.ts";
import { openMemory } from "../../server/src/generate/memory.ts";

const CLAUDE = `${Bun.env.HOME}/.local/bin/claude`;
const EXPERIMENT_WINDOW = 100_000;
const RULES =
  "You are a test assistant. Never use any tool. Keep replies to one short sentence. " +
  "End every reply with the word ROGER.";

const [mode, ...args] = process.argv.slice(2);

switch (mode) {
  case "window": {
    await windowFacts(args[0]!, args[1] ? Number(args[1]) : undefined);
    break;
  }
  case "ask": {
    await ask(args[0]!, Number(args[1]), args[2]!);
    break;
  }
  default:
    console.log(`unknown mode ${mode}`);
}

// What the CLI reports about the window before any model turn: a prompt that never yields
async function windowFacts(model: string, autoCompactWindow?: number) {
  const abortController = new AbortController();
  const settings: Record<string, unknown> = { autoMemoryEnabled: false };
  if (autoCompactWindow !== undefined) {
    settings.autoCompactWindow = autoCompactWindow;
  }
  const options: Options = {
    pathToClaudeCodeExecutable: CLAUDE,
    cwd: Bun.env.TMPDIR ?? "/tmp",
    settingSources: [],
    settings,
    model,
    tools: [],
    strictMcpConfig: true,
    permissionMode: "dontAsk",
    persistSession: false,
    abortController,
  };
  const q = query({
    prompt: (async function* () {
      await new Promise(() => {});
    })() as AsyncIterable<SDKUserMessage>,
    options,
  });
  await q.initializationResult();
  const usage = await q.getContextUsage({ detail: "summary" });
  const buffers = usage.categories.filter((category) => category.kind === "buffer");
  console.log(
    JSON.stringify({
      requested: model,
      window: autoCompactWindow ?? "none",
      model: usage.model,
      maxTokens: usage.maxTokens,
      rawMaxTokens: usage.rawMaxTokens,
      autoCompactThreshold: usage.autoCompactThreshold,
      isAutoCompactEnabled: usage.isAutoCompactEnabled,
      buffers: buffers.map((category) => `${category.id ?? category.name}=${category.tokens}`),
    }),
  );
  abortController.abort();
  try {
    for await (const _ of q) {
    }
  } catch (error) {
    // The abort above ends the stream with an error; printed so any other error shows too
    console.log(`stream ended: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function ask(folder: string, fillerRows: number, text: string) {
  Bun.env.CLAUDE_CODE_PATH ??= CLAUDE;
  const path = `${folder}/memory.jsonl`;
  await mkdir(`${folder}/snapshots`, { recursive: true });
  const before = await sizeOf(path);
  if (before > 0) {
    const snapshot = `${folder}/snapshots/before-${Date.now()}.jsonl`;
    await copyFile(path, snapshot);
    console.log(`snapshot ${snapshot}`);
  }

  // Opening trims; runAgent opens again and finds nothing more to trim
  await openMemory(folder);
  console.log(`memory.jsonl: ${before} bytes before open, ${await sizeOf(path)} after open`);

  const filler = fillerText(fillerRows, Date.now());
  const result = await runAgent(
    {
      rules: RULES,
      content: [{ type: "text", text: filler ? `${text}\n\n${filler}` : text }],
      noteFolder: folder,
      model: "haiku",
      signal: new AbortController().signal,
    },
    experimentQuery,
  );
  console.log(`runAgent: ${JSON.stringify(result)}`);
  console.log(`memory.jsonl: ${await sizeOf(path)} bytes after the request`);
}

// The real query() with the window lowered, and every message logged on the way to runAgent
function experimentQuery(params: Parameters<typeof query>[0]): Query {
  const options = { ...params.options! };
  options.settings = {
    ...(options.settings as object),
    autoCompactWindow: EXPERIMENT_WINDOW,
  };
  if (Bun.env.RAW) {
    options.sessionStore = rawStore(Bun.env.RAW);
  }

  const q = query({ ...params, options });
  const original = q[Symbol.asyncIterator].bind(q);
  q[Symbol.asyncIterator] = async function* () {
    for await (const message of { [Symbol.asyncIterator]: original }) {
      await logMessage(q, message);
      yield message;
    }
  } as never;
  return q;
}

async function logMessage(q: Query, m: SDKMessage) {
  if (m.type === "system" && m.subtype === "compact_boundary") {
    console.log(`COMPACT_BOUNDARY ${JSON.stringify(m.compact_metadata)}`);
    return;
  }
  if (m.type === "system" && (m.subtype === "status" || m.subtype === "mirror_error")) {
    console.log(`${m.subtype} ${JSON.stringify(m).slice(0, 300)}`);
    return;
  }
  if (m.type === "assistant") {
    for (const block of m.message.content) {
      if (block.type === "text") {
        console.log(`assistant: ${block.text.replaceAll("\n", " ").slice(0, 300)}`);
      }
    }
    return;
  }
  if (m.type === "result") {
    const u = m.usage;
    const prompt = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
    console.log(
      `RESULT ${m.subtype} turns=${m.num_turns} prompt=${prompt} input=${u.input_tokens} ` +
        `cache_read=${u.cache_read_input_tokens} cache_creation=${u.cache_creation_input_tokens} ` +
        `output=${u.output_tokens} cost=${m.total_cost_usd}`,
    );
    const usage = await q.getContextUsage({ detail: "summary" });
    console.log(
      `context after: total=${usage.totalTokens} window=${usage.rawMaxTokens} ` +
        `threshold=${usage.autoCompactThreshold}`,
    );
    return;
  }
  if (m.type === "system" && m.subtype === "init") {
    return;
  }
  console.log(`other ${m.type}/${"subtype" in m ? m.subtype : ""}`);
}

// Reads and appends one file as it is, with no trim
function rawStore(path: string): SessionStore {
  return {
    async append(_key, entries: SessionStoreEntry[]) {
      const file = Bun.file(path);
      const old = (await file.exists()) ? await file.text() : "";
      await Bun.write(path, old + entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    },
    async load() {
      const lines = (await Bun.file(path).text()).split("\n").filter(Boolean);
      return lines.map((line) => JSON.parse(line));
    },
  };
}

// A dull shop inventory, different on every run. (Random word salad was refused by a safety
// classifier on the first try, "[bio]".) One row is about 30 tokens.
function fillerText(rows: number, seed: number): string {
  const items = [
    "paper cups",
    "pencils",
    "tea towels",
    "flower pots",
    "notebooks",
    "candles",
    "mugs",
    "spoons",
    "baskets",
  ];
  const colours = "blue,green,white,yellow,grey,red".split(",");
  let state = seed % 2147483647;
  const lines: string[] = [];
  for (let row = 1; row <= rows; row++) {
    state = (state * 48271) % 2147483647;
    const item = items[state % items.length];
    const colour = colours[state % colours.length];
    const count = (state % 40) + 1;
    const price = ((state % 900) / 100 + 1).toFixed(2);
    lines.push(`Row ${row}: shelf ${(state % 12) + 1}, ${count} ${colour} ${item}, ${price} each.`);
  }
  return lines.join("\n");
}

async function sizeOf(path: string): Promise<number> {
  const file = Bun.file(path);
  return (await file.exists()) ? file.size : 0;
}
