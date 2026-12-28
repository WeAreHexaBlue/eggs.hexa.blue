import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    getClientIp,
    handleApi,
    jsonOk,
    parseMultipartOrJsonBody,
    parseOptionalSnowflake,
    parsePagination,
    parsePositiveInt,
    parseRating,
    parseSnowflake
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { browseEggs, createEgg, listEggs, redactEggForViewer } from "$lib/server/services/eggs";
import { findUser } from "$lib/server/services/users";
import { createCooldownTracker } from "$lib/server/web-ratelimit";
import { isCrawlerUserAgent, normalizeEggSort } from "$lib/web-app";

const eggsSearchLimiter = createCooldownTracker(1_000);

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const params = event.url.searchParams;

        const modeParam = params.get("mode") ?? "all";
        if (
            modeParam !== "all" &&
            modeParam !== "collected" &&
            modeParam !== "created" &&
            modeParam !== "favorites"
        ) {
            throw new ApiError(
                400,
                "invalid_mode",
                "mode must be all, collected, created, or favorites."
            );
        }

        const userId = parseOptionalSnowflake(params.get("user_id"), "user_id");
        const rawGuildId = params.get("guild_id");
        if (rawGuildId && !isBot) {
            throw new ApiError(
                403,
                "forbidden",
                "guild_id is restricted to internal bot requests."
            );
        }
        const guildId = isBot ? parseOptionalSnowflake(rawGuildId, "guild_id") : null;
        const isNsfw =
            params.get("is_nsfw") === "true" &&
            !(!isBot && isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const checkRaw = params.get("check_id");
        const checkId = checkRaw ? parsePositiveInt(checkRaw, "check_id") : null;
        const ratingRaw = params.get("rating");
        const rating = ratingRaw ? parseRating(ratingRaw) : null;
        const secretOnly = params.get("secret") === "true";
        const lang = params.get("lang")?.trim() || null;
        const tag = params.get("tag")?.trim() || null;
        const eggboardOnly = params.get("eggboard") === "true";
        const sort = normalizeEggSort(params.get("sort"));
        const q = params.get("q")?.trim() ?? "";
        if (q && !isBot) {
            const rlKey =
                actor.kind === "user" ? actor.discordUserId.toString() : getClientIp(event);
            const rl = eggsSearchLimiter.checkAndConsume(rlKey);
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before searching again.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }
        const maxLimit = isBot || isMod ? 1000 : actor.kind === "user" ? 200 : 100;
        const defaultLimit = isBot ? 500 : 50;
        const { limit, offset } = parsePagination(params, { defaultLimit, maxLimit });
        const boundedOffset = Math.min(offset, 1_000_000);

        const isSelf = actor.kind === "user" && userId !== null && actor.discordUserId === userId;
        const canSeeUserPrivate = isBot || isMod || isSelf;
        const includeSecret =
            modeParam === "all"
                ? isBot || isMod
                : modeParam === "favorites"
                  ? isBot || isSelf
                  : canSeeUserPrivate;

        if (modeParam === "favorites" && !(isBot || isSelf)) {
            throw new ApiError(403, "forbidden", "Favorites are private.");
        }

        if (
            (modeParam === "created" || modeParam === "collected") &&
            userId !== null &&
            !canSeeUserPrivate
        ) {
            const targetUser = await findUser(userId);
            if (targetUser && !targetUser.public) {
                throw new ApiError(403, "forbidden", "This user's profile is private.");
            }
        }

        if (
            (modeParam === "created" || modeParam === "collected") &&
            secretOnly &&
            !canSeeUserPrivate
        ) {
            throw new ApiError(403, "forbidden", "Cannot view another user's secret Eggs.");
        }

        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        if (modeParam === "all" && q) {
            const result = await browseEggs({
                query: q,
                guildId,
                isNsfw,
                rating,
                lang,
                tag,
                eggboardOnly,
                sort,
                limit,
                offset: boundedOffset,
                viewerUserId
            });
            return jsonOk({
                ...result,
                eggs: result.eggs.map((item) =>
                    redactEggForViewer(item, { isBot, viewerUserId, isGlobalMod: isMod })
                )
            });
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
            includeSecret,
            lang,
            tag,
            eggboardOnly,
            sort,
            limit,
            offset: boundedOffset,
            viewerUserId,
            isBot,
            isGlobalMod: isMod
        });

        return jsonOk({
            ...result,
            eggs: result.eggs.map((item) =>
                redactEggForViewer(item, { isBot, viewerUserId, isGlobalMod: isMod })
            )
        });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const { fields, file: fileInput } = await parseMultipartOrJsonBody(event.request);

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
        const tags =
            Array.isArray(fields.tags) || typeof fields.tags === "string" ? fields.tags : undefined;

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
            lang,
            tags
        });

        return jsonOk(result, 201);
    });
}
