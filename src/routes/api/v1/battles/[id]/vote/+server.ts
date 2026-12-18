import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { castBattleVote } from "$lib/server/services/battles";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const voterId = resolveActingUserId(actor, body.voter_id, "voter_id");

        if (typeof body.choice !== "number" || !Number.isInteger(body.choice)) {
            throw new ApiError(400, "invalid_choice", "Vote choice must be 0 or 1.");
        }

        const battle = await castBattleVote(battleId, voterId, body.choice);
        return jsonOk({ battle });
    });
}
