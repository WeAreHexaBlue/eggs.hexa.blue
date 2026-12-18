import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { createReport } from "$lib/server/services/reports";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const eggId = parsePositiveInt(body.egg_id, "egg_id");
        const reporterId = resolveActingUserId(actor, body.reporter_id, "reporter_id");
        const reason = typeof body.reason === "string" ? body.reason : null;

        const report = await createReport({ eggId, reporterId, reason });
        return jsonOk({ report }, 201);
    });
}
