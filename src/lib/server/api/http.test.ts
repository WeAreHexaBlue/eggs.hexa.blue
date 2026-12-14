import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    ApiError,
    jsonError,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseRating,
    parseRatingsList,
    parseSnowflake
} from "./http";

describe("api/http helpers", () => {
    it("parses snowflakes accurately without float precision loss", () => {
        assert.equal(parseSnowflake("1234567890123456789"), 1234567890123456789n);
        assert.equal(parseOptionalSnowflake("", "guild_id"), null);
        assert.equal(parseOptionalSnowflake(null, "guild_id"), null);
        assert.throws(() => parseSnowflake("abc"), ApiError);
        assert.throws(() => parseSnowflake("-5"), ApiError);
    });

    it("parses positive integers and ratings", () => {
        assert.equal(parsePositiveInt("42"), 42);
        assert.throws(() => parsePositiveInt(0), ApiError);
        assert.throws(() => parsePositiveInt("3.5"), ApiError);

        assert.equal(parseRating("SAFE"), "SAFE");
        assert.throws(() => parseRating("NSFW"), ApiError);
        assert.deepEqual(parseRatingsList(["SAFE", "SAFE", "EXPLICIT"]), ["SAFE", "EXPLICIT"]);
    });

    it("formats structured API error payloads", async () => {
        const res = jsonError(409, "duplicate", "Already exists", { egg_id: 7 });
        assert.equal(res.status, 409);
        assert.deepEqual(await res.json(), {
            error: {
                code: "duplicate",
                message: "Already exists",
                egg_id: 7
            }
        });
    });
});
