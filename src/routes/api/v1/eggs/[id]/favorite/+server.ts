import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { favoriteEgg, unfavoriteEgg } from "$lib/server/services/carton";
import { createCooldownTracker } from "$lib/server/web-ratelimit";

const favoriteLimiter = createCooldownTracker(300);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = favoriteLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please slow down.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseJsonBody<{ user_id?: unknown }>(event.request).catch(() => ({
            user_id: undefined
        }));
        const userId = resolveActingUserId(actor, body.user_id, "user_id");
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;

        return jsonOk(await favoriteEgg(userId, eggId, { isGlobalMod: isMod }));
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = favoriteLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please slow down.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseJsonBody<{ user_id?: unknown }>(event.request).catch(() => ({
            user_id: undefined
        }));
        const rawUserId = body.user_id ?? event.url.searchParams.get("user_id") ?? undefined;
        const userId = resolveActingUserId(actor, rawUserId, "user_id");

        return jsonOk(await unfavoriteEgg(userId, eggId));
    });
}
