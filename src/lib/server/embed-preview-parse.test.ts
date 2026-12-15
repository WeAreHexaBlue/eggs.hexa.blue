import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    buildEmbedPreviewDisplay,
    extractHtmlMediaAndMeta,
    extractYouTubeVideoId,
    isExpiringMediaUrlExpired,
    oEmbedEndpointForUrl,
    parseOEmbedJson,
    sanitizeEmbedPreview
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

    it("handles vxtwitter and fxtwitter HTML quirks, typed og:video, ActivityPub, and quoted '>'", () => {
        const vxHtml = `
            <html><head>
                <meta property="og:site_name" content="vxTwitter / fixvx">
                <meta name="og:title" content="NASA Perseverance (@NASAPersevere)" />
                <meta name="twitter:creator" content="@" />
                <meta property="og:description" content="Score 5 > 3!" />
                <meta property="og:image" content="https://pbs.twimg.com/media/abc.jpg" />
                <meta property="og:video" content="https://video.twimg.com/clip.mp4" />
            </head></html>
        `;
        const vx = extractHtmlMediaAndMeta(vxHtml, "https://vxtwitter.com/u/status/1");
        assert.equal(vx.meta.siteName, "vxTwitter / fixvx");
        assert.equal(vx.meta.title, "NASA Perseverance (@NASAPersevere)");
        assert.equal(vx.meta.authorName, null);
        assert.equal(vx.meta.description, "Score 5 > 3!");
        assert.equal(vx.meta.thumbnailUrl, "https://pbs.twimg.com/media/abc.jpg");
        assert.equal(vx.candidates.video, "https://video.twimg.com/clip.mp4");
        assert.equal(vx.meta.hasActivityPub, false);

        const fxDiscordHtml = `
            <html><head>
                <meta property="og:title" content="The Ellen Show (@TheEllenShow)"/>
                <meta property="twitter:image" content="0"/>
                <link href="https://fxtwitter.com/users/TheEllenShow/statuses/123" rel="alternate" type="application/activity+json">
            </head></html>
        `;
        const fxDiscord = extractHtmlMediaAndMeta(
            fxDiscordHtml,
            "https://fxtwitter.com/TheEllenShow/status/1"
        );
        assert.equal(fxDiscord.meta.hasActivityPub, true);
        assert.equal(fxDiscord.meta.thumbnailUrl, null);

        const fxTelegramHtml = `
            <html><head>
                <meta property="twitter:player:stream" content="https://api.fxtwitter.com/2/go?url=https%3A%2F%2Fvideo.twimg.com%2Fclip.mp4"/>
                <meta property="twitter:player:stream:content_type" content="video/mp4"/>
                <meta property="og:video" content="https://www.youtube.com/embed/dQw4w9WgXcQ"/>
                <meta property="og:video:type" content="text/html"/>
            </head></html>
        `;
        const fxTele = extractHtmlMediaAndMeta(
            fxTelegramHtml,
            "https://fxtwitter.com/NASAPersevere/status/1"
        );
        assert.equal(
            fxTele.candidates.video,
            "https://api.fxtwitter.com/2/go?url=https%3A%2F%2Fvideo.twimg.com%2Fclip.mp4"
        );

        const embedIframeOnly = `
            <html><head>
                <meta property="og:video" content="https://bandcamp.com/EmbeddedPlayer/v=2/track=1/"/>
                <meta property="og:video:type" content="text/html"/>
            </head></html>
        `;
        const bandcamp = extractHtmlMediaAndMeta(
            embedIframeOnly,
            "https://c418.bandcamp.com/track/1"
        );
        assert.equal(bandcamp.candidates.video, null);
    });

    it("cleans oEmbed descriptions, skips placeholder 'Embed' titles, and hides redundant author", () => {
        const sc = parseOEmbedJson(
            {
                title: "Flickermood",
                provider_name: "SoundCloud",
                description: 'From&nbsp;the <a href="https://example.com">album</a>!',
                author_name: "@"
            },
            "https://soundcloud.com/forss/flickermood"
        );
        assert.equal(sc.description, "From the album !");
        assert.equal(sc.author_name, null);

        const placeholder = parseOEmbedJson(
            {
                title: "Embed",
                provider_name: "FxTwitter",
                author_name: "💬 10"
            },
            "https://fxtwitter.com/a/status/1"
        );
        assert.equal(placeholder.title, null);
        assert.equal(placeholder.author_name, "💬 10");

        const dedupedAuthor = buildEmbedPreviewDisplay(
            "https://vxtwitter.com/TheEllenShow/status/1",
            sanitizeEmbedPreview({
                url: "https://vxtwitter.com/TheEllenShow/status/1",
                title: "The Ellen Show (@TheEllenShow)",
                site_name: "vxTwitter",
                author_name: "@TheEllenShow",
                fetched_at: "2026-12-15T00:00:00.000Z"
            }),
            "Open"
        );
        assert.equal(
            dedupedAuthor.text,
            [
                "-# **vxTwitter**",
                "**[The Ellen Show \\(@TheEllenShow\\)](https://vxtwitter.com/TheEllenShow/status/1)**"
            ].join("\n")
        );
    });

    it("detects expired signed CDN URLs via Expires, x-expires, and ex query params", () => {
        const now = Date.UTC(2026, 11, 15, 22, 0, 0);
        const pastSec = Math.floor((now - 10_000) / 1000);
        const soonMs = now + 30_000;
        const futureMs = now + 3_600_000;
        const futureSec = Math.floor(futureMs / 1000);

        assert.equal(
            isExpiringMediaUrlExpired(`https://cdn.example.com/v.mp4?Expires=${futureMs}`, now),
            false
        );
        assert.equal(
            isExpiringMediaUrlExpired(`https://cdn.example.com/v.mp4?Expires=${soonMs}`, now),
            true
        );
        assert.equal(
            isExpiringMediaUrlExpired(`https://cdn.example.com/v.mp4?x-expires=${pastSec}`, now),
            true
        );
        assert.equal(
            isExpiringMediaUrlExpired(
                `https://cdn.discordapp.com/attachments/1/2/a.mp4?ex=${pastSec.toString(16)}`,
                now
            ),
            true
        );
        assert.equal(
            isExpiringMediaUrlExpired(
                `https://cdn.example.com/v.mp4?Expires=${futureSec}&ex=${futureSec.toString(16)}`,
                now
            ),
            false
        );
        assert.equal(isExpiringMediaUrlExpired("https://pbs.twimg.com/media/abc.jpg", now), false);
    });
});
