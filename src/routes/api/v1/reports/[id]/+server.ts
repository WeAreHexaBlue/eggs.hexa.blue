import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getReportById } from "$lib/server/services/reports";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user" && !(await isGlobalMod(actor.discordUserId))) {
            throw new ApiError(403, "forbidden", "Global Egg Moderator permissions required.");
        }

        const reportId = parseSnowflake(event.params.id, "report_id");
        const found = await getReportById(reportId);
        if (!found) {
            throw new ApiError(404, "not_found", "Report not found.");
        }

        return jsonOk(found);
    });
}
