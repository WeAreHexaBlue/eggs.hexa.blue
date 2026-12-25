import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    buildPageHeadMeta,
    DISCORD_EMBED_MAX_BYTES,
    escapeDiscordMarkdown,
    extractEggEmbedMedia,
    hexToIntColor,
    toPlainDescription,
    truncateDiscordMarkdown,
    truncateMetaDescription
} from "./page-head";

const ORIGIN = "https://eggs.hexa.blue";
const encoder = new TextEncoder();

describe("page-head helpers", () => {
    it("escapes Discord markdown characters and parses hex colors", () => {
        assert.equal(
            escapeDiscordMarkdown("a*b_c~d`e|f>g#h[i](j)\\"),
            "a\\*b\\_c\\~d\\`e\\|f\\>g\\#h\\[i\\]\\(j\\)\\\\"
        );
        assert.equal(hexToIntColor("#1abc9c"), 0x1abc9c);
        assert.equal(hexToIntColor("fbbf24"), 0xfbbf24);
        assert.equal(hexToIntColor("invalid", 0x5965f2), 0x5965f2);
        assert.equal(hexToIntColor(null), 0x5965f2);
    });

    it("deterministically converts Discord timestamps to UTC and masks spoilers", () => {
        const plain = toPlainDescription(
            "# Heading\n**Bold** ||secret text|| <t:1735689600:R> on <t:1735689600:D> [link](https://example.com)"
        );
        assert.equal(plain, "Heading Bold [spoiler] 2025-01-01 00:00 UTC on 2025-01-01 link");
    });

    it("closes unclosed spoilers when truncating Discord markdown", () => {
        const longText =
            "Hello ||this is a very long secret spoiler message that should be cut off";
        const result = truncateDiscordMarkdown(longText, 30);
        assert.ok(result.length <= 30);
        assert.equal(result.endsWith("||…"), true);
        const delimiterCount = (result.match(/\|\|/g) ?? []).length;
        assert.equal(delimiterCount % 2, 0);
    });

    it("truncates meta descriptions on word boundaries", () => {
        const short = truncateMetaDescription("Short text", 160);
        assert.equal(short, "Short text");

        const long = "word ".repeat(50).trim();
        const cut = truncateMetaDescription(long, 160);
        assert.ok(cut.length <= 160);
        assert.equal(cut.endsWith("…"), true);
    });
});

describe("buildPageHeadMeta component structure", () => {
    it("emits Section with link button accessory when only primaryButton is given", () => {
        const meta = buildPageHeadMeta({
            title: "Server Eggs",
            description: "Hello **world**",
            primaryButton: { label: "Open", url: "/eggs" },
            buttons: [{ label: "Battles", url: "/battles" }],
            origin: ORIGIN
        });

        assert.notEqual(meta.embedPayloadJson, null);
        const payload = JSON.parse(meta.embedPayloadJson!);
        assert.equal(payload.component.type, 17);
        assert.deepEqual(payload.component.components[0], {
            type: 9,
            components: [{ type: 10, content: "# Server Eggs\nHello **world**" }],
            accessory: {
                type: 2,
                style: 5,
                url: `${ORIGIN}/eggs`,
                label: "Open"
            }
        });
        assert.deepEqual(payload.component.components[1], {
            type: 1,
            components: [
                {
                    type: 2,
                    style: 5,
                    url: `${ORIGIN}/battles`,
                    label: "Battles"
                }
            ]
        });
    });

    it("emits Section with thumbnail accessory and prepends primaryButton to Action Row capped at 5", () => {
        const meta = buildPageHeadMeta({
            title: "User - Server Eggs",
            embedTitle: "Alice",
            description: "Public profile",
            thumbnail: {
                url: "https://cdn.discordapp.com/avatars/1/abc.png",
                description: "Alice"
            },
            primaryButton: { label: "View Profile", url: "/users/1" },
            buttons: [
                { label: "B1", url: "/b1" },
                { label: "B2", url: "/b2" },
                { label: "B3", url: "/b3" },
                { label: "B4", url: "/b4" },
                { label: "B5", url: "/b5" }
            ],
            origin: ORIGIN
        });

        const payload = JSON.parse(meta.embedPayloadJson!);
        assert.deepEqual(payload.component.components[0], {
            type: 9,
            components: [{ type: 10, content: "# Alice\nPublic profile" }],
            accessory: {
                type: 11,
                media: { url: "https://cdn.discordapp.com/avatars/1/abc.png" },
                description: "Alice"
            }
        });

        const row = payload.component.components[1];
        assert.equal(row.type, 1);
        assert.equal(row.components.length, 5);
        assert.equal(row.components[0].label, "View Profile");
        assert.equal(row.components[4].label, "B4");
        assert.equal(meta.fallbackImageUrl, "https://cdn.discordapp.com/avatars/1/abc.png");
        assert.equal(meta.twitterCard, "summary");
    });

    it("emits plain TextDisplay (never Section without accessory) when neither thumbnail nor primaryButton is valid", () => {
        const meta = buildPageHeadMeta({
            title: "Plain Page",
            description: "No accessory",
            primaryButton: { label: "Bad", url: "javascript:alert(1)" },
            thumbnail: "https://example.com/icon.svg",
            origin: ORIGIN
        });

        const payload = JSON.parse(meta.embedPayloadJson!);
        assert.deepEqual(payload.component.components, [
            { type: 10, content: "# Plain Page\nNo accessory" }
        ]);
        assert.equal(meta.fallbackImageUrl, undefined);
        assert.equal(meta.twitterCard, "summary");
    });

    it("filters unsafe URLs, enforces length caps, rejects SVGs and video thumbnails", () => {
        const longButtonUrl = `https://example.com/${"a".repeat(520)}`;
        const longMediaUrl = `https://example.com/${"b".repeat(2050)}.png`;
        const longLabel = "L".repeat(120);

        const meta = buildPageHeadMeta({
            title: "Safety Check",
            description: "Testing validation",
            thumbnail: "https://example.com/clip.mp4",
            images: [
                "https://example.com/vector.svg",
                "javascript:alert(1)",
                longMediaUrl,
                "https://example.com/valid.png"
            ],
            buttons: [
                { label: longLabel, url: "/ok" },
                { label: "Too Long URL", url: longButtonUrl },
                { label: "   ", url: "/blank" },
                { label: "Unsafe", url: "ftp://example.com/file" }
            ],
            origin: ORIGIN
        });

        const payload = JSON.parse(meta.embedPayloadJson!);
        assert.equal(payload.component.components[0].type, 10);

        const gallery = payload.component.components[1];
        assert.equal(gallery.type, 12);
        assert.deepEqual(gallery.items, [
            { media: { url: "https://example.com/valid.png" }, description: "Safety Check" }
        ]);

        const row = payload.component.components[2];
        assert.equal(row.type, 1);
        assert.equal(row.components.length, 1);
        assert.equal(row.components[0].label.length, 80);
    });

    it("handles spoiler images, videos, and OG image selection properly", () => {
        const safeImg = buildPageHeadMeta({
            title: "Safe",
            description: "Safe desc",
            images: [{ url: "https://example.com/egg.png", description: "Egg" }],
            origin: ORIGIN
        });
        assert.equal(safeImg.fallbackImageUrl, "https://example.com/egg.png");
        assert.equal(safeImg.twitterCard, "summary_large_image");

        const spoilerImg = buildPageHeadMeta({
            title: "Questionable",
            description: "Questionable desc",
            images: [{ url: "https://example.com/q.png", description: "Q", spoiler: true }],
            origin: ORIGIN
        });
        const spoilerPayload = JSON.parse(spoilerImg.embedPayloadJson!);
        assert.equal(spoilerPayload.component.components[1].items[0].spoiler, true);
        assert.equal(spoilerImg.fallbackImageUrl, undefined);
        assert.equal(spoilerImg.twitterCard, "summary");

        const safeVideo = buildPageHeadMeta({
            title: "Video",
            description: "Video desc",
            images: [{ url: "https://example.com/clip.mp4", description: "Clip" }],
            origin: ORIGIN
        });
        assert.equal(safeVideo.fallbackImageUrl, undefined);
        assert.equal(safeVideo.twitterCard, "summary");

        const videoWithPoster = buildPageHeadMeta({
            title: "Video",
            description: "Video desc",
            images: [{ url: "https://example.com/clip.mp4", description: "Clip" }],
            image: "https://example.com/poster.jpg",
            origin: ORIGIN
        });
        assert.equal(videoWithPoster.fallbackImageUrl, "https://example.com/poster.jpg");
        assert.equal(videoWithPoster.twitterCard, "summary_large_image");
    });

    it("keeps serialized payload within Discord's 3000 UTF-8 byte cap even with escapes and emojis", () => {
        const meta = buildPageHeadMeta({
            title: "Huge Embed",
            description: "🥚💎🔥 <script>alert(1)</script> ".repeat(140),
            images: Array.from({ length: 10 }, (_, i) => ({
                url: `https://example.com/media-${i}.png`,
                description: "A".repeat(200)
            })),
            primaryButton: { label: "Open Page", url: "/eggs" },
            buttons: Array.from({ length: 5 }, (_, i) => ({
                label: `Button ${i}`,
                url: `/page-${i}`
            })),
            origin: ORIGIN
        });

        assert.notEqual(meta.embedPayloadJson, null);
        assert.ok(encoder.encode(meta.embedPayloadJson!).byteLength <= DISCORD_EMBED_MAX_BYTES);
        assert.equal(meta.embedPayloadJson!.includes("<"), false);
    });
});

describe("extractEggEmbedMedia", () => {
    it("redacts explicit, secret, and pending_scan Eggs completely", () => {
        const base = {
            media_url: "/api/v1/media/test.png",
            media_filename: "test.png"
        };
        assert.deepEqual(extractEggEmbedMedia({ ...base, rating: "EXPLICIT" }, "Egg #1"), {
            images: []
        });
        assert.deepEqual(
            extractEggEmbedMedia({ ...base, rating: "SAFE", secret: true }, "Egg #1"),
            { images: [] }
        );
        assert.deepEqual(
            extractEggEmbedMedia({ ...base, rating: "SAFE", pending_scan: true }, "Egg #1"),
            { images: [] }
        );
    });

    it("returns spoilered media without OG image for QUESTIONABLE Eggs and plain media for SAFE Eggs", () => {
        const safe = extractEggEmbedMedia(
            { media_url: "/api/v1/media/ok.png", media_filename: "ok.png", rating: "SAFE" },
            "Egg #2"
        );
        assert.deepEqual(safe, {
            images: [{ url: "/api/v1/media/ok.png", description: "Egg #2" }],
            image: "/api/v1/media/ok.png"
        });

        const questionable = extractEggEmbedMedia(
            {
                media_url: "/api/v1/media/q.png",
                media_filename: "q.png",
                rating: "QUESTIONABLE"
            },
            "Egg #3"
        );
        assert.deepEqual(questionable, {
            images: [{ url: "/api/v1/media/q.png", description: "Egg #3", spoiler: true }]
        });
    });

    it("handles SAFE video with poster and embed previews while skipping SVG images", () => {
        const video = extractEggEmbedMedia(
            {
                attach_link: "https://example.com/post",
                embed_preview: {
                    url: "https://example.com/post",
                    direct_media_url: "https://example.com/v.mp4",
                    thumbnail_url: "https://example.com/poster.jpg",
                    title: "Video Post",
                    fetched_at: "2026-01-01T00:00:00Z"
                },
                rating: "SAFE"
            },
            "Egg #4"
        );
        assert.deepEqual(video, {
            images: [{ url: "https://example.com/v.mp4", description: "Egg #4" }],
            image: "https://example.com/poster.jpg"
        });

        const svgEmbed = extractEggEmbedMedia(
            {
                attach_link: "https://example.com/logo.svg",
                rating: "SAFE"
            },
            "Egg #5"
        );
        assert.deepEqual(svgEmbed, { images: [] });
    });
});
