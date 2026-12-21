import { resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getGuildBoostSummary } from "$lib/server/services/boosts";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const guildId = parseSnowflake(event.params.id, "guild_id");
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : null;

        const summary = await getGuildBoostSummary(guildId, {
            viewerUserId,
            viewerIsGlobalMod: actor.kind === "bot" || isMod
        });
        return jsonOk({ boost: summary });
    });
}
