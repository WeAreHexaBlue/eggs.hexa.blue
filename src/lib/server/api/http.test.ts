import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    ApiError,
    isSafeHttpUrl,
    isValidDiscordInviteUrl,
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
        assert.throws(() => parseSnowflake("0"), ApiError);
        assert.throws(() => parseSnowflake("9223372036854775808"), ApiError);
        assert.equal(parseSnowflake("9223372036854775807"), 9223372036854775807n);
    });

    it("validates safe HTTP and Discord invite URLs", () => {
        assert.equal(isSafeHttpUrl("https://hexa.blue/eggs"), true);
        assert.equal(isSafeHttpUrl("http://example.com"), true);
        assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
        assert.equal(isSafeHttpUrl("data:text/html,hi"), false);

        assert.equal(isValidDiscordInviteUrl("https://discord.gg/G9vfEZGZnT"), true);
        assert.equal(isValidDiscordInviteUrl("https://discord.com/invite/abc123"), true);
        assert.equal(isValidDiscordInviteUrl("https://evil.example/invite/abc123"), false);
        assert.equal(isValidDiscordInviteUrl("http://discord.gg/abc123"), false);
        assert.equal(isValidDiscordInviteUrl("https://user@discord.gg/abc123"), false);
        assert.equal(isValidDiscordInviteUrl("https://discord.gg:8443/abc123"), false);
        assert.equal(isValidDiscordInviteUrl("https://discord.gg/abc123?x=1"), false);
        assert.equal(isValidDiscordInviteUrl("https://discord.gg/abc123#x"), false);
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
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.deepEqual(await res.json(), {
            error: {
                code: "duplicate",
                message: "Already exists",
                egg_id: 7
            }
        });
    });
});
