import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody } from "$lib/server/api/http";
import { getDueAutoDropGuilds } from "$lib/server/services/boosts";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body: Record<string, unknown> = await parseJsonBody<Record<string, unknown>>(
            event.request
        ).catch(() => ({}));
        const limit =
            typeof body.limit === "number" && Number.isFinite(body.limit) ? body.limit : 20;
        const due = await getDueAutoDropGuilds(limit);
        return jsonOk({ due });
    });
}
