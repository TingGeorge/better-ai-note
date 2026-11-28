// Experiment: can we do compaction ourselves? Rewrite the stored transcript as one summary entry plus
// the newest rounds kept whole, and resume the SDK from it.
// Run from server/ so the installed SDK resolves:
//   bun ../docs/experiments/self-compaction.ts dump <memory.jsonl>
//   bun ../docs/experiments/self-compaction.ts rounds <memory.jsonl...>     (per-round size and tokens)
//   bun ../docs/experiments/self-compaction.ts build <noteFolder>           (4 rounds, haiku)
//   bun ../docs/experiments/self-compaction.ts rewrite <from> <to> <variant> <firstKeptRound>
//   bun ../docs/experiments/self-compaction.ts ask <noteFolder> "<text>"
//   bun ../docs/experiments/self-compaction.ts window [autoCompactEnabled=false]
//   bun ../docs/experiments/self-compaction.ts summarize <memory.jsonl> <firstKeptRound>
// Env: CWD is the working directory for Claude Code (default: the note folder, which must exist);
// FILLER=<rows> pads the prompt; WINDOW=<n> sets autoCompactWindow.
// ENABLE_CLAUDEAI_MCP_SERVERS=false keeps the claude.ai connectors out.
//
// Results (2026-11-28, SDK 0.3.332, Claude Code 2.1.332, haiku, owner's subscription):
// - build: 4 rounds (R1 plain "bicycle is purple", R2 and R3 lookup_code tool calls with a code made
//   up at call time, R4 an image tool result). rewrite ... 3 drops R1+R2, keeps R3+R4 untouched.
//   The question asks a summary-only fact (card 5521), a kept-only detail (GREEN-LAMP-1098), the
//   swatch colour, and two dropped facts (bicycle, BLUE-KETTLE code) that must come back UNKNOWN.
// - Every variant resumed with no error and answered 5521 / GREEN-LAMP-1098 / orange / UNKNOWN /
//   UNKNOWN (none: card number UNKNOWN, as it has no summary): user, flagged (isCompactSummary),
//   boundary (compact_boundary + summary), dangling (first kept parentUuid left pointing at a dropped uuid),
//   bare (only type, uuid, parentUuid: null, sessionId, message), newsession (fresh sessionId on
//   every entry). Every variant also dropped the uuid-less bookkeeping lines (session-owner,
//   queue-operation, last-prompt, cost-state...) and still resumed. Prompt tokens 2314-2318 for
//   all; flagged and boundary render the same as user (the next run read the earlier one's cache
//   up to the per-run attachments).
// - Kept image is resent: bigimage (800x800 blue in the kept tool result) about +800 tokens (other
//   question, so not exact), and the model said "Blue" (formula w*h/750 = 853).
// - orphan (tool_use dropped, its tool_result kept): no error either; Claude Code silently drops the
//   orphan (about 80 tokens fewer). Do not rely on it.
// - After a rewrite the next request re-adds the session-start attachments (environment, model,
//   session_context with the account email, date, credential_org, prompt_snapshot) once, because
//   they went out with R1. Later resumes add only total_tokens_reminder.
// - bare, three resumes: chain walks from the newest entry back to our summary, 33 of 33 uuids,
//   no missing parent, one sessionId, no mirror_error; cache_read 2314/2651 and 2649/2788.
// - Second compaction of that already rewritten file (rewrite v-bare ... bare 5, final splitRounds):
//   old summary replaced, only the red-chair round kept; resume knew 5521 and RED-CHAIR-6468, green
//   lamp / swatch / bicycle UNKNOWN; the session-start attachments were re-added once again.
// - Not run: the fallback (fresh session + summary in the prompt), since the store approach works.
// - Our uuid on the streamed SDKUserMessage becomes the prompt entry's uuid (round marker).
// - Usage: result.usage sums every API call of the request (3507 for a tool round whose real
//   context was 1806). The context is the last assistant message's input + cache_read +
//   cache_creation (read it from the stream; streamed output_tokens are partial, the entries on
//   disk have the final ones). getContextUsage().totalTokens matched it on normal resumes (1806,
//   1989, 2367) and was 14-70 higher on the first resume after a rewrite: an estimate.
// - autoCompactEnabled: false -> isAutoCompactEnabled false, no threshold, window 1M, only a 3000
//   manual compact buffer. With window 100000 (threshold 67000 when on) a request at 88452 tokens
//   and the next at 88566 did not compact and recalled the word from the first.
// - summarize: one haiku query(), string prompt, tools [], persistSession false, maxTurns 1:
//   3.8 s, 1321 prompt tokens (about 1100 are Claude Code's own), 237 output (120 thinking),
//   0.0004 USD; no ~/.claude/projects folder for its cwd.
// - Real app transcripts (rounds): about 4.8K tokens before the first round (system prompt, six
//   canvas tools); a drawing round with a 1280x820 screenshot, get_scene and add_elements adds
//   about 3K; screenshots ~1.4K each. All real notes on this Mac are small (3-5 elements).
import { appendFile, mkdir } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import {
  createSdkMcpServer,
  query,
  tool,
  type Options,
  type SDKMessage,
  type SDKUserMessage,
  type SessionKey,
  type SessionStore,
  type SessionStoreEntry,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const CLAUDE = `${Bun.env.HOME}/.local/bin/claude`;
const RULES =
  "You are a test assistant. Keep replies to one or two short sentences. Use a tool only when the " +
  "user asks for it. Answer questions about earlier turns from memory, never by calling a tool.";

// Only in the summary we write, never said in any round
const SUMMARY_ONLY_FACT = "the user's library card number is 5521";
const SUMMARY_TEXT =
  "Summary of the earlier conversation: the user introduced themselves and said that " +
  `${SUMMARY_ONLY_FACT}. They asked to look up one code with the lookup_code tool. ` +
  "Nothing else of note happened.";

type Entry = SessionStoreEntry & Record<string, any>;

const [mode, ...args] = process.argv.slice(2);

switch (mode) {
  case "dump": {
    dump(await readEntries(args[0]!));
    break;
  }
  case "rounds": {
    for (const path of args) {
      roundStats(path, await readEntries(path));
    }
    break;
  }
  case "build": {
    await build(args[0]!);
    break;
  }
  case "rewrite": {
    await rewrite(args[0]!, args[1]!, args[2]!, Number(args[3]));
    break;
  }
  case "ask": {
    await ask(args[0]!, args[1]!);
    break;
  }
  case "window": {
    await windowFacts(args[0] === "true");
    break;
  }
  case "summarize": {
    await summarize(args[0]!, Number(args[1]));
    break;
  }
  default:
    console.log(`unknown mode ${mode}`);
}

async function readEntries(path: string): Promise<Entry[]> {
  const text = await Bun.file(path).text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

// One line per entry: what it is, how it links, which fields it has
function dump(entries: Entry[]) {
  for (const [index, entry] of entries.entries()) {
    const content = entry.message?.content;
    const blocks = Array.isArray(content)
      ? content.map((block: any) => block.type).join(",")
      : typeof content;
    const tag = entry.subtype ? `${entry.type}:${entry.subtype}` : entry.type;
    const usage = entry.message?.usage ? ` usage=${contextOf(entry.message.usage)}` : "";
    const keys = Object.keys(entry).sort().join(",");
    console.log(
      `${index} ${tag} uuid=${short(entry.uuid)} parent=${short(entry.parentUuid)} ` +
        `msgId=${entry.message?.id?.slice(-6) ?? "-"} blocks=${blocks}${usage} ${JSON.stringify(entry).length}B\n    keys=${keys}`,
    );
  }
}

function short(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 8) : String(value);
}

// The prompt size one API call saw: new input plus everything read from or written to the cache
function contextOf(usage: any): number {
  return (
    (usage.input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  );
}

// A round starts at the user entry of a new prompt. Every user entry of one request (the prompt,
// the "[Image: source …]" meta row, tool results, "[Request interrupted by user]") carries that
// request's promptId; only the prompt itself has promptSource ("sdk"). Assistant entries carry no
// promptId and simply follow. So tool_use / tool_result pairs never straddle a cut.
function splitRounds(entries: Entry[]): { head: Entry[]; rounds: Entry[][] } {
  const head: Entry[] = [];
  const rounds: Entry[][] = [];
  let currentPromptId: string | undefined;
  for (const entry of entries) {
    const isNewPrompt =
      entry.type === "user" && typeof entry.promptId === "string" && entry.promptId !== currentPromptId;
    if (isNewPrompt) {
      currentPromptId = entry.promptId;
      rounds.push([entry]);
      continue;
    }

    if (rounds.length === 0) {
      head.push(entry);
      continue;
    }

    rounds.at(-1)!.push(entry);
  }

  return { head, rounds };
}

// Per round: entries, bytes, images, and the prompt size of its first and last API call
function roundStats(path: string, entries: Entry[]) {
  const { head, rounds } = splitRounds(entries);
  console.log(`\n${path}\n  head: ${head.length} entries, ${bytesOf(head)} B`);
  for (const [index, round] of rounds.entries()) {
    const calls = new Map<string, any>();
    for (const entry of round) {
      if (entry.type === "assistant" && entry.message?.usage) {
        calls.set(entry.message.id, entry.message.usage);
      }
    }

    const usages = [...calls.values()];
    const first = usages.length ? contextOf(usages[0]) : 0;
    const last = usages.length ? contextOf(usages.at(-1)) : 0;
    const output = usages.reduce((sum, usage) => sum + (usage.output_tokens ?? 0), 0);
    const images = imagesIn(round);
    const tools = round
      .flatMap((entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []))
      .filter((block: any) => block.type === "tool_use");
    // The same tool_use can be written twice (streamed copy and final copy); count each id once
    const toolNames = [...new Map(tools.map((block: any) => [block.id, block.name])).values()].map(
      (name) => name.replace("mcp__canvas__", ""),
    );
    const prompt = promptText(round[0]!).slice(0, 50).replaceAll("\n", " ");
    console.log(
      `  round ${index + 1}: ${round.length} entries, ${bytesOf(round)} B, ` +
        `images ${images.map((image) => `${image.width}x${image.height}/${image.base64Bytes}B`).join(" ") || "none"}, ` +
        `calls ${usages.length}, context first=${first} last=${last} ` +
        `output=${output} tools=[${toolNames.join(",")}] "${prompt}"`,
    );
  }
}

function bytesOf(entries: Entry[]): number {
  return entries.reduce((sum, entry) => sum + JSON.stringify(entry).length + 1, 0);
}

function promptText(entry: Entry): string {
  const content = entry.message?.content;
  if (typeof content === "string") {
    return content;
  }

  return content.find((block: any) => block.type === "text")?.text ?? "";
}

// Every base64 PNG in the round (user images and images inside tool results), with its size
function imagesIn(round: Entry[]): { width: number; height: number; base64Bytes: number }[] {
  const found: { width: number; height: number; base64Bytes: number }[] = [];
  for (const entry of round) {
    if (entry.type !== "user" && entry.type !== "assistant") {
      continue;
    }

    const text = JSON.stringify(entry.message ?? {});
    for (const match of text.matchAll(/"data":"([A-Za-z0-9+/=]{200,})"/g)) {
      const header = Buffer.from(match[1]!.slice(0, 40), "base64");
      found.push({
        width: header.readUInt32BE(16),
        height: header.readUInt32BE(20),
        base64Bytes: match[1]!.length,
      });
    }
  }

  return found;
}

// A store that reads and appends one file as it is, and logs what the SDK appends
function fileStore(folder: string): SessionStore {
  const path = `${folder}/memory.jsonl`;
  return {
    async append(key: SessionKey, entries: SessionStoreEntry[]) {
      if (key.subpath) {
        console.log(`  SUBPATH append ${key.subpath} n=${entries.length}`);
        return;
      }

      const list = entries.map((entry: any) => {
        const tag = entry.subtype ? `${entry.type}:${entry.subtype}` : entry.type;
        return `${tag}(${short(entry.uuid)}<${short(entry.parentUuid)})`;
      });
      console.log(`  append session=${short(key.sessionId)} n=${entries.length}: ${list.join(" ")}`);
      await appendFile(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    },

    async load(key: SessionKey) {
      if (key.subpath) {
        return null;
      }

      const file = Bun.file(path);
      if (!(await file.exists())) {
        return null;
      }

      const entries = await readEntries(path);
      console.log(`  load session=${short(key.sessionId)}: ${entries.length} entries`);
      return entries;
    },
  };
}

// The session to resume: the last sessionId in the file
async function sessionIdIn(folder: string): Promise<string | undefined> {
  const file = Bun.file(`${folder}/memory.jsonl`);
  if (!(await file.exists())) {
    return undefined;
  }

  const entries = await readEntries(`${folder}/memory.jsonl`);
  return entries.findLast((entry) => typeof entry.sessionId === "string")?.sessionId;
}

// Two tiny tools: a code made up at call time (so only the transcript knows it) and a colour swatch
function testTools() {
  return createSdkMcpServer({
    name: "test",
    version: "1.0.0",
    tools: [
      tool("lookup_code", "Looks up the code for an item.", { item: z.string() }, async (input) => {
        const code = `${input.item.toUpperCase().replaceAll(" ", "-")}-${Math.floor(Math.random() * 9000 + 1000)}`;
        console.log(`  TOOL lookup_code(${input.item}) -> ${code}`);
        return { content: [{ type: "text", text: `The code is ${code}.` }] };
      }),
      tool("show_swatch", "Shows a colour swatch image.", {}, async () => {
        console.log("  TOOL show_swatch -> 64x64 solid orange PNG");
        const data = solidPng(64, 64, [255, 140, 0]).toString("base64");
        return { content: [{ type: "image", data, mimeType: "image/png" }] };
      }),
    ],
  });
}

// A solid-colour RGB PNG, so a tool can return an image without a file on disk
function solidPng(width: number, height: number, rgb: number[]): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill(rgb).flat())]);
  const pixels = deflateSync(Buffer.concat(Array(height).fill(row)));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const chunk = (type: string, body: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Bun.hash.crc32(typed));
    return Buffer.concat([length, typed, crc]);
  };
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

async function build(folder: string) {
  await mkdir(folder, { recursive: true });
  const prompts = [
    "Hello. A note for later: my bicycle is painted purple.",
    "Please look up the code for the item 'blue kettle' with the lookup_code tool.",
    "Please look up the code for the item 'green lamp' with the lookup_code tool.",
    "Please call show_swatch once and tell me the colour you see.",
  ];
  for (const text of prompts) {
    await ask(folder, text);
  }
}

// One request, one process, as the app does: resume from the store, send one message, read to the end
async function ask(folder: string, text: string) {
  const store = fileStore(folder);
  const resume = await sessionIdIn(folder);
  console.log(`\n>>> ${resume ? `resume ${short(resume)}` : "new session"}: ${text}`);

  const done = Promise.withResolvers<void>();
  // Our own id on the prompt, to see whether it becomes the transcript entry's uuid (a round marker)
  const roundUuid = crypto.randomUUID();
  console.log(`  our prompt uuid ${roundUuid}`);
  const message: SDKUserMessage = {
    type: "user",
    uuid: roundUuid,
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text: withFiller(text) }] },
  } as SDKUserMessage;
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield message;
    await done.promise;
  }

  const options: Options = {
    pathToClaudeCodeExecutable: CLAUDE,
    cwd: Bun.env.CWD ?? folder,
    settingSources: [],
    // WINDOW lowers the auto-compact window (minimum 100000) to see that the "off" setting holds
    settings: {
      autoMemoryEnabled: false,
      autoCompactEnabled: false,
      idleCompaction: false,
      ...(Bun.env.WINDOW ? { autoCompactWindow: Number(Bun.env.WINDOW) } : {}),
    },
    systemPrompt: RULES,
    model: "haiku",
    maxTurns: 4,
    tools: [],
    mcpServers: { test: testTools() },
    strictMcpConfig: true,
    allowedTools: ["mcp__test__lookup_code", "mcp__test__show_swatch"],
    permissionMode: "dontAsk",
    persistSession: true,
    sessionStore: store,
    resume,
    env: { ...process.env },
    stderr: (line: string) => {
      if (/error|refus|warn|compact|resume|not found/i.test(line)) {
        console.log(`  [stderr] ${line.trim().slice(0, 300)}`);
      }
    },
  };

  const started = Date.now();
  const q = query({ prompt: prompt(), options });
  const calls = new Map<string, any>();
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      if (m.type === "assistant") {
        calls.set(m.message.id, m.message.usage);
        for (const block of m.message.content) {
          if (block.type === "text") {
            console.log(`  assistant: ${block.text.replaceAll("\n", " ").slice(0, 300)}`);
          }
          if (block.type === "tool_use") {
            console.log(`  tool_use ${block.name} ${JSON.stringify(block.input)}`);
          }
        }
        continue;
      }
      if (m.type === "result") {
        const perCall = [...calls.values()].map(
          (usage) => `${contextOf(usage)}(read ${usage.cache_read_input_tokens}, new ${usage.cache_creation_input_tokens}, in ${usage.input_tokens}, out ${usage.output_tokens})`,
        );
        const u = m.usage;
        console.log(
          `  RESULT ${m.subtype} is_error=${m.is_error} turns=${m.num_turns} ms=${Date.now() - started} session=${short(m.session_id)}`,
        );
        console.log(`  per API call context: ${perCall.join(" | ")}`);
        console.log(
          `  result.usage sum: context=${contextOf(u)} read=${u.cache_read_input_tokens} new=${u.cache_creation_input_tokens} in=${u.input_tokens} out=${u.output_tokens}`,
        );
        const usage = await q.getContextUsage({ detail: "summary" });
        console.log(
          `  getContextUsage: total=${usage.totalTokens} window=${usage.rawMaxTokens} autoCompact=${usage.isAutoCompactEnabled} threshold=${usage.autoCompactThreshold}`,
        );
        if (m.subtype !== "success") {
          console.log(`  errors=${JSON.stringify((m as any).errors)}`);
        }
        done.resolve();
        continue;
      }
      if (m.type === "system" && m.subtype !== "init") {
        console.log(`  system:${m.subtype} ${JSON.stringify(m).slice(0, 300)}`);
      }
    }
  } catch (error) {
    console.log(`  THROWN ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    done.resolve();
  }
}

// FILLER=<rows> appends a dull shop inventory (about 30 tokens a row) to fill the context.
// (Random word salad was refused by a safety classifier in auto-compaction.ts.)
function withFiller(text: string): string {
  const rows = Number(Bun.env.FILLER ?? 0);
  const items = ["paper cups", "pencils", "tea towels", "flower pots", "notebooks", "candles", "mugs"];
  const lines: string[] = [];
  let state = Date.now() % 2147483647;
  for (let row = 1; row <= rows; row++) {
    state = (state * 48271) % 2147483647;
    lines.push(`Row ${row}: shelf ${(state % 12) + 1}, ${(state % 40) + 1} ${items[state % items.length]}, ${((state % 900) / 100 + 1).toFixed(2)} each.`);
  }

  return rows > 0 ? `${text}\n\n${lines.join("\n")}` : text;
}

// Rewrite a copy: rounds before <firstKeptRound> (1-based) are replaced by our summary entry.
// Variants:
//   none      no summary; first kept entry's parentUuid = null (control)
//   user      plain user entry (cloned envelope of the first round's prompt), kept chained after it
//   flagged   same, plus isCompactSummary: true
//   boundary  system compact_boundary + isCompactSummary user entry, kept chained after it
//   dangling  plain user entry, but the first kept entry keeps its old parentUuid (now missing)
//   bare      plain user entry with only type, uuid, parentUuid, sessionId, message
//   newsession  "user" with a new sessionId on every entry
async function rewrite(from: string, to: string, variant: string, firstKeptRound: number) {
  await mkdir(to, { recursive: true });
  const entries = await readEntries(`${from}/memory.jsonl`);
  const { rounds } = splitRounds(entries);
  const dropped = rounds.slice(0, firstKeptRound - 1).flat();
  const kept = structuredClone(rounds.slice(firstKeptRound - 1).flat());
  const template = rounds[0]![0]!;
  let sessionId = template.sessionId as string;
  if (variant === "newsession") {
    sessionId = crypto.randomUUID();
    for (const entry of kept) {
      entry.sessionId = sessionId;
    }
  }

  const summaryUuid = crypto.randomUUID();
  const summary: Entry = {
    ...structuredClone(template),
    uuid: summaryUuid,
    parentUuid: null,
    sessionId,
    timestamp: new Date(Date.parse(kept[0]!.timestamp as string) - 1000).toISOString(),
    message: { role: "user", content: [{ type: "text", text: SUMMARY_TEXT }] },
  };
  delete summary.promptId;

  let head: Entry[] = [summary];
  if (variant === "none") {
    head = [];
  }
  if (variant === "flagged") {
    summary.isCompactSummary = true;
  }
  if (variant === "bare") {
    head = [
      {
        type: "user",
        uuid: summaryUuid,
        parentUuid: null,
        sessionId,
        message: summary.message,
      },
    ];
  }
  if (variant === "boundary") {
    const boundaryUuid = crypto.randomUUID();
    head = [
      {
        type: "system",
        subtype: "compact_boundary",
        uuid: boundaryUuid,
        parentUuid: null,
        sessionId,
        timestamp: summary.timestamp,
        isSidechain: false,
        isMeta: false,
        level: "info",
        content: "Conversation compacted",
        compactMetadata: { trigger: "manual", preTokens: 0 },
      },
      { ...summary, parentUuid: boundaryUuid, isCompactSummary: true, isVisibleInTranscriptOnly: true },
    ];
  }

  // A kept image tool result turned into text, to see from the token count whether images are resent
  if (variant === "bigimage") {
    const data = solidPng(800, 800, [0, 0, 255]).toString("base64");
    for (const entry of kept) {
      for (const block of Array.isArray(entry.message?.content) ? entry.message.content : []) {
        for (const part of block.type === "tool_result" && Array.isArray(block.content) ? block.content : []) {
          if (part.type === "image") {
            part.source.data = data;
          }
        }
      }
    }
  }
  if (variant === "noimage") {
    for (const entry of kept) {
      for (const block of Array.isArray(entry.message?.content) ? entry.message.content : []) {
        if (block.type === "tool_result" && Array.isArray(block.content)) {
          block.content = block.content.map((part: any) =>
            part.type === "image" ? { type: "text", text: "[image removed]" } : part,
          );
        }
      }
    }
  }

  // A broken rewrite: the first kept tool call dropped, its tool result left behind
  if (variant === "orphan") {
    const callIndex = kept.findIndex((entry) => entry.message?.content?.[0]?.type === "tool_use");
    const call = kept[callIndex]!;
    const next = kept.find((entry) => entry.parentUuid === call.uuid)!;
    next.parentUuid = call.parentUuid;
    kept.splice(callIndex, 1);
  }

  const firstKept = kept[0]!;
  const lastHead = head.at(-1);
  if (variant !== "dangling") {
    firstKept.parentUuid = lastHead?.uuid ?? null;
  }

  const result = [...head, ...kept];
  await Bun.write(`${to}/memory.jsonl`, result.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  console.log(
    `${variant}: dropped ${dropped.length} entries (rounds 1..${firstKeptRound - 1}), wrote ${head.length} head + ${kept.length} kept; ` +
      `first kept ${short(firstKept.uuid)} parent=${short(firstKept.parentUuid)}`,
  );
}

// What the CLI reports about auto-compaction before any model turn: a prompt that never yields
async function windowFacts(autoCompactEnabled: boolean) {
  const abortController = new AbortController();
  const q = query({
    prompt: (async function* () {
      await new Promise(() => {});
    })() as AsyncIterable<SDKUserMessage>,
    options: {
      pathToClaudeCodeExecutable: CLAUDE,
      cwd: Bun.env.TMPDIR ?? "/tmp",
      settingSources: [],
      settings: { autoMemoryEnabled: false, autoCompactEnabled, autoCompactWindow: 300_000 },
      model: "haiku",
      tools: [],
      strictMcpConfig: true,
      permissionMode: "dontAsk",
      persistSession: false,
      abortController,
    },
  });
  await q.initializationResult();
  const usage = await q.getContextUsage({ detail: "summary" });
  console.log(
    JSON.stringify({
      autoCompactEnabled,
      window: usage.rawMaxTokens,
      isAutoCompactEnabled: usage.isAutoCompactEnabled,
      autoCompactThreshold: usage.autoCompactThreshold,
      buffers: usage.categories
        .filter((category) => category.kind === "buffer")
        .map((category) => `${category.id ?? category.name}=${category.tokens}`),
    }),
  );
  abortController.abort();
  try {
    for await (const _ of q) {
    }
  } catch {
    // The abort above ends the stream with an error
  }
}

// The summarizer: one Haiku call, no tools, no session on disk. Input = old summary + dropped
// rounds rendered as text (images and tool results become short placeholders).
async function summarize(path: string, firstKeptRound: number) {
  const entries = await readEntries(path);
  const { rounds } = splitRounds(entries);
  const transcript = rounds
    .slice(0, firstKeptRound - 1)
    .map((round, index) => `## Round ${index + 1}\n${renderRound(round)}`)
    .join("\n\n");
  const prompt =
    `<old_summary>\n${SUMMARY_TEXT}\n</old_summary>\n\n<rounds>\n${transcript}\n</rounds>\n\n` +
    "Write the new summary.";
  console.log(`summarizer input: ${prompt.length} chars\n${prompt}\n---`);

  const started = Date.now();
  for await (const m of query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: CLAUDE,
      cwd: Bun.env.CWD ?? Bun.env.TMPDIR ?? "/tmp",
      settingSources: [],
      settings: { autoMemoryEnabled: false },
      systemPrompt:
        "You update the memory of a drawing assistant. Merge the old summary and the rounds into one " +
        "short summary: facts the user stated, requests, what was drawn or found. Plain text, under 200 words.",
      model: "haiku",
      tools: [],
      strictMcpConfig: true,
      maxTurns: 1,
      permissionMode: "dontAsk",
      persistSession: false,
    },
  })) {
    if (m.type === "result") {
      const u = m.usage;
      console.log(`summary (${Date.now() - started} ms, turns=${m.num_turns}, ${m.subtype}):\n${m.subtype === "success" ? m.result : JSON.stringify(m)}`);
      console.log(
        `usage: context=${contextOf(u)} read=${u.cache_read_input_tokens} new=${u.cache_creation_input_tokens} in=${u.input_tokens} out=${u.output_tokens} cost=${m.total_cost_usd}`,
      );
      console.log(`modelUsage: ${JSON.stringify(m.modelUsage)}`);
    }
  }
}

function renderRound(round: Entry[]): string {
  const lines: string[] = [];
  for (const entry of round) {
    if (entry.type !== "user" && entry.type !== "assistant") {
      continue;
    }

    const content = entry.message?.content;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
    for (const block of blocks) {
      if (block.type === "text") {
        lines.push(`${entry.type}: ${block.text}`);
      }
      if (block.type === "tool_use") {
        lines.push(`tool call ${block.name} ${JSON.stringify(block.input)}`);
      }
      if (block.type === "image") {
        lines.push(`${entry.type}: [image]`);
      }
      if (block.type === "tool_result") {
        const parts = Array.isArray(block.content) ? block.content : [{ type: "text", text: block.content }];
        const text = parts.map((part: any) => (part.type === "text" ? part.text : `[${part.type}]`)).join(" ");
        lines.push(`tool result: ${text}`);
      }
    }
  }

  return lines.join("\n");
}
