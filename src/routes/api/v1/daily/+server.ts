import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getDailyStatusForUser } from "$lib/server/services/daily";
import { isUserSupporter } from "$lib/server/supporter";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);

        if (actor.kind === "bot") {
            const rawUserId = event.url.searchParams.get("user_id");
            if (!rawUserId) {
                throw new ApiError(400, "missing_user_id", "user_id is required.");
            }
            const userId = parseSnowflake(rawUserId, "user_id");
            const isSupporterParam = event.url.searchParams.get("is_supporter");
            const isSupporter =
                isSupporterParam === "1" || isSupporterParam === "true"
                    ? true
                    : isSupporterParam === "0" || isSupporterParam === "false"
                      ? false
                      : await isUserSupporter(userId);

            return jsonOk(
                await getDailyStatusForUser(userId, {
                    isSupporter,
                    isBot: true,
                    showExplicit: true,
                    viewerIsGlobalMod: true
                })
            );
        }

        if (actor.kind !== "user") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }

        const [isSupporter, viewerIsGlobalMod] = await Promise.all([
            isUserSupporter(actor.discordUserId, { allowSingleFallback: true }),
            isGlobalMod(actor.discordUserId)
        ]);
        const showExplicit = resolveExplicitPreference(
            event.cookies.get(EXPLICIT_COOKIE_NAME),
            event.request.headers.get("user-agent")
        );

        return jsonOk(
            await getDailyStatusForUser(actor.discordUserId, {
                isSupporter,
                isBot: false,
                showExplicit,
                viewerIsGlobalMod
            })
        );
    });
}
