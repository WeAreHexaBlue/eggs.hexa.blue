import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { searchGuildRows } from "$lib/server/services/guilds";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const q = event.url.searchParams.get("q");
        const guilds = await searchGuildRows(q);
        return jsonOk({ guilds });
    });
}
