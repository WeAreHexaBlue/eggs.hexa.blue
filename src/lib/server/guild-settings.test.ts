import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    normalizeChannelRatings,
    normalizeRatings,
    parseChannelRatingsJson,
    serializeChannelRatings
} from "./guild-settings";

describe("guild-settings", () => {
    it("preserves exact 64-bit Discord snowflakes in channel_ratings JSON", () => {
        const raw =
            '{"safe":[1234567890123456789,987654321098765432],"questionable":[],"explicit":[]}';
        const parsed = parseChannelRatingsJson(raw);
        assert.deepEqual(parsed, {
            safe: ["1234567890123456789", "987654321098765432"],
            questionable: [],
            explicit: []
        });

        const roundTripped = serializeChannelRatings(parsed);
        assert.equal(
            roundTripped,
            '{"safe":[1234567890123456789,987654321098765432],"questionable":[],"explicit":[]}'
        );
    });

    it("deduplicates channels across rating buckets", () => {
        const normalized = normalizeChannelRatings({
            safe: ["111111111111111111", "invalid"],
            questionable: ["111111111111111111", "222222222222222222"]
        });
        assert.deepEqual(normalized, {
            safe: ["111111111111111111"],
            questionable: ["222222222222222222"],
            explicit: []
        });
    });

    it("normalizes rating arrays with defaults", () => {
        assert.deepEqual(normalizeRatings({ normal: ["SAFE", "SAFE", "BOGUS"] }), {
            normal: ["SAFE"],
            nsfw: ["SAFE", "QUESTIONABLE", "EXPLICIT"]
        });
    });
});
