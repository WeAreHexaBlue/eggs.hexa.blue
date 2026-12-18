import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    buildMmrBandBounds,
    MMR_SCORE_BANDS,
    pickMmrCandidateId,
    resolveVoteTransition
} from "./egg-voting";

describe("resolveVoteTransition", () => {
    it("handles all six toggle and switch transitions", () => {
        assert.deepEqual(resolveVoteTransition(0, 1), {
            nextVote: 1,
            delta: 1,
            action: "upvoted"
        });
        assert.deepEqual(resolveVoteTransition(0, -1), {
            nextVote: -1,
            delta: -1,
            action: "downvoted"
        });
        assert.deepEqual(resolveVoteTransition(1, 1), {
            nextVote: 0,
            delta: -1,
            action: "removed"
        });
        assert.deepEqual(resolveVoteTransition(-1, -1), {
            nextVote: 0,
            delta: 1,
            action: "removed"
        });
        assert.deepEqual(resolveVoteTransition(1, -1), {
            nextVote: -1,
            delta: -2,
            action: "downvoted"
        });
        assert.deepEqual(resolveVoteTransition(-1, 1), {
            nextVote: 1,
            delta: 2,
            action: "upvoted"
        });
    });
});

describe("buildMmrBandBounds", () => {
    it("builds expanding score bounds with unbounded null fallback for positive, zero, and negative scores", () => {
        assert.deepEqual(buildMmrBandBounds(10), [
            { min: 8, max: 12 },
            { min: 5, max: 15 },
            { min: 0, max: 20 },
            { min: -15, max: 35 },
            null
        ]);
        assert.deepEqual(buildMmrBandBounds(0), [
            { min: -2, max: 2 },
            { min: -5, max: 5 },
            { min: -10, max: 10 },
            { min: -25, max: 25 },
            null
        ]);
        assert.deepEqual(buildMmrBandBounds(-7), [
            { min: -9, max: -5 },
            { min: -12, max: -2 },
            { min: -17, max: 3 },
            { min: -32, max: 18 },
            null
        ]);
        assert.deepEqual(MMR_SCORE_BANDS, [2, 5, 10, 25]);
    });
});

describe("pickMmrCandidateId", () => {
    it("returns null for an empty candidate pool", () => {
        assert.equal(pickMmrCandidateId(5, []), null);
    });

    it("selects from the tightest matching MMR band", () => {
        const candidates = [
            { id: 1, voteScore: 50 },
            { id: 2, voteScore: 12 }, // diff 2 (matches ±2)
            { id: 3, voteScore: 8 }, // diff 2 (matches ±2)
            { id: 4, voteScore: 14 } // diff 4 (matches ±5 only)
        ];

        assert.equal(
            pickMmrCandidateId(10, candidates, MMR_SCORE_BANDS, () => 0),
            2
        );
        assert.equal(
            pickMmrCandidateId(10, candidates, MMR_SCORE_BANDS, () => 0.99),
            3
        );
    });

    it("expands progressively through ±5, ±10, ±25 and falls back to all candidates", () => {
        assert.equal(
            pickMmrCandidateId(
                10,
                [
                    { id: 10, voteScore: 15 },
                    { id: 11, voteScore: 19 },
                    { id: 12, voteScore: 50 }
                ],
                MMR_SCORE_BANDS,
                () => 0
            ),
            10
        );

        assert.equal(
            pickMmrCandidateId(
                10,
                [
                    { id: 20, voteScore: 0 },
                    { id: 21, voteScore: 30 }
                ],
                MMR_SCORE_BANDS,
                () => 0
            ),
            20
        );

        assert.equal(
            pickMmrCandidateId(
                10,
                [
                    { id: 30, voteScore: -15 },
                    { id: 31, voteScore: 100 }
                ],
                MMR_SCORE_BANDS,
                () => 0
            ),
            30
        );

        assert.equal(
            pickMmrCandidateId(
                -5,
                [
                    { id: 40, voteScore: 80 },
                    { id: 41, voteScore: -50 }
                ],
                MMR_SCORE_BANDS,
                () => 0.75
            ),
            41
        );
    });
});
