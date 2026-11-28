// Experiments for part 2c: what the SDK writes to a SessionStore, what compaction does to it,
// and whether trimming everything before the compaction summary still lets a session resume.
// Run from server/ so the installed SDK resolves:
//   bun ../docs/experiments/memory-compaction.ts commands
//   bun ../docs/experiments/memory-compaction.ts ask <noteFolder> "<text>" [image.png]
//   bun ../docs/experiments/memory-compaction.ts measure <noteFolder>
//   bun ../docs/experiments/memory-compaction.ts trim <fromFolder> <toFolder>
//   bun ../docs/experiments/memory-compaction.ts live <noteFolder> "<text>" [image.png]   (real adapter)
// "/compact" as <text> compacts the conversation without a model reply.
// Env: MODEL (default haiku); AUTOPCT sets CLAUDE_AUTOCOMPACT_PCT_OVERRIDE for the child (it did not
// trigger auto-compaction; settings.autoCompactWindow does, see auto-compaction.ts);
// NOPRESERVE=1 makes trim drop the messages the boundary lists as kept;
// ENABLE_CLAUDEAI_MCP_SERVERS=false keeps the claude.ai connectors out of resumed runs.
//
// Results (2026-11-28, SDK 0.3.332, Claude Code 2.1.332, haiku):
// - Two requests with a 94 KB PNG: memory 275 KB, 252 KB of it the two base64 screenshots (once each).
// - After /compact a resume sends only boundary + summary + later turns + the kept messages the
//   boundary lists (those sit before the boundary). Untrimmed and trimmed copies sent the same
//   3041 prompt tokens; dropping the kept messages too sent 44 fewer.
// - Trimmed files resumed, and compacted and trimmed again, with facts, rule and cache intact.
// - A file with only bookkeeping lines (no uuid) fails: "No conversation found with session ID".
import { appendFile, mkdir } from "node:fs/promises";
import { query, type SDKUserMessage, type SessionKey, type SessionStore, type SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { openMemory } from "../../server/src/generate/memory.ts";

const CLAUDE = `${Bun.env.HOME}/.local/bin/claude`;
const MODEL = Bun.env.MODEL ?? "haiku";

// A rule the model can only follow if the system prompt still reaches it after compaction
const RULES = "You are a test assistant. Keep replies to one short sentence. End every reply with the word ROGER.";

const [mode, ...args] = process.argv.slice(2);

switch (mode) {
  case "commands": {
    await listCommands();
    break;
  }
  case "ask": {
    await ask(args[0], args[1], args[2]);
    break;
  }
  case "live": {
    // Same as ask, but through the real adapter (it trims at open)
    await ask(args[0], args[1], args[2], true);
    break;
  }
  case "measure": {
    await measure(args[0]);
    break;
  }
  case "trim": {
    await trimCopy(args[0], args[1]);
    break;
  }
  default:
    console.log(`unknown mode ${mode}`);
}

// Slash commands the CLI offers, without spending a model turn
async function listCommands() {
  const abortController = new AbortController();
  const q = query({
    prompt: (async function* () {
      await new Promise(() => {});
    })() as AsyncIterable<SDKUserMessage>,
    options: baseOptions(Bun.env.TMPDIR ?? "/tmp", abortController),
  });
  const init = await q.initializationResult();
  console.log("commands:", init.commands.map((command: any) => command.name).join(", "));
  abortController.abort();
  try {
    for await (const _ of q) {
    }
  } catch {}
}

function baseOptions(cwd: string, abortController: AbortController) {
  const env: Record<string, string | undefined> = { ...process.env };
  if (Bun.env.AUTOPCT) {
    env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = Bun.env.AUTOPCT;
  }
  return {
    pathToClaudeCodeExecutable: CLAUDE,
    cwd,
    model: MODEL,
    tools: [],
    settingSources: [],
    permissionMode: "dontAsk" as const,
    systemPrompt: RULES,
    maxTurns: 3,
    abortController,
    env,
    stderr: (line: string) => {
      if (/error|refus|warn|compact|resume/i.test(line)) {
        console.log(`  [stderr] ${line.trim().slice(0, 300)}`);
      }
    },
  };
}

async function ask(folder: string, text: string, imagePath?: string, live = false) {
  await mkdir(folder, { recursive: true });
  let store = experimentStore(folder);
  let previous = await sessionIdFromFile(`${folder}/memory.jsonl`);
  if (live) {
    const memory = await openMemory(folder);
    store = memory.sessionStore;
    previous = memory.resume;
  }
  console.log(previous ? `resume ${previous}` : "new session");

  const content: any[] = [{ type: "text", text }];
  if (imagePath) {
    const data = Buffer.from(await Bun.file(imagePath).arrayBuffer()).toString("base64");
    content.push({ type: "image", source: { type: "base64", media_type: "image/png", data } });
  }
  const message: SDKUserMessage = { type: "user", parent_tool_use_id: null, message: { role: "user", content } };

  // "/compact" goes as a plain string prompt so the CLI treats it as a slash command
  const prompt = text.startsWith("/") ? text : (async function* () {
    yield message;
  })();

  const abortController = new AbortController();
  const started = Date.now();
  try {
    for await (const m of query({
      prompt,
      options: { ...baseOptions(folder, abortController), sessionStore: store, resume: previous },
    }) as AsyncIterable<any>) {
      if (m.type === "system" && m.subtype === "init") {
        console.log(`init session=${m.session_id} model=${m.model} tools=${JSON.stringify(m.tools)} mcp=${JSON.stringify(m.mcp_servers)}`);
        continue;
      }
      if (m.type === "system" && m.subtype === "compact_boundary") {
        console.log(`COMPACT_BOUNDARY uuid=${m.uuid} metadata=${JSON.stringify(m.compact_metadata)}`);
        continue;
      }
      if (m.type === "system" && m.subtype === "mirror_error") {
        console.log(`MIRROR_ERROR ${JSON.stringify(m).slice(0, 400)}`);
        continue;
      }
      if (m.type === "system" && m.subtype === "status") {
        console.log(`status ${JSON.stringify(m).slice(0, 300)}`);
        continue;
      }
      if (m.type === "assistant") {
        for (const block of m.message.content) {
          if (block.type === "text") {
            console.log(`assistant: ${block.text.replaceAll("\n", " ").slice(0, 400)}`);
          }
        }
        if (m.error) {
          console.log(`assistant.error=${m.error}`);
        }
        continue;
      }
      if (m.type === "result") {
        const u = m.usage ?? {};
        const total = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        console.log(`RESULT subtype=${m.subtype} is_error=${m.is_error} session=${m.session_id} turns=${m.num_turns} ms=${Date.now() - started}`);
        console.log(`  prompt tokens total=${total} input=${u.input_tokens} cache_read=${u.cache_read_input_tokens} cache_creation=${u.cache_creation_input_tokens} output=${u.output_tokens} cost=${m.total_cost_usd}`);
        console.log(`  result=${JSON.stringify(m.result)?.slice(0, 400)}`);
        continue;
      }
      if (m.type === "user") {
        const c = m.message?.content;
        console.log(`user echo ${typeof c === "string" ? c.slice(0, 200) : JSON.stringify(c).slice(0, 200)}`);
        continue;
      }
      console.log(`other ${m.type}/${m.subtype ?? ""} ${JSON.stringify(m).slice(0, 200)}`);
    }
  } catch (error: any) {
    console.log(`THROWN ${error?.message}`);
  }
}

// One main file memory.jsonl; anything with a subpath goes to a side file only so we can see it
function experimentStore(folder: string): SessionStore {
  return {
    async append(key: SessionKey, entries: SessionStoreEntry[]) {
      const lines = entries.map((entry) => JSON.stringify(entry) + "\n").join("");
      const summary = entries.map((entry: any) => {
        const tag = entry.type === "system" ? `system:${entry.subtype}` : entry.type;
        return `${tag}(${entry.uuid?.slice(0, 8) ?? "-"}<${entry.parentUuid?.slice(0, 8) ?? "-"}${entry.isCompactSummary ? " SUMMARY" : ""}) ${JSON.stringify(entry).length}B`;
      });
      const log = `append session=${key.sessionId} project=${key.projectKey} subpath=${key.subpath ?? "-"} n=${entries.length}\n  ${summary.join("\n  ")}\n`;
      await appendFile(`${folder}/appends.log`, log);
      if (key.subpath) {
        console.log(`SUBPATH append ${key.subpath} n=${entries.length}`);
        await appendFile(`${folder}/memory.sub.${key.subpath.replaceAll("/", "_")}.jsonl`, lines);
        return;
      }
      await appendFile(`${folder}/memory.jsonl`, lines);
    },

    async load(key: SessionKey) {
      console.log(`load session=${key.sessionId} project=${key.projectKey} subpath=${key.subpath ?? "-"}`);
      if (key.subpath) {
        return null;
      }
      const file = Bun.file(`${folder}/memory.jsonl`);
      if (!(await file.exists())) {
        return null;
      }
      const entries = (await file.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
      console.log(`  loaded ${entries.length} entries`);
      return entries;
    },
  };
}

async function sessionIdFromFile(path: string): Promise<string | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return undefined;
  }
  const ids = new Set<string>();
  for (const line of (await file.text()).split("\n").filter(Boolean)) {
    const id = JSON.parse(line).sessionId;
    if (id) {
      ids.add(id);
    }
  }
  if (ids.size > 1) {
    console.log(`WARNING several sessionIds in file: ${[...ids].join(", ")}`);
  }
  return [...ids].at(-1);
}

async function measure(folder: string) {
  const text = await Bun.file(`${folder}/memory.jsonl`).text();
  const lines = text.split("\n").filter(Boolean);
  const bytes = new Map<string, number>();
  const counts = new Map<string, number>();
  const imageHashes = new Map<string, number>();
  let imageBytes = 0;
  for (const line of lines) {
    const entry = JSON.parse(line);
    const tag = entryTag(entry);
    bytes.set(tag, (bytes.get(tag) ?? 0) + line.length + 1);
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
    for (const match of line.matchAll(/"data":"([A-Za-z0-9+/=]{1000,})"/g)) {
      imageBytes += match[1].length;
      const hash = Bun.hash(match[1]).toString(16);
      imageHashes.set(hash, (imageHashes.get(hash) ?? 0) + 1);
    }
  }
  const rows = [...bytes.entries()].sort((a, b) => b[1] - a[1]);
  for (const [tag, size] of rows) {
    console.log(`${String(size).padStart(9)} ${String(counts.get(tag)).padStart(3)}  ${tag}`);
  }
  console.log(`total ${text.length} bytes, ${lines.length} lines`);
  console.log(`base64 image data ${imageBytes} bytes; copies per image: ${JSON.stringify([...imageHashes.values()])}`);
}

function entryTag(entry: any): string {
  if (entry.type === "attachment") {
    return `attachment:${entry.attachment?.type}`;
  }
  if (entry.type === "system") {
    return `system:${entry.subtype}`;
  }
  if (entry.type !== "user" && entry.type !== "assistant") {
    return entry.type;
  }
  const content = entry.message?.content;
  const kinds = Array.isArray(content) ? content.map((block: any) => block.type).join(",") : "string";
  return `${entry.type}:${kinds}${entry.isCompactSummary ? " (summary)" : ""}`;
}

// Offline trim: keep the last compact boundary, everything after it, and any earlier entry the
// boundary lists as preserved
async function trimCopy(from: string, to: string) {
  await mkdir(to, { recursive: true });
  const lines = (await Bun.file(`${from}/memory.jsonl`).text()).split("\n").filter(Boolean);
  const entries = lines.map((line) => JSON.parse(line));
  const boundaryIndex = entries.findLastIndex((entry) => entry.type === "system" && entry.subtype === "compact_boundary");
  if (boundaryIndex < 0) {
    throw new Error(`no compact boundary in ${from}/memory.jsonl`);
  }
  // On disk the metadata is camelCase (compactMetadata.preservedMessages.allUuids)
  const metadata = entries[boundaryIndex].compactMetadata ?? {};
  const listed: string[] = [...(metadata.preservedMessages?.uuids ?? []), ...(metadata.preservedMessages?.allUuids ?? [])];
  // NOPRESERVE=1 drops the preserved messages too, to see whether the CLI really reads them
  const preserved = new Set<string>(Bun.env.NOPRESERVE ? [] : listed);
  const kept = lines.filter((_, index) => index >= boundaryIndex || preserved.has(entries[index].uuid));
  console.log(`boundary at line ${boundaryIndex} of ${lines.length}; metadata ${JSON.stringify(metadata)}`);
  console.log(`kept ${kept.length} lines; preserved before boundary: ${lines.length - boundaryIndex < kept.length ? "yes" : "none"}`);
  await Bun.write(`${to}/memory.jsonl`, kept.join("\n") + "\n");
}
