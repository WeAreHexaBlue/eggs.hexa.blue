import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { getGuildBoostSummary } from "$lib/server/services/boosts";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        const guildId = parseSnowflake(event.params.id, "guild_id");
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : null;

        if (actor.kind === "user" && !isMod) {
            const ok = await hasGuildManagePermission(actor.discordUserId, guildId);
            if (!ok) {
                throw new ApiError(403, "forbidden", "You cannot view this server's boost config.");
            }
        }

        const summary = await getGuildBoostSummary(guildId, {
            viewerUserId,
            viewerIsGlobalMod: actor.kind === "bot" || isMod
        });
        return jsonOk({ boost: summary });
    });
}
