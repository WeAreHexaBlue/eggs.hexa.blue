import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { createWebChallenge, listUserWebChallenges } from "$lib/server/services/challenges";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const res = await listUserWebChallenges(actor.discordUserId);
        return jsonOk(res);
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const eggAId =
            body.egg_a_id !== undefined && body.egg_a_id !== null
                ? parsePositiveInt(body.egg_a_id, "egg_a_id")
                : null;

        const challenge = await createWebChallenge({
            challengerId: actor.discordUserId,
            eggAId,
            durationMinutes: body.duration_minutes
        });

        return jsonOk({ challenge }, 201);
    });
}
