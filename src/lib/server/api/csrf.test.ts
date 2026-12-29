import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { isAllowedSameOriginRequest, isFormContentType } from "./csrf";

describe("isFormContentType", () => {
    it("detects standard HTML form content types with parameters", () => {
        assert.equal(
            isFormContentType(
                new Request("https://eggs.hexa.blue/api/v1/eggs", {
                    method: "POST",
                    headers: { "content-type": "multipart/form-data; boundary=----abc123" }
                })
            ),
            true
        );
        assert.equal(
            isFormContentType(
                new Request("https://eggs.hexa.blue/dashboard/123", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" }
                })
            ),
            true
        );
        assert.equal(
            isFormContentType(
                new Request("https://eggs.hexa.blue/dashboard/123", {
                    method: "POST",
                    headers: { "content-type": "TEXT/PLAIN; charset=utf-8" }
                })
            ),
            true
        );
    });

    it("returns false for JSON and missing content-type", () => {
        assert.equal(
            isFormContentType(
                new Request("https://eggs.hexa.blue/api/v1/eggs", {
                    method: "POST",
                    headers: { "content-type": "application/json" }
                })
            ),
            false
        );
        assert.equal(
            isFormContentType(
                new Request("https://eggs.hexa.blue/api/v1/eggs", {
                    method: "POST"
                })
            ),
            false
        );
    });
});

describe("isAllowedSameOriginRequest", () => {
    it("allows matching urlOrigin or configuredOrigin", () => {
        const req = new Request("https://internal.local/api/v1/eggs", {
            method: "POST",
            headers: { origin: "https://eggs.hexa.blue" }
        });
        assert.equal(isAllowedSameOriginRequest(req, "https://eggs.hexa.blue", null), true);
        assert.equal(
            isAllowedSameOriginRequest(req, "https://internal.local", "https://eggs.hexa.blue"),
            true
        );
    });

    it("rejects mismatched Origin even if Sec-Fetch-Site is same-origin", () => {
        const req = new Request("https://eggs.hexa.blue/dashboard/123", {
            method: "POST",
            headers: {
                origin: "https://evil.example",
                "sec-fetch-site": "same-origin"
            }
        });
        assert.equal(
            isAllowedSameOriginRequest(req, "https://eggs.hexa.blue", "https://eggs.hexa.blue"),
            false
        );
    });

    it("falls back to Sec-Fetch-Site when Origin is absent", () => {
        const sameOrigin = new Request("https://eggs.hexa.blue/api/v1/eggs", {
            method: "POST",
            headers: { "sec-fetch-site": "same-origin" }
        });
        const crossSite = new Request("https://eggs.hexa.blue/api/v1/eggs", {
            method: "POST",
            headers: { "sec-fetch-site": "cross-site" }
        });
        const absent = new Request("https://eggs.hexa.blue/api/v1/eggs", {
            method: "POST"
        });
        assert.equal(isAllowedSameOriginRequest(sameOrigin, "https://eggs.hexa.blue", null), true);
        assert.equal(isAllowedSameOriginRequest(crossSite, "https://eggs.hexa.blue", null), false);
        assert.equal(isAllowedSameOriginRequest(absent, "https://eggs.hexa.blue", null), false);
    });
});
