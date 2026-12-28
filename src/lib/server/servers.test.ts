import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    createJoinClickDeduper,
    isPublicDiscoverableGuild,
    matchesServerQuery,
    normalizeServerSort
} from "./servers";

describe("normalizeServerSort", () => {
    it("accepts known sorts case-insensitively and falls back to eggs", () => {
        assert.equal(normalizeServerSort("eggs"), "eggs");
        assert.equal(normalizeServerSort("COLLECTIONS"), "collections");
        assert.equal(normalizeServerSort(" votes "), "votes");
        assert.equal(normalizeServerSort("newest"), "newest");
        assert.equal(normalizeServerSort("unknown"), "eggs");
        assert.equal(normalizeServerSort(null), "eggs");
    });
});

describe("isPublicDiscoverableGuild", () => {
    it("requires a valid Discord invite URL and at least one non-pending Egg", () => {
        assert.equal(isPublicDiscoverableGuild("https://discord.gg/G9vfEZGZnT", 1), true);
        assert.equal(isPublicDiscoverableGuild("https://discord.com/invite/server-eggs", 5), true);
        assert.equal(isPublicDiscoverableGuild("https://discord.gg/G9vfEZGZnT", 0), false);
        assert.equal(isPublicDiscoverableGuild(null, 10), false);
        assert.equal(isPublicDiscoverableGuild("https://example.com/invite", 10), false);
        assert.equal(isPublicDiscoverableGuild("http://discord.gg/G9vfEZGZnT", 10), false);
    });
});

describe("createJoinClickDeduper", () => {
    it("dedupes repeated clicks from the same IP and guild within TTL", () => {
        const deduper = createJoinClickDeduper(60_000, 10);
        assert.equal(deduper.shouldCount("1.2.3.4", "100", 1_000), true);
        assert.equal(deduper.shouldCount("1.2.3.4", "100", 30_000), false);
        assert.equal(deduper.shouldCount("1.2.3.4", "200", 30_000), true);
        assert.equal(deduper.shouldCount("5.6.7.8", "100", 30_000), true);
        assert.equal(deduper.shouldCount("1.2.3.4", "100", 61_000), true);
    });

    it("evicts oldest entry when at capacity", () => {
        const deduper = createJoinClickDeduper(60_000, 2);
        assert.equal(deduper.shouldCount("1.1.1.1", "1", 0), true);
        assert.equal(deduper.shouldCount("2.2.2.2", "2", 10), true);
        assert.equal(deduper.shouldCount("3.3.3.3", "3", 20), true);
        // Oldest key (1.1.1.1:1) was evicted, so it counts again.
        assert.equal(deduper.shouldCount("1.1.1.1", "1", 30), true);
        // Second key (3.3.3.3:3) is still retained, so it is deduped.
        assert.equal(deduper.shouldCount("3.3.3.3", "3", 30), false);
    });
});

describe("matchesServerQuery", () => {
    it("matches case-insensitively on name, description, and id", () => {
        const item = {
            id: "1234567890",
            name: "HexaBlue Lounge",
            description: "Daily Egg battles and memes"
        };
        assert.equal(matchesServerQuery("", item), true);
        assert.equal(matchesServerQuery("hexablue", item), true);
        assert.equal(matchesServerQuery("BATTLES", item), true);
        assert.equal(matchesServerQuery("56789", item), true);
        assert.equal(matchesServerQuery("cats", item), false);
    });
});
