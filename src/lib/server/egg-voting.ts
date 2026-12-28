export type VoteValue = -1 | 1;
export type EffectiveVote = -1 | 0 | 1;
export type VoteAction = "upvoted" | "downvoted" | "removed";

/** Expanding vote-score tolerances used when matchmaking randomized battle opponents. */
export const MMR_SCORE_BANDS = [2, 5, 10, 25] as const;

export function resolveVoteTransition(
    previousVote: EffectiveVote,
    requestedVote: VoteValue
): {
    nextVote: EffectiveVote;
    delta: number;
    action: VoteAction;
} {
    if (previousVote === requestedVote) {
        return {
            nextVote: 0,
            delta: -previousVote,
            action: "removed"
        };
    }

    return {
        nextVote: requestedVote,
        delta: requestedVote - previousVote,
        action: requestedVote === 1 ? "upvoted" : "downvoted"
    };
}

export function buildMmrBandBounds(
    targetScore: number,
    bands: readonly number[] = MMR_SCORE_BANDS
): Array<{ min: number; max: number } | null> {
    return [...bands.map((band) => ({ min: targetScore - band, max: targetScore + band })), null];
}

export function pickMmrCandidateId(
    targetScore: number,
    candidates: ReadonlyArray<{ id: number; voteScore: number }>,
    bands: readonly number[] = MMR_SCORE_BANDS,
    rng: () => number = Math.random
): number | null {
    if (candidates.length === 0) return null;

    const pickFrom = (pool: ReadonlyArray<{ id: number; voteScore: number }>): number => {
        const index = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
        return pool[index].id;
    };

    for (const band of bands) {
        const matching = candidates.filter((c) => Math.abs(c.voteScore - targetScore) <= band);
        if (matching.length > 0) {
            return pickFrom(matching);
        }
    }

    return pickFrom(candidates);
}
