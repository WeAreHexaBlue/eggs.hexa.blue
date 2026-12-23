import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { markNotificationsRead } from "$lib/server/services/notifications";

const MAX_READ_IDS = 200;

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        if (actor.kind !== "user") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }

        const rawText = (await event.request.text()).trim();
        let ids: bigint[] | undefined;

        if (rawText) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(rawText);
            } catch {
                throw new ApiError(400, "invalid_json", "Invalid JSON body.");
            }
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
            }
            const rawIds = (parsed as { ids?: unknown }).ids;
            if (rawIds !== undefined) {
                if (!Array.isArray(rawIds)) {
                    throw new ApiError(400, "invalid_ids", "ids must be an array.");
                }
                if (rawIds.length > MAX_READ_IDS) {
                    throw new ApiError(
                        400,
                        "too_many_ids",
                        `Cannot mark more than ${MAX_READ_IDS} notifications at once.`
                    );
                }
                if (rawIds.length === 0) {
                    return jsonOk({ marked: 0 });
                }
                ids = rawIds.map((raw, i) => parseSnowflake(raw, `ids[${i}]`));
            }
        }

        return jsonOk(await markNotificationsRead(actor.discordUserId, ids));
    });
}
