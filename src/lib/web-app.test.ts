import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    buildAllowedRatings,
    classifyWebMedia,
    eggAccentHex,
    eggBadges,
    formatCountdown,
    isBattleEffectivelyOpen,
    isCrawlerUserAgent,
    normalizeEggSort,
    resolveDailyCollapsed,
    resolveExplicitPreference,
    shouldMaskMedia
} from "./web-app";

describe("web-app presentation helpers", () => {
    it("computes Discord-aligned accent hex colors including Eggboard Diamond Cyan", () => {
        assert.equal(eggAccentHex({ secret: false, rating: "SAFE" }), "#5865f2");
        assert.equal(eggAccentHex({ secret: false, rating: "SAFE", eggboard: true }), "#1abc9c");
        assert.equal(eggAccentHex({ secret: false, rating: "QUESTIONABLE" }), "#e67e22");
        assert.equal(eggAccentHex({ secret: false, rating: "EXPLICIT" }), "#ed4245");
        assert.equal(eggAccentHex({ secret: true, rating: "SAFE" }), "#fee75c");
        assert.equal(eggAccentHex({ secret: true, rating: "SAFE", eggboard: true }), "#00e5ff");
        assert.equal(eggAccentHex({ secret: true, rating: "EXPLICIT", eggboard: true }), "#eb459e");

        const hunt = { emoji: "❄️", accent_color: "#38BDF8" };
        assert.equal(eggAccentHex({ secret: false, rating: "SAFE", event: hunt }), "#38bdf8");
        assert.equal(
            eggAccentHex({ secret: false, rating: "QUESTIONABLE", event: hunt }),
            "#38bdf8"
        );
        assert.equal(
            eggAccentHex({ secret: false, rating: "SAFE", eggboard: true, event: hunt }),
            "#1abc9c"
        );
        assert.equal(
            eggAccentHex({ secret: false, rating: "QUESTIONABLE", eggboard: true, event: hunt }),
            "#1abc9c"
        );
        assert.equal(eggAccentHex({ secret: true, rating: "SAFE", event: hunt }), "#fee75c");
        assert.equal(eggAccentHex({ secret: false, rating: "EXPLICIT", event: hunt }), "#ed4245");
        assert.equal(eggAccentHex({ secret: true, rating: "EXPLICIT", event: hunt }), "#eb459e");
        assert.equal(
            eggAccentHex({
                secret: false,
                rating: "QUESTIONABLE",
                event: { emoji: "❄️", accent_color: "invalid" }
            }),
            "#e67e22"
        );
    });

    it("builds ordered Egg badges", () => {
        assert.deepEqual(
            eggBadges({ secret: true, rating: "EXPLICIT", eggboard: true, pending_scan: true }).map(
                (b) => b.key
            ),
            ["eggboard", "secret", "explicit", "pending"]
        );
        assert.deepEqual(
            eggBadges({ secret: false, rating: "QUESTIONABLE" }).map((b) => b.key),
            ["questionable"]
        );
        assert.deepEqual(eggBadges({ secret: false, rating: "SAFE" }), []);
    });

    it("normalizes sort options and rating filters", () => {
        assert.equal(normalizeEggSort("top_voted"), "top_voted");
        assert.equal(normalizeEggSort("unknown"), "newest");
        assert.deepEqual(buildAllowedRatings(false), ["SAFE", "QUESTIONABLE"]);
        assert.deepEqual(buildAllowedRatings(true), ["SAFE", "QUESTIONABLE", "EXPLICIT"]);
        assert.equal(shouldMaskMedia("SAFE"), false);
        assert.equal(shouldMaskMedia("QUESTIONABLE"), true);
        assert.equal(shouldMaskMedia("EXPLICIT"), true);
    });
});

describe("crawler & explicit preference gating", () => {
    it("detects crawler and social unfurler user-agents without false positives", () => {
        assert.equal(isCrawlerUserAgent("Discordbot/2.0 (+https://discordapp.com)"), true);
        assert.equal(isCrawlerUserAgent("Googlebot/2.1 (+http://www.google.com/bot.html)"), true);
        assert.equal(isCrawlerUserAgent("Twitterbot/1.0"), true);
        assert.equal(
            isCrawlerUserAgent(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36"
            ),
            false
        );
    });

    it("forces EXPLICIT off for crawlers even when cookie is set", () => {
        assert.equal(resolveExplicitPreference("1", "Discordbot/2.0"), false);
        assert.equal(resolveExplicitPreference("1", "Mozilla/5.0 Chrome/125.0"), true);
        assert.equal(resolveExplicitPreference("0", "Mozilla/5.0 Chrome/125.0"), false);
        assert.equal(resolveExplicitPreference(undefined, null), false);
    });

    it("resolves daily collapsed cookie preference", () => {
        assert.equal(resolveDailyCollapsed("1"), true);
        assert.equal(resolveDailyCollapsed("true"), true);
        assert.equal(resolveDailyCollapsed("0"), false);
        assert.equal(resolveDailyCollapsed(undefined), false);
        assert.equal(resolveDailyCollapsed(null), false);
    });
});

describe("media classification and countdown formatting", () => {
    it("classifies local files, embed previews, and links accurately", () => {
        assert.equal(
            classifyWebMedia({
                media_url: "/api/v1/media/egg.webp",
                media_filename: "egg.webp"
            }).kind,
            "image"
        );
        assert.equal(
            classifyWebMedia({
                media_url: "/api/v1/media/egg.mp3.mp4",
                media_filename: "egg.mp3.mp4"
            }).kind,
            "video"
        );
        assert.equal(
            classifyWebMedia({
                attach_link: "https://vxtwitter.com/user/status/1",
                embed_preview: {
                    url: "https://vxtwitter.com/user/status/1",
                    title: "Post",
                    direct_media_url: "https://video.twimg.com/clip.mp4",
                    fetched_at: "2026-01-01T00:00:00Z"
                }
            }).kind,
            "video"
        );
        assert.equal(
            classifyWebMedia({
                attach_link: "https://vxtwitter.com/user/status/2",
                embed_preview: {
                    url: "https://vxtwitter.com/user/status/2",
                    title: "Photo post",
                    thumbnail_url: "https://pbs.twimg.com/media/photo.jpg",
                    fetched_at: "2026-01-01T00:00:00Z"
                }
            }).kind,
            "embed"
        );
        assert.equal(
            classifyWebMedia({ attach_link: "https://example.com/pic.png" }).kind,
            "image"
        );
        assert.equal(classifyWebMedia({ attach_link: "https://example.com" }).kind, "link");
        assert.equal(classifyWebMedia({}).kind, "none");
        assert.equal(classifyWebMedia({ attach_link: "javascript:alert(1)" }).kind, "none");
        assert.equal(classifyWebMedia({ attach_link: "data:text/html,<script>" }).kind, "none");
        assert.equal(
            classifyWebMedia({
                embed_preview: {
                    url: "javascript:alert(1)",
                    direct_media_url: "data:image/svg+xml,<svg/>",
                    thumbnail_url: "javascript:alert(2)",
                    fetched_at: "2026-01-01T00:00:00Z"
                }
            }).kind,
            "none"
        );
    });

    it("formats countdown labels under and over an hour", () => {
        const base = Date.UTC(2026, 5, 1, 12, 0, 0);
        assert.deepEqual(formatCountdown(new Date(base - 1000).toISOString(), base), {
            ended: true,
            totalSeconds: 0,
            label: "00:00"
        });
        assert.deepEqual(formatCountdown(new Date(base + 125_000).toISOString(), base), {
            ended: false,
            totalSeconds: 125,
            label: "02:05"
        });
        assert.deepEqual(formatCountdown(new Date(base + 3_665_000).toISOString(), base), {
            ended: false,
            totalSeconds: 3665,
            label: "1:01:05"
        });
    });

    it("determines whether a battle is effectively open", () => {
        const base = Date.UTC(2026, 5, 1, 12, 0, 0);
        assert.equal(
            isBattleEffectivelyOpen("OPEN", new Date(base + 1000).toISOString(), base),
            true
        );
        assert.equal(isBattleEffectivelyOpen("OPEN", new Date(base).toISOString(), base), false);
        assert.equal(
            isBattleEffectivelyOpen("OPEN", new Date(base - 1000).toISOString(), base),
            false
        );
        assert.equal(isBattleEffectivelyOpen("OPEN", "invalid-date", base), false);
        assert.equal(
            isBattleEffectivelyOpen("FINISHED", new Date(base + 5000).toISOString(), base),
            false
        );
    });
});
