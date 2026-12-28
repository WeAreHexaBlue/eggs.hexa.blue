import { eq } from "drizzle-orm";

import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt
} from "$lib/server/api/http";
import { db } from "$lib/server/db";
import { duser, type BattleStatus } from "$lib/server/db/bot-schema";
import { isGlobalMod } from "$lib/server/discord";
import {
    createBattle,
    fightPoolIds,
    listBattles,
    redactBattleForViewer
} from "$lib/server/services/battles";
import { isUserSupporter } from "$lib/server/supporter";
import { findUser, getUserCollectedIds } from "$lib/server/services/users";
import { normalizeBattleDuration } from "$lib/server/web-challenges";
import { isCrawlerUserAgent } from "$lib/web-app";
import {
    createCooldownTracker,
    WEB_BATTLE_COOLDOWN_MS,
    webBattleCooldownMs
} from "$lib/server/web-ratelimit";

const webBattleLimiter = createCooldownTracker(WEB_BATTLE_COOLDOWN_MS);

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const params = event.url.searchParams;

        const statusRaw = params.get("status");
        let status: BattleStatus | undefined;
        if (statusRaw === "OPEN" || statusRaw === "FINISHED") {
            status = statusRaw;
        } else if (statusRaw) {
            throw new ApiError(400, "invalid_status", "status must be OPEN or FINISHED.");
        }

        const rawGuildId = params.get("guild_id");
        if (rawGuildId && !isBot) {
            throw new ApiError(
                403,
                "forbidden",
                "guild_id is restricted to internal bot requests."
            );
        }
        const guildId = isBot ? parseOptionalSnowflake(rawGuildId, "guild_id") : null;
        const userId = parseOptionalSnowflake(params.get("user_id"), "user_id");
        const limitRaw = params.get("limit");
        const parsedLimit = limitRaw !== null ? Number(limitRaw) : NaN;
        const limit = Number.isFinite(parsedLimit)
            ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 100)
            : 30;
        const offsetRaw = params.get("offset");
        const parsedOffset = offsetRaw !== null ? Number(offsetRaw) : NaN;
        const offset = Number.isFinite(parsedOffset)
            ? Math.min(Math.max(Math.trunc(parsedOffset), 0), 1_000_000)
            : 0;

        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        if (userId !== null && !isBot && !isMod && viewerUserId !== userId) {
            const targetUser = await findUser(userId);
            if (targetUser && !targetUser.public) {
                throw new ApiError(403, "private_profile", "This user's profile is private.");
            }
        }
        const showExplicit =
            isBot ||
            (params.get("is_nsfw") === "true" &&
                !isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const battles = await listBattles({
            status,
            guildId,
            userId,
            viewerUserId,
            excludeExplicit: !isBot && !showExplicit,
            limit,
            offset
        });
        const collectedEggIds =
            !isBot && !isMod && viewerUserId
                ? new Set(await getUserCollectedIds(viewerUserId))
                : undefined;

        return jsonOk({
            battles: battles.map((item) =>
                redactBattleForViewer(item, {
                    isBot,
                    viewerUserId,
                    isGlobalMod: isMod,
                    collectedEggIds,
                    showExplicit: isBot ? true : showExplicit
                })
            )
        });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const eggAId =
            body.egg_a_id !== undefined && body.egg_a_id !== null
                ? parsePositiveInt(body.egg_a_id, "egg_a_id")
                : null;
        const eggBId =
            body.egg_b_id !== undefined && body.egg_b_id !== null
                ? parsePositiveInt(body.egg_b_id, "egg_b_id")
                : null;
        const durationMinutes =
            typeof body.duration_minutes === "number" ? body.duration_minutes : undefined;
        const tag = typeof body.tag === "string" && body.tag.trim() ? body.tag.trim() : null;

        if (actor.kind === "user") {
            const [[userRow], isSupporter, isMod] = await Promise.all([
                db
                    .select({ banned: duser.banned })
                    .from(duser)
                    .where(eq(duser.id, actor.discordUserId))
                    .limit(1),
                isUserSupporter(actor.discordUserId, { allowSingleFallback: true }),
                isGlobalMod(actor.discordUserId)
            ]);
            if (userRow?.banned) {
                throw new ApiError(403, "banned", "You are banned from starting battles.");
            }
            const rl = webBattleLimiter.checkAndConsume(
                actor.discordUserId.toString(),
                Date.now(),
                webBattleCooldownMs(isSupporter)
            );
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before starting another battle.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }

            const pool =
                !isMod && (eggAId !== null || eggBId !== null)
                    ? new Set(await fightPoolIds(actor.discordUserId))
                    : null;
            const allowSecretA = isMod || (eggAId !== null && Boolean(pool?.has(eggAId)));
            const allowSecretB = isMod || (eggBId !== null && Boolean(pool?.has(eggBId)));

            const isNsfw =
                Boolean(body.is_nsfw) &&
                !isCrawlerUserAgent(event.request.headers.get("user-agent"));
            const battle = await createBattle({
                guildId: null,
                isNsfw,
                eggAId,
                eggBId,
                userAId: null,
                userBId: null,
                isChallenge: false,
                allowSecretA,
                allowSecretB,
                durationMinutes: normalizeBattleDuration(durationMinutes ?? body.duration_minutes),
                tag
            });
            return jsonOk(
                {
                    battle: redactBattleForViewer(battle, {
                        isBot: false,
                        viewerUserId: actor.discordUserId,
                        isGlobalMod: isMod
                    })
                },
                201
            );
        }

        const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
        const userAId = parseOptionalSnowflake(body.user_a_id, "user_a_id");
        const userBId = parseOptionalSnowflake(body.user_b_id, "user_b_id");
        const isNsfw = Boolean(body.is_nsfw);
        const isChallenge = Boolean(body.is_challenge);
        const allowSecret = Boolean(body.allow_secret);

        const battle = await createBattle({
            guildId,
            isNsfw,
            eggAId,
            eggBId,
            userAId,
            userBId,
            isChallenge,
            allowSecret,
            durationMinutes,
            tag
        });

        return jsonOk({ battle }, 201);
    });
}
