import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { listUserNotifications } from "$lib/server/services/notifications";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind !== "user") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }

        const rawLimit = Number(event.url.searchParams.get("limit") ?? "30");
        const limit = Number.isFinite(rawLimit)
            ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
            : 30;
        return jsonOk(await listUserNotifications(actor.discordUserId, limit));
    });
}
