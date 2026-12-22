import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import {
    getUserBoostStatus,
    removeUserServerBoost,
    setUserServerBoost
} from "$lib/server/services/boosts";
import { getBotGuildIds } from "$lib/server/utils";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (
            actor.kind !== "bot" &&
            (actor.kind !== "user" || actor.discordUserId !== targetUserId)
        ) {
            throw new ApiError(403, "forbidden", "You can only view your own Server Boost.");
        }

        const boost = await getUserBoostStatus(targetUserId);
        return jsonOk({ boost });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (
            actor.kind !== "bot" &&
            (actor.kind !== "user" || actor.discordUserId !== targetUserId)
        ) {
            throw new ApiError(403, "forbidden", "You can only manage your own Server Boost.");
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const targetGuildId = parseSnowflake(body.guild_id, "guild_id");

        let botInOldGuild = true;
        if (actor.kind === "bot" && typeof body.bot_in_old_guild === "boolean") {
            botInOldGuild = body.bot_in_old_guild;
        } else {
            const current = await getUserBoostStatus(targetUserId);
            if (current && current.guild_id !== targetGuildId.toString()) {
                try {
                    const botGuilds = await getBotGuildIds();
                    botInOldGuild = botGuilds.has(current.guild_id);
                } catch {
                    botInOldGuild = true;
                }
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
        const targetUserId = parseSnowflake(event.params.id, "user_id");
        if (
            actor.kind !== "bot" &&
            (actor.kind !== "user" || actor.discordUserId !== targetUserId)
        ) {
            throw new ApiError(403, "forbidden", "You can only manage your own Server Boost.");
        }

        const result = await removeUserServerBoost(targetUserId);
        return jsonOk(result);
    });
}
