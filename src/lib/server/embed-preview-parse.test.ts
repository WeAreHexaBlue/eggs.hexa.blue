import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    buildEmbedPreviewDisplay,
    extractHtmlMediaAndMeta,
    extractYouTubeVideoId,
    oEmbedEndpointForUrl,
    parseOEmbedJson
} from "./embed-preview-parse";

describe("embed-preview-parse", () => {
    it("extracts YouTube video IDs across standard, short, shorts, live, and music URLs", () => {
        assert.equal(
            extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s"),
            "dQw4w9WgXcQ"
        );
        assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc"), "dQw4w9WgXcQ");
        assert.equal(
            extractYouTubeVideoId("https://youtube.com/shorts/AbCdEf12345"),
            "AbCdEf12345"
        );
        assert.equal(
            extractYouTubeVideoId("https://music.youtube.com/watch?v=XyZ_9876543"),
            "XyZ_9876543"
        );
        assert.equal(extractYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"), null);
        assert.equal(extractYouTubeVideoId("not-a-url"), null);
    });

    it("resolves known oEmbed endpoints and returns null for unknown hosts", () => {
        assert.equal(
            oEmbedEndpointForUrl("https://youtu.be/dQw4w9WgXcQ"),
            "https://www.youtube.com/oembed?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ&format=json"
        );
        assert.equal(
            oEmbedEndpointForUrl("https://open.spotify.com/track/12345"),
            "https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F12345"
        );
        assert.equal(
            oEmbedEndpointForUrl("https://soundcloud.com/artist/track"),
            "https://soundcloud.com/oembed?format=json&url=https%3A%2F%2Fsoundcloud.com%2Fartist%2Ftrack"
        );
        assert.equal(
            oEmbedEndpointForUrl("https://bsky.app/profile/alice.bsky.social/post/3abc"),
            "https://embed.bsky.app/oembed?url=https%3A%2F%2Fbsky.app%2Fprofile%2Falice.bsky.social%2Fpost%2F3abc"
        );
        assert.equal(oEmbedEndpointForUrl("https://example.com/video"), null);
    });

    it("parses HTML OpenGraph, Twitter cards, <title>, oEmbed link, and Tenor URLs", () => {
        const html = `
            <html>
              <head>
                <title>Fallback Title</title>
                <meta content="https://tenor.com/m/AbC123_/cool" property="og:image" />
                <meta property="og:title" content="Egg &amp; Toast [Official]" />
                <meta name="description" content="A &quot;crispy&quot; description" />
                <meta property="og:site_name" content="ExampleMedia" />
                <meta name="author" content="EggArtist" />
                <link rel="alternate" type="application/json+oembed" href="/oembed.json?id=9" />
              </head>
            </html>
        `;
        const { candidates, meta } = extractHtmlMediaAndMeta(html, "https://media.example.com/p/9");
        assert.equal(meta.title, "Egg & Toast [Official]");
        assert.equal(meta.description, 'A "crispy" description');
        assert.equal(meta.siteName, "ExampleMedia");
        assert.equal(meta.authorName, "EggArtist");
        assert.equal(meta.oEmbedUrl, "https://media.example.com/oembed.json?id=9");
        assert.equal(candidates.gif, "https://c.tenor.com/AbC123_/tenor.gif");
        assert.equal(candidates.image, "https://c.tenor.com/AbC123_/tenor.gif");

        const svgAndFallbackHtml = `
            <html>
              <head>
                <title>Page &lt;Title&gt;</title>
                <meta property="og:image" content="/logo.svg" />
                <meta property="twitter:image" content="/thumb.jpg" />
                <meta property="og:video" content="/clip.mp4" />
              </head>
            </html>
        `;
        const parsed2 = extractHtmlMediaAndMeta(
            svgAndFallbackHtml,
            "https://cdn.example.org/watch/1"
        );
        assert.equal(parsed2.meta.title, "Page <Title>");
        assert.equal(parsed2.meta.thumbnailUrl, "https://cdn.example.org/thumb.jpg");
        assert.equal(parsed2.candidates.video, "https://cdn.example.org/clip.mp4");
        assert.equal(parsed2.candidates.image, "https://cdn.example.org/thumb.jpg");
    });

    it("parses oEmbed JSON payloads and rejects SVG thumbnails", () => {
        const parsed = parseOEmbedJson(
            {
                title: "Never Gonna Give You Up",
                provider_name: "YouTube",
                author_name: "Rick Astley",
                thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
            },
            "https://youtube.com/watch?v=dQw4w9WgXcQ"
        );
        assert.equal(parsed.title, "Never Gonna Give You Up");
        assert.equal(parsed.site_name, "YouTube");
        assert.equal(parsed.author_name, "Rick Astley");
        assert.equal(parsed.thumbnail_url, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

        const svgOnly = parseOEmbedJson(
            { title: "Vector", thumbnail_url: "https://example.com/icon.svg" },
            "https://example.com/item"
        );
        assert.equal(svgOnly.thumbnail_url, null);
    });

    it("formats rich CV2 preview display with escaped brackets, URLs, and 512-char button limit", () => {
        const display = buildEmbedPreviewDisplay(
            "https://example.com/watch?name=a(b) c",
            {
                url: "https://example.com/watch?name=a(b) c",
                title: "Song [Official Video]",
                description: "Line one\nline two",
                site_name: "YouTube",
                author_name: "Artist_Name",
                thumbnail_url: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
                fetched_at: "2026-12-15T00:00:00.000Z"
            },
            "Open"
        );

        assert.equal(
            display.text,
            [
                "-# **YouTube** · Artist\\_Name",
                "**[Song \\[Official Video\\]](https://example.com/watch?name=a%28b%29%20c)**",
                "-# Line one line two"
            ].join("\n")
        );
        assert.equal(display.buttonLabel, "Open");
        assert.equal(display.buttonUrl, "https://example.com/watch?name=a(b) c");
        assert.equal(display.mediaUrl, "https://i.ytimg.com/vi/abc/hqdefault.jpg");

        const fallback = buildEmbedPreviewDisplay(
            "https://www.soundcloud.com/artist/track",
            null,
            "Open"
        );
        assert.equal(
            fallback.text,
            "**[soundcloud.com](https://www.soundcloud.com/artist/track)**"
        );
        assert.equal(fallback.mediaUrl, null);

        const longUrl = `https://example.com/${"x".repeat(500)}`;
        const tooLong = buildEmbedPreviewDisplay(longUrl, null, "Open");
        assert.equal(tooLong.buttonUrl, null);
    });
});
