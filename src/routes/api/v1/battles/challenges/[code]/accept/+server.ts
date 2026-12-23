import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { redactBattleForViewer } from "$lib/server/services/battles";
import { acceptWebChallenge, redactChallengeForWebViewer } from "$lib/server/services/challenges";
import { getUserCollectedIds } from "$lib/server/services/users";
import { buildAllowedRatings, isCrawlerUserAgent } from "$lib/web-app";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const eggBId =
            body.egg_b_id !== undefined && body.egg_b_id !== null
                ? parsePositiveInt(body.egg_b_id, "egg_b_id")
                : null;
        const allowExplicit =
            Boolean(body.is_nsfw) && !isCrawlerUserAgent(event.request.headers.get("user-agent"));

        const [result, isMod, collectedEggIds] = await Promise.all([
            acceptWebChallenge({
                code: event.params.code,
                acceptorId: actor.discordUserId,
                eggBId,
                allowedRatings: buildAllowedRatings(allowExplicit)
            }),
            isGlobalMod(actor.discordUserId),
            getUserCollectedIds(actor.discordUserId).then((ids) => new Set(ids))
        ]);

        return jsonOk(
            {
                challenge: await redactChallengeForWebViewer(result.challenge, {
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod,
                    showExplicit: allowExplicit
                }),
                battle: redactBattleForViewer(result.battle, {
                    isBot: false,
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod,
                    collectedEggIds: isMod ? undefined : collectedEggIds,
                    showExplicit: allowExplicit
                })
            },
            201
        );
    });
}
