import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { hasGuildManagePermission } from "$lib/server/discord";
import { toggleGuildFilter } from "$lib/server/services/guilds";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const eggId = parsePositiveInt(event.params.eggId, "egg_id");

        if (actor.kind === "user") {
            const ok = await hasGuildManagePermission(actor.discordUserId, guildId);
            if (!ok) {
                throw new ApiError(403, "forbidden", "You cannot manage filters in this server.");
            }
        }

        const result = await toggleGuildFilter(guildId, eggId);
        return jsonOk(result);
    });
}
