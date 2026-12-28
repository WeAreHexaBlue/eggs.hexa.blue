import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getLatestEgg, redactEggForViewer } from "$lib/server/services/eggs";
import { isCrawlerUserAgent } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const { url } = event;
        const rawGuildId = url.searchParams.get("guild_id");
        if (rawGuildId && !isBot) {
            throw new ApiError(
                403,
                "forbidden",
                "guild_id is restricted to internal bot requests."
            );
        }
        const guildId = isBot ? parseOptionalSnowflake(rawGuildId, "guild_id") : null;
        const isNsfw =
            url.searchParams.get("is_nsfw") === "true" &&
            !(!isBot && isCrawlerUserAgent(event.request.headers.get("user-agent")));

        const egg = await getLatestEgg({ guildId, isNsfw, viewerUserId });
        if (!egg) {
            throw new ApiError(404, "no_egg", "Could not find any Eggs.");
        }

        return jsonOk({
            egg: redactEggForViewer(egg, { isBot, viewerUserId, isGlobalMod: isMod })
        });
    });
}
