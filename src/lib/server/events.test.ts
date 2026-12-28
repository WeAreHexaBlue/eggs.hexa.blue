import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { resolveLocalizedText } from "../achievements";
import { mergeEntityLocalizations } from "./achievements";
import {
    DEFAULT_EVENT_COLOR,
    getEventStatus,
    matchEggEvent,
    normalizeHexColor,
    parseEventDateBound,
    parseEventWindow,
    slugifyEventKey,
    type SeasonalEventDefinition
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

    it("supports localized event names and descriptions up to 300 chars", () => {
        const longDesc = "x".repeat(250);
        const merged = mergeEntityLocalizations(
            {},
            {
                it: { name: "Caccia Invernale", description: longDesc }
            },
            { maxDescriptionLength: 300 }
        );
        assert.deepEqual(merged, {
            it: { name: "Caccia Invernale", description: longDesc }
        });

        assert.throws(() =>
            mergeEntityLocalizations(
                {},
                { it: { description: "x".repeat(301) } },
                { maxDescriptionLength: 300 }
            )
        );

        const event = {
            name: "Winter Egg Hunt",
            description: "Share winter Eggs!",
            localizations: {
                it: { name: "Caccia Invernale", description: "Condividi Uova invernali!" }
            }
        };
        assert.deepEqual(resolveLocalizedText(event, "it-IT"), {
            name: "Caccia Invernale",
            description: "Condividi Uova invernali!"
        });
        assert.deepEqual(resolveLocalizedText(event, "de"), {
            name: "Winter Egg Hunt",
            description: "Share winter Eggs!"
        });
    });

    it("matches Egg Hunt participation only when tag and created_at are inside the Hunt window", () => {
        const events: SeasonalEventDefinition[] = [
            {
                id: "1",
                key: "winter_2026",
                name: "Winter Egg Hunt",
                emoji: "❄️",
                accent_color: "#38bdf8",
                tag: "winter-2026",
                description: null,
                localizations: { it: { name: "Caccia Invernale" } },
                starts_at: "2026-12-20T00:00:00.000Z",
                ends_at: "2026-12-31T23:59:59.999Z",
                status: "active",
                created_at: "2026-12-19T00:00:00.000Z"
            },
            {
                id: "2",
                key: "winter_legacy",
                name: "Legacy Winter Hunt",
                emoji: "☃️",
                accent_color: "#a855f7",
                tag: "winter-2026",
                description: null,
                localizations: {},
                starts_at: "2026-12-01T00:00:00.000Z",
                ends_at: "2026-12-31T23:59:59.999Z",
                status: "ended",
                created_at: "2026-11-30T00:00:00.000Z"
            },
            {
                id: "3",
                key: "autumn_2026",
                name: "Autumn Egg Hunt",
                emoji: "🍂",
                accent_color: "#ea580c",
                tag: "autumn-2026",
                description: null,
                localizations: {},
                starts_at: "2026-10-01T00:00:00.000Z",
                ends_at: "2026-10-31T23:59:59.999Z",
                status: "ended",
                created_at: "2026-09-30T00:00:00.000Z"
            }
        ];

        assert.deepEqual(
            matchEggEvent(
                { tags: ["winter-2026"], created_at: "2026-12-25T12:00:00.000Z" },
                events
            ),
            {
                id: "1",
                name: "Winter Egg Hunt",
                emoji: "❄️",
                accent_color: "#38bdf8",
                tag: "winter-2026",
                localizations: { it: { name: "Caccia Invernale" } }
            }
        );

        // Prefers active over ended when reversed
        assert.equal(
            matchEggEvent({ tags: ["winter-2026"], created_at: "2026-12-25T12:00:00.000Z" }, [
                events[1],
                events[0]
            ])?.id,
            "1"
        );

        // Ended hunt still matches Eggs created inside its window
        assert.equal(
            matchEggEvent({ tags: ["autumn-2026"], created_at: "2026-10-15T00:00:00.000Z" }, events)
                ?.id,
            "3"
        );

        // Outside window (before start or after end) does not match
        assert.equal(
            matchEggEvent(
                { tags: ["autumn-2026"], created_at: "2026-09-30T23:59:59.999Z" },
                events
            ),
            null
        );
        assert.equal(
            matchEggEvent(
                { tags: ["autumn-2026"], created_at: "2026-11-01T00:00:00.000Z" },
                events
            ),
            null
        );

        // Untagged or wrong tag does not match
        assert.equal(
            matchEggEvent({ tags: [], created_at: "2026-12-25T12:00:00.000Z" }, events),
            null
        );
        assert.equal(
            matchEggEvent({ tags: ["other"], created_at: "2026-12-25T12:00:00.000Z" }, events),
            null
        );

        // Boundary timestamps are inclusive
        assert.equal(
            matchEggEvent({ tags: ["winter-2026"], created_at: "2026-12-20T00:00:00.000Z" }, events)
                ?.id,
            "1"
        );
        assert.equal(
            matchEggEvent({ tags: ["winter-2026"], created_at: "2026-12-31T23:59:59.999Z" }, events)
                ?.id,
            "1"
        );
    });
});
