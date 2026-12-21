import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MAX_EGG_TAGS, normalizeTag, parseTagInput, validateTagsStrict } from "./tags";

describe("egg tag normalization & validation", () => {
    it("normalizes hashes, spaces, underscores, and uppercase into lowercase slugs", () => {
        assert.equal(normalizeTag(" #Meme_Lord "), "meme-lord");
        assert.equal(normalizeTag("Winter 2026!"), "winter-2026");
        assert.equal(normalizeTag("---"), null);
        assert.equal(normalizeTag(""), null);
        assert.equal(normalizeTag("a".repeat(25)), null);
    });

    it("dedupes and caps parseTagInput at MAX_EGG_TAGS", () => {
        assert.deepEqual(parseTagInput("#meme, Meme, art, wholesome, cursed"), [
            "meme",
            "art",
            "wholesome"
        ]);
        assert.equal(parseTagInput(["one", "two", "three", "four"]).length, MAX_EGG_TAGS);
    });

    it("strictly validates tag count and invalid tokens", () => {
        assert.deepEqual(validateTagsStrict("winter-2026, #art"), {
            ok: true,
            tags: ["winter-2026", "art"]
        });
        assert.equal(validateTagsStrict("a b c d").ok, false);
        assert.equal(validateTagsStrict("!!!").ok, false);
    });
});
