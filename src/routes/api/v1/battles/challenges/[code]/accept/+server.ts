import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { acceptWebChallenge } from "$lib/server/services/challenges";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const eggBId =
            body.egg_b_id !== undefined && body.egg_b_id !== null
                ? parsePositiveInt(body.egg_b_id, "egg_b_id")
                : null;

        const result = await acceptWebChallenge({
            code: event.params.code,
            acceptorId: actor.discordUserId,
            eggBId
        });

        return jsonOk(result, 201);
    });
}
