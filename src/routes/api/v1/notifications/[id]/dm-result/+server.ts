import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { markNotificationDmResult } from "$lib/server/services/notifications";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const notifId = parseSnowflake(event.params.id, "notification_id");
        const body = await parseJsonBody<{ sent?: unknown; failed?: unknown }>(event.request);
        const updated = await markNotificationDmResult(notifId, {
            sent: Boolean(body.sent),
            failed: Boolean(body.failed)
        });
        return jsonOk({ updated });
    });
}
