import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody } from "$lib/server/api/http";
import { finalizeDueBattles } from "$lib/server/services/battles";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        let limit = 10;
        if ((event.request.headers.get("content-type") ?? "").includes("application/json")) {
            const body = await parseJsonBody<{ limit?: unknown }>(event.request);
            if (
                typeof body.limit === "number" &&
                Number.isSafeInteger(body.limit) &&
                body.limit > 0
            ) {
                limit = Math.min(body.limit, 50);
            }
        }

        const result = await finalizeDueBattles(limit);
        return jsonOk(result);
    });
}
