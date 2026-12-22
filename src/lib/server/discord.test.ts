import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { buildEggDataAndStatsBlocks, type EggCardLabels } from "./discord-egg-blocks";
import { buildDiscordMessageFormData } from "./discord-multipart";
import { buildEmbedPreviewDisplay } from "./embed-preview-parse";

const BASE_LABELS: EggCardLabels = {
    dataHeading: "Egg Data",
    creatorLabel: "Creator",
    serverLabel: "Server",
    originName: "Name",
    originDesc: "Description",
    unknownOrigin: "Unknown Server 12345",
    mediaCredit: "Media Credit",
    statsHeading: "Egg Statistics",
    votesLabel: "Votes",
    collectionsLabel: "Collections",
    battlesLabel: "Battles",
    battlesRecord: "3 W, 1 L, 2 T"
};

describe("discord multipart payload", () => {
    it("serializes payload_json as a string part without filename='blob'", async () => {
        const form = buildDiscordMessageFormData(
            {
                flags: 1 << 15,
                components: [{ type: 10, content: "Test intro" }]
            },
            { bytes: Buffer.from([1, 2, 3]), filename: "test.webp" }
        );

        const payloadPart = form.get("payload_json");
        assert.equal(typeof payloadPart, "string");

        const parsed = JSON.parse(payloadPart as string);
        assert.equal(parsed.flags, 1 << 15);
        assert.deepEqual(parsed.attachments, [{ id: 0, filename: "test.webp" }]);

        const serialized = await new Response(form).text();
        assert.match(serialized, /Content-Disposition: form-data; name="payload_json"\r\n/);
        assert.doesNotMatch(
            serialized,
            /Content-Disposition: form-data; name="payload_json"; filename=/
        );
        assert.match(
            serialized,
            /Content-Disposition: form-data; name="files\[0\]"; filename="test\.webp"/
        );
        assert.match(serialized, /Content-Type: image\/webp/);
    });
});

describe("discord egg data and stats blocks", () => {
    it("formats full egg data with origin description, media credit, and W/L/T stats", () => {
        const [dataBlock, statsBlock] = buildEggDataAndStatsBlocks({
            creatorValue: "**Flamey** (actuallyflamey)",
            originName: "Egg *Guild*",
            originDescription: "Cool eggs here",
            mediaCredit: "Artist @art",
            voteScore: 7,
            collectionsCount: 12,
            labels: BASE_LABELS
        });

        assert.equal(
            dataBlock,
            [
                "### Egg Data",
                "**Creator**: **Flamey** (actuallyflamey)",
                "**Server**:",
                "- **Name**: Egg \\*Guild\\*",
                "- **Description**: Cool eggs here",
                "**Media Credit**: Artist @art"
            ].join("\n")
        );

        assert.equal(
            statsBlock,
            [
                "### Egg Statistics",
                "* **Votes**: 7",
                "* **Collections**: 12",
                "* **Battles**: 3 W, 1 L, 2 T"
            ].join("\n")
        );
    });

    it("omits origin description and media credit without trailing blank lines", () => {
        const [dataBlock, statsBlock] = buildEggDataAndStatsBlocks({
            creatorValue: "**Flamey**",
            originName: "Simple Server",
            originDescription: null,
            mediaCredit: null,
            voteScore: -3,
            collectionsCount: 0,
            labels: BASE_LABELS
        });

        assert.equal(
            dataBlock,
            [
                "### Egg Data",
                "**Creator**: **Flamey**",
                "**Server**:",
                "- **Name**: Simple Server"
            ].join("\n")
        );

        assert.equal(
            statsBlock,
            [
                "### Egg Statistics",
                "* **Votes**: -3",
                "* **Collections**: 0",
                "* **Battles**: 3 W, 1 L, 2 T"
            ].join("\n")
        );
    });

    it("formats unknown origin inline with optional media credit", () => {
        const [dataBlock] = buildEggDataAndStatsBlocks({
            creatorValue: "Unknown User 42",
            originName: null,
            originDescription: "Ignored when originName is null",
            mediaCredit: "Source link",
            voteScore: 0,
            collectionsCount: 5,
            labels: BASE_LABELS
        });

        assert.equal(
            dataBlock,
            [
                "### Egg Data",
                "**Creator**: Unknown User 42",
                "**Server**: Unknown Server 12345",
                "**Media Credit**: Source link"
            ].join("\n")
        );
    });

    it("renders rich embed preview display and omits Show Extra Attachment from discord.ts", async () => {
        const preview = buildEmbedPreviewDisplay(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            {
                url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                title: "Rick Roll [4K]",
                site_name: "YouTube",
                author_name: "Rick Astley",
                thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                fetched_at: "2026-12-15T00:00:00.000Z"
            },
            "Open"
        );

        assert.equal(
            preview.text,
            "-# **YouTube** · Rick Astley\n**[Rick Roll \\[4K\\]](https://www.youtube.com/watch?v=dQw4w9WgXcQ)**"
        );
        assert.equal(preview.buttonUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        assert.equal(preview.mediaUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

        const discordSource = await readFile(path.join(import.meta.dirname, "discord.ts"), "utf8");
        assert.doesNotMatch(discordSource, /seggs:egg:extra:/);
        assert.doesNotMatch(discordSource, /Show Extra Attachment/);
    });
});
