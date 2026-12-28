import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { markGuildAutoDropSent } from "$lib/server/services/boosts";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        await markGuildAutoDropSent(guildId);
        return jsonOk({ ok: true });
    });
}
