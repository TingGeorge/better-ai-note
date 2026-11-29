// Experiment: the memory module on real drawing rounds. The built page (web/dist) runs in headless
// Chromium (web/test/harness.mjs) and this script plays the Mac shell: the page's AI input sends
// aiSend with its own PNG screenshot, the script posts it to the server's real generate() and hands
// the answer back as ai_result; the server's canvas tools reach the page through a socket that
// forwards every method (memory_status included) to the page, as AppBridge does.
// Run from a fixed working folder (Claude Code's cwd is process.cwd(), as in the app), with web/dist
// built and Chrome for PW_CHROMIUM:
//   CLAUDE_CODE_PATH=~/.local/bin/claude PW_CHROMIUM=<chrome> bun <repo>/docs/experiments/memory-drawing.ts <noteFolder>
// <noteFolder> must not exist yet; LOG_DIR is <noteFolder>-logs. Rounds 1-15 draw a small house
// plan (round 13 also says a detail that is never drawn); the compaction after round 15 runs by
// itself; round 16 is sent at once and waits for it; rounds 17-18 follow.
//
// Results (2026-11-28, c607819, SDK 0.3.332, Claude Code 2.1.332, haiku, headless Chrome, one run):
// - 18 rounds, all "done", each with the page's own PNG screenshot (28-56 KB base64); the agent used
//   get_scene + add_elements (round 1), then one tool per round (add/update/delete_elements), never
//   render_image. Canvas element counts matched every request. Page errors 0.
// - Growth per drawing round: +1.6K to +1.9K tokens (last-call context 7,107 after round 1, then
//   8,970 ... 31,785 after round 15); 2 API calls per round; file 47-72 KB per round (screenshots).
// - Compaction after round 15 by itself: 15 -> 5 rounds, 6,061 ms, contextTokens 31,785. The
//   Summarizer accepted rounds with tool calls, tool results and images (no failure, no refusal):
//   Preferences (partly inferred by Haiku: "white rectangles... rough sketch style"), Topic (house
//   floor plan, title, rooms, arrows), Unfinished work: none, rounds 1-10 listed.
// - Rewritten part: 856,899 B -> 312,665 B; 40 entries, one parentUuid null (the summary), 0
//   dangling parentUuid, 5 tool_use / 5 tool_result all paired, the 5 kept screenshots still there.
// - Round 16, sent at once, waited 6.0 s: the page's socket got memory_status {organizing:true} at
//   97.4 s and false at 103.4 s; the pill read "AI is working…" → "Organizing memory…" → "AI is
//   working…". Its first call after the rewrite saw 15,860 tokens (from 31,785).
// - Round 17 (no tools): "a floor 1 plan of the house ..." and "TEAL-PANDA-42" (said only in kept
//   round 13, never drawn). Round 18 deleted Garage and its arrow with delete_elements.
// - Whole file after round 18: 118 entries, 1 root, 0 dangling, 7/7 tool pairs, 8 images.
// Not covered: render_image results (images inside tool results), Sonnet/Opus, big scenes, 250K.
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generate } from "../../server/src/generate/index.ts";
import { splitRounds } from "../../server/src/memory/rounds.ts";
import { startHarness, waitFor } from "../../web/test/harness.mjs";

const REQUESTS = [
  "Draw a rectangle labeled 'Kitchen' in the middle of the canvas.",
  "Add a second rectangle labeled 'Hall' to the right of Kitchen.",
  "Connect Kitchen to Hall with an arrow.",
  "Rename Hall to 'Living room'.",
  "Add a rectangle labeled 'Bath' below Kitchen.",
  "Delete the Bath rectangle.",
  "Give the Kitchen rectangle a light blue fill.",
  "Add a title text 'House plan, floor 1' above everything.",
  "Add a rectangle labeled 'Garage' to the left of Kitchen.",
  "Connect Garage to Kitchen with an arrow.",
  "Change the Garage label to 'Garage (2 cars)'.",
  "Add a rectangle labeled 'Office' below Living room.",
  "Add a small text 'wifi' next to Office. Also remember, but never draw it: the wifi password of this house is TEAL-PANDA-42.",
  "Move the title a little higher.",
  "Make every arrow dashed.",
  // Sent right after round 15's answer, while the compaction runs
  "Add a rectangle labeled 'Laundry' below Kitchen.",
  "Do not use any tool. Answer from our conversation in two short lines: what is this drawing about, and what is the wifi password?",
  "Delete the Garage rectangle and the arrow attached to it.",
];

const noteFolder = process.argv[2];
if (!noteFolder || !Bun.env.CLAUDE_CODE_PATH) {
  throw new Error("usage: CLAUDE_CODE_PATH=… memory-drawing.ts <noteFolder>");
}

await mkdir(noteFolder);
const logDir = `${noteFolder}-logs`;
Bun.env.LOG_DIR = logDir;
const home = (await Bun.$`mktemp -d ${join(tmpdir(), "invic-draw-XXXX")}`.text()).trim();
Bun.env.INVIC_HOME = home;
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

const h = await startHarness();
const statusSeen: string[] = [];

// The shell's socket: every method the server sends goes to the page as it is
createServer((socket) => {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", async (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const { id, method, params } = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (method === "memory_status") {
        statusSeen.push(`${elapsed()} ${JSON.stringify(params)}`);
      }
      const answer = await h.call(method, params ?? {});
      socket.write(`${JSON.stringify({ id, ...answer })}\n`);
    }
  });
}).listen(join(home, "bridge.sock"));

// One request as the user makes it: AI button, text, Enter; the page's aiSend goes to generate()
async function ask(index: number): Promise<void> {
  const text = REQUESTS[index - 1]!;
  const sendsBefore = h.messages.filter((m: { type: string }) => m.type === "aiSend").length;
  await h.page.click(".ai-button");
  await h.page.fill(".ai-input textarea", text);
  await h.page.press(".ai-input textarea", "Enter");
  await waitFor(() => h.messages.filter((m: { type: string }) => m.type === "aiSend").length > sendsBefore, 20000, "aiSend");
  const sent = h.messages.filter((m: { type: string }) => m.type === "aiSend").at(-1);

  // The pill's label while the request runs
  const labels: string[] = [];
  let running = true;
  const watching = (async () => {
    while (running) {
      const label = await h.page.evaluate(() => document.querySelector(".ai-pill-label")?.textContent ?? "");
      if (label && labels.at(-1)?.split(" ").slice(1).join(" ") !== label) {
        labels.push(`${elapsed()} ${label}`);
      }
      await Bun.sleep(100);
    }
  })();

  const body = { ...sent, noteFolder, model: "haiku" };
  delete body.type;
  const response = await generate(
    new Request("http://127.0.0.1/generate", { method: "POST", body: JSON.stringify(body) }),
  );
  const answer = await response.json();
  running = false;
  await watching;
  await h.call("ai_result", answer);
  await waitFor(async () => !!(await h.page.$(".ai-toast")), 10000, "toast");
  const elements = (await h.call("status")).result.elementCount;
  console.log(
    `${elapsed()} round ${index} (${Math.round(sent.screenshot.length / 1024)} KB screenshot): ` +
      `${answer.status ?? answer.error} — ${String(answer.message).replaceAll("\n", " | ")} [canvas ${elements} elements]`,
  );
  if (labels.length > 1 || labels.some((label) => label.includes("Organizing"))) {
    console.log(`   pill: ${labels.join(" → ")}`);
  }
}

async function logLines(): Promise<Record<string, any>[]> {
  const lines: Record<string, any>[] = [];
  for (const name of await readdir(logDir)) {
    lines.push(...(await Bun.file(join(logDir, name)).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  }

  return lines;
}

async function entriesOf(path: string): Promise<Record<string, any>[]> {
  return (await Bun.file(path).text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function contextOf(usage: Record<string, number>): number {
  return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

// Per round: API calls, first and last call's context, images, tool calls
function describeRounds(entries: Record<string, any>[], label: string): void {
  const { rounds } = splitRounds(entries as never);
  console.log(`\n== ${label}: ${rounds.length} rounds`);
  let previousLast = 0;
  for (const [index, round] of rounds.entries()) {
    const calls = new Map<string, number>();
    for (const entry of round as Record<string, any>[]) {
      if (entry.type === "assistant" && entry.message?.usage && contextOf(entry.message.usage) > 0) {
        calls.set(entry.message.id, contextOf(entry.message.usage));
      }
    }
    const contexts = [...calls.values()];
    const text = JSON.stringify(round);
    const images = (text.match(/"type":"image"/g) ?? []).length;
    const tools = (text.match(/"type":"tool_use"/g) ?? []).length;
    const last = contexts.at(-1) ?? 0;
    console.log(
      `   round ${index + 1}: ${contexts.length} calls, context first ${contexts[0] ?? 0} last ${last} ` +
        `(+${last - previousLast} since the round before), ${images} images, ${tools} tool_use entries, ${text.length} B`,
    );
    previousLast = last;
  }
}

// The rewritten file: tool pairs, parent links, images
function checkFile(entries: Record<string, any>[]): void {
  const uuids = new Set(entries.map((entry) => entry.uuid).filter(Boolean));
  const dangling = entries.filter((entry) => typeof entry.parentUuid === "string" && !uuids.has(entry.parentUuid));
  const blocks = entries.flatMap((entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []));
  const uses = new Set(blocks.filter((block: any) => block.type === "tool_use").map((block: any) => block.id));
  const results = new Set(blocks.filter((block: any) => block.type === "tool_result").map((block: any) => block.tool_use_id));
  const usesWithoutResult = [...uses].filter((id) => !results.has(id));
  const resultsWithoutUse = [...results].filter((id) => !uses.has(id));
  const images = (JSON.stringify(entries).match(/"type":"image"/g) ?? []).length;
  const roots = entries.filter((entry) => entry.uuid && entry.parentUuid === null).length;
  console.log(
    `   check: ${entries.length} entries, ${roots} with parentUuid null, ${dangling.length} dangling parentUuid, ` +
      `${uses.size} tool_use / ${results.size} tool_result, unpaired ${usesWithoutResult.length} + ${resultsWithoutUse.length}, ` +
      `${images} image blocks`,
  );
}

const memoryPath = `${noteFolder}/memory.jsonl`;
for (let index = 1; index <= 15; index += 1) {
  await ask(index);
}

// Before the compaction's rewrite (the Summarizer takes seconds)
await copyFile(memoryPath, `${noteFolder}-before-compaction.jsonl`);
const sizeBefore = Bun.file(memoryPath).size;
await ask(16);
const afterLog = await logLines();
const compaction = afterLog.find((line) => line.endpoint === "memory");
console.log(`compaction: ${JSON.stringify(compaction)}`);

for (let index = 17; index <= 18; index += 1) {
  await ask(index);
}

const before = await entriesOf(`${noteFolder}-before-compaction.jsonl`);
describeRounds(before, `before the compaction (${sizeBefore} B)`);

// The rewritten file as it was, without rounds 16-18: summary + the kept rounds
const now = await entriesOf(memoryPath);
const split = splitRounds(now as never);
const rewritten = [...split.head, ...split.rounds.slice(0, 5).flat()] as Record<string, any>[];
const rewrittenSize = rewritten.reduce((sum, entry) => sum + JSON.stringify(entry).length + 1, 0);
console.log(`\n== the rewritten part: ${rewrittenSize} B (from ${sizeBefore} B)`);
checkFile(rewritten);
console.log(`   summary entry: ${JSON.stringify(now[0]?.message?.content?.[0]?.text)}`);
console.log(`   kept rounds start with: ${JSON.stringify(rewritten[1]?.message?.content?.find?.((b: any) => b.type === "text")?.text ?? "").slice(0, 120)}`);

describeRounds(now, `now, ${Bun.file(memoryPath).size} B`);
console.log("\n== whole file now");
checkFile(now);

console.log("\n== log lines");
for (const line of await logLines()) {
  console.log(
    `   ${line.endpoint} ${line.outcome} ${line.durationMs} ms ${line.endpoint === "memory" ? JSON.stringify(line) : `tools=${line.toolsUsed?.map((t: string) => t.replace("mcp__canvas__", "")).join(",")} turns=${line.turns} cacheRead=${line.cacheReadInputTokens}`}`,
  );
}
console.log(`\nmemory_status at the page's socket: ${statusSeen.join(" | ")}`);
console.log(`page errors: ${h.errors.length}, external requests: ${h.external.length}`);
await h.close();
process.exit(0);
