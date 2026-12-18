import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { ApiError, handleApi } from "$lib/server/api/http";
import { ensurePlayableAudioFile, mimeForFilename, resolveSafeMediaFile } from "$lib/server/media";
import { getEggRowById } from "$lib/server/services/eggs";

export async function GET({ params, request }) {
    return handleApi(async () => {
        let filePath = resolveSafeMediaFile(params.filename);
        if (!filePath || !existsSync(filePath)) {
            filePath = await ensurePlayableAudioFile(params.filename, async (eggId) => {
                const row = await getEggRowById(eggId);
                return row?.attachLink ?? null;
            });
        }

        if (!filePath || !existsSync(filePath)) {
            throw new ApiError(404, "not_found", "Media file not found.");
        }

        const info = await stat(filePath);
        if (!info.isFile()) {
            throw new ApiError(404, "not_found", "Media file not found.");
        }

        const size = info.size;
        const contentType = mimeForFilename(params.filename);
        const range = request.headers.get("range");

        if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (!match || (match[1] === "" && match[2] === "")) {
                return new Response(null, {
                    status: 416,
                    headers: { "Content-Range": `bytes */${size}` }
                });
            }

            let start = match[1] ? Number(match[1]) : 0;
            let end = match[2] ? Number(match[2]) : size - 1;

            if (!match[1] && match[2]) {
                const suffix = Number(match[2]);
                start = Math.max(0, size - suffix);
                end = size - 1;
            }

            if (start < 0 || end >= size || start > end) {
                return new Response(null, {
                    status: 416,
                    headers: { "Content-Range": `bytes */${size}` }
                });
            }

            const stream = Readable.toWeb(
                createReadStream(filePath, { start, end })
            ) as ReadableStream;

            return new Response(stream, {
                status: 206,
                headers: {
                    "Content-Type": contentType,
                    "Content-Length": String(end - start + 1),
                    "Content-Range": `bytes ${start}-${end}/${size}`,
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "public, max-age=31536000, immutable"
                }
            });
        }

        const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
        return new Response(stream, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                "Content-Length": String(size),
                "Accept-Ranges": "bytes",
                "Cache-Control": "public, max-age=31536000, immutable"
            }
        });
    });
}
