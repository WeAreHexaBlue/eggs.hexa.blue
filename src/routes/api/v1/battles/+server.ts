import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt
} from "$lib/server/api/http";
import type { BattleStatus } from "$lib/server/db/bot-schema";
import { createBattle, listBattles } from "$lib/server/services/battles";
import { getOrCreateUser } from "$lib/server/services/users";
import { normalizeBattleDuration } from "$lib/server/web-challenges";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const params = event.url.searchParams;

        const statusRaw = params.get("status");
        let status: BattleStatus | undefined;
        if (statusRaw === "OPEN" || statusRaw === "FINISHED") {
            status = statusRaw;
        } else if (statusRaw) {
            throw new ApiError(400, "invalid_status", "status must be OPEN or FINISHED.");
        }

        const guildId = parseOptionalSnowflake(params.get("guild_id"), "guild_id");
        const userId = parseOptionalSnowflake(params.get("user_id"), "user_id");
        const limitRaw = params.get("limit");
        const offsetRaw = params.get("offset");
        const limit = limitRaw ? Math.min(Math.max(Number(limitRaw) || 30, 1), 100) : 30;
        const offset = offsetRaw ? Math.max(Number(offsetRaw) || 0, 0) : 0;

        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const battles = await listBattles({ status, guildId, userId, viewerUserId, limit, offset });
        return jsonOk({ battles });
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

        if (actor.kind === "user") {
            const userRow = await getOrCreateUser(actor.discordUserId);
            if (userRow.banned) {
                throw new ApiError(403, "banned", "You are banned from creating battles.");
            }

            const battle = await createBattle({
                guildId: null,
                isNsfw: Boolean(body.is_nsfw),
                eggAId,
                eggBId,
                userAId: null,
                userBId: null,
                isChallenge: false,
                durationMinutes: normalizeBattleDuration(durationMinutes ?? body.duration_minutes)
            });
            return jsonOk({ battle }, 201);
        }

        const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
        const userAId = parseOptionalSnowflake(body.user_a_id, "user_a_id");
        const userBId = parseOptionalSnowflake(body.user_b_id, "user_b_id");
        const isNsfw = Boolean(body.is_nsfw);
        const isChallenge = Boolean(body.is_challenge);

        const battle = await createBattle({
            guildId,
            isNsfw,
            eggAId,
            eggBId,
            userAId,
            userBId,
            isChallenge,
            durationMinutes
        });

        return jsonOk({ battle }, 201);
    });
}
