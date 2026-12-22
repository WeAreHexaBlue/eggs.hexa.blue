import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { acceptWebChallenge } from "$lib/server/services/challenges";
import { buildAllowedRatings, isCrawlerUserAgent } from "$lib/web-app";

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
        const allowExplicit =
            Boolean(body.is_nsfw) && !isCrawlerUserAgent(event.request.headers.get("user-agent"));

        const result = await acceptWebChallenge({
            code: event.params.code,
            acceptorId: actor.discordUserId,
            eggBId,
            allowedRatings: buildAllowedRatings(allowExplicit)
        });

        return jsonOk(result, 201);
    });
}
