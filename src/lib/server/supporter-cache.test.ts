import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    createSupporterResolver,
    ENTITLEMENT_PAGE_SIZE,
    isEntitlementActive,
    parseDevSupporterIds,
    SUPPORTER_SET_TTL_MS,
    SUPPORTER_STALE_GRACE_MS,
    SUPPORTER_USER_TTL_MS,
    type DiscordEntitlement,
    type SupporterConfig
} from "./supporter-cache";

const TEST_CFG: SupporterConfig = {
    appId: "1234567890",
    botToken: "test-bot-token",
    skuId: "999888777"
};

function makeJsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" }
    });
}

describe("isEntitlementActive", () => {
    const nowMs = Date.parse("2026-12-20T12:00:00.000Z");

    it("accepts active matching SKU entitlements including open-ended null ends_at", () => {
        const active: DiscordEntitlement = {
            id: "1",
            sku_id: TEST_CFG.skuId,
            user_id: "42",
            deleted: false,
            starts_at: "2026-12-01T00:00:00.000Z",
            ends_at: "2027-01-01T00:00:00.000Z"
        };
        const openEnded: DiscordEntitlement = {
            id: "2",
            sku_id: TEST_CFG.skuId,
            user_id: "43",
            ends_at: null
        };
        assert.equal(isEntitlementActive(active, TEST_CFG.skuId, nowMs), true);
        assert.equal(isEntitlementActive(openEnded, TEST_CFG.skuId, nowMs), true);
    });

    it("rejects deleted, wrong SKU, expired, future, and invalid user_id entitlements", () => {
        const cases: DiscordEntitlement[] = [
            { id: "1", sku_id: TEST_CFG.skuId, user_id: "42", deleted: true },
            { id: "2", sku_id: "111", user_id: "42" },
            {
                id: "3",
                sku_id: TEST_CFG.skuId,
                user_id: "42",
                ends_at: "2026-12-20T11:59:59.000Z"
            },
            {
                id: "4",
                sku_id: TEST_CFG.skuId,
                user_id: "42",
                ends_at: "2026-12-20T12:00:00.000Z"
            },
            {
                id: "5",
                sku_id: TEST_CFG.skuId,
                user_id: "42",
                starts_at: "2026-12-20T12:00:01.000Z"
            },
            { id: "6", sku_id: TEST_CFG.skuId, user_id: null },
            { id: "7", sku_id: TEST_CFG.skuId, user_id: "not-a-snowflake" },
            { id: "8", sku_id: TEST_CFG.skuId, user_id: "42", ends_at: "invalid-date" }
        ];
        for (const item of cases) {
            assert.equal(isEntitlementActive(item, TEST_CFG.skuId, nowMs), false);
        }
    });
});

describe("createSupporterResolver", () => {
    it("returns false and empty set without calling fetch when unconfigured", async () => {
        let calls = 0;
        const resolver = createSupporterResolver({
            getConfig: () => null,
            fetchImpl: async () => {
                calls++;
                return makeJsonResponse([]);
            }
        });

        assert.equal(resolver.isConfigured(), false);
        assert.deepEqual([...(await resolver.getActiveSupporterIds())], []);
        assert.equal(await resolver.isUserSupporter("123"), false);
        assert.equal(calls, 0);
    });

    it("paginates full-set refresh, caches by TTL, and coalesces concurrent refreshes", async () => {
        let clock = 1_000_000;
        const requestedUrls: string[] = [];

        const page1: DiscordEntitlement[] = Array.from(
            { length: ENTITLEMENT_PAGE_SIZE },
            (_, i) => ({
                id: String(1000 + i),
                sku_id: TEST_CFG.skuId,
                user_id: String(2000 + i)
            })
        );
        const page2: DiscordEntitlement[] = [
            { id: "2000", sku_id: TEST_CFG.skuId, user_id: "9001" },
            { id: "2001", sku_id: TEST_CFG.skuId, user_id: "9002", deleted: true }
        ];

        const resolver = createSupporterResolver({
            getConfig: () => TEST_CFG,
            now: () => clock,
            fetchImpl: async (input) => {
                const url = String(input);
                requestedUrls.push(url);
                await new Promise((resolve) => setTimeout(resolve, 10));
                if (url.includes("after=1099")) {
                    return makeJsonResponse(page2);
                }
                return makeJsonResponse(page1);
            }
        });

        const [s1, s2] = await Promise.all([
            resolver.getActiveSupporterIds(),
            resolver.getActiveSupporterIds()
        ]);
        assert.equal(requestedUrls.length, 2);
        assert.equal(s1.size, 101);
        assert.equal(s2.size, 101);
        assert.equal(s1.has("9001"), true);
        assert.equal(s1.has("9002"), false);

        // Cached hit within TTL
        assert.equal(await resolver.isUserSupporter("2000"), true);
        assert.equal(await resolver.isUserSupporter("9999"), false);
        assert.equal(requestedUrls.length, 2);

        // Refresh after TTL expires
        clock += SUPPORTER_SET_TTL_MS + 1;
        await resolver.getActiveSupporterIds();
        assert.equal(requestedUrls.length, 4);
    });

    it("supports single-user fallback, promotes active users into set, and caches negative lookups", async () => {
        let clock = 2_000_000;
        const requestedUrls: string[] = [];

        const resolver = createSupporterResolver({
            getConfig: () => TEST_CFG,
            now: () => clock,
            fetchImpl: async (input) => {
                const url = String(input);
                requestedUrls.push(url);
                if (url.includes("user_id=555")) {
                    return makeJsonResponse([{ id: "50", sku_id: TEST_CFG.skuId, user_id: "555" }]);
                }
                if (url.includes("user_id=666")) {
                    return makeJsonResponse([]);
                }
                return makeJsonResponse([{ id: "1", sku_id: TEST_CFG.skuId, user_id: "111" }]);
            }
        });

        // Initial set contains only 111
        assert.equal(await resolver.isUserSupporter("111"), true);
        assert.equal(requestedUrls.length, 1);

        // allowSingleFallback detects newly subscribed 555 and promotes it into cached set
        assert.equal(await resolver.isUserSupporter("555", { allowSingleFallback: true }), true);
        assert.equal(requestedUrls.length, 2);
        assert.equal((await resolver.getActiveSupporterIds()).has("555"), true);

        // Negative single-user lookup cached for SUPPORTER_USER_TTL_MS
        assert.equal(await resolver.isUserSupporter("666", { allowSingleFallback: true }), false);
        assert.equal(requestedUrls.length, 3);
        clock += SUPPORTER_USER_TTL_MS - 1;
        assert.equal(await resolver.isUserSupporter("666", { allowSingleFallback: true }), false);
        assert.equal(requestedUrls.length, 3);
        clock += 2;
        assert.equal(await resolver.isUserSupporter("666", { allowSingleFallback: true }), false);
        assert.equal(requestedUrls.length, 4);
    });

    it("falls back to single-user lookup automatically when full set is truncated", async () => {
        const requestedUrls: string[] = [];
        const fullPage: DiscordEntitlement[] = Array.from(
            { length: ENTITLEMENT_PAGE_SIZE },
            (_, i) => ({
                id: String(i + 1),
                sku_id: TEST_CFG.skuId,
                user_id: String(10_000 + i)
            })
        );

        const resolver = createSupporterResolver({
            getConfig: () => TEST_CFG,
            maxPages: 1,
            fetchImpl: async (input) => {
                const url = String(input);
                requestedUrls.push(url);
                if (url.includes("user_id=77777")) {
                    return makeJsonResponse([
                        { id: "900", sku_id: TEST_CFG.skuId, user_id: "77777" }
                    ]);
                }
                return makeJsonResponse(fullPage);
            }
        });

        assert.equal(await resolver.isUserSupporter("77777"), true);
        assert.equal(requestedUrls.length, 2);
        assert.match(requestedUrls[1], /user_id=77777/);
    });

    it("keeps stale set within grace window on transient Discord errors and falls back cleanly", async () => {
        let clock = 3_000_000;
        let failSet = false;
        let userLookupCalls = 0;

        const resolver = createSupporterResolver({
            getConfig: () => TEST_CFG,
            now: () => clock,
            fetchImpl: async (input) => {
                const url = String(input);
                if (url.includes("user_id=")) {
                    userLookupCalls++;
                    return makeJsonResponse([], 500);
                }
                if (failSet) {
                    return makeJsonResponse({ message: "error" }, 503);
                }
                return makeJsonResponse([{ id: "1", sku_id: TEST_CFG.skuId, user_id: "321" }]);
            }
        });

        assert.equal(await resolver.isUserSupporter("321"), true);

        failSet = true;
        clock += SUPPORTER_SET_TTL_MS + 1;
        // Cached user stays active within stale grace window
        assert.equal(await resolver.isUserSupporter("321"), true);
        assert.equal(userLookupCalls, 0);

        // Missing user falls back to single-user lookup while stale, without throwing
        assert.equal(await resolver.isUserSupporter("999"), false);
        assert.equal(userLookupCalls, 1);

        // After stale grace window expires, cached set is dropped
        clock += SUPPORTER_STALE_GRACE_MS + 1;
        assert.equal((await resolver.getActiveSupporterIds()).size, 0);
    });

    it("supports DEV_SUPPORTER_IDS overrides without requiring Discord SKU config", async () => {
        let calls = 0;
        const resolver = createSupporterResolver({
            getConfig: () => null,
            getOverrideIds: () => parseDevSupporterIds("42, 99"),
            fetchImpl: async () => {
                calls++;
                return makeJsonResponse([]);
            }
        });

        assert.equal(resolver.isConfigured(), true);
        assert.equal(await resolver.isUserSupporter("42"), true);
        assert.equal(await resolver.isUserSupporter(99n), true);
        assert.equal(await resolver.isUserSupporter("100"), false);
        assert.deepEqual([...(await resolver.getActiveSupporterIds())].sort(), ["42", "99"]);
        assert.equal(calls, 0);
    });

    it("unions override IDs with real entitlements and short-circuits lookups", async () => {
        let calls = 0;
        const resolver = createSupporterResolver({
            getConfig: () => TEST_CFG,
            getOverrideIds: () => parseDevSupporterIds("777"),
            fetchImpl: async () => {
                calls++;
                return makeJsonResponse([{ id: "1", sku_id: TEST_CFG.skuId, user_id: "111" }]);
            }
        });

        // Short-circuits without touching Discord REST API
        assert.equal(await resolver.isUserSupporter("777"), true);
        assert.equal(calls, 0);

        const active = await resolver.getActiveSupporterIds();
        assert.equal(calls, 1);
        assert.equal(active.has("111"), true);
        assert.equal(active.has("777"), true);
    });
});

describe("parseDevSupporterIds", () => {
    it("parses comma and whitespace separated IDs and skips invalid tokens", () => {
        assert.deepEqual([...parseDevSupporterIds(undefined)], []);
        assert.deepEqual([...parseDevSupporterIds("")], []);
        assert.deepEqual([...parseDevSupporterIds(" 123, 456\t456\n0, 007, abc, 789 ")].sort(), [
            "123",
            "456",
            "789"
        ]);
    });
});
