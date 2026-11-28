import { expect, test } from "bun:test";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import {
    contextTokens,
    type Round,
    rewriteMark,
    roundsToKeep,
    roundsToKeepUnderCreditsLimit,
    splitRounds,
    withoutRefusedRequests,
} from "../../src/memory/rounds.ts";

test("splits_at_each_new_prompt_with_bookkeeping_before_the_first_one_as_head", () => {
    const bookkeeping = { type: "session-owner" };
    const first = [
        user("p1", "u1"),
        { type: "attachment", uuid: "t1" },
        assistant("a1", "m1", 1_000),
        user("p1", "r1"),
        assistant("a2", "m2", 1_200),
    ];
    const second = [user("p2", "u2"), assistant("a3", "m3", 1_400)];

    const { head, rounds } = splitRounds([bookkeeping, ...first, ...second]);

    expect(head).toEqual([bookkeeping]);
    expect(rounds).toEqual([first, second]);
});

test("counts_cancelled_and_failed_requests_as_rounds", () => {
    const cancelled = [user("p1", "u1"), user("p1", "x1", "[Request interrupted by user]")];
    // Claude Code writes an error as an assistant entry of its own with zero usage
    const failed = [user("p2", "u2"), assistant("a2", "m2", 0)];
    const done = [user("p3", "u3"), assistant("a3", "m3", 2_000)];

    const { rounds } = splitRounds([...cancelled, ...failed, ...done]);

    expect(rounds).toEqual([cancelled, failed, done]);
    expect(contextTokens({ head: [], rounds })).toBe(2_000);
});

test("puts_everything_up_to_the_first_new_prompt_after_an_sdk_compaction_into_the_head", () => {
    const old = [user("p1", "u1"), assistant("a1", "m1", 60_000)];
    // The SDK compacted in the middle of request p2: its summary and the reply carry p2's promptId
    const interrupted = [
        user("p2", "u2"),
        { type: "system", subtype: "compact_boundary", uuid: "b1" },
        { ...user("p2", "s1", "This session is being continued…"), isCompactSummary: true },
        assistant("a2", "m2", 8_000),
    ];
    const later = [user("p3", "u3"), assistant("a3", "m3", 8_500)];

    const { head, rounds } = splitRounds([...old, ...interrupted, ...later]);

    expect(head).toEqual([...old, ...interrupted]);
    expect(rounds).toEqual([later]);
});

test("reads_the_context_from_the_last_call_once_per_message_id", () => {
    // One API call written as two entries (thinking, then text) with the same id and usage
    const round = [
        user("p1", "u1"),
        assistant("a1", "m1", 3_000),
        assistant("a2", "m2", 5_000),
        assistant("a3", "m2", 5_000),
    ];

    expect(contextTokens(fresh([round]))).toBe(5_000);
    expect(roundsToKeep(fresh([round]))).toBe(1);
});

test("keeps_five_of_fifteen_rounds_and_does_nothing_below_fifteen", () => {
    expect(roundsToKeep(fresh(growingRounds(15, 1_000)))).toBe(5);
    expect(roundsToKeep(fresh(growingRounds(16, 1_000)))).toBe(5);
    expect(roundsToKeep(fresh(growingRounds(14, 1_000)))).toBe(14);
});

test("over_250k_keeps_five_four_or_three_rounds_by_what_they_hold", () => {
    // Each round adds its size; the last context is the sum
    expect(
        roundsToKeep(fresh(roundsOfSizes([200_000, 10_000, 10_000, 10_000, 10_000, 20_000]))),
    ).toBe(5);
    expect(
        roundsToKeep(fresh(roundsOfSizes([100_000, 60_000, 60_000, 60_000, 60_000, 60_000]))),
    ).toBe(4);
    expect(
        roundsToKeep(fresh(roundsOfSizes([100_000, 90_000, 90_000, 80_000, 80_000, 80_000]))),
    ).toBe(3);
    expect(roundsToKeep(fresh(roundsOfSizes([10_000, 100_000, 100_000, 100_000, 100_000])))).toBe(
        3,
    );
});

test("over_250k_with_three_rounds_or_fewer_has_nothing_to_drop", () => {
    expect(roundsToKeep(fresh(roundsOfSizes([300_000])))).toBe(3);
    expect(roundsToKeep(fresh(roundsOfSizes([100_000, 100_000, 100_000])))).toBe(3);
});

test("takes_no_size_from_usage_written_before_the_last_rewrite", () => {
    // A 250K compaction kept these five: their usage (220K…260K) was measured before the rewrite
    const kept = roundsOfSizes([220_000, 10_000, 10_000, 10_000, 10_000]);
    const head = [summaryEntry(kept)];

    expect(contextTokens({ head, rounds: kept })).toBe(0);
    expect(roundsToKeep({ head, rounds: kept })).toBe(5);
});

test("a_cancelled_round_after_a_rewrite_does_not_compact_again", () => {
    const kept = roundsOfSizes([220_000, 10_000, 10_000, 10_000, 10_000]);
    // Stopped before the model answered: only Claude Code's own zero-usage row
    const cancelled = [user("c1", "cu1"), assistant("ca1", "cm1", 0)];
    const memory = { head: [summaryEntry(kept)], rounds: [...kept, cancelled] };

    expect(contextTokens(memory)).toBe(0);
    expect(roundsToKeep(memory)).toBe(6);
});

test("over_250k_with_fifteen_rounds_keeps_by_size_not_always_five", () => {
    const sizes = [...Array.from({ length: 13 }, () => 10_000), 100_000, 100_000, 100_000];

    // The newest five hold over 300K, the newest four too: keep three
    expect(roundsToKeep(fresh(roundsOfSizes(sizes)))).toBe(3);
});

test("after_a_rewrite_adds_the_growth_on_both_sides_of_it", () => {
    // Five rounds of 40K kept by the last rewrite carry their usage from before it (130K…290K);
    // the two rounds since then start lower. The newest five hold about 200K: keep five.
    const kept = roundsOfSizes([130_000, 40_000, 40_000, 40_000, 40_000]);
    const later = [
        [user("n1", "nu1"), assistant("na1", "nm1", 246_000)],
        [user("n2", "nu2"), assistant("na2", "nm2", 286_000)],
    ];

    expect(roundsToKeep({ head: [summaryEntry(kept)], rounds: [...kept, ...later] })).toBe(5);
});

test("after_a_rewrite_measures_kept_rounds_that_all_came_after_it", () => {
    const kept = roundsOfSizes([300_000, 10_000]);
    const later = [200_000, 210_000, 220_000, 230_000, 260_000].map((context, index) => [
        user(`n${index}`, `nu${index}`),
        assistant(`na${index}`, `nm${index}`, context),
    ]);

    // The newest five grew from 200K to 260K: keep five
    expect(roundsToKeep({ head: [summaryEntry(kept)], rounds: [...kept, ...later] })).toBe(5);
});

test("after_a_credits_refusal_never_keeps_every_round_though_the_last_call_was_under_200k", () => {
    expect(roundsToKeepUnderCreditsLimit(fresh(growingRounds(5, 38_000)))).toBe(4);
    expect(roundsToKeepUnderCreditsLimit(fresh(growingRounds(4, 38_000)))).toBe(3);
});

test("after_a_credits_refusal_dropping_only_rounds_without_a_model_call_does_not_fit", () => {
    // Keeping five drops only the cancelled round, which adds nothing measured: keep four
    const cancelled = [user("p0", "u0", "[Request interrupted by user]")];
    const answered = roundsOfSizes([146_000, 13_000, 13_000, 13_000, 13_000]);

    expect(roundsToKeepUnderCreditsLimit(fresh([cancelled, ...answered]))).toBe(4);
});

test("leaves_out_every_credits_refusal_at_the_end_and_none_before_an_answered_round", () => {
    const answered = growingRounds(2, 1_000);
    const later = [user("p7", "u7"), assistant("a7", "m7", 3_000)];

    const memory = fresh([...answered, refused("p8"), later, refused("p9"), refused("p10")]);

    expect(withoutRefusedRequests(memory).rounds).toEqual([...answered, refused("p8"), later]);
    expect(withoutRefusedRequests(fresh(answered)).rounds).toEqual(answered);
});

test("keeps_a_newest_round_that_ends_in_another_named_api_error", () => {
    const answered = growingRounds(2, 1_000);
    const usageLimit = apiErrorRound("p8", {
        error: "rate_limit",
        apiError: "usage_limit_reached",
    });
    const connection = apiErrorRound("p8", {
        error: "server_error",
        apiError: "connection_failed",
    });

    expect(withoutRefusedRequests(fresh([...answered, usageLimit])).rounds).toHaveLength(3);
    expect(withoutRefusedRequests(fresh([...answered, connection])).rounds).toHaveLength(3);
});

// The compaction runs right after the refusal, so the newest API error is that refused request
test("leaves_out_the_newest_refusal_without_its_api_error_field_and_older_ones_shaped_like_it", () => {
    const answered = growingRounds(2, 1_000);
    const unmarked = (promptId: string) => apiErrorRound(promptId, { error: "rate_limit" });
    const notFound = apiErrorRound("p7", { error: "model_not_found" });

    const twoRefusals = fresh([...answered, unmarked("p8"), unmarked("p9")]);
    const afterOtherError = fresh([...answered, notFound, unmarked("p8")]);
    const afterAnswered = fresh([unmarked("p0"), ...answered, unmarked("p8")]);

    expect(withoutRefusedRequests(twoRefusals).rounds).toEqual(answered);
    expect(withoutRefusedRequests(afterOtherError).rounds).toEqual([...answered, notFound]);
    expect(withoutRefusedRequests(afterAnswered).rounds).toEqual([unmarked("p0"), ...answered]);
});

// A request that ended in Claude Code's API error message with these fields
function apiErrorRound(promptId: string, fields: Record<string, string>): Round {
    const error = { type: "assistant", uuid: `e${promptId}`, isApiErrorMessage: true, ...fields };
    return [user(promptId, `u${promptId}`), error];
}

// A request Claude Code refused for needing usage credits: its prompt and its API error message
function refused(promptId: string): Round {
    const error = {
        type: "assistant",
        uuid: `e${promptId}`,
        isApiErrorMessage: true,
        error: "rate_limit",
        apiError: "long_context_credits_required",
    };
    return [user(promptId, `u${promptId}`), error];
}

// Rounds never rewritten: all of their usage counts
function fresh(rounds: Round[]) {
    return { head: [], rounds };
}

// Our summary entry after a rewrite that kept `kept`
function summaryEntry(kept: Round[]): SessionStoreEntry {
    return { type: "user", uuid: "summary", ...rewriteMark(kept) };
}

// Rounds of the given sizes in one conversation: each one's call sees all rounds so far
function roundsOfSizes(sizes: number[]): Round[] {
    let total = 0;
    return sizes.map((size, index) => {
        total += size;
        return [user(`p${index}`, `u${index}`), assistant(`a${index}`, `m${index}`, total)];
    });
}

function growingRounds(count: number, size: number): Round[] {
    return roundsOfSizes(Array.from({ length: count }, () => size));
}

function user(promptId: string, uuid: string, text = `prompt ${uuid}`): SessionStoreEntry {
    return {
        type: "user",
        uuid,
        promptId,
        message: { role: "user", content: text },
    };
}

function assistant(uuid: string, messageId: string, context: number): SessionStoreEntry {
    return {
        type: "assistant",
        uuid,
        message: {
            id: messageId,
            role: "assistant",
            content: [{ type: "text", text: `reply ${uuid}` }],
            usage: {
                input_tokens: Math.min(context, 3),
                cache_read_input_tokens: Math.max(context - 3, 0),
                cache_creation_input_tokens: 0,
                output_tokens: 10,
            },
        },
    };
}
