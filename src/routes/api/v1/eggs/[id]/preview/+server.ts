import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parsePositiveInt } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import {
    canViewerAccessEgg,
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
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const existing = await getEggRowById(eggId);
        if (!existing) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if (
            !(await canViewerAccessEgg(existing, {
                isBot,
                isGlobalMod: isMod,
                viewerUserId,
                allowOpenBattle: false,
                allowPendingForManager: true
            }))
        ) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        if (!isBot) {
            const rl = previewLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before refreshing this preview.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const egg = await refreshEggEmbedPreviewById(eggId, { viewerUserId });
        if (!egg) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }
        return jsonOk({
            egg: redactEggForViewer(egg, {
                isBot,
                viewerUserId,
                isGlobalMod: isMod
            })
        });
    });
}
