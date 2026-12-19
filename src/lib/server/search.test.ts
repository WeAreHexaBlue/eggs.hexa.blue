import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    accentRegexPattern,
    escapeLikePattern,
    expandSearchTerms,
    fuzzyWordScore,
    normalizeSearchText
} from "./search";

describe("normalizeSearchText", () => {
    it("strips custom emojis, markdown links, autolinks, and folds accents", () => {
        assert.equal(normalizeSearchText("Café <:pog:123456>"), "cafe pog");
        assert.equal(
            normalizeSearchText("Check [this](https://example.com)"),
            "check this https://example.com"
        );
        assert.equal(normalizeSearchText("Visit <https://hexa.blue>"), "visit https://hexa.blue");
    });
});

describe("expandSearchTerms", () => {
    it("extracts custom emoji names alongside original text", () => {
        const terms = expandSearchTerms("hello <:egg_dance:999>");
        assert.ok(terms.has("hello <:egg_dance:999>"));
        assert.ok(terms.has("egg_dance"));
    });
});

describe("accentRegexPattern", () => {
    it("expands accented characters into character classes and escapes regex symbols", () => {
        const pat = accentRegexPattern("cafe+1");
        assert.match("café+1", new RegExp(pat, "i"));
        assert.match("CAFE+1", new RegExp(pat, "i"));
    });
});

describe("fuzzyWordScore", () => {
    it("matches slightly misspelled words of length >= 4", () => {
        const score = fuzzyWordScore("chocolte", normalizeSearchText("Delicious chocolate cake"));
        assert.ok(score > 0.85, `Expected high score, got ${score}`);
        assert.equal(fuzzyWordScore("cat", "dog"), 0);
    });

    it("escapes LIKE metacharacters and stays bounded on very long strings", () => {
        assert.equal(escapeLikePattern("50%_done\\now"), "50\\%\\_done\\\\now");
        const longQuery = Array.from({ length: 40 }, () => "chocolate").join(" ");
        const longText = Array.from({ length: 300 }, () => "chocolte").join(" ");
        const score = fuzzyWordScore(longQuery, longText);
        assert.ok(score >= 0 && score <= 1);
    });
});
