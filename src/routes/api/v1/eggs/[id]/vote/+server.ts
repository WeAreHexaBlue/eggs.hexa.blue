import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { isEggInOpenBattle } from "$lib/server/services/battles";
import {
    getEggRowById,
    hasUserCollectedEgg,
    redactEggForViewer,
    voteEgg
} from "$lib/server/services/eggs";
import { createCooldownTracker } from "$lib/server/web-ratelimit";

const voteLimiter = createCooldownTracker(300);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = voteLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please slow down before voting again.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const voterId = resolveActingUserId(actor, body.voter_id, "voter_id");

        if (body.value !== 1 && body.value !== -1) {
            throw new ApiError(400, "invalid_vote", "Vote value must be 1 or -1.");
        }

        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;

        if (!isBot && !isMod) {
            const target = await getEggRowById(eggId);
            if (!target || target.pendingScan) {
                throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                    egg_id: eggId
                });
            }
            if (target.secret) {
                const isCreator = target.creatorId === voterId;
                const isCollector = !isCreator && (await hasUserCollectedEgg(voterId, eggId));
                const isOriginMod =
                    !isCreator &&
                    !isCollector &&
                    target.originId !== null &&
                    (await hasGuildManagePermission(voterId, target.originId));
                const inOpenBattle =
                    !isCreator && !isCollector && !isOriginMod && (await isEggInOpenBattle(eggId));

                if (!isCreator && !isCollector && !isOriginMod && !inOpenBattle) {
                    throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                        egg_id: eggId
                    });
                }
            }
        }

        const result = await voteEgg(eggId, voterId, body.value);
        if (actor.kind === "user") {
            return jsonOk({
                vote_score: result.vote_score,
                my_vote: result.my_vote,
                action: result.action,
                egg: redactEggForViewer(result.egg, {
                    isBot: false,
                    viewerUserId: actor.discordUserId,
                    isGlobalMod: isMod
                })
            });
        }

        return jsonOk(result);
    });
}
