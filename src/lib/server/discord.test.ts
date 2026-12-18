import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildDiscordMessageFormData } from "./discord-multipart";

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
