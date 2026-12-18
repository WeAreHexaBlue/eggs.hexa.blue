import { resolveActor } from "$lib/server/api/auth";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function load({ cookies, request, locals }) {
    const actor = await resolveActor({ locals, request } as Parameters<typeof resolveActor>[0]);
    const showExplicit = resolveExplicitPreference(
        cookies.get(EXPLICIT_COOKIE_NAME),
        request.headers.get("user-agent")
    );

    return {
        viewerDiscordId: actor.kind === "user" ? actor.discordUserId.toString() : null,
        showExplicit
    };
}
