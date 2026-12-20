import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { createWebChallenge, listUserWebChallenges } from "$lib/server/services/challenges";
import { isUserSupporter } from "$lib/server/supporter";
import { buildAllowedRatings, isCrawlerUserAgent } from "$lib/web-app";
import {
    createCooldownTracker,
    WEB_CHALLENGE_COOLDOWN_MS,
    webChallengeCooldownMs
} from "$lib/server/web-ratelimit";

const webChallengeLimiter = createCooldownTracker(WEB_CHALLENGE_COOLDOWN_MS);

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const res = await listUserWebChallenges(actor.discordUserId);
        return jsonOk(res);
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }

        const isSupporter = await isUserSupporter(actor.discordUserId, {
            allowSingleFallback: true
        });
        const rl = webChallengeLimiter.checkAndConsume(
            actor.discordUserId.toString(),
            Date.now(),
            webChallengeCooldownMs(isSupporter)
        );
        if (!rl.allowed) {
            throw new ApiError(429, "cooldown", "Please wait before creating another challenge.", {
                retry_after_ms: rl.retryAfterMs
            });
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const eggAId =
            body.egg_a_id !== undefined && body.egg_a_id !== null
                ? parsePositiveInt(body.egg_a_id, "egg_a_id")
                : null;
        const allowExplicit =
            Boolean(body.is_nsfw) && !isCrawlerUserAgent(event.request.headers.get("user-agent"));

        const challenge = await createWebChallenge({
            challengerId: actor.discordUserId,
            eggAId,
            durationMinutes: body.duration_minutes,
            allowedRatings: buildAllowedRatings(allowExplicit)
        });

        return jsonOk({ challenge }, 201);
    });
}
