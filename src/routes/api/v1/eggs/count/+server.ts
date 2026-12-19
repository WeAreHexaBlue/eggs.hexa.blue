import { resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { countEggs } from "$lib/server/services/eggs";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const requestedPending = event.url.searchParams.get("include_pending") === "true";
        const canSeePending =
            actor.kind === "bot" ||
            (actor.kind === "user" && (await isGlobalMod(actor.discordUserId)));
        const count = await countEggs(requestedPending && canSeePending);
        return jsonOk({ count });
    });
}
