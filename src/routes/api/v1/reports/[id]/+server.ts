import { requireAuth, requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getReportById, updateReportLogMessage } from "$lib/server/services/reports";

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

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const reportId = parseSnowflake(event.params.id, "report_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const logMessageId = parseSnowflake(body.log_message_id, "log_message_id");

        const updated = await updateReportLogMessage(reportId, logMessageId);
        if (!updated) {
            throw new ApiError(404, "not_found", "Report not found.");
        }

        return jsonOk({
            report: {
                id: updated.id.toString(),
                egg_id: updated.eggId,
                reporter_id: updated.reporterId.toString(),
                log_message_id:
                    updated.logMessageId !== null ? updated.logMessageId.toString() : null,
                reason: updated.reason,
                created_at: updated.createdAt
            }
        });
    });
}
