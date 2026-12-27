import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    assignCompetitionRanks,
    extractRows,
    isPgUniqueViolation,
    MAX_PG_INT4,
    parsePgInt4Id,
    STRICT_DISCORD_INVITE_REGEX
} from "./helpers";

describe("db/helpers", () => {
    it("matches valid Discord invites strictly and rejects junk paths/query strings", () => {
        const re = new RegExp(STRICT_DISCORD_INVITE_REGEX);
        assert.equal(re.test("https://discord.gg/G9vfEZGZnT"), true);
        assert.equal(re.test("https://discord.com/invite/abc-123/"), true);
        assert.equal(re.test("https://discordapp.com/invite/myServer"), true);
        assert.equal(re.test("https://discord.gg/"), false);
        assert.equal(re.test("https://discord.gg/a"), false);
        assert.equal(re.test("https://discord.gg/abc?foo=bar"), false);
        assert.equal(re.test("http://discord.gg/abc"), false);
    });

    it("extracts rows from arrays and pg-style result objects", () => {
        assert.deepEqual(extractRows([{ id: 1 }]), [{ id: 1 }]);
        assert.deepEqual(extractRows({ rows: [{ id: 2 }] }), [{ id: 2 }]);
        assert.deepEqual(extractRows(null), []);
    });

    it("detects Postgres unique violation directly or via cause", () => {
        assert.equal(isPgUniqueViolation({ code: "23505" }), true);
        assert.equal(isPgUniqueViolation({ cause: { code: "23505" } }), true);
        assert.equal(isPgUniqueViolation({ code: "22P02" }), false);
        assert.equal(isPgUniqueViolation(null), false);
    });

    it("parses PG int4 IDs strictly within range", () => {
        assert.equal(parsePgInt4Id("42"), 42);
        assert.equal(parsePgInt4Id("#42"), 42);
        assert.equal(parsePgInt4Id("0"), null);
        assert.equal(parsePgInt4Id("-1"), null);
        assert.equal(parsePgInt4Id(String(MAX_PG_INT4 + 1)), null);
        assert.equal(parsePgInt4Id("42abc"), null);
    });

    it("assigns competition ranks with ties sharing the same rank", () => {
        const ranked = assignCompetitionRanks(
            [
                { id: "a", score: 10 },
                { id: "b", score: 10 },
                { id: "c", score: 7 },
                { id: "d", score: 7 },
                { id: "e", score: 1 }
            ],
            (item) => item.score
        );
        assert.deepEqual(
            ranked.map((r) => r.rank),
            [1, 1, 3, 3, 5]
        );
    });
});
