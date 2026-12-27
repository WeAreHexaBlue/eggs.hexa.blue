import { localizedHref } from "$lib/i18n";
import { resolveActor } from "$lib/server/api/auth";
import { getUserBoostStatus } from "$lib/server/services/boosts";
import { listUserShowcaseEggs } from "$lib/server/services/carton";
import { listUserNotifications } from "$lib/server/services/notifications";
import { getOrCreateUser, getUserStats, serializeUser } from "$lib/server/services/users";
import { protect } from "$lib/server/utils";
import {
    listLanguagesSafe,
    resolveWebGuildSummaries,
    resolveWebUserProfiles
} from "$lib/server/web-profiles";

export async function load({ locals, request, url, parent }) {
    if (!locals.user) await protect(request, localizedHref("/profile") + url.search);

    const actor = await resolveActor({ locals, request } as Parameters<typeof resolveActor>[0]);
    if (actor.kind !== "user") {
        await protect(request, localizedHref("/profile") + url.search);
    }

    const discordId = actor.kind === "user" ? actor.discordUserId : 0n;
    const { viewerIsSupporter, showExplicit } = await parent();

    const userRow = await getOrCreateUser(discordId);
    const [statsResult, languages, profiles, showcase, inbox, serverBoost] = await Promise.all([
        getUserStats(discordId, { includeSecretHighlights: true }),
        listLanguagesSafe(),
        resolveWebUserProfiles([discordId], { viewerUserId: discordId }),
        listUserShowcaseEggs(discordId, {
            ownerIsSupporter: viewerIsSupporter,
            viewerUserId: discordId,
            showExplicit
        }),
        listUserNotifications(discordId, 30),
        getUserBoostStatus(discordId, { isSupporterOverride: viewerIsSupporter })
    ]);

    const boostedGuildSummary = serverBoost
        ? ((await resolveWebGuildSummaries([serverBoost.guild_id]))[serverBoost.guild_id] ?? null)
        : null;

    return {
        discordId: discordId.toString(),
        profile: profiles[discordId.toString()] ?? null,
        settings: serializeUser(userRow),
        stats: statsResult.stats,
        showcase,
        inbox,
        serverBoost,
        boostedGuildSummary,
        languages
    };
}
