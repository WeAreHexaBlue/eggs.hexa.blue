import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    createCooldownTracker,
    createWindowRateLimiter,
    WEB_ANON_RANDOM_COOLDOWN_MS,
    WEB_BATTLE_COOLDOWN_MS,
    WEB_CHALLENGE_COOLDOWN_MS,
    WEB_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_SECRET_CHANCE,
    WEB_REPORT_COOLDOWN_MS,
    WEB_SUPPORTER_BATTLE_COOLDOWN_MS,
    WEB_SUPPORTER_CHALLENGE_COOLDOWN_MS,
    WEB_SUPPORTER_RANDOM_COOLDOWN_MS,
    WEB_SUPPORTER_RANDOM_SECRET_CHANCE,
    WEB_SUPPORTER_REPORT_COOLDOWN_MS,
    webBattleCooldownMs,
    webChallengeCooldownMs,
    webRandomCooldownMs,
    webRandomSecretChance,
    webReportCooldownMs
} from "./web-ratelimit";

describe("web random cooldown tracker", () => {
    it("exposes expected web roll rate-limit and secret constants", () => {
        assert.equal(WEB_RANDOM_COOLDOWN_MS, 5000);
        assert.equal(WEB_SUPPORTER_RANDOM_COOLDOWN_MS, 2500);
        assert.equal(WEB_ANON_RANDOM_COOLDOWN_MS, 2000);
        assert.equal(WEB_RANDOM_SECRET_CHANCE, 0.02);
        assert.equal(WEB_SUPPORTER_RANDOM_SECRET_CHANCE, 0.25);
        assert.equal(WEB_BATTLE_COOLDOWN_MS, 5000);
        assert.equal(WEB_SUPPORTER_BATTLE_COOLDOWN_MS, 2500);
        assert.equal(WEB_CHALLENGE_COOLDOWN_MS, 5000);
        assert.equal(WEB_SUPPORTER_CHALLENGE_COOLDOWN_MS, 2500);
        assert.equal(WEB_REPORT_COOLDOWN_MS, 15000);
        assert.equal(WEB_SUPPORTER_REPORT_COOLDOWN_MS, 7500);
    });

    it("selects normal vs Supporter cooldowns and secret chances", () => {
        assert.equal(webRandomCooldownMs(false), 5000);
        assert.equal(webRandomCooldownMs(true), 2500);
        assert.equal(webRandomSecretChance(false), 0.02);
        assert.equal(webRandomSecretChance(true), 0.25);
        assert.equal(webBattleCooldownMs(false), 5000);
        assert.equal(webBattleCooldownMs(true), 2500);
        assert.equal(webChallengeCooldownMs(false), 5000);
        assert.equal(webChallengeCooldownMs(true), 2500);
        assert.equal(webReportCooldownMs(false), 15000);
        assert.equal(webReportCooldownMs(true), 7500);
    });

    it("enforces per-key cooldowns and expires entries accurately", () => {
        const tracker = createCooldownTracker(5000, 3);
        assert.deepEqual(tracker.checkAndConsume("user:1", 10_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(tracker.checkAndConsume("user:1", 12_000), {
            allowed: false,
            retryAfterMs: 3000
        });
        assert.deepEqual(tracker.checkAndConsume("user:2", 12_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(tracker.checkAndConsume("user:1", 15_000), {
            allowed: true,
            retryAfterMs: 0
        });

        tracker.checkAndConsume("user:3", 15_100);
        tracker.checkAndConsume("user:4", 25_000);
        assert.ok(tracker.size() <= 3);

        tracker.reset();
        assert.equal(tracker.size(), 0);
    });

    it("supports overrideCooldownMs for Supporter halved cooldowns", () => {
        const tracker = createCooldownTracker(5000);
        assert.deepEqual(tracker.checkAndConsume("sup:1", 10_000, 2500), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(tracker.checkAndConsume("sup:1", 11_000, 2500), {
            allowed: false,
            retryAfterMs: 1500
        });
        assert.deepEqual(tracker.checkAndConsume("sup:1", 12_500, 2500), {
            allowed: true,
            retryAfterMs: 0
        });
    });

    it("refreshes LRU order on repeat consume so active rate-limited keys survive overflow", () => {
        const tracker = createCooldownTracker(5000, 3);
        tracker.checkAndConsume("a", 0);
        tracker.checkAndConsume("b", 1_000);
        tracker.checkAndConsume("c", 2_000);
        // "a" expires at 5_000 and is re-consumed at 6_000, moving to newest
        assert.equal(tracker.checkAndConsume("a", 6_000).allowed, true);
        // Adding "d" at 6_100 should evict oldest active ("b"), keeping "a"
        assert.equal(tracker.checkAndConsume("d", 6_100).allowed, true);
        assert.equal(tracker.size(), 3);
        assert.equal(tracker.checkAndConsume("a", 6_200).allowed, false);
    });

    it("batch-evicts at capacity without dropping newer active keys", () => {
        const tracker = createCooldownTracker(5000, 20);
        for (let i = 0; i < 20; i++) {
            assert.equal(tracker.checkAndConsume(`u${i}`, 10_000 + i).allowed, true);
        }
        assert.equal(tracker.size(), 20);
        // Triggers 10% batch eviction (2 oldest: u0, u1) when inserting u20
        assert.equal(tracker.checkAndConsume("u20", 10_100).allowed, true);
        assert.equal(tracker.size(), 19);
        assert.equal(tracker.checkAndConsume("u19", 10_150).allowed, false);
        assert.equal(tracker.checkAndConsume("u0", 10_150).allowed, true);
    });
});

describe("window rate limiter", () => {
    it("allows bursts up to maxRequests inside the window and resets afterwards", () => {
        const limiter = createWindowRateLimiter(3, 10_000, 5);
        assert.deepEqual(limiter.checkAndConsume("ip:1", 1_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(limiter.checkAndConsume("ip:1", 2_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(limiter.checkAndConsume("ip:1", 3_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(limiter.checkAndConsume("ip:1", 4_000), {
            allowed: false,
            retryAfterMs: 7_000
        });
        assert.deepEqual(limiter.checkAndConsume("ip:2", 4_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.deepEqual(limiter.checkAndConsume("ip:1", 11_000), {
            allowed: true,
            retryAfterMs: 0
        });
        assert.equal(limiter.size(), 2);
        limiter.reset("ip:1");
        assert.equal(limiter.size(), 1);
    });
});
