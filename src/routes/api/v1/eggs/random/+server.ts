import { resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { isCrawlerUserAgent } from "$lib/web-app";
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
import { pickRandomEgg, type SerializedEgg } from "$lib/server/services/eggs";
import { getOrCreateUser } from "$lib/server/services/users";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";
import {
    createCooldownTracker,
    WEB_ANON_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_SECRET_CHANCE
} from "$lib/server/web-ratelimit";

const userRandomLimiter = createCooldownTracker(WEB_RANDOM_COOLDOWN_MS);
const anonRandomLimiter = createCooldownTracker(WEB_ANON_RANDOM_COOLDOWN_MS);

function safeClientIp(event: { getClientAddress: () => string }): string {
    try {
        return event.getClientAddress() || "unknown";
    } catch {
        return "unknown";
    }
}

async function resolveCreatorProfile(
    egg: SerializedEgg,
    viewerUserId?: bigint | null
): Promise<WebUserProfile | null> {
    if (!egg.creator_id) return null;
    const profiles = await resolveWebUserProfiles([egg.creator_id], {
        viewerUserId,
        publicMap: new Map([[egg.creator_id, egg.creator_public]])
    });
    return profiles[egg.creator_id] ?? null;
}

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const params = event.url.searchParams;
        const guildId = parseOptionalSnowflake(params.get("guild_id"), "guild_id");
        const isNsfw =
            params.get("is_nsfw") === "true" &&
            !(actor.kind !== "bot" && isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const ratingRaw = params.get("rating");
        const rating = ratingRaw ? parseRating(ratingRaw) : null;
        const secretChance =
            actor.kind === "bot"
                ? Math.min(Math.max(Number(params.get("secret_chance") ?? 0) || 0, 0), 1)
                : 0;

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

        const creatorProfile =
            actor.kind === "bot"
                ? undefined
                : await resolveCreatorProfile(result.egg, viewerUserId);

        return jsonOk(
            creatorProfile !== undefined ? { ...result, creator_profile: creatorProfile } : result
        );
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const isNsfw = Boolean(body.is_nsfw);
        const rating =
            body.rating !== undefined && body.rating !== null ? parseRating(body.rating) : null;
        const excludeIds = Array.isArray(body.exclude_ids)
            ? body.exclude_ids.map((v, i) => parsePositiveInt(v, `exclude_ids[${i}]`))
            : undefined;

        if (actor.kind === "bot") {
            const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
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

            const result = await pickRandomEgg({
                guildId,
                isNsfw,
                rating,
                excludeIds,
                secretChance,
                allowedRatings,
                collectForUserId
            });

            if (!result.egg) {
                throw new ApiError(404, "no_egg", "Could not find any Eggs.");
            }

            return jsonOk(result);
        }

        if (actor.kind === "user") {
            const wantsCollect = body.collect !== false;
            const collectForUserId = wantsCollect
                ? body.collect_for_user_id !== undefined && body.collect_for_user_id !== null
                    ? resolveActingUserId(actor, body.collect_for_user_id, "collect_for_user_id")
                    : actor.discordUserId
                : null;

            if (collectForUserId) {
                const userRow = await getOrCreateUser(actor.discordUserId);
                if (userRow.banned) {
                    throw new ApiError(403, "banned", "You are banned from collecting Eggs.");
                }
            }

            const rl = userRandomLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(
                    429,
                    "cooldown",
                    `Slow down! Try rolling again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
                    { retry_after_ms: rl.retryAfterMs }
                );
            }

            const result = await pickRandomEgg({
                guildId: null,
                isNsfw,
                rating,
                excludeIds: excludeIds?.slice(0, 50),
                secretChance: collectForUserId ? WEB_RANDOM_SECRET_CHANCE : 0,
                collectForUserId,
                viewerUserId: actor.discordUserId
            });

            if (!result.egg) {
                throw new ApiError(404, "no_egg", "Could not find any Eggs.");
            }

            const creatorProfile = await resolveCreatorProfile(result.egg, actor.discordUserId);

            return jsonOk({
                ...result,
                creator_profile: creatorProfile,
                cooldown_ms: WEB_RANDOM_COOLDOWN_MS
            });
        }

        if (body.collect_for_user_id !== undefined && body.collect_for_user_id !== null) {
            throw new ApiError(401, "unauthorized", "Sign in to collect Eggs.");
        }

        const rl = anonRandomLimiter.checkAndConsume(safeClientIp(event));
        if (!rl.allowed) {
            throw new ApiError(
                429,
                "cooldown",
                `Slow down! Try rolling again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
                { retry_after_ms: rl.retryAfterMs }
            );
        }

        const result = await pickRandomEgg({
            guildId: null,
            isNsfw,
            rating,
            excludeIds: excludeIds?.slice(0, 50),
            secretChance: 0,
            collectForUserId: null
        });

        if (!result.egg) {
            throw new ApiError(404, "no_egg", "Could not find any Eggs.");
        }

        const creatorProfile = await resolveCreatorProfile(result.egg, null);

        return jsonOk({
            ...result,
            creator_profile: creatorProfile,
            cooldown_ms: WEB_ANON_RANDOM_COOLDOWN_MS
        });
    });
}
