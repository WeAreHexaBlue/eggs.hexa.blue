import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { voteEgg } from "$lib/server/services/eggs";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const voterId = resolveActingUserId(actor, body.voter_id, "voter_id");

        if (body.value !== 1 && body.value !== -1) {
            throw new ApiError(400, "invalid_vote", "Vote value must be 1 or -1.");
        }

        const result = await voteEgg(eggId, voterId, body.value);
        return jsonOk(result);
    });
}
