import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { rollDailyEgg } from "$lib/server/services/eggs";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        const result = await rollDailyEgg(targetId);
        return jsonOk(result);
    });
}
