import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { getAllActiveGuildBoostTiers } from "$lib/server/services/boosts";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const tiers = await getAllActiveGuildBoostTiers();
        return jsonOk({ tiers });
    });
}
