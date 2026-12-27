import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseOptionalJsonBody,
    parsePositiveInt
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { pinShowcaseEgg, unpinShowcaseEgg } from "$lib/server/services/carton";
import { isUserSupporter } from "$lib/server/supporter";
import { createCooldownTracker } from "$lib/server/web-ratelimit";

const showcaseLimiter = createCooldownTracker(300);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = showcaseLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please slow down.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseOptionalJsonBody<{ user_id?: unknown; is_supporter?: unknown }>(
            event.request
        );
        const userId = resolveActingUserId(actor, body.user_id, "user_id");
        const isMod = await isGlobalMod(userId);
        const isSupporter =
            actor.kind === "bot" && typeof body.is_supporter === "boolean"
                ? body.is_supporter
                : await isUserSupporter(userId, { allowSingleFallback: actor.kind === "user" });

        return jsonOk(await pinShowcaseEgg(userId, eggId, { isSupporter, isGlobalMod: isMod }));
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const rl = showcaseLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please slow down.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }

        const eggId = parsePositiveInt(event.params.id, "egg_id");
        const body = await parseOptionalJsonBody<{ user_id?: unknown; is_supporter?: unknown }>(
            event.request
        );
        const rawUserId = body.user_id ?? event.url.searchParams.get("user_id") ?? undefined;
        const userId = resolveActingUserId(actor, rawUserId, "user_id");
        const isSupporter =
            actor.kind === "bot" && typeof body.is_supporter === "boolean"
                ? body.is_supporter
                : await isUserSupporter(userId, { allowSingleFallback: actor.kind === "user" });

        return jsonOk(await unpinShowcaseEgg(userId, eggId, { isSupporter }));
    });
}
