import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { cancelWebChallenge, getWebChallengeByCode } from "$lib/server/services/challenges";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const challenge = await getWebChallengeByCode(event.params.code, viewerUserId);
        if (!challenge) {
            throw new ApiError(404, "not_found", "Challenge invite not found.");
        }
        return jsonOk({ challenge });
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const challenge = await cancelWebChallenge(event.params.code, actor.discordUserId);
        return jsonOk({ challenge });
    });
}
