import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody } from "$lib/server/api/http";
import { addEmbedHost, listEmbedHosts } from "$lib/server/services/dev";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const embed_hosts = await listEmbedHosts();
        return jsonOk({ embed_hosts });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const embed_host = await addEmbedHost(typeof body.host === "string" ? body.host : "");
        return jsonOk({ embed_host }, 201);
    });
}
