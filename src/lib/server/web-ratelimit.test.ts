import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    createCooldownTracker,
    WEB_ANON_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_SECRET_CHANCE
} from "./web-ratelimit";

describe("web random cooldown tracker", () => {
    it("exposes expected web roll rate-limit and secret constants", () => {
        assert.equal(WEB_RANDOM_COOLDOWN_MS, 5000);
        assert.equal(WEB_ANON_RANDOM_COOLDOWN_MS, 2000);
        assert.equal(WEB_RANDOM_SECRET_CHANCE, 0.02);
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
});
