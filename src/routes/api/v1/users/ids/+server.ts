import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { getAllUserIds } from "$lib/server/services/users";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const ids = await getAllUserIds();
        return jsonOk({ ids });
    });
}
