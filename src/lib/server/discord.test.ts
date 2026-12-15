import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildEggDataAndStatsBlocks, type EggCardLabels } from "./discord-egg-blocks";
import { buildDiscordMessageFormData } from "./discord-multipart";

const BASE_LABELS: EggCardLabels = {
    dataHeading: "Egg Data",
    creatorLabel: "Creator",
    serverLabel: "Server",
    originName: "Name",
    originDesc: "Description",
    unknownOrigin: "Unknown Server 12345",
    mediaCredit: "Media Credit",
    statsHeading: "Egg Statistics",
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
                "",
                "**Media Credit**: Artist @art"
            ].join("\n")
        );

        assert.equal(
            statsBlock,
            ["### Egg Statistics", "* **Collections**: 12", "* **Battles**: 3 W, 1 L, 2 T"].join(
                "\n"
            )
        );
    });

    it("omits origin description and media credit without trailing blank lines", () => {
        const [dataBlock] = buildEggDataAndStatsBlocks({
            creatorValue: "**Flamey**",
            originName: "Simple Server",
            originDescription: null,
            mediaCredit: null,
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
    });

    it("formats unknown origin inline with optional media credit", () => {
        const [dataBlock] = buildEggDataAndStatsBlocks({
            creatorValue: "Unknown User 42",
            originName: null,
            originDescription: "Ignored when originName is null",
            mediaCredit: "Source link",
            collectionsCount: 5,
            labels: BASE_LABELS
        });

        assert.equal(
            dataBlock,
            [
                "### Egg Data",
                "**Creator**: Unknown User 42",
                "**Server**: Unknown Server 12345",
                "",
                "**Media Credit**: Source link"
            ].join("\n")
        );
    });
});
