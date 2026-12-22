import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { stealBattleEgg } from "$lib/server/services/battles";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        let body: Record<string, unknown> = {};
        if ((event.request.headers.get("content-type") ?? "").includes("application/json")) {
            body = await parseJsonBody<Record<string, unknown>>(event.request);
        }

        const actorId = resolveActingUserId(actor, body.actor_id ?? body.user_id, "actor_id");
        const result = await stealBattleEgg(battleId, actorId);
        return jsonOk(result);
    });
}
