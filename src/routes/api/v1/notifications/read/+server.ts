import { requireWebUser, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseOptionalJsonBody,
    parseSnowflake
} from "$lib/server/api/http";
import {
    countUnreadNotifications,
    markNotificationsRead
} from "$lib/server/services/notifications";

const MAX_READ_IDS = 200;

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireWebUser(actor);

        const parsed = await parseOptionalJsonBody<{ ids?: unknown }>(event.request);
        let ids: bigint[] | undefined;

        if (parsed.ids !== undefined) {
            if (!Array.isArray(parsed.ids)) {
                throw new ApiError(400, "invalid_ids", "ids must be an array.");
            }
            if (parsed.ids.length > MAX_READ_IDS) {
                throw new ApiError(
                    400,
                    "too_many_ids",
                    `Cannot mark more than ${MAX_READ_IDS} notifications at once.`
                );
            }
            if (parsed.ids.length === 0) {
                return jsonOk({
                    marked: 0,
                    unread_count: await countUnreadNotifications(actor.discordUserId)
                });
            }
            ids = parsed.ids.map((raw, i) => parseSnowflake(raw, `ids[${i}]`));
        }

        return jsonOk(await markNotificationsRead(actor.discordUserId, ids));
    });
}
