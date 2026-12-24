import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    BOOST_SWITCH_COOLDOWN_MS,
    allowedAutoDropIntervals,
    buildUserBoostStatus,
    canSwitchBoost,
    computeBoostTier,
    effectiveAutoDropInterval,
    effectiveEggboardEmoji,
    guildRateLimitMultiplier,
    isAutoDropDue,
    isValidEggboardEmojiInput,
    parseCustomDiscordEmojiId
} from "./boosts";

describe("boost tiers and perks", () => {
    it("maps active boost counts to tiers 0, 1, and 2", () => {
        assert.equal(computeBoostTier(0), 0);
        assert.equal(computeBoostTier(1), 1);
        assert.equal(computeBoostTier(2), 2);
        assert.equal(computeBoostTier(5), 2);
    });

    it("computes guild rate-limit multipliers and allowed intervals", () => {
        assert.equal(guildRateLimitMultiplier(0), 1.0);
        assert.equal(guildRateLimitMultiplier(1), 1.5);
        assert.equal(guildRateLimitMultiplier(2), 2.0);
        assert.deepEqual(allowedAutoDropIntervals(0), []);
        assert.deepEqual(allowedAutoDropIntervals(1), [24, 12, 6]);
        assert.deepEqual(allowedAutoDropIntervals(2), [24, 12, 6, 3]);
    });

    it("soft-pauses perks at tier 0 and clamps 3h auto-drop to 6h at tier 1", () => {
        assert.equal(effectiveEggboardEmoji("🔥", 0), "🥚");
        assert.equal(effectiveEggboardEmoji("🔥", 1), "🔥");
        assert.equal(effectiveEggboardEmoji(null, 2), "🥚");

        assert.equal(effectiveAutoDropInterval(6, 0), null);
        assert.equal(effectiveAutoDropInterval(3, 1), 6);
        assert.equal(effectiveAutoDropInterval(3, 2), 3);
        assert.equal(effectiveAutoDropInterval(24, 1), 24);
    });
});

describe("custom eggboard emoji validation", () => {
    it("accepts Unicode and Discord custom emojis and rejects invalid text", () => {
        assert.equal(isValidEggboardEmojiInput("🔥"), true);
        assert.equal(isValidEggboardEmojiInput("⭐️"), true);
        assert.equal(isValidEggboardEmojiInput("<:egg_gold:123456789012345678>"), true);
        assert.equal(isValidEggboardEmojiInput("<a:spin:123456789012345678>"), true);
        assert.equal(
            parseCustomDiscordEmojiId("<a:spin:123456789012345678>"),
            "123456789012345678"
        );
        assert.equal(parseCustomDiscordEmojiId("🔥"), null);

        assert.equal(isValidEggboardEmojiInput(""), false);
        assert.equal(isValidEggboardEmojiInput("hello"), false);
        assert.equal(isValidEggboardEmojiInput("🔥 🌟"), false);
        assert.equal(isValidEggboardEmojiInput("<script>"), false);
        assert.equal(isValidEggboardEmojiInput("123"), false);
    });
});

describe("canSwitchBoost and isAutoDropDue", () => {
    it("enforces 7-day switch cooldown unless first boost, same guild, or bot left old server", () => {
        const start = Date.UTC(2026, 11, 1, 0, 0, 0);
        const startIso = new Date(start).toISOString();

        assert.deepEqual(canSwitchBoost(null, "2", null, true, start), { allowed: true });
        assert.deepEqual(canSwitchBoost(startIso, "1", "1", true, start + 1000), { allowed: true });
        assert.deepEqual(canSwitchBoost(startIso, "2", "1", false, start + 1000), {
            allowed: true
        });

        const blocked = canSwitchBoost(startIso, "2", "1", true, start + 1000);
        assert.equal(blocked.allowed, false);
        if (!blocked.allowed) {
            assert.equal(
                blocked.next_switch_at,
                new Date(start + BOOST_SWITCH_COOLDOWN_MS).toISOString()
            );
        }

        assert.deepEqual(
            canSwitchBoost(startIso, "2", "1", true, start + BOOST_SWITCH_COOLDOWN_MS),
            { allowed: true }
        );
    });

    it("determines whether an auto-drop is due", () => {
        const now = Date.UTC(2026, 11, 1, 12, 0, 0);
        assert.equal(isAutoDropDue(null, null, now), false);
        assert.equal(isAutoDropDue(null, 6, now), true);
        assert.equal(isAutoDropDue(new Date(now - 5 * 3600_000).toISOString(), 6, now), false);
        assert.equal(isAutoDropDue(new Date(now - 6 * 3600_000).toISOString(), 6, now), true);
    });
});

describe("buildUserBoostStatus", () => {
    it("marks boost active when user is a supporter and paused when inactive", () => {
        const switchedAt = "2026-12-01T00:00:00.000Z";
        const expectedCooldownEnd = new Date(
            Date.parse(switchedAt) + BOOST_SWITCH_COOLDOWN_MS
        ).toISOString();

        assert.deepEqual(
            buildUserBoostStatus({
                userId: "123",
                guildId: "456",
                switchedAt,
                isSupporter: true,
                guildBoostCount: 1
            }),
            {
                user_id: "123",
                guild_id: "456",
                switched_at: switchedAt,
                can_switch_free_at: expectedCooldownEnd,
                guild_boost_count: 1,
                guild_boost_tier: 1,
                paused: false
            }
        );

        assert.deepEqual(
            buildUserBoostStatus({
                userId: "123",
                guildId: "456",
                switchedAt,
                isSupporter: false,
                guildBoostCount: 0
            }),
            {
                user_id: "123",
                guild_id: "456",
                switched_at: switchedAt,
                can_switch_free_at: expectedCooldownEnd,
                guild_boost_count: 0,
                guild_boost_tier: 0,
                paused: true
            }
        );
    });
});
