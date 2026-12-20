import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isPlainPrimaryClick, resolveReferrerTarget, resolveReturnTarget } from "./back-nav";

const ORIGIN = "https://eggs.hexa.blue";

describe("resolveReturnTarget", () => {
    it("returns relative path preserving query and hash for normal in-app navigation", () => {
        const result = resolveReturnTarget({
            type: "link",
            fromUrl: new URL(`${ORIGIN}/eggs?tab=collected&page=3#top`),
            toUrl: new URL(`${ORIGIN}/eggs/42`)
        });
        assert.equal(result, "/eggs?tab=collected&page=3#top");
    });

    it("returns null for popstate, missing URLs, cross-origin, same-pathname, and /api URLs", () => {
        const toUrl = new URL(`${ORIGIN}/eggs/42`);

        assert.equal(
            resolveReturnTarget({
                type: "popstate",
                fromUrl: new URL(`${ORIGIN}/eggs?page=2`),
                toUrl
            }),
            null
        );

        assert.equal(resolveReturnTarget({ type: "link", fromUrl: null, toUrl }), null);
        assert.equal(
            resolveReturnTarget({ type: "link", fromUrl: new URL(`${ORIGIN}/eggs`), toUrl: null }),
            null
        );
        assert.equal(
            resolveReturnTarget({
                type: "link",
                fromUrl: new URL("https://example.com/eggs?page=2"),
                toUrl
            }),
            null
        );
        assert.equal(
            resolveReturnTarget({
                type: "goto",
                fromUrl: new URL(`${ORIGIN}/eggs/42?foo=1`),
                toUrl
            }),
            null
        );
        assert.equal(
            resolveReturnTarget({
                type: "link",
                fromUrl: new URL(`${ORIGIN}/api/v1/eggs`),
                toUrl
            }),
            null
        );
        assert.equal(
            resolveReturnTarget({
                type: "link",
                fromUrl: new URL(`${ORIGIN}/api`),
                toUrl
            }),
            null
        );
    });
});

describe("resolveReferrerTarget", () => {
    const currentUrl = new URL(`${ORIGIN}/eggs/42`);

    it("returns relative path for a valid same-origin referrer", () => {
        assert.equal(
            resolveReferrerTarget(`${ORIGIN}/users/12345?sort=top_voted`, currentUrl),
            "/users/12345?sort=top_voted"
        );
    });

    it("returns null for empty, invalid, cross-origin, same-path, or /api referrers", () => {
        assert.equal(resolveReferrerTarget("", currentUrl), null);
        assert.equal(resolveReferrerTarget("not a url", currentUrl), null);
        assert.equal(resolveReferrerTarget("https://evil.example/eggs", currentUrl), null);
        assert.equal(resolveReferrerTarget(`${ORIGIN}/eggs/42?foo=bar`, currentUrl), null);
        assert.equal(resolveReferrerTarget(`${ORIGIN}/api/v1/eggs/42`, currentUrl), null);
    });
});

describe("isPlainPrimaryClick", () => {
    const base = {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false
    };

    it("returns true only for unmodified primary non-prevented clicks", () => {
        assert.equal(isPlainPrimaryClick(base), true);
        assert.equal(isPlainPrimaryClick({ ...base, defaultPrevented: true }), false);
        assert.equal(isPlainPrimaryClick({ ...base, button: 1 }), false);
        assert.equal(isPlainPrimaryClick({ ...base, metaKey: true }), false);
        assert.equal(isPlainPrimaryClick({ ...base, ctrlKey: true }), false);
        assert.equal(isPlainPrimaryClick({ ...base, shiftKey: true }), false);
        assert.equal(isPlainPrimaryClick({ ...base, altKey: true }), false);
    });
});
