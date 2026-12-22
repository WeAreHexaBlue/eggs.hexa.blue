import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pickShowdownPair } from "./showdown";

describe("pickShowdownPair", () => {
    it("returns null when fewer than two unique Eggs exist", () => {
        assert.equal(pickShowdownPair([], "2026-12-21"), null);
        assert.equal(pickShowdownPair([42, 42], "2026-12-21"), null);
    });

    it("is deterministic for a given UTC date and picks distinct Eggs", () => {
        const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
        const first = pickShowdownPair(pool, "2026-12-21");
        const second = pickShowdownPair(pool, "2026-12-21");
        assert.ok(first && second);
        assert.deepEqual(first, second);
        assert.notEqual(first[0], first[1]);
    });

    it("avoids repeating the previous day pair when alternatives exist", () => {
        const pool = [10, 20, 30];
        const day1 = pickShowdownPair(pool, "2026-12-21");
        assert.ok(day1);
        const day2 = pickShowdownPair(pool, "2026-12-21", day1);
        assert.ok(day2);
        const key1 = [...day1].sort((a, b) => a - b).join(":");
        const key2 = [...day2].sort((a, b) => a - b).join(":");
        assert.notEqual(key1, key2);
    });
});
