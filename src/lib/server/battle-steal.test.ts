import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    evaluateBattleStealEligibility,
    resolveBattleStealTarget,
    validateStealAttempt,
    type BattleStealInput
} from "./battle-steal";

const USER_A = 100n;
const USER_B = 200n;
const OTHER_USER = 300n;

function makeChallenge(overrides: Partial<BattleStealInput> = {}): BattleStealInput {
    return {
        status: "FINISHED",
        eggAId: 11,
        eggBId: 22,
        userAId: USER_A,
        userBId: USER_B,
        winnerId: 11,
        winnerUserId: USER_A,
        stolenAt: null,
        ...overrides
    };
}

describe("resolveBattleStealTarget", () => {
    it("returns null for non-challenges, unfinished battles, and ties", () => {
        assert.equal(resolveBattleStealTarget(makeChallenge({ status: "OPEN" })), null);
        assert.equal(
            resolveBattleStealTarget(
                makeChallenge({ userAId: null, userBId: null, winnerUserId: null })
            ),
            null
        );
        assert.equal(
            resolveBattleStealTarget(makeChallenge({ winnerId: null, winnerUserId: null })),
            null
        );
    });

    it("resolves loser and target egg for either winning side", () => {
        assert.deepEqual(resolveBattleStealTarget(makeChallenge()), {
            winnerUserId: USER_A,
            loserUserId: USER_B,
            targetEggId: 22
        });

        assert.deepEqual(
            resolveBattleStealTarget(makeChallenge({ winnerId: 22, winnerUserId: USER_B })),
            {
                winnerUserId: USER_B,
                loserUserId: USER_A,
                targetEggId: 11
            }
        );
    });
});

describe("evaluateBattleStealEligibility", () => {
    it("identifies stealable egg when target exists and winner does not own it", () => {
        assert.deepEqual(
            evaluateBattleStealEligibility({
                battle: makeChallenge(),
                targetEggExists: true,
                winnerAlreadyCollected: false
            }),
            {
                loserUserId: USER_B,
                stealableEggId: 22,
                winnerAlreadyCollected: false
            }
        );
    });

    it("flags winnerAlreadyCollected without exposing a stealable egg", () => {
        assert.deepEqual(
            evaluateBattleStealEligibility({
                battle: makeChallenge(),
                targetEggExists: true,
                winnerAlreadyCollected: true
            }),
            {
                loserUserId: USER_B,
                stealableEggId: null,
                winnerAlreadyCollected: true
            }
        );
    });

    it("returns no stealable egg when already stolen or target egg deleted", () => {
        assert.deepEqual(
            evaluateBattleStealEligibility({
                battle: makeChallenge({ stolenAt: "2026-12-17T12:00:00.000Z" }),
                targetEggExists: true,
                winnerAlreadyCollected: false
            }),
            {
                loserUserId: USER_B,
                stealableEggId: null,
                winnerAlreadyCollected: false
            }
        );

        assert.deepEqual(
            evaluateBattleStealEligibility({
                battle: makeChallenge(),
                targetEggExists: false,
                winnerAlreadyCollected: false
            }),
            {
                loserUserId: USER_B,
                stealableEggId: null,
                winnerAlreadyCollected: false
            }
        );
    });
});

describe("validateStealAttempt", () => {
    it("rejects invalid battle states, non-winners, duplicates, deleted eggs, and owned eggs", () => {
        const checks: Array<[string, number, Partial<BattleStealInput>, bigint, boolean, boolean]> =
            [
                ["not_finished", 409, { status: "OPEN" }, USER_A, true, false],
                [
                    "not_a_challenge",
                    400,
                    { userAId: null, userBId: null, winnerUserId: null },
                    USER_A,
                    true,
                    false
                ],
                ["no_winner", 409, { winnerId: null, winnerUserId: null }, USER_A, true, false],
                ["not_winner", 403, {}, USER_B, true, false],
                ["not_winner", 403, {}, OTHER_USER, true, false],
                [
                    "already_stolen",
                    409,
                    { stolenAt: "2026-12-17T12:00:00.000Z" },
                    USER_A,
                    true,
                    false
                ],
                ["egg_deleted", 404, {}, USER_A, false, false],
                ["already_collected", 409, {}, USER_A, true, true]
            ];

        for (const [expectedCode, expectedStatus, overrides, actorId, exists, owned] of checks) {
            const result = validateStealAttempt({
                battle: makeChallenge(overrides),
                actorId,
                targetEggExists: exists,
                winnerAlreadyCollected: owned
            });
            assert.equal(result.ok, false);
            if (!result.ok) {
                assert.equal(result.code, expectedCode);
                assert.equal(result.status, expectedStatus);
                if (expectedCode === "already_collected") {
                    assert.equal(result.eggId, 22);
                }
            }
        }
    });

    it("approves valid steal requests for the winner", () => {
        const res = validateStealAttempt({
            battle: makeChallenge(),
            actorId: USER_A,
            targetEggExists: true,
            winnerAlreadyCollected: false
        });
        assert.deepEqual(res, {
            ok: true,
            loserUserId: USER_B,
            targetEggId: 22
        });
    });
});
