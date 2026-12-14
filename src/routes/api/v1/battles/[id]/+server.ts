import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { getBattleById, updateBattleMessage } from "$lib/server/services/battles";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const battleId = parseSnowflake(event.params.id, "battle_id");
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        const battle = await getBattleById(battleId, viewerUserId);
        if (!battle) {
            throw new ApiError(404, "not_found", "Battle not found.");
        }

        return jsonOk({ battle });
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const channel_id = parseOptionalSnowflake(body.channel_id, "channel_id");
        const message_id = parseOptionalSnowflake(body.message_id, "message_id");

        const battle = await updateBattleMessage(battleId, { channel_id, message_id });
        if (!battle) {
            throw new ApiError(404, "not_found", "Battle not found.");
        }

        return jsonOk({ battle });
    });
}
