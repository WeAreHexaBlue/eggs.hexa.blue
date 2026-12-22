import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getOldestReport } from "$lib/server/services/reports";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user" && !(await isGlobalMod(actor.discordUserId))) {
            throw new ApiError(403, "forbidden", "Global Egg Moderator permissions required.");
        }

        const report = await getOldestReport();
        return jsonOk({ report });
    });
}
