import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { getEggRowById, hasUserCollectedEgg } from "$lib/server/services/eggs";
import { toggleGuildFilter } from "$lib/server/services/guilds";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const eggId = parsePositiveInt(event.params.eggId, "egg_id");

        if (actor.kind === "user") {
            const [ok, isMod] = await Promise.all([
                hasGuildManagePermission(actor.discordUserId, guildId),
                isGlobalMod(actor.discordUserId)
            ]);
            if (!ok && !isMod) {
                throw new ApiError(403, "forbidden", "You cannot manage filters in this server.");
            }
            if (!isMod) {
                const target = await getEggRowById(eggId);
                if (!target || target.pendingScan) {
                    throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                        egg_id: eggId
                    });
                }
                if (
                    target.secret &&
                    target.originId !== guildId &&
                    target.creatorId !== actor.discordUserId &&
                    !(await hasUserCollectedEgg(actor.discordUserId, eggId))
                ) {
                    throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                        egg_id: eggId
                    });
                }
            }
        }

        const result = await toggleGuildFilter(guildId, eggId);
        return jsonOk(result);
    });
}
