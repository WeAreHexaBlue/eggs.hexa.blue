import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    checkEggboardEligibility,
    DEFAULT_EGGBOARD_THRESHOLD,
    EGGBOARD_ACCENT_COLOR,
    EGGBOARD_SECRET_ACCENT_COLOR,
    eggAccentColor,
    eggTitleMarker,
    formatEggboardHeader,
    isValidEggboardThreshold,
    normalizeEggboardThreshold,
    resolveEggboardRating,
    shouldPromoteEggboardSecret
} from "./eggboard";

describe("threshold validation", () => {
    it("accepts integers in 1..1000 and rejects out-of-range or non-integers", () => {
        assert.equal(isValidEggboardThreshold(1), true);
        assert.equal(isValidEggboardThreshold(5), true);
        assert.equal(isValidEggboardThreshold(1000), true);

        assert.equal(isValidEggboardThreshold(0), false);
        assert.equal(isValidEggboardThreshold(-3), false);
        assert.equal(isValidEggboardThreshold(1001), false);
        assert.equal(isValidEggboardThreshold(4.5), false);
        assert.equal(isValidEggboardThreshold(Number.NaN), false);
        assert.equal(isValidEggboardThreshold("5"), false);

        assert.equal(normalizeEggboardThreshold(12), 12);
        assert.equal(normalizeEggboardThreshold(0), DEFAULT_EGGBOARD_THRESHOLD);
        assert.equal(normalizeEggboardThreshold(null), DEFAULT_EGGBOARD_THRESHOLD);
    });
});

describe("checkEggboardEligibility", () => {
    const base = {
        eggboardChannelId: "999",
        sourceChannelId: "111",
        authorIsBot: false,
        authorIsWebhook: false,
        sourceIsNsfw: false,
        boardIsNsfw: false,
        alreadyRecorded: false,
        reactionCount: 5,
        threshold: 5
    };

    it("rejects disabled guilds, board self-posts, bots, webhooks, NSFW-to-SFW, recorded, and below-threshold", () => {
        assert.deepEqual(checkEggboardEligibility({ ...base, eggboardChannelId: null }), {
            eligible: false,
            reason: "disabled"
        });
        assert.deepEqual(checkEggboardEligibility({ ...base, sourceChannelId: "999" }), {
            eligible: false,
            reason: "same_channel"
        });
        assert.deepEqual(checkEggboardEligibility({ ...base, authorIsBot: true }), {
            eligible: false,
            reason: "bot_or_webhook"
        });
        assert.deepEqual(checkEggboardEligibility({ ...base, authorIsWebhook: true }), {
            eligible: false,
            reason: "bot_or_webhook"
        });
        assert.deepEqual(
            checkEggboardEligibility({ ...base, sourceIsNsfw: true, boardIsNsfw: false }),
            { eligible: false, reason: "nsfw_to_sfw_board" }
        );
        assert.deepEqual(checkEggboardEligibility({ ...base, alreadyRecorded: true }), {
            eligible: false,
            reason: "already_recorded"
        });
        assert.deepEqual(checkEggboardEligibility({ ...base, reactionCount: 4 }), {
            eligible: false,
            reason: "below_threshold"
        });
    });

    it("allows valid SFW-to-SFW and NSFW-to-NSFW messages meeting threshold", () => {
        assert.deepEqual(checkEggboardEligibility(base), { eligible: true });
        assert.deepEqual(
            checkEggboardEligibility({
                ...base,
                sourceIsNsfw: true,
                boardIsNsfw: true,
                reactionCount: 9
            }),
            { eligible: true }
        );
    });
});

describe("resolveEggboardRating", () => {
    const defaultRatings = {
        normal: ["SAFE", "QUESTIONABLE"] as const,
        nsfw: ["SAFE", "QUESTIONABLE", "EXPLICIT"] as const
    };
    const guildRatings = {
        normal: [...defaultRatings.normal],
        nsfw: [...defaultRatings.nsfw]
    };
    const emptyOverrides = { safe: [], questionable: [], explicit: [] };

    it("uses SAFE for SFW channels and EXPLICIT for NSFW channels when no override exists", () => {
        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: emptyOverrides,
                sourceChannelId: "100",
                sourceIsNsfw: false,
                boardIsNsfw: false,
                guildRatings
            }),
            { ok: true, rating: "SAFE" }
        );

        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: emptyOverrides,
                sourceChannelId: "200",
                sourceIsNsfw: true,
                boardIsNsfw: true,
                guildRatings
            }),
            { ok: true, rating: "EXPLICIT" }
        );
    });

    it("blocks NSFW source messages when the Eggboard channel is SFW", () => {
        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: emptyOverrides,
                sourceChannelId: "200",
                sourceIsNsfw: true,
                boardIsNsfw: false,
                guildRatings
            }),
            { ok: false, reason: "nsfw_to_sfw_board" }
        );
    });

    it("applies channel overrides and falls back to parent channel overrides for threads", () => {
        const overrides = { safe: [], questionable: ["100"], explicit: ["200"] };

        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: overrides,
                sourceChannelId: "999",
                parentChannelId: "100",
                sourceIsNsfw: false,
                boardIsNsfw: false,
                guildRatings
            }),
            { ok: true, rating: "QUESTIONABLE" }
        );

        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: overrides,
                sourceChannelId: "200",
                sourceIsNsfw: false,
                boardIsNsfw: true,
                guildRatings
            }),
            { ok: false, reason: "rating_not_allowed" }
        );
    });

    it("enforces allowed-ratings in both source and Eggboard channels", () => {
        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: emptyOverrides,
                sourceChannelId: "200",
                sourceIsNsfw: true,
                boardIsNsfw: true,
                guildRatings: {
                    normal: ["SAFE"],
                    nsfw: ["SAFE", "QUESTIONABLE"]
                }
            }),
            { ok: false, reason: "rating_not_allowed" }
        );

        assert.deepEqual(
            resolveEggboardRating({
                channelRatings: emptyOverrides,
                sourceChannelId: "100",
                sourceIsNsfw: false,
                boardIsNsfw: true,
                guildRatings: {
                    normal: ["QUESTIONABLE"],
                    nsfw: ["EXPLICIT"]
                }
            }),
            { ok: false, reason: "rating_not_allowed" }
        );
    });
});

describe("eggAccentColor, eggTitleMarker, formatEggboardHeader, and shouldPromoteEggboardSecret", () => {
    it("uses Teal for SAFE Eggboard, Diamond Cyan for Secret Eggboard, and preserves warning/explicit priorities", () => {
        assert.equal(
            eggAccentColor({ rating: "SAFE", secret: false, eggboard: true }),
            EGGBOARD_ACCENT_COLOR
        );
        assert.equal(eggAccentColor({ rating: "SAFE", secret: false, eggboard: false }), 0x5865f2);
        assert.equal(
            eggAccentColor({ rating: "QUESTIONABLE", secret: false, eggboard: true }),
            0xe67e22
        );
        assert.equal(
            eggAccentColor({ rating: "EXPLICIT", secret: false, eggboard: true }),
            0xed4245
        );
        assert.equal(
            eggAccentColor({ rating: "SAFE", secret: true, eggboard: true }),
            EGGBOARD_SECRET_ACCENT_COLOR
        );
        assert.equal(
            eggAccentColor({ rating: "QUESTIONABLE", secret: true, eggboard: true }),
            EGGBOARD_SECRET_ACCENT_COLOR
        );
        assert.equal(eggAccentColor({ rating: "SAFE", secret: true, eggboard: false }), 0xfee75c);
        assert.equal(
            eggAccentColor({ rating: "EXPLICIT", secret: true, eggboard: true }),
            0xeb459e
        );

        const hunt = { emoji: "❄️", accent_color: "#38BDF8" };
        assert.equal(eggAccentColor({ rating: "SAFE", secret: false, event: hunt }), 0x38bdf8);
        assert.equal(
            eggAccentColor({ rating: "QUESTIONABLE", secret: false, event: hunt }),
            0x38bdf8
        );
        assert.equal(
            eggAccentColor({ rating: "SAFE", secret: false, eggboard: true, event: hunt }),
            EGGBOARD_ACCENT_COLOR
        );
        assert.equal(
            eggAccentColor({ rating: "QUESTIONABLE", secret: false, eggboard: true, event: hunt }),
            EGGBOARD_ACCENT_COLOR
        );
        assert.equal(eggAccentColor({ rating: "SAFE", secret: true, event: hunt }), 0xfee75c);
        assert.equal(eggAccentColor({ rating: "EXPLICIT", secret: false, event: hunt }), 0xed4245);
        assert.equal(eggAccentColor({ rating: "EXPLICIT", secret: true, event: hunt }), 0xeb459e);
        assert.equal(
            eggAccentColor({
                rating: "QUESTIONABLE",
                secret: false,
                event: { accent_color: "bad" }
            }),
            0xe67e22
        );
    });

    it("promotes Eggboard Eggs to secret at >= 2x threshold only when enabled", () => {
        assert.equal(shouldPromoteEggboardSecret(9, 5, true), false);
        assert.equal(shouldPromoteEggboardSecret(10, 5, true), true);
        assert.equal(shouldPromoteEggboardSecret(14, 5, true), true);
        assert.equal(shouldPromoteEggboardSecret(10, 5, false), false);
        assert.equal(shouldPromoteEggboardSecret(10, 0, true), false);
    });

    it("formats Egg titles cleanly with 🍳 and rating/secret markers", () => {
        assert.equal(
            eggTitleMarker({ rating: "SAFE", secret: false, eggboard: true }, "Egg #42"),
            "Egg #42 🍳"
        );
        assert.equal(
            eggTitleMarker({ rating: "QUESTIONABLE", secret: false, eggboard: true }, "Egg #42"),
            "Egg #42 🍳 ⚠️"
        );
        assert.equal(
            eggTitleMarker({ rating: "EXPLICIT", secret: false, eggboard: true }, "Egg #42"),
            "Egg #42 🍳 🌶️"
        );
        assert.equal(
            eggTitleMarker({ rating: "EXPLICIT", secret: true, eggboard: true }, "Egg #42"),
            "Egg #42 🍳 ⭐ 🌶️"
        );
        assert.equal(
            eggTitleMarker({ rating: "SAFE", secret: true, eggboard: false }, "Egg #42"),
            "Egg #42 ⭐"
        );
        assert.equal(
            eggTitleMarker({ rating: "SAFE", secret: false, eggboard: false }, "Egg #42"),
            "Egg #42"
        );
        assert.equal(
            eggTitleMarker(
                { rating: "SAFE", secret: false, eggboard: false, event: { emoji: "❄️" } },
                "Egg #42"
            ),
            "Egg #42 ❄️"
        );
        assert.equal(
            eggTitleMarker(
                { rating: "QUESTIONABLE", secret: true, eggboard: true, event: { emoji: "❄️" } },
                "Egg #42"
            ),
            "Egg #42 🍳 ⭐ ⚠️ ❄️"
        );
    });

    it("formats the Eggboard card header", () => {
        assert.equal(formatEggboardHeader(7, "123456789"), "🥚 **7** · <#123456789>");
    });
});
