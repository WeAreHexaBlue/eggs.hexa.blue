import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    DEFAULT_EVENT_COLOR,
    getEventStatus,
    normalizeHexColor,
    parseEventDateBound,
    parseEventWindow,
    slugifyEventKey
} from "./events";

describe("seasonal event helpers", () => {
    it("normalizes hex colors and falls back when empty", () => {
        assert.equal(normalizeHexColor(""), DEFAULT_EVENT_COLOR);
        assert.equal(normalizeHexColor(null), DEFAULT_EVENT_COLOR);
        assert.equal(normalizeHexColor("38BDF8"), "#38bdf8");
        assert.equal(normalizeHexColor("#AbCdEf"), "#abcdef");
        assert.equal(normalizeHexColor("#fff"), null);
        assert.equal(normalizeHexColor("not-a-color"), null);
    });

    it("computes upcoming, active, and ended statuses accurately", () => {
        const start = "2026-12-20T00:00:00.000Z";
        const end = "2026-12-31T23:59:59.999Z";
        assert.equal(
            getEventStatus(start, end, Date.parse("2026-12-19T23:59:59.999Z")),
            "upcoming"
        );
        assert.equal(getEventStatus(start, end, Date.parse("2026-12-20T00:00:00.000Z")), "active");
        assert.equal(getEventStatus(start, end, Date.parse("2026-12-31T23:59:59.999Z")), "active");
        assert.equal(getEventStatus(start, end, Date.parse("2027-01-01T00:00:00.000Z")), "ended");
    });

    it("validates calendar date bounds and rejects impossible dates", () => {
        assert.equal(parseEventDateBound("2026-12-20", "start"), "2026-12-20T00:00:00.000Z");
        assert.equal(parseEventDateBound("2026-12-31", "end"), "2026-12-31T23:59:59.999Z");
        assert.equal(parseEventDateBound("2026-02-30", "start"), null);
        assert.equal(parseEventDateBound("2026-13-01", "end"), null);
        assert.equal(
            parseEventDateBound("2026-12-20T12:30:00Z", "start"),
            "2026-12-20T12:30:00.000Z"
        );
    });

    it("parses date windows and enforces end > start", () => {
        assert.deepEqual(parseEventWindow("2026-12-20 to 2026-12-31"), {
            startsAt: "2026-12-20T00:00:00.000Z",
            endsAt: "2026-12-31T23:59:59.999Z"
        });
        assert.deepEqual(parseEventWindow("2026-12-25..2026-12-25"), {
            startsAt: "2026-12-25T00:00:00.000Z",
            endsAt: "2026-12-25T23:59:59.999Z"
        });
        assert.equal(parseEventWindow("2026-12-31 to 2026-12-20"), null);
        assert.equal(parseEventWindow("2026-12-20"), null);
    });

    it("slugifies event keys safely within 64 chars", () => {
        assert.equal(slugifyEventKey("Winter Egg Hunt!", "winter-2026"), "winter_egg_hunt");
        assert.equal(slugifyEventKey("!!!", "winter-2026"), "winter_2026");
        assert.ok(slugifyEventKey("a".repeat(100), "tag").length <= 64);
    });
});
