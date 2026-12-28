import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { redactBattleForViewer, stealBattleEgg } from "$lib/server/services/battles";
import { getUserCollectedIds } from "$lib/server/services/users";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        let body: Record<string, unknown> = {};
        if ((event.request.headers.get("content-type") ?? "").includes("application/json")) {
            body = await parseJsonBody<Record<string, unknown>>(event.request);
        }

        const actorId = resolveActingUserId(actor, body.actor_id ?? body.user_id, "actor_id");
        const result = await stealBattleEgg(battleId, actorId);
        if (actor.kind === "user") {
            const [isMod, collectedEggIds] = await Promise.all([
                isGlobalMod(actor.discordUserId),
                getUserCollectedIds(actor.discordUserId).then((ids) => new Set(ids))
            ]);
            const showExplicit = resolveExplicitPreference(
                event.cookies.get(EXPLICIT_COOKIE_NAME),
                event.request.headers.get("user-agent")
            );
            return jsonOk({
                ...result,
                battle: redactBattleForViewer(result.battle, {
                    isBot: false,
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod,
                    collectedEggIds: isMod ? undefined : collectedEggIds,
                    showExplicit
                })
            });
        }
        return jsonOk(result);
    });
}
