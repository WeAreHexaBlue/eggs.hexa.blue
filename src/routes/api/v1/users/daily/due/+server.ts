import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { getDueDailyUsers } from "$lib/server/services/daily";
import { serializeUser } from "$lib/server/services/users";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body = await parseJsonBody<{ supporter_ids?: unknown; limit?: unknown }>(
            event.request
        );
        if (!Array.isArray(body.supporter_ids)) {
            throw new ApiError(400, "invalid_payload", "supporter_ids must be an array.");
        }

        const supporterIds = body.supporter_ids.map((v, i) =>
            parseSnowflake(v, `supporter_ids[${i}]`)
        );
        const limit =
            typeof body.limit === "number" && Number.isSafeInteger(body.limit) && body.limit > 0
                ? Math.min(body.limit, 100)
                : 20;

        const users = await getDueDailyUsers(supporterIds, limit);
        return jsonOk({ users: users.map(serializeUser) });
    });
}
