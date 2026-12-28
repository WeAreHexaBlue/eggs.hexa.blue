import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { redactBattleForViewer } from "$lib/server/services/battles";
import { getOrCreateDailyShowdown } from "$lib/server/services/showdown";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : null;

        const showdown = await getOrCreateDailyShowdown({ viewerUserId });
        if (!showdown) {
            throw new ApiError(404, "no_egg", "Not enough SAFE Eggs for today's Showdown.");
        }

        const out = redactBattleForViewer(showdown, {
            isBot,
            viewerUserId,
            isGlobalMod: isMod,
            showExplicit: false
        });
        return jsonOk({ battle: out });
    });
}
