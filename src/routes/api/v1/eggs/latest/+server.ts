import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { getLatestEgg } from "$lib/server/services/eggs";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const { url } = event;
        const guildId = parseOptionalSnowflake(url.searchParams.get("guild_id"), "guild_id");
        const isNsfw = url.searchParams.get("is_nsfw") === "true";

        const egg = await getLatestEgg({ guildId, isNsfw, viewerUserId });
        if (!egg) {
            throw new ApiError(404, "no_egg", "Could not find any Eggs.");
        }

        return jsonOk({ egg });
    });
}
