import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { hasGuildManagePermission } from "$lib/server/discord";
import { getFilteredEggIds } from "$lib/server/services/guilds";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const ok = await hasGuildManagePermission(actor.discordUserId, guildId);
            if (!ok) {
                throw new ApiError(403, "forbidden", "You cannot inspect filters for this server.");
            }
        }

        const egg_ids = await getFilteredEggIds(guildId);
        return jsonOk({ egg_ids });
    });
}
