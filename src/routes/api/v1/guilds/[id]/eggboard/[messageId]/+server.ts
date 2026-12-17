import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { getEggboardEntry, updateEggboardEntry } from "$lib/server/services/eggboard";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const sourceMessageId = parseSnowflake(event.params.messageId, "message_id");

        const found = await getEggboardEntry(guildId, sourceMessageId);
        if (!found) {
            throw new ApiError(404, "not_found", "Eggboard entry not found.");
        }

        return jsonOk(found);
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const sourceMessageId = parseSnowflake(event.params.messageId, "message_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const patch: { boardMessageId?: bigint | null; reactionCount?: number } = {};
        if (body.board_message_id !== undefined) {
            patch.boardMessageId = parseOptionalSnowflake(
                body.board_message_id,
                "board_message_id"
            );
        }
        if (body.reaction_count !== undefined) {
            const count =
                typeof body.reaction_count === "number"
                    ? body.reaction_count
                    : Number(String(body.reaction_count ?? "").trim());
            if (!Number.isSafeInteger(count) || count < 0 || count > 2_147_483_647) {
                throw new ApiError(400, "invalid_reaction_count", "Invalid reaction count.");
            }
            patch.reactionCount = count;
        }

        const entry = await updateEggboardEntry(guildId, sourceMessageId, patch);
        return jsonOk({ entry });
    });
}
