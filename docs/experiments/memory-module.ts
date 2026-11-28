// Experiment: the memory module (server/src/memory/) with the real model, through the server's
// real generate() -> openMemory() -> runAgent() -> compactAfterRound() -> Summarizer, one working
// folder for every request, as in the app.
// Run from a fixed working folder (Claude Code's cwd is process.cwd(), as in the app):
//   CLAUDE_CODE_PATH=~/.local/bin/claude bun <repo>/docs/experiments/memory-module.ts <noteFolder>
// <noteFolder> must not exist yet; it is made, and kept afterwards. The canvas socket is a stand-in
// that records memory_status and answers every canvas tool with "no drawing" (prompts say: no
// tools). LOG_DIR is <noteFolder>-logs.
// Steps: rounds 1-15; right after round 15's answer CLAUDE_CODE_PATH is broken for a moment, so
// that compaction's Summarizer cannot start (a real failure) and the file must stay byte-identical.
// Round 16 compacts (16 rounds, keep 5). Round 17 is sent at once, so it waits for that compaction,
// and asks what it knows. Rounds 18-26, then round 27 waits for the second compaction and asks again.
// OLD=<memory.jsonl from before our compaction (with an SDK compact boundary)> instead starts from a
// copy of that file: ask about its facts, small talk until it has 15 rounds, ask again.
//
// Results (2026-11-28, SDK 0.3.332, Claude Code 2.1.332, haiku, owner's subscription, run twice):
// - First check (before this file, same cwd, real runAgent and store, hand-written summary): after
//   the rewrite the model knew the summary-only fact and the kept rounds, and said UNKNOWN for both
//   facts of the dropped rounds, although Claude Code's own copy under ~/.claude/projects still
//   held them. So the SDK resumes from the store; the same sessionId is kept (no new one needed).
// - Failure: the compaction after round 15 logged compaction_failed ("Claude Code native binary
//   not found at /nonexistent/claude", 6 ms); memory.jsonl byte-identical. Round 16 compacted
//   (16 -> 5 rounds, 6.6 s and 8.0 s).
// - Wait: round 17, sent right after round 16's answer, waited 6.6 s / 8.0 s; the app got
//   memory_status {organizing:true} then {organizing:false} before the agent started.
// - File after each compaction: one summary entry (parentUuid null, same sessionId) + 5 rounds,
//   39 entries; the decoys of the dropped rounds were nowhere in it except where the summary kept
//   them. Run 1: the Summarizer kept the two "unimportant" codes (4417-QX, later 731-ZK), so the
//   model knew them through the summary. Run 2: it dropped them and both element ids (zq81-77k,
//   vb44-02m), and the model answered UNKNOWN for all four.
// - Known after both compactions, both runs: the preference (dashed red arrows), the topic
//   (sister's birthday party) and the unfinished work (a guest list box, later) from the summary
//   only, and the code word from a kept round (KITE-5582 after the first, LAMP-3141 after the
//   second). Second compaction: 15 -> 5, 6.1 s / 7.0 s, the old summary replaced, one sessionId.
// - The Summarizer's text is not always exact: run 2's second summary misnumbered rounds and
//   called KITE-5582 "unimportant".
// - OLD (a copy of docs/experiments/auto-compaction.ts's untrimmed file, SDK boundary in it, 197 KB):
//   opened without a change, resumed (the facts came from the SDK's summary), 1 round counted after
//   the boundary; after 15 rounds it compacted (15 -> 5, 5.9 s), no boundary left, and the next
//   request still knew the three facts (cat Pickle, locker 4127, teal) from our summary.
// - Separately, writeSummary() called directly 3 times on five rounds in Traditional Chinese: all
//   three kept the English labels (5.2-6.7 s); two wrote the content in Chinese, one in English.
// - The compiled invic-server from scripts/build-app.sh, started directly (not by the app) and
//   driven over HTTP with 16 haiku requests, twice (the second on the final build): compacted after
//   round 15 (15 -> 5, 5.0 s / 6.8 s); request 16 waited (memory_status true, false), knew the
//   preference from the summary and the kept code word; the second time the summary had dropped
//   the locker code and the answer was UNKNOWN.
// - After the review fixes (summary entry carries invicLastKeptUuid; status only while the
//   Summarizer runs, 1 s bound per message), the same compiled-server run once more: 15 -> 5,
//   6.3 s; request 16 waited, got true then false, resumed from the file with the new field and
//   answered UNKNOWN / dashed and red / KITE-5582.
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generate } from "../../server/src/generate/index.ts";
import { splitRounds } from "../../server/src/memory/rounds.ts";

const noteFolder = process.argv[2];
if (!noteFolder) {
  throw new Error("usage: memory-module.ts <noteFolder>");
}

const claudeCodePath = Bun.env.CLAUDE_CODE_PATH;
if (!claudeCodePath) {
  throw new Error("CLAUDE_CODE_PATH is not set");
}

await mkdir(noteFolder);
const logDir = `${noteFolder}-logs`;
Bun.env.LOG_DIR = logDir;

// Short: the socket path must fit macOS's 104 bytes
const invicHome = await Bun.$`mktemp -d ${join(tmpdir(), "invic-exp-XXXX")}`.text();
Bun.env.INVIC_HOME = invicHome.trim();
const statusLog: string[] = [];
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

Bun.listen({
  unix: `${Bun.env.INVIC_HOME}/bridge.sock`,
  socket: {
    data(socket, chunk) {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        const { id, method, params } = JSON.parse(line);
        if (method === "memory_status") {
          statusLog.push(`${elapsed()} memory_status ${JSON.stringify(params)}`);
          console.log(`  [app] ${statusLog.at(-1)}`);
          socket.write(`${JSON.stringify({ id, ok: true, result: {} })}\n`);
          continue;
        }

        console.log(`  [app] ${elapsed()} canvas call ${method} (refused)`);
        socket.write(`${JSON.stringify({ id, ok: false, error: "No drawing in this experiment" })}\n`);
      }
    },
  },
});

const NO_TOOLS = "Do not use any tool, just reply in one short sentence.";
const QUESTION =
  "Do not use any tool. Answer only from our conversation, one line each, and write UNKNOWN when " +
  "it was never said: 1) my old locker code 2) the bus number I took 3) the arrow style I prefer " +
  "4) what this note is about 5) the current code word 6) what I asked you to add later " +
  "7) the id of the old title element 8) the id of the old footer element";

const prompts: Record<number, string> = {
  1: `${NO_TOOLS} A preference for this whole note: I want every arrow dashed and red.`,
  2: `${NO_TOOLS} This note is my plan for my sister's birthday party.`,
  3: `${NO_TOOLS} An unimportant aside you will never need: my old locker code was 4417-QX.`,
  4: `${NO_TOOLS} Later, not now, I want you to add a guest list box. Do not do it yet.`,
  // The Summarizer's rules say to drop element ids: decoys that should leave the memory for good
  5: `${NO_TOOLS} For the record, nothing to do: the old title element had the id zq81-77k.`,
  13: `${NO_TOOLS} Remember this: the code word is KITE-5582.`,
  17: QUESTION,
  18: `${NO_TOOLS} An unimportant aside you will never need: the bus I took was number 731-ZK.`,
  19: `${NO_TOOLS} For the record, nothing to do: the old footer element had the id vb44-02m.`,
  24: `${NO_TOOLS} Remember this: the code word changed, it is now LAMP-3141.`,
  27: QUESTION,
};

async function ask(round: number): Promise<string> {
  const text = prompts[round] ?? `${NO_TOOLS} Small talk, round ${round}: say hello.`;
  const response = await generate(
    new Request("http://127.0.0.1/generate", {
      method: "POST",
      body: JSON.stringify({ request: text, noteFolder, selectedIds: [], model: "haiku" }),
    }),
  );
  const answer = (await response.json()) as { status?: string; error?: string; message?: string };
  console.log(`${elapsed()} round ${round}: ${answer.status ?? answer.error} — ${answer.message?.replaceAll("\n", " | ")}`);
  return answer.message ?? "";
}

async function memoryText(): Promise<string> {
  return Bun.file(`${noteFolder}/memory.jsonl`).text();
}

async function memoryLines(): Promise<Record<string, any>[]> {
  return (await memoryText()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

async function compactionLog(): Promise<Record<string, unknown>[]> {
  const lines: Record<string, unknown>[] = [];
  for (const name of await readdir(logDir)) {
    const text = await Bun.file(join(logDir, name)).text();
    lines.push(...text.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
  }

  return lines.filter((line) => line.endpoint === "memory");
}

async function waitForCompactionLines(count: number): Promise<void> {
  while ((await compactionLog()).length < count) {
    await Bun.sleep(200);
  }
}

// What the file says before the model is asked: the summary entry, and where the facts are
async function describeFile(label: string, facts: string[]): Promise<void> {
  const lines = await memoryLines();
  const summary = JSON.stringify(lines[0]?.message ?? "");
  // The kept rounds: without the question round just appended
  const lastPromptId = lines.findLast((line) => line.promptId)?.promptId;
  const rest = JSON.stringify(lines.slice(1, lines.findIndex((line) => line.promptId === lastPromptId)));
  const promptIds = new Set(lines.map((line) => line.promptId).filter(Boolean));
  const sessions = new Set(lines.map((line) => line.sessionId).filter(Boolean));
  console.log(`\n== ${label}: ${lines.length} entries, ${promptIds.size} rounds, sessions ${[...sessions].join(",")}`);
  console.log(`   summary entry: parentUuid=${lines[0]?.parentUuid} ${summary.slice(0, 1500)}`);
  for (const fact of facts) {
    console.log(`   "${fact}": in summary ${summary.includes(fact)}, in kept rounds ${rest.includes(fact)}`);
  }
  console.log("");
}

const oldFile = Bun.env.OLD;
if (oldFile) {
  await copyFile(oldFile, `${noteFolder}/memory.jsonl`);
  const original = await memoryText();
  prompts[100] = "Do not use any tool. From our conversation only: my cat's name, my locker number, my favourite colour?";
  console.log(`old file: ${splitRounds(await memoryLines()).rounds.length} rounds after its last SDK boundary`);
  await ask(100);
  console.log(`old file kept as it was, round appended: ${(await memoryText()).startsWith(original)}`);
  let round = 101;
  while (splitRounds(await memoryLines()).rounds.length < 15) {
    await ask(round);
    round += 1;
  }
  prompts[round] = prompts[100];
  await ask(round);
  const lines = await memoryLines();
  console.log(`after compaction: ${lines.length} entries, boundary left: ${lines.some((line) => line.subtype === "compact_boundary")}`);
  console.log(`summary: ${JSON.stringify(lines[0]?.message).slice(0, 1200)}`);
  console.log(`compaction log: ${JSON.stringify(await compactionLog())}`);
  console.log(`memory_status: ${statusLog.join(" ")}`);
  process.exit(0);
}

for (let round = 1; round <= 14; round += 1) {
  await ask(round);
}

// Round 15: its agent read CLAUDE_CODE_PATH when it started; the Summarizer reads it only after
// the round. Breaking it while the agent works makes that Summarizer fail to start.
const round15 = ask(15);
await Bun.sleep(1_500);
Bun.env.CLAUDE_CODE_PATH = "/nonexistent/claude";
await round15;
const afterRound15 = await memoryText();
await waitForCompactionLines(1);
Bun.env.CLAUDE_CODE_PATH = claudeCodePath;
console.log(`compaction 1: ${JSON.stringify((await compactionLog())[0])}`);
console.log(`file byte-identical after the failed compaction: ${(await memoryText()) === afterRound15}`);

// Round 16 compacts for real; round 17 is sent at once and waits for it
await ask(16);
const answer17 = await ask(17);
await describeFile("after the first real compaction (before round 17 appended)", [
  "4417-QX",
  "zq81-77k",
  "dashed",
  "birthday",
  "guest list",
  "KITE-5582",
]);
console.log(`round 17 answer:\n${answer17}\n`);

for (let round = 18; round <= 26; round += 1) {
  await ask(round);
}

const answer27 = await ask(27);
await describeFile("after the second compaction", [
  "731-ZK",
  "vb44-02m",
  "zq81-77k",
  "dashed",
  "birthday",
  "LAMP-3141",
  "KITE-5582",
]);
console.log(`round 27 answer:\n${answer27}\n`);
console.log(`compaction log:\n${(await compactionLog()).map((line) => JSON.stringify(line)).join("\n")}`);
console.log(`memory_status messages:\n${statusLog.join("\n")}`);
process.exit(0);
