import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    handleApi,
    jsonOk,
    parseJsonBody,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { claimAutoDropEgg } from "$lib/server/services/eggs";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const userId = parseSnowflake(body.user_id, "user_id");
        const messageId = parseSnowflake(body.message_id, "message_id");
        const guildId = parseSnowflake(body.guild_id, "guild_id");

        const result = await claimAutoDropEgg({ messageId, guildId, eggId, userId });
        return jsonOk(result);
    });
}
