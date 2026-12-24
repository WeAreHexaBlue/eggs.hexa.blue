import { getLocale } from "$lib/paraglide/runtime";
import { resolveActor } from "$lib/server/api/auth";
import { isGlobalMod } from "$lib/server/discord";
import { getSupporterPrice } from "$lib/server/pricing";
import { countUnreadNotifications } from "$lib/server/services/notifications";
import { isUserSupporter } from "$lib/server/supporter";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function load({ cookies, request, locals }) {
    const actor = await resolveActor({ locals, request } as Parameters<typeof resolveActor>[0]);
    const showExplicit = resolveExplicitPreference(
        cookies.get(EXPLICIT_COOKIE_NAME),
        request.headers.get("user-agent")
    );
    const supporterPricePromise = getSupporterPrice(getLocale());
    const [viewerIsGlobalMod, viewerIsSupporter, unreadNotifications, supporterPrice] =
        actor.kind === "user"
            ? await Promise.all([
                  isGlobalMod(actor.discordUserId),
                  isUserSupporter(actor.discordUserId, { allowSingleFallback: true }),
                  countUnreadNotifications(actor.discordUserId),
                  supporterPricePromise
              ])
            : [false, false, 0, await supporterPricePromise];

    return {
        viewerDiscordId: actor.kind === "user" ? actor.discordUserId.toString() : null,
        viewerUser: locals.user
            ? { name: locals.user.name ?? null, image: locals.user.image ?? null }
            : null,
        viewerIsGlobalMod,
        viewerIsSupporter,
        unreadNotifications,
        showExplicit,
        supporterPrice
    };
}
