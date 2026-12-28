import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { resolveActor } from "$lib/server/api/auth";
import { ApiError, getClientIp, handleApi } from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { ensurePlayableAudioFile, mimeForFilename, resolveSafeMediaFile } from "$lib/server/media";
import { audioWrapperSourceFilename, parseEggAudioLinkId } from "$lib/server/media-files";
import { MediaBusyError } from "$lib/server/media-format";
import { isEggInOpenBattle } from "$lib/server/services/battles";
import {
    findEggByMediaFilename,
    getEggRowById,
    hasUserCollectedEgg,
    type EggRow
} from "$lib/server/services/eggs";
import { createCooldownTracker } from "$lib/server/web-ratelimit";
import { isCrawlerUserAgent } from "$lib/web-app";

const audioWrapLimiter = createCooldownTracker(5_000);

async function resolveMediaRequest(
    event: Parameters<typeof resolveActor>[0] & {
        params: { filename: string };
        getClientAddress: () => string;
    },
    method: "GET" | "HEAD"
): Promise<Response> {
    const { params, request } = event;
    const actor = await resolveActor(event);
    const isBot = actor.kind === "bot";
    const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;

    const audioEggId = parseEggAudioLinkId(params.filename);
    const sourceAudioName = audioWrapperSourceFilename(params.filename);
    const isAudioWrapperCandidate = audioEggId !== null || sourceAudioName !== null;

    let owningEgg: EggRow | null = null;
    if (audioEggId !== null) {
        owningEgg = await getEggRowById(audioEggId);
        if (!owningEgg) {
            throw new ApiError(404, "not_found", "Media file not found.");
        }
    } else {
        const baseFilename = sourceAudioName ?? params.filename;
        owningEgg = await findEggByMediaFilename(baseFilename);
    }

    // Fail closed on unowned files.
    if (!owningEgg && !isBot && !isMod) {
        throw new ApiError(404, "not_found", "Media file not found.");
    }

    if (
        owningEgg?.rating === "EXPLICIT" &&
        !isBot &&
        isCrawlerUserAgent(request.headers.get("user-agent"))
    ) {
        throw new ApiError(
            403,
            "explicit_not_allowed",
            "Explicit media is not available to crawlers."
        );
    }

    if (owningEgg && !isBot && !isMod) {
        if (owningEgg.pendingScan) {
            throw new ApiError(404, "not_found", "Media file not found.");
        }
        if (owningEgg.secret) {
            let allowed = false;
            if (actor.kind === "user") {
                const isCreator = owningEgg.creatorId === actor.discordUserId;
                const isCollector =
                    !isCreator &&
                    (await hasUserCollectedEgg(actor.discordUserId, owningEgg.id));
                const isOriginMod =
                    !isCreator &&
                    !isCollector &&
                    owningEgg.originId !== null &&
                    (await hasGuildManagePermission(actor.discordUserId, owningEgg.originId));
                allowed = isCreator || isCollector || isOriginMod;
            }
            if (!allowed) {
                allowed = await isEggInOpenBattle(owningEgg.id);
            }
            if (!allowed) {
                throw new ApiError(404, "not_found", "Media file not found.");
            }
        }
    }

    let filePath = resolveSafeMediaFile(params.filename);
    if ((!filePath || !existsSync(filePath)) && method === "GET" && isAudioWrapperCandidate) {
        if (!isBot) {
            const limiterKey =
                actor.kind === "user"
                    ? actor.discordUserId.toString()
                    : getClientIp(event);
            const rl = audioWrapLimiter.checkAndConsume(limiterKey);
            if (!rl.allowed) {
                throw new ApiError(
                    429,
                    "cooldown",
                    "Please wait before requesting another audio conversion.",
                    { retry_after_ms: rl.retryAfterMs }
                );
            }
        }
        try {
            filePath = await ensurePlayableAudioFile(params.filename, async (eggId) => {
                const row =
                    owningEgg && owningEgg.id === eggId ? owningEgg : await getEggRowById(eggId);
                return row?.attachLink ?? null;
            });
        } catch (err) {
            if (err instanceof MediaBusyError) {
                throw new ApiError(503, "media_busy", err.message);
            }
            throw err;
        }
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
    const cacheControl =
        owningEgg?.secret || owningEgg?.pendingScan
            ? "private, no-store"
            : owningEgg?.rating === "EXPLICIT"
              ? "private, max-age=3600"
              : "public, max-age=3600, must-revalidate";

    if (method === "HEAD") {
        return new Response(null, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                "Content-Length": String(size),
                "Accept-Ranges": "bytes",
                "Cache-Control": cacheControl,
                "X-Content-Type-Options": "nosniff"
            }
        });
    }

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
        let end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;

        if (!match[1] && match[2]) {
            const suffix = Number(match[2]);
            start = Math.max(0, size - suffix);
            end = size - 1;
        }

        if (start < 0 || start >= size || end < start) {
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
                "Cache-Control": cacheControl,
                "X-Content-Type-Options": "nosniff"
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
            "Cache-Control": cacheControl,
            "X-Content-Type-Options": "nosniff"
        }
    });
}

export async function GET(event) {
    return handleApi(() => resolveMediaRequest(event, "GET"));
}

export async function HEAD(event) {
    return handleApi(() => resolveMediaRequest(event, "HEAD"));
}
