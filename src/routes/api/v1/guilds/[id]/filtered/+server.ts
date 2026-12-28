import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { getFilteredEggIds, isEggFilteredInGuild } from "$lib/server/services/guilds";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const [canManage, isMod] = await Promise.all([
                hasGuildManagePermission(actor.discordUserId, guildId),
                isGlobalMod(actor.discordUserId)
            ]);
            if (!canManage && !isMod) {
                throw new ApiError(403, "forbidden", "You cannot inspect filters for this server.");
            }
        }

        const rawEggId = event.url.searchParams.get("egg_id");
        if (rawEggId !== null && rawEggId.trim() !== "") {
            const eggId = parsePositiveInt(rawEggId, "egg_id");
            const filtered = await isEggFilteredInGuild(guildId, eggId);
            return jsonOk({ filtered, egg_id: eggId });
        }

        const egg_ids = await getFilteredEggIds(guildId);
        return jsonOk({ egg_ids });
    });
}
