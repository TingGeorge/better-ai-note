import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

// The owner's rules (docs/backend-architecture.html, section 4 "自己壓縮")
const MAX_ROUNDS = 15;
const KEPT_ROUNDS = 5;
const MIN_KEPT_ROUNDS = 3;
const CONTEXT_LIMIT = 250_000;
// Claude Code refuses a request over this without usage credits (needs_credits). The owner's rule
// of 2026-11-29, not in section 4 until the doc update
const CREDITS_LIMIT = 200_000;
// The apiError on the entry of a request refused for being over CREDITS_LIMIT
const CREDITS_REFUSAL = "long_context_credits_required";
// Our field on the summary entry (see rewriteMark)
const LAST_KEPT_FIELD = "invicLastKeptUuid";

export type Round = SessionStoreEntry[];

export type SplitMemory = {
    // Everything before the first round: our summary, bookkeeping, or an old SDK compaction
    head: SessionStoreEntry[];
    rounds: Round[];
};

type Call = {
    tokens: number;
    // Made after the last rewrite, so measured against the file as it is now
    isFresh: boolean;
};

// The part of an assistant entry's message this file reads
type AssistantMessage = {
    id?: unknown;
    usage?: {
        input_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
    };
};

/**
 * One round is one request: it starts at a user entry whose promptId is new. Every user entry of a
 * request (prompt, image row, tool results, "[Request interrupted by user]") carries that
 * request's promptId and assistant entries carry none, so a tool call and its result never end
 * up in different rounds. Cancelled and failed requests are rounds too, except those refused for
 * needing usage credits at the end, which their compaction leaves out (withoutRefusedRequests).
 * Files from before our own compaction can hold an SDK compact boundary: the SDK resumes from the
 * last one, so everything up to the first new request after it is head, and the first compaction
 * drops it with the old summary.
 */
export function splitRounds(entries: SessionStoreEntry[]): SplitMemory {
    const head: SessionStoreEntry[] = [];
    const rounds: Round[] = [];
    let promptId: unknown;
    for (const entry of entries) {
        const isCompactBoundary = entry.type === "system" && entry.subtype === "compact_boundary";
        if (isCompactBoundary) {
            head.push(...rounds.flat(), entry);
            rounds.length = 0;
            continue;
        }

        const isNewRequest =
            entry.type === "user" &&
            typeof entry.promptId === "string" &&
            entry.promptId !== promptId;
        if (isNewRequest) {
            promptId = entry.promptId;
            rounds.push([entry]);
            continue;
        }

        (rounds.at(-1) ?? head).push(entry);
    }

    return { head, rounds };
}

/**
 * What a rewrite writes on our summary entry: the uuid of the last kept entry. Usage written up to
 * that entry was measured before the rewrite (it still counts the rounds dropped then), so the
 * size is read only from calls after it. The kept rounds themselves stay as the SDK wrote them.
 */
export function rewriteMark(keptRounds: Round[]): Record<string, string> {
    const lastKept = keptRounds.flat().findLast((entry) => entry.uuid !== undefined)?.uuid;
    return lastKept === undefined ? {} : { [LAST_KEPT_FIELD]: lastKept };
}

/**
 * How big the conversation is: the prompt of the last API call made since the last rewrite (new
 * input plus what was read from and written to the cache). Not the result's usage, which adds up
 * every call of a request. 0 when no call was made since the rewrite: the size is not known then.
 */
export function contextTokens(memory: SplitMemory): number {
    return freshContext(callsPerRound(memory).flat());
}

/**
 * How many of the newest rounds a compaction keeps. A number as big as the number of rounds means
 * there is nothing to compact. 15 rounds: keep 5. Over 250K tokens (with any number of rounds):
 * keep 5, or 4 or 3 when what is kept would still be over; never fewer than 3.
 */
export function roundsToKeep(memory: SplitMemory): number {
    const perRound = callsPerRound(memory);
    const context = freshContext(perRound.flat());
    const roundCount = memory.rounds.length;
    if (context <= CONTEXT_LIMIT) {
        return roundCount >= MAX_ROUNDS ? KEPT_ROUNDS : roundCount;
    }

    return keepUnder(perRound, CONTEXT_LIMIT);
}

/**
 * A request Claude Code refused for needing usage credits got no answer, so it is no round. Only
 * for the compaction right after such a refusal: the newest round is that refused request when its
 * last assistant entry has apiError long_context_credits_required, or is Claude Code's API error
 * message (isApiErrorMessage) with no apiError at all (Claude Code can write system entries after
 * it, e.g. turn_duration); another apiError (usage_limit_reached, connection_failed) is another
 * error, and nothing is dropped. Older refused requests at the end are dropped too: one whose
 * compaction did not rewrite the file (cannot shrink, the Summarizer failed) is still there when
 * the retry is refused too. They carry apiError long_context_credits_required, or, when the newest
 * has none, look like the newest: no apiError and the same error. Never one before an answered
 * round: the next prompt's parentUuid points into it.
 * ponytail: that the refusal's entry carries apiError on disk is read from the claude binary and
 * seen for other API errors (usage_limit_reached), never for this one; so is isApiErrorMessage.
 * Without both nothing is dropped, and each refusal summarizes one more real round. Without
 * apiError, an older failed request at the end with the same error and no apiError is dropped as a
 * refusal too (it got no answer either). Recheck after a Claude Code upgrade.
 * ponytail: a request refused partway, after some canvas tool calls worked, is dropped whole: its
 * canvas work stays on the canvas, but the AI no longer remembers doing it. Upgrade path: keep the
 * round up to the refused call.
 */
export function withoutRefusedRequests(memory: SplitMemory): SplitMemory {
    const newest = memory.rounds.at(-1);
    const refusal = newest === undefined ? undefined : refusalShape(newest);
    if (refusal === undefined) {
        return memory;
    }

    const lastRound = memory.rounds.findLastIndex((round) => {
        const shape = refusalShape(round);
        const isRefused = shape === CREDITS_REFUSAL || shape === refusal;
        return !isRefused;
    });
    return { head: memory.head, rounds: memory.rounds.slice(0, lastRound + 1) };
}

// How a round that may be a credits refusal ended: CREDITS_REFUSAL, or for an API error message
// without apiError its error; undefined for a round that is no credits refusal
function refusalShape(round: Round): string | undefined {
    const lastReply = round.findLast((entry) => entry.type === "assistant");
    if (lastReply?.apiError === CREDITS_REFUSAL) {
        return CREDITS_REFUSAL;
    }

    const isUnnamedApiError =
        lastReply?.isApiErrorMessage === true && lastReply.apiError === undefined;
    if (!isUnnamedApiError) {
        return undefined;
    }

    return `error ${String(lastReply.error)}`;
}

/**
 * How many of the newest rounds a compaction keeps after Claude Code refused a request for needing
 * usage credits (over 200K tokens), with `memory` holding no refused request: 5, or 4 or 3 when
 * what is kept would still be over 200K; never fewer than 3. Never all of them, even when the last
 * call was under 200K: that call left out the refused request's own prompt.
 * ponytail: the estimate leaves out the retried request's prompt and what keptTokens leaves out
 * (about 6.5K), so the retry can be refused again; that refusal compacts again, down to 3 rounds.
 * Upgrade path: aim a margin under 200K.
 */
export function roundsToKeepUnderCreditsLimit(memory: SplitMemory): number {
    return keepUnder(callsPerRound(memory), CREDITS_LIMIT);
}

// The most of the newest rounds, 5 down to 3, that fit under `limit`; 3 when none do. Keeping every
// round never fits: they are what is too big. Nor does dropping only rounds without a model call
// (e.g. cancelled before the model answered): that drops nothing measured.
function keepUnder(perRound: Call[][], limit: number): number {
    for (let keep = KEPT_ROUNDS; keep > MIN_KEPT_ROUNDS; keep -= 1) {
        const dropsSomeCall = perRound.slice(0, -keep).flat().length > 0;
        if (dropsSomeCall && keptTokens(perRound, keep) <= limit) {
            return keep;
        }
    }

    return MIN_KEPT_ROUNDS;
}

function freshContext(calls: Call[]): number {
    return calls.findLast((call) => call.isFresh)?.tokens ?? 0;
}

// The prompt size of each API call of each round, in order, and whether it was made after the last
// rewrite. One call can be written as several entries (thinking, text, tool use) with the same
// message id and usage: counted once. Entries without real usage (all zero: an error or an
// interruption Claude Code wrote itself) are skipped.
function callsPerRound(memory: SplitMemory): Call[][] {
    const markEntry = memory.head.findLast((entry) => typeof entry[LAST_KEPT_FIELD] === "string");
    const lastKept = markEntry?.[LAST_KEPT_FIELD];
    let isFresh = lastKept === undefined;
    return memory.rounds.map((round) => {
        const byCall = new Map<string, Call>();
        for (const entry of round) {
            const message = entry.message as AssistantMessage | undefined;
            const id = message?.id;
            const usage = message?.usage;
            if (entry.type === "assistant" && typeof id === "string" && usage !== undefined) {
                const tokens =
                    (usage.input_tokens ?? 0) +
                    (usage.cache_read_input_tokens ?? 0) +
                    (usage.cache_creation_input_tokens ?? 0);
                if (tokens > 0) {
                    byCall.set(id, { tokens, isFresh });
                }
            }

            if (entry.uuid === lastKept) {
                isFresh = true;
            }
        }

        return [...byCall.values()];
    });
}

// What the newest `keep` rounds add to the context: every growth of the context from the last call
// before them (keepUnder makes sure there is one) to the last call. Growth is only counted between
// two calls measured the same way: not across the last rewrite, and not where the context shrank
// (an older rewrite, whose kept rounds are among the stale calls too).
// ponytail: misses the prompt of the first round after a rewrite (up to a screenshot, ~1.5K) and
// leaves out the system prompt, the tools and the new summary (about 5K)
function keptTokens(perRound: Call[][], keep: number): number {
    const callsBefore = perRound.slice(0, -keep).flat().length;
    const calls = perRound.flat().slice(callsBefore - 1);
    let total = 0;
    for (const [index, call] of calls.entries()) {
        // The first call is where the counting starts
        const previous = calls[index - 1];
        if (previous === undefined) {
            continue;
        }

        const growth = call.tokens - previous.tokens;
        const isSameMeasure = call.isFresh === previous.isFresh;
        if (isSameMeasure && growth > 0) {
            total += growth;
        }
    }

    return total;
}
