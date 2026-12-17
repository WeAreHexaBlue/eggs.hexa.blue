import { resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseRating,
    parseRatingsList
} from "$lib/server/api/http";
import { pickRandomEgg } from "$lib/server/services/eggs";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const params = event.url.searchParams;
        const guildId = parseOptionalSnowflake(params.get("guild_id"), "guild_id");
        const isNsfw = params.get("is_nsfw") === "true";
        const ratingRaw = params.get("rating");
        const rating = ratingRaw ? parseRating(ratingRaw) : null;
        const secretChance = Math.min(
            Math.max(Number(params.get("secret_chance") ?? 0) || 0, 0),
            1
        );

        const result = await pickRandomEgg({
            guildId,
            isNsfw,
            rating,
            secretChance,
            viewerUserId
        });

        if (!result.egg) {
            throw new ApiError(404, "no_egg", "Could not find any Eggs.");
        }

        return jsonOk(result);
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
        const isNsfw = Boolean(body.is_nsfw);
        const rating =
            body.rating !== undefined && body.rating !== null ? parseRating(body.rating) : null;
        const excludeIds = Array.isArray(body.exclude_ids)
            ? body.exclude_ids.map((v, i) => parsePositiveInt(v, `exclude_ids[${i}]`))
            : undefined;
        const secretChance =
            typeof body.secret_chance === "number"
                ? Math.min(Math.max(body.secret_chance, 0), 1)
                : 0;
        const allowedRatings =
            body.allowed_ratings !== undefined && body.allowed_ratings !== null
                ? parseRatingsList(body.allowed_ratings, "allowed_ratings")
                : undefined;

        const collectForUserId =
            body.collect_for_user_id !== undefined && body.collect_for_user_id !== null
                ? resolveActingUserId(actor, body.collect_for_user_id, "collect_for_user_id")
                : null;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        const result = await pickRandomEgg({
            guildId,
            isNsfw,
            rating,
            excludeIds,
            secretChance,
            allowedRatings,
            collectForUserId,
            viewerUserId
        });

        if (!result.egg) {
            throw new ApiError(404, "no_egg", "Could not find any Eggs.");
        }

        return jsonOk(result);
    });
}
