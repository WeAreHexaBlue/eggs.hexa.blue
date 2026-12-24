import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import {
    getUserBoostStatus,
    getUserLastBoostRecord,
    removeUserServerBoost,
    setUserServerBoost
} from "$lib/server/services/boosts";
import { getBotGuildIds } from "$lib/server/utils";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind === "anonymous") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind !== "bot" && actor.discordUserId !== targetUserId) {
            throw new ApiError(403, "forbidden", "You can only view your own Server Boost.");
        }

        const rawIsSupporter =
            actor.kind === "bot" ? event.url.searchParams.get("is_supporter") : null;
        const isSupporterOverride =
            rawIsSupporter === "true" ? true : rawIsSupporter === "false" ? false : undefined;
        const boost = await getUserBoostStatus(targetUserId, { isSupporterOverride });
        return jsonOk({ boost });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind === "anonymous") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind !== "bot" && actor.discordUserId !== targetUserId) {
            throw new ApiError(403, "forbidden", "You can only manage your own Server Boost.");
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const targetGuildId = parseSnowflake(body.guild_id, "guild_id");

        let botInOldGuild = true;
        if (actor.kind === "bot") {
            if (typeof body.bot_in_old_guild === "boolean") {
                botInOldGuild = body.bot_in_old_guild;
            }
        } else {
            let botGuilds: Set<string>;
            try {
                botGuilds = await getBotGuildIds({ strict: true });
            } catch {
                throw new ApiError(
                    503,
                    "discord_unavailable",
                    "Could not verify Discord server membership. Please try again."
                );
            }
            if (!botGuilds.has(targetGuildId.toString())) {
                throw new ApiError(404, "guild_not_found", "Server Eggs is not in that server.");
            }
            const lastBoost = await getUserLastBoostRecord(targetUserId);
            if (lastBoost && lastBoost.guildId !== targetGuildId) {
                botInOldGuild = botGuilds.has(lastBoost.guildId.toString());
            }
        }

        const result = await setUserServerBoost(targetUserId, targetGuildId, {
            isSupporterOverride:
                actor.kind === "bot" && typeof body.is_supporter === "boolean"
                    ? body.is_supporter
                    : undefined,
            botInOldGuild
        });
        return jsonOk(result, result.already ? 200 : 201);
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind === "anonymous") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind !== "bot" && actor.discordUserId !== targetUserId) {
            throw new ApiError(403, "forbidden", "You can only manage your own Server Boost.");
        }

        const result = await removeUserServerBoost(targetUserId);
        return jsonOk(result);
    });
}
