import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    computeDailyStatus,
    computeStreakTransition,
    DAILY_BASE_SECRET_CHANCE,
    DAILY_MILESTONE_SECRET_CHANCE,
    DAILY_SUPPORTER_MILESTONE_SECRET_CHANCE,
    DAILY_SUPPORTER_SECRET_CHANCE,
    DAILY_WEEKLY_FREEZES,
    dailySecretChance,
    diffUtcDays,
    effectiveLastClaimDate,
    isoUtcWeekKey,
    nextUtcMidnightIso,
    utcDateKey
} from "./daily";

describe("daily date helpers", () => {
    it("formats UTC dates, diffs days, and computes next UTC midnight", () => {
        const now = new Date("2026-12-21T23:45:12.345Z");
        assert.equal(utcDateKey(now), "2026-12-21");
        assert.equal(diffUtcDays("2026-12-20", "2026-12-21"), 1);
        assert.equal(diffUtcDays("2026-12-21", "2026-12-21"), 0);
        assert.equal(diffUtcDays("2026-12-22", "2026-12-21"), -1);
        assert.equal(nextUtcMidnightIso(now), "2026-12-22T00:00:00.000Z");
    });

    it("computes ISO UTC week keys accurately across year boundaries", () => {
        assert.equal(isoUtcWeekKey(new Date("2026-12-31T12:00:00Z")), "2026-W53");
        assert.equal(isoUtcWeekKey(new Date("2027-01-01T12:00:00Z")), "2026-W53");
        assert.equal(isoUtcWeekKey(new Date("2027-01-04T12:00:00Z")), "2027-W01");
        assert.equal(isoUtcWeekKey(new Date("2026-12-21T00:00:00Z")), "2026-W52");
    });

    it("falls back to lastDailyAt when dailyLastClaimDate is absent", () => {
        assert.equal(
            effectiveLastClaimDate({
                dailyLastClaimDate: "2026-12-20",
                lastDailyAt: "2026-12-19T12:00:00.000Z"
            }),
            "2026-12-20"
        );
        assert.equal(
            effectiveLastClaimDate({
                dailyLastClaimDate: null,
                lastDailyAt: "2026-12-19T23:59:59.000Z"
            }),
            "2026-12-19"
        );
        assert.equal(effectiveLastClaimDate({ dailyLastClaimDate: null, lastDailyAt: null }), null);
    });

    it("returns expected daily secret chances for free/supporter and milestone days", () => {
        assert.equal(dailySecretChance(false, false), DAILY_BASE_SECRET_CHANCE);
        assert.equal(dailySecretChance(true, false), DAILY_SUPPORTER_SECRET_CHANCE);
        assert.equal(dailySecretChance(false, true), DAILY_MILESTONE_SECRET_CHANCE);
        assert.equal(dailySecretChance(true, true), DAILY_SUPPORTER_MILESTONE_SECRET_CHANCE);
    });
});

describe("computeStreakTransition", () => {
    it("starts streak at 1 on first claim and increments on consecutive UTC days", () => {
        const first = computeStreakTransition({
            prevClaimDate: null,
            currentStreak: 0,
            bestStreak: 0,
            freezeWeek: null,
            freezesUsed: 0,
            isSupporter: false,
            now: new Date("2026-12-21T10:00:00Z")
        });
        assert.equal(first.alreadyClaimed, false);
        assert.equal(first.nextStreak, 1);
        assert.equal(first.nextBestStreak, 1);
        assert.equal(first.isMilestone, false);
        assert.equal(first.secretChance, 0.02);

        const next = computeStreakTransition({
            prevClaimDate: "2026-12-20",
            currentStreak: 6,
            bestStreak: 6,
            freezeWeek: null,
            freezesUsed: 0,
            isSupporter: false,
            now: new Date("2026-12-21T00:00:01Z")
        });
        assert.equal(next.alreadyClaimed, false);
        assert.equal(next.nextStreak, 7);
        assert.equal(next.isMilestone, true);
        assert.equal(next.secretChance, 0.25);

        const day14 = computeStreakTransition({
            prevClaimDate: "2026-12-20",
            currentStreak: 13,
            bestStreak: 13,
            freezeWeek: "2026-W52",
            freezesUsed: 0,
            isSupporter: true,
            now: new Date("2026-12-21T00:00:01Z")
        });
        assert.equal(day14.nextStreak, 14);
        assert.equal(day14.isMilestone, true);
        assert.equal(day14.secretChance, 0.5);
    });

    it("detects already-claimed UTC day and prevents double claims", () => {
        const sameDay = computeStreakTransition({
            prevClaimDate: "2026-12-21",
            currentStreak: 4,
            bestStreak: 10,
            freezeWeek: "2026-W52",
            freezesUsed: 1,
            isSupporter: true,
            now: new Date("2026-12-21T23:59:59Z")
        });
        assert.equal(sameDay.alreadyClaimed, true);
        assert.equal(sameDay.nextStreak, 4);
        assert.equal(sameDay.nextBestStreak, 10);
        assert.equal(sameDay.freezesConsumed, 0);
        assert.equal(sameDay.freezesRemaining, 1);
    });

    it("breaks streak for free users on missed day, auto-freezes up to 2 days for supporters, and resets weekly", () => {
        const freeMiss = computeStreakTransition({
            prevClaimDate: "2026-12-19",
            currentStreak: 5,
            bestStreak: 8,
            freezeWeek: null,
            freezesUsed: 0,
            isSupporter: false,
            now: new Date("2026-12-21T12:00:00Z")
        });
        assert.equal(freeMiss.nextStreak, 1);
        assert.equal(freeMiss.nextBestStreak, 8);
        assert.equal(freeMiss.streakBroken, true);
        assert.equal(freeMiss.freezesConsumed, 0);

        const supMiss1 = computeStreakTransition({
            prevClaimDate: "2026-12-19",
            currentStreak: 5,
            bestStreak: 8,
            freezeWeek: "2026-W52",
            freezesUsed: 0,
            isSupporter: true,
            now: new Date("2026-12-21T12:00:00Z")
        });
        assert.equal(supMiss1.nextStreak, 6);
        assert.equal(supMiss1.freezesConsumed, 1);
        assert.equal(supMiss1.freezesRemaining, 1);
        assert.equal(supMiss1.streakBroken, false);

        const supMiss2 = computeStreakTransition({
            prevClaimDate: "2026-12-18",
            currentStreak: 5,
            bestStreak: 8,
            freezeWeek: "2026-W52",
            freezesUsed: 0,
            isSupporter: true,
            now: new Date("2026-12-21T12:00:00Z")
        });
        assert.equal(supMiss2.nextStreak, 6);
        assert.equal(supMiss2.freezesConsumed, 2);
        assert.equal(supMiss2.freezesRemaining, 0);

        const supMiss3 = computeStreakTransition({
            prevClaimDate: "2026-12-17",
            currentStreak: 5,
            bestStreak: 8,
            freezeWeek: "2026-W52",
            freezesUsed: 0,
            isSupporter: true,
            now: new Date("2026-12-21T12:00:00Z")
        });
        assert.equal(supMiss3.nextStreak, 1);
        assert.equal(supMiss3.streakBroken, true);
        assert.equal(supMiss3.freezesConsumed, 0);

        // Old week's used freezes reset in the new ISO week (Monday 2026-12-21 starts W52).
        const weekReset = computeStreakTransition({
            prevClaimDate: "2026-12-19",
            currentStreak: 4,
            bestStreak: 4,
            freezeWeek: "2026-W51",
            freezesUsed: 2,
            isSupporter: true,
            now: new Date("2026-12-21T12:00:00Z")
        });
        assert.equal(weekReset.freezeWeek, "2026-W52");
        assert.equal(weekReset.freezesConsumed, 1);
        assert.equal(weekReset.freezesRemaining, DAILY_WEEKLY_FREEZES - 1);
        assert.equal(weekReset.nextStreak, 5);
    });
});

describe("computeDailyStatus", () => {
    it("shows unclaimed status, freeze preview, and milestone odds", () => {
        const status = computeDailyStatus(
            {
                dailyLastClaimDate: "2026-12-19",
                lastDailyAt: null,
                dailyStreak: 6,
                dailyBestStreak: 6,
                dailyEggId: 42,
                dailyRerollDate: null,
                dailyFreezeWeek: "2026-W52",
                dailyFreezesUsed: 0
            },
            true,
            new Date("2026-12-21T08:00:00Z")
        );
        assert.equal(status.claimed_today, false);
        assert.equal(status.can_claim, true);
        assert.equal(status.can_reroll, false);
        assert.equal(status.streak, 6);
        assert.equal(status.freezes_needed, 1);
        assert.equal(status.freezes_remaining, 2);
        assert.equal(status.next_claim_streak, 7);
        assert.equal(status.next_claim_is_milestone, true);
        assert.equal(status.next_claim_secret_chance, 0.5);
        assert.equal(status.daily_egg_id, null);
    });

    it("shows claimed status and supporter reroll eligibility", () => {
        const eligible = computeDailyStatus(
            {
                dailyLastClaimDate: "2026-12-21",
                lastDailyAt: "2026-12-21T05:00:00.000Z",
                dailyStreak: 0,
                dailyBestStreak: 0,
                dailyEggId: 99,
                dailyRerollDate: null,
                dailyFreezeWeek: "2026-W52",
                dailyFreezesUsed: 0
            },
            true,
            new Date("2026-12-21T08:00:00Z")
        );
        assert.equal(eligible.claimed_today, true);
        assert.equal(eligible.can_claim, false);
        assert.equal(eligible.streak, 1);
        assert.equal(eligible.daily_egg_id, 99);
        assert.equal(eligible.can_reroll, true);
        assert.equal(eligible.rerolled_today, false);

        const afterReroll = computeDailyStatus(
            {
                dailyLastClaimDate: "2026-12-21",
                lastDailyAt: "2026-12-21T05:00:00.000Z",
                dailyStreak: 3,
                dailyBestStreak: 3,
                dailyEggId: 100,
                dailyRerollDate: "2026-12-21",
                dailyFreezeWeek: "2026-W52",
                dailyFreezesUsed: 0
            },
            true,
            new Date("2026-12-21T08:00:00Z")
        );
        assert.equal(afterReroll.can_reroll, false);
        assert.equal(afterReroll.rerolled_today, true);

        const freeUser = computeDailyStatus(
            {
                dailyLastClaimDate: "2026-12-21",
                lastDailyAt: "2026-12-21T05:00:00.000Z",
                dailyStreak: 3,
                dailyBestStreak: 3,
                dailyEggId: 100,
                dailyRerollDate: null,
                dailyFreezeWeek: null,
                dailyFreezesUsed: 0
            },
            false,
            new Date("2026-12-21T08:00:00Z")
        );
        assert.equal(freeUser.can_reroll, false);
        assert.equal(freeUser.freezes_max, 0);
        assert.equal(freeUser.freezes_remaining, 0);
    });
});
