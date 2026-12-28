import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import {
    deleteOrphanedBattle,
    getBattleById,
    redactBattleForViewer,
    updateBattleMessage
} from "$lib/server/services/battles";
import { getUserCollectedIds } from "$lib/server/services/users";
import { isCrawlerUserAgent } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const battleId = parseSnowflake(event.params.id, "battle_id");
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        const battle = await getBattleById(battleId, viewerUserId);
        if (!battle) {
            throw new ApiError(404, "not_found", "Battle not found.");
        }

        const collectedEggIds =
            !isBot && !isMod && viewerUserId
                ? new Set(await getUserCollectedIds(viewerUserId))
                : undefined;

        const showExplicit =
            isBot ||
            (event.url.searchParams.get("is_nsfw") === "true" &&
                !isCrawlerUserAgent(event.request.headers.get("user-agent")));

        return jsonOk({
            battle: redactBattleForViewer(battle, {
                isBot,
                viewerUserId,
                isGlobalMod: isMod,
                collectedEggIds,
                showExplicit
            })
        });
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

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        const deleted = await deleteOrphanedBattle(battleId);
        return jsonOk({ deleted, battle_id: battleId.toString() });
    });
}
