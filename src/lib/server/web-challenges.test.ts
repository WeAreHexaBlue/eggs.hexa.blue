import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    canViewChallengeEggA,
    generateChallengeCode,
    isValidBattleDuration,
    isValidChallengeCode,
    normalizeBattleDuration,
    validateChallengeAcceptance,
    validateChallengeEggs,
    validateChallengeOpen
} from "./web-challenges";

describe("web challenge duration and code helpers", () => {
    it("validates and normalizes battle durations between 1 and 1440 minutes", () => {
        assert.equal(isValidBattleDuration(1), true);
        assert.equal(isValidBattleDuration(1440), true);
        assert.equal(isValidBattleDuration(0), false);
        assert.equal(isValidBattleDuration(1441), false);
        assert.equal(normalizeBattleDuration("15"), 15);
        assert.equal(normalizeBattleDuration("9999"), 5);
        assert.equal(normalizeBattleDuration(undefined), 5);
    });

    it("generates and validates URL-safe challenge codes", () => {
        const code = generateChallengeCode();
        assert.equal(isValidChallengeCode(code), true);
        assert.equal(isValidChallengeCode("abc"), false);
        assert.equal(isValidChallengeCode("bad/code!"), false);
    });
});

describe("validateChallengeAcceptance", () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const future = "2026-06-02T12:00:00.000Z";
    const past = "2026-05-31T12:00:00.000Z";

    it("accepts a valid open non-expired challenge between different users and eggs", () => {
        assert.deepEqual(
            validateChallengeAcceptance({
                status: "OPEN",
                expiresAt: future,
                challengerId: 100n,
                acceptorId: 200n,
                eggAId: 10,
                eggBId: 20,
                eggASecret: false,
                eggBSecret: false,
                now
            }),
            { ok: true }
        );
    });

    it("rejects cancelled, accepted, expired, self, duplicate-egg, and secret challenges", () => {
        assert.equal(
            validateChallengeAcceptance({
                status: "CANCELLED",
                expiresAt: future,
                challengerId: 100n,
                acceptorId: 200n,
                eggAId: 10,
                eggBId: 20,
                eggASecret: false,
                eggBSecret: false,
                now
            }).ok,
            false
        );

        const expired = validateChallengeAcceptance({
            status: "OPEN",
            expiresAt: past,
            challengerId: 100n,
            acceptorId: 200n,
            eggAId: 10,
            eggBId: 20,
            eggASecret: false,
            eggBSecret: false,
            now
        });
        assert.equal(expired.ok, false);
        if (!expired.ok) assert.equal(expired.httpStatus, 410);

        const selfAccept = validateChallengeAcceptance({
            status: "OPEN",
            expiresAt: future,
            challengerId: 100n,
            acceptorId: 100n,
            eggAId: 10,
            eggBId: 20,
            eggASecret: false,
            eggBSecret: false,
            now
        });
        assert.equal(selfAccept.ok, false);
        if (!selfAccept.ok) assert.equal(selfAccept.code, "cannot_accept_own_challenge");

        const sameEgg = validateChallengeAcceptance({
            status: "OPEN",
            expiresAt: future,
            challengerId: 100n,
            acceptorId: 200n,
            eggAId: 10,
            eggBId: 10,
            eggASecret: false,
            eggBSecret: false,
            now
        });
        assert.equal(sameEgg.ok, false);
        if (!sameEgg.ok) assert.equal(sameEgg.code, "same_egg");

        const secretEgg = validateChallengeAcceptance({
            status: "OPEN",
            expiresAt: future,
            challengerId: 100n,
            acceptorId: 200n,
            eggAId: 10,
            eggBId: 20,
            eggASecret: false,
            eggBSecret: true,
            now
        });
        assert.equal(secretEgg.ok, false);
        if (!secretEgg.ok) assert.equal(secretEgg.code, "secret_egg_ineligible");
    });

    it("guards visibility of secret Egg A inside challenge previews", () => {
        assert.equal(
            canViewChallengeEggA({
                eggASecret: false,
                viewerUserId: null,
                challengerId: 100n
            }),
            true
        );
        assert.equal(
            canViewChallengeEggA({
                eggASecret: true,
                viewerUserId: 999n,
                challengerId: 100n,
                acceptorId: 200n
            }),
            false
        );
        assert.equal(
            canViewChallengeEggA({
                eggASecret: true,
                viewerUserId: 100n,
                challengerId: 100n,
                acceptorId: null
            }),
            true
        );
    });

    it("splits open and egg validation cleanly", () => {
        assert.deepEqual(
            validateChallengeOpen({
                status: "OPEN",
                expiresAt: future,
                challengerId: 100n,
                acceptorId: 200n,
                now
            }),
            { ok: true }
        );
        const eggErr = validateChallengeEggs({
            eggAId: 5,
            eggBId: 5,
            eggASecret: false,
            eggBSecret: false
        });
        assert.equal(eggErr.ok, false);
        if (!eggErr.ok) assert.equal(eggErr.code, "same_egg");
    });
});
