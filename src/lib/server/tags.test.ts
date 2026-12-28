import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pgTable, text } from "drizzle-orm/pg-core";
import { PgDialect } from "drizzle-orm/pg-core";

import {
    buildTagQuerySql,
    formatTagQuery,
    hasTagQueryTerms,
    matchesTagQuery,
    MAX_EGG_TAGS,
    MAX_TAG_QUERY_TERMS,
    normalizeTag,
    parseTagInput,
    parseTagQuery,
    validateTagsStrict
} from "./tags";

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

describe("tag query parsing, matching & SQL generation", () => {
    it("parses include, OR (~), exclude (-), hashes, commas, dedupes, and invalid tokens", () => {
        const q = parseTagQuery("#Cat, cat ~#Dog ~dog -#Meme -meme !!! ~ -");
        assert.deepEqual(q, {
            include: ["cat"],
            anyOf: ["dog"],
            exclude: ["meme"],
            invalid: ["!!!", "~", "-"]
        });
        assert.equal(hasTagQueryTerms(q), true);
        assert.equal(formatTagQuery(q), "cat ~dog -meme");
    });

    it("caps valid query terms at MAX_TAG_QUERY_TERMS and scanned tokens at 24", () => {
        const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(" ");
        const q = parseTagQuery(many);
        assert.equal(q.include.length, MAX_TAG_QUERY_TERMS);
        assert.equal(hasTagQueryTerms(q), true);
    });

    it("matches include, anyOf, exclude, empty, and all-invalid queries", () => {
        assert.equal(matchesTagQuery(["cat"], parseTagQuery("")), true);
        assert.equal(matchesTagQuery(["cat"], parseTagQuery("!!! ~ -")), false);

        const q = parseTagQuery("cute ~cat ~dog -meme");
        assert.equal(matchesTagQuery(["cute", "cat"], q), true);
        assert.equal(matchesTagQuery(["cute", "dog"], q), true);
        assert.equal(matchesTagQuery(["cute", "bird"], q), false);
        assert.equal(matchesTagQuery(["cat"], q), false);
        assert.equal(matchesTagQuery(["cute", "cat", "meme"], q), false);
    });

    it("builds parameterized Postgres array SQL clauses", () => {
        const testTable = pgTable("egg_test", {
            tags: text("tags").array().notNull()
        });
        const dialect = new PgDialect();
        const clauses = buildTagQuerySql(testTable.tags, parseTagQuery("cat ~dog ~bird -meme"));
        assert.equal(clauses.length, 3);
        const compiled = clauses.map((c) => dialect.sqlToQuery(c));
        assert.match(compiled[0].sql, /@>/);
        assert.deepEqual(compiled[0].params, ["cat"]);
        assert.match(compiled[1].sql, /&&/);
        assert.deepEqual(compiled[1].params, ["dog", "bird"]);
        assert.match(compiled[2].sql, /NOT .*&&/);
        assert.deepEqual(compiled[2].params, ["meme"]);
    });
});
