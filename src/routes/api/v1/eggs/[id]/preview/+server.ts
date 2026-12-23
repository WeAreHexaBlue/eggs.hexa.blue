import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parsePositiveInt } from "$lib/server/api/http";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import {
    getEggRowById,
    redactEggForViewer,
    refreshEggEmbedPreviewById
} from "$lib/server/services/eggs";
import { createCooldownTracker } from "$lib/server/web-ratelimit";

const previewLimiter = createCooldownTracker(10_000);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const existing = await getEggRowById(eggId);
        if (!existing) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if ((existing.secret || existing.pendingScan) && !isBot && !isMod) {
            const isCreator = existing.creatorId === actor.discordUserId;
            const isOriginMod =
                existing.originId !== null &&
                (await hasGuildManagePermission(actor.discordUserId, existing.originId));

            if (!isCreator && !isOriginMod) {
                throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                    egg_id: eggId
                });
            }
        }

        if (!isBot) {
            const rl = previewLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before refreshing this preview.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const egg = await refreshEggEmbedPreviewById(eggId);
        if (!egg) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }
        return jsonOk({
            egg: redactEggForViewer(egg, {
                isBot,
                viewerUserId: actor.kind === "user" ? actor.discordUserId : undefined,
                isGlobalMod: isMod
            })
        });
    });
}
