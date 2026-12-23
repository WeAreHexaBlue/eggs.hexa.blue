import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { castBattleVote, redactBattleForViewer } from "$lib/server/services/battles";
import { getUserCollectedIds } from "$lib/server/services/users";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const battleId = parseSnowflake(event.params.id, "battle_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const voterId = resolveActingUserId(actor, body.voter_id, "voter_id");

        if (typeof body.choice !== "number" || !Number.isInteger(body.choice)) {
            throw new ApiError(400, "invalid_choice", "Vote choice must be 0 or 1.");
        }

        const battle = await castBattleVote(battleId, voterId, body.choice);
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
                battle: redactBattleForViewer(battle, {
                    isBot: false,
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod,
                    collectedEggIds: isMod ? undefined : collectedEggIds,
                    showExplicit
                })
            });
        }
        return jsonOk({ battle });
    });
}
