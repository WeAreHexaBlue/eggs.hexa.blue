import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parsePositiveInt } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { createReport } from "$lib/server/services/reports";
import { isUserSupporter } from "$lib/server/supporter";
import {
    createCooldownTracker,
    WEB_REPORT_COOLDOWN_MS,
    webReportCooldownMs
} from "$lib/server/web-ratelimit";

const webReportLimiter = createCooldownTracker(WEB_REPORT_COOLDOWN_MS);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user") {
            const isSupporter = await isUserSupporter(actor.discordUserId, {
                allowSingleFallback: true
            });
            const rl = webReportLimiter.checkAndConsume(
                actor.discordUserId.toString(),
                Date.now(),
                webReportCooldownMs(isSupporter)
            );
            if (!rl.allowed) {
                throw new ApiError(
                    429,
                    "cooldown",
                    "Please wait before submitting another report.",
                    {
                        retry_after_ms: rl.retryAfterMs
                    }
                );
            }
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const eggId = parsePositiveInt(body.egg_id, "egg_id");
        const reporterId = resolveActingUserId(actor, body.reporter_id, "reporter_id");
        const reason = typeof body.reason === "string" ? body.reason : null;
        const canBypassSecret = actor.kind === "bot" || (await isGlobalMod(actor.discordUserId));

        const report = await createReport({ eggId, reporterId, reason, canBypassSecret });
        return jsonOk({ report }, 201);
    });
}
