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
import { isGlobalMod } from "$lib/server/discord";
import { pickRandomEgg, redactEggForViewer, type SerializedEgg } from "$lib/server/services/eggs";
import { isUserSupporter } from "$lib/server/supporter";
import { getOrCreateUser } from "$lib/server/services/users";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";
import {
    createCooldownTracker,
    WEB_ANON_RANDOM_COOLDOWN_MS,
    WEB_RANDOM_COOLDOWN_MS,
    webRandomCooldownMs,
    webRandomSecretChance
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
    viewerUserId?: bigint | null,
    isMod = false
): Promise<WebUserProfile | null> {
    if (!egg.creator_id) return null;
    const profiles = await resolveWebUserProfiles([egg.creator_id], {
        viewerUserId,
        isGlobalMod: isMod,
        publicMap: new Map([[egg.creator_id, egg.creator_public]])
    });
    return profiles[egg.creator_id] ?? null;
}

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const [isMod, isSupporter] =
            actor.kind === "user"
                ? await Promise.all([
                      isGlobalMod(actor.discordUserId),
                      isUserSupporter(actor.discordUserId, { allowSingleFallback: true })
                  ])
                : [false, false];
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        if (!isBot) {
            const limiter = actor.kind === "user" ? userRandomLimiter : anonRandomLimiter;
            const key =
                actor.kind === "user" ? actor.discordUserId.toString() : safeClientIp(event);
            const rl =
                actor.kind === "user"
                    ? limiter.checkAndConsume(key, Date.now(), webRandomCooldownMs(isSupporter))
                    : limiter.checkAndConsume(key);
            if (!rl.allowed) {
                throw new ApiError(
                    429,
                    "cooldown",
                    `Slow down! Try rolling again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
                    { retry_after_ms: rl.retryAfterMs }
                );
            }
        }

        const params = event.url.searchParams;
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
        const ratingRaw = params.get("rating");
        const rating = ratingRaw ? parseRating(ratingRaw) : null;
        const secretChance = isBot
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

        const creatorProfile = isBot
            ? undefined
            : await resolveCreatorProfile(result.egg, viewerUserId, isMod);
        const eggOut = redactEggForViewer(result.egg, { isBot, viewerUserId, isGlobalMod: isMod });

        return jsonOk(
            creatorProfile !== undefined
                ? { ...result, egg: eggOut, creator_profile: creatorProfile }
                : result
        );
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const [isMod, isSupporter] =
            actor.kind === "user"
                ? await Promise.all([
                      isGlobalMod(actor.discordUserId),
                      isUserSupporter(actor.discordUserId, { allowSingleFallback: true })
                  ])
                : [false, false];
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const isNsfw =
            Boolean(body.is_nsfw) &&
            !(!isBot && isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const rating =
            body.rating !== undefined && body.rating !== null ? parseRating(body.rating) : null;
        const rawExclude = Array.isArray(body.exclude_ids)
            ? isBot
                ? body.exclude_ids
                : body.exclude_ids.slice(0, 50)
            : undefined;
        const excludeIds = rawExclude
            ? rawExclude.map((v, i) => parsePositiveInt(v, `exclude_ids[${i}]`))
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

            const cooldownMs = webRandomCooldownMs(isSupporter);
            const rl = userRandomLimiter.checkAndConsume(
                actor.discordUserId.toString(),
                Date.now(),
                cooldownMs
            );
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
                secretChance: collectForUserId ? webRandomSecretChance(isSupporter) : 0,
                collectForUserId,
                viewerUserId: actor.discordUserId
            });

            if (!result.egg) {
                throw new ApiError(404, "no_egg", "Could not find any Eggs.");
            }

            const creatorProfile = await resolveCreatorProfile(
                result.egg,
                actor.discordUserId,
                isMod
            );

            return jsonOk({
                ...result,
                egg: redactEggForViewer(result.egg, {
                    isBot: false,
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod
                }),
                creator_profile: creatorProfile,
                cooldown_ms: cooldownMs,
                supporter_boost: isSupporter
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

        const creatorProfile = await resolveCreatorProfile(result.egg, null, false);

        return jsonOk({
            ...result,
            egg: redactEggForViewer(result.egg, { isBot: false, viewerUserId: null }),
            creator_profile: creatorProfile,
            cooldown_ms: WEB_ANON_RANDOM_COOLDOWN_MS
        });
    });
}
