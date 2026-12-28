import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody } from "$lib/server/api/http";
import { createPresence, listPresences } from "$lib/server/services/dev";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const presences = await listPresences();
        return jsonOk({ presences });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const presence = await createPresence({
            text: typeof body.text === "string" ? body.text : "",
            code: typeof body.code === "string" ? body.code : null,
            info: typeof body.info === "string" ? body.info : null
        });

        return jsonOk({ presence }, 201);
    });
}
