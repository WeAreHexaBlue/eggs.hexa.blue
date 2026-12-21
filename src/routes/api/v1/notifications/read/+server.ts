import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { markNotificationsRead } from "$lib/server/services/notifications";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind !== "user") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }

        const body = await parseJsonBody<{ ids?: unknown }>(event.request).catch(() => ({
            ids: undefined
        }));
        const ids = Array.isArray(body.ids)
            ? body.ids.map((raw, i) => parseSnowflake(raw, `ids[${i}]`))
            : undefined;

        return jsonOk(await markNotificationsRead(actor.discordUserId, ids));
    });
}
