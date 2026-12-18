import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { readMediaFile, resolveExistingMediaPath } from "./media-files";

describe("media file resolution", () => {
    it("reads existing paths directly and falls back to MEDIA_PATH for legacy paths", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "seggs-media-test-"));
        const mediaDir = path.join(root, "media");
        const directDir = path.join(root, "direct");
        const prevMediaPath = process.env.MEDIA_PATH;

        try {
            await mkdir(mediaDir, { recursive: true });
            await mkdir(directDir, { recursive: true });

            const directPath = path.join(directDir, "direct.webp");
            await writeFile(directPath, Buffer.from("direct-bytes"));

            const migratedFile = path.join(mediaDir, "1234567890.webp");
            await writeFile(migratedFile, Buffer.from("migrated-bytes"));

            process.env.MEDIA_PATH = mediaDir;

            assert.equal(resolveExistingMediaPath(directPath), directPath);
            assert.deepEqual(await readMediaFile(directPath), Buffer.from("direct-bytes"));

            const legacyPath = "/old/bot/media/1234567890.webp";
            assert.equal(resolveExistingMediaPath(legacyPath), migratedFile);
            assert.deepEqual(await readMediaFile(legacyPath), Buffer.from("migrated-bytes"));

            assert.equal(resolveExistingMediaPath("/old/bot/media/missing.webp"), null);
            assert.equal(await readMediaFile("/old/bot/media/missing.webp"), null);
        } finally {
            if (prevMediaPath === undefined) {
                delete process.env.MEDIA_PATH;
            } else {
                process.env.MEDIA_PATH = prevMediaPath;
            }
            await rm(root, { recursive: true, force: true });
        }
    });
});
