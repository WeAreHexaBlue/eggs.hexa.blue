import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseRating,
    parseSnowflake
} from "$lib/server/api/http";
import { browseEggs, createEgg, listEggs } from "$lib/server/services/eggs";
import { normalizeEggSort } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const params = event.url.searchParams;

        const modeParam = params.get("mode") ?? "all";
        if (modeParam !== "all" && modeParam !== "collected" && modeParam !== "created") {
            throw new ApiError(400, "invalid_mode", "mode must be all, collected, or created.");
        }

        const userId = parseOptionalSnowflake(params.get("user_id"), "user_id");
        const guildId = parseOptionalSnowflake(params.get("guild_id"), "guild_id");
        const isNsfw = params.get("is_nsfw") === "true";
        const checkRaw = params.get("check_id");
        const checkId = checkRaw ? parsePositiveInt(checkRaw, "check_id") : null;
        const ratingRaw = params.get("rating");
        const rating = ratingRaw ? parseRating(ratingRaw) : null;
        const secretOnly = params.get("secret") === "true";
        const lang = params.get("lang")?.trim() || null;
        const eggboardOnly = params.get("eggboard") === "true";
        const sort = normalizeEggSort(params.get("sort"));
        const q = params.get("q")?.trim() ?? "";
        const limitRaw = params.get("limit");
        const offsetRaw = params.get("offset");
        const limit = limitRaw ? Math.min(Math.max(Number(limitRaw) || 50, 1), 1000) : 500;
        const offset = offsetRaw ? Math.max(Number(offsetRaw) || 0, 0) : 0;

        const isSelfOrBot =
            actor.kind === "bot" ||
            (actor.kind === "user" && userId !== null && actor.discordUserId === userId);

        if ((modeParam === "created" || modeParam === "collected") && secretOnly && !isSelfOrBot) {
            throw new ApiError(403, "forbidden", "Cannot view another user's secret Eggs.");
        }

        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        if (modeParam === "all" && q) {
            const result = await browseEggs({
                query: q,
                isNsfw,
                rating,
                lang,
                eggboardOnly,
                sort,
                limit,
                offset,
                viewerUserId
            });
            return jsonOk(result);
        }

        const result = await listEggs({
            mode: modeParam,
            userId,
            guildId,
            isNsfw,
            checkId,
            query: q || null,
            rating,
            secretOnly,
            includeSecret: isSelfOrBot,
            lang,
            eggboardOnly,
            sort,
            limit,
            offset,
            viewerUserId
        });

        return jsonOk(result);
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const contentType = event.request.headers.get("content-type") ?? "";
        let fields: Record<string, unknown>;
        let fileInput: { bytes: Buffer; filename: string; mimeType?: string | null } | null = null;

        if (contentType.includes("multipart/form-data")) {
            const form = await event.request.formData();
            const payloadRaw = form.get("payload");
            if (typeof payloadRaw !== "string") {
                throw new ApiError(400, "invalid_payload", "Missing JSON payload field.");
            }
            try {
                fields = JSON.parse(payloadRaw) as Record<string, unknown>;
            } catch {
                throw new ApiError(400, "invalid_json", "Invalid JSON in payload field.");
            }

            const uploaded = form.get("file");
            if (uploaded instanceof File) {
                fileInput = {
                    bytes: Buffer.from(await uploaded.arrayBuffer()),
                    filename: uploaded.name || "upload.bin",
                    mimeType: uploaded.type || null
                };
            }
        } else {
            fields = await parseJsonBody<Record<string, unknown>>(event.request);
        }

        const creatorId = parseSnowflake(fields.creator_id, "creator_id");
        const originId = parseSnowflake(fields.origin_id, "origin_id");
        const channelId = parseOptionalSnowflake(fields.channel_id, "channel_id");
        const isNsfw = Boolean(fields.is_nsfw);
        const text = typeof fields.text === "string" ? fields.text : null;
        const link = typeof fields.link === "string" ? fields.link : null;
        const mediaCredit = typeof fields.media_credit === "string" ? fields.media_credit : null;
        const rating =
            fields.rating !== undefined && fields.rating !== null
                ? parseRating(fields.rating)
                : null;
        const secret =
            fields.secret !== undefined && fields.secret !== null ? Boolean(fields.secret) : null;
        const eggboard = Boolean(fields.eggboard);
        const lang = typeof fields.lang === "string" ? fields.lang : null;

        const result = await createEgg({
            creatorId,
            originId,
            channelId,
            isNsfw,
            text,
            file: fileInput,
            link,
            mediaCredit,
            rating,
            secret,
            eggboard,
            lang
        });

        return jsonOk(result, 201);
    });
}
