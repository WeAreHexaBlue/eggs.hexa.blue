import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { getPendingDmNotifications } from "$lib/server/services/notifications";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const rawLimit = Number(event.url.searchParams.get("limit") ?? "20");
        const limit = Number.isFinite(rawLimit)
            ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
            : 20;
        return jsonOk({ notifications: await getPendingDmNotifications(limit) });
    });
}
